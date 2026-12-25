import React, { useState, useEffect, useMemo, useRef } from 'react';
import api from '../utils/api';
import { toast } from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, resolveWriteBranchId } from '../utils/branchAccess';
import BankLedgerSelect from './common/BankLedgerSelect';
import CashLedgerReflectBadge from './common/CashLedgerReflectBadge';
import SearchableSelect, { SearchableSelectOption } from './SearchableSelect';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import {
  Banknote,
  Building2,
  RefreshCw,
  XCircle,
  ShieldCheck,
  ShieldAlert,
  ArrowLeft,
  Trash2,
  CheckCircle,
  RotateCcw,
  PlusCircle,
  Printer,
  Scale,
  BookOpen,
  ChevronDown,
  ChevronUp,
  X,
  Search,
  History
} from 'lucide-react';

interface ActiveLoan {
  loanAccountId: number;
  loanAccountNo: string;
  loanType: string;
  principalBalance: number;
  interestBalance?: number;
  accruedInterest?: number;
  overduePenaltyBalance?: number;
  overdueInterest: number;
  totalOutstanding: number;
  isDirectLienLoan?: boolean;
}

interface ClosurePreview {
  pigmyAccountId: number;
  customerId?: number;
  branchId?: number;
  accountNo: string;
  legacyAccountNumber?: string;
  customerName?: string;
  memberName?: string;
  cifNo?: string;
  schemeName?: string;
  agentName?: string;
  businessDate?: string;
  openingDate: string;
  maturityDate: string;
  cycleStartDate: string;
  currentCycleNumber: number;
  tenureDaysInCycle: number;
  tenureMonthsInCycle: number;
  totalDepositedAmount: number;
  totalWithdrawnAmount: number;
  alreadyCapitalizedInterest?: number;
  verifiedProvisionedInterest?: number;
  provisionDebitAmount?: number;
  expenseDebitAmount?: number;
  excessProvisionReversalAmount?: number;
  schemeInterestPostingMethod?: string;
  isPremature: boolean;
  prematurePenaltyRate: number;
  prematurePenaltyAmount: number;
  prematureInterestRate: number;
  grossSlabInterestAmount?: number;
  prematureInterestAmount: number;
  netPayable: number;
  policyNote: string;
  calculationMethodLabel?: string;
  hasDirectLien?: boolean;
  directLienLoanAccountId?: number | null;
  directLienLoanNo?: string | null;
  directLienAmount?: number;
  hasActiveLoanLien: boolean;
  totalLoanLiability: number;
  activeLoans: ActiveLoan[];
  schemeLiabilityLedgerId?: number | null;
  schemeLiabilityLedgerName?: string | null;
  schemePrematureDeductionLedgerId?: number | null;
  schemePrematureDeductionLedgerName?: string | null;
  schemeInterestExpenseLedgerId?: number | null;
  schemeInterestExpenseLedgerName?: string | null;
  schemeInterestPayableLedgerId?: number | null;
  schemeInterestPayableLedgerName?: string | null;
  schemeCommissionExpenseLedgerId?: number | null;
  schemeCommissionExpenseLedgerName?: string | null;
}

interface WithdrawalPreview {
  pigmyAccountId: number;
  customerId?: number;
  branchId?: number;
  accountNo: string;
  legacyAccountNumber?: string;
  customerName?: string;
  memberName: string;
  cifNo: string;
  schemeName?: string;
  currentBalance: number;
  requestedAmount: number;
  currentCycleNumber: number;
  cycleStartDate: string;
  elapsedDays: number;
  elapsedMonths: number;
  appliedPenaltyRate: number;
  appliedPenaltyAmount: number;
  appliedInterestRate: number;
  appliedInterestAmount: number;
  verifiedProvisionedInterest?: number;
  provisionDebitAmount?: number;
  expenseDebitAmount?: number;
  schemeInterestPostingMethod?: string;
  netPaidAmount: number;
  remainingBalance: number;
  policyNote: string;
  calculationMethodLabel?: string;
  nextCycleStartDate: string;
  fixedMaturityDate: string;
  hasDirectLien?: boolean;
  directLienLoanAccountId?: number | null;
  directLienLoanNo?: string | null;
  directLienAmount?: number;
  freeWithdrawableBalance?: number;
  hasActiveLoanLien: boolean;
  totalLoanLiability: number;
  activeLoans: ActiveLoan[];
  schemeLiabilityLedgerId?: number | null;
  schemeLiabilityLedgerName?: string | null;
  schemePrematureDeductionLedgerId?: number | null;
  schemePrematureDeductionLedgerName?: string | null;
  schemeInterestExpenseLedgerId?: number | null;
  schemeInterestExpenseLedgerName?: string | null;
  schemeInterestPayableLedgerId?: number | null;
  schemeInterestPayableLedgerName?: string | null;
  schemeCommissionExpenseLedgerId?: number | null;
  schemeCommissionExpenseLedgerName?: string | null;
}

interface WithdrawalHistoryItem {
  withdrawalID: number;
  withdrawalDate: string;
  cycleNumber: number;
  cycleStartSnapshot: string;
  elapsedDays: number;
  elapsedMonths: number;
  requestedAmount: number;
  penaltyRate: number;
  penaltyAmount: number;
  interestRate: number;
  interestAmount: number;
  netPaidAmount: number;
  remainingBalance: number;
  paymentMode?: string;
  adjustInLoan?: boolean;
  loanAdjustedAmount?: number;
  surplusPayoutAmount?: number;
  voucherNo?: string;
  narration?: string;
  deductionLedgerName?: string;
  interestDebitLedgerName?: string;
  slabDescription?: string;
}

interface LedgerItem {
  ledgerID: number;
  ledgerName: string;
  accountType?: string;
  isActive?: boolean;
  accountGroup?: {
    groupID?: number;
    groupName?: string;
    natureOfGroup?: string;
  };
}

interface ReceiptSnapshot {
  type: 'Withdrawal' | 'Closure';
  date: string;
  accountNo: string;
  legacyAccountNo?: string;
  customerName: string;
  cifNo?: string;
  schemeName?: string;
  cycleNumber: number;
  principalAmount: number;
  penaltyAmount: number;
  deductionLedgerName?: string;
  interestAmount: number;
  interestDebitLedgerName?: string;
  loanAdjustedAmount: number;
  targetLoanNo?: string;
  surplusPayoutAmount: number;
  surplusPaymentMode?: string;
  netPayableAmount: number;
  remainingBalance: number;
  paymentMode: string;
  voucherNo: string;
  narration?: string;
}

type PaymentModeOption = 'Cash' | 'Bank' | 'Saving Transfer' | 'Adjust in Loan';
type SurplusModeOption = 'Cash' | 'Bank' | 'Saving Transfer';
type InterestDebitModeOption = 'Auto' | 'Expense' | 'Provision';

interface PigmyClosureMasterProps {
  voucherId?: number;
  isPassingMode?: boolean;
  onNavigate?: (tab: string, subTab?: string) => void;
  onClose?: () => void;
}

const isCashOrBankLedger = (l: LedgerItem): boolean => {
  const accType = (l.accountType || '').trim().toLowerCase();
  if (['cash', 'cash in hand', 'bank', 'bank account', 'bank accounts'].includes(accType)) return true;
  const gName = (l.accountGroup?.groupName || '').trim().toLowerCase();
  if (gName.includes('रोकड') || gName.includes('बँकेतील शिल्लक') || gName.includes('cash') || gName.includes('bank')) return true;
  return false;
};

const PigmyClosureMaster: React.FC<PigmyClosureMasterProps> = ({
  voucherId: propVoucherId,
  isPassingMode: propIsPassingMode,
  onNavigate,
  onClose
}) => {
  const { user, globalBranchId } = useAuth();
  const queryParams = new URLSearchParams(window.location.search);
  const voucherId = propVoucherId || (queryParams.get('voucherId') ? parseInt(queryParams.get('voucherId')!, 10) : undefined);
  const isPassingMode = propIsPassingMode ?? (queryParams.get('passingMode') === 'true');

  const [passingVoucherData, setPassingVoucherData] = useState<any>(null);
  const [passingDetailsData, setPassingDetailsData] = useState<any>(null);
  const [passingAccountData, setPassingAccountData] = useState<any>(null);
  const [passingLoading, setPassingLoading] = useState<boolean>(false);
  const [passingActionLoading, setPassingActionLoading] = useState<boolean>(false);
  const [rejectModalOpen, setRejectModalOpen] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');

  const [activeTab, setActiveTab] = useState<'withdrawal' | 'closure'>('withdrawal');
  const [accountNo, setAccountNo] = useState('');
  const [withdrawalAmount, setWithdrawalAmount] = useState('');
  const [pigmyAccounts, setPigmyAccounts] = useState<any[]>([]);
  const [pigmyAgents, setPigmyAgents] = useState<any[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<number>(0);
  const [accountsLoading, setAccountsLoading] = useState<boolean>(false);
  const [allLedgers, setAllLedgers] = useState<LedgerItem[]>([]);
  const [sansthaDetail, setSansthaDetail] = useState<any>(null);

  // Previews
  const [closurePreview, setClosurePreview] = useState<ClosurePreview | null>(null);
  const [withdrawalPreview, setWithdrawalPreview] = useState<WithdrawalPreview | null>(null);
  const [withdrawalHistory, setWithdrawalHistory] = useState<WithdrawalHistoryItem[]>([]);

  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];

  // Form States
  const [transactionDate, setTransactionDate] = useState<string>(activeBusinessDate);
  const [narration, setNarration] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentModeOption>('Cash');
  const [bankLedgerId, setBankLedgerId] = useState<number>(0);
  const [savingAccountId, setSavingAccountId] = useState<number>(0);
  const [customerSavingAccounts, setCustomerSavingAccounts] = useState<any[]>([]);
  const [referenceNo, setReferenceNo] = useState<string>('');

  // Editable Commission/Penalty & Pigmy Interest Debit States (Scheme defaults auto-selected, user can override)
  const [customPenaltyAmount, setCustomPenaltyAmount] = useState<string>('0');
  const [customPenaltyRateInput, setCustomPenaltyRateInput] = useState<string>('0');
  const [selectedDeductionLedgerId, setSelectedDeductionLedgerId] = useState<number>(0);
  const [customInterestAmount, setCustomInterestAmount] = useState<string>('0');
  const [interestDebitMode, setInterestDebitMode] = useState<InterestDebitModeOption>('Expense');
  const [selectedInterestDebitLedgerId, setSelectedInterestDebitLedgerId] = useState<number>(0);
  const [overrideReason, setOverrideReason] = useState<string>('');
  const [withdrawalPreviewLoading, setWithdrawalPreviewLoading] = useState<boolean>(false);
  const withdrawalPreviewReqSeq = useRef<number>(0);
  const manualEditForAmountRef = useRef<string>('');

  // Loan Adjustment & Surplus Payout States
  const [targetLoanAccountId, setTargetLoanAccountId] = useState<number>(0);
  const [loanAdjustAmountInput, setLoanAdjustAmountInput] = useState<string>('');
  const [surplusPaymentMode, setSurplusPaymentMode] = useState<SurplusModeOption>('Cash');
  const [surplusBankLedgerId, setSurplusBankLedgerId] = useState<number>(0);
  const [surplusSavingAccountId, setSurplusSavingAccountId] = useState<number>(0);

  const [managerOverride, setManagerOverride] = useState(false);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [receiptModalData, setReceiptModalData] = useState<ReceiptSnapshot | null>(null);
  const [voucherPreviewOpen, setVoucherPreviewOpen] = useState<boolean>(true);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [showDeductionLedgerOverride, setShowDeductionLedgerOverride] = useState<boolean>(false);
  const [showInterestLedgerOverride, setShowInterestLedgerOverride] = useState<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (user?.businessDate) {
      setTransactionDate(user.businessDate.split('T')[0]);
    }
  }, [user?.businessDate]);

  useEffect(() => {
    api.get('/api/Ledgers')
      .then((res) => {
        if (!isMountedRef.current) return;
        const list = Array.isArray(res.data) ? res.data.filter((l: any) => l.isActive !== false) : [];
        setAllLedgers(list);
      })
      .catch((err) => console.error('Failed to load ledgers:', err));

    api.get('/api/SansthaDetails')
      .then((res) => {
        if (!isMountedRef.current) return;
        if (Array.isArray(res.data) && res.data.length > 0) setSansthaDetail(res.data[0]);
        else if (res.data) setSansthaDetail(res.data);
      })
      .catch(() => {});
  }, []);

  const fetchCustomerSavingAccounts = async (custId?: number, cif?: string) => {
    try {
      const url = custId && custId > 0 ? `/api/SavingAccounts?customerId=${custId}` : '/api/SavingAccounts';
      const res = await api.get(url);
      if (!isMountedRef.current) return;
      let list = Array.isArray(res.data) ? res.data.filter((s: any) => s.status === 'Active') : [];
      if ((!custId || custId <= 0) && cif) {
        const cleanCif = cif.trim().toUpperCase();
        const cifFiltered = list.filter((s: any) => String(s.cifNo || s.customer?.cifNo || '').trim().toUpperCase() === cleanCif);
        if (cifFiltered.length > 0) list = cifFiltered;
      }
      setCustomerSavingAccounts(list);
      if (list.length > 0) {
        setSavingAccountId(list[0].savingAccountID);
        setSurplusSavingAccountId(list[0].savingAccountID);
      } else {
        setSavingAccountId(0);
        setSurplusSavingAccountId(0);
      }
    } catch (e) {
      console.error('Failed to load saving accounts for Pigmy transfer:', e);
      if (!isMountedRef.current) return;
      setCustomerSavingAccounts([]);
      setSavingAccountId(0);
      setSurplusSavingAccountId(0);
    }
  };

  const applySchemeDefaultsFromPreview = (
    preview: ClosurePreview | WithdrawalPreview,
    isClosureTab: boolean,
    preserveUserLedgers = false
  ) => {
    const schemeDedId = preview.schemePrematureDeductionLedgerId || preview.schemeCommissionExpenseLedgerId || 0;
    const schemeIntExpId = preview.schemeInterestExpenseLedgerId || 0;
    const schemeIntPayId = preview.schemeInterestPayableLedgerId || 0;

    if (isClosureTab) {
      const cp = preview as ClosurePreview;
      const penAmt = Number(cp.prematurePenaltyAmount ?? 0);
      const penRate = Number(cp.prematurePenaltyRate ?? 0);
      const intAmt = Number(cp.prematureInterestAmount ?? 0);
      const provAmt = Number(cp.verifiedProvisionedInterest ?? 0);
      const hasProv = provAmt > 0 && schemeIntPayId > 0;
      const defaultIntMode: InterestDebitModeOption = hasProv
        ? 'Auto'
        : (schemeIntExpId > 0 ? 'Expense' : (schemeIntPayId > 0 ? 'Provision' : 'Expense'));

      setCustomPenaltyAmount(String(penAmt));
      setCustomPenaltyRateInput(String(penRate));
      setCustomInterestAmount(String(intAmt));
      if (!preserveUserLedgers) {
        setSelectedDeductionLedgerId(schemeDedId);
        setInterestDebitMode(defaultIntMode);
        setSelectedInterestDebitLedgerId(
          defaultIntMode === 'Expense' ? (schemeIntExpId || schemeIntPayId) : (schemeIntPayId || schemeIntExpId)
        );
        setShowDeductionLedgerOverride(false);
        setShowInterestLedgerOverride(false);
      }

      if (cp.hasDirectLien) {
        setPaymentMode('Adjust in Loan');
        const directId = cp.directLienLoanAccountId || cp.activeLoans?.[0]?.loanAccountId || 0;
        setTargetLoanAccountId(directId);
        const selLoan = cp.activeLoans?.find((l) => l.loanAccountId === directId) || cp.activeLoans?.[0];
        if (selLoan) {
          const maxAdj = Math.min(cp.netPayable, selLoan.totalOutstanding);
          setLoanAdjustAmountInput(maxAdj.toFixed(2));
        }
      } else {
        setPaymentMode('Cash');
        setTargetLoanAccountId(cp.activeLoans?.[0]?.loanAccountId || 0);
        setLoanAdjustAmountInput('');
      }
    } else {
      const hasWithdrawalFields = typeof (preview as WithdrawalPreview).requestedAmount === 'number';
      if (hasWithdrawalFields) {
        const wp = preview as WithdrawalPreview;
        const penAmt = Number(wp.appliedPenaltyAmount ?? 0);
        const penRate = Number(wp.appliedPenaltyRate ?? 0);
        const intAmt = Number(wp.appliedInterestAmount ?? 0);
        const provAmt = Number(wp.verifiedProvisionedInterest ?? 0);
        const hasProv = provAmt > 0 && schemeIntPayId > 0;
        const defaultIntMode: InterestDebitModeOption = hasProv
          ? 'Auto'
          : (schemeIntExpId > 0 ? 'Expense' : (schemeIntPayId > 0 ? 'Provision' : 'Expense'));

        setCustomPenaltyAmount(String(penAmt));
        setCustomPenaltyRateInput(String(penRate));
        setCustomInterestAmount(String(intAmt));
        if (!preserveUserLedgers) {
          setSelectedDeductionLedgerId(schemeDedId);
          setInterestDebitMode(defaultIntMode);
          setSelectedInterestDebitLedgerId(
            defaultIntMode === 'Expense' ? (schemeIntExpId || schemeIntPayId) : (schemeIntPayId || schemeIntExpId)
          );
          setShowDeductionLedgerOverride(false);
          setShowInterestLedgerOverride(false);
        }

        const directId = wp.directLienLoanAccountId || wp.activeLoans?.[0]?.loanAccountId || 0;
        setTargetLoanAccountId(directId);
        const selLoan = wp.activeLoans?.find((l) => l.loanAccountId === directId) || wp.activeLoans?.[0];
        if (selLoan && paymentMode === 'Adjust in Loan') {
          setLoanAdjustAmountInput(Math.min(wp.netPaidAmount, selLoan.totalOutstanding).toFixed(2));
        }
      } else {
        // Initial account load on Withdrawal tab (before amount is entered): seed scheme ledgers & slab rate
        const cp = preview as ClosurePreview;
        const provAmt = Number(cp.verifiedProvisionedInterest ?? 0);
        const hasProv = provAmt > 0 && schemeIntPayId > 0;
        const defaultIntMode: InterestDebitModeOption = hasProv
          ? 'Auto'
          : (schemeIntExpId > 0 ? 'Expense' : (schemeIntPayId > 0 ? 'Provision' : 'Expense'));

        setCustomPenaltyAmount('0');
        setCustomPenaltyRateInput(String(cp.prematurePenaltyRate ?? 0));
        setCustomInterestAmount('0');
        if (!preserveUserLedgers) {
          setSelectedDeductionLedgerId(schemeDedId);
          setInterestDebitMode(defaultIntMode);
          setSelectedInterestDebitLedgerId(
            defaultIntMode === 'Expense' ? (schemeIntExpId || schemeIntPayId) : (schemeIntPayId || schemeIntExpId)
          );
          setShowDeductionLedgerOverride(false);
          setShowInterestLedgerOverride(false);
        }
        const directId = cp.directLienLoanAccountId || cp.activeLoans?.[0]?.loanAccountId || 0;
        setTargetLoanAccountId(directId);
      }
    }
    setOverrideReason('');
  };

  const loadPassingClosure = async (vId: number) => {
    setPassingLoading(true);
    try {
      const res = await api.get(`/api/PigmyClosure/by-voucher/${vId}`);
      if (!isMountedRef.current) return;
      const { pigmyAccount, closureDetails, voucher } = res.data;
      setPassingVoucherData(voucher);
      setPassingDetailsData(closureDetails);
      setPassingAccountData(pigmyAccount);

      if (pigmyAccount?.accountNo) {
        setAccountNo(pigmyAccount.accountNo);
        if (closureDetails?.closureType === 'Withdrawal') {
          setActiveTab('withdrawal');
          setWithdrawalAmount(String(closureDetails.requestedAmount ?? ''));
        } else {
          setActiveTab('closure');
        }
        if (closureDetails?.narration) {
          setNarration(closureDetails.narration);
        }
        fetchWithdrawalsHistory(pigmyAccount.accountNo);
      }
    } catch (err: any) {
      console.error('Error loading Pigmy closure voucher:', err);
      if (isMountedRef.current) {
        toast.error('व्हाउचर लोड करताना त्रुटी आली: ' + (err.response?.data?.message || err.message));
      }
    } finally {
      if (isMountedRef.current) setPassingLoading(false);
    }
  };

  const handlePassVoucher = async () => {
    if (!voucherId) return;
    if (!window.confirm('आपण खात्रीपूर्वक हे पिग्मी व्हाउचर मंजूर व पास करू इच्छिता?')) return;
    setPassingActionLoading(true);
    try {
      await api.post('/api/VoucherPosting/Post', {
        voucherIds: [voucherId],
        approvedBy: user?.userID || 1,
        businessDate: activeBusinessDate
      });
      toast.success('व्हाउचर यशस्वीरीत्या मंजूर व पास करण्यात आले!');
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      toast.error('व्हाउचर पास करताना त्रुटी: ' + (err.response?.data?.message || err.response?.data || err.message));
    } finally {
      setPassingActionLoading(false);
    }
  };

  const handleRejectVoucher = async () => {
    if (!voucherId) return;
    if (!rejectReason.trim()) {
      toast.error('कृपया नामंजूर / रद्द करण्याचे कारण नमूद करा.');
      return;
    }
    setPassingActionLoading(true);
    try {
      await api.delete(`/api/VoucherPosting/${voucherId}?reason=${encodeURIComponent(rejectReason.trim())}`);
      toast.success('व्हाउचर यशस्वीरित्या नामंजूर / रद्द करून खात्याची स्थिती पूर्ववत करण्यात आली!');
      setRejectModalOpen(false);
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      toast.error('व्हाउचर रद्द करताना त्रुटी: ' + (err.response?.data?.message || err.response?.data || err.message));
    } finally {
      setPassingActionLoading(false);
    }
  };

  useEffect(() => {
    if (voucherId) {
      loadPassingClosure(voucherId);
    }
  }, [voucherId]);

  const fetchWithdrawalsHistory = async (accNo: string) => {
    try {
      const res = await api.get(`/api/PigmyClosure/WithdrawalsHistory/${encodeURIComponent(accNo.trim())}`);
      if (!isMountedRef.current) return;
      setWithdrawalHistory(res.data || []);
    } catch {
      if (!isMountedRef.current) return;
      setWithdrawalHistory([]);
    }
  };

  const fetchActivePigmyAccounts = async (autoSelectFromUrl = false) => {
    setAccountsLoading(true);
    try {
      const effBranch = getEffectiveBranchId(user, globalBranchId);
      const branchQuery = typeof effBranch === 'number' && effBranch > 0 ? { branchId: effBranch } : {};
      const [accRes, agRes] = await Promise.all([
        api.get('/api/PigmyAccounts', {
          params: { excludeClosed: true, sortOrder: 'asc', lightweight: true, ...branchQuery }
        }),
        api.get('/api/PigmyAgents').catch(() => ({ data: [] }))
      ]);
      if (!isMountedRef.current) return;

      const rawAccs = Array.isArray(accRes.data) ? accRes.data.filter((a: any) => a.status !== 'Closed') : [];
      rawAccs.sort((a: any, b: any) => {
        const aLeg = String(a.legacyAccountNumber || a.oldAccountNo || '').trim();
        const bLeg = String(b.legacyAccountNumber || b.oldAccountNo || '').trim();
        if (aLeg && bLeg) return aLeg.localeCompare(bLeg, undefined, { numeric: true, sensitivity: 'base' });
        if (aLeg && !bLeg) return -1;
        if (!aLeg && bLeg) return 1;
        return String(a.accountNo || '').localeCompare(String(b.accountNo || ''), undefined, { numeric: true });
      });
      setPigmyAccounts(rawAccs);

      const rawAgents = Array.isArray(agRes.data) ? agRes.data : [];
      const filteredAgents = typeof effBranch === 'number' && effBranch > 0
        ? rawAgents.filter((ag: any) => !ag.branchID || Number(ag.branchID) === effBranch)
        : rawAgents;
      setPigmyAgents(filteredAgents);

      if (autoSelectFromUrl && !voucherId && rawAccs.length > 0) {
        const urlParams = new URLSearchParams(window.location.search);
        const targetAccNo = (urlParams.get('accountNo') || '').trim();
        const targetAccId = parseInt(urlParams.get('accountId') || '0', 10);
        const targetCustId = parseInt(urlParams.get('customerId') || '0', 10);
        const targetCif = (urlParams.get('cifNo') || '').trim().toUpperCase();

        if (targetAccNo || targetAccId > 0 || targetCustId > 0 || targetCif) {
          const matched = rawAccs.find((a: any) =>
            (targetAccNo && (a.accountNo === targetAccNo || a.legacyAccountNumber === targetAccNo || a.oldAccountNo === targetAccNo)) ||
            (targetAccId > 0 && Number(a.pigmyAccountID) === targetAccId) ||
            (targetCustId > 0 && Number(a.customerID) === targetCustId) ||
            (targetCif && String(a.customer?.cifNo || '').trim().toUpperCase() === targetCif)
          );
          if (matched?.accountNo && isMountedRef.current) {
            setAccountNo(matched.accountNo);
            handleSearch(matched.accountNo);
          }
        }
      }
    } catch (err) {
      console.error('Failed to load active Pigmy accounts:', err);
    } finally {
      if (isMountedRef.current) setAccountsLoading(false);
    }
  };

  useEffect(() => {
    if (!isPassingMode) {
      fetchActivePigmyAccounts(true);
    }
  }, [globalBranchId, user?.branchID, isPassingMode]);

  const accountOptions: SearchableSelectOption[] = useMemo(() => {
    const baseList = selectedAgentId > 0
      ? pigmyAccounts.filter((a: any) => Number(a.pigmyAgentID) === selectedAgentId)
      : pigmyAccounts;

    return baseList.map((a: any) => {
      const custName = (
        a.customerName ||
        a.fullName ||
        [a.customer?.firstName, a.customer?.middleName, a.customer?.lastName].filter(Boolean).join(' ')
      ).trim() || 'पिग्मी खातेदार';
      const engName = [a.customer?.firstNameEng, a.customer?.middleNameEng, a.customer?.lastNameEng].filter(Boolean).join(' ').trim();
      const legacyNo = String(a.legacyAccountNumber || a.oldAccountNo || a.previousAccountNo || '').trim();
      const dispNo = String(a.formattedAccountNo || a.accountNo || '').trim();
      const cif = String(a.customer?.cifNo || '').trim();
      const scheme = String(a.pigmyScheme?.schemeName || '').trim();
      const agent = String(a.pigmyAgent?.agentName || '').trim();
      const mobile = String(a.customer?.mobileNo || '').trim();
      const bal = Number(a.totalDepositedAmount || 0);

      return {
        value: String(a.accountNo || ''),
        label: `${custName} — ${dispNo}${legacyNo ? ` [जुना क्र.: ${legacyNo}]` : ''}`,
        subLabel: [
          cif ? `CIF: ${cif}` : '',
          scheme ? `योजना: ${scheme}` : '',
          agent ? `एजंट: ${agent}` : '',
          mobile ? `मो.: ${mobile}` : '',
          engName
        ].filter(Boolean).join(' • '),
        badge: `शिल्लक: ₹ ${bal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        badgeColor: 'bg-emerald-50 text-emerald-800 border-emerald-300'
      };
    });
  }, [pigmyAccounts, selectedAgentId]);

  const handleSearch = async (overrideAccNo?: string | React.MouseEvent | React.KeyboardEvent) => {
    const lookupNo = (typeof overrideAccNo === 'string' ? overrideAccNo : accountNo).trim();
    if (!lookupNo) return;
    setLoading(true);
    setMessage('');
    setClosurePreview(null);
    setWithdrawalPreview(null);
    setWithdrawalHistory([]);
    setManagerOverride(false);
    manualEditForAmountRef.current = '';
    setSelectedDeductionLedgerId(0);
    setSelectedInterestDebitLedgerId(0);
    setShowDeductionLedgerOverride(false);
    setShowInterestLedgerOverride(false);

    try {
      const effBranch = getEffectiveBranchId(user, globalBranchId);
      const previewParams: any = { asOfDate: transactionDate };
      if (typeof effBranch === 'number' && effBranch > 0) previewParams.branchId = effBranch;

      const [cRes, hRes] = await Promise.all([
        api.get(`/api/PigmyClosure/Preview/${encodeURIComponent(lookupNo)}`, { params: previewParams }),
        api.get(`/api/PigmyClosure/WithdrawalsHistory/${encodeURIComponent(lookupNo)}`).catch(() => ({ data: [] }))
      ]);
      if (!isMountedRef.current) return;
      setClosurePreview(cRes.data);
      if (cRes.data?.accountNo) setAccountNo(cRes.data.accountNo);
      setWithdrawalHistory(hRes.data || []);
      fetchCustomerSavingAccounts(cRes.data?.customerId, cRes.data?.cifNo);
      applySchemeDefaultsFromPreview(cRes.data, activeTab === 'closure');
      toast.success('पिग्मी खाते माहिती व सायकल इतिहास लोड झाला.');
    } catch (error: any) {
      if (!isMountedRef.current) return;
      const errMsg = error.response?.data?.message || error.response?.data || 'खाते शोधताना त्रुटी आली किंवा खाते सापडले नाही.';
      setMessage(typeof errMsg === 'string' ? errMsg : 'खाते शोधताना त्रुटी आली.');
      toast.error(typeof errMsg === 'string' ? errMsg : 'खाते शोधताना त्रुटी आली.');
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  };

  const handlePreviewWithdrawal = async (amountToTest?: number, silent = false, preserveUserLedgers = false) => {
    const amt = amountToTest ?? parseFloat(withdrawalAmount);
    if (isNaN(amt) || amt <= 0) {
      if (!silent) toast.error('कृपया वैध विड्रॉल रक्कम टाका.');
      return;
    }
    if (closurePreview && amt > closurePreview.totalDepositedAmount) {
      if (!silent) toast.error(`खात्यात फक्त ₹${closurePreview.totalDepositedAmount.toLocaleString('en-IN')} जमा आहेत.`);
      return;
    }

    const reqId = ++withdrawalPreviewReqSeq.current;
    if (silent) setWithdrawalPreviewLoading(true);
    else setLoading(true);

    try {
      const effBranch = getEffectiveBranchId(user, globalBranchId);
      const wdrParams: any = { amount: amt, asOfDate: transactionDate };
      if (typeof effBranch === 'number' && effBranch > 0) wdrParams.branchId = effBranch;

      const lookupAcc = (closurePreview?.accountNo || accountNo).trim();
      const res = await api.get(`/api/PigmyClosure/PreviewWithdrawal/${encodeURIComponent(lookupAcc)}`, {
        params: wdrParams
      });
      if (!isMountedRef.current || reqId !== withdrawalPreviewReqSeq.current) return;
      setWithdrawalPreview(res.data);
      applySchemeDefaultsFromPreview(res.data, false, preserveUserLedgers);
    } catch (err: any) {
      if (!isMountedRef.current || reqId !== withdrawalPreviewReqSeq.current) return;
      if (!silent) {
        const msg = err.response?.data?.message || err.response?.data || 'विड्रॉल तपासताना त्रुटी आली.';
        toast.error(typeof msg === 'string' ? msg : 'विड्रॉल तपासताना त्रुटी आली.');
      }
    } finally {
      if (isMountedRef.current && reqId === withdrawalPreviewReqSeq.current) {
        if (silent) setWithdrawalPreviewLoading(false);
        else setLoading(false);
      }
    }
  };

  // Debounced auto-preview whenever withdrawal amount changes on Partial Withdrawal tab
  useEffect(() => {
    if (isPassingMode || activeTab !== 'withdrawal' || !closurePreview) return;
    const amt = parseFloat(withdrawalAmount);
    if (isNaN(amt) || amt <= 0) {
      withdrawalPreviewReqSeq.current += 1;
      setWithdrawalPreview(null);
      setCustomPenaltyAmount('0');
      setCustomInterestAmount('0');
      setCustomPenaltyRateInput(String(closurePreview.prematurePenaltyRate ?? 0));
      setWithdrawalPreviewLoading(false);
      return;
    }
    if (amt > closurePreview.totalDepositedAmount) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (manualEditForAmountRef.current === withdrawalAmount) return;
      handlePreviewWithdrawal(amt, true, true);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [withdrawalAmount, activeTab, closurePreview?.accountNo, transactionDate, isPassingMode]);

  // Live computed settlement numbers for active tab
  const typedWithdrawalAmount = Math.max(0, Math.round((parseFloat(withdrawalAmount) || 0) * 100) / 100);
  const activePrincipal = activeTab === 'closure'
    ? (closurePreview?.totalDepositedAmount || 0)
    : typedWithdrawalAmount;

  const defaultPenalty = activeTab === 'closure'
    ? (closurePreview?.prematurePenaltyAmount || 0)
    : (withdrawalPreview && Math.abs(withdrawalPreview.requestedAmount - typedWithdrawalAmount) < 0.01
        ? (withdrawalPreview.appliedPenaltyAmount || 0)
        : Math.round(typedWithdrawalAmount * ((closurePreview?.prematurePenaltyRate || 0) / 100) * 100) / 100);

  const defaultPenaltyRate = activeTab === 'closure'
    ? (closurePreview?.prematurePenaltyRate ?? 0)
    : (withdrawalPreview?.appliedPenaltyRate ?? closurePreview?.prematurePenaltyRate ?? 0);

  const defaultInterest = activeTab === 'closure'
    ? (closurePreview?.prematureInterestAmount || 0)
    : (withdrawalPreview && Math.abs(withdrawalPreview.requestedAmount - typedWithdrawalAmount) < 0.01
        ? (withdrawalPreview.appliedInterestAmount || 0)
        : 0);

  const effectivePenalty = Math.max(0, Math.round((parseFloat(customPenaltyAmount) || 0) * 100) / 100);
  const effectiveInterest = Math.max(0, Math.round((parseFloat(customInterestAmount) || 0) * 100) / 100);
  const effectiveNetPayable = Math.max(0, Math.round((activePrincipal - effectivePenalty + effectiveInterest) * 100) / 100);
  const effectivePenaltyPct = activePrincipal > 0 ? ((effectivePenalty / activePrincipal) * 100).toFixed(2) : '0.00';

  const handlePenaltyAmountChange = (rawVal: string) => {
    manualEditForAmountRef.current = withdrawalAmount;
    withdrawalPreviewReqSeq.current += 1;
    setCustomPenaltyAmount(rawVal);
    const num = parseFloat(rawVal);
    if (!isNaN(num) && num >= 0 && activePrincipal > 0) {
      setCustomPenaltyRateInput(((num / activePrincipal) * 100).toFixed(2));
    } else if (rawVal === '' || num === 0) {
      setCustomPenaltyRateInput('0');
    }
  };

  const handlePenaltyRateChange = (rawPct: string) => {
    manualEditForAmountRef.current = withdrawalAmount;
    withdrawalPreviewReqSeq.current += 1;
    setCustomPenaltyRateInput(rawPct);
    const pct = parseFloat(rawPct);
    if (!isNaN(pct) && pct >= 0) {
      const calcAmt = activePrincipal > 0 ? Math.round(activePrincipal * (pct / 100) * 100) / 100 : 0;
      setCustomPenaltyAmount(String(calcAmt));
    } else if (rawPct === '') {
      setCustomPenaltyAmount('0');
    }
  };

  const handleInterestAmountChange = (rawVal: string) => {
    manualEditForAmountRef.current = withdrawalAmount;
    withdrawalPreviewReqSeq.current += 1;
    setCustomInterestAmount(rawVal);
  };

  const activeLoanList = (activeTab === 'closure' ? closurePreview?.activeLoans : withdrawalPreview?.activeLoans) || closurePreview?.activeLoans || [];
  const selectedLoan = activeLoanList.find((l) => l.loanAccountId === targetLoanAccountId) || activeLoanList[0] || null;
  const maxLoanAdjustable = selectedLoan ? Math.min(effectiveNetPayable, selectedLoan.totalOutstanding) : 0;
  const effectiveLoanAdjustAmount = paymentMode === 'Adjust in Loan' && selectedLoan
    ? Math.min(
        Math.max(0, loanAdjustAmountInput !== '' ? (parseFloat(loanAdjustAmountInput) || 0) : maxLoanAdjustable),
        maxLoanAdjustable
      )
    : 0;
  const effectiveSurplusAmount = paymentMode === 'Adjust in Loan'
    ? Math.max(0, Math.round((effectiveNetPayable - effectiveLoanAdjustAmount) * 100) / 100)
    : 0;

  // Sync Loan Adjustment amount when NetPayable or Target Loan changes
  useEffect(() => {
    if (paymentMode === 'Adjust in Loan' && selectedLoan) {
      const maxAdj = Math.min(effectiveNetPayable, selectedLoan.totalOutstanding);
      if (activeTab === 'closure' && closurePreview?.hasDirectLien) {
        setLoanAdjustAmountInput(maxAdj.toFixed(2));
      } else if (!loanAdjustAmountInput || parseFloat(loanAdjustAmountInput) > maxAdj) {
        setLoanAdjustAmountInput(maxAdj.toFixed(2));
      }
    }
  }, [paymentMode, targetLoanAccountId, effectiveNetPayable]);

  const resolveLedgerNameById = (id?: number | null, fallback?: string | null) => {
    if (!id || id <= 0) return fallback || 'मॅप नाही (Unmapped)';
    const found = allLedgers.find((l) => l.ledgerID === id);
    return found ? `${found.ledgerName} (#${found.ledgerID})` : (fallback || `Ledger #${id}`);
  };

  // Scheme-mapped GL Ledgers (always available from closurePreview as fallback on Withdrawal tab)
  const activePreviewObj = (activeTab === 'closure' ? closurePreview : withdrawalPreview) || closurePreview;
  const schemeDeductionLedgerId =
    activePreviewObj?.schemePrematureDeductionLedgerId ||
    activePreviewObj?.schemeCommissionExpenseLedgerId ||
    0;
  const schemeDeductionLedgerName =
    activePreviewObj?.schemePrematureDeductionLedgerId
      ? (activePreviewObj?.schemePrematureDeductionLedgerName || '')
      : (activePreviewObj?.schemeCommissionExpenseLedgerName || '');
  const schemeInterestExpenseLedgerId = activePreviewObj?.schemeInterestExpenseLedgerId || 0;
  const schemeInterestExpenseLedgerName = activePreviewObj?.schemeInterestExpenseLedgerName || '';
  const schemeInterestPayableLedgerId = activePreviewObj?.schemeInterestPayableLedgerId || 0;
  const schemeInterestPayableLedgerName = activePreviewObj?.schemeInterestPayableLedgerName || '';
  const verifiedProvisionedInterest = activeTab === 'closure'
    ? (closurePreview?.verifiedProvisionedInterest || 0)
    : (withdrawalPreview?.verifiedProvisionedInterest ?? closurePreview?.verifiedProvisionedInterest ?? 0);

  const effectiveDeductionLedgerId = selectedDeductionLedgerId > 0 ? selectedDeductionLedgerId : schemeDeductionLedgerId;
  const isAutoSplitActive =
    interestDebitMode === 'Auto' &&
    verifiedProvisionedInterest > 0 &&
    schemeInterestPayableLedgerId > 0;

  const autoProvisionDebit = isAutoSplitActive
    ? (activeTab === 'closure'
        ? verifiedProvisionedInterest
        : Math.min(Math.max(0, effectiveInterest), verifiedProvisionedInterest))
    : 0;
  const autoExpenseDebit = isAutoSplitActive
    ? Math.max(0, Math.round((effectiveInterest - autoProvisionDebit) * 100) / 100)
    : 0;
  const autoExcessProvisionReversal = isAutoSplitActive && activeTab === 'closure' && verifiedProvisionedInterest > effectiveInterest
    ? Math.round((verifiedProvisionedInterest - effectiveInterest) * 100) / 100
    : 0;

  const schemeDefaultInterestLedgerId = (interestDebitMode === 'Provision' || interestDebitMode === 'Auto')
    ? (schemeInterestPayableLedgerId || schemeInterestExpenseLedgerId)
    : (schemeInterestExpenseLedgerId || schemeInterestPayableLedgerId);
  const schemeDefaultInterestLedgerName = (interestDebitMode === 'Provision' || interestDebitMode === 'Auto')
    ? (schemeInterestPayableLedgerName || schemeInterestExpenseLedgerName)
    : (schemeInterestExpenseLedgerName || schemeInterestPayableLedgerName);
  const effectiveInterestLedgerId = isAutoSplitActive
    ? schemeDefaultInterestLedgerId
    : (selectedInterestDebitLedgerId > 0 ? selectedInterestDebitLedgerId : schemeDefaultInterestLedgerId);

  const isAmountOverridden =
    Math.abs(effectivePenalty - defaultPenalty) > 0.009 ||
    Math.abs(effectiveInterest - defaultInterest) > 0.009 ||
    (effectivePenalty > 0 && schemeDeductionLedgerId > 0 && effectiveDeductionLedgerId !== schemeDeductionLedgerId) ||
    (!isAutoSplitActive && effectiveInterest > 0 && schemeDefaultInterestLedgerId > 0 && effectiveInterestLedgerId !== schemeDefaultInterestLedgerId);

  // Eligible GL Ledgers matching backend PigmySettlementHelper validations
  const deductionLedgerOptions = useMemo(() => {
    return allLedgers
      .filter((l) => {
        if (l.ledgerID === schemeDeductionLedgerId && schemeDeductionLedgerId > 0) return true;
        if (isCashOrBankLedger(l)) return false;
        const nature = (l.accountGroup?.natureOfGroup || '').trim().toLowerCase();
        const accType = (l.accountType || '').trim().toLowerCase();
        const isIncomeOrExpense =
          nature === 'income' ||
          nature === 'expenses' ||
          accType === 'income' ||
          accType === 'expenses' ||
          accType === 'expense';
        if (isIncomeOrExpense) return true;
        const isLoanOrDeposit =
          accType === 'loan' ||
          accType === 'deposits' ||
          accType === 'savings' ||
          nature === 'assets' ||
          nature === 'liabilities';
        return !isLoanOrDeposit;
      })
      .sort((a, b) => {
        if (a.ledgerID === schemeDeductionLedgerId) return -1;
        if (b.ledgerID === schemeDeductionLedgerId) return 1;
        return a.ledgerName.localeCompare(b.ledgerName);
      });
  }, [allLedgers, schemeDeductionLedgerId]);

  const interestDebitLedgerOptions = useMemo(() => {
    const pinnedIds = new Set<number>([schemeInterestExpenseLedgerId, schemeInterestPayableLedgerId].filter((id) => id > 0));
    return allLedgers
      .filter((l) => {
        if (pinnedIds.has(l.ledgerID)) return true;
        if (isCashOrBankLedger(l)) return false;
        const nature = (l.accountGroup?.natureOfGroup || '').trim().toLowerCase();
        const accType = (l.accountType || '').trim().toLowerCase();
        if (interestDebitMode === 'Provision') {
          return nature === 'liabilities' || nature === 'expenses' || accType === 'liabilities' || accType === 'expenses' || accType === 'expense';
        }
        return nature === 'expenses' || accType === 'expenses' || accType === 'expense' || nature === 'liabilities';
      })
      .sort((a, b) => {
        if (a.ledgerID === schemeDefaultInterestLedgerId) return -1;
        if (b.ledgerID === schemeDefaultInterestLedgerId) return 1;
        return a.ledgerName.localeCompare(b.ledgerName);
      });
  }, [allLedgers, interestDebitMode, schemeInterestExpenseLedgerId, schemeInterestPayableLedgerId, schemeDefaultInterestLedgerId]);

  const handleInterestDebitModeChange = (mode: InterestDebitModeOption) => {
    setInterestDebitMode(mode);
    const nextDefault = (mode === 'Provision' || mode === 'Auto')
      ? (schemeInterestPayableLedgerId || schemeInterestExpenseLedgerId)
      : (schemeInterestExpenseLedgerId || schemeInterestPayableLedgerId);
    if (nextDefault > 0) {
      setSelectedInterestDebitLedgerId(nextDefault);
    }
  };

  // Live Voucher Preview Lines
  const voucherPreviewLines = useMemo(() => {
    const activePreview = activePreviewObj;
    if (!activePreview || activePrincipal <= 0) return [];

    const lines: Array<{ drCr: 'Dr' | 'Cr'; ledgerLabel: string; amount: number; warning?: boolean }> = [];
    lines.push({
      drCr: 'Dr',
      ledgerLabel: `पिग्मी ठेव देयता: ${resolveLedgerNameById(activePreview.schemeLiabilityLedgerId, activePreview.schemeLiabilityLedgerName)}`,
      amount: activePrincipal,
      warning: !activePreview.schemeLiabilityLedgerId
    });

    if (isAutoSplitActive) {
      if (autoProvisionDebit > 0) {
        lines.push({
          drCr: 'Dr',
          ledgerLabel: `देणे पिग्मी व्याज तरतूद: ${resolveLedgerNameById(schemeInterestPayableLedgerId, schemeInterestPayableLedgerName)}`,
          amount: autoProvisionDebit,
          warning: !schemeInterestPayableLedgerId
        });
      }
      if (autoExpenseDebit > 0) {
        lines.push({
          drCr: 'Dr',
          ledgerLabel: `चालू पिग्मी व्याज खर्च: ${resolveLedgerNameById(schemeInterestExpenseLedgerId, schemeInterestExpenseLedgerName)}`,
          amount: autoExpenseDebit,
          warning: !schemeInterestExpenseLedgerId
        });
      }
      if (autoExcessProvisionReversal > 0) {
        lines.push({
          drCr: 'Cr',
          ledgerLabel: `जादा तरतूद रिव्हर्सल (व्याज खर्च जमा): ${resolveLedgerNameById(schemeInterestExpenseLedgerId, schemeInterestExpenseLedgerName)}`,
          amount: autoExcessProvisionReversal,
          warning: !schemeInterestExpenseLedgerId
        });
      }
    } else if (effectiveInterest > 0) {
      lines.push({
        drCr: 'Dr',
        ledgerLabel: `पिग्मी व्याज नावे (${interestDebitMode === 'Provision' ? 'देणे व्याज तरतूद' : 'व्याज खर्च'}): ${resolveLedgerNameById(effectiveInterestLedgerId, schemeDefaultInterestLedgerName)}`,
        amount: effectiveInterest,
        warning: !effectiveInterestLedgerId
      });
    }

    if (effectivePenalty > 0) {
      lines.push({
        drCr: 'Cr',
        ledgerLabel: `पिग्मी कमिशन कपात: ${resolveLedgerNameById(effectiveDeductionLedgerId, schemeDeductionLedgerName)}`,
        amount: effectivePenalty,
        warning: !effectiveDeductionLedgerId
      });
    }

    if (paymentMode === 'Adjust in Loan') {
      if (effectiveLoanAdjustAmount > 0) {
        lines.push({
          drCr: 'Cr',
          ledgerLabel: `कर्ज वसुली समायोजन (${selectedLoan?.loanAccountNo || 'कर्ज खाते'} — दंड/व्याज/मुद्दल Waterfall)`,
          amount: effectiveLoanAdjustAmount,
          warning: !selectedLoan
        });
      }
      if (effectiveSurplusAmount > 0) {
        const sLabel = surplusPaymentMode === 'Bank'
          ? `शिल्लक बँक परतावा: ${resolveLedgerNameById(surplusBankLedgerId)}`
          : surplusPaymentMode === 'Saving Transfer'
            ? `शिल्लक बचत खाते जमा (चेकर पासिंगनंतर जमा)`
            : `शिल्लक रोख परतावा (Branch Cash GL)`;
        lines.push({
          drCr: 'Cr',
          ledgerLabel: sLabel,
          amount: effectiveSurplusAmount
        });
      }
    } else if (effectiveNetPayable > 0) {
      const pLabel = paymentMode === 'Bank'
        ? `बँक खाते परतावा: ${resolveLedgerNameById(bankLedgerId)}`
        : paymentMode === 'Saving Transfer'
          ? `बचत खाते वर्ग जमा (चेकर पासिंगनंतर जमा)`
          : `शाखा रोख खाते (Branch Cash-in-Hand GL)`;
      lines.push({
        drCr: 'Cr',
        ledgerLabel: pLabel,
        amount: effectiveNetPayable
      });
    }

    return lines;
  }, [
    activePreviewObj,
    activePrincipal,
    effectiveInterest,
    effectivePenalty,
    effectiveNetPayable,
    interestDebitMode,
    effectiveInterestLedgerId,
    schemeDefaultInterestLedgerName,
    effectiveDeductionLedgerId,
    schemeDeductionLedgerName,
    paymentMode,
    bankLedgerId,
    selectedLoan,
    effectiveLoanAdjustAmount,
    effectiveSurplusAmount,
    surplusPaymentMode,
    surplusBankLedgerId,
    allLedgers,
    isAutoSplitActive,
    autoProvisionDebit,
    autoExpenseDebit,
    autoExcessProvisionReversal,
    schemeInterestPayableLedgerId,
    schemeInterestPayableLedgerName,
    schemeInterestExpenseLedgerId,
    schemeInterestExpenseLedgerName
  ]);

  const totalPreviewDr = voucherPreviewLines.filter((l) => l.drCr === 'Dr').reduce((s, l) => s + l.amount, 0);
  const totalPreviewCr = voucherPreviewLines.filter((l) => l.drCr === 'Cr').reduce((s, l) => s + l.amount, 0);
  const isVoucherBalanced = Math.abs(totalPreviewDr - totalPreviewCr) <= 0.01;

  const validateCommonInputs = (hasAmount: boolean, hasDirectLien: boolean, hasActiveLoan: boolean): boolean => {
    if (!hasAmount) return true;

    if (effectivePenalty > activePrincipal + effectiveInterest) {
      toast.error('कमिशन कपात रक्कम ही मुद्दल व व्याजाच्या बेरजेपेक्षा जास्त असू शकत नाही.');
      return false;
    }

    if (effectivePenalty > 0 && (!effectiveDeductionLedgerId || effectiveDeductionLedgerId <= 0)) {
      toast.error('कमिशन कपातीसाठी कृपया "कमिशन कपात खाते (Cr GL)" निवडा किंवा पिग्मी योजना मास्टरमध्ये मॅप करा.');
      return false;
    }

    if (effectiveInterest > 0 && (!effectiveInterestLedgerId || effectiveInterestLedgerId <= 0)) {
      toast.error('पिग्मी व्याज नावेसाठी कृपया "पिग्मी व्याज नावे खाते (Dr GL)" निवडा किंवा पिग्मी योजना मास्टरमध्ये मॅप करा.');
      return false;
    }

    if (hasActiveLoan && paymentMode !== 'Adjust in Loan' && !managerOverride) {
      toast.error('सक्रिय कर्ज बाकी असताना कृपया "कर्ज खात्यात समायोजन" निवडा किंवा व्यवस्थापक संमती द्या.');
      return false;
    }

    if (paymentMode === 'Bank' && effectiveNetPayable > 0 && (!bankLedgerId || bankLedgerId <= 0)) {
      toast.error('बँक व्यवहारासाठी कृपया बँक जी.एल. खाते निवडा.');
      return false;
    }

    if (paymentMode === 'Saving Transfer' && effectiveNetPayable > 0 && (!savingAccountId || savingAccountId <= 0)) {
      toast.error('रक्कम वर्ग करण्यासाठी कृपया ग्राहकाचे सक्रिय बचत खाते निवडा.');
      return false;
    }

    if (paymentMode === 'Adjust in Loan') {
      if (!selectedLoan || effectiveLoanAdjustAmount <= 0) {
        toast.error('कर्ज समायोजनासाठी वैध सक्रिय कर्ज खाते आणि रक्कम निवडा.');
        return false;
      }
      if (activeTab === 'closure' && hasDirectLien && effectiveLoanAdjustAmount + 0.01 < maxLoanAdjustable) {
        toast.error(`तारण बोजा असल्याने किमान ₹${maxLoanAdjustable.toFixed(2)} रक्कम कर्जात समायोजित करणे आवश्यक आहे.`);
        return false;
      }
      if (effectiveSurplusAmount > 0) {
        if (surplusPaymentMode === 'Bank' && (!surplusBankLedgerId || surplusBankLedgerId <= 0)) {
          toast.error('शिल्लक परताव्यासाठी कृपया बँक जी.एल. लेजर निवडा.');
          return false;
        }
        if (surplusPaymentMode === 'Saving Transfer' && (!surplusSavingAccountId || surplusSavingAccountId <= 0)) {
          toast.error('शिल्लक परताव्यासाठी कृपया सक्रिय बचत खाते निवडा.');
          return false;
        }
      }
    }

    return true;
  };

  const handleExecuteWithdrawal = async () => {
    if (!closurePreview) return;
    if (typedWithdrawalAmount <= 0) {
      toast.error('कृपया वैध काढायची मुद्दल रक्कम (Withdrawal Principal) टाका.');
      return;
    }
    if (typedWithdrawalAmount > closurePreview.totalDepositedAmount) {
      toast.error(`खात्यात फक्त ₹${closurePreview.totalDepositedAmount.toLocaleString('en-IN')} जमा आहेत.`);
      return;
    }

    const baseCtx = withdrawalPreview || closurePreview;
    if (!validateCommonInputs(true, !!baseCtx.hasDirectLien, baseCtx.hasActiveLoanLien)) return;

    const remainingAfterWdr = Math.max(0, Math.round((closurePreview.totalDepositedAmount - typedWithdrawalAmount) * 100) / 100);
    const confirmMsg = `खाते '${closurePreview.accountNo}' मधून ₹${typedWithdrawalAmount.toLocaleString('en-IN')} विड्रॉल करायचे का?\n• काढायची मुद्दल: ₹${typedWithdrawalAmount.toLocaleString('en-IN')}\n• कमिशन कपात (-): ₹${effectivePenalty.toLocaleString('en-IN')}\n• पिग्मी व्याज नावे (+): ₹${effectiveInterest.toLocaleString('en-IN')}\n• निव्वळ देय परतावा: ₹${effectiveNetPayable.toLocaleString('en-IN')}\n• उर्वरित शिल्लक: ₹${remainingAfterWdr.toLocaleString('en-IN')} (नवीन सायकल #${closurePreview.currentCycleNumber + 1})`;
    if (!window.confirm(confirmMsg)) return;

    setLoading(true);
    try {
      const res = await api.post('/api/PigmyClosure/Withdraw', {
        accountNo: closurePreview.accountNo,
        amount: typedWithdrawalAmount,
        branchId: resolveWriteBranchId(user),
        withdrawalDate: transactionDate,
        paymentMode,
        bankLedgerId: paymentMode === 'Bank' ? bankLedgerId : null,
        savingAccountId: paymentMode === 'Saving Transfer' ? savingAccountId : null,
        referenceNo: referenceNo.trim() ? referenceNo.trim() : null,
        narration,
        managerOverrideConfirmed: managerOverride,
        customPenaltyAmount: effectivePenalty,
        deductionLedgerId: effectivePenalty > 0 && effectiveDeductionLedgerId > 0 ? effectiveDeductionLedgerId : null,
        customInterestAmount: effectiveInterest,
        interestDebitMode,
        interestDebitLedgerId: !isAutoSplitActive && effectiveInterest > 0 && effectiveInterestLedgerId > 0 ? effectiveInterestLedgerId : null,
        overrideReason: isAmountOverridden ? (overrideReason.trim() || 'मॅन्युअल कमिशन/व्याज दुरुस्ती') : null,
        adjustInLoan: paymentMode === 'Adjust in Loan',
        targetLoanAccountId: paymentMode === 'Adjust in Loan' ? selectedLoan?.loanAccountId : null,
        loanAdjustmentAmount: paymentMode === 'Adjust in Loan' ? effectiveLoanAdjustAmount : null,
        surplusPaymentMode: paymentMode === 'Adjust in Loan' && effectiveSurplusAmount > 0 ? surplusPaymentMode : null,
        surplusBankLedgerId: paymentMode === 'Adjust in Loan' && effectiveSurplusAmount > 0 && surplusPaymentMode === 'Bank' ? surplusBankLedgerId : null,
        surplusSavingAccountId: paymentMode === 'Adjust in Loan' && effectiveSurplusAmount > 0 && surplusPaymentMode === 'Saving Transfer' ? surplusSavingAccountId : null
      });

      const vNo = res.data?.voucherNo || '';
      const successMsg = (res.data?.message || 'विड्रॉल यशस्वी!') + (vNo ? ` (व्हाउचर क्र.: ${vNo})` : '');
      setMessage(successMsg);
      toast.success(successMsg);

      setReceiptModalData({
        type: 'Withdrawal',
        date: transactionDate,
        accountNo: closurePreview.accountNo,
        legacyAccountNo: closurePreview.legacyAccountNumber,
        customerName: closurePreview.customerName || closurePreview.memberName || '',
        cifNo: closurePreview.cifNo,
        schemeName: closurePreview.schemeName,
        cycleNumber: closurePreview.currentCycleNumber,
        principalAmount: typedWithdrawalAmount,
        penaltyAmount: effectivePenalty,
        deductionLedgerName: effectivePenalty > 0 ? resolveLedgerNameById(effectiveDeductionLedgerId, schemeDeductionLedgerName) : '',
        interestAmount: effectiveInterest,
        interestDebitLedgerName: effectiveInterest > 0 ? resolveLedgerNameById(effectiveInterestLedgerId, schemeDefaultInterestLedgerName) : '',
        loanAdjustedAmount: paymentMode === 'Adjust in Loan' ? effectiveLoanAdjustAmount : 0,
        targetLoanNo: paymentMode === 'Adjust in Loan' ? selectedLoan?.loanAccountNo : undefined,
        surplusPayoutAmount: paymentMode === 'Adjust in Loan' ? effectiveSurplusAmount : 0,
        surplusPaymentMode: paymentMode === 'Adjust in Loan' ? surplusPaymentMode : undefined,
        netPayableAmount: effectiveNetPayable,
        remainingBalance: remainingAfterWdr,
        paymentMode,
        voucherNo: vNo,
        narration
      });

      await handleSearch(closurePreview.accountNo);
      fetchActivePigmyAccounts(false);
      setWithdrawalPreview(null);
      setWithdrawalAmount('');
      setNarration('');
      setReferenceNo('');
    } catch (err: any) {
      const errMsg = err.response?.data?.message || err.response?.data || 'विड्रॉल करताना त्रुटी आली.';
      setMessage(typeof errMsg === 'string' ? errMsg : 'विड्रॉल करताना त्रुटी आली.');
      toast.error(typeof errMsg === 'string' ? errMsg : 'विड्रॉल करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const handleClose = async () => {
    if (!closurePreview) return;

    if (closurePreview.hasDirectLien && paymentMode !== 'Adjust in Loan') {
      toast.error(`या पिग्मी खात्यावर कर्ज क्र. '${closurePreview.directLienLoanNo || ''}' चा तारण बोजा आहे. कृपया "कर्ज खात्यात समायोजन (Adjust in Loan)" निवडा.`);
      return;
    }

    if (!validateCommonInputs(closurePreview.totalDepositedAmount > 0 || effectiveInterest > 0, !!closurePreview.hasDirectLien, closurePreview.hasActiveLoanLien)) {
      return;
    }

    const confirmMsg = `खाते '${closurePreview.accountNo}' कायमस्वरूपी बंद करायचे का?\n• जमा मुद्दल: ₹${closurePreview.totalDepositedAmount.toLocaleString('en-IN')}\n• कमिशन/दंड कपात: ₹${effectivePenalty.toLocaleString('en-IN')}\n• देय व्याज: ₹${effectiveInterest.toLocaleString('en-IN')}\n• निव्वळ देय परतावा: ₹${effectiveNetPayable.toLocaleString('en-IN')}`;
    if (!window.confirm(confirmMsg)) return;

    setLoading(true);
    try {
      const res = await api.post('/api/PigmyClosure/Close', {
        accountNo: closurePreview.accountNo,
        branchId: resolveWriteBranchId(user),
        closureDate: transactionDate,
        paymentMode,
        bankLedgerId: paymentMode === 'Bank' ? bankLedgerId : null,
        savingAccountId: paymentMode === 'Saving Transfer' ? savingAccountId : null,
        referenceNo: referenceNo.trim() ? referenceNo.trim() : null,
        narration,
        managerOverrideConfirmed: managerOverride,
        customPenaltyAmount: effectivePenalty,
        deductionLedgerId: effectivePenalty > 0 && effectiveDeductionLedgerId > 0 ? effectiveDeductionLedgerId : null,
        customInterestAmount: effectiveInterest,
        interestDebitMode,
        interestDebitLedgerId: !isAutoSplitActive && effectiveInterest > 0 && effectiveInterestLedgerId > 0 ? effectiveInterestLedgerId : null,
        overrideReason: isAmountOverridden ? (overrideReason.trim() || 'मॅन्युअल कमिशन/व्याज दुरुस्ती') : null,
        adjustInLoan: paymentMode === 'Adjust in Loan',
        targetLoanAccountId: paymentMode === 'Adjust in Loan' ? selectedLoan?.loanAccountId : null,
        loanAdjustmentAmount: paymentMode === 'Adjust in Loan' ? effectiveLoanAdjustAmount : null,
        surplusPaymentMode: paymentMode === 'Adjust in Loan' && effectiveSurplusAmount > 0 ? surplusPaymentMode : null,
        surplusBankLedgerId: paymentMode === 'Adjust in Loan' && effectiveSurplusAmount > 0 && surplusPaymentMode === 'Bank' ? surplusBankLedgerId : null,
        surplusSavingAccountId: paymentMode === 'Adjust in Loan' && effectiveSurplusAmount > 0 && surplusPaymentMode === 'Saving Transfer' ? surplusSavingAccountId : null
      });

      const vNo = res.data?.voucherNo || '';
      const successMsg = (res.data?.message || 'खाते यशस्वीरीत्या बंद झाले.') + (vNo ? ` (व्हाउचर क्र.: ${vNo})` : '');
      setMessage(successMsg);
      toast.success(successMsg);

      setReceiptModalData({
        type: 'Closure',
        date: transactionDate,
        accountNo: closurePreview.accountNo,
        legacyAccountNo: closurePreview.legacyAccountNumber,
        customerName: closurePreview.customerName || closurePreview.memberName || '',
        cifNo: closurePreview.cifNo,
        schemeName: closurePreview.schemeName,
        cycleNumber: closurePreview.currentCycleNumber,
        principalAmount: closurePreview.totalDepositedAmount,
        penaltyAmount: effectivePenalty,
        deductionLedgerName: effectivePenalty > 0 ? resolveLedgerNameById(effectiveDeductionLedgerId, schemeDeductionLedgerName) : '',
        interestAmount: effectiveInterest,
        interestDebitLedgerName: effectiveInterest > 0 ? resolveLedgerNameById(effectiveInterestLedgerId, schemeDefaultInterestLedgerName) : '',
        loanAdjustedAmount: paymentMode === 'Adjust in Loan' ? effectiveLoanAdjustAmount : 0,
        targetLoanNo: paymentMode === 'Adjust in Loan' ? selectedLoan?.loanAccountNo : undefined,
        surplusPayoutAmount: paymentMode === 'Adjust in Loan' ? effectiveSurplusAmount : 0,
        surplusPaymentMode: paymentMode === 'Adjust in Loan' ? surplusPaymentMode : undefined,
        netPayableAmount: effectiveNetPayable,
        remainingBalance: 0,
        paymentMode,
        voucherNo: vNo,
        narration
      });

      setClosurePreview(null);
      setAccountNo('');
      fetchActivePigmyAccounts(false);
      setNarration('');
      setPaymentMode('Cash');
      setBankLedgerId(0);
      setReferenceNo('');
      setManagerOverride(false);
    } catch (err: any) {
      const errMsg = err.response?.data?.message || err.response?.data || 'खाते बंद करताना सर्व्हर त्रुटी आली.';
      setMessage(typeof errMsg === 'string' ? errMsg : 'खाते बंद करताना त्रुटी आली.');
      toast.error(typeof errMsg === 'string' ? errMsg : 'खाते बंद करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const formatINR = (val: number) =>
    Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const ctrlClass =
    'w-full h-8 text-xs border border-gray-300 rounded-sm px-2 bg-white text-slate-900 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 disabled:bg-slate-100 disabled:text-slate-600';
  const segBase =
    'flex-1 h-8 px-2.5 text-[11px] font-bold rounded-sm border transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  const segOn = 'bg-primary text-white border-primary shadow-2xs';
  const segOff = 'bg-white text-slate-700 border-gray-300 hover:bg-slate-50';

  const handleResetForm = () => {
    setAccountNo('');
    setWithdrawalAmount('');
    setClosurePreview(null);
    setWithdrawalPreview(null);
    setWithdrawalHistory([]);
    setNarration('');
    setReferenceNo('');
    setPaymentMode('Cash');
    setBankLedgerId(0);
    setSavingAccountId(0);
    setSurplusPaymentMode('Cash');
    setSurplusBankLedgerId(0);
    setSurplusSavingAccountId(0);
    setManagerOverride(false);
    setOverrideReason('');
    setMessage('');
    setCustomPenaltyAmount('0');
    setCustomPenaltyRateInput('0');
    setCustomInterestAmount('0');
    setSelectedDeductionLedgerId(0);
    setSelectedInterestDebitLedgerId(0);
    setShowDeductionLedgerOverride(false);
    setShowInterestLedgerOverride(false);
    manualEditForAmountRef.current = '';
    setInterestDebitMode('Expense');
    setTargetLoanAccountId(0);
    setLoanAdjustAmountInput('');
    setCustomerSavingAccounts([]);
  };

  const remainingBalanceAfterAction = closurePreview
    ? activeTab === 'closure'
      ? 0
      : Math.max(0, Math.round((closurePreview.totalDepositedAmount - typedWithdrawalAmount) * 100) / 100)
    : 0;

  const isErrorMessage =
    message.includes('Error') ||
    message.includes('त्रुटी') ||
    message.includes('already') ||
    message.includes('थकीत');

  return (
    <div className="p-1.5 max-w-7xl mx-auto bg-gray-50 font-sans pb-2 space-y-1.5 text-xs print:bg-white print:p-0 print:max-w-full">
      {/* Compact CBS Top Header Banner (with merged Business Date & Mode Toggle) */}
      <div className="bg-white px-3 py-1.5 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1 rounded-sm bg-primary/10 border border-primary/20 text-primary shrink-0">
            <Banknote className="w-4 h-4" />
          </div>
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h1 className="text-sm font-bold text-gray-900 leading-tight whitespace-nowrap">
              पिग्मी विड्रॉल व खाते बंद व्यवस्थापन
            </h1>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-slate-100 border border-gray-200 text-[10px] font-bold text-slate-700 whitespace-nowrap">
              <Building2 className="w-3 h-3 text-primary" />
              {user?.branchName || 'मुख्य शाखा'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {isPassingMode ? (
            <span className="px-2.5 py-1 rounded-sm text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
              चेकर तपासणी मोड
            </span>
          ) : (
            <>
              <span
                className="px-2 py-1 rounded-sm bg-slate-100 border border-gray-200 text-[10.5px] font-mono font-bold text-slate-700 whitespace-nowrap"
                title="व्यवहार तारीख (Business Date)"
              >
                दि.: {new Date(transactionDate).toLocaleDateString('en-GB')}
              </span>
              <div className="inline-flex items-center rounded-sm border border-gray-300 bg-slate-100 p-0.5 gap-0.5">
                <button
                  type="button"
                  disabled={isPassingMode}
                  onClick={() => {
                    setActiveTab('withdrawal');
                    setWithdrawalPreview(null);
                    manualEditForAmountRef.current = '';
                    if (closurePreview) applySchemeDefaultsFromPreview(closurePreview, false);
                  }}
                  className={`h-7 px-2.5 text-[11px] font-bold rounded-sm transition-all inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                    activeTab === 'withdrawal'
                      ? 'bg-primary text-white shadow-2xs'
                      : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <Banknote className="w-3.5 h-3.5" />
                  <span>१. अंशतः विड्रॉल</span>
                </button>
                <button
                  type="button"
                  disabled={isPassingMode}
                  onClick={() => {
                    setActiveTab('closure');
                    setWithdrawalPreview(null);
                    manualEditForAmountRef.current = '';
                    if (closurePreview) applySchemeDefaultsFromPreview(closurePreview, true);
                  }}
                  className={`h-7 px-2.5 text-[11px] font-bold rounded-sm transition-all inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                    activeTab === 'closure'
                      ? 'bg-rose-600 text-white shadow-2xs'
                      : 'text-slate-700 hover:bg-white'
                  }`}
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>२. पूर्ण खाते बंद</span>
                </button>
              </div>
            </>
          )}
          {receiptModalData && (
            <button
              type="button"
              onClick={() => window.print()}
              className="h-7 px-2 rounded-sm text-[11px] font-bold bg-white hover:bg-slate-50 text-slate-700 border border-gray-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-primary" />
              <span>पावती</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => fetchActivePigmyAccounts(false)}
            disabled={accountsLoading || isPassingMode}
            title="पिग्मी खाती यादी रिफ्रेश करा"
            className="h-7 w-7 rounded-sm bg-white hover:bg-slate-50 border border-gray-300 text-slate-700 inline-flex items-center justify-center disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${accountsLoading ? 'animate-spin' : ''}`} />
          </button>
          {onClose && <CbsFormCloseButton onClose={onClose} variant="light" className="w-7 h-7 rounded-sm" />}
        </div>
      </div>

      {/* Sleek Passing / Checker Mode Strip */}
      {isPassingMode && (
        <div className="p-2.5 bg-amber-50/90 border border-amber-300 border-l-4 border-l-amber-600 rounded-sm shadow-2xs flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-sm bg-amber-100 border border-amber-300 text-amber-700 shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-bold text-xs text-amber-950">चेकर पासिंग व पडताळणी मोड</p>
                <span className="px-1.5 py-0.5 rounded-sm bg-white border border-amber-300 text-[10px] font-bold text-amber-800">
                  फक्त वाचन (Read-Only)
                </span>
              </div>
              <p className="text-[11px] text-amber-900 mt-0.5">
                व्हाउचर क्र:{' '}
                <span className="font-mono font-bold text-amber-950">
                  {passingVoucherData?.voucherNo || voucherId}
                </span>{' '}
                | रक्कम:{' '}
                <span className="font-mono font-bold text-amber-950">
                  ₹{formatINR(Number(passingVoucherData?.totalAmount || 0))}
                </span>{' '}
                | स्थिती:{' '}
                <span className="font-bold text-amber-950">
                  {passingVoucherData?.status || 'तपासणीसाठी प्रलंबित'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => (onNavigate ? onNavigate('voucher-posting') : (window.location.href = '/?tab=voucher-posting'))}
              className="px-2.5 py-1.5 bg-white hover:bg-amber-50 text-slate-800 border border-gray-300 rounded-sm text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>मागे जा</span>
            </button>
            <button
              type="button"
              disabled={passingActionLoading}
              onClick={() => setRejectModalOpen(true)}
              className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-sm text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>रिजेक्ट करा</span>
            </button>
            <button
              type="button"
              disabled={passingActionLoading || !passingVoucherData?.canPass}
              onClick={handlePassVoucher}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-sm text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle className="w-3.5 h-3.5" />
              <span>{passingActionLoading ? 'पास करत आहे...' : 'व्हाउचर पास करा (Approve)'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Inline Alert Banner */}
      {!isPassingMode && message && (
        <div
          className={`px-3 py-2 rounded-sm border border-l-4 text-xs font-bold flex items-center justify-between gap-2 print:hidden ${
            isErrorMessage
              ? 'bg-red-50 border-red-200 border-l-red-500 text-red-800'
              : 'bg-emerald-50 border-emerald-200 border-l-emerald-500 text-emerald-800'
          }`}
        >
          <span className="min-w-0 break-words">{message}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            {receiptModalData && (
              <button
                type="button"
                onClick={() => window.print()}
                className="px-2 py-0.5 bg-white border border-emerald-400 text-emerald-900 rounded-sm text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3 h-3" />
                <span>पावती पहा</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setMessage('')}
              className="p-0.5 rounded-sm hover:bg-black/5 cursor-pointer"
              aria-label="बंद करा"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* CHECKER PASSING INSPECTION VIEW (12-Column Split) */}
      {isPassingMode ? (
        <div className="print:hidden">
          {passingLoading ? (
            <div className="bg-white rounded-sm border border-gray-200 p-8 text-center text-gray-500 font-bold">
              व्हाउचर तपशील लोड होत आहे...
            </div>
          ) : passingDetailsData && passingAccountData ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
              {/* Left 8 Cols: Account Highlight & Voucher GL Lines */}
              <div className="lg:col-span-8 bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary overflow-hidden">
                <div className="p-3.5 space-y-3">
                  <div className="px-3 py-2 bg-teal-50/70 rounded-sm border border-teal-200 border-l-4 border-l-primary flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-gray-900">{passingAccountData.customerName}</p>
                      <p className="text-[11px] text-slate-700 font-mono">
                        खाते क्र: <b>{passingAccountData.accountNo}</b>
                        {passingAccountData.cifNo ? ` • CIF: ${passingAccountData.cifNo}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {passingAccountData.schemeName && (
                        <span className="px-2 py-0.5 rounded-sm bg-white border border-teal-200 text-[10.5px] font-bold text-slate-700">
                          {passingAccountData.schemeName}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-sm bg-amber-100 border border-amber-300 text-[10.5px] font-bold text-amber-900">
                        {passingDetailsData.closureType === 'Withdrawal'
                          ? 'अंशतः विड्रॉल (Partial)'
                          : 'पूर्ण खाते बंद (Closure)'}
                      </span>
                      <span className="px-2 py-0.5 rounded-sm bg-slate-100 border border-gray-300 text-[10.5px] font-bold text-slate-700">
                        माध्यम: {passingDetailsData.paymentMode}
                      </span>
                    </div>
                  </div>

                  {/* Audit Strip for Commission / Interest / Override */}
                  {(Number(passingDetailsData.penaltyAmount || 0) > 0 ||
                    Number(passingDetailsData.interestAmount || 0) > 0 ||
                    (passingDetailsData.isManualOverride && passingDetailsData.overrideReason)) && (
                    <div className="p-2.5 bg-slate-50/80 rounded-sm border border-gray-200 space-y-1 text-[11px]">
                      {Number(passingDetailsData.penaltyAmount || 0) > 0 && passingDetailsData.deductionLedgerName && (
                        <div className="flex items-center justify-between gap-2 text-rose-800">
                          <span className="font-bold">कमिशन कपात खाते (Cr GL):</span>
                          <span className="truncate font-semibold">{passingDetailsData.deductionLedgerName}</span>
                        </div>
                      )}
                      {Number(passingDetailsData.interestAmount || 0) > 0 && passingDetailsData.interestDebitLedgerName && (
                        <div className="flex items-center justify-between gap-2 text-emerald-800">
                          <span className="font-bold">
                            व्याज नावे खाते (Dr GL -{' '}
                            {passingDetailsData.interestDebitMode === 'Provision' ? 'तरतूद' : 'खर्च'}):
                          </span>
                          <span className="truncate font-semibold">{passingDetailsData.interestDebitLedgerName}</span>
                        </div>
                      )}
                      {passingDetailsData.isManualOverride && passingDetailsData.overrideReason && (
                        <div className="flex items-center justify-between gap-2 text-amber-900">
                          <span className="font-bold">मॅन्युअल बदल कारण:</span>
                          <span className="font-semibold">{passingDetailsData.overrideReason}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {Array.isArray(passingVoucherData?.voucherDetails) && passingVoucherData.voucherDetails.length > 0 && (
                    <div className="border border-gray-200 rounded-sm overflow-hidden">
                      <div className="bg-slate-50 px-3 py-1.5 font-bold text-[11px] text-slate-800 border-b border-gray-200 flex items-center gap-1.5">
                        <Scale className="w-3.5 h-3.5 text-primary" />
                        <span>व्हाउचर लेखा नोंदी ({passingVoucherData.voucherNo})</span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-[11px] border-collapse leading-tight">
                          <thead className="bg-[#5A1A14] text-[10px] text-amber-50 font-bold">
                            <tr>
                              <th className="px-2.5 py-1.5 text-left whitespace-nowrap">जी.एल. खाते नाव (Ledger Name)</th>
                              <th className="px-2 py-1.5 text-center w-16 whitespace-nowrap">Dr / Cr</th>
                              <th className="px-2.5 py-1.5 text-right w-28 whitespace-nowrap">नावे (Dr ₹)</th>
                              <th className="px-2.5 py-1.5 text-right w-28 whitespace-nowrap">जमा (Cr ₹)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-200">
                            {passingVoucherData.voucherDetails.map((vd: any) => (
                              <tr key={vd.voucherDetailID} className="hover:bg-slate-50">
                                <td className="px-2.5 py-1.5 font-semibold text-gray-800">{vd.ledgerName}</td>
                                <td className="px-2 py-1.5 text-center font-mono font-bold">
                                  <span className={vd.drCr === 'Dr' ? 'text-amber-700' : 'text-emerald-700'}>
                                    {vd.drCr}
                                  </span>
                                </td>
                                <td className="px-2.5 py-1.5 text-right font-mono font-bold text-gray-900">
                                  {vd.drCr === 'Dr' ? formatINR(Number(vd.amount || 0)) : '-'}
                                </td>
                                <td className="px-2.5 py-1.5 text-right font-mono font-bold text-gray-900">
                                  {vd.drCr === 'Cr' ? formatINR(Number(vd.amount || 0)) : '-'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Right 4 Cols: Checker Settlement Summary */}
              <div className="lg:col-span-4 space-y-2.5 lg:sticky lg:top-2">
                <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary overflow-hidden">
                  <div className="px-3 py-2 bg-teal-50/70 border-b border-teal-200/80 flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-800">परतावा सारांश (Passing Summary)</span>
                    <span className="text-[10px] font-mono font-bold text-primary">
                      #{passingVoucherData?.voucherNo || voucherId}
                    </span>
                  </div>
                  <div className="p-3 space-y-2.5">
                    <div className="p-2.5 rounded-sm bg-emerald-50/80 border border-emerald-200 text-center">
                      <span className="block text-[10px] font-bold text-emerald-900">निव्वळ परतावा (Net Payable)</span>
                      <span className="text-lg font-black font-mono text-emerald-800">
                        ₹ {formatINR(Number(passingDetailsData.netPayable || 0))}
                      </span>
                    </div>
                    <div className="border border-gray-200 rounded-sm divide-y divide-gray-200 text-[11px]">
                      <div className="px-2.5 py-1.5 flex items-center justify-between">
                        <span className="text-slate-600 font-medium">मुद्दल रक्कम</span>
                        <span className="font-mono font-bold text-slate-900">
                          ₹ {formatINR(Number(passingDetailsData.requestedAmount || 0))}
                        </span>
                      </div>
                      <div className="px-2.5 py-1.5 flex items-center justify-between">
                        <span className="text-rose-700 font-medium">कमिशन कपात (-)</span>
                        <span className="font-mono font-bold text-rose-700">
                          - ₹ {formatINR(Number(passingDetailsData.penaltyAmount || 0))}
                        </span>
                      </div>
                      <div className="px-2.5 py-1.5 flex items-center justify-between">
                        <span className="text-emerald-700 font-medium">पिग्मी व्याज नावे (+)</span>
                        <span className="font-mono font-bold text-emerald-700">
                          + ₹ {formatINR(Number(passingDetailsData.interestAmount || 0))}
                        </span>
                      </div>
                      {passingDetailsData.adjustInLoan && (
                        <div className="px-2.5 py-1.5 flex items-center justify-between bg-amber-50/60">
                          <span className="text-amber-900 font-bold">कर्ज वजावट</span>
                          <span className="font-mono font-bold text-amber-900">
                            ₹ {formatINR(Number(passingDetailsData.loanAdjustedAmount || 0))}
                          </span>
                        </div>
                      )}
                      <div className="px-2.5 py-2 flex items-center justify-between bg-teal-50/80 border-l-4 border-l-primary font-extrabold">
                        <span className="text-slate-900">अंतिम देय परतावा</span>
                        <span className="font-mono text-primary">
                          ₹ {formatINR(Number(passingDetailsData.netPayable || 0))}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-sm border border-red-200 border-l-4 border-l-red-500 p-6 text-center text-red-700 font-bold">
              व्हाउचर तपशील आढळला नाही.
            </div>
          )}
        </div>
      ) : (
        /* MAKER ENTRY MODE (Compact Single-Screen CBS 12-Column Split Layout) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start print:hidden">
          {/* LEFT 8 COLS: Entry Form Card + Collapsible History */}
          <div className="lg:col-span-8 space-y-2 min-w-0">
            <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-visible">
              <div className="min-w-0 p-2.5 space-y-2">
                {/* Account Selection & Search (Compact Single Row) */}
                <div className="space-y-1.5">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                    <div className="md:col-span-3">
                      <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">
                        एजंट फिल्टर ({pigmyAccounts.length})
                      </label>
                      <select
                        value={selectedAgentId}
                        onChange={(e) => setSelectedAgentId(parseInt(e.target.value, 10) || 0)}
                        className={`${ctrlClass} font-semibold cursor-pointer`}
                      >
                        <option value={0}>सर्व एजंट ({pigmyAccounts.length})</option>
                        {pigmyAgents.map((ag: any) => (
                          <option key={ag.pigmyAgentID} value={ag.pigmyAgentID}>
                            {ag.agentName}
                            {ag.username ? ` (${ag.username})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-6">
                      <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">
                        पिग्मी खातेदार नाव / खाते क्र. <span className="text-rose-600">*</span>
                      </label>
                      <SearchableSelect
                        options={accountOptions}
                        value={accountNo}
                        onChange={(e) => {
                          const selectedVal = String(e.target.value || '').trim();
                          setAccountNo(selectedVal);
                          if (selectedVal) {
                            handleSearch(selectedVal);
                          } else {
                            setClosurePreview(null);
                            setWithdrawalPreview(null);
                            setWithdrawalHistory([]);
                            setMessage('');
                          }
                        }}
                        placeholder={
                          accountsLoading
                            ? 'पिग्मी खाती लोड होत आहेत...'
                            : 'नाव, जुना क्र., खाते क्र. किंवा CIF ने शोधा...'
                        }
                        searchPlaceholder="पिग्मीदाराचे नाव, जुना क्र., खाते क्र., CIF किंवा मोबाईल..."
                        countLabel="सक्रिय पिग्मी खाती"
                        emptyMessage="कोणतेही सक्रिय पिग्मी खाते आढळले नाही."
                        minMenuWidth={460}
                      />
                    </div>

                    <div className="md:col-span-3 flex gap-1.5 items-end">
                      <div className="flex-1 min-w-0">
                        <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">
                          थेट खाते / जुना क्र.
                        </label>
                        <input
                          type="text"
                          className={`${ctrlClass} font-mono font-bold text-primary`}
                          placeholder="PG / जुना क्र."
                          value={accountNo}
                          onChange={(e) => setAccountNo(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleSearch}
                        disabled={loading || !accountNo.trim()}
                        title="खाते शोधा"
                        className="h-8 px-2.5 bg-primary hover:bg-primary/90 text-white rounded-sm font-bold text-xs inline-flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        <Search className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Active Account Single-Line Teal Highlight Strip */}
                  {closurePreview && (
                    <div className="px-2.5 py-1 bg-teal-50/70 rounded-sm border border-teal-200 border-l-4 border-l-primary flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                        <span className="font-bold text-gray-900">
                          {closurePreview.customerName || closurePreview.memberName}
                        </span>
                        <span className="font-mono font-bold text-primary">
                          {closurePreview.accountNo}
                        </span>
                        {closurePreview.legacyAccountNumber && (
                          <span className="bg-purple-100 text-purple-950 border border-purple-300 px-1 rounded-sm font-mono font-bold text-[10px]">
                            जुना: {closurePreview.legacyAccountNumber}
                          </span>
                        )}
                        {closurePreview.schemeName && (
                          <span className="text-[10.5px] text-slate-600 truncate max-w-[240px]" title={closurePreview.schemeName}>
                            • {closurePreview.schemeName}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="bg-white text-slate-800 border border-teal-200 px-1.5 py-0.2 rounded-sm text-[10px] font-bold">
                          सायकल #{closurePreview.currentCycleNumber}
                        </span>
                        {closurePreview.isPremature ? (
                          <span className="bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.2 rounded-sm text-[10px] font-bold">
                            मुदतपूर्व • {closurePreview.tenureDaysInCycle} दि.
                          </span>
                        ) : (
                          <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.2 rounded-sm text-[10px] font-bold">
                            ✓ मुदत पूर्ण
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Direct Lien / Active Loan Alert */}
                  {closurePreview && closurePreview.hasDirectLien ? (
                    <div className="p-2 bg-rose-50 border border-rose-300 border-l-4 border-l-rose-600 rounded-sm flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-start gap-1.5 text-rose-900 font-bold min-w-0 flex-1">
                        <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <span>
                          तारण बोजा (Direct Lien): कर्ज क्र.{' '}
                          <strong>{closurePreview.directLienLoanNo || 'सक्रिय कर्ज'}</strong>{' '}
                          (₹{(closurePreview.directLienAmount || 0).toLocaleString('en-IN')}). कर्जात समायोजन बंधनकारक आहे.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPaymentMode('Adjust in Loan')}
                        className="px-2 py-1 bg-rose-700 hover:bg-rose-800 text-white rounded-sm text-[10.5px] font-bold cursor-pointer shrink-0"
                      >
                        कर्जात समायोजित करा
                      </button>
                    </div>
                  ) : closurePreview && closurePreview.hasActiveLoanLien ? (
                    <div className="p-2 bg-amber-50 border border-amber-300 border-l-4 border-l-amber-500 rounded-sm space-y-1.5 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-amber-950 font-bold min-w-0 flex-1">
                          <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>
                            सक्रिय कर्ज बाकी: एकूण ₹ {formatINR(closurePreview.totalLoanLiability)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPaymentMode('Adjust in Loan')}
                          className="px-2 py-0.5 bg-[#B44814] hover:bg-[#9A3412] text-white rounded-sm text-[10.5px] font-bold cursor-pointer shrink-0"
                        >
                          कर्ज समायोजन निवडा
                        </button>
                      </div>
                      {paymentMode !== 'Adjust in Loan' && (
                        <label className="flex items-center gap-2 bg-white/90 px-2 py-1 rounded-sm border border-amber-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={managerOverride}
                            onChange={(e) => setManagerOverride(e.target.checked)}
                            className="w-3.5 h-3.5 text-amber-600 rounded-sm"
                          />
                          <span className="text-[10.5px] font-bold text-amber-950">
                            व्यवस्थापक परवानगी (Manager Override): कर्ज बाकी असतानाही परताव्याला संमती देतो.
                          </span>
                        </label>
                      )}
                    </div>
                  ) : null}
                </div>

                {!closurePreview ? (
                  <div className="p-5 text-center space-y-1 border border-dashed border-gray-300 rounded-sm bg-slate-50/50">
                    <BookOpen className="w-5 h-5 text-gray-400 mx-auto" />
                    <h3 className="text-xs font-bold text-gray-700">
                      वर पिग्मी खाते क्रमांक किंवा खातेदाराचे नाव निवडा
                    </h3>
                    <p className="text-[10.5px] text-gray-500 max-w-md mx-auto">
                      खाते निवडताच सायकल इतिहास, कमिशन/व्याज जी.एल., कर्ज समायोजन व लेखा व्हाउचर प्रिव्ह्यू येथे दिसतील.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* UNIFIED SINGLE-ROW SETTLEMENT EQUATION & AUTO-MAPPED GL BAR */}
                    <div className="p-2.5 bg-slate-50/75 rounded-sm border border-gray-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-gray-200">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-bold text-primary">
                            परतावा हिशोब (Settlement)
                          </span>
                          <span className="text-[10px] font-medium text-slate-600 bg-white border border-gray-200 px-1.5 py-0.2 rounded-sm">
                            स्लॅब: <b className="font-mono text-rose-700">{defaultPenaltyRate}%</b> कपात •{' '}
                            <b className="font-mono text-emerald-700">
                              {activeTab === 'closure'
                                ? (closurePreview.prematureInterestRate ?? 0)
                                : (withdrawalPreview?.appliedInterestRate ?? closurePreview.prematureInterestRate ?? 0)}
                              %
                            </b>{' '}
                            व्याज
                          </span>
                          {withdrawalPreviewLoading && (
                            <span className="text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-1.5 py-0.2 rounded-sm">
                              स्लॅब मोजत आहे...
                            </span>
                          )}
                          {isAmountOverridden && (
                            <span className="text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.2 rounded-sm">
                              संपादित
                            </span>
                          )}
                        </div>
                        {isAmountOverridden && (
                          <button
                            type="button"
                            onClick={() => {
                              setCustomPenaltyAmount(String(defaultPenalty));
                              setCustomPenaltyRateInput(String(defaultPenaltyRate));
                              setCustomInterestAmount(String(defaultInterest));
                              setSelectedDeductionLedgerId(schemeDeductionLedgerId);
                              setSelectedInterestDebitLedgerId(schemeDefaultInterestLedgerId);
                              setShowDeductionLedgerOverride(false);
                              setShowInterestLedgerOverride(false);
                              setOverrideReason('');
                            }}
                            className="px-2 py-0.5 bg-white hover:bg-slate-100 text-slate-700 font-bold rounded-sm text-[10px] border border-gray-300 inline-flex items-center gap-1 cursor-pointer"
                            title="योजना डीफॉल्टवर रीसेट करा"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>डीफॉल्ट पूर्ववत</span>
                          </button>
                        )}
                      </div>

                      {/* Row 1: All 5 Settlement Values on ONE Horizontal Row */}
                      <div className="grid grid-cols-2 md:grid-cols-12 gap-2 items-end">
                        <div className="col-span-2 md:col-span-3">
                          {activeTab === 'withdrawal' ? (
                            <>
                              <div className="flex items-center justify-between gap-1 mb-0.5">
                                <label className="text-[10.5px] font-bold text-gray-800 whitespace-nowrap">
                                  मुद्दल (₹) <span className="text-rose-600">*</span>
                                </label>
                                {closurePreview.totalDepositedAmount > 0 && (
                                  <div className="flex items-center gap-0.5">
                                    {[25, 50, 75].map((pct) => {
                                      const quickVal = Math.floor((closurePreview.totalDepositedAmount * pct) / 100);
                                      if (quickVal <= 0) return null;
                                      return (
                                        <button
                                          key={pct}
                                          type="button"
                                          onClick={() => {
                                            const nextStr = String(quickVal);
                                            manualEditForAmountRef.current = '';
                                            setWithdrawalAmount(nextStr);
                                            const schemeRate = Number(closurePreview.prematurePenaltyRate ?? 0);
                                            setCustomPenaltyRateInput(String(schemeRate));
                                            setCustomPenaltyAmount(String(Math.round(quickVal * (schemeRate / 100) * 100) / 100));
                                          }}
                                          className="px-1 py-0 text-[9.5px] font-bold bg-white hover:bg-teal-50 text-primary border border-gray-300 rounded-sm cursor-pointer"
                                        >
                                          {pct}%
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="100"
                                  min="1"
                                  max={closurePreview.totalDepositedAmount}
                                  placeholder={`कमाल ₹${closurePreview.totalDepositedAmount}`}
                                  value={withdrawalAmount}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    manualEditForAmountRef.current = '';
                                    setWithdrawalAmount(val);
                                    const num = parseFloat(val);
                                    const schemeRate = Number(closurePreview.prematurePenaltyRate ?? 0);
                                    if (!isNaN(num) && num > 0 && num <= closurePreview.totalDepositedAmount) {
                                      setCustomPenaltyRateInput(String(schemeRate));
                                      setCustomPenaltyAmount(String(Math.round(num * (schemeRate / 100) * 100) / 100));
                                    } else if (!val || isNaN(num) || num <= 0) {
                                      setCustomPenaltyAmount('0');
                                    }
                                  }}
                                  onKeyDown={(e) => e.key === 'Enter' && handlePreviewWithdrawal()}
                                  className="w-full h-8 border border-gray-300 rounded-sm px-2 text-xs font-mono font-bold text-primary bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30"
                                />
                                <button
                                  type="button"
                                  onClick={() => handlePreviewWithdrawal(undefined, false, false)}
                                  disabled={loading || !withdrawalAmount}
                                  title="योजना स्लॅबनुसार कमिशन व व्याज पुन्हा मोजा"
                                  className="h-8 w-8 bg-primary hover:bg-primary/90 text-white rounded-sm inline-flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <label className="block text-[10.5px] font-bold text-gray-800 mb-0.5">
                                जमा मुद्दल (₹)
                              </label>
                              <div className="h-8 border border-gray-300 rounded-sm px-2 bg-white flex items-center justify-between font-mono font-bold text-xs text-slate-900">
                                <span className="text-slate-500">₹</span>
                                <span>{formatINR(closurePreview.totalDepositedAmount)}</span>
                              </div>
                            </>
                          )}
                        </div>

                        <div className="md:col-span-2">
                          <label className="block text-[10.5px] font-bold text-slate-700 mb-0.5">
                            कपात दर (%)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="100"
                            placeholder="0%"
                            value={customPenaltyRateInput}
                            onChange={(e) => handlePenaltyRateChange(e.target.value)}
                            className={`${ctrlClass} font-mono font-bold text-rose-700`}
                          />
                        </div>

                        <div className="md:col-span-2">
                          <label className="block text-[10.5px] font-bold text-rose-800 mb-0.5">
                            कमिशन (-) ₹
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="0.00"
                              value={customPenaltyAmount}
                              onChange={(e) => handlePenaltyAmountChange(e.target.value)}
                              className={`${ctrlClass} font-mono font-bold text-rose-700`}
                            />
                            {Math.abs(effectivePenalty - defaultPenalty) > 0.01 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCustomPenaltyAmount(String(defaultPenalty));
                                  setCustomPenaltyRateInput(String(defaultPenaltyRate));
                                }}
                                title="स्लॅब डीफॉल्टवर रीसेट करा"
                                className="h-8 px-1.5 bg-white border border-gray-300 rounded-sm text-rose-700 font-bold cursor-pointer shrink-0 hover:bg-rose-50"
                              >
                                ↺
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="md:col-span-2">
                          <label className="flex items-center justify-between text-[10.5px] font-bold text-emerald-800 mb-0.5">
                            <span>व्याज (+) ₹</span>
                            <span className="font-mono text-[9px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1 rounded-sm">
                              {activeTab === 'closure'
                                ? (closurePreview.prematureInterestRate ?? 0)
                                : (withdrawalPreview?.appliedInterestRate ?? closurePreview.prematureInterestRate ?? 0)}
                              %
                            </span>
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="0.00"
                              value={customInterestAmount}
                              onChange={(e) => handleInterestAmountChange(e.target.value)}
                              className={`${ctrlClass} font-mono font-bold text-emerald-700`}
                            />
                            {Math.abs(effectiveInterest - defaultInterest) > 0.01 && (
                              <button
                                type="button"
                                onClick={() => setCustomInterestAmount(String(defaultInterest))}
                                title="योजना डीफॉल्टवर रीसेट करा"
                                className="h-8 px-1.5 bg-white border border-gray-300 rounded-sm text-emerald-700 font-bold cursor-pointer shrink-0 hover:bg-emerald-50"
                              >
                                ↺
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="col-span-2 md:col-span-3">
                          <label className="block text-[10.5px] font-bold text-emerald-900 mb-0.5">
                            निव्वळ देय (Net Payable)
                          </label>
                          <div className="h-8 border-2 border-emerald-500 rounded-sm px-2 bg-emerald-50/70 flex items-center justify-between font-mono font-black text-sm text-emerald-800">
                            <span className="text-xs text-emerald-700">₹</span>
                            <span>{formatINR(effectiveNetPayable)}</span>
                          </div>
                        </div>
                      </div>

                      {/* Row 2: Ultra-Compact 2-Col Auto-Mapped Scheme GL Bar */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {/* Left GL: Commission Deduction (Cr) */}
                        <div className="bg-white border border-gray-200 border-l-4 border-l-rose-500 rounded-sm px-2 py-1 space-y-1">
                          {effectiveDeductionLedgerId > 0 && !showDeductionLedgerOverride ? (
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[10px] font-bold text-rose-800 shrink-0">Cr:</span>
                                <span
                                  className="font-bold text-slate-900 truncate"
                                  title={resolveLedgerNameById(effectiveDeductionLedgerId, schemeDeductionLedgerName)}
                                >
                                  {resolveLedgerNameById(effectiveDeductionLedgerId, schemeDeductionLedgerName)}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setShowDeductionLedgerOverride(true)}
                                className="text-[9.5px] font-bold text-rose-700 hover:text-rose-950 underline cursor-pointer shrink-0"
                              >
                                बदला
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-bold text-rose-800 shrink-0">Cr:</span>
                              <select
                                value={effectiveDeductionLedgerId}
                                onChange={(e) => setSelectedDeductionLedgerId(parseInt(e.target.value, 10) || 0)}
                                className="w-full h-7 border border-rose-300 rounded-sm px-1.5 text-[10.5px] font-semibold bg-white text-gray-900 focus:outline-none focus:border-rose-500"
                              >
                                <option value={0}>-- कमिशन कपात खाते (Cr) निवडा --</option>
                                {deductionLedgerOptions.map((l) => (
                                  <option key={l.ledgerID} value={l.ledgerID}>
                                    {l.ledgerName}
                                    {l.ledgerID === schemeDeductionLedgerId ? ' ★ (योजना)' : ''}
                                  </option>
                                ))}
                              </select>
                              {schemeDeductionLedgerId > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedDeductionLedgerId(schemeDeductionLedgerId);
                                    setShowDeductionLedgerOverride(false);
                                  }}
                                  className="text-[9.5px] font-bold text-rose-700 hover:text-rose-950 underline cursor-pointer shrink-0"
                                >
                                  डीफॉल्ट
                                </button>
                              )}
                            </div>
                          )}

                          {!schemeDeductionLedgerId && !effectiveDeductionLedgerId && (
                            <button
                              type="button"
                              onClick={() => onNavigate && onNavigate('pigmy-scheme')}
                              className="w-full text-left text-[9.5px] font-bold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded-sm hover:bg-red-100 cursor-pointer"
                            >
                              ⚠️ योजनेत कमिशन खाते मॅप नाही — योजना मास्टर →
                            </button>
                          )}
                        </div>

                        {/* Right GL: Pigmy Interest Debit (Dr) */}
                        <div className="bg-white border border-gray-200 border-l-4 border-l-emerald-600 rounded-sm px-2 py-1 space-y-1">
                          {isAutoSplitActive ? (
                            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold min-w-0">
                                <span className="text-[10px] font-bold text-emerald-800 shrink-0">Dr:</span>
                                <span className="text-emerald-800 font-mono">
                                  तरतूद <b>₹{autoProvisionDebit.toFixed(2)}</b>
                                </span>
                                {autoExpenseDebit > 0 && (
                                  <span className="text-[#7C2418] font-mono">
                                    + खर्च <b>₹{autoExpenseDebit.toFixed(2)}</b>
                                  </span>
                                )}
                                {autoExcessProvisionReversal > 0 && (
                                  <span className="text-purple-800 font-mono">
                                    - रिव्हर्सल <b>₹{autoExcessProvisionReversal.toFixed(2)}</b>
                                  </span>
                                )}
                              </div>
                              {schemeInterestPayableLedgerId > 0 && schemeInterestExpenseLedgerId > 0 && (
                                <div className="flex items-center rounded-sm border border-gray-300 overflow-hidden bg-slate-50 text-[9px] font-bold shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleInterestDebitModeChange('Auto')}
                                    className="px-1 py-0.2 bg-emerald-700 text-white cursor-pointer"
                                  >
                                    ऑटो
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleInterestDebitModeChange('Expense')}
                                    className="px-1 py-0.2 text-slate-700 hover:bg-white cursor-pointer"
                                  >
                                    खर्च
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleInterestDebitModeChange('Provision')}
                                    className="px-1 py-0.2 text-slate-700 hover:bg-white cursor-pointer"
                                  >
                                    तरतूद
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : effectiveInterestLedgerId > 0 && !showInterestLedgerOverride ? (
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[10px] font-bold text-emerald-800 shrink-0">Dr:</span>
                                <span
                                  className="font-bold text-slate-900 truncate"
                                  title={resolveLedgerNameById(effectiveInterestLedgerId, schemeDefaultInterestLedgerName)}
                                >
                                  {resolveLedgerNameById(effectiveInterestLedgerId, schemeDefaultInterestLedgerName)}
                                </span>
                                <span className="shrink-0 text-[9px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-1 rounded-sm">
                                  {interestDebitMode === 'Provision' ? 'तरतूद' : 'खर्च'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {schemeInterestPayableLedgerId > 0 && schemeInterestExpenseLedgerId > 0 && (
                                  <div className="flex items-center rounded-sm border border-gray-300 overflow-hidden bg-slate-50 text-[9px] font-bold">
                                    {verifiedProvisionedInterest > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => handleInterestDebitModeChange('Auto')}
                                        className="px-1 py-0.2 text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                                      >
                                        ऑटो
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleInterestDebitModeChange('Expense')}
                                      className={`px-1 py-0.2 cursor-pointer ${
                                        interestDebitMode === 'Expense' ? 'bg-primary text-white' : 'text-slate-700 hover:bg-white'
                                      }`}
                                    >
                                      खर्च
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleInterestDebitModeChange('Provision')}
                                      className={`px-1 py-0.2 cursor-pointer ${
                                        interestDebitMode === 'Provision' ? 'bg-primary text-white' : 'text-slate-700 hover:bg-white'
                                      }`}
                                    >
                                      तरतूद
                                    </button>
                                  </div>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setShowInterestLedgerOverride(true)}
                                  className="text-[9.5px] font-bold text-emerald-700 hover:text-emerald-950 underline cursor-pointer"
                                >
                                  बदला
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-bold text-emerald-800 shrink-0">Dr:</span>
                              <select
                                value={effectiveInterestLedgerId}
                                onChange={(e) => setSelectedInterestDebitLedgerId(parseInt(e.target.value, 10) || 0)}
                                className="w-full h-7 border border-emerald-300 rounded-sm px-1.5 text-[10.5px] font-semibold bg-white text-gray-900 focus:outline-none focus:border-emerald-600"
                              >
                                <option value={0}>-- पिग्मी व्याज नावे खाते (Dr) निवडा --</option>
                                {interestDebitLedgerOptions.map((l) => (
                                  <option key={l.ledgerID} value={l.ledgerID}>
                                    {l.ledgerName}
                                    {l.ledgerID === schemeDefaultInterestLedgerId ? ' ★ (योजना)' : ''}
                                  </option>
                                ))}
                              </select>
                              {schemeDefaultInterestLedgerId > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedInterestDebitLedgerId(schemeDefaultInterestLedgerId);
                                    setShowInterestLedgerOverride(false);
                                  }}
                                  className="text-[9.5px] font-bold text-emerald-700 hover:text-emerald-950 underline cursor-pointer shrink-0"
                                >
                                  डीफॉल्ट
                                </button>
                              )}
                            </div>
                          )}

                          {!schemeDefaultInterestLedgerId && !effectiveInterestLedgerId && (
                            <button
                              type="button"
                              onClick={() => onNavigate && onNavigate('pigmy-scheme')}
                              className="w-full text-left text-[9.5px] font-bold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded-sm hover:bg-red-100 cursor-pointer"
                            >
                              ⚠️ योजनेत व्याज खाते मॅप नाही — योजना मास्टर →
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Row 3: Single Combined Info Strip */}
                      <div className="px-2 py-1 bg-white border border-gray-200 rounded-sm flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[10.5px] text-slate-600">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                          <span className="truncate">
                            स्लॅब: <b className="text-slate-800">{withdrawalPreview?.policyNote || closurePreview.policyNote}</b>
                          </span>
                          {activeTab === 'closure' && (closurePreview.alreadyCapitalizedInterest || 0) > 0 && (
                            <span className="text-amber-800 font-semibold font-mono">
                              • आधी जमा व्याज: ₹{(closurePreview.alreadyCapitalizedInterest || 0).toFixed(2)} वजा
                            </span>
                          )}
                          {verifiedProvisionedInterest > 0 && (
                            <span className="text-emerald-800 font-semibold font-mono">
                              • तरतूद शिल्लक: ₹{verifiedProvisionedInterest.toFixed(2)}
                            </span>
                          )}
                        </div>
                        {activeTab === 'withdrawal' && (
                          <span className="text-amber-900 font-semibold whitespace-nowrap shrink-0">
                            सायकल #{closurePreview.currentCycleNumber + 1} रीसेट • उर्वरित{' '}
                            <b className="font-mono">₹{formatINR(remainingBalanceAfterAction)}</b> • मुदत{' '}
                            {new Date(withdrawalPreview?.fixedMaturityDate || closurePreview.maturityDate).toLocaleDateString('en-GB')}
                          </span>
                        )}
                      </div>

                      {isAmountOverridden && (
                        <input
                          type="text"
                          value={overrideReason}
                          onChange={(e) => setOverrideReason(e.target.value)}
                          placeholder="मॅन्युअल बदलाचे कारण (Override Reason - ऐच्छिक)..."
                          className="w-full h-7 text-[11px] border border-amber-300 rounded-sm px-2 bg-white text-slate-900 focus:outline-none focus:border-primary"
                        />
                      )}
                    </div>

                    {/* Compact Payout Mode & GL Reflection */}
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                        <div className="md:col-span-4">
                          <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">
                            पेमेंट माध्यम <span className="text-rose-600">*</span>
                          </label>
                          <select
                            value={paymentMode}
                            onChange={(e) => {
                              const mode = e.target.value as PaymentModeOption;
                              setPaymentMode(mode);
                              if (mode !== 'Bank') {
                                setBankLedgerId(0);
                                setReferenceNo('');
                              }
                            }}
                            className={`${ctrlClass} font-bold cursor-pointer`}
                          >
                            <option value="Cash">रोख (Cash)</option>
                            <option value="Bank">बँक खाते / NEFT / RTGS (Bank)</option>
                            <option value="Saving Transfer">बचत खात्यात वर्ग (Saving Transfer)</option>
                            <option value="Adjust in Loan">कर्ज खात्यात समायोजन (Adjust in Loan)</option>
                          </select>
                        </div>

                        <div className="md:col-span-8">
                          <label className="block text-[10.5px] font-bold text-gray-700 mb-0.5">
                            शेरा / टिप्पणी (Narration)
                          </label>
                          <input
                            type="text"
                            className={ctrlClass}
                            placeholder="कारण किंवा विशेष शेरा..."
                            value={narration}
                            onChange={(e) => setNarration(e.target.value)}
                          />
                        </div>
                      </div>

                      {paymentMode === 'Cash' ? (
                        <CashLedgerReflectBadge
                          branchId={closurePreview.branchId}
                          transactionType="Withdrawal"
                          compact
                          className="!py-1 !px-2"
                        />
                      ) : (
                        <div className="p-2 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary space-y-2">
                          {paymentMode === 'Bank' && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 items-end">
                              <div>
                                <label className="block text-[10.5px] font-bold text-slate-700 mb-0.5">
                                  बँक जी.एल. खाते (Bank GL) <span className="text-rose-600">*</span>
                                </label>
                                <BankLedgerSelect
                                  value={bankLedgerId}
                                  onChange={setBankLedgerId}
                                  disabled={isPassingMode}
                                  hideLabel
                                  showCountBadge
                                />
                              </div>
                              <div>
                                <label className="block text-[10.5px] font-bold text-slate-700 mb-0.5">
                                  चेक / UTR संदर्भ क्र.
                                </label>
                                <input
                                  type="text"
                                  className={ctrlClass}
                                  placeholder="उदा. Chq No / UTR"
                                  value={referenceNo}
                                  onChange={(e) => setReferenceNo(e.target.value)}
                                />
                              </div>
                            </div>
                          )}

                          {paymentMode === 'Saving Transfer' && (
                            <div className="space-y-1">
                              <label className="block text-[10.5px] font-bold text-emerald-950">
                                रक्कम जमा करण्याचे सक्रिय बचत खाते <span className="text-rose-600">*</span>
                              </label>
                              {customerSavingAccounts.length === 0 ? (
                                <div className="text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 p-1.5 rounded-sm">
                                  या ग्राहकाचे कोणतेही सक्रिय बचत खाते आढळले नाही. कृपया प्रथम बचत खाते उघडा किंवा रोख / बँक पर्याय निवडा.
                                </div>
                              ) : (
                                <>
                                  <select
                                    value={savingAccountId}
                                    onChange={(e) => setSavingAccountId(parseInt(e.target.value, 10) || 0)}
                                    disabled={isPassingMode}
                                    className={`${ctrlClass} font-bold border-emerald-300`}
                                  >
                                    <option value={0}>-- सक्रिय बचत खाते निवडा --</option>
                                    {customerSavingAccounts.map((sa: any) => (
                                      <option key={sa.savingAccountID} value={sa.savingAccountID}>
                                        {sa.accountNo} - {sa.customerName || sa.customer?.firstName || ''} (शिल्लक: ₹
                                        {Number(sa.currentBalance || 0).toFixed(2)})
                                      </option>
                                    ))}
                                  </select>
                                  <p className="text-[10px] text-emerald-800 font-semibold">
                                    सुरक्षा नियम: बचत खात्यातील शिल्लक चेकरने व्हाउचर मंजूर (Approve) केल्यावरच वाढेल.
                                  </p>
                                </>
                              )}
                            </div>
                          )}

                          {paymentMode === 'Adjust in Loan' && (
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-[11px] text-slate-900">
                                  कर्ज खाते समायोजन व Waterfall वसुली (Loan Set-Off)
                                </span>
                                {closurePreview.hasDirectLien && (
                                  <span className="px-2 py-0.5 rounded-sm bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-bold">
                                    तारण बोजा मुक्ती (Lien Release on Closure)
                                  </span>
                                )}
                              </div>

                              {activeLoanList.length === 0 ? (
                                <div className="text-[11px] font-bold text-red-700 bg-white border border-red-200 p-1.5 rounded-sm">
                                  या ग्राहकाकडे समायोजनासाठी कोणतेही सक्रिय थकीत कर्ज खाते आढळले नाही.
                                </div>
                              ) : (
                                <>
                                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                                    <div className="md:col-span-8">
                                      <label className="block text-[10.5px] font-bold text-slate-700 mb-0.5">
                                        सक्रिय कर्ज खाते निवडा <span className="text-rose-600">*</span>
                                      </label>
                                      <select
                                        value={targetLoanAccountId}
                                        onChange={(e) => setTargetLoanAccountId(Number(e.target.value) || 0)}
                                        disabled={
                                          activeTab === 'closure' &&
                                          !!closurePreview.hasDirectLien &&
                                          !!closurePreview.directLienLoanAccountId
                                        }
                                        className={`${ctrlClass} font-bold border-amber-300`}
                                      >
                                        {activeLoanList.map((ln) => (
                                          <option key={ln.loanAccountId} value={ln.loanAccountId}>
                                            {ln.loanAccountNo} ({ln.loanType}) — मुद्दल: ₹{ln.principalBalance.toFixed(2)} | व्याज/दंड: ₹
                                            {ln.overdueInterest.toFixed(2)} | एकूण येणे: ₹{ln.totalOutstanding.toFixed(2)}
                                            {ln.isDirectLienLoan ? ' [तारण कर्ज]' : ''}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div className="md:col-span-4">
                                      <label className="block text-[10.5px] font-bold text-slate-700 mb-0.5">
                                        कर्जात जमा रक्कम (₹) <span className="text-rose-600">*</span>
                                      </label>
                                      <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        max={maxLoanAdjustable}
                                        readOnly={activeTab === 'closure' && !!closurePreview.hasDirectLien}
                                        value={loanAdjustAmountInput}
                                        onChange={(e) => setLoanAdjustAmountInput(e.target.value)}
                                        className={`${ctrlClass} font-mono font-bold text-[#5A1A14] border-amber-300`}
                                      />
                                    </div>
                                  </div>

                                  {effectiveSurplusAmount > 0 && (
                                    <div className="p-2 bg-white border border-emerald-300 rounded-sm space-y-1.5">
                                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-bold text-emerald-900">
                                        <span>कर्ज भागल्यानंतर शिल्लक परतावा (Surplus):</span>
                                        <span className="font-mono text-emerald-700">
                                          ₹ {formatINR(effectiveSurplusAmount)}
                                        </span>
                                      </div>
                                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                                        <div className="md:col-span-4">
                                          <select
                                            value={surplusPaymentMode}
                                            onChange={(e) => setSurplusPaymentMode(e.target.value as SurplusModeOption)}
                                            className={`${ctrlClass} font-bold`}
                                          >
                                            <option value="Cash">रोख (Cash)</option>
                                            <option value="Bank">बँक खाते (Bank)</option>
                                            <option value="Saving Transfer">बचत खाते वर्ग (Saving)</option>
                                          </select>
                                        </div>
                                        {surplusPaymentMode === 'Cash' && (
                                          <div className="md:col-span-8">
                                            <CashLedgerReflectBadge
                                              branchId={closurePreview.branchId}
                                              transactionType="Withdrawal"
                                              compact
                                              className="!py-1 !px-2"
                                            />
                                          </div>
                                        )}
                                        {surplusPaymentMode === 'Bank' && (
                                          <div className="md:col-span-8">
                                            <BankLedgerSelect
                                              value={surplusBankLedgerId}
                                              onChange={setSurplusBankLedgerId}
                                              hideLabel
                                              showCountBadge
                                            />
                                          </div>
                                        )}
                                        {surplusPaymentMode === 'Saving Transfer' && (
                                          <div className="md:col-span-8">
                                            <select
                                              value={surplusSavingAccountId}
                                              onChange={(e) => setSurplusSavingAccountId(Number(e.target.value) || 0)}
                                              className={`${ctrlClass} font-bold border-emerald-300`}
                                            >
                                              <option value={0}>-- सक्रिय बचत खाते निवडा --</option>
                                              {customerSavingAccounts.map((sa: any) => (
                                                <option key={sa.savingAccountID} value={sa.savingAccountID}>
                                                  {sa.accountNo} (शिल्लक: ₹{Number(sa.currentBalance || 0).toFixed(2)})
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Compact Horizontal Footer Action Bar */}
              <div className="px-3 py-2 bg-slate-50/70 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="px-2 py-0.5 rounded-sm bg-white border border-gray-200 font-mono text-slate-700">
                    मुद्दल: <b>₹{formatINR(activePrincipal)}</b>
                  </span>
                  <span className="px-2 py-0.5 rounded-sm bg-rose-50 border border-rose-200 font-mono text-rose-700">
                    कपात: <b>-₹{formatINR(effectivePenalty)}</b>
                  </span>
                  <span className="px-2 py-0.5 rounded-sm bg-amber-50 border border-amber-200 font-mono text-emerald-700">
                    व्याज: <b>+₹{formatINR(effectiveInterest)}</b>
                  </span>
                  <span className="px-2 py-0.5 rounded-sm bg-teal-50 border border-teal-300 font-mono text-primary font-bold">
                    निव्वळ देय: ₹{formatINR(effectiveNetPayable)}
                  </span>
                  {voucherPreviewLines.length > 0 && !isVoucherBalanced && (
                    <span className="px-2 py-0.5 rounded-sm bg-red-100 border border-red-300 text-red-800 font-bold">
                      ⚠️ व्हाउचर असंतुलित
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleResetForm}
                    className="h-8 px-3 bg-white hover:bg-slate-100 text-slate-700 border border-gray-300 rounded-sm text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>नवीन नोंद</span>
                  </button>

                  {activeTab === 'withdrawal' ? (
                    <button
                      type="button"
                      onClick={handleExecuteWithdrawal}
                      disabled={
                        loading ||
                        !closurePreview ||
                        typedWithdrawalAmount <= 0 ||
                        typedWithdrawalAmount > closurePreview.totalDepositedAmount ||
                        !isVoucherBalanced
                      }
                      className="h-8 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-sm font-bold text-xs shadow-2xs cursor-pointer inline-flex items-center gap-1.5 transition"
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      <span>
                        {loading
                          ? 'प्रक्रिया सुरू...'
                          : `विड्रॉल सेव्ह करा (₹${formatINR(effectiveNetPayable)})`}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleClose}
                      disabled={loading || !closurePreview || !isVoucherBalanced}
                      className="h-8 px-4 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-sm font-bold text-xs shadow-2xs cursor-pointer inline-flex items-center gap-1.5 transition"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>
                        {loading
                          ? 'प्रक्रिया सुरू...'
                          : `खाते कायमचे बंद करा (₹${formatINR(effectiveNetPayable)})`}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Collapsible Past Withdrawals History Card */}
            {closurePreview && withdrawalHistory.length > 0 && (
              <div className="bg-white rounded-sm shadow-xs border border-gray-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setHistoryOpen((prev) => !prev)}
                  className="w-full px-3.5 py-2 bg-slate-50 hover:bg-slate-100 border-b border-gray-200 flex items-center justify-between text-left cursor-pointer"
                >
                  <span className="text-[11px] font-bold text-slate-800 inline-flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-primary" />
                    <span>पूर्वीचा विड्रॉल इतिहास (Past Withdrawals &amp; Cycles)</span>
                    <span className="px-1.5 py-0.5 rounded-sm bg-white border border-gray-300 font-mono text-[10px] text-slate-700">
                      {withdrawalHistory.length} नोंदी
                    </span>
                  </span>
                  {historyOpen ? (
                    <ChevronUp className="w-4 h-4 text-slate-500" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-500" />
                  )}
                </button>

                {historyOpen && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px] border-collapse leading-tight">
                      <thead className="bg-[#5A1A14] text-amber-50 text-[10px] font-bold">
                        <tr>
                          <th className="px-2 py-1.5 text-center whitespace-nowrap">सायकल #</th>
                          <th className="px-2 py-1.5 whitespace-nowrap">तारीख</th>
                          <th className="px-2 py-1.5 text-right whitespace-nowrap">मुद्दल</th>
                          <th className="px-2 py-1.5 text-right whitespace-nowrap">कमिशन कपात (-)</th>
                          <th className="px-2 py-1.5 text-right whitespace-nowrap">व्याज नावे (+)</th>
                          <th className="px-2 py-1.5 text-right whitespace-nowrap">देय परतावा</th>
                          <th className="px-2 py-1.5 whitespace-nowrap">माध्यम</th>
                          <th className="px-2 py-1.5 text-right whitespace-nowrap">उर्वरित शिल्लक</th>
                          <th className="px-2 py-1.5 whitespace-nowrap">व्हाउचर क्र.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 text-[11px]">
                        {withdrawalHistory.map((item) => (
                          <tr key={item.withdrawalID} className="hover:bg-slate-50 font-mono">
                            <td className="px-2 py-1.5 text-center font-bold text-[#9A3412] align-middle">
                              #{item.cycleNumber}
                            </td>
                            <td className="px-2 py-1.5 align-middle whitespace-nowrap">
                              {new Date(item.withdrawalDate).toLocaleDateString('en-GB')}
                            </td>
                            <td className="px-2 py-1.5 text-right font-bold text-gray-800 align-middle">
                              ₹{item.requestedAmount.toFixed(2)}
                            </td>
                            <td
                              className="px-2 py-1.5 text-right text-rose-600 align-middle"
                              title={item.deductionLedgerName || ''}
                            >
                              <div>₹{item.penaltyAmount.toFixed(2)}</div>
                              {item.penaltyAmount > 0 && item.deductionLedgerName && (
                                <div className="font-sans text-[9px] text-rose-700/80 truncate max-w-[130px] ml-auto">
                                  {item.deductionLedgerName}
                                </div>
                              )}
                            </td>
                            <td
                              className="px-2 py-1.5 text-right text-emerald-700 align-middle"
                              title={item.interestDebitLedgerName || ''}
                            >
                              <div>₹{Number(item.interestAmount || 0).toFixed(2)}</div>
                              {Number(item.interestAmount || 0) > 0 && item.interestDebitLedgerName && (
                                <div className="font-sans text-[9px] text-emerald-800/80 truncate max-w-[130px] ml-auto">
                                  {item.interestDebitLedgerName}
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-right font-bold text-emerald-700 align-middle">
                              ₹{item.netPaidAmount.toFixed(2)}
                            </td>
                            <td className="px-2 py-1.5 font-sans text-[10px] font-bold text-slate-700 align-middle whitespace-nowrap">
                              {item.paymentMode || 'Cash'}
                            </td>
                            <td className="px-2 py-1.5 text-right font-bold text-[#5A1A14] align-middle">
                              ₹{item.remainingBalance.toFixed(2)}
                            </td>
                            <td className="px-2 py-1.5 text-gray-500 font-sans text-[10px] align-middle whitespace-nowrap">
                              {item.voucherNo || '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RIGHT STICKY 4 COLS: Compact Account Summary & KPIs + Collapsible Voucher Preview */}
          <div className="lg:col-span-4 space-y-2 lg:sticky lg:top-1.5 min-w-0">
            {/* Card 1: Account Summary, 2x2 KPIs & CBS Settlement Table */}
            <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary overflow-hidden">
              <div className="px-2.5 py-1.5 bg-teal-50/70 border-b border-teal-200/80 flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-900">
                  खाते सारांश व परतावा तपशील
                </span>
                {closurePreview && (
                  <span className="text-[10px] font-mono font-bold text-primary bg-white px-1.5 py-0.2 rounded-sm border border-teal-200">
                    सायकल #{closurePreview.currentCycleNumber}
                  </span>
                )}
              </div>

              {!closurePreview ? (
                <div className="min-h-[200px] flex flex-col items-center justify-center p-4 text-center space-y-1">
                  <Banknote className="w-7 h-7 text-gray-300" />
                  <p className="text-xs font-bold text-gray-600">खाते निवडलेले नाही</p>
                  <p className="text-[10.5px] text-gray-400 max-w-[220px]">
                    डाव्या बाजूने पिग्मी खाते निवडताच खात्याचा सारांश व परतावा हिशोब येथे दिसेल.
                  </p>
                </div>
              ) : (
                <div className="p-2.5 space-y-2">
                  {/* Profile Box */}
                  <div className="bg-teal-50/50 border border-teal-200/80 rounded-sm p-2 space-y-0.5 text-[10.5px]">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-gray-900 truncate">
                        {closurePreview.customerName || closurePreview.memberName}
                      </span>
                      {closurePreview.cifNo && (
                        <span className="font-mono text-[9.5px] text-slate-600 shrink-0">
                          {closurePreview.cifNo}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-primary font-bold">
                      <span>{closurePreview.accountNo}</span>
                      {closurePreview.legacyAccountNumber && (
                        <span className="bg-purple-100 text-purple-950 border border-purple-300 px-1 rounded-sm text-[9px]">
                          जुना: {closurePreview.legacyAccountNumber}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600 font-mono pt-1 border-t border-teal-200/60">
                      <span>
                        <span className="font-sans text-slate-500">सायकल: </span>
                        <b className="text-slate-800">{new Date(closurePreview.cycleStartDate).toLocaleDateString('en-GB')}</b>
                      </span>
                      <span>
                        <span className="font-sans text-slate-500">मुदत: </span>
                        <b className="text-slate-800">{new Date(closurePreview.maturityDate).toLocaleDateString('en-GB')}</b>
                      </span>
                    </div>
                  </div>

                  {/* 2x2 KPI Tiles */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="p-1.5 rounded-sm bg-amber-50/80 border border-amber-200">
                      <span className="block text-[9.5px] font-bold text-amber-900">चालू जमा शिल्लक</span>
                      <span className="font-mono font-black text-xs text-amber-950">
                        ₹{formatINR(closurePreview.totalDepositedAmount)}
                      </span>
                    </div>
                    <div className="p-1.5 rounded-sm bg-emerald-50/80 border border-emerald-200">
                      <span className="block text-[9.5px] font-bold text-emerald-900">निव्वळ देय परतावा</span>
                      <span className="font-mono font-black text-xs text-emerald-800">
                        ₹{formatINR(effectiveNetPayable)}
                      </span>
                    </div>
                    <div className="p-1.5 rounded-sm bg-orange-50/80 border border-orange-200">
                      <span className="block text-[9.5px] font-bold text-orange-900">सायकल कालावधी</span>
                      <span className="font-mono font-bold text-[10.5px] text-orange-950">
                        #{closurePreview.currentCycleNumber} • {closurePreview.tenureDaysInCycle} दि.
                      </span>
                    </div>
                    <div className="p-1.5 rounded-sm bg-cyan-50/80 border border-cyan-200">
                      <span className="block text-[9.5px] font-bold text-cyan-900">उर्वरित शिल्लक</span>
                      <span className="font-mono font-bold text-[10.5px] text-cyan-950">
                        {activeTab === 'closure'
                          ? '₹0.00 (बंद)'
                          : `₹${formatINR(remainingBalanceAfterAction)}`}
                      </span>
                    </div>
                  </div>

                  {/* Read-Only CBS Settlement Summary Table */}
                  <div className="border border-gray-200 rounded-sm divide-y divide-gray-200 text-[10.5px]">
                    <div className="px-2 py-1 flex items-center justify-between">
                      <span className="text-slate-600 font-medium">
                        {activeTab === 'closure' ? 'एकूण जमा मुद्दल' : 'काढायची मुद्दल'}
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        ₹ {formatINR(activePrincipal)}
                      </span>
                    </div>
                    <div className="px-2 py-1 flex items-center justify-between">
                      <span className="text-rose-700 font-medium inline-flex items-center gap-1">
                        <span>कमिशन कपात (-)</span>
                        <span className="text-[9px] font-mono bg-rose-50 border border-rose-200 px-1 rounded-sm">
                          {effectivePenaltyPct}%
                        </span>
                      </span>
                      <span className="font-mono font-bold text-rose-700">
                        - ₹ {formatINR(effectivePenalty)}
                      </span>
                    </div>
                    <div className="px-2 py-1 flex items-center justify-between">
                      <span className="text-emerald-700 font-medium">पिग्मी व्याज नावे (+)</span>
                      <span className="font-mono font-bold text-emerald-700">
                        + ₹ {formatINR(effectiveInterest)}
                      </span>
                    </div>
                    {paymentMode === 'Adjust in Loan' && (
                      <>
                        <div className="px-2 py-1 flex items-center justify-between bg-amber-50/60">
                          <span className="text-amber-900 font-medium">कर्ज वजावट (-)</span>
                          <span className="font-mono font-bold text-amber-900">
                            - ₹ {formatINR(effectiveLoanAdjustAmount)}
                          </span>
                        </div>
                        <div className="px-2 py-1 flex items-center justify-between bg-emerald-50/50">
                          <span className="text-emerald-900 font-medium">शिल्लक परतावा</span>
                          <span className="font-mono font-bold text-emerald-800">
                            ₹ {formatINR(effectiveSurplusAmount)}
                          </span>
                        </div>
                      </>
                    )}
                    <div className="px-2 py-1.5 flex items-center justify-between bg-teal-50/80 border-l-4 border-l-primary font-extrabold">
                      <span className="text-slate-900">निव्वळ देय परतावा</span>
                      <span className="font-mono text-primary">
                        ₹ {formatINR(effectiveNetPayable)}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Card 2: Collapsible Live Accounting Voucher Preview */}
            {voucherPreviewLines.length > 0 && (
              <div className="bg-white rounded-sm shadow-xs border border-gray-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setVoucherPreviewOpen((prev) => !prev)}
                  className="w-full px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 border-b border-gray-200 flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <span className="text-[11px] font-bold text-slate-800 inline-flex items-center gap-1.5 min-w-0">
                    <Scale className="w-3.5 h-3.5 text-primary shrink-0" />
                    <span className="truncate">लेखा व्हाउचर प्रिव्ह्यू</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 rounded-sm text-[9.5px] font-bold border ${
                        isVoucherBalanced
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : 'bg-red-100 text-red-800 border-red-300'
                      }`}
                    >
                      {isVoucherBalanced ? '✓ संतुलित' : '⚠️ असंतुलित'}
                    </span>
                    {voucherPreviewOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </div>
                </button>

                {voucherPreviewOpen && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[10.5px] border-collapse leading-tight">
                      <thead className="bg-[#5A1A14] text-amber-50 text-[9.5px] font-bold">
                        <tr>
                          <th className="px-2 py-1.5 text-center w-12 whitespace-nowrap">Dr/Cr</th>
                          <th className="px-2 py-1.5 text-left">जी.एल. खाते</th>
                          <th className="px-2 py-1.5 text-right w-24 whitespace-nowrap">रक्कम (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200">
                        {voucherPreviewLines.map((ln, idx) => (
                          <tr key={idx} className={ln.warning ? 'bg-red-50' : ''}>
                            <td className="px-2 py-1 text-center font-mono font-bold align-top">
                              <span className={ln.drCr === 'Dr' ? 'text-amber-700' : 'text-emerald-700'}>
                                {ln.drCr}
                              </span>
                            </td>
                            <td
                              className={`px-2 py-1 font-semibold break-words ${
                                ln.warning ? 'text-red-700' : 'text-gray-800'
                              }`}
                            >
                              {ln.ledgerLabel}
                            </td>
                            <td className="px-2 py-1 text-right font-mono font-bold text-gray-900 align-top whitespace-nowrap">
                              {formatINR(ln.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-slate-50 border-t border-gray-200 font-mono text-[10px] font-bold">
                        <tr>
                          <td colSpan={3} className="px-2 py-1 text-right text-slate-700">
                            Dr ₹{formatINR(totalPreviewDr)} | Cr ₹{formatINR(totalPreviewCr)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white rounded-sm max-w-md w-full p-4 space-y-3 shadow-xl border border-gray-200 border-t-2 border-t-rose-600">
            <h3 className="text-sm font-bold text-rose-700">व्हाउचर नामंजूर / रद्द करा</h3>
            <p className="text-xs text-gray-600">
              हे व्हाउचर रद्द केल्यास पिग्मी खाते, सायकल, कर्ज वजावट व तारण बोजा मूळ स्थितीवर पूर्ववत (Lossless Rollback) केले जातील. कृपया कारण नमूद करा:
            </p>
            <textarea
              className="w-full border border-gray-300 rounded-sm p-2 text-xs focus:outline-none focus:border-primary"
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="नामंजूरीचे कारण लिहा..."
            />
            <div className="flex justify-end space-x-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="px-3 py-1.5 border border-gray-300 rounded-sm text-xs font-semibold hover:bg-gray-50 cursor-pointer"
              >
                रद्द करा
              </button>
              <button
                type="button"
                disabled={passingActionLoading || !rejectReason.trim()}
                onClick={handleRejectVoucher}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-sm text-xs font-bold transition disabled:opacity-50 cursor-pointer"
              >
                {passingActionLoading ? 'प्रक्रिया सुरू...' : 'पुष्टी करा व रद्द करा'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable A4/A5 Pigmy Settlement Receipt Modal */}
      {receiptModalData && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 print:static print:bg-transparent print:p-0">
          <div className="bg-white rounded-md max-w-2xl w-full p-6 shadow-2xl border border-gray-300 space-y-4 print:shadow-none print:border print:max-w-full">
            <div className="flex items-center justify-between border-b pb-3 print:hidden">
              <div className="flex items-center gap-1.5 text-emerald-800 font-bold text-sm">
                <CheckCircle className="w-5 h-5 text-emerald-600" />
                <span>पिग्मी परतावा पावती तयार (Settlement Receipt)</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 bg-primary hover:bg-[#7C2418] text-white rounded text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>प्रिंट करा (Print)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReceiptModalData(null)}
                  className="px-3 py-1.5 border border-gray-300 rounded text-xs font-bold text-gray-700 hover:bg-gray-100 cursor-pointer"
                >
                  बंद करा
                </button>
              </div>
            </div>

            {/* Printable Receipt Content */}
            <div className="border-2 border-gray-800 p-4 space-y-3 text-gray-900">
              <div className="text-center border-b border-gray-400 pb-2">
                <h2 className="text-base font-extrabold">
                  {sansthaDetail?.sansthaNameMarathi || sansthaDetail?.sansthaName || 'पतसंस्था मर्यादित'}
                </h2>
                {sansthaDetail?.address && <p className="text-[11px] text-gray-600">{sansthaDetail.address}</p>}
                <div className="mt-1 inline-block px-3 py-0.5 bg-gray-900 text-white text-xs font-bold rounded">
                  {receiptModalData.type === 'Closure'
                    ? 'पिग्मी ठेव खाते बंद परतावा पावती (Pigmy Closure Settlement Voucher)'
                    : 'पिग्मी अंशतः विड्रॉल परतावा पावती (Pigmy Withdrawal Voucher)'}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs border-b border-gray-300 pb-2">
                <div><strong>खातेदाराचे नाव:</strong> {receiptModalData.customerName}</div>
                <div className="text-right"><strong>दिनांक:</strong> {new Date(receiptModalData.date).toLocaleDateString('en-GB')}</div>
                <div><strong>पिग्मी खाते क्र.:</strong> {receiptModalData.accountNo} {receiptModalData.legacyAccountNo ? `(जुना: ${receiptModalData.legacyAccountNo})` : ''}</div>
                <div className="text-right"><strong>व्हाउचर क्र.:</strong> <span className="font-mono">{receiptModalData.voucherNo}</span></div>
                <div><strong>योजना:</strong> {receiptModalData.schemeName || '-'} (सायकल #{receiptModalData.cycleNumber})</div>
                <div className="text-right"><strong>पेमेंट माध्यम:</strong> {receiptModalData.paymentMode}</div>
              </div>

              <table className="w-full text-[11px] border border-gray-400 border-collapse leading-tight">
                <thead>
                  <tr className="bg-[#5A1A14] border-b border-gray-400 text-amber-50">
                    <th className="px-2 py-1.5 text-left border-r border-gray-400 whitespace-nowrap">तपशील (Particulars)</th>
                    <th className="px-2 py-1.5 text-right w-36 whitespace-nowrap">रक्कम (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-300">
                  <tr>
                    <td className="px-2 py-1 border-r border-gray-400 align-middle">
                      {receiptModalData.type === 'Closure' ? 'एकूण जमा पिग्मी ठेव मुद्दल' : 'मागितलेली पिग्मी विड्रॉल मुद्दल'}
                    </td>
                    <td className="px-2 py-1 text-right font-mono font-bold align-middle">{receiptModalData.principalAmount.toFixed(2)}</td>
                  </tr>
                  {receiptModalData.penaltyAmount > 0 && (
                    <tr>
                      <td className="px-2 py-1 border-r border-gray-400 text-rose-800 align-middle">
                        वजा: पिग्मी कमिशन कपात{receiptModalData.deductionLedgerName ? ` (${receiptModalData.deductionLedgerName})` : ''}
                      </td>
                      <td className="px-2 py-1 text-right font-mono font-bold text-rose-700 align-middle">- {receiptModalData.penaltyAmount.toFixed(2)}</td>
                    </tr>
                  )}
                  {receiptModalData.interestAmount > 0 && (
                    <tr>
                      <td className="px-2 py-1 border-r border-gray-400 text-emerald-800 align-middle">
                        अधिक: पिग्मी व्याज नावे{receiptModalData.interestDebitLedgerName ? ` (${receiptModalData.interestDebitLedgerName})` : ''}
                      </td>
                      <td className="px-2 py-1 text-right font-mono font-bold text-emerald-700 align-middle">+ {receiptModalData.interestAmount.toFixed(2)}</td>
                    </tr>
                  )}
                  <tr className="bg-gray-50 font-extrabold">
                    <td className="px-2 py-1 border-r border-gray-400 align-middle">एकूण निव्वळ देय रक्कम (Net Payable)</td>
                    <td className="px-2 py-1 text-right font-mono text-sm align-middle">₹ {receiptModalData.netPayableAmount.toFixed(2)}</td>
                  </tr>
                  {receiptModalData.loanAdjustedAmount > 0 && (
                    <>
                      <tr>
                        <td className="px-2 py-1 border-r border-gray-400 text-[#5A1A14] align-middle">
                          वजा: कर्ज खाते समायोजन ({receiptModalData.targetLoanNo || 'Loan Account'})
                        </td>
                        <td className="px-2 py-1 text-right font-mono font-bold text-[#7C2418] align-middle">- {receiptModalData.loanAdjustedAmount.toFixed(2)}</td>
                      </tr>
                      <tr>
                        <td className="px-2 py-1 border-r border-gray-400 font-bold align-middle">
                          खातेदारास अदा शिल्लक परतावा ({receiptModalData.surplusPaymentMode || 'Cash'})
                        </td>
                        <td className="px-2 py-1 text-right font-mono font-bold align-middle">₹ {receiptModalData.surplusPayoutAmount.toFixed(2)}</td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>

              {receiptModalData.type === 'Withdrawal' && (
                <div className="text-[11px] text-gray-700">
                  <strong>उर्वरित पिग्मी खाते शिल्लक:</strong> ₹ {receiptModalData.remainingBalance.toFixed(2)} (नवीन सायकल #{receiptModalData.cycleNumber + 1})
                </div>
              )}

              <div className="pt-8 grid grid-cols-3 gap-4 text-center text-[11px] font-bold">
                <div className="border-t border-gray-500 pt-1">रक्कम घेणाऱ्याची सही (खातेदार)</div>
                <div className="border-t border-gray-500 pt-1">लिपिक / कॅशियर सही</div>
                <div className="border-t border-gray-500 pt-1">शाखा व्यवस्थापक सही</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PigmyClosureMaster;
