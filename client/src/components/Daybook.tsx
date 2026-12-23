import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { exportDaybookPagesToPdf } from '../utils/daybookPdfExport';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';

export interface DaybookProps {
  initialVoucherStatus?: 'approved' | 'pending' | 'all';
}

type DaybookPaperPreset = 'a4-landscape' | 'legal-landscape' | 'a4-portrait' | 'legal-portrait';

type FlatSideRow =
  | { kind: 'group'; group: DaybookGroup; gIdx: number }
  | { kind: 'entry'; entry: DaybookEntry; gIdx: number; eIdx: number };

const flattenSideRows = (groups: DaybookGroup[], viewType: 'detailed' | 'ledger-wise'): FlatSideRow[] => {
  const rows: FlatSideRow[] = [];
  groups.forEach((group, gIdx) => {
    rows.push({ kind: 'group', group, gIdx });
    if (viewType === 'detailed') {
      group.entries.forEach((entry, eIdx) => {
        rows.push({ kind: 'entry', entry, gIdx, eIdx });
      });
    }
  });
  return rows;
};

interface DaybookEntry {
  voucherNo: string;
  narration: string;
  cashAmount: number;
  transferAmount: number;
  status?: string;
  branchId?: number;
  branchName?: string;
  isCrossBranch?: boolean;
  homeBranchId?: number;
}

interface DaybookGroup {
  ledgerId: number;
  ledgerName: string;
  totalCash: number;
  totalTransfer: number;
  entries: DaybookEntry[];
}

interface DaybookResponse {
  openingBalance: number;
  closingBalance: number;
  receipts: DaybookGroup[];
  payments: DaybookGroup[];
  totalReceiptsCash: number;
  totalReceiptsTransfer: number;
  totalPaymentsCash: number;
  totalPaymentsTransfer: number;
  voucherStatus?: string;
  isDraft?: boolean;
}

const getTodayDate = () => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export default function Daybook({ initialVoucherStatus }: DaybookProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const pagesAreaRef = useRef<HTMLDivElement>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [pdfProgressText, setPdfProgressText] = useState<string>('');
  const [reportViewType, setReportViewType] = useState<'detailed' | 'ledger-wise'>('detailed');
  const [paperPreset, setPaperPreset] = useState<DaybookPaperPreset>('a4-landscape');

  const paperFormat: 'a4' | 'legal' = paperPreset.startsWith('legal') ? 'legal' : 'a4';
  const paperOrientation: 'landscape' | 'portrait' = paperPreset.endsWith('portrait') ? 'portrait' : 'landscape';
  const isPortrait = paperOrientation === 'portrait';
  const cssPageSize = `${paperFormat === 'legal' ? 'legal' : 'A4'} ${paperOrientation}`;
  const pageScreenMaxWidth =
    paperPreset === 'legal-landscape'
      ? '355.6mm'
      : paperPreset === 'a4-landscape'
      ? '297mm'
      : paperPreset === 'legal-portrait'
      ? '215.9mm'
      : '210mm';
  const printFontSizePt = paperPreset === 'a4-landscape' ? '7.8pt' : '8.5pt';
  const paperShortLabel = paperFormat === 'legal' ? 'Legal' : 'A4';
  const paperTitleLabel =
    paperPreset === 'legal-landscape'
      ? 'Legal लँडस्केप'
      : paperPreset === 'a4-portrait'
      ? 'A4 पोर्ट्रेट'
      : paperPreset === 'legal-portrait'
      ? 'Legal पोर्ट्रेट'
      : 'A4 लँडस्केप';

  const getInitialStatus = (): 'approved' | 'pending' | 'all' => {
    if (initialVoucherStatus) return initialVoucherStatus;
    const params = new URLSearchParams(window.location.search);
    const s = params.get('voucherStatus') || params.get('status');
    if (s === 'pending' || s === 'draft') return 'pending';
    if (s === 'all') return 'all';
    return 'approved';
  };

  const initialCbsDate = user?.businessDate ? user.businessDate.split('T')[0] : getTodayDate();
  const hasSyncedBusinessDateRef = useRef<boolean>(Boolean(user?.businessDate));
  const [voucherStatus, setVoucherStatus] = useState<'approved' | 'pending' | 'all'>(getInitialStatus);
  const [fromDate, setFromDate] = useState<string>(initialCbsDate);
  const [toDate, setToDate] = useState<string>(initialCbsDate);
  const [pages, setPages] = useState<{ date: string; data: DaybookResponse }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sansthaName, setSansthaName] = useState<string>('');
  const [address, setAddress] = useState<string>('');
  const [registrationNo, setRegistrationNo] = useState<string>('');
  const [branches, setBranches] = useState<any[]>([]);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  useEffect(() => {
    fetchBranches();
    fetchSansthaName();
    fetchReport(getInitialStatus());
  }, []);

  useEffect(() => {
    if (initialVoucherStatus && initialVoucherStatus !== voucherStatus) {
      setVoucherStatus(initialVoucherStatus);
      fetchReport(initialVoucherStatus);
    }
  }, [initialVoucherStatus]);

  useEffect(() => {
    if (!isHOUser && user?.branchID) {
      setSelectedBranchId(user.branchID.toString());
    }
  }, [user?.branchID, isHOUser]);

  useEffect(() => {
    if (user?.businessDate && !hasSyncedBusinessDateRef.current) {
      hasSyncedBusinessDateRef.current = true;
      const bDate = user.businessDate.split('T')[0];
      setFromDate(bDate);
      setToDate(bDate);
      fetchReport(voucherStatus, bDate, bDate);
    }
  }, [user?.businessDate]);

  const fetchBranches = async () => {
    try {
      const response = await fetch('/api/Branches');
      if (response.ok) {
        setBranches(await response.json());
      }
    } catch (err) {
      console.error(err);
    }
  };

  const [sansthaDetail, setSansthaDetail] = useState<any>(null);

  const fetchSansthaName = async () => {
    try {
      const response = await fetch('/api/SansthaDetails');
      if (response.ok) {
        const details = await response.json();
        if (details && details.length > 0) {
          setSansthaDetail(details[0]);
          setSansthaName(details[0].sansthaName);
          setAddress(details[0].address);
          setRegistrationNo(details[0].registrationNo);
        }
      }
    } catch (err) {
      console.error('Failed to fetch sanstha name', err);
    }
  };

  const fetchReport = async (
    overrideStatus?: 'approved' | 'pending' | 'all',
    overrideFromDate?: string,
    overrideToDate?: string
  ) => {
    setLoading(true);
    setError(null);

    const activeStatus = overrideStatus || voucherStatus;
    const effectiveFrom = overrideFromDate || fromDate;
    const effectiveTo = overrideToDate || toDate;
    try {
      let url = `/api/Reports/DaybookBatch?date=${effectiveFrom}&toDate=${effectiveTo}&voucherStatus=${activeStatus}`;
      if (selectedBranchId !== 'all') {
        url += `&branchId=${selectedBranchId}`;
      }

      const response = await fetch(url);
      if (response.ok) {
        const batchData = await response.json();
        const newPages: { date: string; data: DaybookResponse }[] = (batchData.days || []).map(
          (day: { date: string; data: DaybookResponse }) => {
            const cleanGroups = (groups: DaybookGroup[]) => {
              return (groups || []).map(g => {
                const cleanEntries = (g.entries || []).filter(e => {
                  const n = (e.narration || '').toLowerCase();
                  return !n.includes('opening balance') && !n.includes('आरंभीची शिल्लक');
                });
                const cashTotal = cleanEntries.reduce((sum, e) => sum + (e.cashAmount || 0), 0);
                const transferTotal = cleanEntries.reduce((sum, e) => sum + (e.transferAmount || 0), 0);
                return {
                  ...g,
                  entries: cleanEntries,
                  totalCash: cashTotal,
                  totalTransfer: transferTotal
                };
              }).filter(g => g.entries.length > 0);
            };

            return {
              date: day.date,
              data: {
                ...day.data,
                receipts: cleanGroups(day.data?.receipts || []),
                payments: cleanGroups(day.data?.payments || [])
              },
            };
          }
        );
        setPages(newPages);
        if (newPages.length === 0) {
          setError(
            activeStatus === 'pending'
              ? 'निवडलेल्या तारखांमध्ये कोणतीही प्रलंबित (Pending/Draft) व्हाउचर नोंद आढळली नाही. (No pending vouchers found)'
              : 'या तारखांमध्ये कोणताही व्यवहार आढळला नाही. (No transactions found)'
          );
        }
      } else {
        const errTxt = await response.text().catch(() => '');
        setError(`सर्व्हरशी संपर्क होऊ शकला नाही. (${response.status}: ${errTxt || 'Server connection failed'})`);
      }
    } catch (err: any) {
      setError(`सर्व्हरशी संपर्क होऊ शकला नाही. (${err?.message || 'Network error'})`);
    } finally {
      setLoading(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleExportExcel = () => {
    if (pages.length === 0) return;
    const filePrefix = voucherStatus === 'pending' ? 'Draft_Daybook' : voucherStatus === 'all' ? 'Combined_Daybook' : 'Daybook';
    const statusLabel = voucherStatus === 'pending' ? 'कच्ची रोजकीर्द - व्हाउचर पासिंग पूर्व (Draft Pre-Posting)' : voucherStatus === 'all' ? 'एकत्रित रोजकीर्द (Combined)' : 'पक्की रोजकीर्द (Posted)';
    let csv = `रजि.नं.,${registrationNo || '-'}\n`;
    csv += `संस्था नाव,${sansthaName}\n`;
    csv += `पत्ता,${address}\n`;
    csv += `स्थिती (Status),${statusLabel}\n`;
    csv += `अहवाल प्रकार,${reportViewType === 'ledger-wise' ? 'खातेवहीनुसार रोजकीर्द (Ledger-wise Summary)' : 'तपशीलवार रोजकीर्द (Detailed)'}\n`;
    csv += `दिनांक,${formatDate(fromDate)} ते ${formatDate(toDate)}\n\n`;

    pages.forEach((page, idx) => {
      csv += `--- रोजकीर्द दिनांक: ${formatDate(page.date)} ---\n`;
      csv += `आरंभीची शिल्लक,${page.data.openingBalance}\n\n`;

      if (reportViewType === 'ledger-wise') {
        csv += `प्रकार,लेजर आयडी,खातेवही नाव (Ledger Name),रोख (Cash),वर्ग (Transfer),एकूण (Total)\n`;

        page.data.receipts.forEach(g => {
          csv += `जमा (Receipt),${g.ledgerId},"${g.ledgerName}",${g.totalCash},${g.totalTransfer},${g.totalCash + g.totalTransfer}\n`;
        });

        page.data.payments.forEach(g => {
          csv += `नावे (Payment),${g.ledgerId},"${g.ledgerName}",${g.totalCash},${g.totalTransfer},${g.totalCash + g.totalTransfer}\n`;
        });
      } else {
        csv += `प्रकार,लेजर आयडी,लेजर नाव,व्हाउचर क्र.,तपशील,स्थिती,रोख (Cash),वर्ग (Transfer),एकूण\n`;

        page.data.receipts.forEach(g => {
          g.entries.forEach(e => {
            csv += `जमा (Receipt),${g.ledgerId},"${g.ledgerName}",${e.voucherNo || ''},"${e.narration || ''}",${e.status || ''},${e.cashAmount},${e.transferAmount},${e.cashAmount + e.transferAmount}\n`;
          });
        });

        page.data.payments.forEach(g => {
          g.entries.forEach(e => {
            csv += `नावे (Payment),${g.ledgerId},"${g.ledgerName}",${e.voucherNo || ''},"${e.narration || ''}",${e.status || ''},${e.cashAmount},${e.transferAmount},${e.cashAmount + e.transferAmount}\n`;
          });
        });
      }

      csv += `\nएकूण जमा रोख,${page.data.totalReceiptsCash},वर्ग,${page.data.totalReceiptsTransfer}\n`;
      csv += `एकूण खर्च रोख,${page.data.totalPaymentsCash},वर्ग,${page.data.totalPaymentsTransfer}\n`;
      csv += `अखेरची शिल्लक,${page.data.closingBalance}\n\n`;
    });

    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `${filePrefix}_${reportViewType}_${fromDate}_to_${toDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const formatAmount = (amount: number) => {
    return Math.abs(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '';
    const clean = dateStr.split('T')[0];
    const parts = clean.split('-');
    if (parts.length !== 3) return clean;
    const [y, m, d] = parts;
    return `${d}/${m}/${y}`;
  };

  const buildQuestPdfPayload = () => {
    const addressLine = [
      sansthaDetail?.address || address || '',
      sansthaDetail?.village ? `मु. ${sansthaDetail.village},` : '',
      sansthaDetail?.taluka ? `ता. ${sansthaDetail.taluka},` : '',
      sansthaDetail?.district ? `जि. ${sansthaDetail.district}` : '',
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    return {
      format: paperFormat === 'legal' ? 'Legal' : 'A4',
      orientation: paperOrientation,
      voucherStatus,
      reportViewType,
      sansthaName: sansthaDetail?.sansthaName || sansthaName || 'सहकारी पतसंस्था मर्यादित',
      addressLine,
      registrationNo: sansthaDetail?.registrationNo || registrationNo || '-',
      registrationDate: sansthaDetail?.registrationDate ? formatDate(sansthaDetail.registrationDate) : '-',
      branchName: getBranchName(),
      pages: pages.map((p) => ({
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
            voucherNo: e.voucherNo,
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
            voucherNo: e.voucherNo,
            narration: e.narration,
            cashAmount: e.cashAmount,
            transferAmount: e.transferAmount,
            status: e.status,
            isCrossBranch: Boolean(e.isCrossBranch),
          })),
        })),
      })),
    };
  };

  const fetchQuestPdfBlob = async (): Promise<Blob> => {
    const token =
      localStorage.getItem('token') ||
      localStorage.getItem('authToken') ||
      sessionStorage.getItem('token') ||
      '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const response = await fetch('/api/ReportPdf/Daybook', {
      method: 'POST',
      headers,
      body: JSON.stringify(buildQuestPdfPayload()),
    });

    if (!response.ok) {
      let msg = `QuestPDF error (${response.status})`;
      try {
        const errJson = await response.json();
        if (errJson?.message) msg = errJson.message;
      } catch {}
      throw new Error(msg);
    }

    return await response.blob();
  };

  const handleDownloadPdf = async () => {
    if (pages.length === 0) return;
    setDownloadingPdf(true);
    setPdfProgressText('PDF...');

    const pdfPrefix = voucherStatus === 'pending' ? 'Draft_Daybook' : voucherStatus === 'all' ? 'Combined_Daybook' : 'Daybook';
    const orientTag = paperOrientation === 'portrait' ? 'Portrait' : 'Landscape';
    const filename = `${pdfPrefix}_${paperShortLabel}_${orientTag}_${fromDate}_to_${toDate}.pdf`;

    try {
      const blob = await fetchQuestPdfBlob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } catch (serverErr) {
      console.warn('QuestPDF server PDF unavailable, falling back to browser PDF:', serverErr);
      if (pagesAreaRef.current) {
        try {
          await exportDaybookPagesToPdf({
            container: pagesAreaRef.current,
            filename,
            format: paperFormat,
            orientation: paperOrientation,
            onProgress: (current, total) => {
              setPdfProgressText(total > 1 ? `PDF (${current}/${total})...` : 'PDF...');
            }
          });
        } catch (err) {
          console.error('PDF generation error:', err);
          handlePrint();
        }
      }
    } finally {
      setDownloadingPdf(false);
      setPdfProgressText('');
    }
  };

  const handlePrintQuestPdf = async () => {
    if (pages.length === 0) return;
    setDownloadingPdf(true);
    setPdfProgressText('प्रिंट PDF...');
    try {
      const blob = await fetchQuestPdfBlob();
      const blobUrl = URL.createObjectURL(blob);
      const opened = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      if (!opened) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.target = '_blank';
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 120000);
    } catch (err) {
      console.warn('QuestPDF print preview failed, falling back to browser print:', err);
      handlePrint();
    } finally {
      setDownloadingPdf(false);
      setPdfProgressText('');
    }
  };

  const getBranchName = () => {
    if (selectedBranchId === 'all') return 'सर्व शाखा (All Branches)';
    const b = branches.find(item => item.branchID.toString() === selectedBranchId);
    return b ? b.branchName : 'मुख्य शाखा';
  };

  return (
    <div className="p-1 max-w-[1400px] mx-auto bg-gray-50 min-h-screen font-sans print:max-w-none print:w-full print:m-0 print:p-0 print:bg-white text-xs">
      {/* Dynamic Print styles (A4 / Legal, Landscape / Portrait) */}
      <style>
        {`
          @media print {
            @page { size: ${cssPageSize}; margin: 6mm; }
            body, main, .app-main-content {
              background: #ffffff !important;
              background-image: none !important;
              color: #000000 !important;
              font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif !important;
              margin: 0 !important;
              padding: 0 !important;
            }
            .no-print { display: none !important; }
            .print-only { display: block !important; }
            .daybook-page {
              width: 100% !important;
              max-width: none !important;
              min-height: 0 !important;
              padding: 0 !important;
              margin: 0 !important;
              border: none !important;
              box-shadow: none !important;
              background: #ffffff !important;
              box-sizing: border-box !important;
            }
            .daybook-page + .daybook-page {
              page-break-before: always !important;
              break-before: page !important;
            }
            .daybook-table {
              width: 100% !important;
              border-collapse: collapse !important;
              table-layout: fixed !important;
              font-size: ${printFontSizePt} !important;
            }
            .daybook-table thead {
              display: table-header-group !important;
            }
            .daybook-table tr {
              page-break-inside: avoid !important;
              break-inside: avoid !important;
            }
            .daybook-table th,
            .daybook-table td {
              border-color: #000000 !important;
            }
            .daybook-totals-group {
              page-break-inside: avoid !important;
              break-inside: avoid !important;
            }
            .daybook-footer-block {
              page-break-inside: avoid !important;
              break-inside: avoid !important;
            }
            * {
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
              box-sizing: border-box !important;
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
              <span className="text-xs">📖</span>
            </div>
            <h1 className="text-xs font-bold text-gray-900 tracking-tight flex items-center gap-1">
              <span>रोजकीर्द अहवाल</span>
              <span className="text-[10px] font-semibold text-primary font-mono hidden sm:inline">(Daybook Report)</span>
            </h1>
          </div>

          {/* Center: Integrated Inline Filter Inputs */}
          <div className="flex flex-wrap items-center gap-1.5 flex-1 justify-end sm:justify-center">
            
            {/* Daybook Mode / Voucher Status */}
            <div className="w-44 sm:w-56">
              <select
                value={voucherStatus}
                onChange={e => {
                  const newStatus = e.target.value as 'approved' | 'pending' | 'all';
                  setVoucherStatus(newStatus);
                  fetchReport(newStatus);
                }}
                className={`h-6 border rounded-sm px-1.5 text-[11px] font-bold focus:outline-none focus:ring-1 w-full transition-colors cursor-pointer ${
                  voucherStatus === 'pending'
                    ? 'border-amber-500 text-amber-900 bg-amber-50 focus:border-amber-600 focus:ring-amber-500'
                    : voucherStatus === 'all'
                    ? 'border-[#B44814] text-[#5A1A14] bg-orange-50 focus:border-[#9A3412] focus:ring-[#B44814]'
                    : 'border-emerald-600 text-emerald-900 bg-emerald-50 focus:border-emerald-700 focus:ring-emerald-600'
                }`}
                title="रोजकीर्द प्रकार निवडा (पक्की / कच्ची / एकत्रित)"
              >
                <option value="approved">१. पक्की रोजकीर्द (मंजूर / Posted)</option>
                <option value="pending">२. कच्ची रोजकीर्द (पासिंग पूर्व / Draft)</option>
                <option value="all">३. एकत्रित रोजकीर्द (सर्व / Combined)</option>
              </select>
            </div>

            {/* Report View Type */}
            <div className="w-36 sm:w-40">
              <select
                value={reportViewType}
                onChange={e => setReportViewType(e.target.value as 'detailed' | 'ledger-wise')}
                className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-bold bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-full text-primary"
              >
                <option value="detailed">१. तपशीलवार रोजकीर्द</option>
                <option value="ledger-wise">२. खातेवहीनुसार रोजकीर्द</option>
              </select>
            </div>

            {/* Branch */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">शाखा:</label>
              <select
                value={selectedBranchId}
                onChange={e => setSelectedBranchId(e.target.value)}
                disabled={!isHOUser}
                className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28 sm:w-32 disabled:bg-gray-100 disabled:text-gray-500 cursor-pointer disabled:cursor-not-allowed"
              >
                {isHOUser && <option value="all">सर्व शाखा (All)</option>}
                {(isHOUser || !lockedBranchId ? branches : branches.filter(b => Number(b.branchID) === Number(lockedBranchId))).map(b => (
                  <option key={b.branchID} value={b.branchID}>
                    {b.branchName}
                  </option>
                ))}
              </select>
            </div>

            {/* Dates */}
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">पासून:</label>
              <CbsDateInput
                maxToday
                value={fromDate}
                onChange={e => setFromDate(e.target.value)}
                className="h-6 border border-gray-300 rounded-sm px-1 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28"
              />
            </div>

            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">पर्यंत:</label>
              <CbsDateInput
                maxToday
                value={toDate}
                onChange={e => setToDate(e.target.value)}
                className="h-6 border border-gray-300 rounded-sm px-1 text-[11px] font-medium bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-28"
              />
            </div>

            {/* View Button */}
            <button
              onClick={() => fetchReport()}
              disabled={loading}
              className="h-6 bg-primary hover:opacity-90 text-white px-2.5 rounded-sm text-[11px] font-bold shadow-2xs transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <span>{loading ? '...' : 'पहा'}</span>
            </button>
          </div>

          {/* Right: Paper Size + Export & Print Action Buttons */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <div className="flex items-center gap-1">
              <label className="text-[11px] font-semibold text-gray-600 whitespace-nowrap">पेपर:</label>
              <select
                value={paperPreset}
                onChange={e => setPaperPreset(e.target.value as DaybookPaperPreset)}
                className="h-6 border border-gray-300 rounded-sm px-1.5 text-[11px] font-bold bg-white text-gray-800 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary cursor-pointer"
                title="प्रिंट व PDF साठी पेपर साईज आणि दिशा निवडा"
              >
                <option value="a4-landscape">A4 लँडस्केप</option>
                <option value="legal-landscape">Legal लँडस्केप</option>
                <option value="a4-portrait">A4 पोर्ट्रेट</option>
                <option value="legal-portrait">Legal पोर्ट्रेट</option>
              </select>
            </div>

            <button
              onClick={handleExportExcel}
              disabled={pages.length === 0}
              className={`h-6 bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-0.5 rounded-sm text-[11px] font-semibold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer ${pages.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
              title="एक्सेल फाइल डाउनलोड करा"
            >
              <span>एक्सेल</span>
            </button>

            <button
              onClick={handleDownloadPdf}
              disabled={pages.length === 0 || downloadingPdf}
              className={`h-6 bg-rose-600 hover:bg-rose-700 text-white px-2 py-0.5 rounded-sm text-[11px] font-semibold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer ${(pages.length === 0 || downloadingPdf) ? 'opacity-50 cursor-not-allowed' : ''}`}
              title={`${paperTitleLabel} QuestPDF Vector PDF डाउनलोड करा`}
            >
              <span>{downloadingPdf ? (pdfProgressText || 'PDF...') : 'PDF'}</span>
            </button>

            <button
              onClick={handlePrintQuestPdf}
              disabled={pages.length === 0 || downloadingPdf}
              className={`h-6 bg-indigo-700 hover:bg-indigo-800 text-white px-2 py-0.5 rounded-sm text-[11px] font-semibold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer ${(pages.length === 0 || downloadingPdf) ? 'opacity-50 cursor-not-allowed' : ''}`}
              title={`${paperTitleLabel} QuestPDF Vector प्रिंट प्रीव्ह्यू नवीन टॅबमध्ये उघडा`}
            >
              <span>प्रिंट PDF</span>
            </button>

            <button
              onClick={handlePrint}
              disabled={pages.length === 0}
              className={`h-6 bg-slate-800 hover:bg-slate-900 text-white px-2 py-0.5 rounded-sm text-[11px] font-semibold shadow-2xs transition-colors flex items-center gap-1 cursor-pointer ${pages.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
              title={`${paperTitleLabel} ब्राउझर प्रिंट काढा`}
            >
              <span>प्रिंट ({paperShortLabel})</span>
            </button>
          </div>

        </div>

      </div>

      {/* Amber Draft Daybook Notice Banner (Pre-Posting Maker-Checker Audit) */}
      {voucherStatus === 'pending' && (
        <div className="bg-amber-50 border-2 border-amber-400 rounded-sm p-2.5 mb-3 no-print text-amber-900 flex items-start gap-2 shadow-xs">
          <span className="text-base leading-none">⚠️</span>
          <div className="flex-1 text-xs">
            <div className="font-extrabold flex items-center gap-1.5 text-[11px]">
              <span>कच्ची रोजकीर्द (व्हाउचर पासिंग पूर्व - PRE-POSTING / DRAFT DAYBOOK)</span>
              <span className="px-1.5 py-0.5 bg-amber-200 text-amber-900 font-mono text-[9px] rounded font-bold uppercase">Pre-Posting Audit Mode</span>
            </div>
            <p className="text-[10.5px] mt-0.5 text-amber-800 leading-normal">
              सदर रोजकीर्दीमध्ये अद्याप मंजूर न झालेली प्रलंबित (Pending) व्हाउचर्स समाविष्ट आहेत. दिवसअखेर व्हाउचर पासिंग (Voucher Posting) करण्यापूर्वी कॅश शिल्लक व नोंदींची पडताळणी करण्यासाठी हा अहवाल वापरावा.
            </p>
          </div>
        </div>
      )}

      {/* Loading Indicator */}
      {loading && (
        <div className="bg-white border border-gray-200 rounded-sm p-8 text-center my-4 shadow-xs flex flex-col items-center justify-center gap-2.5 no-print">
          <div className="w-8 h-8 border-3 border-primary border-t-transparent rounded-full animate-spin"></div>
          <p className="text-xs font-bold text-gray-800 tracking-wide">
            {voucherStatus === 'pending'
              ? '📖 कच्ची रोजकीर्द (Draft Daybook) माहिती लोड होत आहे...'
              : '📖 रोजकीर्द अहवाल माहिती लोड होत आहे...'}
          </p>
          <span className="text-[10px] text-gray-500 font-mono">कृपया प्रतीक्षा करा (Please wait...)</span>
        </div>
      )}

      {/* Report Pages Area */}
      {!loading && pages.length > 0 && (
        <div ref={pagesAreaRef} className="space-y-6 print:space-y-0">
          {pages.map((page, idx) => {
            const pageData = page.data;
            const pageDate = page.date;
            const receiptRows = flattenSideRows(pageData.receipts, reportViewType);
            const paymentRows = flattenSideRows(pageData.payments, reportViewType);
            const maxPairedRows = Math.max(receiptRows.length, paymentRows.length);
            const particularsLabel =
              reportViewType === 'ledger-wise' ? 'खातेवहीचे नाव (Ledger Name)' : 'तपशील (Particulars)';

            const renderSideCells = (
              row: FlatSideRow | null,
              side: 'receipt' | 'payment',
              isCenterDivider: boolean
            ) => {
              const lastBorderClass = isCenterDivider ? 'border-r-2 border-gray-900 print:border-black' : '';
              if (!row) {
                return (
                  <>
                    <td className="border-r border-b border-gray-200 px-1 py-0.5"></td>
                    <td className="border-r border-b border-gray-200 px-1.5 py-0.5"></td>
                    <td className="border-r border-b border-gray-200 px-1 py-0.5"></td>
                    <td className="border-r border-b border-gray-200 px-1 py-0.5"></td>
                    <td className="border-r border-b border-gray-200 px-1 py-0.5"></td>
                    <td className={`border-b border-gray-200 px-0.5 py-0.5 ${lastBorderClass}`}></td>
                  </>
                );
              }

              if (row.kind === 'group') {
                const { group, gIdx } = row;
                const rowBg =
                  reportViewType === 'ledger-wise'
                    ? gIdx % 2 === 0
                      ? 'bg-white'
                      : 'bg-slate-50'
                    : 'bg-gray-100';
                return (
                  <>
                    <td className={`border-t border-b border-r border-gray-800 px-1 py-1 text-center font-mono font-bold text-gray-900 align-top whitespace-nowrap ${rowBg} print:bg-gray-100`}>
                      {group.ledgerId}
                    </td>
                    <td className={`border-t border-b border-r border-gray-800 px-1.5 py-1 font-bold text-gray-900 align-top break-words leading-snug ${rowBg} print:bg-gray-100`}>
                      {group.ledgerName}
                    </td>
                    <td className={`border-t border-b border-r border-gray-800 px-1 py-1 text-right font-mono tabular-nums font-bold align-top whitespace-nowrap ${rowBg} print:bg-gray-100`}>
                      {group.totalCash > 0 ? formatAmount(group.totalCash) : '-'}
                    </td>
                    <td className={`border-t border-b border-r border-gray-800 px-1 py-1 text-right font-mono tabular-nums font-bold align-top whitespace-nowrap ${rowBg} print:bg-gray-100`}>
                      {group.totalTransfer > 0 ? formatAmount(group.totalTransfer) : '-'}
                    </td>
                    <td className={`border-t border-b border-r border-gray-800 px-1 py-1 text-right font-mono tabular-nums font-bold align-top whitespace-nowrap bg-gray-200/60 print:bg-gray-100`}>
                      {formatAmount(group.totalCash + group.totalTransfer)}
                    </td>
                    <td className={`border-t border-b border-gray-800 px-0.5 py-1 align-top ${rowBg} print:bg-gray-100 ${lastBorderClass}`}></td>
                  </>
                );
              }

              const { entry } = row;
              const voucherColor = side === 'receipt' ? 'text-primary' : 'text-rose-700';
              return (
                <>
                  <td className="border-r border-b border-gray-200 px-1 py-0.5 align-top"></td>
                  <td className="border-r border-b border-gray-200 pl-4 pr-1 py-0.5 align-top break-words leading-snug text-gray-800">
                    {entry.voucherNo && (
                      <span className={`font-semibold ${voucherColor} print:text-black mr-1 font-mono`}>
                        [{entry.voucherNo}]
                        {entry.isCrossBranch && (
                          <span
                            className="ml-1 text-[8px] px-1 py-0.2 rounded font-sans font-bold bg-purple-100 text-purple-900 border border-purple-300"
                            title={`मूळ खाते शाखा #${entry.homeBranchId}`}
                          >
                            आंतर-शाखा
                          </span>
                        )}
                        {voucherStatus !== 'approved' && entry.status && (
                          <span
                            className={`ml-1 text-[8.5px] px-1 py-0.2 rounded font-sans font-medium ${
                              entry.status === 'Approved'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-900 border border-amber-300'
                            }`}
                          >
                            {entry.status === 'Approved' ? 'मंजूर' : 'प्रलंबित'}
                          </span>
                        )}
                      </span>
                    )}
                    <span className="text-gray-700">{entry.narration}</span>
                  </td>
                  <td className="border-r border-b border-gray-200 px-1 py-0.5 text-right font-mono tabular-nums align-top whitespace-nowrap text-gray-800">
                    {entry.cashAmount > 0 ? formatAmount(entry.cashAmount) : '-'}
                  </td>
                  <td className="border-r border-b border-gray-200 px-1 py-0.5 text-right font-mono tabular-nums align-top whitespace-nowrap text-gray-800">
                    {entry.transferAmount > 0 ? formatAmount(entry.transferAmount) : '-'}
                  </td>
                  <td className="border-r border-b border-gray-200 px-1 py-0.5 text-right font-mono tabular-nums align-top whitespace-nowrap text-gray-700">
                    {formatAmount(entry.cashAmount + entry.transferAmount)}
                  </td>
                  <td className={`border-b border-gray-200 px-0.5 py-0.5 align-top ${lastBorderClass}`}></td>
                </>
              );
            };

            const renderReceiptTotalRows = (isCenterDivider: boolean) => {
              const lastBorderClass = isCenterDivider ? 'border-r-2 border-gray-900 print:border-black' : '';
              return {
                row1: (
                  <>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1 py-1 bg-gray-100 print:bg-white"></td>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1.5 py-1 text-center font-bold bg-gray-100 print:bg-white">
                      एकूण जमा (Total Receipts)
                    </td>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-bold whitespace-nowrap bg-gray-100 print:bg-white">
                      {formatAmount(pageData.totalReceiptsCash)}
                    </td>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-bold whitespace-nowrap bg-gray-100 print:bg-white">
                      {formatAmount(pageData.totalReceiptsTransfer)}
                    </td>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-bold whitespace-nowrap bg-gray-100 print:bg-white">
                      {formatAmount(pageData.totalReceiptsCash + pageData.totalReceiptsTransfer)}
                    </td>
                    <td className={`border-t-2 border-b border-gray-900 px-0.5 py-1 bg-gray-100 print:bg-white ${lastBorderClass}`}></td>
                  </>
                ),
                row2: (
                  <>
                    <td className="border-b border-r border-gray-900 px-1 py-1 bg-amber-50/70 print:bg-gray-100"></td>
                    <td className="border-b border-r border-gray-900 px-1.5 py-1 text-center font-black text-[#5A1A14] bg-amber-50/70 print:bg-gray-100 print:text-black">
                      📌 आरंभीची रोख शिल्लक (Opening Balance)
                    </td>
                    <td className="border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap text-[#5A1A14] bg-amber-50/70 print:bg-gray-100 print:text-black">
                      {formatAmount(pageData.openingBalance)}
                    </td>
                    <td className="border-b border-r border-gray-900 px-1 py-1 text-center text-gray-400 bg-amber-50/70 print:bg-gray-100">
                      -
                    </td>
                    <td className="border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap bg-amber-100 print:bg-gray-200">
                      {formatAmount(pageData.openingBalance)}
                    </td>
                    <td className={`border-b border-gray-900 px-0.5 py-1 bg-amber-50/70 print:bg-gray-100 ${lastBorderClass}`}></td>
                  </>
                ),
                row3: (
                  <>
                    <td className="border-r border-gray-900 px-1 py-1 bg-gray-200 print:bg-gray-100"></td>
                    <td className="border-r border-gray-900 px-1.5 py-1 text-center font-black bg-gray-200 print:bg-gray-100">
                      सर्व एकूण (Grand Total)
                    </td>
                    <td className="border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap bg-gray-200 print:bg-gray-100">
                      {formatAmount(pageData.totalReceiptsCash + pageData.openingBalance)}
                    </td>
                    <td className="border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap bg-gray-200 print:bg-gray-100">
                      {formatAmount(pageData.totalReceiptsTransfer)}
                    </td>
                    <td className="border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap bg-slate-300 print:bg-gray-300">
                      {formatAmount(pageData.totalReceiptsCash + pageData.totalReceiptsTransfer + pageData.openingBalance)}
                    </td>
                    <td className={`px-0.5 py-1 bg-gray-200 print:bg-gray-100 ${lastBorderClass}`}></td>
                  </>
                ),
              };
            };

            const renderPaymentTotalRows = () => {
              const closingBg = voucherStatus === 'pending' ? 'bg-amber-100/80' : 'bg-emerald-100/70';
              const closingText = voucherStatus === 'pending' ? 'text-amber-950' : 'text-emerald-900';
              const closingAmtBg = voucherStatus === 'pending' ? 'bg-amber-200 text-amber-950' : 'bg-emerald-200 text-emerald-900';
              return {
                row1: (
                  <>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1 py-1 bg-gray-100 print:bg-white"></td>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1.5 py-1 text-center font-bold bg-gray-100 print:bg-white">
                      एकूण खर्च (Total Payments)
                    </td>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-bold whitespace-nowrap bg-gray-100 print:bg-white">
                      {formatAmount(pageData.totalPaymentsCash)}
                    </td>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-bold whitespace-nowrap bg-gray-100 print:bg-white">
                      {formatAmount(pageData.totalPaymentsTransfer)}
                    </td>
                    <td className="border-t-2 border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-bold whitespace-nowrap bg-gray-100 print:bg-white">
                      {formatAmount(pageData.totalPaymentsCash + pageData.totalPaymentsTransfer)}
                    </td>
                    <td className="border-t-2 border-b border-gray-900 px-0.5 py-1 bg-gray-100 print:bg-white"></td>
                  </>
                ),
                row2: (
                  <>
                    <td className={`border-b border-r border-gray-900 px-1 py-1 ${closingBg} print:bg-gray-200`}></td>
                    <td className={`border-b border-r border-gray-900 px-1.5 py-1 text-center font-black ${closingBg} ${closingText} print:bg-gray-200 print:text-black`}>
                      {voucherStatus === 'pending'
                        ? '📌 अपेक्षित अखेर रोख शिल्लक (Anticipated Cash)'
                        : '📌 अखेरची रोख शिल्लक (Closing Balance)'}
                    </td>
                    <td className={`border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap ${closingBg} ${closingText} print:bg-gray-200 print:text-black`}>
                      {formatAmount(pageData.closingBalance)}
                    </td>
                    <td className={`border-b border-r border-gray-900 px-1 py-1 text-center text-gray-400 ${closingBg} print:bg-gray-200`}>
                      -
                    </td>
                    <td className={`border-b border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap ${closingAmtBg} print:bg-gray-300 print:text-black`}>
                      {formatAmount(pageData.closingBalance)}
                    </td>
                    <td className={`border-b border-gray-900 px-0.5 py-1 ${closingBg} print:bg-gray-200`}></td>
                  </>
                ),
                row3: (
                  <>
                    <td className="border-r border-gray-900 px-1 py-1 bg-gray-200 print:bg-gray-100"></td>
                    <td className="border-r border-gray-900 px-1.5 py-1 text-center font-black bg-gray-200 print:bg-gray-100">
                      सर्व एकूण (Grand Total)
                    </td>
                    <td className="border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap bg-gray-200 print:bg-gray-100">
                      {formatAmount(pageData.totalPaymentsCash + pageData.closingBalance)}
                    </td>
                    <td className="border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap bg-gray-200 print:bg-gray-100">
                      {formatAmount(pageData.totalPaymentsTransfer)}
                    </td>
                    <td className="border-r border-gray-900 px-1 py-1 text-right font-mono tabular-nums font-black whitespace-nowrap bg-slate-300 print:bg-gray-300">
                      {formatAmount(pageData.totalPaymentsCash + pageData.totalPaymentsTransfer + pageData.closingBalance)}
                    </td>
                    <td className="px-0.5 py-1 bg-gray-200 print:bg-gray-100"></td>
                  </>
                ),
              };
            };

            const receiptTotalsLandscape = renderReceiptTotalRows(true);
            const receiptTotalsPortrait = renderReceiptTotalRows(false);
            const paymentTotals = renderPaymentTotalRows();

            return (
              <div
                key={idx}
                className="daybook-page bg-white border-2 border-gray-900 p-3 mx-auto shadow-sm print:border-0 print:shadow-none print:p-0"
                style={{ maxWidth: pageScreenMaxWidth }}
              >
                {/* Header Block */}
                <div className={`border-2 mb-2 p-2 relative text-center ${
                  voucherStatus === 'pending'
                    ? 'border-amber-800 bg-amber-50/40 print:bg-white print:border-black'
                    : 'border-gray-900 bg-gray-50/50 print:bg-white print:border-black'
                }`}>
                  {/* Draft Watermark / Stamp on Printed Report */}
                  {voucherStatus === 'pending' && (
                    <div className="border border-amber-500 bg-amber-100 text-amber-900 font-extrabold text-[9.5px] py-0.5 px-2 mb-1 rounded-xs tracking-wider uppercase flex items-center justify-between print:bg-gray-100 print:text-black print:border-black">
                      <span>⚠️ कच्ची रोजकीर्द / व्हाउचर पासिंग पूर्व मसुदा (DRAFT PRE-POSTING DAYBOOK)</span>
                      <span className="font-mono text-[8.5px]">अंतिम पासिंग बाकी (UNPOSTED)</span>
                    </div>
                  )}

                  <div className="flex justify-between items-center text-[11px] font-bold text-gray-900 border-b border-gray-300 print:border-black pb-1 mb-1.5">
                    <div><span>रजि. नं. - </span><span className="font-mono">{sansthaDetail?.registrationNo || '-'}</span></div>
                    <div><span>शाखा: </span><span className="text-primary print:text-black font-bold">{getBranchName()}</span></div>
                    <div><span>रजि. दि. - </span><span className="font-mono">{sansthaDetail?.registrationDate ? formatDate(sansthaDetail.registrationDate) : '-'}</span></div>
                  </div>

                  <h1 className="text-base font-black text-gray-900 tracking-wide uppercase font-serif">{sansthaDetail?.sansthaName || sansthaName || 'सहकारी पतसंस्था मर्यादित'}</h1>
                  <h2 className="text-[11px] font-semibold text-gray-700 print:text-black mt-0.5">{sansthaDetail?.address || address || ''} {sansthaDetail?.village ? `मु. ${sansthaDetail.village}, ` : ''}{sansthaDetail?.taluka ? `ता. ${sansthaDetail.taluka}, ` : ''}{sansthaDetail?.district ? `जि. ${sansthaDetail.district}` : ''}</h2>

                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <div className="w-24 text-left text-[9.5px] font-semibold text-gray-500 print:text-black hidden sm:block">
                      {paperTitleLabel}
                    </div>
                    <span className={`border-2 font-extrabold px-4 sm:px-6 py-0.5 text-xs tracking-wider shadow-2xs font-serif uppercase print:border-black print:shadow-none ${
                      voucherStatus === 'pending'
                        ? 'border-amber-800 bg-amber-200 print:bg-gray-100 text-amber-950 print:text-black'
                        : voucherStatus === 'all'
                        ? 'border-[#7C2418] bg-orange-100 print:bg-gray-100 text-[#4A1410] print:text-black'
                        : 'border-gray-900 bg-gray-200 print:bg-gray-100 text-gray-900'
                    }`}>
                      {voucherStatus === 'pending'
                        ? (reportViewType === 'ledger-wise' ? 'कच्ची खातेवहीनुसार रोजकीर्द - पासिंग पूर्व (DRAFT LEDGER-WISE DAYBOOK)' : 'कच्ची रोजकीर्द - व्हाउचर पासिंग पूर्व (PRE-POSTING / DRAFT DAYBOOK)')
                        : voucherStatus === 'all'
                        ? (reportViewType === 'ledger-wise' ? 'एकत्रित खातेवहीनुसार रोजकीर्द (COMBINED LEDGER-WISE DAYBOOK)' : 'एकत्रित रोजकीर्द - मंजूर व प्रलंबित (COMBINED DAYBOOK)')
                        : (reportViewType === 'ledger-wise' ? 'खातेवहीनुसार रोजकीर्द (LEDGER-WISE DAYBOOK)' : 'रोजकीर्द (DAYBOOK)')}
                    </span>
                    <div className="text-right text-[11px] font-bold text-gray-800 print:text-black whitespace-nowrap">
                      दिनांक : <span className="font-mono">{formatDate(pageDate)}</span>
                    </div>
                  </div>
                </div>

                {/* Main Report Tables */}
                {!isPortrait ? (
                  /* LANDSCAPE MODE (A4 Landscape / Legal Landscape): Unified 12-Column Table */
                  <table className="daybook-table w-full table-fixed border-collapse border-2 border-gray-900 print:border-black text-[10px] leading-tight">
                    <colgroup>
                      <col style={{ width: '3.5%' }} />
                      <col style={{ width: '20.5%' }} />
                      <col style={{ width: '7.5%' }} />
                      <col style={{ width: '7.5%' }} />
                      <col style={{ width: '8.0%' }} />
                      <col style={{ width: '3.0%' }} />
                      <col style={{ width: '3.5%' }} />
                      <col style={{ width: '20.5%' }} />
                      <col style={{ width: '7.5%' }} />
                      <col style={{ width: '7.5%' }} />
                      <col style={{ width: '8.0%' }} />
                      <col style={{ width: '3.0%' }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th
                          colSpan={6}
                          className="border-b-2 border-r-2 border-gray-900 print:border-black text-center font-black py-1 bg-emerald-100 print:bg-gray-200 text-emerald-900 print:text-black uppercase tracking-wider text-xs"
                        >
                          जमा / RECEIPT
                        </th>
                        <th
                          colSpan={6}
                          className="border-b-2 border-gray-900 print:border-black text-center font-black py-1 bg-rose-100 print:bg-gray-200 text-rose-900 print:text-black uppercase tracking-wider text-xs"
                        >
                          नावे / PAYMENT
                        </th>
                      </tr>
                      <tr className="bg-gray-100 print:bg-gray-200 font-bold text-center text-[9.5px]">
                        <th className="border-b-2 border-r border-gray-900 py-1 px-0.5 whitespace-nowrap">ले.नं.</th>
                        <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-left">{particularsLabel}</th>
                        <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">रोख (₹)</th>
                        <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">वर्ग (₹)</th>
                        <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">एकूण (₹)</th>
                        <th className="border-b-2 border-r-2 border-gray-900 py-1 px-0.5 whitespace-nowrap">सही</th>
                        <th className="border-b-2 border-r border-gray-900 py-1 px-0.5 whitespace-nowrap">ले.नं.</th>
                        <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-left">{particularsLabel}</th>
                        <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">रोख (₹)</th>
                        <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">वर्ग (₹)</th>
                        <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">एकूण (₹)</th>
                        <th className="border-b-2 border-gray-900 py-1 px-0.5 whitespace-nowrap">सही</th>
                      </tr>
                    </thead>
                    <tbody>
                      {maxPairedRows === 0 ? (
                        <tr>
                          <td colSpan={6} className="border-r-2 border-b border-gray-900 py-4 text-center text-gray-500">
                            कोणतीही जमा नोंद नाही.
                          </td>
                          <td colSpan={6} className="border-b border-gray-900 py-4 text-center text-gray-500">
                            कोणतीही नावे नोंद नाही.
                          </td>
                        </tr>
                      ) : (
                        Array.from({ length: maxPairedRows }).map((_, rowIdx) => (
                          <tr key={rowIdx}>
                            {renderSideCells(receiptRows[rowIdx] ?? null, 'receipt', true)}
                            {renderSideCells(paymentRows[rowIdx] ?? null, 'payment', false)}
                          </tr>
                        ))
                      )}
                    </tbody>
                    <tbody className="daybook-totals-group font-bold">
                      <tr>
                        {receiptTotalsLandscape.row1}
                        {paymentTotals.row1}
                      </tr>
                      <tr>
                        {receiptTotalsLandscape.row2}
                        {paymentTotals.row2}
                      </tr>
                      <tr>
                        {receiptTotalsLandscape.row3}
                        {paymentTotals.row3}
                      </tr>
                    </tbody>
                  </table>
                ) : (
                  /* PORTRAIT MODE (A4 Portrait / Legal Portrait): 2 Stacked Full-Width 6-Column Tables */
                  <div className="space-y-3">
                    {/* Table 1: Receipts */}
                    <table className="daybook-table w-full table-fixed border-collapse border-2 border-gray-900 print:border-black text-[10.5px] leading-tight">
                      <colgroup>
                        <col style={{ width: '6%' }} />
                        <col style={{ width: '46%' }} />
                        <col style={{ width: '13%' }} />
                        <col style={{ width: '13%' }} />
                        <col style={{ width: '15%' }} />
                        <col style={{ width: '7%' }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th
                            colSpan={6}
                            className="border-b-2 border-gray-900 print:border-black text-center font-black py-1 bg-emerald-100 print:bg-gray-200 text-emerald-900 print:text-black uppercase tracking-wider text-xs"
                          >
                            १. जमा / RECEIPT
                          </th>
                        </tr>
                        <tr className="bg-gray-100 print:bg-gray-200 font-bold text-center text-[10px]">
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1 whitespace-nowrap">ले.नं.</th>
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1.5 text-left">{particularsLabel}</th>
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">रोख (₹)</th>
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">वर्ग (₹)</th>
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">एकूण (₹)</th>
                          <th className="border-b-2 border-gray-900 py-1 px-1 whitespace-nowrap">सही</th>
                        </tr>
                      </thead>
                      <tbody>
                        {receiptRows.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="border-b border-gray-900 py-3 text-center text-gray-500">
                              कोणतीही जमा नोंद नाही.
                            </td>
                          </tr>
                        ) : (
                          receiptRows.map((row, rIdx) => (
                            <tr key={rIdx}>{renderSideCells(row, 'receipt', false)}</tr>
                          ))
                        )}
                      </tbody>
                      <tbody className="daybook-totals-group font-bold">
                        <tr>{receiptTotalsPortrait.row1}</tr>
                        <tr>{receiptTotalsPortrait.row2}</tr>
                        <tr>{receiptTotalsPortrait.row3}</tr>
                      </tbody>
                    </table>

                    {/* Table 2: Payments */}
                    <table className="daybook-table w-full table-fixed border-collapse border-2 border-gray-900 print:border-black text-[10.5px] leading-tight">
                      <colgroup>
                        <col style={{ width: '6%' }} />
                        <col style={{ width: '46%' }} />
                        <col style={{ width: '13%' }} />
                        <col style={{ width: '13%' }} />
                        <col style={{ width: '15%' }} />
                        <col style={{ width: '7%' }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th
                            colSpan={6}
                            className="border-b-2 border-gray-900 print:border-black text-center font-black py-1 bg-rose-100 print:bg-gray-200 text-rose-900 print:text-black uppercase tracking-wider text-xs"
                          >
                            २. नावे / PAYMENT
                          </th>
                        </tr>
                        <tr className="bg-gray-100 print:bg-gray-200 font-bold text-center text-[10px]">
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1 whitespace-nowrap">ले.नं.</th>
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1.5 text-left">{particularsLabel}</th>
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">रोख (₹)</th>
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">वर्ग (₹)</th>
                          <th className="border-b-2 border-r border-gray-900 py-1 px-1 text-right whitespace-nowrap">एकूण (₹)</th>
                          <th className="border-b-2 border-gray-900 py-1 px-1 whitespace-nowrap">सही</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paymentRows.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="border-b border-gray-900 py-3 text-center text-gray-500">
                              कोणतीही नावे नोंद नाही.
                            </td>
                          </tr>
                        ) : (
                          paymentRows.map((row, pIdx) => (
                            <tr key={pIdx}>{renderSideCells(row, 'payment', false)}</tr>
                          ))
                        )}
                      </tbody>
                      <tbody className="daybook-totals-group font-bold">
                        <tr>{paymentTotals.row1}</tr>
                        <tr>{paymentTotals.row2}</tr>
                        <tr>{paymentTotals.row3}</tr>
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Official Cash Balance Banner + Signatures Block (Kept Together in Print) */}
                <div className="daybook-footer-block">
                  <div className={`mt-2.5 p-1.5 border-2 rounded-xs text-center font-black text-xs shadow-2xs print:shadow-none ${
                    voucherStatus === 'pending'
                      ? 'bg-amber-100 border-amber-500 text-amber-950 print:bg-gray-100 print:border-black print:text-black'
                      : 'bg-amber-50 border-amber-300 text-amber-900 print:bg-gray-100 print:border-black print:text-black'
                  }`}>
                    {voucherStatus === 'pending'
                      ? `💼 अपेक्षित अखेर रोख शिल्लक (व्हाउचर पासिंगनंतर) ₹ ${formatAmount(pageData.closingBalance)} (कॅशियर / मुख्य रोकडपाल यांचेकडे अपेक्षित)`
                      : `💼 अखेरची शिल्लक ₹ ${formatAmount(pageData.closingBalance)} (सचिव / सेल्समन / कॅशियर यांचेकडे आहे)`}
                  </div>

                  {/* Official Signatures Block */}
                  <div className="flex justify-between items-center px-6 mt-10 pt-2 text-[11px] font-bold text-gray-900 print:text-black">
                    <div className="w-1/3 text-center">
                      <div className="border-t-2 border-gray-900 print:border-black pt-1 w-36 mx-auto">कॅशियर / क्लार्क</div>
                    </div>
                    <div className="w-1/3 text-center">
                      <div className="border-t-2 border-gray-900 print:border-black pt-1 w-36 mx-auto">सचिव / व्यवस्थापक</div>
                    </div>
                    <div className="w-1/3 text-center">
                      <div className="border-t-2 border-gray-900 print:border-black pt-1 w-36 mx-auto">अध्यक्ष / चेअरमन</div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
