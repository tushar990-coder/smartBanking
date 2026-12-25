import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import api from '../utils/api';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  buildCleanAddressLine,
  formatDateDmy,
  getTodayYmd,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface BranchComparativeMisReportProps {
  onClose?: () => void;
}

interface BranchComparativeMisRow {
  srNo: number;
  branchID: number;
  branchCode: string;
  branchName: string;
  branchType: string;
  activeMembers: number;
  shareCapital: number;
  savingBalance: number;
  fdBalance: number;
  rdBalance: number;
  pigmyBalance: number;
  totalDeposits: number;
  activeLoanAccounts: number;
  totalLoanOutstanding: number;
  cdRatio: number;
  cashBalance: number;
  ibtNetPosition: number;
  netProfitLoss: number;
}

interface BranchComparativeMisTotals {
  branchCount: number;
  activeMembers: number;
  shareCapital: number;
  savingBalance: number;
  fdBalance: number;
  rdBalance: number;
  pigmyBalance: number;
  totalDeposits: number;
  activeLoanAccounts: number;
  totalLoanOutstanding: number;
  cdRatio: number;
  cashBalance: number;
  ibtNetPosition: number;
  netProfitLoss: number;
  isIbtTallied: boolean;
}

interface BranchComparativeMisResponse {
  asOnDate: string;
  financialYearCode: string;
  financialYearStart: string;
  isConsolidated: boolean;
  scopeLabel: string;
  rows: BranchComparativeMisRow[];
  totals: BranchComparativeMisTotals;
}

const resolveInitialDate = (businessDate?: string | null): string => {
  if (businessDate && typeof businessDate === 'string') {
    const clean = businessDate.split('T')[0].trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  }
  return getTodayYmd();
};

export default function BranchComparativeMisReport({ onClose }: BranchComparativeMisReportProps) {
  const { user } = useAuth();
  const businessDate = useBusinessDate();

  const [asOnDate, setAsOnDate] = useState<string>(() => resolveInitialDate(businessDate || user?.businessDate));
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');
  const [sanstha, setSanstha] = useState<any>(() => {
    try {
      const cached = localStorage.getItem('cbs_sanstha_info');
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });
  const [reportData, setReportData] = useState<BranchComparativeMisResponse | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('BranchComparativeMIS.pdf');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const pdfUrlRef = useRef<string | null>(null);
  const didAutoLoadRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
      }
    };
  }, []);

  const loadSanstha = useCallback(async (): Promise<any> => {
    if (sanstha?.sansthaName) return sanstha;
    try {
      const res = await api.get('/api/SansthaDetails');
      const list = Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
      const first = list[0] || null;
      if (first) setSanstha(first);
      return first;
    } catch {
      return sanstha;
    }
  }, [sanstha]);

  const generateReport = useCallback(
    async (overrideDate?: string, overridePreset?: CbsPaperPreset) => {
      const targetDate = overrideDate ?? asOnDate;
      const preset = overridePreset ?? paperPreset;

      if (!targetDate) {
        setError('कृपया वैध दिनांक निवडा.');
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const [sInfo, dataRes] = await Promise.all([
          loadSanstha(),
          api.get<BranchComparativeMisResponse>('/api/Reports/BranchComparativeMis', {
            params: { asOnDate: targetDate },
          }),
        ]);

        const data = dataRes.data;
        setReportData(data);

        if (!data || !Array.isArray(data.rows) || data.rows.length === 0) {
          if (pdfUrlRef.current) {
            URL.revokeObjectURL(pdfUrlRef.current);
            pdfUrlRef.current = null;
          }
          setPdfUrl(null);
          setError('निवडलेल्या तारखेसाठी कोणत्याही शाखेची माहिती उपलब्ध नाही.');
          return;
        }

        const { format, orientation } = parsePaperPreset(preset);
        const payload = {
          sansthaName: sInfo?.sansthaName || localStorage.getItem('cbs_sanstha_name') || 'सहकारी पतसंस्था',
          addressLine: buildCleanAddressLine(sInfo),
          regNo: sInfo?.registrationNo || sInfo?.regNo || '-',
          regDate: sInfo?.registrationDate ? formatDateDmy(sInfo.registrationDate) : '-',
          financialYear: data.financialYearCode || '-',
          asOnDate: data.asOnDate || targetDate,
          scopeLabel: data.scopeLabel || 'सर्व सक्रिय शाखा (एकत्रित)',
          rows: data.rows.map((r) => ({
            srNo: r.srNo,
            branchCode: r.branchCode,
            branchName: r.branchName,
            activeMembers: r.activeMembers,
            shareCapital: r.shareCapital,
            savingBalance: r.savingBalance,
            fdBalance: r.fdBalance,
            rdBalance: r.rdBalance,
            pigmyBalance: r.pigmyBalance,
            totalDeposits: r.totalDeposits,
            totalLoanOutstanding: r.totalLoanOutstanding,
            cdRatio: r.cdRatio,
            cashBalance: r.cashBalance,
            ibtNetPosition: r.ibtNetPosition,
            netProfitLoss: r.netProfitLoss,
          })),
          totals: {
            branchCount: data.totals.branchCount,
            activeMembers: data.totals.activeMembers,
            shareCapital: data.totals.shareCapital,
            savingBalance: data.totals.savingBalance,
            fdBalance: data.totals.fdBalance,
            rdBalance: data.totals.rdBalance,
            pigmyBalance: data.totals.pigmyBalance,
            totalDeposits: data.totals.totalDeposits,
            totalLoanOutstanding: data.totals.totalLoanOutstanding,
            cdRatio: data.totals.cdRatio,
            cashBalance: data.totals.cashBalance,
            ibtNetPosition: data.totals.ibtNetPosition,
            netProfitLoss: data.totals.netProfitLoss,
            isIbtTallied: data.totals.isIbtTallied,
          },
          format,
          orientation,
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/BranchComparativeMis', payload, user?.token);
        const nextUrl = URL.createObjectURL(blob);

        if (pdfUrlRef.current) {
          URL.revokeObjectURL(pdfUrlRef.current);
        }
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        setPdfFilename(`BranchComparativeMIS_${format}_${targetDate}.pdf`);
      } catch (err: any) {
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
        } else {
          const msg =
            err?.response?.data?.message ||
            err?.response?.data?.Message ||
            err?.message ||
            'शाखानिहाय तुलनात्मक MIS अहवाल तयार करताना त्रुटी आली.';
          setError(msg);
        }
      } finally {
        setLoading(false);
      }
    },
    [asOnDate, paperPreset, loadSanstha, user?.token]
  );

  useEffect(() => {
    if (!didAutoLoadRef.current && user?.token) {
      didAutoLoadRef.current = true;
      generateReport();
    }
  }, [user?.token, generateReport]);

  const handleExportExcel = () => {
    if (!reportData || !reportData.rows.length) return;

    const sheetRows: Record<string, string | number>[] = reportData.rows.map((r) => ({
      'अ.क्र.': r.srNo,
      'शाखा कोड': r.branchCode,
      'शाखा नाव': r.branchName,
      'सक्रिय सभासद': r.activeMembers,
      'शेअर भांडवल (₹)': r.shareCapital,
      'बचत ठेव (₹)': r.savingBalance,
      'मुदत ठेव FD (₹)': r.fdBalance,
      'आवर्ती ठेव RD (₹)': r.rdBalance,
      'पिग्मी ठेव (₹)': r.pigmyBalance,
      'एकूण ठेवी (₹)': r.totalDeposits,
      'सक्रिय कर्ज खाती': r.activeLoanAccounts,
      'एकूण कर्ज बाकी (₹)': r.totalLoanOutstanding,
      'CD Ratio (%)': r.cdRatio,
      'रोख शिल्लक (₹)': r.cashBalance,
      'IBT शिल्लक (₹)': r.ibtNetPosition,
      'निव्वळ नफा / तोटा (₹)': r.netProfitLoss,
    }));

    const t = reportData.totals;
    sheetRows.push({
      'अ.क्र.': '',
      'शाखा कोड': '',
      'शाखा नाव': `एकत्रित एकूण (${t.branchCount} शाखा)`,
      'सक्रिय सभासद': t.activeMembers,
      'शेअर भांडवल (₹)': t.shareCapital,
      'बचत ठेव (₹)': t.savingBalance,
      'मुदत ठेव FD (₹)': t.fdBalance,
      'आवर्ती ठेव RD (₹)': t.rdBalance,
      'पिग्मी ठेव (₹)': t.pigmyBalance,
      'एकूण ठेवी (₹)': t.totalDeposits,
      'सक्रिय कर्ज खाती': t.activeLoanAccounts,
      'एकूण कर्ज बाकी (₹)': t.totalLoanOutstanding,
      'CD Ratio (%)': t.cdRatio,
      'रोख शिल्लक (₹)': t.cashBalance,
      'IBT शिल्लक (₹)': t.ibtNetPosition,
      'निव्वळ नफा / तोटा (₹)': t.netProfitLoss,
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, ws, 'BranchComparativeMIS');
    XLSX.writeFile(wb, `BranchComparativeMIS_${reportData.asOnDate || asOnDate}.xlsx`);
  };

  return (
    <CbsQuestPdfReportViewer
      title="शाखानिहाय तुलनात्मक MIS"
      pdfUrl={pdfUrl}
      filename={pdfFilename}
      loading={loading}
      loadingText="शाखानिहाय तुलनात्मक MIS QuestPDF तयार होत आहे..."
      error={error}
      onView={() => generateReport()}
      onExportExcel={handleExportExcel}
      hasData={Boolean(reportData && reportData.rows.length > 0)}
      onClose={onClose}
      toolbarControls={
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="text-[11px] font-bold text-white/95 whitespace-nowrap">अखेर दिनांक:</label>
          <CbsDateInput
            value={asOnDate}
            onChange={(e) => setAsOnDate(e.target.value)}
            className="h-6 px-2 rounded bg-white text-slate-900 text-xs font-semibold border border-white/60"
          />
          <select
            value={paperPreset}
            onChange={(e) => {
              const next = e.target.value as CbsPaperPreset;
              setPaperPreset(next);
              generateReport(asOnDate, next);
            }}
            className="h-6 px-1.5 rounded bg-white text-slate-900 text-xs font-semibold border border-white/60 cursor-pointer"
          >
            <option value="a4-landscape">A4 लँडस्केप</option>
            <option value="legal-landscape">Legal लँडस्केप</option>
          </select>
        </div>
      }
    />
  );
}
