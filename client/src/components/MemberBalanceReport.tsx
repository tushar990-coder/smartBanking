import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import { CbsPaperPreset, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildMemberBalanceTabularPayload, MemberBalancePdfRow } from '../utils/sharesReportsPdfBuilder';

interface MemberBalanceRow extends MemberBalancePdfRow {
  memberId: number;
  memberCode: string;
  legacyMemberNo?: string;
  cifNo?: string;
  memberName: string;
  balance: number;
  balanceType?: string;
}

interface Props {
  onClose?: () => void;
}

export default function MemberBalanceReport({ onClose }: Props) {
  const { user, globalBranchId } = useAuth();
  const businessDateStr = useBusinessDate();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [selectedLedgerId, setSelectedLedgerId] = useState<string>('');
  const [asOfDate, setAsOfDate] = useState<string>(() => businessDateStr);

  const [balances, setBalances] = useState<MemberBalanceRow[]>([]);
  const [hasFetched, setHasFetched] = useState<boolean>(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');

  const [branches, setBranches] = useState<any[]>([]);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);
  const [searchTerm, setSearchTerm] = useState<string>('');

  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    fetchInitialData();
  }, []);

  const fetchInitialData = async () => {
    try {
      const [sansthaRes, ledgersRes, branchesRes] = await Promise.all([
        axios.get('/api/SansthaDetails'),
        axios.get('/api/Ledgers'),
        axios.get('/api/Branches'),
      ]);

      if (sansthaRes.data) {
        if (Array.isArray(sansthaRes.data) && sansthaRes.data.length > 0) {
          setSansthaDetail(sansthaRes.data[0]);
        } else if (!Array.isArray(sansthaRes.data)) {
          setSansthaDetail(sansthaRes.data);
        }
      }

      if (ledgersRes.data) {
        const personalLedgers = ledgersRes.data.filter(
          (l: any) => l.accountType === 'Personal Account' || l.accountType === 'Share Capital'
        );
        setLedgers(personalLedgers);
        if (personalLedgers.length > 0) {
          setSelectedLedgerId(personalLedgers[0].ledgerID.toString());
        }
      }

      if (branchesRes.data) {
        setBranches(branchesRes.data || []);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const selectedLedgerName =
    ledgers.find((l) => l.ledgerID.toString() === selectedLedgerId)?.ledgerName || '';

  const getBranchName = useCallback(() => {
    if (selectedBranchId === 'all') return 'सर्व शाखा';
    const b = branches.find((item: any) => item.branchID?.toString() === selectedBranchId);
    return b ? b.branchName : 'मुख्य शाखा';
  }, [selectedBranchId, branches]);

  const filteredBalances = useMemo(() => {
    if (!searchTerm.trim()) return balances;
    const term = searchTerm.toLowerCase().trim();
    return balances.filter(
      (item) =>
        (item.memberCode && item.memberCode.toLowerCase().includes(term)) ||
        (item.legacyMemberNo && item.legacyMemberNo.toLowerCase().includes(term)) ||
        (item.cifNo && item.cifNo.toLowerCase().includes(term)) ||
        (item.memberName && item.memberName.toLowerCase().includes(term))
    );
  }, [balances, searchTerm]);

  const totalBalanceSum = useMemo(
    () => filteredBalances.reduce((sum, r) => sum + (r.balance || 0), 0),
    [filteredBalances]
  );

  const generatePdf = useCallback(
    async (rowsToPrint: MemberBalanceRow[], preset: CbsPaperPreset) => {
      setPdfLoading(true);
      setPdfError(null);
      try {
        const payload = buildMemberBalanceTabularPayload({
          sansthaDetail,
          branchName: getBranchName(),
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
        console.error(err);
        setPdfError(err?.message || 'QuestPDF सभासद शेअर्स यादी तयार करताना त्रुटी आली.');
      } finally {
        setPdfLoading(false);
      }
    },
    [sansthaDetail, getBranchName, selectedLedgerName, asOfDate, user?.token]
  );

  const fetchReport = async () => {
    if (!selectedLedgerId) {
      alert('कृपया लेजर निवडा (Please select a ledger)');
      return;
    }

    setDataLoading(true);
    setPdfError(null);
    try {
      const params: any = {
        ledgerId: selectedLedgerId,
        asOfDate: asOfDate,
      };
      if (selectedBranchId !== 'all') {
        params.branchId = selectedBranchId;
      }

      const res = await axios.get('/api/Reports/MemberBalances', { params });
      const fetched: MemberBalanceRow[] = Array.isArray(res.data) ? res.data : [];
      setBalances(fetched);
      setHasFetched(true);

      const term = searchTerm.toLowerCase().trim();
      const filtered = !term
        ? fetched
        : fetched.filter(
            (item) =>
              (item.memberCode && item.memberCode.toLowerCase().includes(term)) ||
              (item.legacyMemberNo && item.legacyMemberNo.toLowerCase().includes(term)) ||
              (item.cifNo && item.cifNo.toLowerCase().includes(term)) ||
              (item.memberName && item.memberName.toLowerCase().includes(term))
          );

      await generatePdf(filtered, paperPreset);
    } catch (err: any) {
      console.error(err);
      setPdfError(err?.response?.data?.message || 'सभासद शेअर्स यादी लोड करताना त्रुटी आली.');
    } finally {
      setDataLoading(false);
    }
  };

  // Re-render QuestPDF when paper preset or search filter changes after data has been fetched
  useEffect(() => {
    if (!hasFetched) return;
    const t = setTimeout(() => {
      generatePdf(filteredBalances, paperPreset);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperPreset, searchTerm]);

  const handleExportExcel = () => {
    if (filteredBalances.length === 0) {
      alert('एक्सेलमध्ये एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }

    const excelRows: any[] = [];
    let sr = 1;

    filteredBalances.forEach((r) => {
      excelRows.push({
        'अ.क्र.': sr++,
        'सभासद क्र.': r.memberCode || r.memberId,
        'जुना सभासद क्र.': r.legacyMemberNo || '-',
        'CIF क्र.': r.cifNo || '-',
        'सभासदाचे नाव': r.memberName,
        'बाकी रक्कम (₹)': r.balance || 0,
      });
    });

    excelRows.push({
      'अ.क्र.': '',
      'सभासद क्र.': '',
      'जुना सभासद क्र.': '',
      'CIF क्र.': '',
      'सभासदाचे नाव': 'एकूण बेरीज (Grand Total):',
      'बाकी रक्कम (₹)': totalBalanceSum,
    });

    const worksheet = XLSX.utils.json_to_sheet(excelRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'सभासद शिल्लक');
    XLSX.writeFile(workbook, `Member_Balances_${asOfDate}.xlsx`);
  };

  const toolbarControls = (
    <>
      <select
        value={selectedBranchId}
        disabled={!isHOUser}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        className="h-6 rounded border border-white/60 bg-white px-1.5 text-[11px] font-semibold text-slate-900 focus:outline-none w-28 sm:w-32 disabled:bg-slate-200 disabled:text-slate-600 shrink-0"
        title="शाखा निवडा"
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
        className="h-6 rounded border border-white/60 bg-white px-1.5 text-[11px] font-bold text-slate-900 focus:outline-none w-36 sm:w-48 shrink-0"
        title="लेजर निवडा"
      >
        {ledgers.map((l: any) => (
          <option key={l.ledgerID} value={l.ledgerID.toString()}>
            {l.ledgerName}
          </option>
        ))}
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
        placeholder="नाव / कोड शोधा..."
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

  return (
    <CbsQuestPdfReportViewer
      title="सभासद शेअर्स बाकी"
      pdfUrl={pdfUrl}
      filename={`MemberSharesBalanceList_${asOfDate}.pdf`}
      loading={dataLoading || pdfLoading}
      loadingText={dataLoading ? 'डेटा लोड होत आहे...' : 'QuestPDF सभासद शेअर्स यादी तयार होत आहे...'}
      error={pdfError}
      onView={fetchReport}
      onExportExcel={handleExportExcel}
      hasData={filteredBalances.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
