import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import Select from 'react-select';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import { formatDisplayDate, SansthaDetails } from './common/CbsReportLayout';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  buildCleanAddressLine,
  formatDateDmy,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface LoanLedgerReportProps {
  onClose?: () => void;
}

interface LoanLedgerGuarantorDto {
  name: string;
  cifNo?: string | null;
  mobileNo?: string | null;
}

interface LoanLedgerDepositCollateralDto {
  collateralID: number;
  collateralType: string;
  depositTypeLabel: string;
  schemeName: string;
  depositAccountID: number;
  depositAccountNo: string;
  legacyDepositAccountNo?: string | null;
  holderName: string;
  openingDate?: string | null;
  maturityDate?: string | null;
  interestRate: number;
  depositAmount: number;
  currentBalance: number;
  maturityAmount?: number | null;
  lienAmount: number;
  lienStatus: string;
  depositStatus: string;
}

interface LoanLedgerTransactionDto {
  date: string;
  receiptNo: string;
  voucherNo?: string;
  passingStatus?: string;
  particulars: string;
  isOpeningRow?: boolean;
  loanDisbursement: number;
  principalDeposit: number;
  interest: number;
  penalInterest: number;
  receivableInterest: number;
  recoveryCharges: number;
  otherFees?: number;
  otherFeesDetails?: string;
  total: number;
  days: number;
  balance: number;
}

interface OpeningBalanceScheduleDto {
  no: number;
  date: string;
  principal: number;
  interest: number;
  total: number;
  balance: number;
  openingBalance?: number;
  closingBalance?: number;
  days?: number;
  interestRate?: number;
}

interface LoanLedgerReportDto {
  sansthaInfo?: SansthaDetails & { sansthaAddress?: string };
  branchName?: string;
  loanType: string;
  loanAccountNo: string;
  legacyAccountNumber?: string | null;
  status: string;
  sanctionedAmount: number;
  principalBalance?: number;
  purePrincipalBalance?: number;
  capitalizedInterestAmount?: number;
  capitalizedRecoveryCharges?: number;
  unpaidRecoveryExpenses?: number;
  receivableInterestBalance?: number;
  openingBalanceDate?: string | null;
  interestFromDate?: string | null;
  interestToDate?: string | null;
  interestDaysToDate?: number;
  calculatedInterestToDate?: number;
  totalPayableAsOfToDate?: number;
  memberName: string;
  mobileNo?: string;
  legacyCustomerNo?: string | null;
  interestRate: number;
  disbursementDate: string | null;
  installmentAmount: number;
  installmentFrequency?: string;
  interestCalculationMethod?: string | null;
  loanInstallmentType?: string | null;
  aadhaarNo: string;
  panNo: string;
  cifNo: string;
  maturityDate: string | null;
  durationMonths: number;
  overdueInstallmentCount: number;
  overduePrincipal?: number;
  overdueSinceDate?: string | null;
  overdueAmount: number;
  openingPrincipalBalance?: number;
  collateralCategory?: string | null;
  securityDetails?: string | null;
  securityValue?: number;
  isDepositBackedLoan?: boolean;
  guarantors: LoanLedgerGuarantorDto[];
  depositCollaterals?: LoanLedgerDepositCollateralDto[];
  transactions: LoanLedgerTransactionDto[];
  installmentChart: OpeningBalanceScheduleDto[];
}

interface LoanRate {
  loanRateID: number;
  loanType: string;
  shortName?: string;
}

interface LoanAccountItem {
  loanAccountID: number;
  loanAccountNo: string;
  legacyAccountNumber?: string | null;
  loanRateID: number;
  memberID?: number;
  customerID?: number;
  member?: {
    firstName: string;
    lastName: string;
    memberCode?: string;
  };
  customer?: {
    firstName: string;
    middleName?: string;
    lastName: string;
    cifNo?: string;
    legacyCustomerNo?: string;
  };
}

const fmtCurrency = (num: number | null | undefined): string => {
  const val = Number(num || 0);
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
};

const fmtCellAmount = (num: number | null | undefined): string => {
  if (num === null || num === undefined || isNaN(num) || Number(num) === 0) return '-';
  return fmtCurrency(num);
};

const formatParticularsMarathi = (raw: string): string => {
  if (!raw) return '-';
  const trimmed = raw.trim();
  if (trimmed === 'Opening Balance') return 'आरंभीची शिल्लक (Op.Bal)';
  if (trimmed.includes('मागील शिल्लक') || trimmed === 'Previous Balance') return 'मागील शिल्लक (Op.Bal)';
  if (trimmed === 'Loan Disbursement') return 'कर्ज वाटप (Disbursement)';
  if (trimmed === 'Loan Collection') return 'कर्ज हप्ता / वसुली जमा';
  if (trimmed.startsWith('Loan Collection (')) return trimmed.replace('Loan Collection', 'कर्ज हप्ता / वसुली जमा');
  return trimmed;
};

const formatLienStatusMarathi = (status?: string | null): string => {
  const s = (status || '').trim().toLowerCase();
  if (s === 'released') return 'बोजा मुक्त';
  if (s === 'invoked') return 'वसुलीत वर्ग';
  if (s === 'lienmarked' || s === 'pledged') return 'तारण सक्रिय';
  return status || 'तारण सक्रिय';
};

const formatLoanStatusMarathi = (status?: string | null): string => {
  const s = (status || '').trim().toLowerCase();
  if (s === 'active') return 'सुरू';
  if (s === 'closed') return 'बंद';
  if (s === 'npa') return 'थकीत / NPA';
  return status || '-';
};

const getLocalIsoDate = (baseDate: Date = new Date()): string => {
  const y = baseDate.getFullYear();
  const m = String(baseDate.getMonth() + 1).padStart(2, '0');
  const d = String(baseDate.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const resolveIsoDateOnly = (raw?: string | null): string | null => {
  if (!raw) return null;
  const cleaned = raw.trim().split('T')[0];
  return /^\d{4}-\d{2}-\d{2}$/.test(cleaned) ? cleaned : null;
};

const compactSelectStyles = {
  control: (base: any) => ({
    ...base,
    minHeight: '24px',
    height: '24px',
    fontSize: '11px',
    backgroundColor: '#ffffff',
    borderColor: 'rgba(255,255,255,0.5)',
    color: '#0f172a',
    boxShadow: 'none'
  }),
  singleValue: (base: any) => ({
    ...base,
    color: '#0f172a',
    fontWeight: 600
  }),
  placeholder: (base: any) => ({
    ...base,
    color: '#64748b'
  }),
  valueContainer: (base: any) => ({
    ...base,
    padding: '0 4px'
  }),
  input: (base: any) => ({
    ...base,
    margin: 0,
    padding: 0,
    color: '#0f172a'
  }),
  dropdownIndicator: (base: any) => ({
    ...base,
    padding: '1px',
    color: '#475569'
  }),
  clearIndicator: (base: any) => ({
    ...base,
    padding: '1px',
    color: '#475569'
  }),
  option: (base: any, state: any) => ({
    ...base,
    fontSize: '11px',
    padding: '4px 8px',
    color: state.isSelected ? '#ffffff' : '#0f172a',
    backgroundColor: state.isSelected ? '#1e293b' : state.isFocused ? '#f1f5f9' : '#ffffff'
  }),
  menuPortal: (base: any) => ({
    ...base,
    zIndex: 9999
  })
};

const LoanLedgerReport: React.FC<LoanLedgerReportProps> = ({ onClose }) => {
  const { user, globalBranchId } = useAuth();
  const effectiveBranchId = getEffectiveBranchId(user, globalBranchId);

  const [loanRates, setLoanRates] = useState<LoanRate[]>([]);
  const [allLoanAccounts, setAllLoanAccounts] = useState<LoanAccountItem[]>([]);
  const [selectedLoanRate, setSelectedLoanRate] = useState<any>(null);
  const [selectedLoanAccount, setSelectedLoanAccount] = useState<any>(null);

  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [showInstallmentChart, setShowInstallmentChart] = useState<boolean>(false);
  const [signatureTier, setSignatureTier] = useState<'3-tier' | '4-tier'>('3-tier');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-landscape');

  const [reportData, setReportData] = useState<LoanLedgerReportDto | null>(null);
  const [reportList, setReportList] = useState<LoanLedgerReportDto[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('LoanLedger.pdf');
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const isConsolidatedMode = selectedLoanRate?.value === 'CONSOLIDATED';

  const getCustomerKey = (la: LoanAccountItem): string => {
    if (la.customerID && la.customerID > 0) return `CUST_${la.customerID}`;
    if (la.customer?.cifNo) return `CIF_${la.customer.cifNo.trim()}`;
    if (la.memberID && la.memberID > 0) return `MEM_${la.memberID}`;
    const name = la.customer
      ? `${la.customer.firstName || ''} ${la.customer.middleName || ''} ${la.customer.lastName || ''}`.replace(/\s+/g, ' ').trim()
      : `${la.member?.firstName || ''} ${la.member?.lastName || ''}`.replace(/\s+/g, ' ').trim();
    return `NAME_${name}`;
  };

  const buildAccountOption = (la: LoanAccountItem) => {
    const name = la.customer
      ? `${la.customer.firstName || ''} ${la.customer.middleName ? la.customer.middleName + ' ' : ''}${la.customer.lastName || ''}`.trim()
      : `${la.member?.firstName || ''} ${la.member?.lastName || ''}`.trim();
    const code = la.customer?.cifNo
      ? `(CIF: ${la.customer.cifNo})`
      : la.member?.memberCode
      ? `(सभासद: ${la.member.memberCode})`
      : '';
    const legBadge = la.legacyAccountNumber ? ` (जुना: ${la.legacyAccountNumber})` : '';
    return {
      value: la.loanAccountID,
      loanRateID: la.loanRateID,
      customerKey: getCustomerKey(la),
      label: `${la.loanAccountNo}${legBadge} - ${name} ${code}`.trim()
    };
  };

  const buildConsolidatedCustomerOptions = (accounts: LoanAccountItem[]) => {
    const groups = new Map<string, LoanAccountItem[]>();
    accounts.forEach((la) => {
      const key = getCustomerKey(la);
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key)!.push(la);
    });

    const opts: any[] = [];
    groups.forEach((loans, key) => {
      const sortedLoans = [...loans].sort((a, b) => {
        const legA = parseInt((a.legacyAccountNumber || '').replace(/\D/g, ''), 10);
        const legB = parseInt((b.legacyAccountNumber || '').replace(/\D/g, ''), 10);
        if (!isNaN(legA) && !isNaN(legB) && legA !== legB) return legA - legB;
        return a.loanAccountID - b.loanAccountID;
      });
      const sample = sortedLoans[0];
      const name = sample.customer
        ? `${sample.customer.firstName || ''} ${sample.customer.middleName ? sample.customer.middleName + ' ' : ''}${sample.customer.lastName || ''}`.trim()
        : `${sample.member?.firstName || ''} ${sample.member?.lastName || ''}`.trim();
      const code = sample.customer?.cifNo
        ? `(CIF: ${sample.customer.cifNo})`
        : sample.member?.memberCode
        ? `(सभासद: ${sample.member.memberCode})`
        : '';
      const legacyNos = sortedLoans
        .map((l) => (l.legacyAccountNumber || '').trim())
        .filter(Boolean)
        .join(', ');
      const newNos = sortedLoans.map((l) => l.loanAccountNo).join(', ');
      const legacyPart = legacyNos ? ` | जुना: ${legacyNos}` : '';
      opts.push({
        value: sample.loanAccountID,
        customerKey: key,
        loanAccountIds: sortedLoans.map((l) => l.loanAccountID),
        searchNos: `${legacyNos} ${newNos}`,
        label: `${name} ${code} — [एकूण ${sortedLoans.length} कर्जे${legacyPart}]`.trim()
      });
    });
    return opts;
  };

  useEffect(() => {
    const bizDateIso = resolveIsoDateOnly(user?.businessDate) || getLocalIsoDate();
    const [bYear, bMonth] = bizDateIso.split('-').map((x) => parseInt(x, 10));
    const fyStartYear = bMonth >= 4 ? bYear : bYear - 1;
    const defaultFrom = `${fyStartYear}-04-01`;
    const defaultTo = bizDateIso;

    setFromDate((prev) => prev || defaultFrom);
    setToDate((prev) => prev || defaultTo);

    const loadInitialMasterData = async () => {
      try {
        const accountParams: Record<string, any> = { lightweight: true, ignoreSessionCutoff: true };
        if (effectiveBranchId && effectiveBranchId > 0) {
          accountParams.branchId = effectiveBranchId;
        }

        const [ratesRes, accountsRes, fyRes] = await Promise.all([
          axios.get('/api/LoanRates').catch(() => ({ data: [] })),
          axios.get('/api/LoanAccounts', { params: accountParams }).catch(() => ({ data: [] })),
          axios.get('/api/FinancialYears').catch(() => ({ data: [] }))
        ]);

        const ratesData: LoanRate[] = Array.isArray(ratesRes.data) ? ratesRes.data : [];
        const accData: LoanAccountItem[] = Array.isArray(accountsRes.data) ? accountsRes.data : [];
        const fyData: any[] = Array.isArray(fyRes.data) ? fyRes.data : [];

        setLoanRates(ratesData);
        setAllLoanAccounts(accData);

        let effectiveFrom = defaultFrom;
        const matchedFy =
          fyData.find((f: any) => user?.financialYearID && Number(f.financialYearID) === Number(user.financialYearID) && f.startDate) ||
          fyData.find((f: any) => f.isActive && f.startDate);
        if (matchedFy?.startDate) {
          const fyStartIso = resolveIsoDateOnly(matchedFy.startDate);
          if (fyStartIso) {
            effectiveFrom = fyStartIso;
            setFromDate((prev) => prev || effectiveFrom);
          }
        }

        // URL Query Auto-Selection (Member 360 / Context Menu integration)
        const params = new URLSearchParams(window.location.search);
        const loanAccountIdStr = params.get('loanAccountId');
        const customerIdStr = params.get('customerId');
        const memberIdStr = params.get('memberId');

        if (loanAccountIdStr || customerIdStr || memberIdStr) {
          const accId = loanAccountIdStr ? parseInt(loanAccountIdStr, 10) : null;
          const cId = customerIdStr ? parseInt(customerIdStr, 10) : null;
          const mId = memberIdStr ? parseInt(memberIdStr, 10) : null;

          const matchedAcc = accData.find(
            (a) =>
              (accId && a.loanAccountID === accId) ||
              (cId && a.customerID === cId) ||
              (mId && a.memberID === mId)
          );

          if (matchedAcc) {
            const matchedRate = ratesData.find((r) => r.loanRateID === matchedAcc.loanRateID);
            if (matchedRate) {
              setSelectedLoanRate({
                value: matchedRate.loanRateID,
                label: matchedRate.shortName || matchedRate.loanType
              });
            }
            const accOpt = buildAccountOption(matchedAcc);
            setSelectedLoanAccount(accOpt);
            await fetchReportById(matchedAcc.loanAccountID, effectiveFrom, defaultTo);
          }
        }
      } catch (err) {
        console.error('Error initializing LoanLedgerReport:', err);
      }
    };

    loadInitialMasterData();
  }, [effectiveBranchId, user?.businessDate, user?.financialYearID]);

  const loanRateOptions = useMemo(
    () => [
      {
        value: 'CONSOLIDATED',
        label: 'एकत्रित (सर्व कर्जे)'
      },
      ...loanRates.map((lr) => ({
        value: lr.loanRateID,
        label: lr.shortName || lr.loanType
      }))
    ],
    [loanRates]
  );

  const loanAccountOptions = useMemo(() => {
    if (selectedLoanRate?.value === 'CONSOLIDATED') {
      return buildConsolidatedCustomerOptions(allLoanAccounts);
    }
    const filtered = selectedLoanRate?.value
      ? allLoanAccounts.filter((la) => la.loanRateID === Number(selectedLoanRate.value))
      : allLoanAccounts;
    return filtered.map(buildAccountOption);
  }, [allLoanAccounts, selectedLoanRate]);

  const handleLoanRateChange = (val: any) => {
    setSelectedLoanRate(val);
    if (val?.value === 'CONSOLIDATED') {
      if (selectedLoanAccount) {
        const consolidatedOpts = buildConsolidatedCustomerOptions(allLoanAccounts);
        const targetKey =
          selectedLoanAccount.customerKey ||
          (() => {
            const found = allLoanAccounts.find((a) => a.loanAccountID === Number(selectedLoanAccount.value));
            return found ? getCustomerKey(found) : null;
          })();
        const matchedOpt = targetKey ? consolidatedOpts.find((o) => o.customerKey === targetKey) : null;
        setSelectedLoanAccount(matchedOpt || null);
      }
      return;
    }
    if (val?.value && selectedLoanAccount) {
      if (selectedLoanAccount.loanAccountIds) {
        const firstInScheme = allLoanAccounts.find(
          (a) =>
            selectedLoanAccount.loanAccountIds.includes(a.loanAccountID) &&
            a.loanRateID === Number(val.value)
        );
        setSelectedLoanAccount(firstInScheme ? buildAccountOption(firstInScheme) : null);
      } else if (selectedLoanAccount.loanRateID && selectedLoanAccount.loanRateID !== Number(val.value)) {
        setSelectedLoanAccount(null);
      }
    }
  };

  const handleLoanAccountChange = (val: any) => {
    setSelectedLoanAccount(val);
    if (selectedLoanRate?.value === 'CONSOLIDATED') {
      return;
    }
    if (val?.loanRateID && (!selectedLoanRate || Number(selectedLoanRate.value) !== val.loanRateID)) {
      const matchedRate = loanRates.find((r) => r.loanRateID === val.loanRateID);
      if (matchedRate) {
        setSelectedLoanRate({
          value: matchedRate.loanRateID,
          label: matchedRate.shortName || matchedRate.loanType
        });
      }
    }
  };

  const fetchReportById = async (accountId: number, fDate: string, tDate: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await axios.get<LoanLedgerReportDto>('/api/Reports/LoanLedger', {
        params: {
          loanAccountId: accountId,
          fromDate: fDate,
          toDate: tDate
        }
      });
      setReportData(res.data);
      setReportList(res.data ? [res.data] : []);
    } catch (err: any) {
      console.error('Error fetching Loan Ledger report:', err);
      const msg =
        typeof err?.response?.data === 'string'
          ? err.response.data
          : 'कर्ज खतावणी अहवाल लोड करण्यास त्रुटी आली.';
      setError(msg);
      setReportData(null);
      setReportList([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchConsolidatedReports = async (accountIds: number[], fDate: string, tDate: string) => {
    setLoading(true);
    setError('');
    try {
      const responses = await Promise.all(
        accountIds.map((id) =>
          axios
            .get<LoanLedgerReportDto>('/api/Reports/LoanLedger', {
              params: {
                loanAccountId: id,
                fromDate: fDate,
                toDate: tDate
              }
            })
            .then((r) => r.data)
            .catch(() => null)
        )
      );
      const validReports = responses.filter((r): r is LoanLedgerReportDto => Boolean(r));
      if (validReports.length === 0) {
        setError('निवडलेल्या खातेदाराचा कर्ज खतावणी अहवाल आढळला नाही.');
        setReportData(null);
        setReportList([]);
      } else {
        setReportList(validReports);
        setReportData(validReports[0]);
      }
    } catch (err: any) {
      console.error('Error fetching consolidated Loan Ledger reports:', err);
      setError('एकत्रित कर्ज खतावणी अहवाल लोड करण्यास त्रुटी आली.');
      setReportData(null);
      setReportList([]);
    } finally {
      setLoading(false);
    }
  };

  const handleFetchReport = async () => {
    if (!selectedLoanAccount?.value || !fromDate || !toDate) {
      alert('कृपया कर्ज खाते आणि वैध कालावधी (पासून - पर्यंत) निवडा.');
      return;
    }
    if (isConsolidatedMode) {
      let targetIds: number[] = Array.isArray(selectedLoanAccount.loanAccountIds)
        ? selectedLoanAccount.loanAccountIds
        : [];
      if (targetIds.length === 0) {
        const selectedAcc = allLoanAccounts.find((a) => a.loanAccountID === Number(selectedLoanAccount.value));
        if (selectedAcc) {
          const cKey = getCustomerKey(selectedAcc);
          targetIds = allLoanAccounts
            .filter((a) => getCustomerKey(a) === cKey)
            .sort((a, b) => a.loanAccountID - b.loanAccountID)
            .map((a) => a.loanAccountID);
        } else {
          targetIds = [Number(selectedLoanAccount.value)];
        }
      }
      await fetchConsolidatedReports(targetIds, fromDate, toDate);
    } else {
      await fetchReportById(Number(selectedLoanAccount.value), fromDate, toDate);
    }
  };

  const isOpeningBalanceRow = (t: LoanLedgerTransactionDto): boolean => {
    if (t.isOpeningRow) return true;
    const p = (t.particulars || '').trim();
    return p === 'Opening Balance' || p.includes('मागील शिल्लक') || p.includes('ची बाकी');
  };

  const getEffectiveRowDisbursement = (t: LoanLedgerTransactionDto, _item: LoanLedgerReportDto | null): number => {
    if (isOpeningBalanceRow(t)) return 0;
    return t.loanDisbursement || 0;
  };

  const getEffectiveRowDate = (t: LoanLedgerTransactionDto, _item: LoanLedgerReportDto | null): string => {
    return t.date;
  };

  const getEffectiveRowParticulars = (t: LoanLedgerTransactionDto, item: LoanLedgerReportDto | null): string => {
    const p = (t.particulars || '').trim();
    if (p.includes('ची बाकी')) return p.replace(/(\d{2})-(\d{2})-(\d{4})/g, '$1/$2/$3');
    if (isOpeningBalanceRow(t)) {
      const bakiDateStr = item?.openingBalanceDate || t.date;
      return `${formatDisplayDate(bakiDateStr)} ची बाकी`;
    }
    return formatParticularsMarathi(p);
  };

  const computeLoanTotals = (item: LoanLedgerReportDto | null) => {
    const txs = item?.transactions || [];
    const totalDisbursed = txs.reduce((s, t) => s + getEffectiveRowDisbursement(t, item), 0);
    const totalPrincipalCr = txs.reduce((s, t) => s + (t.principalDeposit || 0), 0);
    const totalInterest = txs.reduce((s, t) => s + (t.interest || 0), 0);
    const totalPenal = txs.reduce((s, t) => s + (t.penalInterest || 0), 0);
    const totalReceivable = txs.reduce((s, t) => s + (t.receivableInterest || 0), 0);
    const totalCharges = txs.reduce((s, t) => s + (t.recoveryCharges || 0), 0);
    const totalOtherFees = txs.reduce((s, t) => s + (t.otherFees || 0), 0);
    const totalReceived = txs.reduce((s, t) => s + (t.total || 0), 0);
    const closingBalance =
      txs.length > 0 ? txs[txs.length - 1].balance : item?.principalBalance || 0;

    const collaterals = item?.depositCollaterals || [];
    const totalCollateralBalance = collaterals.reduce(
      (s, c) => s + (c.currentBalance > 0 ? c.currentBalance : c.depositAmount || 0),
      0
    );
    const totalCollateralLien = collaterals.reduce((s, c) => s + (c.lienAmount || 0), 0);

    return {
      totalDisbursed,
      totalPrincipalCr,
      totalInterest,
      totalPenal,
      totalReceivable,
      totalCharges,
      totalOtherFees,
      totalReceived,
      closingBalance,
      totalCollateralBalance,
      totalCollateralLien
    };
  };

  const computeLoanSummaryToDate = (
    item: LoanLedgerReportDto,
    itemTotals: ReturnType<typeof computeLoanTotals>
  ) => {
    const closingPrincipal = itemTotals.closingBalance;
    const sanctioned = item.sanctionedAmount || 0;
    const postedRecoveryCharges = Math.min(closingPrincipal, Math.max(0, item.capitalizedRecoveryCharges || 0));
    const maxNonRecovery = Math.max(0, closingPrincipal - postedRecoveryCharges);

    let purePrincipal =
      item.purePrincipalBalance && item.purePrincipalBalance > 0
        ? item.purePrincipalBalance
        : sanctioned > 0 && maxNonRecovery > sanctioned
        ? sanctioned
        : maxNonRecovery;
    purePrincipal = Math.min(maxNonRecovery, Math.max(0, purePrincipal));

    const postedInterest =
      item.capitalizedInterestAmount && item.capitalizedInterestAmount > 0
        ? Math.min(maxNonRecovery, item.capitalizedInterestAmount)
        : Math.max(0, maxNonRecovery - purePrincipal);

    purePrincipal = Math.max(0, maxNonRecovery - postedInterest);

    // Determine interest start date
    let intFromStr = item.interestFromDate || '';
    if (!intFromStr) {
      const nonOpeningTxs = (item.transactions || []).filter((t) => !isOpeningBalanceRow(t));
      if (nonOpeningTxs.length > 0) {
        intFromStr = nonOpeningTxs[nonOpeningTxs.length - 1].date;
      } else {
        const openingRow = (item.transactions || []).find((t) => isOpeningBalanceRow(t));
        if (openingRow && item.openingBalanceDate) {
          intFromStr = item.openingBalanceDate;
        } else if (openingRow && !openingRow.particulars.includes('ची बाकी')) {
          intFromStr = openingRow.date;
        } else if (postedInterest > 0 && fromDate) {
          const fObj = new Date(fromDate);
          if (!isNaN(fObj.getTime())) {
            fObj.setDate(fObj.getDate() - 1);
            intFromStr = fObj.toISOString().split('T')[0];
          }
        }
        if (!intFromStr) {
          intFromStr = item.disbursementDate || fromDate;
        }
      }
    }

    const intToStr = item.interestToDate || toDate;

    let interestDays = item.interestDaysToDate !== undefined ? item.interestDaysToDate : -1;
    if (interestDays < 0) {
      const d1 = new Date(intFromStr);
      const d2 = new Date(intToStr);
      d1.setHours(0, 0, 0, 0);
      d2.setHours(0, 0, 0, 0);
      interestDays =
        !isNaN(d1.getTime()) && !isNaN(d2.getTime())
          ? Math.max(0, Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24)))
          : 0;
    }

    const calculatedInterest =
      item.calculatedInterestToDate !== undefined && item.interestDaysToDate !== undefined
        ? item.calculatedInterestToDate
        : interestDays > 0 && closingPrincipal > 0
        ? Math.round((closingPrincipal * (item.interestRate || 0) * interestDays) / 36500)
        : 0;

    const receivableInterest = item.receivableInterestBalance || 0;
    const penalInterest = item.overdueAmount || 0;
    const unpaidRecoveryExpenses = item.unpaidRecoveryExpenses || 0;
    const totalPayable =
      closingPrincipal + calculatedInterest + receivableInterest + penalInterest + unpaidRecoveryExpenses;

    return {
      purePrincipal,
      postedInterest,
      postedRecoveryCharges,
      unpaidRecoveryExpenses,
      closingPrincipal,
      intFromStr,
      intToStr,
      interestDays,
      calculatedInterest,
      receivableInterest,
      penalInterest,
      totalPayable
    };
  };

  // Single source of truth for End-of-Report Summary Row (shared by UI + Excel export)
  const buildEndSummaryRow = (
    rep: LoanLedgerReportDto,
    loanTypeCounts: Record<string, number>,
    idx: number
  ) => {
    const t = computeLoanTotals(rep);
    const s = computeLoanSummaryToDate(rep, t);
    const loanAmt = rep.sanctionedAmount || t.totalDisbursed || s.closingPrincipal;
    const loanBaki = s.closingPrincipal;
    const vasulpatra = s.closingPrincipal;
    const thakBaki = Math.max(0, rep.overduePrincipal || 0);
    const yeneVyaj = s.calculatedInterest + s.receivableInterest + s.penalInterest;
    const unpaidExpenses = s.unpaidRecoveryExpenses || 0;
    const ekunYene = loanBaki + yeneVyaj + unpaidExpenses;
    const hasSameTypeSiblings = (loanTypeCounts[(rep.loanType || '').trim()] || 0) > 1;
    const loanTypeLabel = hasSameTypeSiblings
      ? `${rep.loanType} (${rep.legacyAccountNumber || rep.loanAccountNo})`
      : rep.loanType;

    return {
      key: `${rep.loanAccountNo}-${idx}`,
      loanTypeLabel,
      loanAmt,
      loanBaki,
      vasulpatra,
      thakBaki,
      yeneVyaj,
      unpaidExpenses,
      ekunYene,
      thakBakiDate: rep.overdueSinceDate ? formatDisplayDate(rep.overdueSinceDate) : '-',
      intFromStr: s.intFromStr,
      intToStr: s.intToStr,
      interestDays: s.interestDays,
      interestRate: rep.interestRate || 0
    };
  };

  // Computed Ledger Totals for single loan view
  const totals = useMemo(() => computeLoanTotals(reportData), [reportData]);

  const activeReports = useMemo(() => {
    if (reportList.length > 0) return reportList;
    return reportData ? [reportData] : [];
  }, [reportList, reportData]);

  const primaryReport = activeReports[0] || reportData;
  const showMultipleLoanBlocks = isConsolidatedMode || activeReports.length > 1;

  // Live QuestPDF generation effect whenever report data or view options change
  useEffect(() => {
    if (activeReports.length === 0) {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = null;
      }
      setPdfUrl(null);
      return;
    }

    let active = true;
    const renderPdf = async () => {
      setPdfLoading(true);
      setError('');
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const firstReport = activeReports[0];
        const loanTypeCounts = activeReports.reduce<Record<string, number>>((acc, r) => {
          const key = (r.loanType || '').trim();
          acc[key] = (acc[key] || 0) + 1;
          return acc;
        }, {});

        const loansPayload = activeReports.map((item) => {
          const itemTotals = computeLoanTotals(item);
          let runningSrNo = 0;
          const txsPayload = (item.transactions || []).map((t) => {
            const isOpeningRow = isOpeningBalanceRow(t);
            if (!isOpeningRow) runningSrNo += 1;
            return {
              srNoText: isOpeningRow ? '-' : String(runningSrNo),
              dateText: formatDateDmy(getEffectiveRowDate(t, item)),
              receiptNo: t.receiptNo || '-',
              isPending: t.passingStatus === 'Pending',
              particulars: getEffectiveRowParticulars(t, item),
              isOpeningRow,
              disbursement: getEffectiveRowDisbursement(t, item),
              principalDeposit: t.principalDeposit || 0,
              interest: t.interest || 0,
              penalInterest: t.penalInterest || 0,
              receivableInterest: t.receivableInterest || 0,
              recoveryCharges: t.recoveryCharges || 0,
              otherFees: t.otherFees || 0,
              total: t.total || 0,
              days: t.days || 0,
              balance: t.balance || 0
            };
          });

          const collateralsPayload = (item.depositCollaterals || []).map((col) => ({
            depositTypeLabel: col.depositTypeLabel || '-',
            schemeName: col.schemeName || '',
            depositAccountNo: col.depositAccountNo || '-',
            legacyDepositAccountNo: col.legacyDepositAccountNo || '',
            holderName: col.holderName || item.memberName || '-',
            openingDate: col.openingDate || '',
            maturityDate: col.maturityDate || '',
            interestRate: col.interestRate || 0,
            displayBalance: col.currentBalance > 0 ? col.currentBalance : col.depositAmount || 0,
            lienAmount: col.lienAmount || 0,
            lienStatusText: formatLienStatusMarathi(col.lienStatus)
          }));

          const schedulePayload = (item.installmentChart || []).map((h, i) => ({
            no: h.no || i + 1,
            dateText: formatDateDmy(h.date),
            principal: h.principal || 0,
            interest: h.interest || 0,
            total: h.total || 0,
            balance: h.closingBalance ?? h.balance ?? 0
          }));

          const guarantorsText = item.guarantors && item.guarantors.length > 0
            ? item.guarantors.map((g, idx) => `${idx + 1}) ${g.name}`).join('  |  ')
            : 'नोंद नाही';

          return {
            loanType: item.loanType || '-',
            loanAccountNo: item.loanAccountNo || '-',
            legacyAccountNumber: item.legacyAccountNumber || '',
            statusText: formatLoanStatusMarathi(item.status),
            memberName: item.memberName || '-',
            cifNo: item.cifNo || '',
            legacyCustomerNo: item.legacyCustomerNo || '',
            mobileNo: item.mobileNo || '',
            aadhaarNo: item.aadhaarNo || '',
            panNo: item.panNo || '',
            sanctionedAmount: item.sanctionedAmount || 0,
            interestRate: item.interestRate || 0,
            disbursementDate: item.disbursementDate || '',
            maturityDate: item.maturityDate || '',
            durationMonths: item.durationMonths || 0,
            installmentAmount: item.installmentAmount || 0,
            installmentFrequency: item.installmentFrequency || '',
            interestCalculationMethod: item.interestCalculationMethod || '',
            loanInstallmentType: item.loanInstallmentType || '',
            closingBalance: itemTotals.closingBalance,
            capitalizedRecoveryCharges: item.capitalizedRecoveryCharges || 0,
            unpaidRecoveryExpenses: item.unpaidRecoveryExpenses || 0,
            overdueInstallmentCount: item.overdueInstallmentCount || 0,
            overduePrincipal: Math.max(0, item.overduePrincipal || 0),
            overdueAmount: item.overdueAmount || 0,
            guarantorsText,
            securityDetails: item.securityDetails || '',
            isDepositBackedLoan: Boolean(item.isDepositBackedLoan || collateralsPayload.length > 0),
            depositCollaterals: collateralsPayload,
            totalCollateralBalance: itemTotals.totalCollateralBalance,
            totalCollateralLien: itemTotals.totalCollateralLien,
            transactions: txsPayload,
            totalDisbursed: itemTotals.totalDisbursed,
            totalPrincipalCr: itemTotals.totalPrincipalCr,
            totalInterest: itemTotals.totalInterest,
            totalPenal: itemTotals.totalPenal,
            totalReceivable: itemTotals.totalReceivable,
            totalCharges: itemTotals.totalCharges,
            totalOtherFees: itemTotals.totalOtherFees,
            totalReceived: itemTotals.totalReceived,
            installmentChart: schedulePayload,
            scheduleTotalPrincipal: schedulePayload.reduce((acc, curr) => acc + curr.principal, 0),
            scheduleTotalInterest: schedulePayload.reduce((acc, curr) => acc + curr.interest, 0),
            scheduleTotalAmount: schedulePayload.reduce((acc, curr) => acc + curr.total, 0)
          };
        });

        const endSummaryRows = activeReports.map((rep, idx) => {
          const row = buildEndSummaryRow(rep, loanTypeCounts, idx);
          return {
            loanTypeLabel: row.loanTypeLabel,
            loanAmt: row.loanAmt,
            loanBaki: row.loanBaki,
            vasulpatra: row.vasulpatra,
            thakBaki: row.thakBaki,
            yeneVyaj: row.yeneVyaj,
            ekunYene: row.ekunYene,
            thakBakiDate: row.thakBakiDate,
            intFromStr: row.intFromStr,
            intToStr: row.intToStr,
            interestDays: row.interestDays,
            interestRate: row.interestRate
          };
        });

        const singleRow = endSummaryRows.length === 1 ? endSummaryRows[0] : null;
        const singleLoanInterestNote = singleRow && singleRow.interestDays > 0
          ? `व्याज गणना: ${formatDateDmy(singleRow.intFromStr)} ते ${formatDateDmy(singleRow.intToStr)} (${singleRow.interestDays} दिवस @ ${singleRow.interestRate}%)`
          : null;

        const sumBaki = endSummaryRows.reduce((s, r) => s + r.loanBaki, 0);
        const sumVyaj = endSummaryRows.reduce((s, r) => s + r.yeneVyaj, 0);
        const sumEkun = endSummaryRows.reduce((s, r) => s + r.ekunYene, 0);
        const closingBannerText = showMultipleLoanBlocks
          ? `एकूण कर्जे : ${activeReports.length}  |  एकूण मुद्दल बाकी : ₹ ${fmtCurrency(sumBaki)}  |  एकूण येणे : ₹ ${fmtCurrency(sumEkun)}`
          : `कर्ज बाकी : ₹ ${fmtCurrency(sumBaki)}  |  येणे व्याज : ₹ ${fmtCurrency(sumVyaj)}  |  एकूण येणे : ₹ ${fmtCurrency(sumEkun)}`;

        const payload = {
          sansthaName: firstReport.sansthaInfo?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(firstReport.sansthaInfo),
          regNo: firstReport.sansthaInfo?.registrationNo || '-',
          regDate: firstReport.sansthaInfo?.registrationDate ? formatDateDmy(firstReport.sansthaInfo.registrationDate) : '-',
          branchName: firstReport.branchName || user?.branchName || 'मुख्य शाखा',
          fromDate,
          toDate,
          isConsolidated: showMultipleLoanBlocks,
          showInstallmentChart,
          signatureMode: signatureTier,
          format,
          orientation,
          loans: loansPayload,
          endSummaryRows: endSummaryRows.map(({ intFromStr, intToStr, interestDays, interestRate, ...rest }) => rest),
          singleLoanInterestNote,
          closingBannerText
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/LoanLedger', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        setPdfFilename(
          showMultipleLoanBlocks
            ? `LoanLedger_Consolidated_${firstReport.cifNo || firstReport.loanAccountNo}_${format}_${orientTag}.pdf`
            : `LoanLedger_${firstReport.loanAccountNo}_${format}_${orientTag}.pdf`
        );
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'कर्ज खतावणी QuestPDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setPdfLoading(false);
      }
    };

    renderPdf();
    return () => { active = false; };
  }, [activeReports, showInstallmentChart, signatureTier, paperPreset, fromDate, toDate]);

  const handleExportExcel = () => {
    if (activeReports.length === 0) return;

    const firstReport = activeReports[0];
    const wb = XLSX.utils.book_new();
    const sheetRows: any[][] = [];

    // 1. Society & Report Header
    sheetRows.push([firstReport.sansthaInfo?.sansthaName || 'सहकारी पतसंस्था मर्यादित']);
    sheetRows.push([
      `कर्ज खतावणी पत्रक (Loan Ledger Statement)${showMultipleLoanBlocks ? ' - एकत्रित (सर्व कर्जे)' : ''} | कालावधी: ${formatDisplayDate(fromDate)} ते ${formatDisplayDate(toDate)}`
    ]);
    sheetRows.push([]);

    activeReports.forEach((rep, loanIdx) => {
      const repTotals = computeLoanTotals(rep);

      if (showMultipleLoanBlocks) {
        sheetRows.push([
          `कर्ज क्र. ${loanIdx + 1} (पैकी ${activeReports.length}) — ${rep.loanType} — खाते क्र.: ${rep.loanAccountNo}${rep.legacyAccountNumber ? ` (जुना: ${rep.legacyAccountNumber})` : ''}`
        ]);
      }

      // Account Summary Rows
      sheetRows.push([
        'कर्ज खाते क्र.',
        rep.loanAccountNo,
        'जुना कर्ज खाते क्र.',
        rep.legacyAccountNumber || '-',
        'कर्ज प्रकार',
        rep.loanType
      ]);
      sheetRows.push([
        'कर्जदाराचे नाव',
        rep.memberName,
        'CIF क्र.',
        rep.cifNo || '-',
        'शाखा',
        rep.branchName || user?.branchName || 'मुख्य शाखा'
      ]);
      sheetRows.push([
        'मंजूर रक्कम (₹)',
        rep.sanctionedAmount,
        'व्याजदर (%)',
        `${rep.interestRate}%`,
        'हप्ता रक्कम (₹)',
        rep.installmentAmount
      ]);
      sheetRows.push([
        'वाटप दिनांक',
        formatDisplayDate(rep.disbursementDate),
        'मुदतपूर्ती दिनांक',
        formatDisplayDate(rep.maturityDate),
        'स्थिती',
        formatLoanStatusMarathi(rep.status)
      ]);
      sheetRows.push([
        'जामीनदार',
        rep.guarantors && rep.guarantors.length > 0
          ? rep.guarantors.map((g, i) => `${i + 1}) ${g.name}`).join(', ')
          : 'नोंद नाही',
        'तारण तपशील',
        rep.securityDetails || '-',
        'अखेर मुद्दल बाकी (₹)',
        repTotals.closingBalance
      ]);
      sheetRows.push([]);

      // Pledged Deposit Collateral Details (if Deposit-Backed Loan)
      if (rep.depositCollaterals && rep.depositCollaterals.length > 0) {
        sheetRows.push(['तारण ठेवलेल्या ठेवींचा सविस्तर तपशील (Pledged Deposit Collateral Details)']);
        sheetRows.push([
          'अ.क्र.',
          'ठेव प्रकार',
          'ठेव योजना',
          'ठेव खाते क्र.',
          'जुना ठेव खाते क्र.',
          'ठेव खातेदाराचे नाव',
          'ठेव दि.',
          'मुदतपूर्ती दि.',
          'व्याजदर (%)',
          'ठेव / शिल्लक रक्कम (₹)',
          'तारण बोजा रक्कम (₹)',
          'बोजा स्थिती'
        ]);

        rep.depositCollaterals.forEach((col, idx) => {
          sheetRows.push([
            idx + 1,
            col.depositTypeLabel,
            col.schemeName,
            col.depositAccountNo,
            col.legacyDepositAccountNo || '-',
            col.holderName || rep.memberName,
            formatDisplayDate(col.openingDate),
            formatDisplayDate(col.maturityDate),
            col.interestRate,
            col.currentBalance > 0 ? col.currentBalance : col.depositAmount,
            col.lienAmount,
            formatLienStatusMarathi(col.lienStatus)
          ]);
        });

        sheetRows.push([
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          'एकूण तारण ठेवी:',
          repTotals.totalCollateralBalance,
          repTotals.totalCollateralLien,
          ''
        ]);
        sheetRows.push([]);
      }

      // Ledger Transactions Table for this loan
      sheetRows.push(['कर्ज खतावणी व्यवहार तपशील (Loan Ledger Transactions)']);
      sheetRows.push([
        'अ.क्र.',
        'दिनांक',
        'पावती / व्हाउचर क्र.',
        'तपशील',
        'वाटप रक्कम (Dr ₹)',
        'मुद्दल जमा (Cr ₹)',
        'व्याज (₹)',
        'दंड व्याज (₹)',
        'येणे व्याज (₹)',
        'वसुली खर्च (₹)',
        'इतर फी (₹)',
        'एकूण जमा (₹)',
        'दिवस',
        'शिल्लक मुद्दल (Balance ₹)'
      ]);

      let txCounter = 0;
      rep.transactions.forEach((t) => {
        const isOpeningRow = isOpeningBalanceRow(t);
        if (!isOpeningRow) txCounter += 1;

        sheetRows.push([
          isOpeningRow ? '-' : txCounter,
          formatDisplayDate(getEffectiveRowDate(t, rep)),
          t.receiptNo || '-',
          getEffectiveRowParticulars(t, rep),
          getEffectiveRowDisbursement(t, rep),
          t.principalDeposit || 0,
          t.interest || 0,
          t.penalInterest || 0,
          t.receivableInterest || 0,
          t.recoveryCharges || 0,
          t.otherFees || 0,
          t.total || 0,
          t.days || 0,
          t.balance || 0
        ]);
      });

      sheetRows.push([
        '',
        formatDisplayDate(toDate),
        '',
        'एकूण व्यवहार / अखेर शिल्लक:',
        repTotals.totalDisbursed,
        repTotals.totalPrincipalCr,
        repTotals.totalInterest,
        repTotals.totalPenal,
        repTotals.totalReceivable,
        repTotals.totalCharges,
        repTotals.totalOtherFees,
        repTotals.totalReceived,
        '',
        repTotals.closingBalance
      ]);

      sheetRows.push([]);
      sheetRows.push([]);
    });

    if (activeReports.length > 0) {
      sheetRows.push([`दिनांक ${formatDisplayDate(toDate)} अखेर कर्ज बाकी व येणे व्याज गोषवारा`]);
      sheetRows.push([
        'कर्ज प्रकार',
        'मंजूर रक्कम (₹)',
        'कर्ज बाकी (₹)',
        'वसूलपात्र (₹)',
        'थक बाकी (₹)',
        'येणे व्याज (₹)',
        'वसुली खर्च (₹)',
        'एकूण येणे (₹)',
        'थकबाकी दिनांक',
        'व्याज कालावधी'
      ]);

      let sumLoanAmount = 0;
      let sumLoanBaki = 0;
      let sumVasulpatra = 0;
      let sumThakBaki = 0;
      let sumYeneVyaj = 0;
      let sumExpenses = 0;
      let sumEkunYene = 0;

      const loanTypeCounts = activeReports.reduce<Record<string, number>>((acc, r) => {
        const key = (r.loanType || '').trim();
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {});

      activeReports.forEach((rep, idx) => {
        const row = buildEndSummaryRow(rep, loanTypeCounts, idx);
        sumLoanAmount += row.loanAmt;
        sumLoanBaki += row.loanBaki;
        sumVasulpatra += row.vasulpatra;
        sumThakBaki += row.thakBaki;
        sumYeneVyaj += row.yeneVyaj;
        sumExpenses += row.unpaidExpenses;
        sumEkunYene += row.ekunYene;

        const intPeriodText =
          row.interestDays > 0
            ? `${formatDisplayDate(row.intFromStr)} ते ${formatDisplayDate(row.intToStr)} (${row.interestDays} दि. @ ${row.interestRate}%)`
            : '-';

        sheetRows.push([
          row.loanTypeLabel,
          row.loanAmt,
          row.loanBaki,
          row.vasulpatra,
          row.thakBaki > 0 ? row.thakBaki : '-',
          row.yeneVyaj,
          row.unpaidExpenses > 0 ? row.unpaidExpenses : '-',
          row.ekunYene,
          row.thakBakiDate,
          intPeriodText
        ]);
      });

      if (activeReports.length > 1) {
        sheetRows.push([
          'एकूण बेरीज:',
          sumLoanAmount,
          sumLoanBaki,
          sumVasulpatra,
          sumThakBaki > 0 ? sumThakBaki : '-',
          sumYeneVyaj,
          sumExpenses > 0 ? sumExpenses : '-',
          sumEkunYene,
          '',
          ''
        ]);
      }
      sheetRows.push([]);
    }

    const mainSheet = XLSX.utils.aoa_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(wb, mainSheet, 'कर्ज_खतावणी');

    const excelFileName = showMultipleLoanBlocks
      ? `Karj_Khatavani_Consolidated_${firstReport.cifNo || firstReport.loanAccountNo}.xlsx`
      : `Karj_Khatavani_${firstReport.loanAccountNo}.xlsx`;
    XLSX.writeFile(wb, excelFileName);
  };

  const toolbarControls = (
    <>
      <div className="w-36 shrink-0">
        <Select
          options={loanRateOptions}
          value={selectedLoanRate}
          onChange={handleLoanRateChange}
          placeholder="-- कर्ज प्रकार --"
          isClearable
          className="text-[11px]"
          menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
          styles={compactSelectStyles}
        />
      </div>

      <div className="w-56 shrink-0">
        <Select
          options={loanAccountOptions}
          value={selectedLoanAccount}
          onChange={handleLoanAccountChange}
          placeholder="खाते क्र. / जुना / नाव..."
          isClearable
          className="text-[11px]"
          menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
          styles={compactSelectStyles}
        />
      </div>

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
        <CbsDateInput
          maxToday
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]"
        />
        <span className="text-[10px] text-slate-500 font-bold">ते</span>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]"
        />
      </div>

      <label
        className="flex items-center gap-1 text-[10.5px] font-semibold text-white cursor-pointer bg-white/15 border border-white/30 px-1.5 h-6 rounded shrink-0"
        title="हप्ता परतफेड वेळापत्रक अहवालात दाखवा"
      >
        <input
          type="checkbox"
          checked={showInstallmentChart}
          onChange={(e) => setShowInstallmentChart(e.target.checked)}
          className="w-3 h-3 accent-white rounded cursor-pointer"
        />
        <span>वेळापत्रक</span>
      </label>

      <select
        value={signatureTier}
        onChange={(e) => setSignatureTier(e.target.value as '3-tier' | '4-tier')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        title="स्वाक्षरी स्तर निवडा"
      >
        <option value="3-tier">३-स्तरीय</option>
        <option value="4-tier">४-स्तरीय</option>
      </select>

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="a4-landscape">A4 लँडस्केप</option>
        <option value="legal-landscape">Legal लँडस्केप</option>
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="legal-portrait">Legal पोर्ट्रेट</option>
      </select>
    </>
  );

  return (
    <CbsQuestPdfReportViewer
      title={showMultipleLoanBlocks ? 'एकत्रित कर्ज खतावणी' : 'कर्ज खतावणी पत्रक'}
      pdfUrl={pdfUrl}
      filename={pdfFilename}
      loading={loading || pdfLoading}
      loadingText={pdfLoading ? 'कर्ज खतावणी QuestPDF तयार होत आहे...' : 'कर्ज खतावणी माहिती लोड होत आहे...'}
      error={error || null}
      onView={handleFetchReport}
      onExportExcel={handleExportExcel}
      hasData={activeReports.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
};

export default LoanLedgerReport;