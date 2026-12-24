import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import Select from 'react-select';
import { BookOpen, CheckCircle, Layers } from 'lucide-react';
import { formatDisplayDate } from './common/CbsReportLayout';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { formatLocalYmd, parseYmdAsLocalDate } from '../utils/businessDateUtils';
import { postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import {
  buildSavingPassbookPdfRequest,
  cbsToolbarSelectStyles,
  fmtSavingAmt,
  SavingPaperPreset,
} from '../utils/savingReportsPdfBuilder';

interface SavingAccountSummary {
  savingAccountID: number;
  accountNo: string;
  oldAccountNo?: string;
  legacyAccountNumber?: string;
  cifNo?: string;
  customerID?: number;
  customerName?: string;
  currentBalance: number;
  status?: string;
  ledgerName?: string;
}

interface SavingAccountFullDetails {
  savingAccountID: number;
  branchID?: number;
  branchName?: string;
  branchCode?: string;
  accountNo: string;
  formattedAccountNo?: string;
  previousAccountNo?: string;
  oldAccountNo?: string;
  legacyAccountNumber?: string;
  savingSchemeID?: number;
  schemeName?: string;
  customerID?: number;
  cifNo?: string;
  customerName?: string;
  customerNameEng?: string;
  address?: string;
  mobileNo?: string;
  aadhaarNo?: string;
  panNo?: string;
  accountType?: string;
  openingDate?: string;
  currentBalance?: number;
  openingBalance?: number;
  minimumBalance?: number;
  lienAmount?: number;
  availableBalance?: number;
  interestRate?: number;
  status?: string;
  nomineeName?: string;
  nomineeRelation?: string;
  nomineeAddress?: string;
  jointHolders?: Array<{
    jointHolderID: number;
    customerID?: number;
    cifNo?: string;
    customerName?: string;
    mobileNo?: string;
  }>;
}

interface SavingTransaction {
  transactionID: number;
  transactionDate: string;
  transactionType: string;
  paymentMode?: string;
  amount: number;
  balanceAfterTxn: number;
  narration?: string;
  voucherNo?: string;
  chequeNo?: string;
  isPrintedOnPassbook?: boolean | number;
}

export interface SavingPassbookMasterProps {
  onClose?: () => void;
}

const SavingPassbookMaster: React.FC<SavingPassbookMasterProps> = ({ onClose }) => {
  const { user } = useAuth();
  const businessDateStr = useBusinessDate();

  const [accounts, setAccounts] = useState<SavingAccountSummary[]>([]);
  const [selectedAccountSummary, setSelectedAccountSummary] = useState<SavingAccountSummary | null>(null);
  const [accountDetails, setAccountDetails] = useState<SavingAccountFullDetails | null>(null);
  const [transactions, setTransactions] = useState<SavingTransaction[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);

  // Print & Filter state
  const [printMode, setPrintMode] = useState<'statement' | 'cover'>('statement');
  const [statementPrintType, setStatementPrintType] = useState<'standard-cbs' | 'passbook-booklet'>('standard-cbs');
  const [filterType, setFilterType] = useState<'all' | 'unprinted' | 'date_range'>('all');
  const [fromDate, setFromDate] = useState<string>(() => {
    const b = parseYmdAsLocalDate(businessDateStr);
    const startYear = b.getMonth() < 3 ? b.getFullYear() - 1 : b.getFullYear();
    return formatLocalYmd(new Date(startYear, 3, 1));
  });
  const [toDate, setToDate] = useState<string>(businessDateStr);
  const [startingLine, setStartingLine] = useState<number>(1);
  const [paperPreset, setPaperPreset] = useState<SavingPaperPreset>('a4-portrait');

  const [dataLoading, setDataLoading] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [markingPrinted, setMarkingPrinted] = useState(false);
  const [markedSuccess, setMarkedSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pdfUrlRef = useRef<string | null>(null);
  const API_URL = '/api';

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    fetchSansthaDetails();
    fetchAccounts();
  }, []);

  const fetchSansthaDetails = async () => {
    try {
      const res = await axios.get(`${API_URL}/SansthaDetails`);
      if (res.data) {
        if (Array.isArray(res.data) && res.data.length > 0) {
          setSansthaDetail(res.data[0]);
        } else if (!Array.isArray(res.data)) {
          setSansthaDetail(res.data);
        }
      }
    } catch (err) {
      console.warn('Failed to load Sanstha details in passbook', err);
    }
  };

  const loadAccountFullDetailsAndTxns = async (accId: number) => {
    setDataLoading(true);
    setError(null);
    setMarkedSuccess(false);

    try {
      const [accRes, txRes] = await Promise.all([
        axios.get(`${API_URL}/SavingAccounts/${accId}?ignoreSessionCutoff=true`).catch(() => null),
        axios.get(`${API_URL}/SavingTransactions/account/${accId}?ignoreSessionCutoff=true`).catch(() => null),
      ]);

      if (accRes && accRes.data) {
        setAccountDetails(accRes.data);
      }
      if (txRes && txRes.data) {
        setTransactions(txRes.data);
      }
    } catch (err) {
      console.error('Error fetching account details / transactions', err);
      setError('खात्याचे तपशील किंवा व्यवहार लोड करता आले नाहीत.');
    } finally {
      setDataLoading(false);
    }
  };

  const fetchAccounts = async () => {
    try {
      const params = new URLSearchParams(window.location.search);
      let customerIdStr = params.get('customerId') || params.get('customerID');
      let accountIdStr = params.get('accountId') || params.get('savingAccountId');

      if (!customerIdStr && !accountIdStr) {
        try {
          const rawBridge = sessionStorage.getItem('cbs_active_customer_transfer');
          if (rawBridge) {
            sessionStorage.removeItem('cbs_active_customer_transfer');
            const bridgeData = JSON.parse(rawBridge);
            if (bridgeData) {
              customerIdStr = bridgeData.customerId ? String(bridgeData.customerId) : null;
              accountIdStr =
                bridgeData.savingAccountId || bridgeData.accountId
                  ? String(bridgeData.savingAccountId || bridgeData.accountId)
                  : null;
            }
          }
        } catch (e) {
          console.error(e);
        }
      }

      let fastTrackDone = false;
      const targetAccId = accountIdStr ? parseInt(accountIdStr, 10) : 0;
      const cId = customerIdStr ? parseInt(customerIdStr, 10) : 0;

      if (targetAccId > 0) {
        try {
          const singleRes = await axios.get(`${API_URL}/SavingAccounts/${targetAccId}?ignoreSessionCutoff=true`);
          if (singleRes.data && singleRes.data.savingAccountID) {
            const acc = singleRes.data;
            setSelectedAccountSummary(acc);
            setAccountDetails(acc);
            setAccounts([acc]);
            fastTrackDone = true;
            loadAccountFullDetailsAndTxns(acc.savingAccountID);
          }
        } catch (e) {
          console.warn('Fast-track account lookup failed, falling back', e);
        }
      } else if (cId > 0) {
        try {
          const custRes = await axios.get(`${API_URL}/SavingAccounts?customerId=${cId}&ignoreSessionCutoff=true`);
          const list = Array.isArray(custRes.data) ? custRes.data : [custRes.data];
          if (list.length > 0) {
            setSelectedAccountSummary(list[0]);
            setAccounts(list);
            fastTrackDone = true;
            loadAccountFullDetailsAndTxns(list[0].savingAccountID);
          }
        } catch (e) {
          console.warn('Fast-track customer lookup failed, falling back', e);
        }
      }

      if (!fastTrackDone) {
        const response = await axios.get(`${API_URL}/SavingAccounts?ignoreSessionCutoff=true`);
        setAccounts(response.data || []);
      } else {
        axios
          .get(`${API_URL}/SavingAccounts?ignoreSessionCutoff=true`)
          .then((res) => {
            if (Array.isArray(res.data)) {
              setAccounts((prev) => {
                const map = new Map<number, any>();
                prev.forEach((a) => map.set(a.savingAccountID, a));
                res.data.forEach((a: any) => map.set(a.savingAccountID, a));
                return Array.from(map.values());
              });
            }
          })
          .catch((e) => console.error(e));
      }
    } catch (err) {
      console.error('Error fetching accounts', err);
    }
  };

  const handleAccountSelect = (selectedOption: any) => {
    if (!selectedOption) {
      setSelectedAccountSummary(null);
      setAccountDetails(null);
      setTransactions([]);
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = null;
      }
      setPdfUrl(null);
      return;
    }

    const accountId = parseInt(selectedOption.value, 10);
    const acc = accounts.find((a) => a.savingAccountID === accountId) || null;
    setSelectedAccountSummary(acc);
    if (acc) {
      loadAccountFullDetailsAndTxns(acc.savingAccountID);
    }
  };

  const displayedTransactions = transactions.filter((t) => {
    if (filterType === 'unprinted') {
      return !t.isPrintedOnPassbook;
    }
    if (filterType === 'date_range') {
      const txDate = t.transactionDate ? t.transactionDate.split('T')[0] : '';
      if (fromDate && txDate < fromDate) return false;
      if (toDate && txDate > toDate) return false;
      return true;
    }
    return true;
  });

  const totalDeposit = displayedTransactions
    .filter((t) => t.transactionType === 'Deposit' || t.transactionType === 'Interest' || (t.amount > 0 && t.transactionType !== 'Withdrawal' && t.transactionType !== 'Charges'))
    .reduce((sum, t) => sum + t.amount, 0);

  const totalWithdrawal = displayedTransactions
    .filter((t) => t.transactionType === 'Withdrawal' || t.transactionType === 'Charges')
    .reduce((sum, t) => sum + t.amount, 0);

  const latestBalance =
    displayedTransactions.length > 0
      ? displayedTransactions[displayedTransactions.length - 1].balanceAfterTxn
      : accountDetails?.currentBalance || selectedAccountSummary?.currentBalance || 0;

  const filterLabel =
    filterType === 'date_range'
      ? `${formatDisplayDate(fromDate)} ते ${formatDisplayDate(toDate)}`
      : filterType === 'unprinted'
        ? 'फक्त न छापलेले व्यवहार'
        : 'सर्व व्यवहार नोंदी';

  const generatePdf = async () => {
    const activeAcc = accountDetails || selectedAccountSummary;
    if (!activeAcc) {
      setError('कृपया बचत खाते निवडा.');
      return;
    }

    setPdfLoading(true);
    setError(null);
    try {
      const payload = buildSavingPassbookPdfRequest({
        sansthaDetail,
        accountDetails: activeAcc,
        printMode,
        statementPrintType,
        filterLabel,
        startingLine,
        transactions: displayedTransactions,
        totalDebit: totalWithdrawal,
        totalCredit: totalDeposit,
        latestBalance,
        paperPreset,
      });

      const blob = await postQuestPdfBlob('/api/ReportPdf/SavingPassbook', payload, user?.token);
      const nextUrl = URL.createObjectURL(blob);
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);
    } catch (err: any) {
      setError(err?.message || 'QuestPDF बचत पासबुक तयार करताना त्रुटी आली.');
    } finally {
      setPdfLoading(false);
    }
  };

  useEffect(() => {
    if (!(accountDetails || selectedAccountSummary) || dataLoading) return;
    generatePdf();
  }, [
    accountDetails,
    transactions,
    sansthaDetail,
    printMode,
    statementPrintType,
    filterType,
    fromDate,
    toDate,
    startingLine,
    paperPreset,
    dataLoading,
  ]);

  const handlePrintModeSwitch = (nextMode: 'statement' | 'cover') => {
    setPrintMode(nextMode);
    if (nextMode === 'cover') {
      setPaperPreset('a5-portrait');
    } else if (paperPreset === 'a5-portrait') {
      setPaperPreset('a4-portrait');
    }
  };

  const handleMarkAsPrinted = () => {
    if (displayedTransactions.length === 0) {
      alert('कोणतेही व्यवहार उपलब्ध नाहीत.');
      return;
    }
    setMarkingPrinted(true);
    const ids = new Set(displayedTransactions.map((t) => t.transactionID));
    setTransactions((prev) => prev.map((t) => (ids.has(t.transactionID) ? { ...t, isPrintedOnPassbook: true } : t)));
    setMarkingPrinted(false);
    setMarkedSuccess(true);
    setTimeout(() => setMarkedSuccess(false), 4000);
  };

  const handleExportExcel = () => {
    if (printMode === 'cover') {
      if (!accountDetails) {
        alert('माहिती उपलब्ध नाही.');
        return;
      }
      const coverData = [
        { 'तपशील (Particular)': 'संस्थेचे नाव', 'माहिती (Details)': sansthaDetail?.sansthaName || '' },
        { 'तपशील (Particular)': 'शाखा', 'माहिती (Details)': accountDetails.branchName || '' },
        { 'तपशील (Particular)': 'बचत खाते क्रमांक', 'माहिती (Details)': accountDetails.accountNo },
        { 'तपशील (Particular)': 'CIF क्रमांक', 'माहिती (Details)': accountDetails.cifNo || '' },
        { 'तपशील (Particular)': 'खातेदाराचे नाव', 'माहिती (Details)': accountDetails.customerName || '' },
        { 'तपशील (Particular)': 'खातेदाराचे नाव (English)', 'माहिती (Details)': accountDetails.customerNameEng || '' },
        { 'तपशील (Particular)': 'मोबाईल क्रमांक', 'माहिती (Details)': accountDetails.mobileNo || '' },
        { 'तपशील (Particular)': 'आधार क्रमांक', 'माहिती (Details)': accountDetails.aadhaarNo || '' },
        { 'तपशील (Particular)': 'पॅन क्रमांक', 'माहिती (Details)': accountDetails.panNo || '' },
        { 'तपशील (Particular)': 'उघडल्याचा दिनांक', 'माहिती (Details)': formatDisplayDate(accountDetails.openingDate) },
        { 'तपशील (Particular)': 'योजना', 'माहिती (Details)': accountDetails.schemeName || 'बचत ठेव' },
        { 'तपशील (Particular)': 'व्याजदर', 'माहिती (Details)': `${accountDetails.interestRate || 0}%` },
        { 'तपशील (Particular)': 'किमान शिल्लक मर्यादा', 'माहिती (Details)': `₹ ${fmtSavingAmt(accountDetails.minimumBalance ?? 0)}` },
        { 'तपशील (Particular)': 'वारसदाराचे नाव', 'माहिती (Details)': accountDetails.nomineeName || '-' },
        { 'तपशील (Particular)': 'वारसदार नाते', 'माहिती (Details)': accountDetails.nomineeRelation || '-' },
        { 'तपशील (Particular)': 'सध्याची शिल्लक', 'माहिती (Details)': `₹ ${fmtSavingAmt(accountDetails.currentBalance)}` },
      ];
      const ws = XLSX.utils.json_to_sheet(coverData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'पासबुक मुखपृष्ठ');
      XLSX.writeFile(wb, `Saving_Passbook_Cover_${accountDetails.accountNo}.xlsx`);
      return;
    }

    if (displayedTransactions.length === 0) {
      alert('एक्सपोर्ट करण्यासाठी व्यवहार नाहीत.');
      return;
    }

    const excelData = displayedTransactions.map((t, idx) => {
      const isDeposit = t.transactionType === 'Deposit' || t.transactionType === 'Interest';
      const isWithdrawal = t.transactionType === 'Withdrawal' || t.transactionType === 'Charges';
      return {
        'अ.क्र.': idx + 1,
        'दिनांक': formatDisplayDate(t.transactionDate),
        'तपशील (Particulars)': t.narration || t.transactionType,
        'व्हाउचर / संदर्भ क्र.': t.voucherNo || t.chequeNo || '-',
        'नावे (Withdrawal Dr ₹)': isWithdrawal ? t.amount : 0,
        'जमा (Deposit Cr ₹)': isDeposit ? t.amount : 0,
        'शिल्लक (Balance ₹)': t.balanceAfterTxn,
      };
    });

    excelData.push({
      'अ.क्र.': '' as any,
      'दिनांक': '',
      'तपशील (Particulars)': 'एकूण बेरीज (Total):',
      'व्हाउचर / संदर्भ क्र.': '',
      'नावे (Withdrawal Dr ₹)': totalWithdrawal,
      'जमा (Deposit Cr ₹)': totalDeposit,
      'शिल्लक (Balance ₹)': latestBalance,
    });

    const ws = XLSX.utils.json_to_sheet(excelData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'पासबुक नोंदी');
    XLSX.writeFile(wb, `Saving_Passbook_${accountDetails?.accountNo || 'Statement'}.xlsx`);
  };

  const accountOptions = accounts.map((a) => {
    const oldPart = a.oldAccountNo || a.legacyAccountNumber ? ` (जुने: ${a.oldAccountNo || a.legacyAccountNumber})` : '';
    const cifPart = a.cifNo ? ` [CIF: ${a.cifNo}]` : '';
    const namePart = a.customerName || 'अज्ञात';
    const balPart = ` - ₹${fmtSavingAmt(a.currentBalance)}`;
    return {
      value: a.savingAccountID.toString(),
      label: `${a.accountNo}${oldPart}${cifPart} - ${namePart}${balPart}`,
    };
  });

  const selectedSelectValue = selectedAccountSummary
    ? {
        value: selectedAccountSummary.savingAccountID.toString(),
        label: `${selectedAccountSummary.accountNo} - ${selectedAccountSummary.customerName || ''}`,
      }
    : null;

  const toolbarControls = (
    <>
      {/* Mode Switcher */}
      <div className="inline-flex h-6 rounded border border-white/40 bg-white/15 p-0.5 shrink-0">
        <button
          type="button"
          onClick={() => handlePrintModeSwitch('statement')}
          className={`flex items-center gap-1 px-1.5 rounded-xs text-[10.5px] font-bold cursor-pointer transition-colors ${
            printMode === 'statement' ? 'bg-white text-slate-900 shadow-2xs' : 'text-white hover:bg-white/20'
          }`}
        >
          <Layers size={11} />
          <span>व्यवहार</span>
        </button>
        <button
          type="button"
          onClick={() => handlePrintModeSwitch('cover')}
          className={`flex items-center gap-1 px-1.5 rounded-xs text-[10.5px] font-bold cursor-pointer transition-colors ${
            printMode === 'cover' ? 'bg-white text-slate-900 shadow-2xs' : 'text-white hover:bg-white/20'
          }`}
        >
          <BookOpen size={11} />
          <span>मुखपृष्ठ</span>
        </button>
      </div>

      {/* Searchable Account Selector */}
      <div className="w-52 sm:w-64 shrink-0">
        <Select
          options={accountOptions}
          value={selectedSelectValue}
          onChange={handleAccountSelect}
          placeholder="खाते क्र. / नाव शोधा..."
          isClearable
          menuPortalTarget={document.body}
          menuPosition="fixed"
          styles={cbsToolbarSelectStyles}
        />
      </div>

      {printMode === 'statement' && (
        <>
          <select
            value={statementPrintType}
            onChange={(e) => setStatementPrintType(e.target.value as 'standard-cbs' | 'passbook-booklet')}
            className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
            title="छपाई फॉरमॅट"
          >
            <option value="standard-cbs">A4/A5 लेझर</option>
            <option value="passbook-booklet">बुकलेट Dot-Matrix</option>
          </select>

          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | 'unprinted' | 'date_range')}
            className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
            title="नोंदी फिल्टर"
          >
            <option value="all">सर्व व्यवहार</option>
            <option value="unprinted">न छापलेले</option>
            <option value="date_range">तारीख श्रेणी</option>
          </select>

          {filterType === 'date_range' && (
            <div className="flex items-center gap-1 h-6 bg-white rounded px-1 border border-white/40 shrink-0">
              <CbsDateInput
                maxToday
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-5 border-0 px-0.5 text-[10.5px] font-mono bg-transparent text-slate-900 focus:outline-none w-[82px]"
              />
              <span className="text-slate-400 text-[10px]">ते</span>
              <CbsDateInput
                maxToday
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-5 border-0 px-0.5 text-[10.5px] font-mono bg-transparent text-slate-900 focus:outline-none w-[82px]"
              />
            </div>
          )}

          <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0" title="सुरुवातीची ओळ">
            <span className="text-[10px] font-bold text-slate-500">ओळ:</span>
            <input
              type="number"
              min={1}
              max={25}
              value={startingLine}
              onChange={(e) => setStartingLine(Math.max(1, Math.min(25, parseInt(e.target.value, 10) || 1)))}
              className="w-8 h-5 text-center font-bold font-mono text-[11px] text-slate-900 border-0 focus:outline-none bg-transparent"
            />
          </div>
        </>
      )}

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as SavingPaperPreset)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="a5-portrait">A5 पोर्ट्रेट</option>
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="a4-landscape">A4 लँडस्केप</option>
        <option value="legal-portrait">Legal पोर्ट्रेट</option>
      </select>
    </>
  );

  const extraRightControls = printMode === 'statement' ? (
    <button
      type="button"
      onClick={handleMarkAsPrinted}
      disabled={markingPrinted || displayedTransactions.length === 0}
      className="h-6 px-2 rounded bg-emerald-500/90 hover:bg-emerald-500 text-white border border-white/35 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
      title="हे व्यवहार पासबुकवर छापले म्हणून नोंदवा"
    >
      <CheckCircle size={12} />
      <span className="hidden xl:inline">{markedSuccess ? 'नोंदवले ✓' : 'छापले नोंदवा'}</span>
    </button>
  ) : undefined;

  const activeAccNo = accountDetails?.accountNo || selectedAccountSummary?.accountNo || 'Passbook';

  return (
    <CbsQuestPdfReportViewer
      title={printMode === 'cover' ? 'पासबुक मुखपृष्ठ' : 'बचत पासबुक'}
      pdfUrl={pdfUrl}
      filename={`Saving_Passbook_${printMode === 'cover' ? 'Cover' : statementPrintType}_${activeAccNo}.pdf`}
      loading={dataLoading || pdfLoading}
      loadingText="बचत पासबुक QuestPDF तयार होत आहे..."
      error={error}
      onView={generatePdf}
      onExportExcel={handleExportExcel}
      hasData={Boolean(accountDetails || selectedAccountSummary)}
      onClose={onClose}
      toolbarControls={toolbarControls}
      extraRightControls={extraRightControls}
    />
  );
};

export default SavingPassbookMaster;
