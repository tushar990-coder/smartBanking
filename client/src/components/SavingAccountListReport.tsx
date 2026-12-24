import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { invalidateApiCache } from '../utils/apiCache';
import { CbsPaperPreset, postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildSavingAccountListTabularRequest } from '../utils/savingReportsPdfBuilder';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';

interface SavingAccountDto {
  savingAccountID: number;
  branchID?: number;
  branchName?: string;
  branchCode?: string;
  accountNo: string;
  oldAccountNo?: string;
  legacyAccountNumber?: string;
  customerID?: number;
  customerName?: string;
  customerNameEng?: string;
  cifNo?: string;
  customer?: { firstName: string; middleName?: string; lastName: string; cifNo?: string; mobileNo?: string };
  accountType: string;
  openingDate: string;
  openingBalance?: number;
  currentBalance: number;
  interestRate?: number;
  minimumBalance?: number;
  status: string;
  ledgerID?: number;
  ledgerName?: string;
  ledger?: { ledgerName: string };
  lastInterestPostingDate?: string;
  lastInterestAmount?: number;
}

const STATUS_LABELS: Record<string, string> = {
  Active: 'सक्रिय (Active)',
  BelowMin: 'किमान शिल्लकेपेक्षा कमी',
  Dormant: 'सुप्त (Dormant)',
  Closed: 'बंद (Closed)',
  सर्व: 'सर्व (All)',
};

const formatDisplayDate = (dStr?: string | null) => {
  if (!dStr) return '-';
  try {
    const clean = dStr.split('T')[0];
    const parts = clean.split('-');
    if (parts.length === 3) {
      const [y, m, d] = parts;
      return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
    }
    const d = new Date(dStr);
    if (isNaN(d.getTime())) return dStr;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return dStr;
  }
};

export interface SavingAccountListReportProps {
  onClose?: () => void;
}

export default function SavingAccountListReport({ onClose }: SavingAccountListReportProps) {
  const { user, globalBranchId } = useAuth();
  const businessDate = useBusinessDate();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const [data, setData] = useState<SavingAccountDto[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

  // Filters
  const [asOfDate, setAsOfDate] = useState<string>(() => businessDate || new Date().toISOString().split('T')[0]);
  const [statusFilter, setStatusFilter] = useState<string>('Active');
  const [sortBy, setSortBy] = useState<'cif' | 'accountNo' | 'oldAccountNo' | 'name'>('cif');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');

  const hasLoadedOnceRef = useRef(false);
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 250);
    return () => clearTimeout(t);
  }, [searchTerm]);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    fetchSanstha();
    fetchBranches();
  }, []);

  useEffect(() => {
    fetchData(false);
  }, [selectedBranchId, asOfDate]);

  const fetchSanstha = async () => {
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
      console.error('Failed to fetch sanstha details', err);
    }
  };

  const fetchBranches = async () => {
    try {
      const res = await axios.get('/api/Branches');
      setBranches(res.data || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchData = async (forceFresh = false) => {
    setDataLoading(true);
    setError(null);
    try {
      if (forceFresh) {
        invalidateApiCache('/api/SavingAccounts');
      }
      const params = new URLSearchParams();
      params.set('ignoreSessionCutoff', 'true');
      params.set('lightweight', 'true');
      params.set('sortBy', 'cif');
      if (asOfDate) {
        params.set('asOfDate', asOfDate);
      }
      if (selectedBranchId !== 'all') {
        params.set('branchId', selectedBranchId);
      }
      const res = await axios.get(`/api/SavingAccounts?${params.toString()}`);
      hasLoadedOnceRef.current = true;
      setData(res.data || []);
    } catch (err: any) {
      console.error(err);
      setError('बचत खाती डेटा लोड करता आला नाही.');
    } finally {
      setDataLoading(false);
    }
  };

  const getCustomerName = (acc: SavingAccountDto) => {
    if (acc.customerName && acc.customerName.trim() !== '') {
      return acc.customerName.trim();
    }
    if (acc.customer) {
      const c = acc.customer;
      return `${c.firstName || ''} ${c.middleName || ''} ${c.lastName || ''}`.trim();
    }
    return '-';
  };

  const getCifNo = (acc: SavingAccountDto) => {
    return acc.cifNo || acc.customer?.cifNo || '-';
  };

  const extractNumericKey = (raw?: string | null): { empty: number; num: number; text: string } => {
    const str = String(raw ?? '').trim();
    if (!str || str === '-') {
      return { empty: 1, num: Number.MAX_SAFE_INTEGER, text: '' };
    }
    const digits = str.replace(/\D/g, '');
    return {
      empty: 0,
      num: digits ? Number(digits) : Number.MAX_SAFE_INTEGER,
      text: str.toLowerCase(),
    };
  };

  const filteredData = useMemo(() => {
    return data
      .filter((item) => {
        const normStatus = (item.status || 'Active').trim().toLowerCase();
        if (statusFilter === 'Active') {
          if (normStatus !== '' && normStatus !== 'active') return false;
        } else if (statusFilter === 'BelowMin') {
          if ((normStatus !== '' && normStatus !== 'active') || Number(item.currentBalance ?? 0) >= Number(item.minimumBalance ?? 0)) {
            return false;
          }
        } else if (statusFilter === 'Closed') {
          if (normStatus !== 'closed') return false;
        } else if (statusFilter === 'Dormant') {
          if (normStatus !== 'dormant') return false;
        } else if (statusFilter !== 'सर्व' && normStatus !== statusFilter.trim().toLowerCase()) {
          return false;
        }
        if (!debouncedSearch.trim()) return true;
        const term = debouncedSearch.toLowerCase().trim();
        const name = getCustomerName(item).toLowerCase();
        const accNo = (item.accountNo || '').toLowerCase();
        const oldAccNo = (item.oldAccountNo || item.legacyAccountNumber || '').toLowerCase();
        const cif = getCifNo(item).toLowerCase();
        return name.includes(term) || accNo.includes(term) || oldAccNo.includes(term) || cif.includes(term);
      })
      .sort((a, b) => {
        if (sortBy === 'cif') {
          const ka = extractNumericKey(getCifNo(a));
          const kb = extractNumericKey(getCifNo(b));
          if (ka.empty !== kb.empty) return ka.empty - kb.empty;
          if (ka.num !== kb.num) return ka.num - kb.num;
          const t = ka.text.localeCompare(kb.text);
          if (t !== 0) return t;
          return (a.accountNo || '').localeCompare(b.accountNo || '');
        }
        if (sortBy === 'oldAccountNo') {
          const ka = extractNumericKey(a.oldAccountNo || a.legacyAccountNumber);
          const kb = extractNumericKey(b.oldAccountNo || b.legacyAccountNumber);
          if (ka.empty !== kb.empty) return ka.empty - kb.empty;
          if (ka.num !== kb.num) return ka.num - kb.num;
          return ka.text.localeCompare(kb.text) || (a.accountNo || '').localeCompare(b.accountNo || '');
        }
        if (sortBy === 'name') {
          return getCustomerName(a).localeCompare(getCustomerName(b), 'mr') || (a.accountNo || '').localeCompare(b.accountNo || '');
        }
        return (a.accountNo || '').localeCompare(b.accountNo || '');
      });
  }, [data, statusFilter, debouncedSearch, sortBy]);

  const totalBalance = useMemo(
    () => filteredData.reduce((sum, a) => sum + Number(a.currentBalance || 0), 0),
    [filteredData]
  );

  const selectedBranchName =
    selectedBranchId === 'all'
      ? 'सर्व शाखा'
      : branches.find((b) => String(b.branchID) === selectedBranchId)?.branchName || 'मुख्य शाखा';

  const generatePdf = async (rowsToUse = filteredData, balToUse = totalBalance) => {
    setPdfLoading(true);
    setError(null);
    try {
      const payload = buildSavingAccountListTabularRequest({
        sansthaDetail,
        branchName: selectedBranchName,
        asOfDate,
        statusFilter,
        statusLabel: STATUS_LABELS[statusFilter] || statusFilter,
        rows: rowsToUse.map((a) => ({
          accountNo: a.accountNo,
          oldAccountNo: a.oldAccountNo,
          legacyAccountNumber: a.legacyAccountNumber,
          cifNo: getCifNo(a),
          customerName: getCustomerName(a),
          openingDate: a.openingDate,
          minimumBalance: Number(a.minimumBalance ?? 0),
          currentBalance: Number(a.currentBalance ?? 0),
        })),
        totalBalance: balToUse,
        paperPreset,
      });

      const blob = await postQuestPdfBlob('/api/ReportPdf/TabularReport', payload, user?.token);
      const nextUrl = URL.createObjectURL(blob);
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);
    } catch (err: any) {
      setError(err?.message || 'QuestPDF बचत खाते यादी तयार करताना त्रुटी आली.');
    } finally {
      setPdfLoading(false);
    }
  };

  useEffect(() => {
    if (!hasLoadedOnceRef.current || dataLoading) return;
    generatePdf(filteredData, totalBalance);
  }, [filteredData, totalBalance, sansthaDetail, paperPreset, selectedBranchName, asOfDate, statusFilter, dataLoading]);

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      alert('एक्सेलमध्ये एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }

    const excelRows: any[] = [];
    let sr = 1;
    const balanceColHeader = `शिल्लक दि. ${formatDisplayDate(asOfDate)} अखेर (₹)`;

    filteredData.forEach((a) => {
      excelRows.push({
        'अ.क्र.': sr++,
        'बचत खाते नं. (CBS)': a.accountNo,
        'जुने खाते नं.': a.oldAccountNo || a.legacyAccountNumber || '-',
        'CIF क्र.': getCifNo(a),
        'खातेदाराचे नाव': getCustomerName(a),
        'खाते उघडल्याचा दिनांक': formatDisplayDate(a.openingDate),
        'किमान शिल्लक (₹)': Number(a.minimumBalance ?? 0),
        [balanceColHeader]: a.currentBalance || 0,
        'स्थिती': a.status,
      });
    });

    excelRows.push({
      'अ.क्र.': '',
      'बचत खाते नं. (CBS)': '',
      'जुने खाते नं.': '',
      'CIF क्र.': '',
      'खातेदाराचे नाव': 'एकूण बचत शिल्लक (Grand Total):',
      'खाते उघडल्याचा दिनांक': '',
      'किमान शिल्लक (₹)': '',
      [balanceColHeader]: totalBalance,
      'स्थिती': '',
    });

    const worksheet = XLSX.utils.json_to_sheet(excelRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'बचत खाते यादी');
    XLSX.writeFile(workbook, `Saving_Accounts_List_AsOf_${asOfDate || new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const toolbarControls = (
    <>
      <select
        value={selectedBranchId}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        disabled={!isHOUser}
        className="h-6 max-w-[140px] border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 disabled:bg-slate-200 focus:outline-none shrink-0"
        title="शाखा निवडा"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
        {(isHOUser || !lockedBranchId ? branches : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))).map((b) => (
          <option key={b.branchID} value={b.branchID}>
            {b.branchName}
          </option>
        ))}
      </select>

      <div className="flex items-center gap-1 h-6 bg-white rounded px-1.5 border border-white/40 shrink-0">
        <span className="text-[10px] font-bold text-slate-500">दि.अखेर:</span>
        <CbsDateInput
          value={asOfDate}
          onChange={(e) => setAsOfDate(e.target.value)}
          maxToday
          className="h-5 border-0 px-0.5 text-[11px] font-mono font-medium bg-transparent text-slate-900 focus:outline-none w-[90px]"
        />
      </div>

      <select
        value={statusFilter}
        onChange={(e) => setStatusFilter(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        title="स्थिती"
      >
        <option value="Active">सक्रिय</option>
        <option value="BelowMin">किमान शिल्लकेपेक्षा कमी</option>
        <option value="Dormant">सुप्त</option>
        <option value="Closed">बंद</option>
        <option value="सर्व">सर्व</option>
      </select>

      <select
        value={sortBy}
        onChange={(e) => setSortBy(e.target.value as 'cif' | 'accountNo' | 'oldAccountNo' | 'name')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        title="क्रम"
      >
        <option value="cif">CIF क्र.</option>
        <option value="accountNo">खाते क्र.</option>
        <option value="oldAccountNo">जुना क्र.</option>
        <option value="name">नावाप्रमाणे</option>
      </select>

      <input
        type="text"
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        placeholder="नाव / खाते क्र. / CIF..."
        className="h-6 w-32 sm:w-36 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
      />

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
      title="बचत खाते यादी"
      pdfUrl={pdfUrl}
      filename={`Saving_Accounts_List_${statusFilter}_${asOfDate}.pdf`}
      loading={dataLoading || pdfLoading}
      loadingText="बचत खाते यादी QuestPDF तयार होत आहे..."
      error={error}
      onView={() => fetchData(true)}
      onExportExcel={handleExportExcel}
      hasData={filteredData.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
