import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import Select from 'react-select';
import * as XLSX from 'xlsx';
import { exportHtmlElementToPdf } from '../utils/daybookPdfExport';
import { Search, RefreshCw, Calendar, ShieldCheck, Landmark } from 'lucide-react';
import CbsReportLayout, { formatDisplayDate, SansthaDetails } from './common/CbsReportLayout';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';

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
    fontSize: '11px'
  }),
  valueContainer: (base: any) => ({
    ...base,
    padding: '0 4px'
  }),
  input: (base: any) => ({
    ...base,
    margin: 0,
    padding: 0
  }),
  dropdownIndicator: (base: any) => ({
    ...base,
    padding: '1px'
  }),
  clearIndicator: (base: any) => ({
    ...base,
    padding: '1px'
  }),
  option: (base: any) => ({
    ...base,
    fontSize: '11px',
    padding: '3px 6px'
  }),
  menuPortal: (base: any) => ({
    ...base,
    zIndex: 9999
  })
};

const LoanLedgerReport: React.FC = () => {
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

  const [reportData, setReportData] = useState<LoanLedgerReportDto | null>(null);
  const [reportList, setReportList] = useState<LoanLedgerReportDto[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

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

  const handleDownloadPdf = async () => {
    if (activeReports.length === 0) return;
    const element = document.querySelector('.cbs-print-container') as HTMLElement | null;
    if (!element) {
      window.print();
      return;
    }

    const isLandscape =
      element.classList.contains('cbs-paper-preview-a4-landscape') ||
      element.classList.contains('cbs-paper-preview-legal-landscape');
    const isLegal = element.classList.contains('cbs-paper-preview-legal-landscape');

    const firstReport = activeReports[0];
    const pdfFileName = showMultipleLoanBlocks
      ? `Karj_Khatavani_Consolidated_${firstReport.cifNo || firstReport.loanAccountNo}.pdf`
      : `Karj_Khatavani_${firstReport.loanAccountNo}.pdf`;

    try {
      await exportHtmlElementToPdf({
        element,
        filename: pdfFileName,
        format: isLegal ? 'legal' : 'a4',
        orientation: isLandscape ? 'landscape' : 'portrait',
        marginMm: 6,
        chunkSelector: showMultipleLoanBlocks ? '.loan-ledger-pdf-block' : undefined
      });
    } catch (err) {
      console.error('Loan Ledger PDF generation error:', err);
      window.print();
    }
  };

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

  // Renders the Structured CBS Passbook Account Info Box for a single loan
  const renderLoanSummaryContent = (
    item: LoanLedgerReportDto,
    itemTotals: ReturnType<typeof computeLoanTotals>
  ) => {
    const hasCollateral = Boolean(
      (item.depositCollaterals && item.depositCollaterals.length > 0) || item.isDepositBackedLoan
    );
    const statusText = formatLoanStatusMarathi(item.status);
    const statusLower = (item.status || '').trim().toLowerCase();
    const statusBadgeClass =
      statusLower === 'closed'
        ? 'bg-slate-100 text-slate-700 border-slate-300'
        : statusLower === 'npa'
        ? 'bg-rose-100 text-rose-800 border-rose-300'
        : 'bg-emerald-50 text-emerald-800 border-emerald-300';
    const overduePrincipalVal = Math.max(0, item.overduePrincipal || 0);
    const hasOverdue = (item.overdueInstallmentCount || 0) > 0 || overduePrincipalVal > 0 || (item.overdueAmount || 0) > 0;

    return (
      <div className="border border-slate-800 rounded-xs overflow-hidden bg-white text-[10.5px] leading-snug">
        <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-y divide-slate-300">
          {/* Cell 1: Loan Account No + Legacy */}
          <div className="px-2.5 py-1.5">
            <span className="text-slate-500 block text-[9px] font-bold uppercase tracking-wide">कर्ज खाते क्र.</span>
            <div className="flex flex-wrap items-center gap-1 mt-0.5">
              <strong className="text-primary font-mono text-[11px] whitespace-nowrap">
                {item.loanAccountNo}
              </strong>
              {item.legacyAccountNumber && (
                <span className="inline-block px-1.5 py-0 rounded-xs bg-amber-50 border border-amber-300 text-amber-950 font-mono text-[9.5px] font-bold whitespace-nowrap">
                  जुना: {item.legacyAccountNumber}
                </span>
              )}
            </div>
          </div>

          {/* Cell 2: Borrower Name & CIF */}
          <div className="px-2.5 py-1.5">
            <span className="text-slate-500 block text-[9px] font-bold uppercase tracking-wide">कर्जदाराचे नाव व CIF</span>
            <strong className="text-slate-950 text-[11px] block leading-tight mt-0.5">
              {item.memberName}
            </strong>
            {(item.cifNo || item.legacyCustomerNo) && (
              <span className="text-slate-600 font-mono text-[9.5px] block whitespace-nowrap">
                {[
                  item.cifNo ? `CIF: ${item.cifNo}` : '',
                  item.legacyCustomerNo ? `जुना: ${item.legacyCustomerNo}` : ''
                ]
                  .filter(Boolean)
                  .join(' | ')}
              </span>
            )}
          </div>

          {/* Cell 3: Loan Scheme & Status */}
          <div className="px-2.5 py-1.5">
            <span className="text-slate-500 block text-[9px] font-bold uppercase tracking-wide">कर्ज प्रकार व स्थिती</span>
            <div className="flex flex-wrap items-center gap-1 mt-0.5">
              <strong className="text-slate-950 text-[11px] leading-tight">
                {item.loanType}
              </strong>
              <span className={`inline-block px-1.5 py-0 rounded-xs border text-[9px] font-bold whitespace-nowrap ${statusBadgeClass}`}>
                {statusText}
              </span>
              {hasCollateral && (
                <span className="inline-block px-1 py-0 rounded-xs bg-primary/10 border border-primary/30 text-[9px] font-bold text-primary whitespace-nowrap">
                  ठेव तारण
                </span>
              )}
            </div>
          </div>

          {/* Cell 4: Closing Principal Balance */}
          <div className="px-2.5 py-1.5 text-right bg-emerald-50/40">
            <span className="text-slate-600 block text-[9px] font-bold uppercase tracking-wide">अखेर मुद्दल बाकी</span>
            <strong className="text-emerald-800 font-mono text-[12px] font-extrabold block whitespace-nowrap mt-0.5">
              ₹ {fmtCurrency(itemTotals.closingBalance)}
            </strong>
            {(item.capitalizedRecoveryCharges || 0) > 0 && (
              <span className="text-[9px] text-amber-800 font-semibold block whitespace-nowrap">
                (पैकी वसूली खर्च: ₹ {fmtCurrency(item.capitalizedRecoveryCharges || 0)})
              </span>
            )}
            {(item.unpaidRecoveryExpenses || 0) > 0 && (
              <span className="text-[9px] text-rose-700 font-semibold block whitespace-nowrap">
                (+ येणे खर्च: ₹ {fmtCurrency(item.unpaidRecoveryExpenses || 0)})
              </span>
            )}
          </div>

          {/* Cell 5: Sanctioned Amount & Interest Rate */}
          <div className="px-2.5 py-1.5">
            <span className="text-slate-500 block text-[9px] font-bold uppercase tracking-wide">मंजूर रक्कम व व्याजदर</span>
            <strong className="text-slate-900 font-mono text-[11px] whitespace-nowrap block mt-0.5">
              ₹ {fmtCurrency(item.sanctionedAmount)}{' '}
              <span className="text-slate-600 font-semibold">@ {item.interestRate}%</span>
            </strong>
          </div>

          {/* Cell 6: Disbursement to Maturity */}
          <div className="px-2.5 py-1.5">
            <span className="text-slate-500 block text-[9px] font-bold uppercase tracking-wide">वाटप दि. ते मुदतपूर्ती दि.</span>
            <strong className="text-slate-900 font-mono text-[10.5px] whitespace-nowrap block mt-0.5">
              {formatDisplayDate(item.disbursementDate)} ते {formatDisplayDate(item.maturityDate)}{' '}
              <span className="font-sans font-normal text-slate-600">({item.durationMonths} म.)</span>
            </strong>
          </div>

          {/* Cell 7: Installment Amount & Frequency */}
          <div className="px-2.5 py-1.5">
            <span className="text-slate-500 block text-[9px] font-bold uppercase tracking-wide">हप्ता रक्कम व प्रकार</span>
            <strong className="text-slate-900 font-mono text-[11px] whitespace-nowrap block mt-0.5">
              ₹ {fmtCurrency(item.installmentAmount)}{' '}
              {item.installmentFrequency && (
                <span className="font-sans text-[9.5px] font-normal text-slate-600">
                  ({item.installmentFrequency})
                </span>
              )}
            </strong>
          </div>

          {/* Cell 8: Overdue Installments & Overdue Principal */}
          <div className="px-2.5 py-1.5 text-right">
            <span className="text-slate-500 block text-[9px] font-bold uppercase tracking-wide">थकीत हप्ते / थक बाकी मुद्दल</span>
            <strong
              className={`font-mono text-[11px] whitespace-nowrap block mt-0.5 ${
                hasOverdue ? 'text-rose-700' : 'text-slate-700'
              }`}
            >
              {item.overdueInstallmentCount || 0} हप्ते / ₹ {fmtCurrency(overduePrincipalVal)}
            </strong>
          </div>
        </div>

        {/* Structured Footer Strip: Guarantors, Security & KYC */}
        <div className="px-2.5 py-1 bg-slate-50/80 border-t border-slate-300 flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 text-[10px] text-slate-800">
          <div>
            <span className="font-bold text-slate-600">जामीनदार: </span>
            {item.guarantors && item.guarantors.length > 0 ? (
              <span className="font-semibold text-slate-900">
                {item.guarantors.map((g, idx) => `${idx + 1}) ${g.name}`).join('  |  ')}
              </span>
            ) : (
              <span className="italic text-slate-500">नोंद नाही</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3">
            {item.securityDetails && (
              <span>
                <strong className="text-slate-600">तारण:</strong>{' '}
                <span className="font-semibold text-slate-900">{item.securityDetails}</span>
              </span>
            )}
            {(item.mobileNo || item.aadhaarNo || item.panNo) && (
              <span className="font-mono text-slate-700">
                {[
                  item.mobileNo ? `मो: ${item.mobileNo}` : '',
                  item.aadhaarNo ? `आधार: ${item.aadhaarNo}` : '',
                  item.panNo ? `PAN: ${item.panNo}` : ''
                ]
                  .filter(Boolean)
                  .join(' | ')}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };

  // Standard CBS Summary Banner (used at top only in single-loan mode)
  const summaryBanner =
    !showMultipleLoanBlocks && reportData ? renderLoanSummaryContent(reportData, totals) : undefined;

  // Toolbar Filter Controls inside CbsReportLayout
  const filterControls = (
    <>
      {/* Loan Type Filter */}
      <div className="w-36 sm:w-44">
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

      {/* Loan Account Filter (with Legacy Account No search) */}
      <div className="w-52 sm:w-64">
        <Select
          options={loanAccountOptions}
          value={selectedLoanAccount}
          onChange={handleLoanAccountChange}
          placeholder="खाते क्र. / जुना क्र. / नाव शोधा..."
          isClearable
          className="text-[11px]"
          menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
          styles={compactSelectStyles}
        />
      </div>

      {/* From Date */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-gray-600 whitespace-nowrap">पासून:</label>
        <CbsDateInput
          maxToday
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="h-6 border border-gray-300 rounded-xs px-1 text-[10.5px] font-medium bg-white focus:outline-none focus:border-primary w-28"
        />
      </div>

      {/* To Date */}
      <div className="flex items-center gap-1">
        <label className="text-[10.5px] font-semibold text-gray-600 whitespace-nowrap">पर्यंत:</label>
        <CbsDateInput
          maxToday
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="h-6 border border-gray-300 rounded-xs px-1 text-[10.5px] font-medium bg-white focus:outline-none focus:border-primary w-28"
        />
      </div>

      {/* View Button */}
      <button
        type="button"
        onClick={handleFetchReport}
        disabled={loading}
        className="h-6 bg-primary hover:opacity-90 text-white px-2.5 rounded-xs text-[11px] font-bold shadow-2xs transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
      >
        {loading ? <RefreshCw size={11} className="animate-spin" /> : <Search size={11} />}
        <span>पहा</span>
      </button>

      {/* Installment Schedule Toggle */}
      <label
        className="flex items-center gap-1 text-[10.5px] font-semibold text-slate-700 cursor-pointer bg-slate-50 border border-slate-200 px-1.5 h-6 rounded-xs"
        title="हप्ता परतफेड वेळापत्रक अहवालात दाखवा"
      >
        <input
          type="checkbox"
          checked={showInstallmentChart}
          onChange={(e) => setShowInstallmentChart(e.target.checked)}
          className="w-3 h-3 text-primary rounded border-gray-300 cursor-pointer"
        />
        <span>वेळापत्रक</span>
      </label>

      {/* Signature Tier Selector (Matches CbsSampleReport.tsx) */}
      <select
        value={signatureTier}
        onChange={(e) => setSignatureTier(e.target.value as '3-tier' | '4-tier')}
        className="h-6 border border-slate-300 rounded-xs px-1 text-[10.5px] bg-white text-slate-800 font-medium"
        title="स्वाक्षरी स्तर निवडा"
      >
        <option value="3-tier">३-स्तरीय स्वाक्षरी</option>
        <option value="4-tier">४-स्तरीय स्वाक्षरी</option>
      </select>
    </>
  );

  return (
    <CbsReportLayout
      defaultPaperSize="a4-landscape"
      allowPaperSizeToggle={true}
      reportTitle={showMultipleLoanBlocks ? 'एकत्रित कर्ज खतावणी पत्रक' : 'कर्ज खतावणी पत्रक'}
      reportSubtitle={showMultipleLoanBlocks ? 'Consolidated Customer Loan Ledger Statement' : 'Loan Ledger Statement'}
      periodText={`${formatDisplayDate(fromDate)} ते ${formatDisplayDate(toDate)}`}
      branchName={reportData?.branchName || user?.branchName || 'मुख्य शाखा'}
      sansthaInfo={reportData?.sansthaInfo || null}
      summaryBanner={summaryBanner}
      signatureTier={signatureTier}
      signatureTitles={
        signatureTier === '4-tier'
          ? [
              { title: 'लिपिक / खतावणी लेखक', subtitle: '(Clerk / Maker)' },
              { title: 'लेखापाल / कर्ज तपासनीस', subtitle: '(Accountant / Checker)' },
              { title: 'व्यवस्थापक / शाखाधिकारी', subtitle: '(Manager / Secretary)' },
              { title: 'अध्यक्ष / संचालक मंडळ', subtitle: '(Chairman / Board of Directors)' }
            ]
          : [
              { title: 'लिपिक / खतावणी लेखक', subtitle: '(Clerk / Maker)' },
              { title: 'लेखापाल / कर्ज तपासनीस', subtitle: '(Accountant / Checker)' },
              { title: 'व्यवस्थापक / शाखाधिकारी', subtitle: '(Manager / Secretary)' }
            ]
      }
      onExportExcel={handleExportExcel}
      onDownloadPdf={handleDownloadPdf}
      toolbarSecondRow={filterControls}
      isLoading={loading}
      hasData={activeReports.length > 0}
      preparedBy={user ? `${user.username} (${user.role})` : 'Admin'}
      emptyState={
        <div className="bg-white p-10 text-center text-slate-600 rounded-xs border border-slate-200 shadow-xs max-w-4xl mx-auto">
          {error ? (
            <p className="font-bold text-xs text-red-700">{error}</p>
          ) : (
            <>
              <Landmark size={30} className="mx-auto mb-2 text-primary/40" />
              <p className="font-semibold text-xs text-slate-700">
                कृपया वरील यादीतून कर्ज खाते (नवीन किंवा जुना खाते क्र.) व कालावधी निवडून &quot;पहा&quot; बटणावर क्लिक करा.
              </p>
            </>
          )}
        </div>
      }
    >
      {activeReports.length > 0 && (
        <div className="space-y-6">
          {activeReports.map((item, loanIdx) => {
            const itemTotals = computeLoanTotals(item);
            const hasDepositCollateral = Boolean(
              (item.depositCollaterals && item.depositCollaterals.length > 0) || item.isDepositBackedLoan
            );
            let runningSrNo = 0;

            return (
              <div
                key={`${item.loanAccountNo}-${loanIdx}`}
                className={`loan-ledger-pdf-block space-y-2.5 ${
                  showMultipleLoanBlocks && loanIdx > 0 ? 'pt-4 border-t-2 border-dashed border-slate-400' : ''
                }`}
              >
                {/* Individual Loan Block Header & Summary Info Box (Shown in Consolidated Mode) */}
                {showMultipleLoanBlocks && (
                  <div className="border border-slate-900 rounded-xs overflow-hidden">
                    <div className="bg-slate-200/90 border-b border-slate-900 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-950">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-xs bg-primary text-white text-[11px] font-extrabold">
                          कर्ज क्र. {loanIdx + 1} (पैकी {activeReports.length})
                        </span>
                        <span>
                          {item.loanType} — खाते क्र.: <span className="font-mono text-primary">{item.loanAccountNo}</span>
                          {item.legacyAccountNumber && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded-xs bg-amber-100 text-amber-900 border border-amber-300 font-mono text-[10.5px]">
                              जुना क्र.: {item.legacyAccountNumber}
                            </span>
                          )}
                        </span>
                      </div>
                      <span className="font-mono text-xs text-emerald-800">
                        सद्य मुद्दल बाकी: ₹ {fmtCurrency(itemTotals.closingBalance)}
                      </span>
                    </div>
                    <div className="p-2.5 bg-slate-50/70">
                      {renderLoanSummaryContent(item, itemTotals)}
                    </div>
                  </div>
                )}

                {/* 1. PLEDGED DEPOSIT COLLATERAL TABLE (Shown for Deposit-Backed Loans / Pledged Deposits) */}
                {hasDepositCollateral && (
                  <div>
                    <div className="bg-slate-100 border border-slate-900 border-b-0 px-2.5 py-1 flex items-center justify-between text-[11px] font-bold text-slate-950">
                      <div className="flex items-center gap-1.5">
                        <ShieldCheck size={13} className="text-primary shrink-0" />
                        <span>तारण ठेवलेल्या ठेवींचा सविस्तर तपशील (Pledged Deposit Collateral Details)</span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-700">
                        एकूण तारण ठेवी: {item.depositCollaterals?.length || 0}
                      </span>
                    </div>

                    <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
                      <thead>
                        <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold">
                          <th className="border border-slate-900 py-1 px-1 w-[4%] text-center">अ.क्र.</th>
                          <th className="border border-slate-900 py-1 px-1.5 w-[15%] text-left">ठेव प्रकार व योजना</th>
                          <th className="border border-slate-900 py-1 px-1.5 w-[11%] text-center">ठेव खाते क्र.</th>
                          <th className="border border-slate-900 py-1 px-1.5 w-[11%] text-center">जुना ठेव खाते क्र.</th>
                          <th className="border border-slate-900 py-1 px-1.5 w-[16%] text-left">ठेव खातेदाराचे नाव</th>
                          <th className="border border-slate-900 py-1 px-1 w-[8%] text-center">ठेव दि.</th>
                          <th className="border border-slate-900 py-1 px-1 w-[8%] text-center">मुदतपूर्ती दि.</th>
                          <th className="border border-slate-900 py-1 px-1 w-[5%] text-center">व्याज %</th>
                          <th className="border border-slate-900 py-1 px-1.5 w-[9%] text-right">ठेव / शिल्लक (₹)</th>
                          <th className="border border-slate-900 py-1 px-1.5 w-[8%] text-right">तारण बोजा (₹)</th>
                          <th className="border border-slate-900 py-1 px-1 w-[5%] text-center">स्थिती</th>
                        </tr>
                      </thead>
                      <tbody>
                        {item.depositCollaterals && item.depositCollaterals.length > 0 ? (
                          item.depositCollaterals.map((col, idx) => {
                            const dispBalance = col.currentBalance > 0 ? col.currentBalance : col.depositAmount;
                            return (
                              <tr key={`${col.collateralType}-${col.depositAccountID}-${idx}`} className="hover:bg-slate-50 text-slate-900 text-[10.5px]">
                                <td className="border border-slate-900 py-1 px-1 text-center font-mono">
                                  {idx + 1}
                                </td>
                                <td className="border border-slate-900 py-1 px-1.5 text-left">
                                  <span className="font-bold text-slate-950">{col.depositTypeLabel}</span>
                                  {col.schemeName && col.schemeName !== col.depositTypeLabel && (
                                    <span className="block text-[9.5px] text-slate-600 leading-tight">
                                      {col.schemeName}
                                    </span>
                                  )}
                                </td>
                                <td className="border border-slate-900 py-1 px-1.5 text-center font-mono font-bold text-slate-950">
                                  {col.depositAccountNo || '-'}
                                </td>
                                <td className="border border-slate-900 py-1 px-1.5 text-center font-mono font-bold text-primary bg-slate-50/70">
                                  {col.legacyDepositAccountNo || '-'}
                                </td>
                                <td className="border border-slate-900 py-1 px-1.5 text-left font-medium">
                                  {col.holderName || item.memberName}
                                </td>
                                <td className="border border-slate-900 py-1 px-1 text-center font-mono">
                                  {formatDisplayDate(col.openingDate)}
                                </td>
                                <td className="border border-slate-900 py-1 px-1 text-center font-mono">
                                  {formatDisplayDate(col.maturityDate)}
                                </td>
                                <td className="border border-slate-900 py-1 px-1 text-center font-mono">
                                  {col.interestRate > 0 ? `${col.interestRate}%` : '-'}
                                </td>
                                <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell font-semibold">
                                  {fmtCurrency(dispBalance)}
                                </td>
                                <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell cbs-amt-bal font-bold text-slate-950">
                                  {fmtCurrency(col.lienAmount)}
                                </td>
                                <td className="border border-slate-900 py-1 px-1 text-center text-[9.5px] font-semibold">
                                  {formatLienStatusMarathi(col.lienStatus)}
                                </td>
                              </tr>
                            );
                          })
                        ) : (
                          <tr>
                            <td colSpan={11} className="border border-slate-900 py-2 px-3 text-center text-[10.5px] text-slate-600 italic">
                              हे खाते ठेव तारण कर्ज प्रकारातील आहे; स्वतंत्र तारण ठेव खाते लिंक केलेले नाही
                              {item.securityDetails ? ` (नोंदवलेला तारण तपशील: ${item.securityDetails})` : ''}.
                            </td>
                          </tr>
                        )}
                      </tbody>
                      {item.depositCollaterals && item.depositCollaterals.length > 0 && (
                        <tfoot>
                          <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-[11px]">
                            <td colSpan={8} className="border border-slate-900 py-1 px-2.5 text-right uppercase tracking-wider">
                              एकूण तारण ठेव रक्कम व तारण बोजा:
                            </td>
                            <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell font-bold">
                              ₹ {fmtCurrency(itemTotals.totalCollateralBalance)}
                            </td>
                            <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell cbs-amt-bal font-black text-primary bg-primary/10">
                              ₹ {fmtCurrency(itemTotals.totalCollateralLien)}
                            </td>
                            <td className="border border-slate-900 py-1 px-1"></td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                )}

                {/* 2. STANDARD CBS LOAN KHATAVANI TRANSACTIONS TABLE FOR THIS LOAN */}
                <div className="overflow-x-auto">
                  <table className="cbs-table w-full border-collapse border border-slate-900 text-[11px] leading-tight">
                    <thead>
                      <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold whitespace-nowrap">
                        <th className="border border-slate-900 py-1 px-1 w-[3.5%] text-center">अ.क्र.</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[7.5%] text-center">दिनांक</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[8%] text-center">पावती क्र.</th>
                        <th className="border border-slate-900 py-1 px-2 w-[18%] text-left">तपशील</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[8.5%] text-right">वाटप (Dr)</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[8.5%] text-right">मुद्दल जमा (Cr)</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[7%] text-right">व्याज</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[6%] text-right">दंड व्याज</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[6.5%] text-right">येणे व्याज</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[5.5%] text-right">खर्च</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[5.5%] text-right">इतर फी</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[7.5%] text-right">एकूण जमा</th>
                        <th className="border border-slate-900 py-1 px-1 w-[3.5%] text-center">दिवस</th>
                        <th className="border border-slate-900 py-1 px-1.5 w-[8.5%] text-right font-extrabold">
                          शिल्लक (₹)
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.transactions.length > 0 ? (
                        item.transactions.map((t, idx) => {
                          const isOpeningRow = isOpeningBalanceRow(t);
                          if (!isOpeningRow) {
                            runningSrNo += 1;
                          }

                          return (
                            <tr
                              key={idx}
                              className={`hover:bg-slate-50 text-slate-900 text-[10.5px] leading-tight ${
                                isOpeningRow ? 'bg-amber-50/50 font-semibold' : ''
                              }`}
                            >
                              <td className="border border-slate-900 py-1 px-1 text-center font-mono whitespace-nowrap">
                                {isOpeningRow ? '-' : runningSrNo}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 text-center font-mono whitespace-nowrap">
                                {formatDisplayDate(getEffectiveRowDate(t, item))}
                              </td>
                              <td
                                className="border border-slate-900 py-1 px-1.5 text-center font-mono font-semibold text-slate-900 whitespace-nowrap"
                                title={
                                  t.voucherNo
                                    ? `व्हाउचर क्र.: ${t.voucherNo}${t.passingStatus ? ` (${t.passingStatus === 'Pending' ? 'प्रलंबित' : 'मंजूर'})` : ''}`
                                    : undefined
                                }
                              >
                                <span>{t.receiptNo || '-'}</span>
                                {t.passingStatus === 'Pending' && (
                                  <span className="ml-1 inline-block px-1 py-0 rounded-xs text-[8.5px] font-bold border bg-amber-100 text-amber-900 border-amber-300 align-middle">
                                    प्रलंबित
                                  </span>
                                )}
                              </td>
                              <td
                                className={`border border-slate-900 py-1 px-2 text-left ${
                                  isOpeningRow ? 'text-primary font-bold whitespace-nowrap' : ''
                                }`}
                              >
                                {getEffectiveRowParticulars(t, item)}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell cbs-amt-dr">
                                {fmtCellAmount(getEffectiveRowDisbursement(t, item))}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell cbs-amt-cr">
                                {fmtCellAmount(t.principalDeposit)}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell">
                                {fmtCellAmount(t.interest)}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell">
                                {fmtCellAmount(t.penalInterest)}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell">
                                {fmtCellAmount(t.receivableInterest)}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell">
                                {fmtCellAmount(t.recoveryCharges)}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell text-purple-900" title={t.otherFeesDetails || undefined}>
                                {fmtCellAmount(t.otherFees || 0)}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell font-semibold">
                                {fmtCellAmount(t.total)}
                              </td>
                              <td className="border border-slate-900 py-1 px-1 text-center font-mono whitespace-nowrap">
                                {t.days > 0 ? t.days : '-'}
                              </td>
                              <td className="border border-slate-900 py-1 px-1.5 cbs-num-cell cbs-amt-bal font-bold text-slate-950">
                                {fmtCurrency(t.balance)}
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td
                            colSpan={14}
                            className="border border-slate-900 py-6 text-center text-slate-500 font-semibold"
                          >
                            निवडलेल्या कालावधीत कोणतेही कर्ज व्यवहार आढळले नाहीत.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-[11px] whitespace-nowrap">
                        <td
                          colSpan={4}
                          className="border border-slate-900 py-1.5 px-2.5 text-right uppercase tracking-wider"
                        >
                          एकूण व्यवहार / अखेर शिल्लक{showMultipleLoanBlocks ? ` (कर्ज क्र. ${loanIdx + 1})` : ''}:
                        </td>
                        <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell cbs-amt-dr font-bold">
                          {fmtCellAmount(itemTotals.totalDisbursed)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell cbs-amt-cr font-bold">
                          {fmtCellAmount(itemTotals.totalPrincipalCr)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold">
                          {fmtCellAmount(itemTotals.totalInterest)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold">
                          {fmtCellAmount(itemTotals.totalPenal)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold">
                          {fmtCellAmount(itemTotals.totalReceivable)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold">
                          {fmtCellAmount(itemTotals.totalCharges)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold text-purple-900">
                          {fmtCellAmount(itemTotals.totalOtherFees)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell font-bold">
                          {fmtCellAmount(itemTotals.totalReceived)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-1"></td>
                        <td className="border border-slate-900 py-1.5 px-1.5 cbs-num-cell cbs-amt-bal font-black text-primary bg-primary/10">
                          ₹ {fmtCurrency(itemTotals.closingBalance)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* 3. OPTIONAL CBS INSTALLMENT REPAYMENT SCHEDULE TABLE FOR THIS LOAN */}
                {showInstallmentChart &&
                  item.installmentChart &&
                  item.installmentChart.length > 0 && (
                    <div>
                      <div className="bg-slate-100 border border-slate-900 border-b-0 px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-950">
                        <div className="flex items-center gap-1.5">
                          <Calendar size={13} className="text-primary shrink-0" />
                          <span>कर्ज हप्ता परतफेड वेळापत्रक (Loan Installment Schedule)</span>
                        </div>
                        {(item.interestCalculationMethod || item.loanInstallmentType) && (
                          <span className="font-mono text-[10px] font-semibold text-primary">
                            पद्धत: {[item.interestCalculationMethod, item.loanInstallmentType].filter(Boolean).join(' | ')}
                          </span>
                        )}
                      </div>
                      <table className="cbs-table w-full border-collapse border border-slate-900 text-xs">
                        <thead>
                          <tr className="bg-slate-100 text-slate-900 border-b border-slate-900 text-center font-bold whitespace-nowrap">
                            <th className="border border-slate-900 py-1 px-2 w-[9%] text-center">हप्ता क्र.</th>
                            <th className="border border-slate-900 py-1 px-2 w-[17%] text-center">देय दिनांक</th>
                            <th className="border border-slate-900 py-1 px-2 w-[18%] text-right">मुद्दल रक्कम (₹)</th>
                            <th className="border border-slate-900 py-1 px-2 w-[18%] text-right">व्याज रक्कम (₹)</th>
                            <th className="border border-slate-900 py-1 px-2 w-[19%] text-right font-extrabold">
                              एकूण हप्ता (₹)
                            </th>
                            <th className="border border-slate-900 py-1 px-2 w-[19%] text-right">शिल्लक मुद्दल (₹)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {item.installmentChart.map((h, i) => (
                            <tr key={i} className="hover:bg-slate-50 text-slate-900 text-[10.5px]">
                              <td className="border border-slate-900 py-1 px-2 text-center font-mono font-semibold whitespace-nowrap">
                                {h.no || i + 1}
                              </td>
                              <td className="border border-slate-900 py-1 px-2 text-center font-mono whitespace-nowrap">
                                {formatDisplayDate(h.date)}
                              </td>
                              <td className="border border-slate-900 py-1 px-2 cbs-num-cell">
                                {fmtCurrency(h.principal || 0)}
                              </td>
                              <td className="border border-slate-900 py-1 px-2 cbs-num-cell">
                                {fmtCurrency(h.interest || 0)}
                              </td>
                              <td className="border border-slate-900 py-1 px-2 cbs-num-cell font-bold">
                                {fmtCurrency(h.total || 0)}
                              </td>
                              <td className="border border-slate-900 py-1 px-2 cbs-num-cell text-slate-700">
                                {fmtCurrency(h.closingBalance ?? h.balance ?? 0)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-[11px] whitespace-nowrap">
                            <td colSpan={2} className="border border-slate-900 py-1 px-3 text-right uppercase">
                              एकूण वेळापत्रक बेरीज:
                            </td>
                            <td className="border border-slate-900 py-1 px-2 cbs-num-cell font-bold">
                              ₹{' '}
                              {fmtCurrency(
                                item.installmentChart.reduce((acc, curr) => acc + (curr.principal || 0), 0)
                              )}
                            </td>
                            <td className="border border-slate-900 py-1 px-2 cbs-num-cell font-bold">
                              ₹{' '}
                              {fmtCurrency(
                                item.installmentChart.reduce((acc, curr) => acc + (curr.interest || 0), 0)
                              )}
                            </td>
                            <td className="border border-slate-900 py-1 px-2 cbs-num-cell cbs-amt-bal font-black text-primary bg-primary/10">
                              ₹{' '}
                              {fmtCurrency(
                                item.installmentChart.reduce((acc, curr) => acc + (curr.total || 0), 0)
                              )}
                            </td>
                            <td className="border border-slate-900 py-1 px-2 cbs-num-cell text-slate-600">
                              -
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
              </div>
            );
          })}

          {/* END-OF-REPORT LOAN CLOSING & INTEREST DUE SUMMARY TABLE */}
          {activeReports.length > 0 && (() => {
            const loanTypeCounts = activeReports.reduce<Record<string, number>>((acc, r) => {
              const key = (r.loanType || '').trim();
              acc[key] = (acc[key] || 0) + 1;
              return acc;
            }, {});

            let sumLoanAmount = 0;
            let sumLoanBaki = 0;
            let sumVasulpatra = 0;
            let sumThakBaki = 0;
            let sumYeneVyaj = 0;
            let sumEkunYene = 0;

            const summaryRows = activeReports.map((rep, idx) => {
              const row = buildEndSummaryRow(rep, loanTypeCounts, idx);
              sumLoanAmount += row.loanAmt;
              sumLoanBaki += row.loanBaki;
              sumVasulpatra += row.vasulpatra;
              sumThakBaki += row.thakBaki;
              sumYeneVyaj += row.yeneVyaj;
              sumEkunYene += row.ekunYene;
              return row;
            });

            const singleRow = summaryRows.length === 1 ? summaryRows[0] : null;

            return (
              <div className="pt-2">
                <div className="bg-slate-100 border border-slate-900 border-b-0 px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-bold text-slate-950">
                  <span>
                    दिनांक {formatDisplayDate(toDate)} अखेर कर्ज बाकी व येणे व्याज गोषवारा
                  </span>
                  {singleRow && singleRow.interestDays > 0 && (
                    <span className="font-mono text-[10px] font-semibold text-primary">
                      व्याज गणना: {formatDisplayDate(singleRow.intFromStr)} ते {formatDisplayDate(singleRow.intToStr)} ({singleRow.interestDays} दिवस @ {singleRow.interestRate}%)
                    </span>
                  )}
                </div>

                <table className="cbs-table w-full border-collapse border border-slate-900 text-[11px] leading-tight">
                  <thead>
                    <tr className="bg-slate-50 text-slate-900 border-b border-slate-900 text-center font-bold whitespace-nowrap">
                      <th className="border border-slate-900 py-1 px-2.5 w-[22%] text-left">कर्ज प्रकार</th>
                      <th className="border border-slate-900 py-1 px-2 w-[11.5%] text-right">मंजूर रक्कम (₹)</th>
                      <th className="border border-slate-900 py-1 px-2 w-[11.5%] text-right">कर्ज बाकी (₹)</th>
                      <th className="border border-slate-900 py-1 px-2 w-[11.5%] text-right">वसूलपात्र (₹)</th>
                      <th className="border border-slate-900 py-1 px-2 w-[10.5%] text-right">थक बाकी (₹)</th>
                      <th className="border border-slate-900 py-1 px-2 w-[11%] text-right">येणे व्याज (₹)</th>
                      <th className="border border-slate-900 py-1 px-2 w-[11.5%] text-right">एकूण येणे (₹)</th>
                      <th className="border border-slate-900 py-1 px-2 w-[10.5%] text-center">थकबाकी दि.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryRows.map((row) => (
                      <tr key={row.key} className="hover:bg-slate-50 text-slate-900 text-[11px]">
                        <td className="border border-slate-900 py-1 px-2.5 text-left font-semibold">
                          {row.loanTypeLabel}
                        </td>
                        <td className="border border-slate-900 py-1 px-2 cbs-num-cell">
                          {fmtCurrency(row.loanAmt)}
                        </td>
                        <td className="border border-slate-900 py-1 px-2 cbs-num-cell font-semibold">
                          {fmtCurrency(row.loanBaki)}
                        </td>
                        <td className="border border-slate-900 py-1 px-2 cbs-num-cell">
                          {fmtCurrency(row.vasulpatra)}
                        </td>
                        <td className={`border border-slate-900 py-1 px-2 cbs-num-cell ${row.thakBaki > 0 ? 'text-rose-700 font-bold' : ''}`}>
                          {row.thakBaki > 0 ? fmtCurrency(row.thakBaki) : '-'}
                        </td>
                        <td
                          className="border border-slate-900 py-1 px-2 cbs-num-cell"
                          title={
                            row.interestDays > 0
                              ? `व्याज गणना: ${formatDisplayDate(row.intFromStr)} ते ${formatDisplayDate(row.intToStr)} (${row.interestDays} दिवस @ ${row.interestRate}%)`
                              : undefined
                          }
                        >
                          {row.yeneVyaj > 0 ? fmtCurrency(row.yeneVyaj) : '-'}
                        </td>
                        <td className="border border-slate-900 py-1 px-2 cbs-num-cell font-extrabold text-primary bg-primary/5">
                          {fmtCurrency(row.ekunYene)}
                        </td>
                        <td className="border border-slate-900 py-1 px-2 text-center font-mono whitespace-nowrap">
                          {row.thakBakiDate}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {summaryRows.length > 1 && (
                    <tfoot>
                      <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-900 text-[11px] whitespace-nowrap">
                        <td className="border border-slate-900 py-1.5 px-2.5 text-right uppercase tracking-wider">
                          एकूण बेरीज:
                        </td>
                        <td className="border border-slate-900 py-1.5 px-2 cbs-num-cell font-bold">
                          {fmtCurrency(sumLoanAmount)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-2 cbs-num-cell font-bold">
                          {fmtCurrency(sumLoanBaki)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-2 cbs-num-cell font-bold">
                          {fmtCurrency(sumVasulpatra)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-2 cbs-num-cell font-bold text-rose-700">
                          {sumThakBaki > 0 ? fmtCurrency(sumThakBaki) : '-'}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-2 cbs-num-cell font-bold">
                          {sumYeneVyaj > 0 ? fmtCurrency(sumYeneVyaj) : '-'}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-2 cbs-num-cell font-extrabold text-primary bg-primary/10">
                          ₹ {fmtCurrency(sumEkunYene)}
                        </td>
                        <td className="border border-slate-900 py-1.5 px-2"></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            );
          })()}
        </div>
      )}
    </CbsReportLayout>
  );
};

export default LoanLedgerReport;
