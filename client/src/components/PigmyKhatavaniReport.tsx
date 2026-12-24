import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import Select from 'react-select';
import { formatDisplayDate } from './common/CbsReportLayout';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { formatLocalYmd, parseYmdAsLocalDate } from '../utils/businessDateUtils';
import { CbsPaperPreset, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildPigmyKhatavaniPdfRequest, cbsToolbarSelectStyles, fmtPigmyAmt } from '../utils/pigmyReportsPdfBuilder';

export interface PigmyKhatavaniReportProps {
  onClose?: () => void;
}

export default function PigmyKhatavaniReport({ onClose }: PigmyKhatavaniReportProps) {
  const { user } = useAuth();
  const businessDateStr = useBusinessDate();

  const [accounts, setAccounts] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<any>(null);
  const [selectedAccount, setSelectedAccount] = useState<any>(null);
  const [fromDate, setFromDate] = useState<string>(() => {
    const b = parseYmdAsLocalDate(businessDateStr);
    const startYear = b.getMonth() < 3 ? b.getFullYear() - 1 : b.getFullYear();
    return formatLocalYmd(new Date(startYear, 3, 1));
  });
  const [toDate, setToDate] = useState<string>(businessDateStr);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');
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
    fetchInitialData();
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
      console.error('Error fetching sanstha detail:', err);
    }
  };

  const renderPdf = async (
    data: any,
    preset: CbsPaperPreset = paperPreset,
    fDate: string = fromDate,
    tDate: string = toDate
  ) => {
    const activeSanstha = data?.sansthaDetail || sansthaDetail;
    const payload = buildPigmyKhatavaniPdfRequest({
      sansthaDetail: activeSanstha,
      fromDate: fDate,
      toDate: tDate,
      reportData: data,
      paperPreset: preset,
    });
    const blob = await postQuestPdfBlob('/api/ReportPdf/PigmyKhatavani', payload, user?.token);
    const nextUrl = URL.createObjectURL(blob);
    if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    pdfUrlRef.current = nextUrl;
    setPdfUrl(nextUrl);
  };

  const loadReport = async (
    accId: string | number,
    fDate: string = fromDate,
    tDate: string = toDate
  ) => {
    if (!accId) return;
    setIsLoading(true);
    setError(null);
    try {
      let url = `/api/Reports/PigmyKhatavani/${accId}?_t=${Date.now()}&`;
      if (fDate) url += `fromDate=${fDate}&`;
      if (tDate) url += `toDate=${tDate}&`;

      const response = await axios.get(url);
      setReportData(response.data);
      await renderPdf(response.data, paperPreset, fDate, tDate);
    } catch (err: any) {
      console.error('Error fetching Pigmy Khatavani report:', err);
      setError(err?.message || 'माहिती उपलब्ध नाही किंवा QuestPDF तयार करताना त्रुटी आली.');
      setReportData(null);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchInitialData = async () => {
    try {
      const [resAccounts, resAgents, resFy] = await Promise.all([
        axios.get('/api/PigmyAccounts?sortOrder=asc&ignoreSessionCutoff=true').catch(() => ({ data: [] })),
        axios.get('/api/PigmyAgents').catch(() => ({ data: [] })),
        axios.get('/api/FinancialYears').catch(() => ({ data: [] })),
      ]);

      const accData = resAccounts.data || [];
      const agentData = resAgents.data || [];
      const fyData = resFy.data || [];

      let effectiveFrom = fromDate;
      if (Array.isArray(fyData)) {
        const activeFy = fyData.find((f: any) => f.isActive);
        if (activeFy && activeFy.startDate) {
          effectiveFrom = String(activeFy.startDate).split('T')[0];
          setFromDate(effectiveFrom);
        }
      }

      if (Array.isArray(accData)) {
        accData.sort((a: any, b: any) => (a.accountNo || '').localeCompare(b.accountNo || '', undefined, { numeric: true }));
        setAccounts(accData);
      }

      if (Array.isArray(agentData)) {
        setAgents(agentData);
      }

      const params = new URLSearchParams(window.location.search);
      const urlAccountId = params.get('accountId');
      const urlAgentId = params.get('agentId');

      if (urlAgentId && Array.isArray(agentData)) {
        const matchedAgent = agentData.find((ag: any) => String(ag.pigmyAgentID) === urlAgentId);
        if (matchedAgent) {
          setSelectedAgent({
            value: String(matchedAgent.pigmyAgentID),
            label: `${matchedAgent.agentName}${matchedAgent.username ? ` (${matchedAgent.username})` : ''}`,
          });
        }
      }

      if (urlAccountId && Array.isArray(accData)) {
        const matched = accData.find((a: any) => String(a.pigmyAccountID) === urlAccountId);
        if (matched) {
          const oldAcc = matched.legacyAccountNumber || matched.oldAccountNo ? ` [जुने: ${matched.legacyAccountNumber || matched.oldAccountNo}]` : '';
          const cif = matched.cifNo || matched.customer?.cifNo ? ` [CIF: ${matched.cifNo || matched.customer?.cifNo}]` : '';
          const name = matched.customerName || matched.customer?.fullName || '';
          const opt = {
            value: String(matched.pigmyAccountID),
            label: `${matched.formattedAccountNo || matched.accountNo}${oldAcc}${cif} - ${name}`,
          };
          setSelectedAccount(opt);
          await loadReport(matched.pigmyAccountID, effectiveFrom, toDate);
        }
      }
    } catch (err) {
      console.error('Error fetching initial Pigmy data:', err);
    }
  };

  useEffect(() => {
    if (!reportData) return;
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      setError(null);
      try {
        const activeSanstha = reportData?.sansthaDetail || sansthaDetail;
        const payload = buildPigmyKhatavaniPdfRequest({
          sansthaDetail: activeSanstha,
          fromDate,
          toDate,
          reportData,
          paperPreset,
        });
        const blob = await postQuestPdfBlob('/api/ReportPdf/PigmyKhatavani', payload, user?.token);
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

  const handleViewReport = () => {
    if (!selectedAccount?.value) {
      setError('कृपया पिग्मी ठेव खाते निवडा.');
      return;
    }
    loadReport(selectedAccount.value, fromDate, toDate);
  };

  const agentOptions = agents.map((ag) => ({
    value: String(ag.pigmyAgentID),
    label: `${ag.agentName}${ag.username ? ` (${ag.username})` : ''}`,
  }));

  const filteredAccounts = selectedAgent
    ? accounts.filter((a) => String(a.pigmyAgentID) === selectedAgent.value)
    : accounts;

  const accountOptions = filteredAccounts
    .map((a) => {
      const id = a.pigmyAccountID || a.pigmyAccountId;
      const oldAcc = a.legacyAccountNumber || a.oldAccountNo ? ` [जुने: ${a.legacyAccountNumber || a.oldAccountNo}]` : '';
      const cif = a.cifNo || a.customer?.cifNo ? ` [CIF: ${a.cifNo || a.customer?.cifNo}]` : '';
      const name = a.customerName || a.customer?.fullName || '';
      const balAmt = Math.max(0, Number(a.totalDepositedAmount || 0) - Number(a.totalWithdrawnAmount || 0));
      const bal = ` - जमा: ₹${fmtPigmyAmt(balAmt)}`;
      return {
        value: id ? String(id) : '',
        label: `${a.formattedAccountNo || a.accountNo}${oldAcc}${cif} - ${name}${bal}`,
      };
    })
    .filter((o) => o.value !== '');

  const transactions: any[] = reportData?.transactions || [];
  const totalDebit = transactions.reduce((sum, t) => sum + Number(t.debit || 0), 0);
  const totalCredit = transactions.reduce((sum, t) => sum + Number(t.credit || 0), 0);
  const latestBalance = reportData?.closingBalance ?? (transactions.length > 0 ? transactions[transactions.length - 1].balance : 0);

  const handleExportExcel = () => {
    if (!reportData) {
      alert('एक्सपोर्ट करण्यासाठी माहिती नाही.');
      return;
    }

    const wb = XLSX.utils.book_new();
    const excelData: any[] = [
      { 'अ.क्र.': 'संस्था नाव', 'व्यवहार दिनांक': reportData.sansthaDetail?.sansthaName || sansthaDetail?.sansthaName || '' },
      { 'अ.क्र.': 'अहवाल', 'व्यवहार दिनांक': 'पिग्मी ठेव खतावणी पत्रक (Pigmy Deposit Ledger Statement)' },
      { 'अ.क्र.': 'खाते क्र.', 'व्यवहार दिनांक': reportData.accountNo, 'संदर्भ / पावती क्र.': `जुने क्र.: ${reportData.oldAccountNo || '-'}` },
      { 'अ.क्र.': 'खातेदाराचे नाव', 'व्यवहार दिनांक': reportData.customerName, 'संदर्भ / पावती क्र.': `CIF: ${reportData.cifNo || '-'}` },
      { 'अ.क्र.': 'प्रतिनिधी (Agent)', 'व्यवहार दिनांक': `${reportData.agentName || '-'} (${reportData.agentCode || '-'})`, 'संदर्भ / पावती क्र.': `योजना: ${reportData.schemeName || 'पिग्मी ठेव'}` },
      { 'अ.क्र.': 'दैनिक ठेव हप्ता', 'व्यवहार दिनांक': reportData.dailyDepositAmount, 'संदर्भ / पावती क्र.': `व्याजदर: ${reportData.interestRate}%` },
      { 'अ.क्र.': 'एकूण जमा व्याज', 'व्यवहार दिनांक': reportData.totalPostedInterest || 0, 'संदर्भ / पावती क्र.': `कालावधीतील व्याज: ₹${reportData.periodPostedInterest || 0}` },
      { 'अ.क्र.': '', 'व्यवहार दिनांक': '' },
    ];

    transactions.forEach((row: any, idx: number) => {
      const isOpening = row.transactionType === 'OPENING_BALANCE' || row.transactionType === 'Opening';
      excelData.push({
        'अ.क्र.': isOpening ? '-' : idx + 1,
        'व्यवहार दिनांक': formatDisplayDate(row.transactionDate || row.date),
        'वसुली दिनांक': isOpening ? '-' : formatDisplayDate(row.valueDate || row.date),
        'संदर्भ / पावती क्र.': row.referenceId || '-',
        'तपशील': row.particulars,
        'नावे रक्कम (Dr ₹)': row.debit || 0,
        'जमा रक्कम (Cr ₹)': row.credit || 0,
        'शिल्लक रक्कम (Balance ₹)': row.balance || 0,
      });
    });

    excelData.push({
      'अ.क्र.': '',
      'व्यवहार दिनांक': '',
      'वसुली दिनांक': '',
      'संदर्भ / पावती क्र.': '',
      'तपशील': 'एकूण व्यवहार / अखेर शिल्लक:',
      'नावे रक्कम (Dr ₹)': totalDebit,
      'जमा रक्कम (Cr ₹)': totalCredit,
      'शिल्लक रक्कम (Balance ₹)': latestBalance,
    });

    const ws = XLSX.utils.json_to_sheet(excelData);
    XLSX.utils.book_append_sheet(wb, ws, 'पिग्मी_खतावणी_पत्रक');
    XLSX.writeFile(wb, `Pigmy_Khatavani_${reportData.accountNo || 'Acc'}.xlsx`);
  };

  const toolbarControls = (
    <>
      <div className="w-36 sm:w-44 shrink-0">
        <Select
          options={agentOptions}
          value={selectedAgent}
          onChange={(val) => {
            setSelectedAgent(val);
            setSelectedAccount(null);
          }}
          placeholder="-- सर्व प्रतिनिधी --"
          isClearable
          menuPortalTarget={document.body}
          menuPosition="fixed"
          styles={cbsToolbarSelectStyles}
        />
      </div>

      <div className="w-48 sm:w-64 shrink-0">
        <Select
          options={accountOptions}
          value={selectedAccount}
          onChange={(opt) => {
            setSelectedAccount(opt);
            if (opt?.value) {
              loadReport(opt.value, fromDate, toDate);
            } else {
              setReportData(null);
              if (pdfUrlRef.current) {
                URL.revokeObjectURL(pdfUrlRef.current);
                pdfUrlRef.current = null;
              }
              setPdfUrl(null);
            }
          }}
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
          className="h-5 border-0 px-0.5 text-[11px] font-mono bg-transparent text-slate-900 focus:outline-none w-[86px]"
        />
      </div>

      <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0">
        <span className="text-[10px] font-bold text-slate-500">पर्यंत:</span>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-mono bg-transparent text-slate-900 focus:outline-none w-[86px]"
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

  return (
    <CbsQuestPdfReportViewer
      title="पिग्मी खतावणी"
      pdfUrl={pdfUrl}
      filename={`Pigmy_Khatavani_${reportData?.accountNo || 'Acc'}_${toDate}.pdf`}
      loading={isLoading}
      loadingText="पिग्मी खतावणी सिंगल-लाइन QuestPDF तयार होत आहे..."
      error={error}
      onView={handleViewReport}
      onExportExcel={handleExportExcel}
      hasData={Boolean(reportData)}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
