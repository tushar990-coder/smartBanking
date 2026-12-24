import React, { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { filterBankAccountLedgers, RawLedgerItem } from '../utils/bankLedgerUtils';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  buildCleanAddressLine,
  formatDateDmy,
  getPdfAuthHeaders,
  getTodayYmd,
  parsePaperPreset,
  postQuestPdfBlob,
  shiftYmdDays,
} from '../utils/cbsPdfReportUtils';

export interface CashBookReportProps {
  onClose?: () => void;
}

interface CashBookEntry {
  voucherNo: string;
  details: string;
  amount: number;
}

interface CashBookGroup {
  ledgerId: number;
  ledgerName: string;
  totalAmount: number;
  entries: CashBookEntry[];
}

interface CashBookResponse {
  openingBalance: number;
  openingType: string;
  closingBalance: number;
  closingType: string;
  receipts: CashBookGroup[];
  payments: CashBookGroup[];
  totalReceipts: number;
  totalPayments: number;
}

export default function CashBookReport({ onClose }: CashBookReportProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const initialDate = user?.businessDate ? user.businessDate.split('T')[0] : getTodayYmd();
  const [scope, setScope] = useState<'all' | 'branch'>(isHOUser ? (effectiveBranch === null ? 'all' : 'branch') : 'branch');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    effectiveBranch === null ? (lockedBranchId ? String(lockedBranchId) : '') : String(effectiveBranch)
  );
  const [bookMode, setBookMode] = useState<'Cash' | 'Bank'>('Cash');
  const [bankLedgers, setBankLedgers] = useState<RawLedgerItem[]>([]);
  const [selectedBankLedgerId, setSelectedBankLedgerId] = useState<string>('all');
  const [reportViewType, setReportViewType] = useState<'detailed' | 'ledger-wise'>('detailed');
  const [sideFilter, setSideFilter] = useState<'both' | 'receipt' | 'payment'>('both');
  const [isRangeMode, setIsRangeMode] = useState<boolean>(false);
  const [singleDate, setSingleDate] = useState<string>(initialDate);
  const [fromDate, setFromDate] = useState<string>(initialDate);
  const [toDate, setToDate] = useState<string>(initialDate);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');

  const [branches, setBranches] = useState<any[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [pages, setPages] = useState<{ date: string; data: CashBookResponse }[]>([]);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('CashBook.pdf');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const pdfUrlRef = useRef<string | null>(null);
  const branchesRef = useRef<any[]>([]);
  const sansthaRef = useRef<any>(null);
  const bankLedgersRef = useRef<RawLedgerItem[]>([]);
  const hasAutoLoadedRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const [bRes, sRes, lRes] = await Promise.all([
          fetch('/api/Branches', { headers: getPdfAuthHeaders(user?.token) }),
          fetch('/api/SansthaDetails', { headers: getPdfAuthHeaders(user?.token) }),
          fetch('/api/Ledgers', { headers: getPdfAuthHeaders(user?.token) }),
        ]);
        if (active && bRes.ok) {
          const bList = await bRes.json();
          setBranches(bList);
          branchesRef.current = bList;
          if (!selectedBranchId && bList.length > 0) {
            setSelectedBranchId(String(lockedBranchId || bList[0].branchID));
          }
        }
        if (active && sRes.ok) {
          const sList = await sRes.json();
          if (Array.isArray(sList) && sList.length > 0) {
            setSansthaDetail(sList[0]);
            sansthaRef.current = sList[0];
          }
        }
        if (active && lRes.ok) {
          const raw = await lRes.json();
          const filtered = filterBankAccountLedgers(Array.isArray(raw) ? raw : []);
          setBankLedgers(filtered);
          bankLedgersRef.current = filtered;
        }
      } catch (err) {
        console.error('Failed to init CashBook metadata:', err);
      } finally {
        if (active && !hasAutoLoadedRef.current) {
          hasAutoLoadedRef.current = true;
          loadReport();
        }
      }
    };
    init();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!isHOUser && user?.branchID) {
      setScope('branch');
      setSelectedBranchId(String(user.branchID));
    }
  }, [user?.branchID, isHOUser]);

  const getSelectedBankLabel = (mode: 'Cash' | 'Bank', bankId: string) => {
    if (mode !== 'Bank') return '';
    if (bankId === 'all') return 'सर्व बँक खाती';
    const list = bankLedgersRef.current.length > 0 ? bankLedgersRef.current : bankLedgers;
    const matched = list.find((b) => String(b.ledgerID) === bankId);
    return matched ? `${matched.ledgerID} - ${matched.ledgerName}` : '';
  };

  const loadReport = async (overrides?: {
    singleDate?: string;
    isRangeMode?: boolean;
    bookMode?: 'Cash' | 'Bank';
    bankLedgerId?: string;
  }) => {
    setLoading(true);
    setError(null);

    const effRange = overrides?.isRangeMode ?? isRangeMode;
    const effSingle = overrides?.singleDate ?? singleDate;
    const effFrom = effRange ? fromDate : effSingle;
    const effTo = effRange ? toDate : effSingle;
    const effScope = !isHOUser ? 'branch' : scope;
    const effBranchId = !isHOUser ? String(lockedBranchId || user?.branchID || selectedBranchId) : selectedBranchId;
    const effMode = overrides?.bookMode ?? bookMode;
    const effBankId = overrides?.bankLedgerId ?? selectedBankLedgerId;
    const { format, orientation } = parsePaperPreset(paperPreset);

    try {
      let url = `/api/Reports/CashBookBatch?date=${effFrom}&toDate=${effTo}&bookMode=${effMode}`;
      if (effScope === 'branch' && effBranchId && effBranchId !== 'all') {
        url += `&branchId=${effBranchId}`;
      }
      if (effMode === 'Bank' && effBankId !== 'all') {
        url += `&bankLedgerId=${effBankId}`;
      }

      const res = await fetch(url, { headers: getPdfAuthHeaders(user?.token) });
      if (res.status === 401) throw new UnauthorizedPdfError();
      if (!res.ok) throw new Error(`डेटा मिळाला नाही (${res.status})`);

      const batchData = await res.json();
      const fetchedPages: { date: string; data: CashBookResponse }[] = (batchData?.days || []).map((d: any) => ({
        date: d.date,
        data: d.data,
      }));

      if (fetchedPages.length === 0) {
        setPages([]);
        throw new Error('या तारखांमध्ये कोणताही व्यवहार आढळला नाही.');
      }

      setPages(fetchedPages);

      const s = sansthaRef.current || sansthaDetail;
      const bList = branchesRef.current.length > 0 ? branchesRef.current : branches;
      const activeBranchObj = bList.find((b) => String(b.branchID) === String(effBranchId));
      const branchName = effScope === 'all' ? 'सर्व शाखा (एकत्रित)' : (activeBranchObj?.branchName || 'मुख्य शाखा');

      const blob = await postQuestPdfBlob(
        '/api/ReportPdf/CashBook',
        {
          format,
          orientation,
          bookMode: effMode,
          bankLedgerLabel: getSelectedBankLabel(effMode, effBankId),
          reportViewType,
          sideFilter,
          sansthaName: s?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(s),
          registrationNo: s?.registrationNo || '-',
          registrationDate: s?.registrationDate ? formatDateDmy(s.registrationDate) : '-',
          branchName,
          pages: fetchedPages.map((p) => ({
            date: p.date,
            openingBalance: p.data?.openingBalance ?? 0,
            openingType: p.data?.openingType || 'Dr',
            closingBalance: p.data?.closingBalance ?? 0,
            closingType: p.data?.closingType || 'Dr',
            totalReceipts: p.data?.totalReceipts ?? 0,
            totalPayments: p.data?.totalPayments ?? 0,
            receipts: (p.data?.receipts || []).map((g) => ({
              ledgerId: g.ledgerId,
              ledgerName: g.ledgerName,
              totalAmount: g.totalAmount,
              entries: (g.entries || []).map((e) => ({
                voucherNo: e.voucherNo,
                details: e.details,
                amount: e.amount,
              })),
            })),
            payments: (p.data?.payments || []).map((g) => ({
              ledgerId: g.ledgerId,
              ledgerName: g.ledgerName,
              totalAmount: g.totalAmount,
              entries: (g.entries || []).map((e) => ({
                voucherNo: e.voucherNo,
                details: e.details,
                amount: e.amount,
              })),
            })),
          })),
        },
        user?.token
      );

      const nextUrl = URL.createObjectURL(blob);
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);

      const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
      setFilename(`${effMode === 'Bank' ? 'BankBook' : 'CashBook'}_${format}_${orientTag}_${effFrom}_to_${effTo}.pdf`);
    } catch (err: any) {
      if (err instanceof UnauthorizedPdfError && pdfUrlRef.current) {
        toast.error(err.message);
        return;
      }
      setError(err?.message || 'रोख/बँक पुस्तक लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportExcel = () => {
    if (pages.length === 0) return;
    const s = sansthaRef.current || sansthaDetail;
    const effFrom = isRangeMode ? fromDate : singleDate;
    const effTo = isRangeMode ? toDate : singleDate;
    const rows: any[][] = [];
    const bookTitle = bookMode === 'Bank' ? `बँक पुस्तक (BANK BOOK) - ${getSelectedBankLabel(bookMode, selectedBankLedgerId)}` : 'रोख पुस्तक (CASH BOOK)';
    rows.push([s?.sansthaName || '']);
    rows.push([buildCleanAddressLine(s)]);
    rows.push([bookTitle]);
    rows.push([`कालावधी: ${formatDateDmy(effFrom)} ते ${formatDateDmy(effTo)}`]);
    rows.push([]);

    pages.forEach((page) => {
      const data = page.data;
      rows.push([`दिनांक: ${formatDateDmy(page.date)}`]);
      rows.push(['जमा / RECEIPT', '', '', '', 'नावे / PAYMENT', '', '', '']);
      rows.push(['ले.नं.', 'खाते नाव / तपशील', 'व्हाउचर क्र.', 'रक्कम (₹)', 'ले.नं.', 'खाते नाव / तपशील', 'व्हाउचर क्र.', 'रक्कम (₹)']);
      rows.push(['-', 'आरंभीची शिल्लक (Dr)', '', data.openingType === 'Dr' ? data.openingBalance : 0, '-', 'आरंभीची शिल्लक (Cr)', '', data.openingType === 'Cr' ? data.openingBalance : 0]);
      const rList: any[] = [];
      (data.receipts || []).forEach((g) => g.entries.forEach((e) => rList.push({ ledgerId: g.ledgerId, ledgerName: g.ledgerName, ...e })));
      const pList: any[] = [];
      (data.payments || []).forEach((g) => g.entries.forEach((e) => pList.push({ ledgerId: g.ledgerId, ledgerName: g.ledgerName, ...e })));
      const maxLen = Math.max(rList.length, pList.length);
      for (let i = 0; i < maxLen; i++) {
        const r = rList[i];
        const p = pList[i];
        rows.push([
          r ? r.ledgerId : '', r ? `${r.ledgerName} - ${r.details}` : '', r ? r.voucherNo : '', r ? r.amount : '',
          p ? p.ledgerId : '', p ? `${p.ledgerName} - ${p.details}` : '', p ? p.voucherNo : '', p ? p.amount : '',
        ]);
      }
      rows.push(['', 'अखेरची शिल्लक (Cr)', '', data.closingType === 'Cr' ? data.closingBalance : 0, '', 'अखेरची शिल्लक (Dr)', '', data.closingType === 'Dr' ? data.closingBalance : 0]);
      rows.push([]);
    });

    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, bookMode === 'Bank' ? 'Bank Book' : 'Cash Book');
    XLSX.writeFile(wb, `${bookMode === 'Bank' ? 'BankBook' : 'CashBook'}_${effFrom}_to_${effTo}.xlsx`);
  };

  const handleStepDate = (delta: number) => {
    const next = shiftYmdDays(singleDate, delta);
    setSingleDate(next);
    loadReport({ singleDate: next, isRangeMode: false });
  };

  const availableBranches =
    isHOUser || !lockedBranchId ? branches : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId));

  return (
    <CbsQuestPdfReportViewer
      title={bookMode === 'Bank' ? 'बँक पुस्तक (Bank Book)' : 'रोख पुस्तक (Cash Book)'}
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText={`QuestPDF ${bookMode === 'Bank' ? 'बँक पुस्तक' : 'रोख पुस्तक'} तयार होत आहे...`}
      error={error}
      onView={() => loadReport()}
      onExportExcel={handleExportExcel}
      hasData={pages.length > 0}
      onClose={onClose}
      toolbarControls={
        <>
          <select value={bookMode} onChange={(e) => { const m = e.target.value as 'Cash' | 'Bank'; setBookMode(m); loadReport({ bookMode: m }); }} className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-bold shadow-sm shrink-0 cursor-pointer">
            <option value="Cash">रोख पुस्तक</option>
            <option value="Bank">बँक पुस्तक</option>
          </select>

          {bookMode === 'Bank' && (
            <select value={selectedBankLedgerId} onChange={(e) => setSelectedBankLedgerId(e.target.value)} className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-medium shadow-sm shrink-0 max-w-[160px] cursor-pointer">
              <option value="all">सर्व बँक खाती</option>
              {bankLedgers.map((b) => (
                <option key={b.ledgerID} value={String(b.ledgerID)}>{b.ledgerID} - {b.ledgerName}</option>
              ))}
            </select>
          )}

          <div className="flex items-center gap-1.5 bg-white/95 text-gray-800 rounded px-2 py-0.5 text-[11px] font-semibold shadow-sm shrink-0">
            <label className="flex items-center gap-1 cursor-pointer">
              <input type="radio" name="cb-scope" checked={scope === 'all' && isHOUser} disabled={!isHOUser} onChange={() => setScope('all')} style={{ accentColor: 'var(--color-primary)' }} />
              <span>एकत्रित</span>
            </label>
            <label className="flex items-center gap-1 cursor-pointer">
              <input type="radio" name="cb-scope" checked={scope === 'branch' || !isHOUser} onChange={() => setScope('branch')} style={{ accentColor: 'var(--color-primary)' }} />
              <span>शाखा</span>
            </label>
            {(scope === 'branch' || !isHOUser) && (
              <select value={selectedBranchId} onChange={(e) => setSelectedBranchId(e.target.value)} disabled={!isHOUser} className="h-5 border border-gray-300 rounded px-1 text-[11px] font-medium bg-white text-gray-800 max-w-[130px] disabled:bg-gray-100">
                {availableBranches.map((b) => (
                  <option key={b.branchID} value={b.branchID}>{b.branchName}</option>
                ))}
              </select>
            )}
          </div>

          <select value={reportViewType} onChange={(e) => setReportViewType(e.target.value as 'detailed' | 'ledger-wise')} className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-semibold shadow-sm shrink-0 cursor-pointer">
            <option value="detailed">तपशीलवार</option>
            <option value="ledger-wise">खातेवहीनुसार</option>
          </select>

          <select value={sideFilter} onChange={(e) => setSideFilter(e.target.value as 'both' | 'receipt' | 'payment')} className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-semibold shadow-sm shrink-0 cursor-pointer">
            <option value="both">जमा - नावे</option>
            <option value="receipt">फक्त जमा</option>
            <option value="payment">फक्त नावे</option>
          </select>

          <label className="flex items-center gap-1 bg-white/95 text-gray-800 rounded px-1.5 py-0.5 text-[11px] font-semibold shadow-sm cursor-pointer shrink-0">
            <input type="checkbox" checked={isRangeMode} onChange={(e) => setIsRangeMode(e.target.checked)} style={{ accentColor: 'var(--color-primary)' }} />
            <span>रेंज</span>
          </label>

          {!isRangeMode ? (
            <div className="flex items-center gap-1 bg-white/95 text-gray-800 rounded px-1 py-0.5 shadow-sm shrink-0">
              <button type="button" onClick={() => handleStepDate(-1)} disabled={loading} className="px-1.5 h-5 rounded bg-gray-100 hover:bg-gray-200 text-gray-800 text-[11px] font-bold cursor-pointer disabled:opacity-50">&lt;&lt;</button>
              <CbsDateInput maxToday value={singleDate} onChange={(e) => setSingleDate(e.target.value)} className="h-5 border border-gray-300 rounded px-1 text-[11px] font-medium bg-white text-gray-900 w-[106px]" />
              <button type="button" onClick={() => handleStepDate(1)} disabled={loading} className="px-1.5 h-5 rounded bg-gray-100 hover:bg-gray-200 text-gray-800 text-[11px] font-bold cursor-pointer disabled:opacity-50">&gt;&gt;</button>
            </div>
          ) : (
            <div className="flex items-center gap-1 bg-white/95 text-gray-800 rounded px-1.5 py-0.5 shadow-sm shrink-0">
              <CbsDateInput maxToday value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-5 border border-gray-300 rounded px-1 text-[11px] font-medium bg-white text-gray-900 w-[102px]" />
              <span className="text-[11px] font-bold text-gray-600">ते</span>
              <CbsDateInput maxToday value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-5 border border-gray-300 rounded px-1 text-[11px] font-medium bg-white text-gray-900 w-[102px]" />
            </div>
          )}

          <select value={paperPreset} onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)} className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-semibold shadow-sm shrink-0 cursor-pointer">
            <option value="a4-landscape">A4 लँडस्केप</option>
            <option value="legal-landscape">Legal लँडस्केप</option>
            <option value="a4-portrait">A4 पोर्ट्रेट</option>
            <option value="legal-portrait">Legal पोर्ट्रेट</option>
          </select>
        </>
      }
    />
  );
}
