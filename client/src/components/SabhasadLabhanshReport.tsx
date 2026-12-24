import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import axios from 'axios';
import { BookOpen, FileSpreadsheet, FileText, Search, Table2, X } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import { CbsPaperPreset, formatDateDmy, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildLabhanshListTabularPayload } from '../utils/sharesReportsPdfBuilder';

interface DividendRow {
  memberID: number;
  customerID?: number | null;
  memberNo: string;
  legacyMemberNo?: string;
  memberName: string;
  balance: number;
}

interface SabhasadLabhanshReportProps {
  onNavigate?: (tab: string, params?: any) => void;
  onClose?: () => void;
}

const fmtCurrency = (n: number | null | undefined) =>
  (n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export default function SabhasadLabhanshReport({ onNavigate, onClose }: SabhasadLabhanshReportProps) {
  const { user, globalBranchId } = useAuth();
  const businessDateStr = useBusinessDate();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const [ledgers, setLedgers] = useState<any[]>([]);
  const [selectedLedgerId, setSelectedLedgerId] = useState<string>('');
  const [asOfDate, setAsOfDate] = useState(() => businessDateStr);
  const [reportData, setReportData] = useState<any>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');
  const [viewMode, setViewMode] = useState<'pdf' | 'table'>('pdf');

  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [branches, setBranches] = useState<any[]>([]);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    fetchInitData();
    fetchBranches();
    fetchSansthaDetails();
  }, []);

  const fetchBranches = async () => {
    try {
      const res = await axios.get('/api/Branches');
      setBranches(res.data || []);
    } catch (err) {
      console.error('Error fetching branches', err);
    }
  };

  const fetchSansthaDetails = async () => {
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

  const fetchInitData = async () => {
    try {
      const [resFy, resLedgers] = await Promise.all([
        axios.get('/api/FinancialYears'),
        axios.get('/api/Ledgers'),
      ]);

      if (resFy.data) {
        const active = resFy.data.find((y: any) => y.isActive);
        if (active && active.endDate) {
          setAsOfDate(active.endDate.split('T')[0]);
        }
      }

      if (resLedgers.data) {
        setLedgers(resLedgers.data);
        const dividendLedger = resLedgers.data.find(
          (l: any) =>
            (l.ledgerName.includes('देणे') &&
              (l.ledgerName.includes('लाभांश') || l.ledgerName.includes('डिव्हीडंड'))) ||
            l.ledgerName.includes('डिव्हीडंड') ||
            l.ledgerName.includes('लाभांश')
        );
        if (dividendLedger) {
          setSelectedLedgerId(dividendLedger.ledgerID.toString());
        }
      }
    } catch (error) {
      console.error('Failed to initialize dividend report data', error);
    }
  };

  const selectedLedgerName =
    ledgers.find((l) => l.ledgerID.toString() === selectedLedgerId)?.ledgerName || '';

  const getBranchName = useCallback(() => {
    if (!selectedBranchId || selectedBranchId === 'all') return 'सर्व शाखा';
    const b = branches.find((item: any) => item.branchID.toString() === selectedBranchId.toString());
    return b ? b.branchName : 'मुख्य शाखा';
  }, [selectedBranchId, branches]);

  const rows: DividendRow[] = useMemo(() => reportData?.rows || [], [reportData]);

  const filteredRows = useMemo(() => {
    if (!searchTerm.trim()) return rows;
    const term = searchTerm.toLowerCase().trim();
    return rows.filter(
      (r) =>
        (r.memberNo && r.memberNo.toLowerCase().includes(term)) ||
        (r.legacyMemberNo && r.legacyMemberNo.toLowerCase().includes(term)) ||
        (r.memberName && r.memberName.toLowerCase().includes(term))
    );
  }, [rows, searchTerm]);

  const totalBalanceSum = useMemo(
    () => filteredRows.reduce((sum, r) => sum + (r.balance || 0), 0),
    [filteredRows]
  );

  const generatePdf = useCallback(
    async (rowsToPrint: DividendRow[], preset: CbsPaperPreset, branchOverride?: string) => {
      setPdfLoading(true);
      setPdfError(null);
      try {
        let bName = getBranchName();
        if (branchOverride !== undefined) {
          if (!branchOverride || branchOverride === 'all') bName = 'सर्व शाखा';
          else {
            const b = branches.find((item: any) => item.branchID.toString() === branchOverride.toString());
            bName = b ? b.branchName : 'मुख्य शाखा';
          }
        }
        const payload = buildLabhanshListTabularPayload({
          sansthaDetail,
          branchName: bName,
          ledgerName: selectedLedgerName,
          asOfDate,
          rows: rowsToPrint,
          paperPreset: preset,
        });
        const blob = await postQuestPdfBlob('/api/ReportPdf/TabularReport', payload, user?.token);
        const nextUrl = URL.createObjectURL(blob);
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
      } catch (err: any) {
        console.error('Error generating dividend PDF', err);
        setPdfError(err?.message || 'QuestPDF लाभांश यादी तयार करताना त्रुटी आली.');
      } finally {
        setPdfLoading(false);
      }
    },
    [sansthaDetail, getBranchName, branches, selectedLedgerName, asOfDate, user?.token]
  );

  const fetchReport = async (bId?: string) => {
    if (!selectedLedgerId) {
      alert('कृपया खाते (Ledger) निवडा.');
      return;
    }
    setDataLoading(true);
    setPdfError(null);
    try {
      const branchToUse = bId !== undefined ? bId : selectedBranchId;
      let url = `/api/Reports/member-ledger-balances?ledgerId=${selectedLedgerId}`;
      if (asOfDate) url += `&asOfDate=${asOfDate}`;
      if (branchToUse && branchToUse !== 'all') {
        url += `&branchId=${branchToUse}`;
      }

      const res = await axios.get(url);
      setReportData(res.data);

      const fetchedRows: DividendRow[] = res.data?.rows || [];
      const term = searchTerm.toLowerCase().trim();
      const filtered = !term
        ? fetchedRows
        : fetchedRows.filter(
            (r) =>
              (r.memberNo && r.memberNo.toLowerCase().includes(term)) ||
              (r.legacyMemberNo && r.legacyMemberNo.toLowerCase().includes(term)) ||
              (r.memberName && r.memberName.toLowerCase().includes(term))
          );

      await generatePdf(filtered, paperPreset, branchToUse);
    } catch (error: any) {
      console.error('Error fetching dividend report', error);
      setPdfError(error?.response?.data?.message || 'लाभांश यादी लोड करताना त्रुटी आली.');
    } finally {
      setDataLoading(false);
    }
  };

  useEffect(() => {
    if (!reportData) return;
    const t = setTimeout(() => {
      generatePdf(filteredRows, paperPreset);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperPreset, searchTerm]);

  const handleExportExcel = () => {
    if (filteredRows.length === 0) {
      alert('एक्सपोर्ट करण्यासाठी माहिती नाही.');
      return;
    }

    const excelData: any[] = [];
    let sr = 1;

    filteredRows.forEach((row) => {
      excelData.push({
        'अ.क्र.': sr++,
        'सभासद नं.': row.memberNo,
        'जुना क्र.': row.legacyMemberNo || '-',
        'सभासदाचे नाव': row.memberName,
        'लाभांश शिल्लक (₹)': row.balance,
      });
    });

    excelData.push({
      'अ.क्र.': '' as any,
      'सभासद नं.': '',
      'जुना क्र.': '',
      'सभासदाचे नाव': 'एकूण (Grand Total):',
      'लाभांश शिल्लक (₹)': totalBalanceSum,
    });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'सभासद लाभांश यादी');
    XLSX.writeFile(workbook, `Sabhasad_Labhansh_Yadi_${asOfDate}.xlsx`);
  };

  const handleOpenKhatavani = (r: DividendRow) => {
    onNavigate?.('sabhasad-labhansh-khatavani-report', {
      memberId: r.memberID,
      customerId: r.customerID || undefined,
      ledgerId: selectedLedgerId || undefined,
      branchId: selectedBranchId !== 'all' ? selectedBranchId : undefined,
      toDate: asOfDate || undefined,
    });
  };

  const toolbarControls = (
    <>
      <select
        value={selectedBranchId}
        disabled={!isHOUser}
        onChange={(e) => {
          const val = e.target.value;
          setSelectedBranchId(val);
          if (selectedLedgerId && reportData) fetchReport(val);
        }}
        className="h-6 rounded border border-white/60 bg-white px-1.5 text-[11px] font-semibold text-slate-900 focus:outline-none w-28 sm:w-32 disabled:bg-slate-200 disabled:text-slate-600 shrink-0"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId
          ? branches
          : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId))
        ).map((b: any) => (
          <option key={b.branchID} value={b.branchID.toString()}>
            {b.branchName}
          </option>
        ))}
      </select>

      <select
        value={selectedLedgerId}
        onChange={(e) => setSelectedLedgerId(e.target.value)}
        className="h-6 rounded border border-white/60 bg-white px-1.5 text-[11px] font-bold text-slate-900 focus:outline-none w-44 sm:w-56 shrink-0"
        title="लाभांश लेजर निवडा"
      >
        <option value="">-- लेजर निवडा --</option>
        {ledgers.map((l: any) => {
          const legacyPart = l.legacyLedgerId ? ` [${l.legacyLedgerId}]` : '';
          return (
            <option key={l.ledgerID} value={l.ledgerID.toString()}>
              {l.ledgerID} - {l.ledgerName}
              {legacyPart}
            </option>
          );
        })}
      </select>

      <div className="bg-white text-slate-900 rounded px-1 h-6 flex items-center gap-1 border border-white/60 shrink-0">
        <span className="text-[10px] font-bold text-slate-600">दि.</span>
        <CbsDateInput
          maxToday
          value={asOfDate}
          onChange={(e) => setAsOfDate(e.target.value)}
          className="h-5 border-0 bg-transparent text-[11px] font-semibold text-slate-900 focus:outline-none w-[96px]"
        />
      </div>

      <input
        type="text"
        placeholder="नाव / क्र. शोधा..."
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        className="h-6 rounded border border-white/60 bg-white px-2 text-[11px] font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none w-32 sm:w-40 shrink-0"
      />

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-6 rounded border border-white/60 bg-white px-1 text-[11px] font-semibold text-slate-900 focus:outline-none shrink-0"
        title="कागद आकार"
      >
        <option value="a4-portrait">A4 उभे</option>
        <option value="a4-landscape">A4 आडवे</option>
        <option value="legal-portrait">Legal उभे</option>
        <option value="legal-landscape">Legal आडवे</option>
      </select>
    </>
  );

  const modeToggleBtn = onNavigate ? (
    <button
      type="button"
      onClick={() => setViewMode(viewMode === 'pdf' ? 'table' : 'pdf')}
      disabled={!reportData}
      className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/40 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
      title={viewMode === 'pdf' ? 'सभासद लाभांश खतावणी पाहण्यासाठी इंटरअ‍ॅक्टिव्ह यादी' : 'QuestPDF पहा'}
    >
      {viewMode === 'pdf' ? <Table2 size={12} /> : <FileText size={12} />}
      <span className="hidden xl:inline">{viewMode === 'pdf' ? 'इंटरअ‍ॅक्टिव्ह यादी' : 'PDF पहा'}</span>
    </button>
  ) : null;

  if (viewMode === 'table' && reportData) {
    return (
      <div className="flex flex-col h-[calc(100vh-56px)] w-full overflow-hidden bg-slate-50">
        <div
          style={{ background: 'var(--cbs-brand-gradient)' }}
          className="flex flex-nowrap items-center gap-1.5 px-2.5 py-1 text-white shadow-md shrink-0 overflow-x-auto whitespace-nowrap"
        >
          <div className="font-bold text-xs tracking-tight shrink-0 mr-1">
            सभासद लाभांश यादी (इंटरअ‍ॅक्टिव्ह)
          </div>
          {toolbarControls}
          <button
            type="button"
            onClick={() => fetchReport()}
            disabled={dataLoading}
            className="h-6 px-3 rounded bg-white hover:bg-amber-50 text-[11px] font-bold shadow cursor-pointer shrink-0"
            style={{ color: 'var(--color-primary)' }}
          >
            {dataLoading ? 'लोड...' : 'पहा'}
          </button>
          <div className="flex-1 min-w-[4px]" />
          {modeToggleBtn}
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredRows.length === 0}
            className="h-6 px-2 rounded bg-emerald-600/90 hover:bg-emerald-600 text-white border border-white/30 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <FileSpreadsheet size={13} />
            <span className="hidden xl:inline">एक्सेल</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 rounded bg-white/20 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer shrink-0"
            title="बंद करा"
          >
            <X size={14} />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-3">
          <div className="max-w-5xl mx-auto bg-white rounded border border-slate-300 shadow-xs overflow-hidden">
            <div className="px-3 py-2 bg-slate-100 border-b border-slate-300 flex flex-wrap justify-between items-center gap-2 text-xs">
              <div className="font-bold text-slate-900">
                {selectedLedgerName || 'देणे लाभांश'} — {formatDateDmy(asOfDate)} पर्यंत ({getBranchName()})
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="bg-white border border-slate-300 px-2 py-0.5 rounded font-semibold">
                  सभासद: <strong className="text-primary">{filteredRows.length}</strong>
                </span>
                <span className="bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded font-semibold text-emerald-900">
                  एकूण लाभांश: <strong>₹ {fmtCurrency(totalBalanceSum)}</strong>
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-300 text-slate-800 font-bold">
                    <th className="py-1.5 px-2 border-r border-slate-200 w-12 text-center">अ.क्र.</th>
                    <th className="py-1.5 px-2 border-r border-slate-200 w-36 text-center">सभासद क्र.</th>
                    <th className="py-1.5 px-2 border-r border-slate-200 w-24 text-center">जुना क्र.</th>
                    <th className="py-1.5 px-3 border-r border-slate-200 text-left">सभासदाचे नाव</th>
                    <th className="py-1.5 px-3 border-r border-slate-200 w-36 text-right">लाभांश रक्कम (₹)</th>
                    {onNavigate && <th className="py-1.5 px-2 w-28 text-center">खतावणी</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={onNavigate ? 6 : 5} className="py-8 text-center text-slate-500 font-semibold">
                        <Search size={18} className="inline mr-1 opacity-50" />
                        कोणतीही लाभांश नोंद आढळली नाही.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((r, idx) => (
                      <tr key={r.memberID || idx} className="hover:bg-amber-50/40 text-slate-900 text-[11px]">
                        <td className="py-1 px-2 border-r border-slate-200 text-center font-mono">{idx + 1}</td>
                        <td className="py-1 px-2 border-r border-slate-200 text-center font-mono font-bold">{r.memberNo}</td>
                        <td className="py-1 px-2 border-r border-slate-200 text-center font-mono text-amber-800">
                          {r.legacyMemberNo || '-'}
                        </td>
                        <td className="py-1 px-3 border-r border-slate-200 font-medium">{r.memberName}</td>
                        <td className="py-1 px-3 border-r border-slate-200 text-right font-mono font-bold text-emerald-800">
                          {fmtCurrency(r.balance)}
                        </td>
                        {onNavigate && (
                          <td className="py-1 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleOpenKhatavani(r)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-primary/10 hover:bg-primary text-primary hover:text-white border border-primary/30 text-[10.5px] font-bold transition-colors cursor-pointer"
                            >
                              <BookOpen size={11} />
                              <span>खतावणी पहा</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <CbsQuestPdfReportViewer
      title="सभासद लाभांश यादी"
      pdfUrl={pdfUrl}
      filename={`SabhasadLabhanshYadi_${asOfDate}.pdf`}
      loading={dataLoading || pdfLoading}
      loadingText={dataLoading ? 'डेटा लोड होत आहे...' : 'QuestPDF सभासद लाभांश यादी तयार होत आहे...'}
      error={pdfError}
      onView={() => fetchReport()}
      onExportExcel={handleExportExcel}
      hasData={filteredRows.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
      extraRightControls={modeToggleBtn}
    />
  );
}
