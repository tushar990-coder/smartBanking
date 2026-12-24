import React, { useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import Select from 'react-select';
import MemberSearchSelect, { MemberOption } from './common/MemberSearchSelect';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import { formatDisplayDate } from './common/CbsReportLayout';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { formatLocalYmd, parseYmdAsLocalDate } from '../utils/businessDateUtils';
import { CbsPaperPreset, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildSharesKhatavaniPayload, cbsToolbarSelectStyles } from '../utils/sharesReportsPdfBuilder';

interface SansthaInfo {
  sansthaID?: number;
  sansthaName?: string;
  address?: string;
  village?: string;
  taluka?: string;
  district?: string;
  pinCode?: string;
  mobileNo?: string;
  email?: string;
  registrationNo?: string;
  registrationDate?: string;
  joiningDate?: string;
}

interface Props {
  onClose?: () => void;
}

export default function SharesKhatavaniReport({ onClose }: Props) {
  const { user } = useAuth();
  const businessDateStr = useBusinessDate();

  const [ledgers, setLedgers] = useState<any[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [selectedLedger, setSelectedLedger] = useState<any>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<number | ''>('');
  const [fromDate, setFromDate] = useState<string>(() => {
    const b = parseYmdAsLocalDate(businessDateStr);
    const startYear = b.getMonth() < 3 ? b.getFullYear() - 1 : b.getFullYear();
    return formatLocalYmd(new Date(startYear, 3, 1));
  });
  const [toDate, setToDate] = useState<string>(businessDateStr);
  const [sansthaInfo, setSansthaInfo] = useState<SansthaInfo | null>(null);

  const [reportData, setReportData] = useState<any>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');

  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    fetchSansthaDetails();
    fetchData();
  }, []);

  const fetchSansthaDetails = async () => {
    try {
      const res = await axios.get('/api/SansthaDetails');
      if (res.data) {
        if (Array.isArray(res.data) && res.data.length > 0) {
          setSansthaInfo(res.data[0]);
        } else if (!Array.isArray(res.data)) {
          setSansthaInfo(res.data);
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchData = async () => {
    try {
      const [resLedgers, resMembers] = await Promise.all([
        axios.get('/api/Ledgers'),
        axios.get('/api/Members?ignoreSessionCutoff=true'),
      ]);

      if (resLedgers.data) {
        const shareLedgers = resLedgers.data.filter(
          (l: any) =>
            l.accountType === 'Share Capital' ||
            (l.ledgerName || '').includes('भाग') ||
            (l.ledgerName || '').includes('शेअर्स') ||
            (l.ledgerName || '').toLowerCase().includes('share') ||
            (l.accountGroup?.groupName || '').includes('भांडवल') ||
            (l.accountGroup?.groupName || '').includes('भाग')
        );

        const finalLedgers = shareLedgers.length > 0 ? shareLedgers : resLedgers.data;
        setLedgers(finalLedgers);

        const defaultShare =
          finalLedgers.find((l: any) => l.accountType === 'Share Capital') ||
          finalLedgers.find(
            (l: any) =>
              (l.ledgerName || '').includes('सभासद भाग') ||
              (l.ledgerName || '').includes('भाग भांडवल') ||
              (l.ledgerName || '').includes('शेअर्स')
          ) ||
          finalLedgers[0];

        if (defaultShare) {
          const id = defaultShare.ledgerID || defaultShare.ledgerId;
          if (id) {
            setSelectedLedger({
              value: id.toString(),
              label: `${defaultShare.ledgerName} (${defaultShare.accountGroup?.groupName || 'भांडवल'})`,
            });
          }
        }
      }

      if (resMembers.data) {
        setMembers(resMembers.data);
      }
    } catch (error) {
      console.error('Error fetching data:', error);
    }
  };

  const generatePdf = useCallback(
    async (data: any, preset: CbsPaperPreset) => {
      if (!data) return;
      setPdfLoading(true);
      setPdfError(null);
      try {
        const payload = buildSharesKhatavaniPayload({
          sansthaDetail: data.sansthaInfo || sansthaInfo,
          branchName: data.branchName || 'मुख्य शाखा',
          fromDate,
          toDate,
          ledgerLabel: selectedLedger?.label || '',
          reportData: data,
          paperPreset: preset,
        });
        const blob = await postQuestPdfBlob('/api/ReportPdf/SharesKhatavani', payload, user?.token);
        const nextUrl = URL.createObjectURL(blob);
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
      } catch (err: any) {
        console.error('Error generating Shares Khatavani PDF:', err);
        setPdfError(err?.message || 'QuestPDF शेअर्स खतावणी तयार करताना त्रुटी आली.');
      } finally {
        setPdfLoading(false);
      }
    },
    [sansthaInfo, fromDate, toDate, selectedLedger?.label, user?.token]
  );

  const handleViewReport = async () => {
    if (!selectedLedger?.value || !selectedMemberId || !fromDate || !toDate) {
      alert('कृपया सर्व माहिती निवडा (सभासद, लेजर आणि तारखा).');
      return;
    }

    setDataLoading(true);
    setPdfError(null);
    try {
      const response = await axios.get(
        `/api/Reports/member-ledger-statement?memberId=${selectedMemberId}&ledgerId=${selectedLedger.value}&fromDate=${fromDate}&toDate=${toDate}`
      );
      setReportData(response.data);
      await generatePdf(response.data, paperPreset);
    } catch (error: any) {
      console.error('Error fetching report:', error);
      setPdfError(error?.response?.data?.message || 'माहिती उपलब्ध नाही किंवा काही त्रुटी आली.');
      setReportData(null);
    } finally {
      setDataLoading(false);
    }
  };

  useEffect(() => {
    if (!reportData) return;
    generatePdf(reportData, paperPreset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperPreset]);

  const ledgerOptions = ledgers.map((l) => ({
    value: l.ledgerID.toString(),
    label: `${l.ledgerName} (${l.accountGroup?.groupName || 'भांडवल'})`,
  }));

  const handleExportExcel = () => {
    if (!reportData) {
      alert('एक्सपोर्ट करण्यासाठी माहिती नाही.');
      return;
    }

    const transactions = reportData.transactions || [];
    const openingBalance = reportData.openingBalance || 0;
    const closingBalance = reportData.closingBalance || 0;
    const totalDebit = reportData.totalDebit || 0;
    const totalCredit = reportData.totalCredit || 0;

    const excelData: any[] = [];
    excelData.push({
      'अ.क्र.': '',
      'दिनांक': formatDisplayDate(fromDate),
      'व्हाउचर क्र.': '-',
      'तपशील': 'आरंभीची शिल्लक (Opening Balance)',
      'नावे रक्कम (Debit ₹)': 0,
      'जमा रक्कम (Credit ₹)': 0,
      'शिल्लक (Balance ₹)': openingBalance,
    });

    let sr = 1;
    transactions.forEach((tx: any) => {
      const txDate = tx.date || tx.voucherDate;
      const drVal = Number(tx.debit ?? tx.debitAmount ?? 0);
      const crVal = Number(tx.credit ?? tx.creditAmount ?? 0);
      const balVal = Number(tx.balance ?? tx.runningBalance ?? 0);
      excelData.push({
        'अ.क्र.': sr++,
        'दिनांक': formatDisplayDate(txDate),
        'व्हाउचर क्र.': tx.voucherNo || '-',
        'तपशील': tx.particulars || tx.narration || '-',
        'नावे रक्कम (Debit ₹)': drVal,
        'जमा रक्कम (Credit ₹)': crVal,
        'शिल्लक (Balance ₹)': balVal,
      });
    });

    excelData.push({
      'अ.क्र.': '',
      'दिनांक': formatDisplayDate(toDate),
      'व्हाउचर क्र.': '',
      'तपशील': 'एकूण व्यवहार (Total)',
      'नावे रक्कम (Debit ₹)': totalDebit,
      'जमा रक्कम (Credit ₹)': totalCredit,
      'शिल्लक (Balance ₹)': closingBalance,
    });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'शेअर्स खतावणी');
    XLSX.writeFile(workbook, `Shares_Khatavani_${reportData.memberCode || 'Member'}.xlsx`);
  };

  const toolbarControls = (
    <>
      <div className="w-52 sm:w-64 text-slate-900 shrink-0">
        <MemberSearchSelect
          members={members}
          value={selectedMemberId}
          onChange={(val) => setSelectedMemberId(val)}
          placeholder="सभासद नाव / कोड / जुना क्र..."
          compact={true}
        />
      </div>

      <div className="w-44 sm:w-52 text-slate-900 shrink-0">
        <Select
          options={ledgerOptions}
          value={selectedLedger}
          onChange={setSelectedLedger}
          placeholder="-- लेजर निवडा --"
          menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
          menuPosition="fixed"
          styles={cbsToolbarSelectStyles}
        />
      </div>

      <div className="bg-white text-slate-900 rounded px-1 h-6 flex items-center gap-1 border border-white/60 shrink-0">
        <span className="text-[10px] font-bold text-slate-600">पासून</span>
        <CbsDateInput
          maxToday
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="h-5 border-0 bg-transparent text-[11px] font-semibold text-slate-900 focus:outline-none w-[92px]"
        />
      </div>

      <div className="bg-white text-slate-900 rounded px-1 h-6 flex items-center gap-1 border border-white/60 shrink-0">
        <span className="text-[10px] font-bold text-slate-600">पर्यंत</span>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="h-5 border-0 bg-transparent text-[11px] font-semibold text-slate-900 focus:outline-none w-[92px]"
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

  return (
    <CbsQuestPdfReportViewer
      title="शेअर्स खतावणी"
      pdfUrl={pdfUrl}
      filename={`SharesKhatavani_${reportData?.memberCode || reportData?.memberNo || 'Member'}_${toDate}.pdf`}
      loading={dataLoading || pdfLoading}
      loadingText={dataLoading ? 'डेटा लोड होत आहे...' : 'QuestPDF शेअर्स खतावणी तयार होत आहे...'}
      error={pdfError}
      onView={handleViewReport}
      onExportExcel={handleExportExcel}
      hasData={Boolean(reportData)}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
