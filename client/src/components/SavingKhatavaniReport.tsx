import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import Select from 'react-select';
import { FileSpreadsheet, FileText, PiggyBank, Table2, Trash2, X } from 'lucide-react';
import { formatDisplayDate } from './common/CbsReportLayout';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { formatLocalYmd, parseYmdAsLocalDate } from '../utils/businessDateUtils';
import { CbsPaperPreset, isStandaloneReportMode, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildSavingKhatavaniPdfRequest, cbsToolbarSelectStyles, fmtSavingAmt } from '../utils/savingReportsPdfBuilder';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';

export interface SavingKhatavaniReportProps {
  onClose?: () => void;
}

export default function SavingKhatavaniReport({ onClose }: SavingKhatavaniReportProps) {
  const { user } = useAuth();
  const businessDateStr = useBusinessDate();
  const isStandalone = isStandaloneReportMode();

  const canDeleteOrphanSavingTxn = ['admin', 'superadmin', 'super admin', 'manager', 'headoffice'].includes(
    (user?.roleName || user?.role || '').trim().toLowerCase()
  );

  const [accounts, setAccounts] = useState<any[]>([]);
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [selectedLedger, setSelectedLedger] = useState<any>(null);
  const [selectedAccount, setSelectedAccount] = useState<any>(null);
  const [fromDate, setFromDate] = useState<string>(() => {
    const b = parseYmdAsLocalDate(businessDateStr);
    const startYear = b.getMonth() < 3 ? b.getFullYear() - 1 : b.getFullYear();
    return formatLocalYmd(new Date(startYear, 3, 1));
  });
  const [toDate, setToDate] = useState<string>(businessDateStr);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');
  const [viewMode, setViewMode] = useState<'pdf' | 'table'>('pdf');
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);

  const [reportData, setReportData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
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
    fetchData();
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
      console.error(err);
    }
  };

  const fetchData = async () => {
    try {
      const [resAccounts, resInterest, resFy] = await Promise.all([
        axios.get('/api/SavingAccounts?ignoreSessionCutoff=true&sortBy=cif').catch(() => ({ data: [] })),
        axios.get('/api/SavingSettings/Interest').catch(() => ({ data: [] })),
        axios.get('/api/FinancialYears').catch(() => ({ data: [] })),
      ]);

      const accData = resAccounts.data || [];
      const interestData = resInterest.data || [];
      const fyData = resFy.data || [];

      if (Array.isArray(fyData) && fyData.length > 0) {
        const matchingFy =
          fyData.find((f: any) => {
            if (!f?.startDate || !f?.endDate) return false;
            const s = String(f.startDate).split('T')[0];
            const e = String(f.endDate).split('T')[0];
            return businessDateStr >= s && businessDateStr <= e;
          }) || fyData.find((f: any) => f.isActive);
        if (matchingFy && matchingFy.startDate) {
          const fyStart = String(matchingFy.startDate).split('T')[0];
          if (fyStart <= businessDateStr) {
            setFromDate(fyStart);
          }
        }
      }

      if (Array.isArray(accData)) {
        setAccounts(accData);
      }

      const uniqueLedgerMap = new Map<number, string>();
      if (Array.isArray(interestData) && interestData.length > 0) {
        interestData.forEach((s: any) => {
          const targetLid = s.savingLiabilityLedgerID || s.ledgerID || s.interestExpenseLedgerID || 7;
          if (targetLid && targetLid > 0) {
            const rawName = s.schemeName || s.savingLiabilityLedger?.ledgerName || s.ledger?.ledgerName || 'बचत ठेव योजना';
            const rateInfo = s.interestRate !== undefined && s.interestRate !== null ? ` (${s.interestRate}%)` : '';
            uniqueLedgerMap.set(targetLid, `${rawName}${rateInfo}`);
          }
        });
      }

      if (Array.isArray(accData)) {
        accData.forEach((acc: any) => {
          const lid = acc.ledgerID || 7;
          const lname = acc.ledgerName || 'बचत ठेव';
          if (lid > 0 && !uniqueLedgerMap.has(lid)) {
            uniqueLedgerMap.set(lid, lname);
          }
        });
      }

      setLedgers(
        Array.from(uniqueLedgerMap.entries()).map(([ledgerID, ledgerName]) => ({
          ledgerID,
          ledgerName,
        }))
      );
    } catch (err) {
      console.error('Error fetching data:', err);
    }
  };

  const renderPdfFromData = async (data: any, preset: CbsPaperPreset = paperPreset) => {
    const activeSanstha = data?.sansthaDetail || sansthaDetail;
    const payload = buildSavingKhatavaniPdfRequest({
      sansthaDetail: activeSanstha,
      fromDate,
      toDate,
      reportData: data,
      paperPreset: preset,
    });
    const blob = await postQuestPdfBlob('/api/ReportPdf/SavingKhatavani', payload, user?.token);
    const nextUrl = URL.createObjectURL(blob);
    if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    pdfUrlRef.current = nextUrl;
    setPdfUrl(nextUrl);
  };

  const handleViewReport = async () => {
    if (!selectedAccount?.value) {
      setError('कृपया बचत खाते निवडा (Select Account).');
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      let url = `/api/Reports/SavingKhatavani/${selectedAccount.value}?`;
      if (fromDate) url += `fromDate=${fromDate}&`;
      if (toDate) url += `toDate=${toDate}&`;

      const response = await axios.get(url);
      setReportData(response.data);
      await renderPdfFromData(response.data, paperPreset);
    } catch (err: any) {
      console.error('Error fetching report:', err);
      setError(err?.message || 'माहिती उपलब्ध नाही किंवा QuestPDF तयार करताना त्रुटी आली.');
      setReportData(null);
    } finally {
      setIsLoading(false);
    }
  };

  // Re-generate PDF when paper preset changes if data is already loaded
  useEffect(() => {
    if (!reportData) return;
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      try {
        const activeSanstha = reportData?.sansthaDetail || sansthaDetail;
        const payload = buildSavingKhatavaniPdfRequest({
          sansthaDetail: activeSanstha,
          fromDate,
          toDate,
          reportData,
          paperPreset,
        });
        const blob = await postQuestPdfBlob('/api/ReportPdf/SavingKhatavani', payload, user?.token);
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
  }, [paperPreset]);

  const handleDeleteOrphanFromReport = async (row: any) => {
    if (!row?.transactionID) return;
    if (row.hasLiveLinkedFd) {
      alert(`संलग्न मुदत ठेव खाते क्र. '${row.linkedFdAccountNo}' सिस्टीममध्ये अस्तित्वात आहे. प्रथम मुदत ठेव खाते किंवा तिचे व्हाउचर डिलीट करा.`);
      return;
    }
    const amtFormatted = Number(row.debit || row.credit || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });
    const confirmMsg =
      `व्हाउचर नसलेली अनाथ (Orphan) बचत नोंद खतावणीतून कायमची डिलीट करायची आहे का?\n\n` +
      `दिनांक: ${formatDisplayDate(row.date)}\n` +
      `रक्कम: ₹${amtFormatted}\n` +
      `तपशील: ${row.particulars || '-'}\n\n` +
      `टीप: ही नोंद काढून बचत खात्याची शिल्लक व पुढील व्यवहारांची शिल्लक अचूक पूर्ववत केली जाईल.`;
    if (!window.confirm(confirmMsg)) return;

    try {
      const res = await axios.delete(`/api/SavingTransactions/${row.transactionID}`);
      alert(res.data?.message || 'अनाथ बचत नोंद यशस्वीरीत्या डिलीट करून खात्याची शिल्लक पूर्ववत केली आहे.');
      await Promise.all([handleViewReport(), fetchData()]);
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || err.message || 'नोंद डिलीट करताना त्रुटी आली.';
      alert(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
  };

  const ledgerOptions = ledgers.map((l) => ({
    value: l.ledgerID.toString(),
    label: l.ledgerName,
  }));

  const extractCifSortKey = (raw?: string | null): { empty: number; num: number; text: string } => {
    const str = String(raw ?? '').trim();
    if (!str || str === '-') return { empty: 1, num: Number.MAX_SAFE_INTEGER, text: '' };
    const digits = str.replace(/\D/g, '');
    return {
      empty: 0,
      num: digits ? Number(digits) : Number.MAX_SAFE_INTEGER,
      text: str.toLowerCase(),
    };
  };

  const filteredAccounts = (
    selectedLedger
      ? accounts.filter((a) => String(a.ledgerID || 7) === selectedLedger.value)
      : accounts
  )
    .slice()
    .sort((a, b) => {
      const ka = extractCifSortKey(a.cifNo);
      const kb = extractCifSortKey(b.cifNo);
      if (ka.empty !== kb.empty) return ka.empty - kb.empty;
      if (ka.num !== kb.num) return ka.num - kb.num;
      return ka.text.localeCompare(kb.text) || String(a.accountNo || '').localeCompare(String(b.accountNo || ''));
    });

  const accountOptions = filteredAccounts
    .map((a) => {
      const id = a.savingAccountID || a.savingAccountId;
      const oldAcc = a.oldAccountNo || a.legacyAccountNumber ? ` (जुने: ${a.oldAccountNo || a.legacyAccountNumber})` : '';
      const cif = a.cifNo ? `[${a.cifNo}] ` : '';
      const name = a.customerName || '';
      const bal = ` - शिल्लक: ₹${fmtSavingAmt(a.currentBalance)}`;
      return {
        value: id ? id.toString() : '',
        label: `${cif}${a.accountNo}${oldAcc} - ${name}${bal}`,
      };
    })
    .filter((o) => o.value !== '');

  const transactions: any[] = reportData?.transactions || [];
  const totalDebit = transactions.reduce((sum, t) => sum + Number(t.debit || 0), 0);
  const totalCredit = transactions.reduce((sum, t) => sum + Number(t.credit || 0), 0);
  const latestBalance = transactions.length > 0 ? Number(transactions[transactions.length - 1].balance || 0) : 0;
  const orphanCount = transactions.filter((t) => Boolean(t.isOrphanEntry)).length;

  const handleExportExcel = () => {
    if (!reportData || transactions.length === 0) {
      alert('एक्सपोर्ट करण्यासाठी माहिती नाही.');
      return;
    }

    const excelData = transactions.map((row: any, idx: number) => ({
      'अ.क्र.': idx + 1,
      'दिनांक': formatDisplayDate(row.date),
      'तपशील': row.particulars,
      'नावे (Debit ₹)': row.debit || 0,
      'जमा (Credit ₹)': row.credit || 0,
      'शिल्लक (Balance ₹)': row.balance || 0,
    }));

    excelData.push({
      'अ.क्र.': '' as any,
      'दिनांक': '',
      'तपशील': 'एकूण व्यवहार बेरीज (Total):',
      'नावे (Debit ₹)': totalDebit,
      'जमा (Credit ₹)': totalCredit,
      'शिल्लक (Balance ₹)': latestBalance,
    });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'बचत खतावणी');
    XLSX.writeFile(workbook, `Saving_Khatavani_${reportData.accountNo || 'Acc'}.xlsx`);
  };

  const handleClose = () => {
    if (isStandalone) {
      window.close();
      setTimeout(() => {
        if (!window.closed) onClose?.();
      }, 150);
      return;
    }
    onClose?.();
  };

  const toolbarControls = (
    <>
      <div className="w-36 sm:w-44 shrink-0">
        <Select
          options={ledgerOptions}
          value={selectedLedger}
          onChange={(val) => {
            setSelectedLedger(val);
            setSelectedAccount(null);
          }}
          placeholder="-- योजना --"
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

  const extraRightControls = (
    <button
      type="button"
      onClick={() => setViewMode(viewMode === 'pdf' ? 'table' : 'pdf')}
      disabled={!reportData}
      className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
      title={viewMode === 'pdf' ? 'इंटरअ‍ॅक्टिव्ह यादी (अनाथ नोंदी डिलीट करण्यासाठी)' : 'QuestPDF पहा'}
    >
      {viewMode === 'pdf' ? <Table2 size={12} /> : <FileText size={12} />}
      <span className="hidden xl:inline">{viewMode === 'pdf' ? 'इंटरअ‍ॅक्टिव्ह यादी' : 'PDF पहा'}</span>
      {viewMode === 'pdf' && orphanCount > 0 && (
        <span className="px-1 rounded-full bg-amber-300 text-amber-950 text-[9.5px] font-black leading-tight">
          {orphanCount}
        </span>
      )}
    </button>
  );

  if (viewMode === 'table' && reportData) {
    return (
      <div className={`flex flex-col ${isStandalone ? 'h-screen' : 'h-[calc(100vh-56px)]'} w-full overflow-hidden bg-slate-100`}>
        {/* Consistent themed toolbar */}
        <div
          style={{ background: 'var(--cbs-brand-gradient)' }}
          className="flex flex-nowrap items-center gap-1.5 px-2.5 py-1 text-white shadow-md shrink-0 z-10 overflow-x-auto whitespace-nowrap"
        >
          <div className="font-bold text-xs tracking-tight shrink-0 mr-1">बचत ठेव खतावणी</div>
          {toolbarControls}
          <button
            type="button"
            onClick={handleViewReport}
            disabled={isLoading}
            className="h-6 px-3 rounded bg-white hover:bg-amber-50 text-[11px] font-bold shadow cursor-pointer disabled:opacity-60 shrink-0"
            style={{ color: 'var(--color-primary)' }}
          >
            {isLoading ? 'लोड...' : 'पहा'}
          </button>
          <div className="flex-1 min-w-[4px]" />
          {extraRightControls}
          <button
            type="button"
            onClick={handleExportExcel}
            className="h-6 px-2 rounded bg-emerald-600/90 hover:bg-emerald-600 text-white border border-white/30 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <FileSpreadsheet size={13} />
            <span className="hidden xl:inline">एक्सेल</span>
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="w-6 h-6 rounded bg-white/20 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>

        {/* Scrollable Interactive Table (preserves Orphan Deletion workflow) */}
        <div className="flex-1 overflow-auto p-3 sm:p-4">
          <div className="max-w-5xl mx-auto bg-white border border-slate-300 rounded shadow-xs overflow-hidden">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-3 bg-slate-50 border-b border-slate-200 text-xs">
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">बचत खाते क्र.</span>
                <strong className="font-mono text-slate-900">{reportData.accountNo}</strong>
                {reportData.oldAccountNo && (
                  <span className="text-[10px] text-amber-900 bg-amber-100 border border-amber-300 rounded px-1 ml-1 font-bold">
                    जुने: {reportData.oldAccountNo}
                  </span>
                )}
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">खातेदाराचे नाव</span>
                <strong className="text-slate-900 truncate block">
                  {reportData.customerName} {reportData.cifNo ? `[${reportData.cifNo}]` : ''}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">योजना / व्याजदर</span>
                <strong className="text-slate-900 truncate block">
                  {reportData.schemeName || reportData.ledgerName || 'बचत ठेव'}
                  {reportData.interestRate > 0 ? ` (${reportData.interestRate}%)` : ''}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold">किमान शिल्लक</span>
                <strong className="font-mono text-slate-900">₹ {fmtSavingAmt(reportData.minimumBalance ?? 0)}</strong>
              </div>
              <div className="sm:text-right">
                <span className="text-slate-500 block text-[10px] font-semibold">सध्याची / उपलब्ध बाकी</span>
                <strong className="font-mono text-emerald-700">₹ {fmtSavingAmt(latestBalance)}</strong>
                <span className="block text-[10px] font-mono text-slate-600">
                  उपलब्ध: ₹ {fmtSavingAmt(Math.max(0, latestBalance - Number(reportData.lienAmount ?? 0) - Number(reportData.minimumBalance ?? 0)))}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-900 border-b border-slate-300 font-bold">
                    <th className="py-1.5 px-2 border-r border-slate-200 w-[13%] text-center">दिनांक</th>
                    <th className="py-1.5 px-3 border-r border-slate-200 w-[45%] text-left">तपशील (Particulars)</th>
                    <th className="py-1.5 px-2 border-r border-slate-200 w-[14%] text-right">नावे (Dr ₹)</th>
                    <th className="py-1.5 px-2 border-r border-slate-200 w-[14%] text-right">जमा (Cr ₹)</th>
                    <th className="py-1.5 px-3 w-[14%] text-right">शिल्लक (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((row: any, idx: number) => (
                    <tr key={idx} className="border-b border-slate-200 hover:bg-slate-50 text-[11.5px]">
                      <td className="py-1.5 px-2 border-r border-slate-200 text-center font-mono whitespace-nowrap">
                        {formatDisplayDate(row.date)}
                      </td>
                      <td className="py-1.5 px-3 border-r border-slate-200 text-left">
                        <span>{row.particulars}</span>
                        {row.passingStatus && (
                          <span
                            className={`inline-block ml-1.5 px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${
                              row.passingStatus === 'Pending'
                                ? 'bg-amber-100 text-amber-800 border-amber-300'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            }`}
                          >
                            {row.passingStatus === 'Pending' ? 'प्रलंबित' : 'मंजूर'}
                          </span>
                        )}
                        {row.isOrphanEntry && (
                          <span className="inline-flex items-center gap-1 ml-1.5">
                            {row.hasLiveLinkedFd ? (
                              <span
                                className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-50 text-amber-800 border border-amber-300"
                                title={`संलग्न FD खाते क्र. ${row.linkedFdAccountNo} सिस्टीममध्ये अस्तित्वात आहे`}
                              >
                                संलग्न FD ({row.linkedFdAccountNo}) अस्तित्वात
                              </span>
                            ) : (
                              canDeleteOrphanSavingTxn && row.transactionID && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteOrphanFromReport(row)}
                                  className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 inline-flex items-center gap-0.5 cursor-pointer"
                                  title="व्हाउचर व FD नसलेली अनाथ बचत नोंद डिलीट करा"
                                >
                                  <Trash2 className="w-2.5 h-2.5" />
                                  <span>अनाथ नोंद डिलीट करा</span>
                                </button>
                              )
                            )}
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono text-rose-700 font-semibold">
                        {row.debit > 0 ? fmtSavingAmt(row.debit) : '-'}
                      </td>
                      <td className="py-1.5 px-2 border-r border-slate-200 text-right font-mono text-emerald-700 font-semibold">
                        {row.credit > 0 ? fmtSavingAmt(row.credit) : '-'}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono font-bold text-slate-900">
                        {fmtSavingAmt(row.balance)}
                      </td>
                    </tr>
                  ))}
                  {transactions.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500 font-semibold">
                        <PiggyBank size={26} className="mx-auto mb-1 text-slate-300" />
                        या कालावधीत कोणतेही बचत व्यवहार आढळले नाहीत.
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-300 text-xs">
                    <td colSpan={2} className="py-2 px-3 text-right border-r border-slate-200">
                      एकूण व्यवहार / अखेर शिल्लक:
                    </td>
                    <td className="py-2 px-2 text-right font-mono text-rose-700 border-r border-slate-200">
                      ₹ {fmtSavingAmt(totalDebit)}
                    </td>
                    <td className="py-2 px-2 text-right font-mono text-emerald-700 border-r border-slate-200">
                      ₹ {fmtSavingAmt(totalCredit)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-emerald-800 bg-emerald-50">
                      ₹ {fmtSavingAmt(latestBalance)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <CbsQuestPdfReportViewer
      title="बचत ठेव खतावणी"
      pdfUrl={pdfUrl}
      filename={`Saving_Khatavani_${reportData?.accountNo || 'Acc'}_${fromDate}_to_${toDate}.pdf`}
      loading={isLoading}
      loadingText="बचत ठेव खतावणी QuestPDF तयार होत आहे..."
      error={error}
      onView={handleViewReport}
      onExportExcel={handleExportExcel}
      hasData={Boolean(reportData)}
      onClose={onClose}
      toolbarControls={toolbarControls}
      extraRightControls={extraRightControls}
    />
  );
}
