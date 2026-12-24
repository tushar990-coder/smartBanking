import React, { useState, useEffect, useRef, useCallback } from 'react';
import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { formatLocalYmd, getBusinessDateStr } from '../utils/businessDateUtils';
import MemberSearchSelect, { MemberOption } from './common/MemberSearchSelect';
import { formatDisplayDate } from './common/CbsReportLayout';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import { ArrowLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import { CbsPaperPreset, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildLabhanshKhatavaniPayload } from '../utils/sharesReportsPdfBuilder';

interface DividendKhatavaniRow {
  voucherID: number;
  voucherDetailID: number;
  voucherDate: string;
  voucherNo: string;
  voucherType: string;
  paymentMode: string;
  particulars: string;
  financialYear?: string | null;
  dividendPercentage?: number | null;
  debitAmount: number;
  creditAmount: number;
  runningBalance: number;
  balanceType: string;
  branchName?: string;
}

interface DividendKhatavaniReportData {
  sansthaInfo?: any;
  branchID?: number | null;
  branchName: string;
  ledgerID: number;
  ledgerName: string;
  fromDate: string;
  toDate: string;
  memberID?: number | null;
  customerID?: number | null;
  memberNo: string;
  legacyMemberNo: string;
  cifNo: string;
  memberName: string;
  mobileNo: string;
  village: string;
  taluka: string;
  address: string;
  shareAccountNo: string;
  totalShareCount: number;
  totalShareCapital: number;
  openingBalance: number;
  openingBalanceType: string;
  openingBalanceSource: string;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  closingBalanceType: string;
  transactions: DividendKhatavaniRow[];
}

interface Props {
  onNavigate?: (tab: string, params?: any) => void;
  onClose?: () => void;
}

const fmtCurrency = (n: number | null | undefined) =>
  (n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const getDefaultFyStart = (refYmd: string): string => {
  const clean = (refYmd || '').split('T')[0];
  const parts = clean.split('-').map(Number);
  const year = parts.length === 3 && !Number.isNaN(parts[0]) ? parts[0] : new Date().getFullYear();
  const month = parts.length === 3 && !Number.isNaN(parts[1]) ? parts[1] : new Date().getMonth() + 1;
  const startYear = month < 4 ? year - 1 : year;
  return `${startYear}-04-01`;
};

export default function SabhasadLabhanshKhatavaniReport({ onNavigate, onClose }: Props) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const defaultToDate = getBusinessDateStr(user?.businessDate) || formatLocalYmd(new Date());
  const defaultFromDate = getDefaultFyStart(defaultToDate);

  const [branches, setBranches] = useState<any[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [selectedLedgerId, setSelectedLedgerId] = useState<string>('');
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<number | ''>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [fromDate, setFromDate] = useState<string>(defaultFromDate);
  const [toDate, setToDate] = useState<string>(defaultToDate);

  const [sansthaInfo, setSansthaInfo] = useState<any>(null);
  const [reportData, setReportData] = useState<DividendKhatavaniReportData | null>(null);
  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');
  const [cameFromList, setCameFromList] = useState<boolean>(false);

  const pdfUrlRef = useRef<string | null>(null);
  const autoFetchDoneRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const getBranchName = useCallback(
    (branchOverride?: string, dataBranch?: string) => {
      if (dataBranch) return dataBranch;
      const bVal = branchOverride !== undefined ? branchOverride : selectedBranchId;
      if (!bVal || bVal === 'all') return 'सर्व शाखा';
      const b = branches.find((item: any) => String(item.branchID) === String(bVal));
      return b ? b.branchName : 'मुख्य शाखा';
    },
    [selectedBranchId, branches]
  );

  const generatePdf = useCallback(
    async (data: DividendKhatavaniReportData, preset: CbsPaperPreset, branchOverride?: string) => {
      setPdfLoading(true);
      setPdfError(null);
      try {
        const payload = buildLabhanshKhatavaniPayload({
          sansthaDetail: data.sansthaInfo || sansthaInfo,
          branchName: getBranchName(branchOverride, data.branchName),
          reportData: data,
          paperPreset: preset,
        });
        const blob = await postQuestPdfBlob('/api/ReportPdf/LabhanshKhatavani', payload, user?.token);
        const nextUrl = URL.createObjectURL(blob);
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
      } catch (err: any) {
        console.error('Error generating dividend khatavani PDF', err);
        setPdfError(err?.message || 'QuestPDF लाभांश खतावणी तयार करताना त्रुटी आली.');
      } finally {
        setPdfLoading(false);
      }
    },
    [sansthaInfo, getBranchName, user?.token]
  );

  const fetchReport = useCallback(
    async (overrides?: {
      memberId?: number | '';
      customerId?: number | null;
      ledgerId?: string;
      fromDate?: string;
      toDate?: string;
      branchId?: string;
    }) => {
      const mId = overrides?.memberId !== undefined ? overrides.memberId : selectedMemberId;
      const cId = overrides?.customerId !== undefined ? overrides.customerId : selectedCustomerId;
      const lId = overrides?.ledgerId !== undefined ? overrides.ledgerId : selectedLedgerId;
      const fDate = overrides?.fromDate !== undefined ? overrides.fromDate : fromDate;
      const tDate = overrides?.toDate !== undefined ? overrides.toDate : toDate;
      const bId = overrides?.branchId !== undefined ? overrides.branchId : selectedBranchId;

      if (!mId && !cId) {
        toast.error('कृपया सभासद निवडा.');
        return;
      }
      if (!fDate || !tDate) {
        toast.error('कृपया सुरुवातीची व अंतिम तारीख निवडा.');
        return;
      }
      if (tDate < fDate) {
        toast.error('अंतिम तारीख ही सुरुवातीच्या तारखेपेक्षा लहान असू शकत नाही.');
        return;
      }

      setDataLoading(true);
      setPdfError(null);
      try {
        const params = new URLSearchParams();
        if (mId) params.set('memberId', String(mId));
        if (cId && cId > 0) params.set('customerId', String(cId));
        if (lId) params.set('ledgerId', String(lId));
        params.set('fromDate', fDate);
        params.set('toDate', tDate);
        if (bId && bId !== 'all') {
          params.set('branchId', bId);
        }

        const res = await api.get<DividendKhatavaniReportData>(
          `/api/Reports/sabhasad-labhansh-khatavani?${params.toString()}`
        );
        setReportData(res.data);
        if (!lId && res.data?.ledgerID) {
          setSelectedLedgerId(String(res.data.ledgerID));
        }
        await generatePdf(res.data, paperPreset, bId);
      } catch (err: any) {
        console.error('Error fetching dividend khatavani', err);
        const msg =
          err?.response?.data?.message ||
          (typeof err?.response?.data === 'string' ? err.response.data : null) ||
          'लाभांश खतावणी लोड करताना त्रुटी आली.';
        setPdfError(msg);
        toast.error(msg);
        setReportData(null);
      } finally {
        setDataLoading(false);
      }
    },
    [selectedMemberId, selectedCustomerId, selectedLedgerId, fromDate, toDate, selectedBranchId, paperPreset, generatePdf]
  );

  useEffect(() => {
    if (!reportData) return;
    generatePdf(reportData, paperPreset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperPreset]);

  useEffect(() => {
    const loadInitial = async () => {
      const urlParams = new URLSearchParams(window.location.search);
      const qMemberId = Number(urlParams.get('memberId') || 0) || '';
      const qCustomerId = Number(urlParams.get('customerId') || 0) || null;
      const qLedgerId = urlParams.get('ledgerId') || '';
      const qBranchId = urlParams.get('branchId') || '';
      const qFromDate = urlParams.get('fromDate') || '';
      const qToDate = urlParams.get('toDate') || '';

      if (qMemberId || qCustomerId) {
        setCameFromList(true);
      }

      const resolvedBranch =
        isHOUser && qBranchId
          ? qBranchId
          : lockedBranchId
          ? String(lockedBranchId)
          : initialBranchId;

      if (resolvedBranch !== selectedBranchId) {
        setSelectedBranchId(resolvedBranch);
      }

      try {
        const [resBranches, resSanstha, resFy, resLedgers, resMembers] = await Promise.all([
          api.get('/api/Branches').catch(() => ({ data: [] })),
          api.get('/api/SansthaDetails').catch(() => ({ data: null })),
          api.get('/api/FinancialYears').catch(() => ({ data: [] })),
          api.get('/api/Ledgers').catch(() => ({ data: [] })),
          api
            .get(
              resolvedBranch && resolvedBranch !== 'all'
                ? `/api/Members?branchId=${resolvedBranch}`
                : '/api/Members'
            )
            .catch(() => ({ data: [] })),
        ]);

        setBranches(resBranches.data || []);

        if (resSanstha.data) {
          setSansthaInfo(Array.isArray(resSanstha.data) ? resSanstha.data[0] : resSanstha.data);
        }

        let resolvedFrom = qFromDate || defaultFromDate;
        let resolvedTo = qToDate || defaultToDate;
        if (Array.isArray(resFy.data) && resFy.data.length > 0) {
          const activeFy = resFy.data.find((y: any) => y.isActive) || resFy.data[0];
          if (!qFromDate && activeFy?.startDate) {
            resolvedFrom = String(activeFy.startDate).split('T')[0];
          }
          if (!qToDate && !user?.businessDate && activeFy?.endDate) {
            resolvedTo = String(activeFy.endDate).split('T')[0];
          }
        }
        setFromDate(resolvedFrom);
        setToDate(resolvedTo);

        let resolvedLedger = qLedgerId;
        if (Array.isArray(resLedgers.data)) {
          const sortedLedgers = [...resLedgers.data].sort((a: any, b: any) => {
            const isDivA =
              a.accountType === 'Dividend Payable' ||
              (a.ledgerName || '').includes('लाभांश') ||
              (a.ledgerName || '').includes('डिव्हीडंड');
            const isDivB =
              b.accountType === 'Dividend Payable' ||
              (b.ledgerName || '').includes('लाभांश') ||
              (b.ledgerName || '').includes('डिव्हीडंड');
            if (isDivA && !isDivB) return -1;
            if (!isDivA && isDivB) return 1;
            return (a.ledgerID || 0) - (b.ledgerID || 0);
          });
          setLedgers(sortedLedgers);

          if (!resolvedLedger) {
            const defaultDiv =
              sortedLedgers.find((l: any) => l.accountType === 'Dividend Payable') ||
              sortedLedgers.find(
                (l: any) =>
                  (l.ledgerName || '').includes('देणे') &&
                  ((l.ledgerName || '').includes('लाभांश') || (l.ledgerName || '').includes('डिव्हीडंड'))
              ) ||
              sortedLedgers.find(
                (l: any) =>
                  (l.ledgerName || '').includes('लाभांश') || (l.ledgerName || '').includes('डिव्हीडंड')
              );
            if (defaultDiv) {
              resolvedLedger = String(defaultDiv.ledgerID);
            }
          }
        }
        if (resolvedLedger) {
          setSelectedLedgerId(resolvedLedger);
        }

        const loadedMembers: MemberOption[] = Array.isArray(resMembers.data) ? resMembers.data : [];
        setMembers(loadedMembers);

        let resolvedMemberId: number | '' = qMemberId;
        let resolvedCustomerId: number | null = qCustomerId;
        if (qMemberId && !qCustomerId) {
          const hit = loadedMembers.find(
            (m: any) => Number(m.memberID || m.memberId) === Number(qMemberId)
          );
          if (hit) {
            resolvedCustomerId = Number(hit.customerID || hit.customerId || 0) || null;
          }
        } else if (!qMemberId && qCustomerId) {
          const hit = loadedMembers.find(
            (m: any) => Number(m.customerID || m.customerId) === Number(qCustomerId)
          );
          if (hit) {
            resolvedMemberId = Number(hit.memberID || hit.memberId) || '';
          }
        }

        if (resolvedMemberId) setSelectedMemberId(resolvedMemberId);
        if (resolvedCustomerId) setSelectedCustomerId(resolvedCustomerId);

        if ((resolvedMemberId || resolvedCustomerId) && !autoFetchDoneRef.current) {
          autoFetchDoneRef.current = true;
          await fetchReport({
            memberId: resolvedMemberId,
            customerId: resolvedCustomerId,
            ledgerId: resolvedLedger,
            fromDate: resolvedFrom,
            toDate: resolvedTo,
            branchId: resolvedBranch,
          });
        }
      } catch (err) {
        console.error('Failed to initialize Dividend Khatavani', err);
      }
    };

    loadInitial();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleBranchChange = async (newBranch: string) => {
    setSelectedBranchId(newBranch);
    setSelectedMemberId('');
    setSelectedCustomerId(null);
    setReportData(null);
    if (pdfUrlRef.current) {
      URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = null;
      setPdfUrl(null);
    }
    try {
      const res = await api.get(
        newBranch && newBranch !== 'all' ? `/api/Members?branchId=${newBranch}` : '/api/Members'
      );
      setMembers(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Error reloading members for branch', err);
    }
  };

  const handleMemberChange = (val: number | '', option?: any) => {
    setSelectedMemberId(val);
    const matched =
      option ||
      members.find((m: any) => Number(m.memberID || m.memberId || m.id) === Number(val));
    const cId = Number(matched?.customerID || matched?.customerId || 0) || null;
    setSelectedCustomerId(cId);
  };

  const activeSanstha = reportData?.sansthaInfo || sansthaInfo;
  const transactions = reportData?.transactions || [];

  const handleExportExcel = async () => {
    if (!reportData) {
      toast.error('एक्सपोर्ट करण्यासाठी माहिती उपलब्ध नाही.');
      return;
    }

    try {
      const workbook = new ExcelJS.Workbook();
      const ws = workbook.addWorksheet('सभासद लाभांश खतावणी');

      ws.columns = [
        { header: 'अ.क्र.', key: 'sr', width: 8 },
        { header: 'दिनांक', key: 'date', width: 13 },
        { header: 'व्हाउचर क्र.', key: 'voucherNo', width: 20 },
        { header: 'प्रकार / माध्यम', key: 'mode', width: 18 },
        { header: 'तपशील (Particulars)', key: 'particulars', width: 42 },
        { header: 'नावे / वाटप (Dr ₹)', key: 'debit', width: 16 },
        { header: 'जमा / देय (Cr ₹)', key: 'credit', width: 16 },
        { header: 'शिल्लक रक्कम (₹)', key: 'balance', width: 18 },
      ];

      ws.insertRow(1, [activeSanstha?.sansthaName || 'सहकारी पतसंस्था मर्यादित']);
      ws.mergeCells('A1:H1');
      ws.getRow(1).font = { bold: true, size: 14 };
      ws.getRow(1).alignment = { horizontal: 'center' };

      ws.insertRow(2, [
        `सभासद लाभांश खतावणी पत्रक (${formatDisplayDate(reportData.fromDate)} ते ${formatDisplayDate(reportData.toDate)}) | शाखा: ${getBranchName(undefined, reportData.branchName)}`,
      ]);
      ws.mergeCells('A2:H2');
      ws.getRow(2).font = { bold: true, size: 11 };
      ws.getRow(2).alignment = { horizontal: 'center' };

      const memberMeta = `सभासद क्र.: ${reportData.memberNo || '-'}${
        reportData.legacyMemberNo ? ` (जुना: ${reportData.legacyMemberNo})` : ''
      } | CIF: ${reportData.cifNo || '-'} | नाव: ${reportData.memberName || '-'} | लेजर: ${reportData.ledgerName}`;
      ws.insertRow(3, [memberMeta]);
      ws.mergeCells('A3:H3');
      ws.getRow(3).font = { bold: true, size: 10 };

      const headerRow = ws.getRow(4);
      headerRow.font = { bold: true };
      headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
      headerRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' },
        };
      });

      const obRow = ws.addRow({
        sr: '-',
        date: formatDisplayDate(reportData.fromDate),
        voucherNo: '-',
        mode: 'आरंभी शिल्लक',
        particulars: 'आरंभीची देय लाभांश शिल्लक (Opening Balance)',
        debit: 0,
        credit: 0,
        balance: `${fmtCurrency(reportData.openingBalance)} ${reportData.openingBalanceType}`,
      });
      obRow.font = { bold: true };

      transactions.forEach((tx, idx) => {
        const fyTag = tx.financialYear
          ? ` [आ.व. ${tx.financialYear}${tx.dividendPercentage ? ` @ ${tx.dividendPercentage}%` : ''}]`
          : '';
        ws.addRow({
          sr: idx + 1,
          date: formatDisplayDate(tx.voucherDate),
          voucherNo: tx.voucherNo || '-',
          mode: tx.paymentMode || tx.voucherType || '-',
          particulars: `${tx.particulars || '-'}${fyTag}`,
          debit: tx.debitAmount || 0,
          credit: tx.creditAmount || 0,
          balance: `${fmtCurrency(tx.runningBalance)} ${tx.balanceType}`,
        });
      });

      const totalRow = ws.addRow({
        sr: '',
        date: formatDisplayDate(reportData.toDate),
        voucherNo: '',
        mode: '',
        particulars: 'एकूण व्यवहार / अखेरची देय शिल्लक (Total / Closing):',
        debit: reportData.totalDebit,
        credit: reportData.totalCredit,
        balance: `${fmtCurrency(reportData.closingBalance)} ${reportData.closingBalanceType}`,
      });
      totalRow.font = { bold: true };
      totalRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
        cell.border = {
          top: { style: 'medium' },
          left: { style: 'thin' },
          bottom: { style: 'medium' },
          right: { style: 'thin' },
        };
      });

      ws.getColumn('debit').numFmt = '#,##0.00';
      ws.getColumn('credit').numFmt = '#,##0.00';

      const buffer = await workbook.xlsx.writeBuffer();
      const safeMember = (reportData.memberNo || reportData.cifNo || 'Member').replace(/[^a-zA-Z0-9_-]/g, '_');
      saveAs(
        new Blob([buffer], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        `Sabhasad_Labhansh_Khatavani_${safeMember}_${reportData.toDate.split('T')[0]}.xlsx`
      );
      toast.success('एक्सेल फाईल यशस्वीरीत्या डाउनलोड झाली.');
    } catch (err) {
      console.error('Excel export failed', err);
      toast.error('एक्सेल एक्सपोर्ट करताना त्रुटी आली.');
    }
  };

  const toolbarControls = (
    <>
      {cameFromList && onNavigate && (
        <button
          type="button"
          onClick={() => onNavigate('sabhasad-labhansh-report')}
          className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/40 text-[10.5px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
          title="सभासद लाभांश यादीकडे परत जा"
        >
          <ArrowLeft size={11} />
          <span>यादी</span>
        </button>
      )}

      <select
        value={selectedBranchId}
        disabled={!isHOUser}
        onChange={(e) => handleBranchChange(e.target.value)}
        className="h-6 rounded border border-white/60 bg-white px-1.5 text-[11px] font-semibold text-slate-900 focus:outline-none w-24 sm:w-28 disabled:bg-slate-200 disabled:text-slate-600 shrink-0"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId
          ? branches
          : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId))
        ).map((b: any) => (
          <option key={b.branchID} value={String(b.branchID)}>
            {b.branchName}
          </option>
        ))}
      </select>

      <div className="w-52 sm:w-64 text-slate-900 shrink-0">
        <MemberSearchSelect
          members={members}
          value={selectedMemberId}
          onChange={handleMemberChange}
          placeholder="सभासद नाव, कोड, जुना क्र..."
          compact={true}
        />
      </div>

      <select
        value={selectedLedgerId}
        onChange={(e) => setSelectedLedgerId(e.target.value)}
        className="h-6 rounded border border-white/60 bg-white px-1.5 text-[11px] font-bold text-slate-900 focus:outline-none w-36 sm:w-44 shrink-0"
        title="लाभांश लेजर निवडा"
      >
        <option value="">-- लेजर (Auto) --</option>
        {ledgers.map((l: any) => (
          <option key={l.ledgerID} value={String(l.ledgerID)}>
            {l.ledgerID} - {l.ledgerName}
          </option>
        ))}
      </select>

      <div className="bg-white text-slate-900 rounded px-1 h-6 flex items-center gap-1 border border-white/60 shrink-0">
        <span className="text-[10px] font-bold text-slate-600">पासून</span>
        <CbsDateInput
          maxToday
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="h-5 border-0 bg-transparent text-[11px] font-semibold text-slate-900 focus:outline-none w-[90px]"
        />
      </div>

      <div className="bg-white text-slate-900 rounded px-1 h-6 flex items-center gap-1 border border-white/60 shrink-0">
        <span className="text-[10px] font-bold text-slate-600">पर्यंत</span>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="h-5 border-0 bg-transparent text-[11px] font-semibold text-slate-900 focus:outline-none w-[90px]"
        />
      </div>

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

  const safeMember = (reportData?.memberNo || reportData?.cifNo || 'Member').replace(/[^a-zA-Z0-9_-]/g, '_');

  return (
    <CbsQuestPdfReportViewer
      title="लाभांश खतावणी"
      pdfUrl={pdfUrl}
      filename={`Sabhasad_Labhansh_Khatavani_${safeMember}_${toDate}.pdf`}
      loading={dataLoading || pdfLoading}
      loadingText={dataLoading ? 'डेटा लोड होत आहे...' : 'QuestPDF लाभांश खतावणी तयार होत आहे...'}
      error={pdfError}
      onView={() => fetchReport()}
      onExportExcel={handleExportExcel}
      hasData={Boolean(reportData)}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
