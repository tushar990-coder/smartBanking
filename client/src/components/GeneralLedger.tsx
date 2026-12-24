import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getBusinessDateStr, parseYmdAsLocalDate } from '../utils/businessDateUtils';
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

export interface GeneralLedgerProps {
  onClose?: () => void;
}

const fmtCurrency = (n: number | null | undefined) => {
  return (n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
};

export default function GeneralLedger({ onClose }: GeneralLedgerProps = {}) {
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [ledgerSearch, setLedgerSearch] = useState<string>('');
  const [selectedLedgerId, setSelectedLedgerId] = useState<string>('');
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState(getBusinessDateStr(user?.businessDate));
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');
  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('GeneralLedger.pdf');
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);

  const pdfUrlRef = useRef<string | null>(null);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const filteredLedgers = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    if (!q) return ledgers;
    return ledgers.filter((l) => {
      const hay = `${l.ledgerID ?? ''} ${l.ledgerName ?? ''} ${l.ledgerNameEnglish ?? ''} ${l.legacyLedgerId ?? ''} ${l.accountGroup?.groupName ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [ledgers, ledgerSearch]);

  useEffect(() => {
    fetchInitData();
    fetchSansthaDetails();
  }, []);

  const fetchSansthaDetails = async () => {
    try {
      const response = await axios.get('/api/SansthaDetails', { headers: getPdfAuthHeaders(user?.token) });
      if (response.data) {
        if (Array.isArray(response.data) && response.data.length > 0) {
          setSansthaDetail(response.data[0]);
        } else if (!Array.isArray(response.data)) {
          setSansthaDetail(response.data);
        }
      }
    } catch (err) {
      console.error('Error fetching sanstha details', err);
    }
  };

  const fetchInitData = async () => {
    try {
      const headers = getPdfAuthHeaders(user?.token);
      const [ledgersRes, branchesRes, fyRes] = await Promise.all([
        axios.get('/api/Ledgers', { headers }),
        axios.get('/api/Branches', { headers }),
        axios.get('/api/FinancialYears', { headers })
      ]);

      setLedgers(Array.isArray(ledgersRes.data) ? ledgersRes.data : []);
      setBranches(Array.isArray(branchesRes.data) ? branchesRes.data : []);

      const fyList = Array.isArray(fyRes.data) ? fyRes.data : [];
      const activeFy = fyList.find((f: any) => f.isActive);
      if (activeFy && activeFy.startDate) {
        setFromDate(activeFy.startDate.split('T')[0]);
      } else {
        const refDay = parseYmdAsLocalDate(getBusinessDateStr(user?.businessDate));
        let startYear = refDay.getFullYear();
        if (refDay.getMonth() < 3) startYear -= 1;
        setFromDate(`${startYear}-04-01`);
      }

      if (!toDate) {
        setToDate(getBusinessDateStr(user?.businessDate));
      }
    } catch (err) {
      console.error('Error fetching initial data', err);
    }
  };

  const getBranchName = () => {
    if (selectedBranchId === 'all') return 'सर्व शाखा';
    const b = branches.find((item: any) => item.branchID?.toString() === selectedBranchId);
    return b ? b.branchName : 'मुख्य शाखा';
  };

  const renderQuestPdf = async (data: any, preset: CbsPaperPreset, ledgerObj?: any) => {
    const { format, orientation } = parsePaperPreset(preset);
    const ledger = ledgerObj || ledgers.find((l) => l.ledgerID?.toString() === selectedLedgerId);
    const txs = Array.isArray(data?.transactions) ? data.transactions : [];

    const payload = {
      sansthaName: sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
      addressLine: buildCleanAddressLine(sansthaDetail),
      regNo: sansthaDetail?.registrationNo || '-',
      regDate: sansthaDetail?.registrationDate ? formatDateDmy(sansthaDetail.registrationDate) : '-',
      branchName: getBranchName(),
      ledgerCode: ledger?.ledgerID !== undefined ? String(ledger.ledgerID) : selectedLedgerId,
      ledgerName: ledger?.ledgerName || data?.ledgerName || 'खाते',
      accountGroupName: ledger?.accountGroup?.groupName || data?.groupName || '',
      fromDate,
      toDate,
      openingBalance: Number(data?.openingBalance ?? 0),
      openingType: data?.openingType || '',
      totalDebit: Number(data?.totalDebit ?? 0),
      totalCredit: Number(data?.totalCredit ?? 0),
      closingBalance: Number(data?.closingBalance ?? 0),
      closingType: data?.closingType || '',
      transactions: txs.map((t: any) => ({
        date: t.date || '',
        voucherNo: t.voucherNo || '-',
        narration: t.narration || '-',
        debit: Number(t.debit ?? 0),
        credit: Number(t.credit ?? 0),
        balance: Number(t.balance ?? 0),
        balanceType: t.balanceType || ''
      })),
      format,
      orientation
    };

    const blob = await postQuestPdfBlob('/api/ReportPdf/GeneralLedger', payload, user?.token);
    if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    const nextUrl = URL.createObjectURL(blob);
    pdfUrlRef.current = nextUrl;
    setPdfUrl(nextUrl);
    const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
    setFilename(`GeneralLedger_${format}_${orientTag}_${fromDate}_to_${toDate}.pdf`);
  };

  const fetchReport = async (overrideLedgerId?: string) => {
    const ledgerId = overrideLedgerId ?? selectedLedgerId;
    if (!ledgerId) {
      toast.error('कृपया खाते (Ledger) निवडा.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      let url = `/api/Reports/GeneralLedger?ledgerId=${ledgerId}`;
      if (fromDate) url += `&fromDate=${fromDate}`;
      if (toDate) url += `&toDate=${toDate}`;
      if (selectedBranchId !== 'all') url += `&branchId=${selectedBranchId}`;

      const res = await axios.get(url, { headers: getPdfAuthHeaders(user?.token) });
      setReportData(res.data);
      const ledgerObj = ledgers.find((l) => l.ledgerID?.toString() === ledgerId);
      await renderQuestPdf(res.data, paperPreset, ledgerObj);
    } catch (err: any) {
      console.error('Error fetching general ledger', err);
      if (err instanceof UnauthorizedPdfError || err?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setError(msg);
        toast.error(msg);
      } else {
        const msg = err?.response?.data?.message || err?.message || 'जनरल लेजर डेटा लोड करताना त्रुटी आली.';
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Re-render PDF cleanly when paper preset changes after data is loaded
  useEffect(() => {
    if (!reportData) return;
    let active = true;
    const regen = async () => {
      setLoading(true);
      setError(null);
      try {
        await renderQuestPdf(reportData, paperPreset);
      } catch (err: any) {
        if (active) setError(err?.message || 'PDF तयार करताना त्रुटी आली.');
      } finally {
        if (active) setLoading(false);
      }
    };
    regen();
    return () => { active = false; };
  }, [paperPreset]);

  const selectedLedgerName = ledgers.find(l => l.ledgerID?.toString() === selectedLedgerId)?.ledgerName || '';
  const transactions = Array.isArray(reportData?.transactions) ? reportData.transactions : [];

  const handleExportExcel = () => {
    if (!reportData) {
      toast.error('एक्सपोर्ट करण्यासाठी माहिती नाही.');
      return;
    }

    const excelData: any[] = [];
    excelData.push({
      'तारीख': formatDateDmy(fromDate),
      'तपशील': 'आरंभीची शिल्लक (Opening Balance)',
      'पावती / व्हाउचर क्र.': '-',
      'नावे रक्कम (Debit ₹)': 0,
      'जमा रक्कम (Credit ₹)': 0,
      'शिल्लक (Balance ₹)': `${fmtCurrency(reportData.openingBalance)} ${reportData.openingType || ''}`.trim()
    });

    transactions.forEach((tx: any) => {
      excelData.push({
        'तारीख': formatDateDmy(tx.date),
        'तपशील': tx.narration,
        'पावती / व्हाउचर क्र.': tx.voucherNo || '-',
        'नावे रक्कम (Debit ₹)': tx.debit || 0,
        'जमा रक्कम (Credit ₹)': tx.credit || 0,
        'शिल्लक (Balance ₹)': `${fmtCurrency(tx.balance)} ${tx.balanceType || ''}`.trim()
      });
    });

    excelData.push({
      'तारीख': formatDateDmy(toDate),
      'तपशील': 'एकूण व्यवहार / अखेर शिल्लक',
      'पावती / व्हाउचर क्र.': '',
      'नावे रक्कम (Debit ₹)': reportData.totalDebit || 0,
      'जमा रक्कम (Credit ₹)': reportData.totalCredit || 0,
      'शिल्लक (Balance ₹)': `${fmtCurrency(reportData.closingBalance)} ${reportData.closingType || ''}`.trim()
    });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'General Ledger');
    XLSX.writeFile(workbook, `General_Ledger_${selectedLedgerName || 'Report'}.xlsx`);
  };

  const toolbarControls = (
    <>
      <select
        value={selectedBranchId}
        disabled={!isHOUser}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 disabled:bg-slate-100 disabled:text-slate-600 shrink-0"
        title="शाखा निवडा"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId ? branches : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId))).map((b: any) => (
          <option key={b.branchID} value={b.branchID?.toString()}>
            {b.branchName}
          </option>
        ))}
      </select>

      <input
        type="text"
        value={ledgerSearch}
        onChange={(e) => setLedgerSearch(e.target.value)}
        placeholder="खाते शोधा..."
        className="h-6 w-28 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
      />

      <select
        value={selectedLedgerId}
        onChange={(e) => {
          const val = e.target.value;
          setSelectedLedgerId(val);
        }}
        className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-56 shrink-0"
        title="खाते (Ledger) निवडा"
      >
        <option value="">-- खाते निवडा ({filteredLedgers.length}) --</option>
        {filteredLedgers.map((l) => {
          const legacyPart = l.legacyLedgerId ? ` [${l.legacyLedgerId}]` : '';
          return (
            <option key={l.ledgerID} value={String(l.ledgerID)}>
              {l.ledgerID} - {l.ledgerName}{legacyPart}
            </option>
          );
        })}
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
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        title="कागद आकार"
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
      title="सामान्य खतावणी (General Ledger)"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText="सामान्य खतावणी QuestPDF तयार होत आहे..."
      error={error}
      onView={() => fetchReport()}
      onExportExcel={handleExportExcel}
      hasData={Boolean(reportData)}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
