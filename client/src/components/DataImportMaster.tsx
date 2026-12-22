import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { getCachedMasterArray, invalidateApiCache, safeArray } from '../utils/apiCache';
import CustomerSearchSelect, { CustomerOption } from './common/CustomerSearchSelect';
import {
  FileSpreadsheet,
  Upload,
  Download,
  Calendar,
  Building2,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Trash2,
  Save,
  RefreshCw
} from 'lucide-react';

interface DataImportMasterProps {
  defaultMode?: 'disbursement' | 'collection';
}

interface MonthSummaryItem {
  year: number;
  month: number;
  label: string;
  shortLabel: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  disbursementCount: number;
  disbursementTotal: number;
  collectionCount: number;
  collectionTotal: number;
}

interface StagingDisbRow {
  rowKey: string;
  branchID: number;
  invalidBranchCode?: string;
  customerID: number;
  rawCustomerHint: string;
  loanRateID: number;
  legacyLoanAccountNo: string;
  sanctionDate: string;
  resolutionNo: string;
  disbursementDate: string;
  sanctionedAmount: number;
  disbursementAmount: number;
  interestRate: number;
  durationMonths: number;
  installmentFrequency: string;
  loanInstallmentType: string;
  installmentAmount: number;
  firstInstallmentDate: string;
  maturityDate: string;
  shareDeduction: number;
  processingFee: number;
  insuranceDeduction: number;
  stationeryCharges: number;
  otherDeductions: number;
  netAmountPaid: number;
  paymentMode: 'Cash' | 'Bank' | 'Saving Transfer';
  bankAccountLedgerID: number;
  chequeNo: string;
  transferToSavingAccountNo: string;
  guarantor1CustomerID: number;
  guarantor2CustomerID: number;
  securityValue: number;
  remarks: string;
}

interface ValidatedDisbRow extends StagingDisbRow {
  errors: string[];
  isValid: boolean;
}

interface StagingCollRow {
  rowKey: string;
  branchID: number;
  invalidBranchCode?: string;
  loanAccountID: number;
  rawLoanHint: string;
  collectionDate: string;
  receiptNo: string;
  totalAmountReceived: number;
  principalCollected: number;
  interestCollected: number;
  receivableInterestCollected: number;
  penaltyInterestCollected: number;
  surchargeCollected: number;
  expensesCollected: number;
  interestWaived: number;
  penaltyWaived: number;
  paymentMode: 'Cash' | 'Bank' | 'Saving Transfer';
  bankAccountLedgerID: number;
  chequeNo: string;
  transferFromSavingAccountNo: string;
  remarks: string;
}

interface ValidatedCollRow extends StagingCollRow {
  errors: string[];
  isValid: boolean;
}

const normStr = (v: any): string =>
  String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const formatDisplayDate = (iso: string): string => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '-';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

const parseExcelDateToIso = (raw: any, fallback: string): string => {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof raw === 'number' && raw > 10000 && raw < 80000) {
    const utc = new Date(Date.UTC(1899, 11, 30) + Math.round(raw) * 86400000);
    if (!isNaN(utc.getTime())) return utc.toISOString().split('T')[0];
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  return fallback;
};

const getExcelCell = (row: Record<string, any>, exactKeys: string[], tokens: string[]): any => {
  for (const k of exactKeys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') return row[k];
  }
  for (const k of Object.keys(row)) {
    const nk = k.toLowerCase();
    if (tokens.some((t) => nk.includes(t.toLowerCase()))) {
      if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') return row[k];
    }
  }
  return '';
};

const normalizePaymentMode = (raw: any): 'Cash' | 'Bank' | 'Saving Transfer' => {
  const s = normStr(raw);
  if (s.includes('saving') || s.includes('बचत')) return 'Saving Transfer';
  if (s.includes('bank') || s.includes('बँक') || s.includes('cheque') || s.includes('utr')) return 'Bank';
  return 'Cash';
};

const DataImportMaster: React.FC<DataImportMasterProps> = ({ defaultMode = 'disbursement' }) => {
  const { user } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const [mode, setMode] = useState<'disbursement' | 'collection'>(defaultMode);
  useEffect(() => {
    setMode(defaultMode);
  }, [defaultMode]);

  const [branches, setBranches] = useState<any[]>(() => getCachedMasterArray<any>('/api/Branches'));
  const [customers, setCustomers] = useState<any[]>(() => getCachedMasterArray<any>('/api/Customers?lightweight=true'));
  const [loanRates, setLoanRates] = useState<any[]>(() => getCachedMasterArray<any>('/api/LoanRates'));
  const [ledgers, setLedgers] = useState<any[]>(() => getCachedMasterArray<any>('/api/Ledgers'));
  const [loanAccounts, setLoanAccounts] = useState<any[]>([]);

  const [selectedBranchFilter, setSelectedBranchFilter] = useState<number>(() => lockedBranchId || 1);
  const [financialYearId, setFinancialYearId] = useState<number>(0);
  const [yearCode, setYearCode] = useState<string>('');
  const [fyStart, setFyStart] = useState<string>('');
  const [fyEnd, setFyEnd] = useState<string>('');
  const [months, setMonths] = useState<MonthSummaryItem[]>([]);
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(''); // "YYYY-MM"
  const [loadingMeta, setLoadingMeta] = useState<boolean>(false);

  const [disbRows, setDisbRows] = useState<StagingDisbRow[]>([]);
  const [collRows, setCollRows] = useState<StagingCollRow[]>([]);
  const [filterTab, setFilterTab] = useState<'ALL' | 'VALID' | 'INVALID'>('ALL');
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const bankLedgers = useMemo(() => {
    return safeArray(ledgers).filter((l: any) => {
      const t = normStr(l.accountType);
      const n = normStr(l.ledgerName);
      return t.includes('bank') || n.includes('बँक') || n.includes('bank');
    });
  }, [ledgers]);

  const activeMonth = useMemo(() => {
    return months.find((m) => `${m.year}-${String(m.month).padStart(2, '0')}` === selectedMonthKey) || months[0] || null;
  }, [months, selectedMonthKey]);

  const loadMasterDataAndSummary = async (keepMonth = true) => {
    setLoadingMeta(true);
    try {
      const [brRes, custRes, rateRes, ledRes, loanRes, sumRes] = await Promise.all([
        branches.length > 0 ? Promise.resolve({ data: branches }) : axios.get('/api/Branches'),
        customers.length > 0 ? Promise.resolve({ data: customers }) : axios.get('/api/Customers?lightweight=true'),
        loanRates.length > 0 ? Promise.resolve({ data: loanRates }) : axios.get('/api/LoanRates'),
        ledgers.length > 0 ? Promise.resolve({ data: ledgers }) : axios.get('/api/Ledgers'),
        axios.get('/api/LoanAccounts?lightweight=true'),
        axios.get('/api/LoanPostOpeningImport/month-summary', {
          params: isHOUser ? {} : { branchId: lockedBranchId || selectedBranchFilter }
        })
      ]);

      const brList = safeArray(brRes.data);
      setBranches(brList);
      if (lockedBranchId) {
        setSelectedBranchFilter(lockedBranchId);
      } else if (brList.length > 0 && !brList.some((b: any) => b.branchID === selectedBranchFilter)) {
        setSelectedBranchFilter(brList[0].branchID);
      }
      setCustomers(safeArray(custRes.data));
      setLoanRates(safeArray(rateRes.data));
      setLedgers(safeArray(ledRes.data));
      setLoanAccounts(safeArray(loanRes.data));

      if (sumRes.data) {
        setFinancialYearId(sumRes.data.financialYearID || 0);
        setYearCode(sumRes.data.yearCode || '');
        setFyStart(sumRes.data.startDate || '');
        setFyEnd(sumRes.data.endDate || '');
        const mList: MonthSummaryItem[] = safeArray(sumRes.data.months);
        setMonths(mList);
        if (mList.length > 0 && (!keepMonth || !selectedMonthKey)) {
          setSelectedMonthKey(`${mList[0].year}-${String(mList[0].month).padStart(2, '0')}`);
        }
      }
    } catch (err: any) {
      console.error('Error loading Data Import Hub metadata:', err);
      setErrorMsg(err?.response?.data?.message || 'माहिती लोड करताना त्रुटी आली.');
    } finally {
      setLoadingMeta(false);
    }
  };

  useEffect(() => {
    loadMasterDataAndSummary(false);
  }, []);

  const refreshMonthSummaryAndLoans = async () => {
    try {
      const [loanRes, sumRes] = await Promise.all([
        axios.get('/api/LoanAccounts?lightweight=true'),
        axios.get('/api/LoanPostOpeningImport/month-summary', {
          params: {
            financialYearId: financialYearId || undefined,
            branchId: isHOUser ? undefined : (lockedBranchId || selectedBranchFilter)
          }
        })
      ]);
      setLoanAccounts(safeArray(loanRes.data));
      if (sumRes.data?.months) {
        setMonths(safeArray(sumRes.data.months));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const matchBranch = (rawBranch: string): { branchID: number; invalid?: string } => {
    const defId = lockedBranchId || selectedBranchFilter || (branches[0]?.branchID ?? 1);
    if (!rawBranch.trim()) return { branchID: defId };
    const q = rawBranch.trim().toLowerCase();
    const found = branches.find(
      (b: any) =>
        String(b.branchCode || '').trim().toLowerCase() === q ||
        String(b.branchName || '').trim().toLowerCase() === q ||
        String(b.branchID) === q ||
        String(b.branchCode || '').replace(/^0+/, '') === q.replace(/^0+/, '')
    );
    if (!found) return { branchID: defId, invalid: rawBranch.trim() };
    if (!isHOUser && lockedBranchId && found.branchID !== lockedBranchId) {
      return { branchID: lockedBranchId, invalid: `${rawBranch} (दुसऱ्या शाखेची परवानगी नाही)` };
    }
    return { branchID: found.branchID };
  };

  const matchCustomer = (hint: string, rowBranchId: number): number => {
    const q = hint.trim();
    if (!q) return 0;
    const qLower = q.toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    const qInt = qDigits ? parseInt(qDigits, 10) : NaN;

    for (const c of customers) {
      const cif = String(c.cifNo || '').trim().toLowerCase();
      if (cif && cif === qLower) return Number(c.customerID || c.id || 0);
      if (/^cif\d+$/i.test(qLower) && !isNaN(qInt)) {
        const cd = cif.replace(/\D/g, '');
        if (cd && parseInt(cd, 10) === qInt) return Number(c.customerID || c.id || 0);
      }
    }

    const branchPool = customers.filter((c) => Number(c.branchID || 0) === rowBranchId);
    const pools = branchPool.length > 0 ? [branchPool, customers] : [customers];
    for (const pool of pools) {
      for (const c of pool) {
        const leg = String(c.legacyCustomerNo || '').trim().toLowerCase();
        if (leg && leg === qLower) return Number(c.customerID || c.id || 0);
      }
      for (const c of pool) {
        const full = normStr(c.fullName || c.customerName || [c.firstName, c.middleName, c.lastName].filter(Boolean).join(' '));
        if (full && full === normStr(q)) return Number(c.customerID || c.id || 0);
      }
    }

    if (/^\d+$/.test(q) && !isNaN(qInt)) {
      for (const c of customers) {
        const cd = String(c.cifNo || '').replace(/\D/g, '');
        if (cd && parseInt(cd, 10) === qInt) return Number(c.customerID || c.id || 0);
      }
    }
    return 0;
  };

  const matchLoanScheme = (rawScheme: string): any => {
    const q = normStr(rawScheme);
    if (q) {
      const exact = loanRates.find(
        (r: any) =>
          normStr(r.loanType) === q ||
          normStr(r.loanCode) === q ||
          String(r.loanRateID) === q ||
          normStr(r.loanType).includes(q)
      );
      if (exact) return exact;
    }
    return loanRates[0] || null;
  };

  const matchBankLedger = (rawBank: string): number => {
    const q = normStr(rawBank);
    if (!q) return bankLedgers[0]?.ledgerID || 0;
    const found = bankLedgers.find(
      (l: any) => normStr(l.ledgerName) === q || String(l.ledgerID) === q || normStr(l.ledgerName).includes(q)
    );
    return found?.ledgerID || 0;
  };

  const matchLoanAccount = (rawLoan: string, rawCust: string, rawScheme: string, rowBranchId: number): number => {
    const q = rawLoan.trim();
    const qDigits = q.replace(/\D/g, '');
    if (q) {
      const byExact =
        loanAccounts.find(
          (a: any) =>
            String(a.loanAccountNo || '').trim().toLowerCase() === q.toLowerCase() ||
            (qDigits.length === 14 && String(a.loanAccountNo || '').replace(/\D/g, '') === qDigits) ||
            (Number(a.branchID) === rowBranchId && String(a.legacyAccountNumber || '').trim().toLowerCase() === q.toLowerCase())
        ) ||
        loanAccounts.find((a: any) => String(a.legacyAccountNumber || '').trim().toLowerCase() === q.toLowerCase());
      if (byExact) return Number(byExact.loanAccountID);
    }

    if (rawCust.trim()) {
      const custId = matchCustomer(rawCust, rowBranchId);
      if (custId > 0) {
        const custLoans = loanAccounts.filter((a: any) => Number(a.customerID) === custId && a.status !== 'Closed');
        if (custLoans.length === 1) return Number(custLoans[0].loanAccountID);
        if (custLoans.length > 1 && rawScheme.trim()) {
          const sc = matchLoanScheme(rawScheme);
          const byScheme = custLoans.find((a: any) => Number(a.loanRateID) === Number(sc?.loanRateID));
          if (byScheme) return Number(byScheme.loanAccountID);
        }
      }
    }
    return 0;
  };

  const handleDownloadTemplate = () => {
    if (!activeMonth) return;
    const sampleDate1 = `${activeMonth.year}-${String(activeMonth.month).padStart(2, '0')}-05`;
    const sampleDate2 = `${activeMonth.year}-${String(activeMonth.month).padStart(2, '0')}-15`;
    const defBranch = branches.find((b: any) => b.branchID === selectedBranchFilter);
    const bCode = defBranch?.branchCode || '001';
    const defScheme = loanRates[0]?.loanType || 'वैयक्तिक कर्ज';
    const defBank = bankLedgers[0]?.ledgerName || 'जिल्हा मध्यवर्ती बँक चालू खाते';

    const wb = XLSX.utils.book_new();
    if (mode === 'disbursement') {
      const sample = [
        {
          'शाखा कोड (BranchCode)': bCode,
          'कर्जदार शोध (CIF / जुना क्र. / नाव) *': 'CIF000001',
          'कर्ज प्रकार / योजना (LoanScheme) *': defScheme,
          'जुने कर्ज खाते क्र. (LegacyLoanNo) *': `LN-${activeMonth.year}-${String(activeMonth.month).padStart(2, '0')}-01`,
          'मंजुरी दिनांक (SanctionDate YYYY-MM-DD)': sampleDate1,
          'ठराव क्र. (ResolutionNo)': 'ठराव-01',
          'वाटप दिनांक (DisbursementDate YYYY-MM-DD) *': sampleDate1,
          'मंजूर रक्कम (SanctionedAmount ₹) *': 100000,
          'वाटप रक्कम (DisbursementAmount ₹) *': 100000,
          'व्याज दर (InterestRate %) *': loanRates[0]?.interestRate ?? 13,
          'मुदत महिने (DurationMonths) *': 36,
          'हप्ता वारंवारता (InstallmentFrequency)': 'Monthly',
          'हप्ता प्रकार (LoanInstallmentType)': 'कर्जावरती',
          'मासिक हप्ता रक्कम (InstallmentAmount ₹)': 3370,
          'शेअर्स कपात (ShareDeduction ₹)': 2500,
          'प्रोसेसिंग फी (ProcessingFee ₹)': 500,
          'विमा कपात (InsuranceDeduction ₹)': 0,
          'स्टेशनरी खर्च (StationeryCharges ₹)': 100,
          'इतर कपात (OtherDeductions ₹)': 0,
          'प्रत्यक्ष अदा रक्कम (NetAmountPaid ₹) *': 96900,
          'पेमेंट पद्धत (Cash / Bank / Saving Transfer) *': 'Bank',
          'बँक लेजर नाव / कोड (BankAccountLedger)': defBank,
          'चेक / UTR क्र. (ChequeNo)': '452101',
          'बचत खाते क्र. (TransferToSavingAccountNo)': '',
          'जामीनदार १ (Guarantor1 CIF / जुना क्र.)': '',
          'जामीनदार २ (Guarantor2 CIF / जुना क्र.)': '',
          'तारण मूल्य (SecurityValue ₹)': 150000,
          'शेरा / तपशील (Remarks)': `${activeMonth.label} कर्ज वाटप`
        }
      ];
      const ws = XLSX.utils.json_to_sheet(sample);
      XLSX.utils.book_append_sheet(wb, ws, 'Loan_Disbursement');
      XLSX.writeFile(wb, `Loan_Disbursement_${activeMonth.year}_${String(activeMonth.month).padStart(2, '0')}_Template.xlsx`);
    } else {
      const sample = [
        {
          'शाखा कोड (BranchCode)': bCode,
          'कर्ज खाते क्र. / जुने कर्ज क्र. (LoanAccountNo / LegacyLoanNo) *': 'LN-101',
          'कर्जदार शोध पूरक (CIF / जुना खातेदार क्र. / नाव)': 'CIF000001',
          'कर्ज योजना नाव (LoanScheme - पर्यायी)': defScheme,
          'वसुली दिनांक (CollectionDate YYYY-MM-DD) *': sampleDate2,
          'जुना पावती क्र. (ReceiptNo) *': `REC-${String(activeMonth.month).padStart(2, '0')}-01`,
          'एकूण वसूल रक्कम (TotalAmountReceived ₹) *': 3370,
          'मुद्दल वसुली (PrincipalCollected ₹) *': 2287,
          'चालू व्याज वसुली (InterestCollected ₹) *': 1083,
          'थकीत येणे व्याज वसुली (ReceivableInterestCollected ₹)': 0,
          'दंडव्याज वसुली (PenaltyInterestCollected ₹)': 0,
          'सरचार्ज / इतर आकार (SurchargeCollected ₹)': 0,
          'वसुली / नोटीस खर्च वसुली (ExpensesCollected ₹)': 0,
          'व्याज सूट (InterestWaived ₹)': 0,
          'दंडव्याज सूट (PenaltyWaived ₹)': 0,
          'पेमेंट पद्धत (Cash / Bank / Saving Transfer) *': 'Cash',
          'बँक लेजर नाव / कोड (BankAccountLedger)': '',
          'चेक / UTR क्र. (ChequeNo)': '',
          'बचत खाते क्र. (TransferFromSavingAccountNo)': '',
          'शेरा / तपशील (Remarks)': `${activeMonth.label} कर्ज वसुली`
        }
      ];
      const ws = XLSX.utils.json_to_sheet(sample);
      XLSX.utils.book_append_sheet(wb, ws, 'Loan_Collection');
      XLSX.writeFile(wb, `Loan_Collection_${activeMonth.year}_${String(activeMonth.month).padStart(2, '0')}_Template.xlsx`);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeMonth) return;
    setErrorMsg('');
    setSuccessMsg('');

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buf = evt.target?.result;
        if (!(buf instanceof ArrayBuffer)) return;
        const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true, codepage: 65001 });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rawJson: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });
        if (!rawJson.length) {
          setErrorMsg('एक्सेल फाइलमध्ये कोणताही डेटा आढळला नाही.');
          return;
        }

        if (mode === 'disbursement') {
          const parsed: StagingDisbRow[] = rawJson
            .map((row, idx): StagingDisbRow | null => {
              const rawCust = String(getExcelCell(row, ['कर्जदार शोध (CIF / जुना क्र. / नाव) *'], ['कर्जदार', 'cif', 'customer'])).trim();
              const rawDisb = getExcelCell(row, ['वाटप रक्कम (DisbursementAmount ₹) *', 'DisbursementAmount'], ['वाटप रक्कम', 'disbursementamount']);
              const rawLeg = String(getExcelCell(row, ['जुने कर्ज खाते क्र. (LegacyLoanNo) *', 'LegacyLoanNo'], ['जुने कर्ज', 'legacyloan'])).trim();
              if (!rawCust && !rawLeg && (rawDisb === '' || rawDisb === undefined)) return null;

              const brMatch = matchBranch(String(getExcelCell(row, ['शाखा कोड (BranchCode)', 'BranchCode'], ['branchcode', 'शाखा कोड'])));
              const sc = matchLoanScheme(String(getExcelCell(row, ['कर्ज प्रकार / योजना (LoanScheme) *', 'LoanScheme'], ['कर्ज प्रकार', 'योजना', 'loanscheme'])));
              const disbDate = parseExcelDateToIso(
                getExcelCell(row, ['वाटप दिनांक (DisbursementDate YYYY-MM-DD) *', 'DisbursementDate'], ['वाटप दिनांक', 'disbursementdate']),
                activeMonth.startDate
              );
              const sancDate = parseExcelDateToIso(
                getExcelCell(row, ['मंजुरी दिनांक (SanctionDate YYYY-MM-DD)', 'SanctionDate'], ['मंजुरी दिनांक', 'sanctiondate']),
                disbDate
              );

              const num = (v: any) => {
                const n = parseFloat(String(v ?? '').replace(/,/g, '').trim());
                return Number.isFinite(n) ? n : 0;
              };

              const disbAmt = num(rawDisb);
              const sancAmt = num(getExcelCell(row, ['मंजूर रक्कम (SanctionedAmount ₹) *'], ['मंजूर रक्कम', 'sanctionedamount'])) || disbAmt;
              const shareDed = num(getExcelCell(row, ['शेअर्स कपात (ShareDeduction ₹)'], ['शेअर्स कपात', 'share']));
              const procFee = num(getExcelCell(row, ['प्रोसेसिंग फी (ProcessingFee ₹)'], ['प्रोसेसिंग', 'processing']));
              const insDed = num(getExcelCell(row, ['विमा कपात (InsuranceDeduction ₹)'], ['विमा', 'insurance']));
              const statFee = num(getExcelCell(row, ['स्टेशनरी खर्च (StationeryCharges ₹)'], ['स्टेशनरी', 'stationery']));
              const othDed = num(getExcelCell(row, ['इतर कपात (OtherDeductions ₹)'], ['इतर कपात', 'otherdeduction']));
              const rawNet = getExcelCell(row, ['प्रत्यक्ष अदा रक्कम (NetAmountPaid ₹) *', 'NetAmountPaid'], ['प्रत्यक्ष अदा', 'netamount']);
              const netAmt = rawNet !== '' ? num(rawNet) : Math.max(0, disbAmt - (shareDed + procFee + insDed + statFee + othDed));

              const payMode = normalizePaymentMode(getExcelCell(row, ['पेमेंट पद्धत (Cash / Bank / Saving Transfer) *', 'PaymentMode'], ['पेमेंट', 'paymentmode']));
              const rawBank = String(getExcelCell(row, ['बँक लेजर नाव / कोड (BankAccountLedger)'], ['बँक लेजर', 'bankaccountledger']));

              const g1 = matchCustomer(String(getExcelCell(row, ['जामीनदार १ (Guarantor1 CIF / जुना क्र.)'], ['जामीनदार १', 'guarantor1'])), brMatch.branchID);
              const g2 = matchCustomer(String(getExcelCell(row, ['जामीनदार २ (Guarantor2 CIF / जुना क्र.)'], ['जामीनदार २', 'guarantor2'])), brMatch.branchID);

              return {
                rowKey: `ldisb-${Date.now()}-${idx}`,
                branchID: brMatch.branchID,
                invalidBranchCode: brMatch.invalid,
                customerID: matchCustomer(rawCust, brMatch.branchID),
                rawCustomerHint: rawCust,
                loanRateID: Number(sc?.loanRateID || 0),
                legacyLoanAccountNo: rawLeg,
                sanctionDate: sancDate,
                resolutionNo: String(getExcelCell(row, ['ठराव क्र. (ResolutionNo)'], ['ठराव', 'resolution'])).trim(),
                disbursementDate: disbDate,
                sanctionedAmount: sancAmt,
                disbursementAmount: disbAmt,
                interestRate: num(getExcelCell(row, ['व्याज दर (InterestRate %) *'], ['व्याज दर', 'interestrate'])) || Number(sc?.interestRate || 12),
                durationMonths: Math.max(1, Math.round(num(getExcelCell(row, ['मुदत महिने (DurationMonths) *'], ['मुदत महिने', 'duration']))) || 12),
                installmentFrequency: String(getExcelCell(row, ['हप्ता वारंवारता (InstallmentFrequency)'], ['वारंवारता', 'frequency']) || 'Monthly').trim(),
                loanInstallmentType: String(getExcelCell(row, ['हप्ता प्रकार (LoanInstallmentType)'], ['हप्ता प्रकार', 'installmenttype']) || 'कर्जावरती').trim(),
                installmentAmount: num(getExcelCell(row, ['मासिक हप्ता रक्कम (InstallmentAmount ₹)'], ['मासिक हप्ता', 'installmentamount'])),
                firstInstallmentDate: parseExcelDateToIso(getExcelCell(row, ['पहिला हप्ता दिनांक (FirstInstallmentDate)'], ['पहिला हप्ता', 'firstinstallment']), ''),
                maturityDate: parseExcelDateToIso(getExcelCell(row, ['मुदतपूर्ती दिनांक (MaturityDate)'], ['मुदतपूर्ती', 'maturitydate']), ''),
                shareDeduction: shareDed,
                processingFee: procFee,
                insuranceDeduction: insDed,
                stationeryCharges: statFee,
                otherDeductions: othDed,
                netAmountPaid: netAmt,
                paymentMode: payMode,
                bankAccountLedgerID: payMode === 'Bank' ? matchBankLedger(rawBank) : 0,
                chequeNo: String(getExcelCell(row, ['चेक / UTR क्र. (ChequeNo)'], ['चेक', 'utr', 'cheque'])).trim(),
                transferToSavingAccountNo: String(getExcelCell(row, ['बचत खाते क्र. (TransferToSavingAccountNo)'], ['बचत खाते', 'savingaccount'])).trim(),
                guarantor1CustomerID: g1,
                guarantor2CustomerID: g2,
                securityValue: num(getExcelCell(row, ['तारण मूल्य (SecurityValue ₹)'], ['तारण मूल्य', 'securityvalue'])),
                remarks: String(getExcelCell(row, ['शेरा / तपशील (Remarks)'], ['शेरा', 'remarks'])).trim()
              };
            })
            .filter((x): x is StagingDisbRow => x !== null);

          setDisbRows(parsed);
        } else {
          const parsed: StagingCollRow[] = rawJson
            .map((row, idx): StagingCollRow | null => {
              const rawLoan = String(
                getExcelCell(row, ['कर्ज खाते क्र. / जुने कर्ज क्र. (LoanAccountNo / LegacyLoanNo) *'], ['कर्ज खाते', 'जुने कर्ज', 'loanaccount'])
              ).trim();
              const rawTot = getExcelCell(row, ['एकूण वसूल रक्कम (TotalAmountReceived ₹) *', 'TotalAmountReceived'], ['एकूण वसूल', 'totalamount']);
              const rawRec = String(getExcelCell(row, ['जुना पावती क्र. (ReceiptNo) *', 'ReceiptNo'], ['पावती क्र', 'receiptno'])).trim();
              if (!rawLoan && !rawRec && (rawTot === '' || rawTot === undefined)) return null;

              const brMatch = matchBranch(String(getExcelCell(row, ['शाखा कोड (BranchCode)', 'BranchCode'], ['branchcode', 'शाखा कोड'])));
              const rawCust = String(getExcelCell(row, ['कर्जदार शोध पूरक (CIF / जुना खातेदार क्र. / नाव)'], ['कर्जदार शोध', 'cif'])).trim();
              const rawScheme = String(getExcelCell(row, ['कर्ज योजना नाव (LoanScheme - पर्यायी)'], ['कर्ज योजना', 'loanscheme'])).trim();
              const matchedLoanId = matchLoanAccount(rawLoan, rawCust, rawScheme, brMatch.branchID);

              const num = (v: any) => {
                const n = parseFloat(String(v ?? '').replace(/,/g, '').trim());
                return Number.isFinite(n) ? n : 0;
              };

              const payMode = normalizePaymentMode(getExcelCell(row, ['पेमेंट पद्धत (Cash / Bank / Saving Transfer) *', 'PaymentMode'], ['पेमेंट', 'paymentmode']));
              const rawBank = String(getExcelCell(row, ['बँक लेजर नाव / कोड (BankAccountLedger)'], ['बँक लेजर', 'bankaccountledger']));

              return {
                rowKey: `lcoll-${Date.now()}-${idx}`,
                branchID: brMatch.branchID,
                invalidBranchCode: brMatch.invalid,
                loanAccountID: matchedLoanId,
                rawLoanHint: rawLoan || rawCust,
                collectionDate: parseExcelDateToIso(
                  getExcelCell(row, ['वसुली दिनांक (CollectionDate YYYY-MM-DD) *', 'CollectionDate'], ['वसुली दिनांक', 'collectiondate']),
                  activeMonth.startDate
                ),
                receiptNo: rawRec,
                totalAmountReceived: num(rawTot),
                principalCollected: num(getExcelCell(row, ['मुद्दल वसुली (PrincipalCollected ₹) *'], ['मुद्दल वसुली', 'principal'])),
                interestCollected: num(getExcelCell(row, ['चालू व्याज वसुली (InterestCollected ₹) *'], ['चालू व्याज', 'interestcollected'])),
                receivableInterestCollected: num(getExcelCell(row, ['थकीत येणे व्याज वसुली (ReceivableInterestCollected ₹)'], ['येणे व्याज', 'receivable'])),
                penaltyInterestCollected: num(getExcelCell(row, ['दंडव्याज वसुली (PenaltyInterestCollected ₹)'], ['दंडव्याज', 'penalty'])),
                surchargeCollected: num(getExcelCell(row, ['सरचार्ज / इतर आकार (SurchargeCollected ₹)'], ['सरचार्ज', 'surcharge'])),
                expensesCollected: num(getExcelCell(row, ['वसुली / नोटीस खर्च वसुली (ExpensesCollected ₹)'], ['नोटीस खर्च', 'expenses'])),
                interestWaived: num(getExcelCell(row, ['व्याज सूट (InterestWaived ₹)'], ['व्याज सूट', 'interestwaived'])),
                penaltyWaived: num(getExcelCell(row, ['दंडव्याज सूट (PenaltyWaived ₹)'], ['दंडव्याज सूट', 'penaltywaived'])),
                paymentMode: payMode,
                bankAccountLedgerID: payMode === 'Bank' ? matchBankLedger(rawBank) : 0,
                chequeNo: String(getExcelCell(row, ['चेक / UTR क्र. (ChequeNo)'], ['चेक', 'utr', 'cheque'])).trim(),
                transferFromSavingAccountNo: String(getExcelCell(row, ['बचत खाते क्र. (TransferFromSavingAccountNo)'], ['बचत खाते', 'savingaccount'])).trim(),
                remarks: String(getExcelCell(row, ['शेरा / तपशील (Remarks)'], ['शेरा', 'remarks'])).trim()
              };
            })
            .filter((x): x is StagingCollRow => x !== null);

          setCollRows(parsed);
        }
      } catch (err) {
        console.error('Excel parse error:', err);
        setErrorMsg('एक्सेल फाइल वाचताना त्रुटी आली. कृपया नमुना टेम्प्लेट फॉरमॅट वापरा.');
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // Client-side validation for Disbursements (including strict selected Month Boundary Guard!)
  const validatedDisbRows: ValidatedDisbRow[] = useMemo(() => {
    const existingLegSet = new Set<string>();
    for (const a of loanAccounts) {
      const leg = String(a.legacyAccountNumber || '').trim().toUpperCase();
      if (leg) existingLegSet.add(`${a.branchID}::${leg}`);
    }
    const batchFreq: Record<string, number> = {};
    for (const r of disbRows) {
      const leg = r.legacyLoanAccountNo.trim().toUpperCase();
      if (leg) {
        const k = `${r.branchID}::${leg}`;
        batchFreq[k] = (batchFreq[k] || 0) + 1;
      }
    }

    return disbRows.map((r) => {
      const errors: string[] = [];
      if (r.invalidBranchCode) errors.push(`अवैध शाखा कोड '${r.invalidBranchCode}'`);
      if (activeMonth) {
        if (r.disbursementDate < activeMonth.startDate || r.disbursementDate > activeMonth.endDate) {
          errors.push(`दिनांक (${formatDisplayDate(r.disbursementDate)}) निवडलेल्या महिन्यात (${activeMonth.label}) नाही`);
        }
      }
      if (!r.customerID) errors.push(r.rawCustomerHint ? `कर्जदार सापडला नाही (${r.rawCustomerHint})` : 'कर्जदार निवडा');
      if (!r.loanRateID) errors.push('कर्ज योजना निवडा');
      if (r.disbursementAmount <= 0) errors.push('वाटप रक्कम ० पेक्षा जास्त हवी');

      const ded = r.shareDeduction + r.processingFee + r.insuranceDeduction + r.stationeryCharges + r.otherDeductions;
      if (Math.abs((r.disbursementAmount - ded) - r.netAmountPaid) > 0.05) {
        errors.push(`अदा रक्कम ₹${r.netAmountPaid} व (वाटप − कपात = ₹${r.disbursementAmount - ded}) जुळत नाही`);
      }
      if (r.paymentMode === 'Bank' && !r.bankAccountLedgerID) errors.push('बँक लेजर निवडा');

      const leg = r.legacyLoanAccountNo.trim().toUpperCase();
      if (leg) {
        const k = `${r.branchID}::${leg}`;
        if (existingLegSet.has(k)) errors.push(`जुने कर्ज क्र. '${r.legacyLoanAccountNo}' या शाखेत आधीच आहे`);
        else if (batchFreq[k] > 1) errors.push(`जुने कर्ज क्र. '${r.legacyLoanAccountNo}' फाइलमध्ये दुप्पट आहे`);
      }
      return { ...r, errors, isValid: errors.length === 0 };
    });
  }, [disbRows, loanAccounts, activeMonth]);

  // Client-side validation for Collections (with cumulative principal check & strict Month Boundary Guard!)
  const validatedCollRows: ValidatedCollRow[] = useMemo(() => {
    const loanMap = new Map<number, any>();
    const remPrincipal = new Map<number, number>();
    for (const a of loanAccounts) {
      const id = Number(a.loanAccountID);
      loanMap.set(id, a);
      remPrincipal.set(id, Number(a.principalBalance || 0));
    }

    const sorted = [...collRows].sort((a, b) => a.collectionDate.localeCompare(b.collectionDate));
    const cumErrorByKey = new Map<string, string>();
    const recFreq: Record<string, number> = {};

    for (const r of sorted) {
      if (r.loanAccountID > 0 && r.receiptNo.trim()) {
        const rk = `${r.loanAccountID}::${r.collectionDate}::${r.receiptNo.trim().toUpperCase()}`;
        recFreq[rk] = (recFreq[rk] || 0) + 1;
      }
      if (r.loanAccountID > 0) {
        const curRem = remPrincipal.get(r.loanAccountID) ?? 0;
        if (r.principalCollected > curRem + 0.01) {
          cumErrorByKey.set(r.rowKey, `मुद्दल वसुली (₹${r.principalCollected}) शिल्लक मुद्दलापेक्षा (₹${curRem}) जास्त आहे`);
        } else {
          remPrincipal.set(r.loanAccountID, Math.max(0, curRem - r.principalCollected));
        }
      }
    }

    return collRows.map((r) => {
      const errors: string[] = [];
      if (r.invalidBranchCode) errors.push(`अवैध शाखा कोड '${r.invalidBranchCode}'`);
      if (activeMonth) {
        if (r.collectionDate < activeMonth.startDate || r.collectionDate > activeMonth.endDate) {
          errors.push(`दिनांक (${formatDisplayDate(r.collectionDate)}) निवडलेल्या महिन्यात (${activeMonth.label}) नाही`);
        }
      }
      if (!r.loanAccountID || !loanMap.has(r.loanAccountID)) {
        errors.push(r.rawLoanHint ? `कर्ज खाते सापडले नाही (${r.rawLoanHint})` : 'कर्ज खाते निवडा');
      }
      if (!r.receiptNo.trim()) {
        errors.push('पावती क्र. आवश्यक');
      } else if (r.loanAccountID > 0) {
        const rk = `${r.loanAccountID}::${r.collectionDate}::${r.receiptNo.trim().toUpperCase()}`;
        if (recFreq[rk] > 1) errors.push(`पावती क्र. '${r.receiptNo}' फाइलमध्ये दुप्पट आहे`);
      }

      const splitSum =
        r.principalCollected +
        r.interestCollected +
        r.receivableInterestCollected +
        r.penaltyInterestCollected +
        r.surchargeCollected +
        r.expensesCollected;
      if (r.totalAmountReceived <= 0) errors.push('एकूण रक्कम ० पेक्षा जास्त हवी');
      else if (Math.abs(r.totalAmountReceived - splitSum) > 0.05) {
        errors.push(`एकूण ₹${r.totalAmountReceived} व विभागणी बेरीज ₹${splitSum} जुळत नाही`);
      }
      if (cumErrorByKey.has(r.rowKey)) errors.push(cumErrorByKey.get(r.rowKey)!);
      if (r.paymentMode === 'Bank' && !r.bankAccountLedgerID) errors.push('बँक लेजर निवडा');

      return { ...r, errors, isValid: errors.length === 0 };
    });
  }, [collRows, loanAccounts, activeMonth]);

  const activeValidated = mode === 'disbursement' ? validatedDisbRows : validatedCollRows;
  const validCount = activeValidated.filter((r) => r.isValid).length;
  const invalidCount = activeValidated.length - validCount;

  const handleDownloadErrors = () => {
    const errs = activeValidated.filter((r) => !r.isValid);
    if (!errs.length) return;
    const exportRows = errs.map((r: any, idx: number) => ({
      'अ.क्र.': idx + 1,
      'शाखा ID': r.branchID,
      'ओळख / खाते': mode === 'disbursement' ? r.rawCustomerHint : r.rawLoanHint,
      'दिनांक': mode === 'disbursement' ? r.disbursementDate : r.collectionDate,
      'रक्कम (₹)': mode === 'disbursement' ? r.disbursementAmount : r.totalAmountReceived,
      'त्रुटी (Errors)': r.errors.join(' | ')
    }));
    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Import_Errors');
    XLSX.writeFile(wb, `Loan_${mode}_Errors_${selectedMonthKey}.xlsx`);
  };

  const handleSaveMonthlyData = async () => {
    if (!activeMonth) return;
    setErrorMsg('');
    setSuccessMsg('');

    if (mode === 'disbursement') {
      const valid = validatedDisbRows.filter((r) => r.isValid);
      if (!valid.length) return setErrorMsg('जतन करण्यासाठी एकही वैध कर्ज वाटप नोंद नाही.');
      const totAmt = valid.reduce((s, r) => s + r.disbursementAmount, 0);
      if (
        !window.confirm(
          `${activeMonth.label} महिन्यातील ${valid.length} नवीन कर्ज वाटप नोंदी (एकूण ₹${totAmt.toLocaleString('en-IN')}) जतन व व्हाउचर पास करायचे आहेत का?`
        )
      ) {
        return;
      }

      setSaving(true);
      try {
        const res = await axios.post('/api/LoanPostOpeningImport/disbursements', {
          financialYearID: financialYearId || null,
          year: activeMonth.year,
          month: activeMonth.month,
          defaultBranchID: selectedBranchFilter,
          saveValidOnly: true,
          items: valid.map((r, i) => ({
            rowIndex: i + 1,
            branchID: r.branchID,
            customerID: r.customerID,
            loanRateID: r.loanRateID,
            legacyLoanAccountNo: r.legacyLoanAccountNo || null,
            sanctionDate: r.sanctionDate || r.disbursementDate,
            resolutionNo: r.resolutionNo || null,
            disbursementDate: r.disbursementDate,
            sanctionedAmount: r.sanctionedAmount,
            disbursementAmount: r.disbursementAmount,
            interestRate: r.interestRate,
            durationMonths: r.durationMonths,
            installmentFrequency: r.installmentFrequency,
            loanInstallmentType: r.loanInstallmentType,
            installmentAmount: r.installmentAmount,
            firstInstallmentDate: r.firstInstallmentDate || null,
            maturityDate: r.maturityDate || null,
            shareDeduction: r.shareDeduction,
            processingFee: r.processingFee,
            insuranceDeduction: r.insuranceDeduction,
            stationeryCharges: r.stationeryCharges,
            otherDeductions: r.otherDeductions,
            netAmountPaid: r.netAmountPaid,
            paymentMode: r.paymentMode,
            bankAccountLedgerID: r.paymentMode === 'Bank' ? r.bankAccountLedgerID : null,
            chequeNo: r.chequeNo || null,
            transferToSavingAccountNo: r.paymentMode === 'Saving Transfer' ? r.transferToSavingAccountNo : null,
            guarantor1CustomerID: r.guarantor1CustomerID || null,
            guarantor2CustomerID: r.guarantor2CustomerID || null,
            securityValue: r.securityValue,
            remarks: r.remarks || null
          }))
        });

        setSuccessMsg(res.data?.message || 'कर्ज वाटप इम्पोर्ट यशस्वी!');
        const validKeys = new Set(valid.map((v) => v.rowKey));
        setDisbRows((prev) => prev.filter((r) => !validKeys.has(r.rowKey)));
        invalidateApiCache('/api/LoanAccounts');
        await refreshMonthSummaryAndLoans();
      } catch (err: any) {
        setErrorMsg(err?.response?.data?.message || 'कर्ज वाटप जतन करताना त्रुटी आली.');
      } finally {
        setSaving(false);
      }
    } else {
      const valid = validatedCollRows.filter((r) => r.isValid);
      if (!valid.length) return setErrorMsg('जतन करण्यासाठी एकही वैध कर्ज वसुली पावती नाही.');
      const totAmt = valid.reduce((s, r) => s + r.totalAmountReceived, 0);
      if (
        !window.confirm(
          `${activeMonth.label} महिन्यातील ${valid.length} कर्ज वसुली पावत्या (एकूण ₹${totAmt.toLocaleString('en-IN')}) तारखेच्या क्रमाने जतन व व्हाउचर पास करायचे आहेत का?`
        )
      ) {
        return;
      }

      setSaving(true);
      try {
        const res = await axios.post('/api/LoanPostOpeningImport/collections', {
          financialYearID: financialYearId || null,
          year: activeMonth.year,
          month: activeMonth.month,
          defaultBranchID: selectedBranchFilter,
          saveValidOnly: true,
          items: valid.map((r, i) => ({
            rowIndex: i + 1,
            branchID: r.branchID,
            loanAccountID: r.loanAccountID,
            loanAccountOrLegacyNo: r.rawLoanHint || null,
            collectionDate: r.collectionDate,
            receiptNo: r.receiptNo,
            totalAmountReceived: r.totalAmountReceived,
            principalCollected: r.principalCollected,
            interestCollected: r.interestCollected,
            receivableInterestCollected: r.receivableInterestCollected,
            penaltyInterestCollected: r.penaltyInterestCollected,
            surchargeCollected: r.surchargeCollected,
            expensesCollected: r.expensesCollected,
            interestWaived: r.interestWaived,
            penaltyWaived: r.penaltyWaived,
            paymentMode: r.paymentMode,
            bankAccountLedgerID: r.paymentMode === 'Bank' ? r.bankAccountLedgerID : null,
            chequeNo: r.chequeNo || null,
            transferFromSavingAccountNo: r.paymentMode === 'Saving Transfer' ? r.transferFromSavingAccountNo : null,
            remarks: r.remarks || null
          }))
        });

        setSuccessMsg(res.data?.message || 'कर्ज वसुली इम्पोर्ट यशस्वी!');
        const validKeys = new Set(valid.map((v) => v.rowKey));
        setCollRows((prev) => prev.filter((r) => !validKeys.has(r.rowKey)));
        invalidateApiCache('/api/LoanAccounts');
        await refreshMonthSummaryAndLoans();
      } catch (err: any) {
        setErrorMsg(err?.response?.data?.message || 'कर्ज वसुली जतन करताना त्रुटी आली.');
      } finally {
        setSaving(false);
      }
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Header Card */}
      <div className="cbs-card p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#5A1A14] text-amber-200 flex items-center justify-center shadow-xs">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-sm font-extrabold text-[#4A1410]">
              डेटा इम्पोर्ट हब — ०१/०४ नंतर महिनानिहाय कर्ज व्यवहार (Post-01/04 Monthly Import Hub)
            </h1>
            <p className="text-[11px] text-[#7C4A3A]">
              ३१/०३ नंतरच्या चालू आर्थिक वर्षातील <b>नवीन कर्ज वाटप</b> व <b>कर्ज वसुली</b> महिन्यानुसार (Month-wise) आणि मल्टी-ब्रांच एक्सेलमधून अपलोड करा
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {yearCode && (
            <div className="px-2.5 py-1 rounded bg-amber-50 border border-amber-300 font-bold text-[#5A1A14] flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#9A3412]" />
              <span>
                आर्थिक वर्ष: <b>{yearCode}</b> ({formatDisplayDate(fyStart)} ते {formatDisplayDate(fyEnd)})
              </span>
            </div>
          )}

          <div className="px-2 py-1 rounded bg-white border border-amber-300 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-[#9A3412]" />
            <span className="font-bold text-[#5A1A14]">डीफॉल्ट शाखा:</span>
            <select
              value={selectedBranchFilter}
              disabled={!isHOUser}
              onChange={(e) => setSelectedBranchFilter(Number(e.target.value))}
              className="font-bold text-[#4A1410] bg-transparent focus:outline-none cursor-pointer disabled:cursor-not-allowed"
            >
              {branches.map((b: any) => (
                <option key={b.branchID} value={b.branchID}>
                  {b.branchCode ? `${b.branchCode} - ` : ''}{b.branchName}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => refreshMonthSummaryAndLoans()}
            disabled={loadingMeta}
            className="p-1.5 rounded bg-white border border-amber-300 text-[#5A1A14] hover:bg-amber-50 cursor-pointer"
            title="महिन्यांचा सारांश रिफ्रेश करा"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingMeta ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 12-Month Interactive Selector & Status Strip (April to March) */}
      <div className="cbs-card p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-extrabold text-[#5A1A14]">
            १. अपलोडसाठी महिना निवडा (Select Month — एप्रिल ते मार्च):
          </span>
          {activeMonth && (
            <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-300 text-emerald-900 font-bold text-[11px]">
              निवडलेला महिना: <b>{activeMonth.label}</b> ({formatDisplayDate(activeMonth.startDate)} ते {formatDisplayDate(activeMonth.endDate)})
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-12 gap-1.5">
          {months.map((m) => {
            const key = `${m.year}-${String(m.month).padStart(2, '0')}`;
            const isSelected = key === selectedMonthKey;
            const hasData = m.disbursementCount > 0 || m.collectionCount > 0;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedMonthKey(key)}
                className={`p-1.5 rounded border text-left transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-[#5A1A14] text-white border-[#5A1A14] shadow-xs ring-2 ring-amber-400/50'
                    : hasData
                    ? 'bg-emerald-50/70 hover:bg-emerald-100/70 text-slate-800 border-emerald-300'
                    : 'bg-white hover:bg-amber-50 text-slate-700 border-amber-200'
                }`}
              >
                <div className="font-extrabold text-[11px] truncate">{m.shortLabel} {String(m.year).slice(-2)}</div>
                <div className={`text-[9.5px] font-mono mt-0.5 ${isSelected ? 'text-amber-200' : 'text-slate-600'}`}>
                  वाटप: <b>{m.disbursementCount}</b>
                </div>
                <div className={`text-[9.5px] font-mono ${isSelected ? 'text-emerald-200' : 'text-emerald-800'}`}>
                  वसुली: <b>{m.collectionCount}</b>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Mode Switcher + Template & Upload Action Bar */}
      <div className="cbs-card p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-200/80">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMode('disbursement')}
              className={`px-3 py-1.5 rounded-md font-extrabold text-xs cursor-pointer border transition-all ${
                mode === 'disbursement'
                  ? 'cbs-btn-primary text-white border-[#5A1A14]'
                  : 'bg-amber-50/70 text-[#5A1A14] border-amber-300 hover:bg-amber-100'
              }`}
            >
              💸 १. नवीन कर्ज वाटप (०१/०४ नंतर)
            </button>
            <button
              type="button"
              onClick={() => setMode('collection')}
              className={`px-3 py-1.5 rounded-md font-extrabold text-xs cursor-pointer border transition-all ${
                mode === 'collection'
                  ? 'cbs-btn-primary text-white border-[#5A1A14]'
                  : 'bg-amber-50/70 text-[#5A1A14] border-amber-300 hover:bg-amber-100'
              }`}
            >
              🧾 २. कर्ज वसुली पावत्या (०१/०४ नंतर)
            </button>
          </div>

          <div className="text-[11px] text-[#7C2418] font-semibold bg-amber-50 px-2.5 py-1 rounded border border-amber-200">
            💡 क्रम: प्रत्येक महिन्यासाठी आधी <b>१. नवीन कर्ज वाटप</b> आणि त्यानंतर <b>२. कर्ज वसुली</b> अपलोड करा.
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={handleDownloadTemplate}
              disabled={!activeMonth}
              className="px-3 py-1.5 bg-white hover:bg-amber-100 text-[#5A1A14] border border-amber-300 rounded font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{activeMonth ? `${activeMonth.shortLabel} नमुना टेम्प्लेट डाउनलोड` : 'नमुना टेम्प्लेट डाउनलोड'}</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!activeMonth || saving}
              className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{activeMonth ? `${activeMonth.label} एक्सेल अपलोड करा` : 'एक्सेल अपलोड करा'}</span>
            </button>

            {invalidCount > 0 && (
              <button
                type="button"
                onClick={handleDownloadErrors}
                className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 rounded font-bold flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>त्रुटी एक्सेल ({invalidCount})</span>
              </button>
            )}
          </div>

          {activeValidated.length > 0 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterTab('ALL')}
                className={`px-2 py-1 rounded font-bold border cursor-pointer ${
                  filterTab === 'ALL' ? 'bg-[#5A1A14] text-white border-[#5A1A14]' : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                सर्व ({activeValidated.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('VALID')}
                className={`px-2 py-1 rounded font-bold border cursor-pointer ${
                  filterTab === 'VALID' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-emerald-800 border-emerald-300'
                }`}
              >
                वैध ({validCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('INVALID')}
                className={`px-2 py-1 rounded font-bold border cursor-pointer ${
                  filterTab === 'INVALID' ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-rose-700 border-rose-300'
                }`}
              >
                त्रुटी ({invalidCount})
              </button>
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-2.5 bg-rose-50 border border-rose-300 text-rose-800 rounded flex items-center gap-2 font-bold">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1">{errorMsg}</span>
          <button onClick={() => setErrorMsg('')} className="cursor-pointer font-bold">×</button>
        </div>
      )}

      {successMsg && (
        <div className="p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-900 rounded flex items-center gap-2 font-bold">
          <CheckCircle className="w-4 h-4 shrink-0 text-emerald-700" />
          <span className="flex-1">{successMsg}</span>
          <button onClick={() => setSuccessMsg('')} className="cursor-pointer font-bold">×</button>
        </div>
      )}

      {/* Interactive Staging Preview Grid */}
      <div className="cbs-card overflow-hidden">
        {mode === 'disbursement' ? (
          validatedDisbRows.length === 0 ? (
            <div className="p-10 text-center text-slate-500">
              <FileSpreadsheet className="w-10 h-10 text-amber-400 mx-auto mb-2" />
              <div className="font-bold text-slate-700">
                {activeMonth?.label || 'निवडलेल्या महिन्याचे'} नवीन कर्ज वाटप एक्सेल अपलोड करा
              </div>
              <div className="text-[11px] mt-1">
                फक्त निवडलेल्या महिन्यातील ({activeMonth ? `${formatDisplayDate(activeMonth.startDate)} ते ${formatDisplayDate(activeMonth.endDate)}` : '०१/०४ नंतर'}) तारखा स्वीकारल्या जातील.
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[430px]">
              <table className="w-full border-collapse text-[11px]">
                <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 z-10 font-bold">
                  <tr>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 w-8">#</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 w-12">स्थिती</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[120px]">शाखा</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[220px]">कर्जदार (Customer / CIF) *</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[140px]">कर्ज योजना *</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[100px]">जुने कर्ज क्र.</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[115px]">वाटप दि. *</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[100px] text-right">वाटप रक्कम *</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[85px] text-right">एकूण कपात</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[100px] text-right">अदा रक्कम *</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[115px]">पेमेंट मोड</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[150px]">बँक लेजर / बचत क्र.</th>
                    <th className="px-2 py-1.5 w-9 text-center">हटवा</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {validatedDisbRows
                    .filter((r) => (filterTab === 'VALID' ? r.isValid : filterTab === 'INVALID' ? !r.isValid : true))
                    .map((row, idx) => {
                      const totDed =
                        row.shareDeduction + row.processingFee + row.insuranceDeduction + row.stationeryCharges + row.otherDeductions;
                      return (
                        <tr key={row.rowKey} className={row.isValid ? 'bg-white hover:bg-amber-50/40' : 'bg-rose-50/70'}>
                          <td className="px-2 py-1 text-center font-mono border-r border-slate-200">{idx + 1}</td>
                          <td className="px-1.5 py-1 text-center border-r border-slate-200">
                            {row.isValid ? (
                              <CheckCircle className="w-4 h-4 text-emerald-600 mx-auto" />
                            ) : (
                              <div className="group relative inline-block cursor-help">
                                <XCircle className="w-4 h-4 text-rose-600 mx-auto" />
                                <div className="hidden group-hover:block absolute left-6 top-0 z-50 w-64 p-2 bg-slate-900 text-white text-[10px] rounded shadow-lg text-left">
                                  {row.errors.map((e, i) => (
                                    <div key={i}>• {e}</div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="px-1 py-1 border-r border-slate-200">
                            <select
                              value={row.branchID}
                              disabled={!isHOUser}
                              onChange={(e) =>
                                setDisbRows((prev) =>
                                  prev.map((x) =>
                                    x.rowKey === row.rowKey ? { ...x, branchID: Number(e.target.value), invalidBranchCode: undefined } : x
                                  )
                                )
                              }
                              className="w-full h-7 px-1 border border-slate-300 rounded bg-white text-[11px]"
                            >
                              {branches.map((b: any) => (
                                <option key={b.branchID} value={b.branchID}>
                                  {b.branchCode ? `${b.branchCode}-` : ''}{b.branchName}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1 py-1 border-r border-slate-200">
                            <CustomerSearchSelect
                              customers={customers as CustomerOption[]}
                              value={row.customerID || ''}
                              onChange={(val) =>
                                setDisbRows((prev) =>
                                  prev.map((x) => (x.rowKey === row.rowKey ? { ...x, customerID: val ? Number(val) : 0 } : x))
                                )
                              }
                              placeholder={row.rawCustomerHint ? `शोधा: ${row.rawCustomerHint}` : 'कर्जदार निवडा'}
                              controlHeight={28}
                            />
                          </td>
                          <td className="px-1 py-1 border-r border-slate-200">
                            <select
                              value={row.loanRateID}
                              onChange={(e) =>
                                setDisbRows((prev) =>
                                  prev.map((x) => (x.rowKey === row.rowKey ? { ...x, loanRateID: Number(e.target.value) } : x))
                                )
                              }
                              className="w-full h-7 px-1 border border-slate-300 rounded bg-white text-[11px]"
                            >
                              <option value={0}>-- योजना निवडा --</option>
                              {loanRates.map((lr: any) => (
                                <option key={lr.loanRateID} value={lr.loanRateID}>
                                  {lr.loanType} ({lr.interestRate}%)
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1 py-1 border-r border-slate-200">
                            <input
                              type="text"
                              value={row.legacyLoanAccountNo}
                              onChange={(e) =>
                                setDisbRows((prev) =>
                                  prev.map((x) => (x.rowKey === row.rowKey ? { ...x, legacyLoanAccountNo: e.target.value } : x))
                                )
                              }
                              className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono"
                            />
                          </td>
                          <td className="px-1 py-1 border-r border-slate-200">
                            <input
                              type="date"
                              value={row.disbursementDate}
                              onChange={(e) =>
                                setDisbRows((prev) =>
                                  prev.map((x) => (x.rowKey === row.rowKey ? { ...x, disbursementDate: e.target.value } : x))
                                )
                              }
                              className="w-full h-7 px-1 border border-slate-300 rounded font-mono"
                            />
                          </td>
                          <td className="px-1 py-1 border-r border-slate-200">
                            <input
                              type="number"
                              value={row.disbursementAmount}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value) || 0;
                                setDisbRows((prev) =>
                                  prev.map((x) =>
                                    x.rowKey === row.rowKey
                                      ? { ...x, disbursementAmount: val, sanctionedAmount: val, netAmountPaid: Math.max(0, val - totDed) }
                                      : x
                                  )
                                );
                              }}
                              className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono font-bold text-right"
                            />
                          </td>
                          <td className="px-2 py-1 border-r border-slate-200 text-right font-mono text-slate-600">
                            ₹{totDed.toLocaleString('en-IN')}
                          </td>
                          <td className="px-1 py-1 border-r border-slate-200">
                            <input
                              type="number"
                              value={row.netAmountPaid}
                              onChange={(e) =>
                                setDisbRows((prev) =>
                                  prev.map((x) => (x.rowKey === row.rowKey ? { ...x, netAmountPaid: parseFloat(e.target.value) || 0 } : x))
                                )
                              }
                              className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono font-bold text-right"
                            />
                          </td>
                          <td className="px-1 py-1 border-r border-slate-200">
                            <select
                              value={row.paymentMode}
                              onChange={(e) =>
                                setDisbRows((prev) =>
                                  prev.map((x) => (x.rowKey === row.rowKey ? { ...x, paymentMode: e.target.value as any } : x))
                                )
                              }
                              className="w-full h-7 px-1 border border-slate-300 rounded bg-white"
                            >
                              <option value="Cash">रोख (Cash)</option>
                              <option value="Bank">बँक (Bank)</option>
                              <option value="Saving Transfer">बचत वर्ग (Saving)</option>
                            </select>
                          </td>
                          <td className="px-1 py-1 border-r border-slate-200">
                            {row.paymentMode === 'Bank' ? (
                              <select
                                value={row.bankAccountLedgerID}
                                onChange={(e) =>
                                  setDisbRows((prev) =>
                                    prev.map((x) => (x.rowKey === row.rowKey ? { ...x, bankAccountLedgerID: Number(e.target.value) } : x))
                                  )
                                }
                                className="w-full h-7 px-1 border border-slate-300 rounded bg-white text-[10.5px]"
                              >
                                <option value={0}>-- बँक लेजर --</option>
                                {bankLedgers.map((bl: any) => (
                                  <option key={bl.ledgerID} value={bl.ledgerID}>
                                    {bl.ledgerName}
                                  </option>
                                ))}
                              </select>
                            ) : row.paymentMode === 'Saving Transfer' ? (
                              <input
                                type="text"
                                placeholder="बचत खाते क्र."
                                value={row.transferToSavingAccountNo}
                                onChange={(e) =>
                                  setDisbRows((prev) =>
                                    prev.map((x) => (x.rowKey === row.rowKey ? { ...x, transferToSavingAccountNo: e.target.value } : x))
                                  )
                                }
                                className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono"
                              />
                            ) : (
                              <span className="text-slate-400 px-1.5">रोख खाते</span>
                            )}
                          </td>
                          <td className="px-1 py-1 text-center">
                            <button
                              type="button"
                              onClick={() => setDisbRows((prev) => prev.filter((x) => x.rowKey !== row.rowKey))}
                              className="p-1 text-rose-600 hover:bg-rose-100 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )
        ) : validatedCollRows.length === 0 ? (
          <div className="p-10 text-center text-slate-500">
            <FileSpreadsheet className="w-10 h-10 text-amber-400 mx-auto mb-2" />
            <div className="font-bold text-slate-700">
              {activeMonth?.label || 'निवडलेल्या महिन्याची'} कर्ज वसुली एक्सेल अपलोड करा
            </div>
            <div className="text-[11px] mt-1">
              ३१/०३ ओपनिंग कर्जे व ०१/०४ नंतरच्या नवीन कर्जांवरील निवडलेल्या महिन्यातील वसुली पावत्या तारखेच्या क्रमाने पोस्ट होतील.
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[430px]">
            <table className="w-full border-collapse text-[11px]">
              <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 z-10 font-bold">
                <tr>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 w-8">#</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 w-12">स्थिती</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[115px]">शाखा</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[220px]">कर्ज खाते *</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[115px]">वसुली दि. *</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[95px]">पावती क्र. *</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[95px] text-right">एकूण वसूल *</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[90px] text-right">मुद्दल *</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[85px] text-right">चालू व्याज *</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[85px] text-right">येणे व्याज</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[80px] text-right">दंडव्याज</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[110px]">पेमेंट मोड</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[140px]">बँक लेजर / बचत क्र.</th>
                  <th className="px-2 py-1.5 w-9 text-center">हटवा</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {validatedCollRows
                  .filter((r) => (filterTab === 'VALID' ? r.isValid : filterTab === 'INVALID' ? !r.isValid : true))
                  .map((row, idx) => (
                    <tr key={row.rowKey} className={row.isValid ? 'bg-white hover:bg-amber-50/40' : 'bg-rose-50/70'}>
                      <td className="px-2 py-1 text-center font-mono border-r border-slate-200">{idx + 1}</td>
                      <td className="px-1.5 py-1 text-center border-r border-slate-200">
                        {row.isValid ? (
                          <CheckCircle className="w-4 h-4 text-emerald-600 mx-auto" />
                        ) : (
                          <div className="group relative inline-block cursor-help">
                            <XCircle className="w-4 h-4 text-rose-600 mx-auto" />
                            <div className="hidden group-hover:block absolute left-6 top-0 z-50 w-64 p-2 bg-slate-900 text-white text-[10px] rounded shadow-lg text-left">
                              {row.errors.map((e, i) => (
                                <div key={i}>• {e}</div>
                              ))}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <select
                          value={row.branchID}
                          disabled={!isHOUser}
                          onChange={(e) =>
                            setCollRows((prev) =>
                              prev.map((x) =>
                                x.rowKey === row.rowKey ? { ...x, branchID: Number(e.target.value), invalidBranchCode: undefined } : x
                              )
                            )
                          }
                          className="w-full h-7 px-1 border border-slate-300 rounded bg-white text-[11px]"
                        >
                          {branches.map((b: any) => (
                            <option key={b.branchID} value={b.branchID}>
                              {b.branchCode ? `${b.branchCode}-` : ''}{b.branchName}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <select
                          value={row.loanAccountID}
                          onChange={(e) =>
                            setCollRows((prev) =>
                              prev.map((x) => (x.rowKey === row.rowKey ? { ...x, loanAccountID: Number(e.target.value) } : x))
                            )
                          }
                          className="w-full h-7 px-1 border border-slate-300 rounded bg-white text-[10.5px]"
                        >
                          <option value={0}>{row.rawLoanHint ? `-- सापडले नाही (${row.rawLoanHint}) --` : '-- कर्ज खाते निवडा --'}</option>
                          {loanAccounts.map((la: any) => (
                            <option key={la.loanAccountID} value={la.loanAccountID}>
                              {la.legacyAccountNumber ? `[जुने: ${la.legacyAccountNumber}] ` : ''}
                              {la.loanAccountNo} — बाकी ₹{Number(la.principalBalance || 0).toLocaleString('en-IN')}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <input
                          type="date"
                          value={row.collectionDate}
                          onChange={(e) =>
                            setCollRows((prev) =>
                              prev.map((x) => (x.rowKey === row.rowKey ? { ...x, collectionDate: e.target.value } : x))
                            )
                          }
                          className="w-full h-7 px-1 border border-slate-300 rounded font-mono"
                        />
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <input
                          type="text"
                          value={row.receiptNo}
                          onChange={(e) =>
                            setCollRows((prev) => prev.map((x) => (x.rowKey === row.rowKey ? { ...x, receiptNo: e.target.value } : x)))
                          }
                          className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono"
                        />
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <input
                          type="number"
                          value={row.totalAmountReceived}
                          onChange={(e) =>
                            setCollRows((prev) =>
                              prev.map((x) => (x.rowKey === row.rowKey ? { ...x, totalAmountReceived: parseFloat(e.target.value) || 0 } : x))
                            )
                          }
                          className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono font-bold text-right"
                        />
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <input
                          type="number"
                          value={row.principalCollected}
                          onChange={(e) =>
                            setCollRows((prev) =>
                              prev.map((x) => (x.rowKey === row.rowKey ? { ...x, principalCollected: parseFloat(e.target.value) || 0 } : x))
                            )
                          }
                          className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono text-right"
                        />
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <input
                          type="number"
                          value={row.interestCollected}
                          onChange={(e) =>
                            setCollRows((prev) =>
                              prev.map((x) => (x.rowKey === row.rowKey ? { ...x, interestCollected: parseFloat(e.target.value) || 0 } : x))
                            )
                          }
                          className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono text-right"
                        />
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <input
                          type="number"
                          value={row.receivableInterestCollected}
                          onChange={(e) =>
                            setCollRows((prev) =>
                              prev.map((x) =>
                                x.rowKey === row.rowKey ? { ...x, receivableInterestCollected: parseFloat(e.target.value) || 0 } : x
                              )
                            )
                          }
                          className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono text-right"
                        />
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <input
                          type="number"
                          value={row.penaltyInterestCollected}
                          onChange={(e) =>
                            setCollRows((prev) =>
                              prev.map((x) =>
                                x.rowKey === row.rowKey ? { ...x, penaltyInterestCollected: parseFloat(e.target.value) || 0 } : x
                              )
                            )
                          }
                          className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono text-right"
                        />
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        <select
                          value={row.paymentMode}
                          onChange={(e) =>
                            setCollRows((prev) =>
                              prev.map((x) => (x.rowKey === row.rowKey ? { ...x, paymentMode: e.target.value as any } : x))
                            )
                          }
                          className="w-full h-7 px-1 border border-slate-300 rounded bg-white"
                        >
                          <option value="Cash">रोख (Cash)</option>
                          <option value="Bank">बँक (Bank)</option>
                          <option value="Saving Transfer">बचत वर्ग (Saving)</option>
                        </select>
                      </td>
                      <td className="px-1 py-1 border-r border-slate-200">
                        {row.paymentMode === 'Bank' ? (
                          <select
                            value={row.bankAccountLedgerID}
                            onChange={(e) =>
                              setCollRows((prev) =>
                                prev.map((x) => (x.rowKey === row.rowKey ? { ...x, bankAccountLedgerID: Number(e.target.value) } : x))
                              )
                            }
                            className="w-full h-7 px-1 border border-slate-300 rounded bg-white text-[10.5px]"
                          >
                            <option value={0}>-- बँक लेजर --</option>
                            {bankLedgers.map((bl: any) => (
                              <option key={bl.ledgerID} value={bl.ledgerID}>
                                {bl.ledgerName}
                              </option>
                            ))}
                          </select>
                        ) : row.paymentMode === 'Saving Transfer' ? (
                          <input
                            type="text"
                            placeholder="बचत खाते क्र."
                            value={row.transferFromSavingAccountNo}
                            onChange={(e) =>
                              setCollRows((prev) =>
                                prev.map((x) => (x.rowKey === row.rowKey ? { ...x, transferFromSavingAccountNo: e.target.value } : x))
                              )
                            }
                            className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono"
                          />
                        ) : (
                          <span className="text-slate-400 px-1.5">रोख खाते</span>
                        )}
                      </td>
                      <td className="px-1 py-1 text-center">
                        <button
                          type="button"
                          onClick={() => setCollRows((prev) => prev.filter((x) => x.rowKey !== row.rowKey))}
                          className="p-1 text-rose-600 hover:bg-rose-100 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}

        {activeValidated.length > 0 && (
          <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-slate-700">
              वैध नोंदी: <span className="text-emerald-700">{validCount}</span> | त्रुटी:{' '}
              <span className="text-rose-600">{invalidCount}</span> | एकूण वैध रक्कम:{' '}
              <span className="font-mono text-[#5A1A14]">
                ₹
                {(mode === 'disbursement'
                  ? validatedDisbRows.filter((r) => r.isValid).reduce((s, r) => s + r.disbursementAmount, 0)
                  : validatedCollRows.filter((r) => r.isValid).reduce((s, r) => s + r.totalAmountReceived, 0)
                ).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => (mode === 'disbursement' ? setDisbRows([]) : setCollRows([]))}
                disabled={saving}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded font-bold cursor-pointer"
              >
                ग्रिड साफ करा
              </button>
              <button
                type="button"
                onClick={handleSaveMonthlyData}
                disabled={saving || validCount === 0}
                className="px-4 py-1.5 bg-[#5A1A14] hover:bg-[#7C2418] text-white rounded font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {saving
                    ? 'जतन होत आहे...'
                    : `${activeMonth?.label || ''} वैध नोंदी जतन करा (${validCount})`}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default DataImportMaster;
