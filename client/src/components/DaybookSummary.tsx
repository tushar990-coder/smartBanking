import React, { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getBusinessDateStr } from '../utils/businessDateUtils';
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
  shiftYmdDays,
} from '../utils/cbsPdfReportUtils';

export interface DaybookSummaryProps {
  onClose?: () => void;
}

interface DaybookSummaryLedgerDto {
  ledgerId: number;
  ledgerName: string;
  voucherNo?: string;
  memberDetails?: string;
  narration?: string;
  receiptCash: number;
  receiptTransfer: number;
  receiptTotal: number;
  paymentCash: number;
  paymentTransfer: number;
  paymentTotal: number;
}

interface DaybookSummaryGroupDto {
  groupId: number;
  groupName: string;
  ledgers: DaybookSummaryLedgerDto[];
}

interface DaybookSummaryResponseDto {
  openingBalance: number;
  closingBalance: number;
  groups: DaybookSummaryGroupDto[];
  totalReceiptsCash: number;
  totalReceiptsTransfer: number;
  totalPaymentsCash: number;
  totalPaymentsTransfer: number;
}

export default function DaybookSummary({ onClose }: DaybookSummaryProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const initialBizDate = getBusinessDateStr(user?.businessDate);
  const [scope, setScope] = useState<'all' | 'branch'>(isHOUser ? (effectiveBranch === null ? 'all' : 'branch') : 'branch');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    effectiveBranch === null ? (lockedBranchId ? String(lockedBranchId) : '') : String(effectiveBranch)
  );
  const [voucherStatus, setVoucherStatus] = useState<'approved' | 'pending' | 'all'>('approved');
  const [isRangeMode, setIsRangeMode] = useState<boolean>(false);
  const [singleDate, setSingleDate] = useState<string>(initialBizDate);
  const [fromDate, setFromDate] = useState<string>(initialBizDate);
  const [toDate, setToDate] = useState<string>(initialBizDate);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');

  const [branches, setBranches] = useState<any[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [pages, setPages] = useState<{ date: string; data: DaybookSummaryResponseDto }[]>([]);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('DaybookSummary.pdf');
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
        console.error('Failed to init DaybookSummary metadata:', err);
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

  const loadReport = async (overrides?: { singleDate?: string; isRangeMode?: boolean }) => {
    setLoading(true);
    setError(null);

    const effRange = overrides?.isRangeMode ?? isRangeMode;
    const effSingle = overrides?.singleDate ?? singleDate;
    const effFrom = effRange ? fromDate : effSingle;
    const effTo = effRange ? toDate : effSingle;
    const effScope = !isHOUser ? 'branch' : scope;
    const effBranchId = !isHOUser ? String(lockedBranchId || user?.branchID || selectedBranchId) : selectedBranchId;
    const { format, orientation } = parsePaperPreset(paperPreset);

    try {
      let url = `/api/Reports/DaybookSummaryBatch?date=${effFrom}&toDate=${effTo}&voucherStatus=${voucherStatus}`;
      if (effScope === 'branch' && effBranchId && effBranchId !== 'all') {
        url += `&branchId=${effBranchId}`;
      }

      let res = await fetch(url, { headers: getPdfAuthHeaders(user?.token) });
      if (res.status === 401) throw new UnauthorizedPdfError();

      let fetchedPages: { date: string; data: DaybookSummaryResponseDto }[] = [];
      if (res.ok) {
        const batchData = await res.json();
        fetchedPages = (batchData?.days || []).map((d: any) => ({ date: d.date, data: d.data }));
      } else if (res.status === 404) {
        let fallbackUrl = `/api/Reports/DaybookSummary?date=${effFrom}&toDate=${effTo}&voucherStatus=${voucherStatus}`;
        if (effScope === 'branch' && effBranchId && effBranchId !== 'all') {
          fallbackUrl += `&branchId=${effBranchId}`;
        }
        const fbRes = await fetch(fallbackUrl, { headers: getPdfAuthHeaders(user?.token) });
        if (fbRes.status === 401) throw new UnauthorizedPdfError();
        if (!fbRes.ok) throw new Error(`डेटा मिळाला नाही (${fbRes.status})`);
        fetchedPages = [{ date: effFrom, data: await fbRes.json() }];
      } else {
        throw new Error(`डेटा मिळाला नाही (${res.status})`);
      }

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
        '/api/ReportPdf/DaybookSummary',
        {
          format,
          orientation,
          voucherStatus,
          sansthaName: s?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(s),
          registrationNo: s?.registrationNo || '-',
          registrationDate: s?.registrationDate ? formatDateDmy(s.registrationDate) : '-',
          branchName,
          pages: fetchedPages.map((p) => ({
            date: p.date,
            openingBalance: p.data?.openingBalance ?? 0,
            closingBalance: p.data?.closingBalance ?? 0,
            totalReceiptsCash: p.data?.totalReceiptsCash ?? 0,
            totalReceiptsTransfer: p.data?.totalReceiptsTransfer ?? 0,
            totalPaymentsCash: p.data?.totalPaymentsCash ?? 0,
            totalPaymentsTransfer: p.data?.totalPaymentsTransfer ?? 0,
            groups: (p.data?.groups || []).map((g) => ({
              groupId: g.groupId,
              groupName: g.groupName,
              ledgers: (g.ledgers || []).map((l) => ({
                ledgerId: l.ledgerId,
                ledgerName: l.ledgerName,
                receiptCash: l.receiptCash || 0,
                receiptTransfer: l.receiptTransfer || 0,
                receiptTotal: l.receiptTotal || 0,
                paymentCash: l.paymentCash || 0,
                paymentTransfer: l.paymentTransfer || 0,
                paymentTotal: l.paymentTotal || 0,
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
      setFilename(`DaybookSummary_${format}_${orientTag}_${effFrom}_to_${effTo}.pdf`);
    } catch (err: any) {
      if (err instanceof UnauthorizedPdfError && pdfUrlRef.current) {
        toast.error(err.message);
        return;
      }
      setError(err?.message || 'रोजकीर्द सारांश लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportExcel = () => {
    if (pages.length === 0) return;
    const s = sansthaRef.current || sansthaDetail;
    const bList = branchesRef.current.length > 0 ? branchesRef.current : branches;
    const activeBranchObj = bList.find((b) => String(b.branchID) === String(selectedBranchId));
    const branchName = scope === 'all' ? 'सर्व शाखा (एकत्रित)' : (activeBranchObj?.branchName || 'मुख्य शाखा');
    const effFrom = isRangeMode ? fromDate : singleDate;
    const effTo = isRangeMode ? toDate : singleDate;

    const rows: any[][] = [];
    pages.forEach((page) => {
      const data = page.data;
      rows.push([s?.sansthaName || '']);
      rows.push([buildCleanAddressLine(s)]);
      rows.push([`रोजकीर्द सारांश (Daybook Summary) - दिनांक: ${formatDateDmy(page.date)}`]);
      rows.push([`शाखा: ${branchName}`]);
      rows.push([]);
      rows.push(['ले.नं.', 'खातेवहीचे नाव', 'जमा रोख (₹)', 'जमा वर्ग (₹)', 'जमा एकूण (₹)', 'नावे रोख (₹)', 'नावे वर्ग (₹)', 'नावे एकूण (₹)']);
      (data.groups || []).forEach((g) => {
        rows.push(['', g.groupName.toUpperCase(), '', '', '', '', '', '']);
        (g.ledgers || []).forEach((l) => {
          rows.push([l.ledgerId, l.ledgerName, l.receiptCash || 0, l.receiptTransfer || 0, l.receiptTotal || 0, l.paymentCash || 0, l.paymentTransfer || 0, l.paymentTotal || 0]);
        });
      });
      rows.push(['', 'एकूण व्यवहार', data.totalReceiptsCash, data.totalReceiptsTransfer, data.totalReceiptsCash + data.totalReceiptsTransfer, data.totalPaymentsCash, data.totalPaymentsTransfer, data.totalPaymentsCash + data.totalPaymentsTransfer]);
      rows.push(['', 'आरंभीची / अखेरची शिल्लक', data.openingBalance, 0, data.openingBalance, data.closingBalance, 0, data.closingBalance]);
      rows.push(['', 'सर्व एकूण', data.totalReceiptsCash + data.openingBalance, data.totalReceiptsTransfer, data.totalReceiptsCash + data.totalReceiptsTransfer + data.openingBalance, data.totalPaymentsCash + data.closingBalance, data.totalPaymentsTransfer, data.totalPaymentsCash + data.totalPaymentsTransfer + data.closingBalance]);
      rows.push([]);
    });

    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Daybook Summary');
    XLSX.writeFile(wb, `DaybookSummary_${effFrom}_to_${effTo}.xlsx`);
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
      title="रोजकीर्द सारांश (Daybook Summary)"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText="QuestPDF रोजकीर्द सारांश तयार होत आहे..."
      error={error}
      onView={() => loadReport()}
      onExportExcel={handleExportExcel}
      hasData={pages.length > 0}
      onClose={onClose}
      toolbarControls={
        <>
          <div className="flex items-center gap-1.5 bg-white/95 text-gray-800 rounded px-2 py-0.5 text-[11px] font-semibold shadow-sm shrink-0">
            <label className="flex items-center gap-1 cursor-pointer">
              <input type="radio" name="dbsum-scope" checked={scope === 'all' && isHOUser} disabled={!isHOUser} onChange={() => setScope('all')} style={{ accentColor: 'var(--color-primary)' }} />
              <span>एकत्रित</span>
            </label>
            <label className="flex items-center gap-1 cursor-pointer">
              <input type="radio" name="dbsum-scope" checked={scope === 'branch' || !isHOUser} onChange={() => setScope('branch')} style={{ accentColor: 'var(--color-primary)' }} />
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

          <select value={voucherStatus} onChange={(e) => setVoucherStatus(e.target.value as 'approved' | 'pending' | 'all')} className="h-6 rounded bg-white text-gray-800 px-1.5 text-[11px] font-semibold shadow-sm shrink-0 cursor-pointer">
            <option value="approved">पक्की</option>
            <option value="pending">कच्ची</option>
            <option value="all">एकत्रित</option>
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
