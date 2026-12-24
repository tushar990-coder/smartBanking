import React, { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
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
  getTodayYmd,
  parsePaperPreset,
  postQuestPdfBlob,
  shiftYmdDays,
} from '../utils/cbsPdfReportUtils';

export interface LegacyDaybookProps {
  initialVoucherStatus?: 'approved' | 'pending';
  onClose?: () => void;
}

interface LegacyDaybookEntry {
  voucherNo: string;
  fullVoucherNo?: string | null;
  narration: string;
  cashAmount: number;
  transferAmount: number;
  status?: string;
  isCrossBranch?: boolean;
}

interface LegacyDaybookGroup {
  ledgerId: number;
  ledgerName: string;
  totalCash: number;
  totalTransfer: number;
  entries: LegacyDaybookEntry[];
}

interface LegacyDaybookResponse {
  openingBalance: number;
  closingBalance: number;
  receipts: LegacyDaybookGroup[];
  payments: LegacyDaybookGroup[];
  totalReceiptsCash: number;
  totalReceiptsTransfer: number;
  totalPaymentsCash: number;
  totalPaymentsTransfer: number;
}

const formatShortVoucherDisplay = (raw?: string | null): string => {
  if (!raw) return '';
  const v = raw.trim();
  if (!v) return '';
  if (v.length <= 14 && !/^\d{3}-[A-Z]+-\d{2}-\d{2}-\d+$/i.test(v)) return v;
  const stdMatch = v.match(/^(?:\d{2,4}-)?([A-Z]+)-\d{2}-\d{2}-0*(\d+)$/i);
  return stdMatch ? `${stdMatch[1].toUpperCase()}-${parseInt(stdMatch[2], 10)}` : v;
};

export default function LegacyDaybook({ initialVoucherStatus, onClose }: LegacyDaybookProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const getInitialStatus = (): 'approved' | 'pending' => {
    if (initialVoucherStatus) return initialVoucherStatus;
    const params = new URLSearchParams(window.location.search);
    const s = params.get('voucherStatus') || params.get('status');
    if (s === 'pending' || s === 'draft' || s === 'kacchi') return 'pending';
    return 'approved';
  };

  const initialCbsDate = user?.businessDate ? user.businessDate.split('T')[0] : getTodayYmd();
  const [scope, setScope] = useState<'all' | 'branch'>(isHOUser ? (effectiveBranch === null ? 'all' : 'branch') : 'branch');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    effectiveBranch === null ? (lockedBranchId ? String(lockedBranchId) : '') : String(effectiveBranch)
  );
  const [voucherStatus, setVoucherStatus] = useState<'approved' | 'pending'>(getInitialStatus);
  const [reportViewType, setReportViewType] = useState<'detailed' | 'ledger-wise'>('detailed');
  const [sideFilter, setSideFilter] = useState<'both' | 'receipt' | 'payment'>('both');
  const [isRangeMode, setIsRangeMode] = useState<boolean>(false);
  const [singleDate, setSingleDate] = useState<string>(initialCbsDate);
  const [fromDate, setFromDate] = useState<string>(initialCbsDate);
  const [toDate, setToDate] = useState<string>(initialCbsDate);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');

  const [branches, setBranches] = useState<any[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [pages, setPages] = useState<{ date: string; data: LegacyDaybookResponse }[]>([]);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('Legacy_Daybook.pdf');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const pdfUrlRef = useRef<string | null>(null);
  const branchesRef = useRef<any[]>([]);
  const sansthaRef = useRef<any>(null);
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
        const [bRes, sRes] = await Promise.all([
          fetch('/api/Branches', { headers: getPdfAuthHeaders(user?.token) }),
          fetch('/api/SansthaDetails', { headers: getPdfAuthHeaders(user?.token) }),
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
      } catch (err) {
        console.error('Failed to init LegacyDaybook metadata:', err);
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

  const loadReport = async (overrides?: {
    singleDate?: string;
    isRangeMode?: boolean;
    voucherStatus?: 'approved' | 'pending';
  }) => {
    setLoading(true);
    setError(null);

    const effRange = overrides?.isRangeMode ?? isRangeMode;
    const effSingle = overrides?.singleDate ?? singleDate;
    const effFrom = effRange ? fromDate : effSingle;
    const effTo = effRange ? toDate : effSingle;
    const effScope = !isHOUser ? 'branch' : scope;
    const effBranchId = !isHOUser ? String(lockedBranchId || user?.branchID || selectedBranchId) : selectedBranchId;
    const effStatus = overrides?.voucherStatus ?? voucherStatus;
    const { format, orientation } = parsePaperPreset(paperPreset);

    try {
      let url = `/api/Reports/LegacyDaybookBatch?date=${effFrom}&toDate=${effTo}&voucherStatus=${effStatus}`;
      if (effScope === 'branch' && effBranchId && effBranchId !== 'all') {
        url += `&branchId=${effBranchId}`;
      }

      const res = await fetch(url, { headers: getPdfAuthHeaders(user?.token) });
      if (res.status === 401) throw new UnauthorizedPdfError();
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        throw new Error(`डेटा मिळाला नाही (${res.status}: ${errTxt || 'Server error'})`);
      }

      const batchData = await res.json();
      const cleanedDays: { date: string; data: LegacyDaybookResponse }[] = (batchData?.days || []).map((day: { date: string; data: LegacyDaybookResponse }) => {
        const cleanGroups = (groups: LegacyDaybookGroup[] = []) =>
          groups
            .map((g) => {
              const cleanEntries = (g.entries || []).filter((e) => {
                const n = (e.narration || '').toLowerCase();
                return !n.includes('opening balance') && !n.includes('आरंभीची शिल्लक');
              });
              return {
                ...g,
                entries: cleanEntries,
                totalCash: cleanEntries.reduce((s, e) => s + (e.cashAmount || 0), 0),
                totalTransfer: cleanEntries.reduce((s, e) => s + (e.transferAmount || 0), 0),
              };
            })
            .filter((g) => g.entries.length > 0);
        return {
          date: day.date,
          data: {
            ...day.data,
            receipts: cleanGroups(day.data?.receipts || []),
            payments: cleanGroups(day.data?.payments || []),
          },
        };
      });

      if (cleanedDays.length === 0) {
        setPages([]);
        throw new Error('या तारखांमध्ये कोणताही लेगसी व्यवहार आढळला नाही.');
      }

      setPages(cleanedDays);

      const s = sansthaRef.current || sansthaDetail;
      const bList = branchesRef.current.length > 0 ? branchesRef.current : branches;
      const activeBranchObj = bList.find((b) => String(b.branchID) === String(effBranchId));
      const branchName = effScope === 'all' ? 'सर्व शाखा (एकत्रित)' : (activeBranchObj?.branchName || 'मुख्य शाखा');
      const customTitle = effStatus === 'pending' ? 'कच्ची लेगसी रोजकीर्द (LEGACY DRAFT)' : 'लेगसी रोजकीर्द (LEGACY DAYBOOK)';

      const blob = await postQuestPdfBlob(
        '/api/ReportPdf/Daybook',
        {
          format,
          orientation,
          voucherStatus: effStatus,
          reportViewType,
          sideFilter,
          customTitle,
          sansthaName: s?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(s),
          registrationNo: s?.registrationNo || '-',
          registrationDate: s?.registrationDate ? formatDateDmy(s.registrationDate) : '-',
          branchName,
          pages: cleanedDays.map((p) => ({
            date: p.date,
            openingBalance: p.data.openingBalance,
            closingBalance: p.data.closingBalance,
            totalReceiptsCash: p.data.totalReceiptsCash,
            totalReceiptsTransfer: p.data.totalReceiptsTransfer,
            totalPaymentsCash: p.data.totalPaymentsCash,
            totalPaymentsTransfer: p.data.totalPaymentsTransfer,
            receipts: p.data.receipts.map((g) => ({
              ledgerId: g.ledgerId,
              ledgerName: g.ledgerName,
              totalCash: g.totalCash,
              totalTransfer: g.totalTransfer,
              entries: g.entries.map((e) => ({
                voucherNo: formatShortVoucherDisplay(e.voucherNo),
                narration: e.narration,
                cashAmount: e.cashAmount,
                transferAmount: e.transferAmount,
                status: e.status,
                isCrossBranch: Boolean(e.isCrossBranch),
              })),
            })),
            payments: p.data.payments.map((g) => ({
              ledgerId: g.ledgerId,
              ledgerName: g.ledgerName,
              totalCash: g.totalCash,
              totalTransfer: g.totalTransfer,
              entries: g.entries.map((e) => ({
                voucherNo: formatShortVoucherDisplay(e.voucherNo),
                narration: e.narration,
                cashAmount: e.cashAmount,
                transferAmount: e.transferAmount,
                status: e.status,
                isCrossBranch: Boolean(e.isCrossBranch),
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
      setFilename(`Legacy_Daybook_${format}_${orientTag}_${effFrom}_to_${effTo}.pdf`);
    } catch (err: any) {
      if (err instanceof UnauthorizedPdfError && pdfUrlRef.current) {
        toast.error(err.message);
        return;
      }
      setError(err?.message || 'लेगसी रोजकीर्द लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportExcel = () => {
    if (pages.length === 0) return;
    const s = sansthaRef.current || sansthaDetail;
    const effFrom = isRangeMode ? fromDate : singleDate;
    const effTo = isRangeMode ? toDate : singleDate;
    let csv = `रजि.नं.,${s?.registrationNo || '-'}\nसंस्था नाव,${s?.sansthaName || ''}\nपत्ता,${buildCleanAddressLine(s)}\nअहवाल,लेगसी रोजकीर्द (Legacy Daybook)\nदिनांक,${formatDateDmy(effFrom)} ते ${formatDateDmy(effTo)}\n\n`;

    pages.forEach((page) => {
      csv += `--- दिनांक: ${formatDateDmy(page.date)} ---\nआरंभीची शिल्लक,${page.data.openingBalance}\nप्रकार,लेजर आयडी,लेजर नाव,संक्षिप्त व्हाउचर क्र.,तपशील,रोख,वर्ग,एकूण\n`;
      page.data.receipts.forEach((g) => g.entries.forEach((e) => { csv += `जमा,${g.ledgerId},"${g.ledgerName}",${formatShortVoucherDisplay(e.voucherNo)},"${e.narration || ''}",${e.cashAmount},${e.transferAmount},${e.cashAmount + e.transferAmount}\n`; }));
      page.data.payments.forEach((g) => g.entries.forEach((e) => { csv += `नावे,${g.ledgerId},"${g.ledgerName}",${formatShortVoucherDisplay(e.voucherNo)},"${e.narration || ''}",${e.cashAmount},${e.transferAmount},${e.cashAmount + e.transferAmount}\n`; }));
      csv += `\nएकूण जमा रोख,${page.data.totalReceiptsCash},वर्ग,${page.data.totalReceiptsTransfer}\nएकूण खर्च रोख,${page.data.totalPaymentsCash},वर्ग,${page.data.totalPaymentsTransfer}\nअखेरची शिल्लक,${page.data.closingBalance}\n\n`;
    });

    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `Legacy_Daybook_${effFrom}_to_${effTo}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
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
      title="लेगसी रोजकीर्द (Legacy Daybook)"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText="QuestPDF लेगसी रोजकीर्द तयार होत आहे..."
      error={error}
      onView={() => loadReport()}
      onExportExcel={handleExportExcel}
      hasData={pages.length > 0}
      onClose={onClose}
      toolbarControls={
        <>
          <div className="flex items-center gap-1.5 bg-white/95 text-gray-800 rounded px-2 py-0.5 text-[11px] font-semibold shadow-sm shrink-0">
            <label className="flex items-center gap-1 cursor-pointer">
              <input type="radio" name="legacy-db-scope" checked={scope === 'all' && isHOUser} disabled={!isHOUser} onChange={() => setScope('all')} style={{ accentColor: 'var(--color-primary)' }} />
              <span>एकत्रित</span>
            </label>
            <label className="flex items-center gap-1 cursor-pointer">
              <input type="radio" name="legacy-db-scope" checked={scope === 'branch' || !isHOUser} onChange={() => setScope('branch')} style={{ accentColor: 'var(--color-primary)' }} />
              <span>शाखा</span>
            </label>
            {(scope === 'branch' || !isHOUser) && (
              <select value={selectedBranchId} onChange={(e) => setSelectedBranchId(e.target.value)} disabled={!isHOUser} className="h-5 border border-gray-300 rounded px-1 text-[11px] font-medium bg-white text-gray-800 max-w-[140px] disabled:bg-gray-100">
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

          <select value={voucherStatus} onChange={(e) => setVoucherStatus(e.target.value as 'approved' | 'pending')} className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-semibold shadow-sm shrink-0 cursor-pointer">
            <option value="approved">पक्की</option>
            <option value="pending">कच्ची</option>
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
