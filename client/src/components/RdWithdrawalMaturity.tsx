import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import SearchableSelect from './SearchableSelect';
import BankLedgerSelect from './common/BankLedgerSelect';
import CashLedgerReflectBadge from './common/CashLedgerReflectBadge';
import CbsDateInput from './common/CbsDateInput';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import {
  Landmark,
  Building2,
  RefreshCw,
  CheckCircle,
  Clock,
  RotateCcw,
  Save,
  PlusCircle,
  BookOpen,
  ShieldCheck,
  ArrowLeft,
  Trash2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  X,
  Layers
} from 'lucide-react';

interface RdAccount {
  rdAccountID: number;
  accountNo: string;
  legacyAccountNumber?: string;
  memberCode: string;
  memberName: string;
  customerName?: string;
  cifNo?: string;
  schemeName: string;
  installmentAmount: number;
  totalPaidInstallments: number;
  totalDepositedAmount: number;
  durationMonths: number;
  interestRate: number;
  prematurePenaltyRate?: number;
  effectiveAccruedInt?: number;
  legacyAccruedInt?: number;
  maturityDate: string;
  maturityAmount: number;
  status: string;
  openingDate: string;
  branchID?: number;
  customerID?: number;
  memberID?: number;
  isLienMarked?: boolean;
  lienLoanAccountNo?: string;
  rdLiabilityLedgerName?: string;
  interestPayableLedgerName?: string;
  interestExpenseLedgerName?: string;
  penaltyIncomeLedgerName?: string;
}

interface FdScheme {
  fdSchemeID: number;
  schemeName: string;
  interestRate: number;
  durationMonths: number;
  branchID?: number | null;
  branch?: { branchID: number; branchName: string } | null;
}

interface RdWithdrawalMaturityProps {
  voucherId?: number;
  isPassingMode?: boolean;
  onNavigate?: (tab: string, subTab?: string) => void;
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

function normalizeNumericText(raw: string, allowNegative = false): string {
  if (!raw) return '';
  let converted = '';
  for (const ch of raw) {
    converted += DEVANAGARI_DIGITS[ch] ?? ch;
  }
  converted = converted.replace(/,/g, '').replace(/\s+/g, '');
  let cleaned = '';
  let hasDot = false;
  for (let i = 0; i < converted.length; i++) {
    const c = converted[i];
    if (c >= '0' && c <= '9') {
      cleaned += c;
    } else if (c === '.' && !hasDot) {
      hasDot = true;
      cleaned += c;
    } else if (allowNegative && c === '-' && cleaned.length === 0) {
      cleaned += c;
    }
  }
  return cleaned;
}

function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

function formatINR(val: number): string {
  return round2(val).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default function RdWithdrawalMaturity({
  voucherId: propVoucherId,
  isPassingMode: propIsPassingMode,
  onNavigate,
  onClose,
}: RdWithdrawalMaturityProps & { onClose?: () => void } = {}) {
  const queryParams = new URLSearchParams(window.location.search);
  const voucherId =
    propVoucherId ||
    (queryParams.get('voucherId') ? parseInt(queryParams.get('voucherId')!, 10) : undefined);
  const isPassingMode = propIsPassingMode ?? queryParams.get('passingMode') === 'true';

  const [passingVoucherData, setPassingVoucherData] = useState<any>(null);
  const [passingClosureMeta, setPassingClosureMeta] = useState<any>(null);
  const [, setPassingLoading] = useState<boolean>(false);
  const [passingActionLoading, setPassingActionLoading] = useState<boolean>(false);
  const [rejectModalOpen, setRejectModalOpen] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');

  const [accounts, setAccounts] = useState<RdAccount[]>([]);
  const [selectedAccId, setSelectedAccId] = useState('');
  const [selectedAcc, setSelectedAcc] = useState<RdAccount | null>(null);
  const [accruedInterest, setAccruedInterest] = useState(0);

  const [fdSchemes, setFdSchemes] = useState<FdScheme[]>([]);
  const [targetFdSchemeId, setTargetFdSchemeId] = useState('');

  const { user } = useAuth();
  const activeBusinessDate = useBusinessDate();

  const [closureDate, setClosureDate] = useState(activeBusinessDate);

  useEffect(() => {
    if (user?.businessDate && !isPassingMode) {
      setClosureDate(user.businessDate.split('T')[0]);
    }
  }, [user?.businessDate, isPassingMode]);

  const [paymentMode, setPaymentMode] = useState<'Cash' | 'Bank' | 'Transfer'>('Cash');
  const [bankLedgerId, setBankLedgerId] = useState<number>(0);
  const [savingAccountId, setSavingAccountId] = useState<number>(0);
  const [customerSavingAccounts, setCustomerSavingAccounts] = useState<any[]>([]);
  const [loadingSavingAccounts, setLoadingSavingAccounts] = useState<boolean>(false);

  const [activeSubTab, setActiveSubTab] = useState<'matured' | 'premature' | 'renew'>('matured');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);

  // Editable Payout & Interest/Penalty two-way sync state
  const [payoutInputStr, setPayoutInputStr] = useState<string>('');
  const [netAdjustmentInputStr, setNetAdjustmentInputStr] = useState<string>('');
  const [isPayoutManuallyEdited, setIsPayoutManuallyEdited] = useState<boolean>(false);
  const [closureRemarks, setClosureRemarks] = useState<string>('');
  const [showVoucherPreview, setShowVoucherPreview] = useState<boolean>(true);

  const isTermCompletedForAccount = (acc: RdAccount | null, refDateStr: string): boolean => {
    if (!acc) return false;
    if (acc.status === 'Matured') return true;
    if (Number(acc.durationMonths) > 0 && Number(acc.totalPaidInstallments) >= Number(acc.durationMonths)) {
      return true;
    }
    if (acc.maturityDate) {
      const matDatePart = acc.maturityDate.split('T')[0];
      if (matDatePart && refDatePart(refDateStr) >= matDatePart) {
        return true;
      }
    }
    return false;
  };

  function refDatePart(d: string): string {
    return d ? d.split('T')[0] : activeBusinessDate;
  }

  // Formula-calculated default payout & premature metadata for current tab
  const formulaCalculation = useMemo(() => {
    if (!selectedAcc) {
      return {
        principal: 0,
        provisionedInterest: 0,
        defaultPayout: 0,
        defaultAdjustment: 0,
        prematureMonths: 0,
        prematureRate: 0,
        penaltyRate: 1,
        recalcPrematureInt: 0,
      };
    }

    const principal = round2(Number(selectedAcc.totalDepositedAmount) || 0);
    const provisioned = round2(Math.max(0, Number(accruedInterest) || 0));
    const penaltyRate = Number(selectedAcc.prematurePenaltyRate ?? 1.0);
    const baseRate = Number(selectedAcc.interestRate) || 0;
    const prematureRate = Math.max(0, round2(baseRate - penaltyRate));

    const opening = new Date(selectedAcc.openingDate);
    const closing = new Date(closureDate || activeBusinessDate);
    let actualMonths =
      (closing.getFullYear() - opening.getFullYear()) * 12 +
      (closing.getMonth() - opening.getMonth());
    if (!Number.isFinite(actualMonths) || actualMonths <= 0) actualMonths = 1;

    const p = Number(selectedAcc.installmentAmount) || 0;
    let totalPrematureMat = 0;
    for (let k = 1; k <= actualMonths; k++) {
      const monthsInBank = actualMonths - k + 1;
      const factor = Math.pow(1.0 + prematureRate / 400.0, monthsInBank / 3.0);
      totalPrematureMat += p * factor;
    }
    const recalcPrematureInt = Math.max(0, Math.round(totalPrematureMat - p * actualMonths));

    let defaultPayout = principal + provisioned;
    if (activeSubTab === 'premature') {
      defaultPayout = round2(principal + recalcPrematureInt);
    } else {
      // Matured or Renewal
      const termDone = isTermCompletedForAccount(selectedAcc, closureDate);
      const schemeMatAmt = round2(Number(selectedAcc.maturityAmount) || 0);
      if (provisioned > 0) {
        defaultPayout = round2(principal + provisioned);
      } else if (termDone && schemeMatAmt > principal) {
        defaultPayout = schemeMatAmt;
      } else {
        defaultPayout = round2(principal + provisioned);
      }
    }

    return {
      principal,
      provisionedInterest: provisioned,
      defaultPayout,
      defaultAdjustment: round2(defaultPayout - principal),
      prematureMonths: actualMonths,
      prematureRate,
      penaltyRate,
      recalcPrematureInt,
    };
  }, [selectedAcc, accruedInterest, activeSubTab, closureDate, activeBusinessDate]);

  // Keep editable inputs synced to formula default unless manually overridden (or in passing mode)
  useEffect(() => {
    if (!selectedAcc || isPassingMode) return;
    if (!isPayoutManuallyEdited) {
      setPayoutInputStr(String(round2(formulaCalculation.defaultPayout)));
      setNetAdjustmentInputStr(String(round2(formulaCalculation.defaultAdjustment)));
    }
  }, [
    selectedAcc,
    formulaCalculation.defaultPayout,
    formulaCalculation.defaultAdjustment,
    isPayoutManuallyEdited,
    isPassingMode,
  ]);

  // Live Double-Entry Settlement Breakdown (100% mirror of RdClosureSettlementHelper.BuildSettlementBreakdown)
  const liveSettlement = useMemo(() => {
    const p = formulaCalculation.principal;
    const a = formulaCalculation.provisionedInterest;
    const calc = formulaCalculation.defaultPayout;

    const parsedPayout = parseFloat(payoutInputStr);
    const finalPayout = Number.isFinite(parsedPayout) ? round2(parsedPayout) : calc;
    const isCustom = isPayoutManuallyEdited || Math.abs(finalPayout - calc) >= 0.01;

    let effectiveInterest = 0;
    let principalPenalty = 0;
    const payableDebit = a;
    let extraExpenseDebit = 0;
    let clawbackExpenseCredit = 0;

    if (finalPayout >= p) {
      effectiveInterest = round2(finalPayout - p);
      principalPenalty = 0;
      extraExpenseDebit = Math.max(0, round2(effectiveInterest - a));
      clawbackExpenseCredit = Math.max(0, round2(a - effectiveInterest));
    } else {
      effectiveInterest = 0;
      principalPenalty = round2(p - Math.max(0, finalPayout));
      extraExpenseDebit = 0;
      clawbackExpenseCredit = a;
    }

    const totalDr = round2(p + payableDebit + extraExpenseDebit);
    const totalCr = round2(Math.max(0, finalPayout) + principalPenalty + clawbackExpenseCredit);

    return {
      principal: p,
      provisionedInterest: a,
      calculatedPayout: calc,
      finalPayout,
      isCustom,
      effectiveInterest,
      principalPenalty,
      payableDebit,
      extraExpenseDebit,
      clawbackExpenseCredit,
      totalDr,
      totalCr,
      isBalanced: finalPayout > 0 && Math.abs(totalDr - totalCr) < 0.01,
    };
  }, [formulaCalculation, payoutInputStr, isPayoutManuallyEdited]);

  const handlePayoutInputChange = (rawValue: string) => {
    const normalized = normalizeNumericText(rawValue, false);
    setPayoutInputStr(normalized);
    setIsPayoutManuallyEdited(true);

    const parsed = parseFloat(normalized);
    if (Number.isFinite(parsed)) {
      const adj = round2(parsed - formulaCalculation.principal);
      setNetAdjustmentInputStr(String(adj));
    } else {
      setNetAdjustmentInputStr('');
    }
  };

  const handleNetAdjustmentInputChange = (rawValue: string) => {
    const normalized = normalizeNumericText(rawValue, true);
    setNetAdjustmentInputStr(normalized);
    setIsPayoutManuallyEdited(true);

    if (normalized === '' || normalized === '-') {
      return;
    }
    const parsedAdj = parseFloat(normalized);
    if (Number.isFinite(parsedAdj)) {
      const nextPayout = round2(formulaCalculation.principal + parsedAdj);
      setPayoutInputStr(String(Math.max(0, nextPayout)));
    }
  };

  const handleResetToDefaultCalculation = () => {
    setIsPayoutManuallyEdited(false);
    setPayoutInputStr(String(round2(formulaCalculation.defaultPayout)));
    setNetAdjustmentInputStr(String(round2(formulaCalculation.defaultAdjustment)));
  };

  const loadCustomerSavingAccounts = async (custId?: number, preferredSavingId?: number) => {
    if (!custId || custId <= 0) {
      setCustomerSavingAccounts([]);
      setSavingAccountId(preferredSavingId || 0);
      return;
    }
    setLoadingSavingAccounts(true);
    try {
      const sbRes = await axios.get(`/api/SavingAccounts?customerId=${custId}`);
      const activeSbs = (sbRes.data || []).filter((s: any) => !s.status || s.status === 'Active');
      setCustomerSavingAccounts(activeSbs);
      if (preferredSavingId && preferredSavingId > 0) {
        setSavingAccountId(preferredSavingId);
      } else if (activeSbs.length > 0) {
        setSavingAccountId(activeSbs[0].savingAccountID);
      } else {
        setSavingAccountId(0);
      }
    } catch (err) {
      console.error('Failed to load customer saving accounts:', err);
      setCustomerSavingAccounts([]);
    } finally {
      setLoadingSavingAccounts(false);
    }
  };

  const loadPassingClosure = async (vId: number) => {
    setPassingLoading(true);
    try {
      const res = await axios.get(`/api/RdAccounts/closure-by-voucher/${vId}`);
      const { rdAccount, closureDetails, voucher } = res.data;
      setPassingVoucherData(voucher);
      setPassingClosureMeta(closureDetails || null);

      if (rdAccount) {
        setSelectedAccId(rdAccount.rdAccountID.toString());
        const hydratedAcc: RdAccount = {
          rdAccountID: rdAccount.rdAccountID,
          accountNo: rdAccount.accountNo,
          legacyAccountNumber: rdAccount.legacyAccountNumber,
          memberCode: rdAccount.cifNo || '',
          memberName: rdAccount.customerName || '',
          schemeName: rdAccount.schemeName || '',
          installmentAmount: rdAccount.installmentAmount,
          totalPaidInstallments: rdAccount.totalPaidInstallments,
          totalDepositedAmount: rdAccount.totalDepositedAmount,
          durationMonths: rdAccount.durationMonths,
          interestRate: Number(rdAccount.interestRate || 0),
          prematurePenaltyRate: Number(rdAccount.prematurePenaltyRate ?? 1.0),
          legacyAccruedInt: Number(rdAccount.legacyAccruedInt || 0),
          maturityDate: rdAccount.maturityDate,
          maturityAmount: rdAccount.maturityAmount,
          status: rdAccount.status,
          openingDate: rdAccount.openingDate,
          branchID: rdAccount.branchID,
          customerID: rdAccount.customerID,
        };
        setSelectedAcc(hydratedAcc);

        const hydratedPayout = round2(
          Number(closureDetails?.totalPayoutAmount ?? voucher?.totalAmount ?? rdAccount.totalDepositedAmount)
        );
        const intDiff = round2(hydratedPayout - Number(rdAccount.totalDepositedAmount || 0));
        setAccruedInterest(Math.max(0, intDiff));
        setPayoutInputStr(String(hydratedPayout));
        setNetAdjustmentInputStr(String(intDiff));
        setIsPayoutManuallyEdited(false);

        if (closureDetails?.closureType === 'PrematureClose') {
          setActiveSubTab('premature');
        } else if (closureDetails?.closureType === 'Renewal') {
          setActiveSubTab('renew');
          if (closureDetails?.targetFdSchemeID) {
            setTargetFdSchemeId(String(closureDetails.targetFdSchemeID));
          }
        } else {
          setActiveSubTab('matured');
        }

        if (closureDetails?.closureDate) {
          setClosureDate(closureDetails.closureDate.split('T')[0]);
        }

        const hydratedMode =
          closureDetails?.paymentMode === 'Bank'
            ? 'Bank'
            : closureDetails?.paymentMode === 'Transfer'
              ? 'Transfer'
              : 'Cash';
        setPaymentMode(hydratedMode);
        setBankLedgerId(Number(closureDetails?.bankLedgerID || 0));
        const hydratedSbId = Number(closureDetails?.savingAccountID || 0);
        setSavingAccountId(hydratedSbId);
        await loadCustomerSavingAccounts(rdAccount.customerID, hydratedSbId);
      }
    } catch (err: any) {
      console.error('Error loading RD closure voucher:', err);
      alert('आरडी क्लोजर व्हाउचर लोड करताना त्रुटी आली: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingLoading(false);
    }
  };

  const handlePassVoucher = async () => {
    if (!voucherId) return;
    if (!window.confirm('आपण खात्रीपूर्वक हे आरडी क्लोजर व्हाउचर मंजूर व पास करू इच्छिता?')) return;
    setPassingActionLoading(true);
    try {
      await axios.post('/api/VoucherPosting/Post', {
        voucherIds: [voucherId],
        approvedBy: user?.userID || 1,
      });
      alert('व्हाउचर यशस्वीरीत्या मंजूर व पास करण्यात आले!');
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      const msg =
        typeof err.response?.data === 'string'
          ? err.response.data
          : err.response?.data?.message || err.message;
      alert('व्हाउचर पास करताना त्रुटी: ' + msg);
    } finally {
      setPassingActionLoading(false);
    }
  };

  const handleRejectVoucher = async () => {
    if (!voucherId) return;
    if (!rejectReason.trim()) {
      alert('कृपया नामंजूर / रद्द करण्याचे कारण नमूद करा.');
      return;
    }
    setPassingActionLoading(true);
    try {
      await axios.delete(`/api/VoucherPosting/${voucherId}?reason=${encodeURIComponent(rejectReason)}`);
      alert('व्हाउचर यशस्वीरित्या नामंजूर / रद्द करण्यात आले व आरडी खाते पूर्ववत केले!');
      setRejectModalOpen(false);
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      alert('व्हाउचर रद्द करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingActionLoading(false);
    }
  };

  const fetchAccounts = async () => {
    try {
      const params = new URLSearchParams(window.location.search);
      let cifStr = params.get('cifNo') || params.get('cif');
      let customerIdStr = params.get('customerId') || params.get('customerID');
      let memberIdStr = params.get('memberId') || params.get('memberID');
      let rdAccountIdStr = params.get('rdAccountId') || params.get('accountId') || params.get('id');

      if (!cifStr && !customerIdStr && !memberIdStr && !rdAccountIdStr) {
        try {
          const rawBridge = sessionStorage.getItem('cbs_active_customer_transfer');
          if (rawBridge) {
            sessionStorage.removeItem('cbs_active_customer_transfer');
            const bridgeData = JSON.parse(rawBridge);
            if (bridgeData) {
              cifStr = bridgeData.cifNo || bridgeData.cif;
              customerIdStr = bridgeData.customerId ? String(bridgeData.customerId) : null;
              memberIdStr = bridgeData.memberId ? String(bridgeData.memberId) : null;
              rdAccountIdStr = bridgeData.rdAccountId ? String(bridgeData.rdAccountId) : null;
            }
          }
        } catch (e) {
          console.error('Failed to read sessionStorage transfer:', e);
        }
      }

      const cId = customerIdStr ? parseInt(customerIdStr, 10) : 0;
      const mId = memberIdStr ? parseInt(memberIdStr, 10) : 0;
      const targetAccId = rdAccountIdStr ? parseInt(rdAccountIdStr, 10) : 0;
      let fastTrackDone = false;

      if (targetAccId > 0) {
        try {
          const singleRes = await axios.get(`/api/RdAccounts/${targetAccId}`);
          const accDetails = singleRes.data?.AccountDetails || singleRes.data?.accountDetails || singleRes.data;
          if (accDetails && accDetails.rdAccountID) {
            setAccounts([accDetails]);
            setSelectedAccId(accDetails.rdAccountID.toString());
            handleAccountChange(accDetails.rdAccountID.toString());
            fastTrackDone = true;
          }
        } catch (err) {
          console.warn('Fast-track targeted RD account lookup failed, falling back', err);
        }
      } else if (cId > 0 || mId > 0) {
        try {
          const queryParam = cId > 0 ? `customerId=${cId}` : `memberId=${mId}`;
          const custRes = await axios.get(`/api/RdAccounts?${queryParam}`);
          const active = (custRes.data || []).filter((a: any) => a.status === 'Active' || a.status === 'Matured');
          if (active.length > 0) {
            setAccounts(active);
            setSelectedAccId(active[0].rdAccountID.toString());
            handleAccountChange(active[0].rdAccountID.toString());
            fastTrackDone = true;
          }
        } catch (err) {
          console.warn('Fast-track customer RD lookup failed, falling back', err);
        }
      }

      if (!fastTrackDone) {
        const res = await axios.get('/api/RdAccounts?lightweight=true');
        const active = (res.data || []).filter((a: any) => a.status === 'Active' || a.status === 'Matured');
        setAccounts(active);

        if (cId > 0 || mId > 0 || cifStr) {
          const matchedAcc = active.find(
            (a: any) =>
              (cId > 0 && a.customerID === cId) ||
              (mId > 0 && a.memberID === mId) ||
              (cifStr && a.cifNo && a.cifNo.trim().toUpperCase() === cifStr.trim().toUpperCase())
          );
          if (matchedAcc) {
            setSelectedAccId(matchedAcc.rdAccountID.toString());
            handleAccountChange(matchedAcc.rdAccountID.toString());
          }
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchFdSchemes = async () => {
    try {
      const activeBranch = selectedAcc?.branchID || user?.branchID || 0;
      const res = await axios.get('/api/FdSchemes', {
        params: activeBranch > 0 ? { branchId: activeBranch } : undefined
      });
      setFdSchemes((res.data || []).filter((s: any) => s.isActive));
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchAccounts();
    fetchFdSchemes();
    if (voucherId) {
      loadPassingClosure(voucherId);
    }
  }, [voucherId]);

  const computeDeduplicatedAccruedInterest = (accDetails: any, historyList: any[]): number => {
    if (typeof accDetails?.effectiveAccruedInt === 'number' && Number.isFinite(accDetails.effectiveAccruedInt)) {
      return round2(Math.max(0, accDetails.effectiveAccruedInt));
    }
    const nonMigratedCr = (historyList || [])
      .filter(
        (t: any) =>
          t.transactionType === 'Accrual' &&
          (t.debitCredit || 'Cr') === 'Cr' &&
          !String(t.narration || '').includes('मायग्रेटेड आरडी संचित व्याज')
      )
      .reduce((sum: number, t: any) => sum + Number(t.interestAmount || 0), 0);

    const accrualDr = (historyList || [])
      .filter((t: any) => t.transactionType === 'Accrual' && t.debitCredit === 'Dr')
      .reduce((sum: number, t: any) => sum + Number(t.interestAmount || 0), 0);

    return round2(Math.max(0, nonMigratedCr - accrualDr + Number(accDetails?.legacyAccruedInt || 0)));
  };

  const handleAccountChange = async (e: any) => {
    const val = e?.target?.value ?? e;
    setSelectedAccId(val);
    setIsPayoutManuallyEdited(false);
    setClosureRemarks('');
    setMessage('');

    if (val) {
      try {
        const res = await axios.get(`/api/RdAccounts/${val}`);
        const accDetails = res.data.accountDetails || res.data.AccountDetails || res.data;
        const historyList = res.data.history || res.data.History || [];

        const effectiveAccrued = computeDeduplicatedAccruedInterest(accDetails, historyList);
        setSelectedAcc(accDetails);
        setAccruedInterest(effectiveAccrued);

        await loadCustomerSavingAccounts(
          accDetails.customerID,
          accDetails.savingAccountID ? Number(accDetails.savingAccountID) : undefined
        );

        // Smart tab default: Matured if status is Matured OR all installments paid OR maturity date reached
        const shouldDefaultMatured = isTermCompletedForAccount(accDetails, closureDate || activeBusinessDate);
        setActiveSubTab(shouldDefaultMatured ? 'matured' : 'premature');
      } catch (err) {
        console.error(err);
      }
    } else {
      setSelectedAcc(null);
      setAccruedInterest(0);
      setPayoutInputStr('');
      setNetAdjustmentInputStr('');
      setCustomerSavingAccounts([]);
      setSavingAccountId(0);
    }
  };

  const handleTabSwitch = (nextTab: 'matured' | 'premature' | 'renew') => {
    setActiveSubTab(nextTab);
    setIsPayoutManuallyEdited(false);
    setMessage('');
  };

  const handleCloseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPassingMode) return;
    if (!selectedAcc) return;

    if (selectedAcc.isLienMarked) {
      setMessage(
        `या आरडी खात्यावर कर्जाचे तारण (Lien: ${selectedAcc.lienLoanAccountNo || 'सक्रिय कर्ज'}) नोंदवलेले असल्यामुळे खाते बंद करता येत नाही.`
      );
      return;
    }

    const parsedFinalPayout = parseFloat(payoutInputStr);
    if (!Number.isFinite(parsedFinalPayout) || parsedFinalPayout <= 0) {
      setMessage('कृपया वैध अंतिम देय परतावा रक्कम (शून्यापेक्षा जास्त) प्रविष्ट करा.');
      return;
    }

    if (activeSubTab === 'matured' || activeSubTab === 'premature') {
      if (paymentMode === 'Bank' && (!bankLedgerId || bankLedgerId <= 0)) {
        setMessage('बँक पेमेंटसाठी कृपया बँक जी.एल. खाते (Bank GL Account) निवडा.');
        return;
      }
      if (paymentMode === 'Transfer' && (!savingAccountId || savingAccountId <= 0)) {
        setMessage('बचत खात्यात वर्ग करण्यासाठी कृपया खातेदाराचे सक्रिय बचत खाते निवडा.');
        return;
      }
    } else if (activeSubTab === 'renew') {
      if (!targetFdSchemeId) {
        setMessage('कृपया नूतनीकरणासाठी टार्गेट मुदत ठेव योजना निवडा.');
        return;
      }
    }

    setLoading(true);
    setMessage('');
    try {
      const finalAmtRounded = round2(parsedFinalPayout);
      const qParams = new URLSearchParams({
        closureDate,
      });

      if (activeSubTab === 'matured' || activeSubTab === 'premature') {
        qParams.set('paymentMode', paymentMode);
        if (paymentMode === 'Bank' && bankLedgerId > 0) {
          qParams.set('bankLedgerId', String(bankLedgerId));
        }
        if (paymentMode === 'Transfer' && savingAccountId > 0) {
          qParams.set('savingAccountId', String(savingAccountId));
        }
      }

      if (isPayoutManuallyEdited || Math.abs(finalAmtRounded - formulaCalculation.defaultPayout) >= 0.01) {
        qParams.set('customPayoutAmount', finalAmtRounded.toFixed(2));
      }
      if (closureRemarks.trim()) {
        qParams.set('remarks', closureRemarks.trim());
      }

      if (activeSubTab === 'matured') {
        const res = await axios.post(`/api/RdAccounts/${selectedAcc.rdAccountID}/MaturedClose?${qParams.toString()}`);
        const msg =
          typeof res.data === 'string'
            ? res.data
            : res.data?.message || 'आरडी मुदतपूर्ती खाते यशस्वीरित्या बंद करण्यात आले!';
        setMessage('');
        setSaveSuccessModal({
          title: 'आरडी मुदतपूर्ती खाते बंद केले!',
          subtitle: msg,
          details: [
            ...(selectedAcc.customerName || selectedAcc.memberName ? [{ label: 'खातेदार', value: String(selectedAcc.customerName || selectedAcc.memberName) }] : []),
            { label: 'खाते क्र.', value: String(selectedAcc.accountNo), mono: true },
            { label: 'माध्यम', value: paymentMode },
          ],
          amountLabel: 'अंतिम परतावा',
          amountValue: `₹${formatINR(finalAmtRounded)}`,
        });
      } else if (activeSubTab === 'premature') {
        const res = await axios.post(`/api/RdAccounts/${selectedAcc.rdAccountID}/PrematureClose?${qParams.toString()}`);
        setMessage('');
        setSaveSuccessModal({
          title: 'आरडी मुदतपूर्व बंद यशस्वी!',
          subtitle: res.data?.message || 'आरडी मुदतपूर्व खाते यशस्वीरित्या बंद करण्यात आले!',
          details: [
            ...(selectedAcc.customerName || selectedAcc.memberName ? [{ label: 'खातेदार', value: String(selectedAcc.customerName || selectedAcc.memberName) }] : []),
            { label: 'खाते क्र.', value: String(selectedAcc.accountNo), mono: true },
            { label: 'माध्यम', value: paymentMode },
          ],
          amountLabel: 'अंतिम परतावा',
          amountValue: `₹${formatINR(finalAmtRounded)}`,
        });
      } else if (activeSubTab === 'renew') {
        qParams.set('targetSchemeId', targetFdSchemeId);
        const res = await axios.post(`/api/RdAccounts/${selectedAcc.rdAccountID}/Renew?${qParams.toString()}`);
        const newFdNo = res.data?.fdAccountNo || res.data?.FdAccountNo || '';
        setMessage('');
        setSaveSuccessModal({
          title: 'आरडी नूतनीकरण (FD वर्ग) यशस्वी!',
          details: [
            ...(selectedAcc.customerName || selectedAcc.memberName ? [{ label: 'खातेदार', value: String(selectedAcc.customerName || selectedAcc.memberName) }] : []),
            { label: 'जुने आरडी क्र.', value: String(selectedAcc.accountNo), mono: true },
            ...(newFdNo ? [{ label: 'नवीन FD क्र.', value: String(newFdNo), mono: true }] : []),
          ],
          amountLabel: 'वर्ग रक्कम',
          amountValue: `₹${formatINR(finalAmtRounded)}`,
        });
      }

      setSelectedAccId('');
      setSelectedAcc(null);
      setAccruedInterest(0);
      setPayoutInputStr('');
      setNetAdjustmentInputStr('');
      setIsPayoutManuallyEdited(false);
      setClosureRemarks('');
      setPaymentMode('Cash');
      setBankLedgerId(0);
      setSavingAccountId(0);
      setCustomerSavingAccounts([]);
      fetchAccounts();
    } catch (err: any) {
      const errMsg =
        typeof err.response?.data === 'string'
          ? err.response.data
          : err.response?.data?.message || err.response?.data?.title || 'खाते बंद करताना काही तांत्रिक त्रुटी आली.';
      setMessage(errMsg);
    } finally {
      setLoading(false);
    }
  };

  const ctrlClass =
    'w-full h-8 text-xs border border-gray-300 rounded-sm px-2 bg-white text-slate-900 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 disabled:bg-slate-100 disabled:text-slate-600';
  const segBase =
    'flex-1 h-8 px-2.5 text-xs font-bold border-y border-r first:border-l first:rounded-l-sm last:rounded-r-sm flex items-center justify-center gap-1.5 cursor-pointer transition-colors select-none disabled:cursor-not-allowed';
  const segOn = 'bg-primary text-white border-primary shadow-2xs';
  const segOff = 'bg-white text-slate-700 border-gray-300 hover:bg-slate-50';

  const formatDateDisp = (d?: string) => {
    if (!d) return '-';
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return d;
    return dt.toLocaleDateString('en-GB');
  };

  const handleResetForm = () => {
    setSelectedAccId('');
    setSelectedAcc(null);
    setAccruedInterest(0);
    setTargetFdSchemeId('');
    setPaymentMode('Cash');
    setBankLedgerId(0);
    setSavingAccountId(0);
    setCustomerSavingAccounts([]);
    setPayoutInputStr('');
    setNetAdjustmentInputStr('');
    setIsPayoutManuallyEdited(false);
    setClosureRemarks('');
    setMessage('');
    setActiveSubTab('matured');
  };

  const resolveSettlementCreditLedgerLabel = (): string => {
    if (activeSubTab === 'renew') {
      const fdSch = fdSchemes.find((s) => String(s.fdSchemeID) === String(targetFdSchemeId));
      return fdSch ? `मुदत ठेव खाते (${fdSch.schemeName})` : '१२ मुदत ठेव खाते (FD Liability)';
    }
    if (paymentMode === 'Bank') {
      return 'निवडलेले बँक जी.एल. खाते (Bank GL)';
    }
    if (paymentMode === 'Transfer') {
      const sb = customerSavingAccounts.find((s) => Number(s.savingAccountID) === Number(savingAccountId));
      return sb ? `बचत ठेव खाते (${sb.accountNo || sb.accountNumber})` : 'बचत ठेव खाते (Saving Liability)';
    }
    return 'रोख खाते (Cash in Hand GL)';
  };

  const rdLiabilityName = selectedAcc?.rdLiabilityLedgerName || '१३ मेंबर आरडी ठेव';
  const intPayableName = selectedAcc?.interestPayableLedgerName || '२३ देणे सभासद ठेव व्याज';
  const intExpenseName = selectedAcc?.interestExpenseLedgerName || '१३४ आरडी ठेवीवरील व्याज';
  const penaltyLedgerName = selectedAcc?.penaltyIncomeLedgerName || '४६ आरडी दंड आकारणी';

  const isTermDone = selectedAcc
    ? selectedAcc.status === 'Matured' || isTermCompletedForAccount(selectedAcc, closureDate || activeBusinessDate)
    : false;
  const submitDisabled = loading || !selectedAcc || !!selectedAcc.isLienMarked || !liveSettlement.isBalanced;
  const isSuccessMsg = message.includes('यशस्वी') || message.includes('completed');

  return (
    <div className="p-1.5 max-w-7xl mx-auto bg-gray-50 min-h-screen font-sans pb-4 space-y-2 text-xs">
      {/* 1. STANDARD CBS TOP HEADER BANNER */}
      <div className="bg-white px-3.5 py-2 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-sm bg-primary/10 border border-primary/20 text-primary">
            <Landmark className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-bold text-gray-900 leading-tight">
                आरडी मुदतपूर्ती पेमेंट आणि खाते बंद (RD Payout &amp; Closure)
              </h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-primary/10 border border-primary/20 text-primary text-[10.5px] font-bold">
                <Building2 className="w-3 h-3" />
                <span>{user?.branchName || 'मुख्य शाखा'}</span>
              </span>
            </div>
            <p className="text-[10.5px] text-gray-500">
              मुदतपूर्ती पेमेंट, मुदतपूर्व खाते बंद व एफडी नूतनीकरण प्रणाली
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isPassingMode && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>तपासणी मोड (Checker)</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              fetchAccounts();
              fetchFdSchemes();
            }}
            className="p-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 transition-colors cursor-pointer shadow-2xs"
            title="माहिती ताजी करा (Refresh)"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-primary ${loading ? 'animate-spin' : ''}`} />
          </button>

          {onClose && <CbsFormCloseButton onClose={onClose} variant="light" className="w-7 h-7 rounded-sm" />}
        </div>
      </div>

      {/* Passing Mode Maker-Checker Verification Strip */}
      {isPassingMode && (
        <div className="p-2.5 bg-amber-50/90 border border-amber-300 border-l-4 border-l-amber-600 rounded-sm shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-sm bg-amber-100 text-amber-800 border border-amber-300">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <div className="font-bold text-xs text-amber-950 flex flex-wrap items-center gap-2">
                  <span>व्हाउचर तपासणी व मंजुरी मोड (Maker-Checker Passing)</span>
                  <span className="bg-amber-200/80 text-amber-900 text-[10px] px-2 py-0.5 rounded-sm font-bold border border-amber-300">
                    फक्त वाचन (Read-Only)
                  </span>
                </div>
                <div className="text-[11px] text-amber-900 flex flex-wrap items-center gap-3 mt-0.5">
                  <span>
                    व्हाउचर क्र.: <strong className="font-mono">{passingVoucherData?.voucherNo || voucherId || '-'}</strong>
                  </span>
                  <span>
                    परतावा रक्कम:{' '}
                    <strong className="font-mono text-emerald-800">
                      ₹
                      {formatINR(
                        Number(
                          passingClosureMeta?.totalPayoutAmount ??
                            passingVoucherData?.totalAmount ??
                            selectedAcc?.totalDepositedAmount ??
                            0
                        )
                      )}
                    </strong>
                  </span>
                  <span>
                    स्थिती:{' '}
                    <strong className="bg-amber-200/70 text-amber-950 px-1.5 py-0.2 rounded-sm text-[10px]">
                      {passingVoucherData?.status || 'तपासणीसाठी प्रलंबित'}
                    </strong>
                  </span>
                  {passingClosureMeta?.renewedFdAccountNo && (
                    <span>
                      नवीन एफडी: <strong className="font-mono">{passingClosureMeta.renewedFdAccountNo}</strong>
                    </span>
                  )}
                  {passingVoucherData?.narration && (
                    <span className="truncate max-w-xs" title={passingVoucherData.narration}>
                      तपशील: <strong>{passingVoucherData.narration}</strong>
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onNavigate ? onNavigate('voucher-posting') : (window.location.href = '/?tab=voucher-posting')
                }
                className="bg-white hover:bg-slate-100 text-gray-700 border border-gray-300 text-[11px] font-bold px-2.5 py-1 rounded-sm transition-colors flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>मागे जा</span>
              </button>
              <button
                type="button"
                disabled={passingActionLoading}
                onClick={() => setRejectModalOpen(true)}
                className="bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold px-2.5 py-1 rounded-sm transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>रिजेक्ट करा</span>
              </button>
              <button
                type="button"
                disabled={passingActionLoading || passingVoucherData?.canPass === false}
                onClick={handlePassVoucher}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-1 rounded-sm shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle className="w-3.5 h-3.5" />
                <span>{passingActionLoading ? 'पास होत आहे...' : 'व्हाउचर पास करा (Approve)'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Alert Strip */}
      {message && (
        <div
          className={`text-xs px-3 py-2 rounded-sm border border-l-4 font-semibold flex items-center justify-between gap-2 ${
            isSuccessMsg
              ? 'bg-emerald-50 border-emerald-200 border-l-emerald-500 text-emerald-900'
              : 'bg-red-50 border-red-200 border-l-red-500 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {isSuccessMsg ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span>{message}</span>
          </div>
          <button
            type="button"
            onClick={() => setMessage('')}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 2. MAIN 12-COLUMN CBS SPLIT WORKSPACE */}
      <form onSubmit={handleCloseSubmit}>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
          {/* ================= LEFT 8 COLUMNS: RD CLOSURE & RENEWAL ENTRY CARD ================= */}
          <div className="lg:col-span-8 bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-visible">
            <fieldset disabled={isPassingMode} className="min-w-0 p-3.5 space-y-3">
              {/* STEP 1: RD Account Selector */}
              <div>
                <label className="text-[11px] font-bold text-primary mb-0.5 flex items-center gap-1">
                  <Layers className="w-3 h-3 text-primary" />
                  <span>१. आरडी खाते क्रमांक / ठेवीदार निवडा <span className="text-rose-600">*</span></span>
                </label>
                <div className="relative z-30">
                  <SearchableSelect
                    options={accounts.map((a) => {
                      const legBadge = a.legacyAccountNumber ? ` [🏷️ जुने: ${a.legacyAccountNumber}]` : '';
                      const holderLabel = a.memberName || a.customerName || '';
                      return {
                        value: a.rdAccountID,
                        label: `${a.accountNo}${legBadge} - ${holderLabel}`,
                      };
                    })}
                    value={selectedAccId}
                    onChange={handleAccountChange}
                    placeholder="नाव, जुना किंवा नवीन खाते क्रमांकाने शोधा..."
                    disabled={isPassingMode}
                  />
                </div>
              </div>

              {/* Active Selected RD Account Teal Highlight Strip */}
              {selectedAcc && (
                <div className="px-3 py-2 bg-teal-50/70 rounded-sm border border-teal-200 border-l-4 border-l-primary flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-gray-900 text-[12.5px]">
                      {selectedAcc.memberName || selectedAcc.customerName}
                    </span>
                    {selectedAcc.cifNo && (
                      <span className="px-1.5 py-0.5 rounded-sm bg-white border border-teal-300 text-[#5A1A14] font-mono text-[10.5px] font-bold">
                        CIF: {selectedAcc.cifNo}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-sm bg-white border border-primary/30 text-primary font-mono font-bold">
                      खाते क्र.: {selectedAcc.accountNo}
                    </span>
                    {selectedAcc.legacyAccountNumber && (
                      <span className="px-2 py-0.5 rounded-sm bg-purple-100/80 border border-purple-300 text-purple-950 font-mono font-bold">
                        जुने आरडी: {selectedAcc.legacyAccountNumber}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-sm bg-amber-50 border border-amber-200 text-[#5A1A14] font-bold">
                      मुद्दल: <b className="font-mono">₹{formatINR(selectedAcc.totalDepositedAmount)}</b>
                    </span>
                    <span className="px-2 py-0.5 rounded-sm bg-white border border-teal-200 text-slate-800 font-bold">
                      {selectedAcc.totalPaidInstallments}/{selectedAcc.durationMonths} म.
                    </span>
                  </div>
                </div>
              )}

              {/* Direct Lien Block Warning */}
              {selectedAcc?.isLienMarked && (
                <div className="bg-red-50 border border-red-300 border-l-4 border-l-red-600 rounded-sm p-2.5 text-xs text-red-950 flex items-start gap-2 font-semibold">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>
                    🔒 या आरडी खात्यावर कर्जाचे तारण (Lien: {selectedAcc.lienLoanAccountNo || 'सक्रिय कर्ज'}) नोंदवलेले
                    आहे. तारण मुक्त झाल्याशिवाय खाते बंद करता येणार नाही.
                  </span>
                </div>
              )}

              {/* STEP 2: Date & Action Type Strip */}
              <div className="p-2.5 bg-slate-50/75 rounded-sm border border-gray-200 space-y-2.5">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                  <div className="md:col-span-4">
                    <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                      व्यवहार दिनांक (Date) <span className="text-rose-600">*</span>
                    </label>
                    <CbsDateInput
                      value={closureDate}
                      onChange={(e) => {
                        setClosureDate(e.target.value);
                        if (activeSubTab === 'premature') {
                          setIsPayoutManuallyEdited(false);
                        }
                      }}
                      className={`${ctrlClass} font-mono font-bold`}
                      required
                    />
                  </div>

                  <div className="md:col-span-8">
                    <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                      २. व्यवहार प्रकार व कृती (Transaction Action) <span className="text-rose-600">*</span>
                    </label>
                    <div className="flex">
                      <button
                        type="button"
                        disabled={isPassingMode}
                        onClick={() => handleTabSwitch('matured')}
                        className={`${segBase} ${activeSubTab === 'matured' ? segOn : segOff}`}
                      >
                        <CheckCircle className="w-3.5 h-3.5" />
                        <span>मुदतपूर्ती (Matured)</span>
                      </button>
                      <button
                        type="button"
                        disabled={isPassingMode}
                        onClick={() => handleTabSwitch('premature')}
                        className={`${segBase} ${activeSubTab === 'premature' ? segOn : segOff}`}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>मुदतपूर्व (Premature)</span>
                      </button>
                      <button
                        type="button"
                        disabled={isPassingMode}
                        onClick={() => handleTabSwitch('renew')}
                        className={`${segBase} ${activeSubTab === 'renew' ? segOn : segOff}`}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>नूतनीकरण (Renewal)</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Non-Matured Info Notice */}
                {selectedAcc && activeSubTab === 'matured' && !isTermCompletedForAccount(selectedAcc, closureDate) && (
                  <div className="p-2 bg-amber-50 border border-amber-200 rounded-sm text-[11px] text-amber-900">
                    <strong>सूचना:</strong> या खात्याचे सर्व हप्ते ({selectedAcc.totalPaidInstallments}/
                    {selectedAcc.durationMonths}) अद्याप पूर्ण भरलेले नाहीत; मुदतपूर्व बंदसाठी{' '}
                    <strong>मुदतपूर्व (Premature)</strong> पर्याय वापरू शकता किंवा खालील देय परतावा रक्कम तपासून सबमिट करू शकता.
                  </div>
                )}

                {/* Premature Formula Summary Pill */}
                {selectedAcc && activeSubTab === 'premature' && !isPassingMode && (
                  <div className="px-2.5 py-1.5 rounded-sm bg-amber-50/90 border border-amber-200 text-[11px] text-amber-950 flex flex-wrap items-center justify-between gap-1.5">
                    <span>
                      कालावधी: <b>{formulaCalculation.prematureMonths} महिने</b> • लागू व्याजदर:{' '}
                      <b>{formulaCalculation.prematureRate}%</b> ({selectedAcc.interestRate}% - {formulaCalculation.penaltyRate}% दंड)
                    </span>
                    <span className="font-mono font-bold text-[#7C2418] bg-white px-2 py-0.5 rounded-sm border border-amber-200">
                      सूत्रानुसार व्याज: ₹{formatINR(formulaCalculation.recalcPrematureInt)}
                    </span>
                  </div>
                )}

                {/* Target FD Scheme Sub-Panel for Renewal */}
                {selectedAcc && activeSubTab === 'renew' && (
                  <div className="p-2.5 bg-white rounded-sm border border-amber-300 border-l-4 border-l-primary">
                    <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                      नूतनीकरण योजना निवडा (Target FD Scheme) <span className="text-rose-600">*</span>
                    </label>
                    <select
                      value={targetFdSchemeId}
                      onChange={(e) => setTargetFdSchemeId(e.target.value)}
                      className={`${ctrlClass} font-semibold cursor-pointer`}
                      required
                    >
                      <option value="">--- मुदत ठेव (FD) योजना निवडा ---</option>
                      {fdSchemes
                        .filter((s) => !selectedAcc?.branchID || !s.branchID || s.branchID === selectedAcc.branchID)
                        .map((s) => (
                          <option key={s.fdSchemeID} value={s.fdSchemeID}>
                            {s.branchID ? `🏢 [${s.branch?.branchName || 'विशिष्ट शाखा'}] ` : '🌐 [सर्व शाखा] '}
                            {s.schemeName} ({s.interestRate}% - {s.durationMonths} महिने)
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>

              {!selectedAcc ? (
                <div className="p-6 text-center space-y-1.5 border border-dashed border-gray-300 rounded-sm bg-slate-50/50">
                  <BookOpen className="w-6 h-6 text-gray-400 mx-auto" />
                  <h3 className="text-xs font-bold text-gray-700">
                    वर आरडी खाते क्रमांक किंवा ठेवीदाराचे नाव निवडा
                  </h3>
                  <p className="text-[11px] text-gray-500 max-w-md mx-auto">
                    खाते निवडताच मुदतपूर्ती, मुदतपूर्व बंद व नूतनीकरणाचा हिशोब, संपादन पॅनेल व लेखा व्हाउचर प्रिव्ह्यू येथे दिसतील.
                  </p>
                </div>
              ) : (
                <>
                  {/* STEP 3: Editable Settlement & Payout Panel */}
                  <div className="p-3 bg-slate-50/75 rounded-sm border border-gray-200 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-gray-200">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold text-primary">
                          ३. परतावा हिशोब व संपादन (Settlement &amp; Editable Payout)
                        </span>
                        {liveSettlement.isCustom && !isPassingMode && (
                          <span className="text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.2 rounded-sm">
                            संपादित (मूळ: ₹{formatINR(liveSettlement.calculatedPayout)})
                          </span>
                        )}
                      </div>
                      {!isPassingMode && (
                        <button
                          type="button"
                          onClick={handleResetToDefaultCalculation}
                          className="px-2 py-0.5 bg-white hover:bg-slate-100 text-slate-700 font-bold rounded-sm text-[10.5px] border border-gray-300 flex items-center gap-1 cursor-pointer"
                          title="सूत्रानुसार मूळ परतावा रक्कम पूर्ववत करा"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>मूळ हिशोब पूर्ववत</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-0.5">
                          निव्वळ देय व्याज (+) / दंड वजावट (-) (₹)
                        </label>
                        <input
                          type="text"
                          inputMode="text"
                          value={netAdjustmentInputStr}
                          onChange={(e) => handleNetAdjustmentInputChange(e.target.value)}
                          disabled={isPassingMode}
                          placeholder="उदा. 500 किंवा -150"
                          className={`${ctrlClass} font-bold font-mono`}
                        />
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          धन (+) = देय व्याज; उणे (-) = मुद्दलातून दंड कपात.
                        </p>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-emerald-900 mb-0.5">
                          {activeSubTab === 'renew'
                            ? 'अंतिम नूतनीकरण वर्ग रक्कम (₹)'
                            : 'अंतिम देय परतावा रक्कम (₹)'}{' '}
                          <span className="text-rose-600">*</span>
                        </label>
                        <div className="relative">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-black text-emerald-700">
                            ₹
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={payoutInputStr}
                            onChange={(e) => handlePayoutInputChange(e.target.value)}
                            disabled={isPassingMode}
                            required
                            placeholder="परतावा रक्कम टाका..."
                            className="w-full h-8 text-sm font-black font-mono border-2 border-emerald-500 rounded-sm pl-6 pr-2 focus:outline-none focus:ring-1 focus:ring-emerald-300 bg-white text-emerald-800 disabled:bg-slate-100 disabled:text-slate-600"
                          />
                        </div>
                        <p className="text-[10px] text-emerald-800 mt-0.5 font-medium">
                          मराठी (०-९) व इंग्रजी (0-9) दोन्ही अंकास सपोर्ट.
                        </p>
                      </div>
                    </div>

                    {(liveSettlement.extraExpenseDebit > 0 ||
                      liveSettlement.clawbackExpenseCredit > 0 ||
                      liveSettlement.principalPenalty > 0) && (
                      <div className="flex flex-wrap gap-1.5 text-[10.5px] pt-0.5">
                        {liveSettlement.payableDebit > 0 && (
                          <span className="bg-teal-50 text-teal-800 border border-teal-200 px-2 py-0.5 rounded-sm font-medium">
                            देणे व्याज नावे (Dr): ₹{formatINR(liveSettlement.payableDebit)}
                          </span>
                        )}
                        {liveSettlement.extraExpenseDebit > 0 && (
                          <span className="bg-amber-50 text-[#7C2418] border border-amber-200 px-2 py-0.5 rounded-sm font-medium">
                            अतिरिक्त व्याज खर्च (Dr): ₹{formatINR(liveSettlement.extraExpenseDebit)}
                          </span>
                        )}
                        {liveSettlement.clawbackExpenseCredit > 0 && (
                          <span className="bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-sm font-medium">
                            तरतूद परत जमा (Cr Clawback): ₹{formatINR(liveSettlement.clawbackExpenseCredit)}
                          </span>
                        )}
                        {liveSettlement.principalPenalty > 0 && (
                          <span className="bg-rose-50 text-rose-800 border border-rose-200 px-2 py-0.5 rounded-sm font-medium">
                            दंड उत्पन्न जमा (Cr Penalty): ₹{formatINR(liveSettlement.principalPenalty)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* STEP 4: Payout Destination & Remarks */}
                  <div className="space-y-2.5">
                    {activeSubTab !== 'renew' ? (
                      <>
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                          <div className="md:col-span-5">
                            <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                              ४. पेमेंट पद्धत (Payout Mode) <span className="text-rose-600">*</span>
                            </label>
                            <select
                              value={paymentMode}
                              onChange={(e) => setPaymentMode(e.target.value as 'Cash' | 'Bank' | 'Transfer')}
                              className={`${ctrlClass} font-bold text-primary cursor-pointer`}
                              disabled={isPassingMode}
                              required
                            >
                              <option value="Cash">💵 रोख परतावा (Cash Payout)</option>
                              <option value="Bank">🏦 बँक ट्रान्सफर (Bank Account)</option>
                              <option value="Transfer">💳 बचत खात्यात वर्ग (Transfer to Saving)</option>
                            </select>
                          </div>

                          <div className="md:col-span-7">
                            <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                              शेरा / टीप (Remarks - ऐच्छिक)
                            </label>
                            <input
                              type="text"
                              value={closureRemarks}
                              onChange={(e) => setClosureRemarks(e.target.value)}
                              disabled={isPassingMode}
                              placeholder="परतावा रकमेत बदल केल्यास कारण / शेरा येथे लिहा..."
                              className={ctrlClass}
                            />
                          </div>
                        </div>

                        <div className="p-2.5 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary">
                          {paymentMode === 'Cash' && (
                            <CashLedgerReflectBadge
                              branchId={selectedAcc?.branchID}
                              transactionType="Withdrawal"
                              customTitle="रोख परतावा खाते (Cash Payout Ledger)"
                              className="!py-1.5 !px-2"
                            />
                          )}

                          {paymentMode === 'Bank' && (
                            <div>
                              <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                                बँक जी.एल. खाते निवडा (Bank GL Account) <span className="text-rose-600">*</span>
                              </label>
                              <BankLedgerSelect
                                value={bankLedgerId}
                                onChange={(id) => setBankLedgerId(id)}
                                disabled={isPassingMode}
                                hideLabel
                                required
                                showCountBadge
                              />
                            </div>
                          )}

                          {paymentMode === 'Transfer' && (
                            <div className="space-y-1.5">
                              <label className="block text-[11px] font-bold text-gray-700">
                                जमा करावयाचे बचत खाते निवडा (Target Saving Account) <span className="text-rose-600">*</span>
                              </label>
                              <select
                                value={savingAccountId || ''}
                                onChange={(e) => setSavingAccountId(Number(e.target.value) || 0)}
                                className={`${ctrlClass} font-semibold border-emerald-300 bg-emerald-50/60`}
                                disabled={isPassingMode || loadingSavingAccounts}
                                required
                              >
                                <option value="">
                                  {loadingSavingAccounts ? 'बचत खाती लोड होत आहेत...' : '--- बचत खाते निवडा ---'}
                                </option>
                                {customerSavingAccounts.map((sb: any) => (
                                  <option key={sb.savingAccountID} value={sb.savingAccountID}>
                                    {sb.accountNo || sb.accountNumber} ({sb.schemeName || 'बचत खाते'}) — शिल्लक: ₹
                                    {Number(sb.currentBalance ?? sb.balance ?? 0).toLocaleString('en-IN', {
                                      minimumFractionDigits: 2,
                                    })}
                                  </option>
                                ))}
                              </select>
                              {!loadingSavingAccounts && customerSavingAccounts.length === 0 && (
                                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-300 rounded-sm px-2.5 py-1.5 font-medium">
                                  ⚠️ या ग्राहकाचे कोणतेही सक्रिय बचत खाते आढळले नाही. कृपया रोख किंवा बँक पेमेंट पद्धत निवडा.
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                          शेरा / टीप (Remarks - ऐच्छिक)
                        </label>
                        <input
                          type="text"
                          value={closureRemarks}
                          onChange={(e) => setClosureRemarks(e.target.value)}
                          disabled={isPassingMode}
                          placeholder="आरडी ते एफडी नूतनीकरण शेरा..."
                          className={ctrlClass}
                        />
                      </div>
                    )}
                  </div>
                </>
              )}
            </fieldset>

            {/* Horizontal Footer Action Bar */}
            <div className="px-3.5 py-2.5 bg-slate-50/70 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {selectedAcc ? (
                  <>
                    <span className="px-2.5 py-1 rounded-sm bg-white border border-gray-200 text-gray-800 font-semibold">
                      मुद्दल: <b className="font-mono">₹{formatINR(liveSettlement.principal)}</b>
                    </span>
                    <span className="px-2.5 py-1 rounded-sm bg-amber-50 border border-amber-200 text-amber-950 font-semibold">
                      {liveSettlement.principalPenalty > 0 ? 'दंड:' : 'व्याज:'}{' '}
                      <b className="font-mono text-[#7C2418]">
                        {liveSettlement.principalPenalty > 0
                          ? `-₹${formatINR(liveSettlement.principalPenalty)}`
                          : `₹${formatINR(liveSettlement.effectiveInterest)}`}
                      </b>
                    </span>
                    <span className="px-2.5 py-1 rounded-sm bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                      {activeSubTab === 'renew' ? 'नूतनीकरण:' : 'अंतिम देय:'}{' '}
                      <b className="font-mono text-emerald-700">₹{formatINR(liveSettlement.finalPayout)}</b>
                    </span>
                    {selectedAcc.isLienMarked && (
                      <span className="px-2 py-1 rounded-sm bg-rose-100 border border-rose-300 text-rose-900 text-[11px] font-bold">
                        🔒 तारण बोजा
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-[11px] text-gray-500">
                    व्यवहार पूर्ण करण्यासाठी आरडी खाते निवडा.
                  </span>
                )}
              </div>

              {isPassingMode ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={passingActionLoading}
                    onClick={() => setRejectModalOpen(true)}
                    className="px-3 py-1.5 rounded-sm bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>रिजेक्ट करा</span>
                  </button>
                  <button
                    type="button"
                    disabled={passingActionLoading || passingVoucherData?.canPass === false}
                    onClick={handlePassVoucher}
                    className="px-4 py-1.5 rounded-sm bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle className="w-3.5 h-3.5" />
                    <span>{passingActionLoading ? 'पास होत आहे...' : 'व्हाउचर पास करा (Approve)'}</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleResetForm}
                    className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <PlusCircle className="w-3.5 h-3.5 text-gray-600" />
                    <span>नवीन नोंद</span>
                  </button>

                  <button
                    type="submit"
                    disabled={submitDisabled}
                    className={`px-5 py-1.5 rounded-sm text-xs font-bold shadow-xs flex items-center gap-1.5 transition-all ${
                      submitDisabled
                        ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                        : activeSubTab === 'premature'
                        ? 'bg-rose-600 hover:bg-rose-700 text-white cursor-pointer'
                        : activeSubTab === 'renew'
                        ? 'bg-primary hover:opacity-90 text-white cursor-pointer'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                    }`}
                  >
                    {loading ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>प्रक्रिया चालू...</span>
                      </>
                    ) : activeSubTab === 'renew' ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>नूतनीकरण सबमिट करा</span>
                      </>
                    ) : activeSubTab === 'premature' ? (
                      <>
                        <Save className="w-3.5 h-3.5" />
                        <span>मुदतपूर्व बंद सबमिट करा</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-3.5 h-3.5" />
                        <span>मुदतपूर्ती पेमेंट सबमिट करा</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* ================= RIGHT 4 COLUMNS: STICKY RD STATUS, SETTLEMENT & VOUCHER PREVIEW ================= */}
          <div className="lg:col-span-4 space-y-2.5 lg:sticky lg:top-2">
            <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-hidden">
              <div className="px-3.5 py-2 bg-teal-50/70 border-b border-teal-200/70 flex items-center justify-between gap-2">
                <span className="border-l-4 border-primary pl-2 text-primary font-bold text-xs">
                  आरडी स्थिती व सेटलमेंट (RD &amp; Settlement)
                </span>
                {selectedAcc && (
                  <div className="flex items-center gap-1">
                    {selectedAcc.isLienMarked && (
                      <span className="px-1.5 py-0.5 rounded-sm text-[9.5px] font-bold bg-rose-50 text-rose-800 border border-rose-300">
                        🔒 तारण
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-sm text-[10px] font-bold border ${
                        isTermDone
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-300'
                      }`}
                    >
                      {isTermDone ? 'मुदतपूर्ण' : 'सक्रिय'}
                    </span>
                  </div>
                )}
              </div>

              {selectedAcc ? (
                <div className="p-3 space-y-2.5">
                  {/* 1. Profile Box */}
                  <div className="p-2.5 rounded-sm bg-teal-50/50 border border-teal-200/80 space-y-1.5">
                    <div className="text-[13px] font-extrabold text-gray-900 leading-snug break-words">
                      {selectedAcc.memberName || selectedAcc.customerName}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                      <span className="px-2 py-0.5 rounded-sm bg-white border border-teal-300 text-primary font-mono font-bold shadow-2xs">
                        खाते: {selectedAcc.accountNo}
                      </span>
                      {selectedAcc.legacyAccountNumber && (
                        <span className="px-2 py-0.5 rounded-sm bg-purple-50 border border-purple-300 text-purple-900 font-mono font-bold shadow-2xs">
                          जुने आरडी: {selectedAcc.legacyAccountNumber}
                        </span>
                      )}
                      {selectedAcc.cifNo && (
                        <span className="px-1.5 py-0.5 rounded-sm bg-white border border-teal-200 text-gray-700 font-mono text-[10px] font-semibold">
                          CIF: {selectedAcc.cifNo}
                        </span>
                      )}
                    </div>
                    <div className="text-[10.5px] text-gray-700">
                      योजना: <b className="text-gray-900">{selectedAcc.schemeName}</b> ({selectedAcc.interestRate}%)
                    </div>
                    <div className="w-full bg-teal-100 rounded-full h-1.5 overflow-hidden">
                      <div
                        className="bg-primary h-1.5 rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, (selectedAcc.totalPaidInstallments / (selectedAcc.durationMonths || 1)) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* 2. 2x2 KPI Tiles */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 rounded-sm bg-amber-50/80 border border-amber-200">
                      <div className="text-[10px] font-bold text-[#5A1A14]">एकूण जमा मुद्दल</div>
                      <div className="text-sm font-black font-mono text-[#4A1410] mt-0.5">
                        ₹{formatINR(liveSettlement.principal)}
                      </div>
                      <div className="text-[9.5px] text-[#7C2418] mt-0.5">
                        हप्ता: ₹{formatINR(selectedAcc.installmentAmount)}
                      </div>
                    </div>

                    <div className="p-2 rounded-sm bg-emerald-50/75 border border-emerald-200">
                      <div className="text-[10px] font-bold text-emerald-900">पूर्वी तरतूद व्याज</div>
                      <div className="text-sm font-black font-mono text-emerald-900 mt-0.5">
                        ₹{formatINR(liveSettlement.provisionedInterest)}
                      </div>
                      <div className="text-[9.5px] text-emerald-800 font-semibold mt-0.5">
                        व्याजदर: {selectedAcc.interestRate}% p.a.
                      </div>
                    </div>

                    <div className="p-2 rounded-sm bg-orange-50/70 border border-amber-200">
                      <div className="text-[10px] font-bold text-[#5A1A14]">मुदतपूर्ती दिनांक</div>
                      <div className="text-[11px] font-bold font-mono text-[#4A1410] mt-0.5">
                        {formatDateDisp(selectedAcc.maturityDate)}
                      </div>
                      <div className="text-[9.5px] text-slate-600 mt-0.5 font-mono">
                        सुरू: {formatDateDisp(selectedAcc.openingDate)}
                      </div>
                    </div>

                    <div className="p-2 rounded-sm bg-cyan-50/60 border border-cyan-200">
                      <div className="text-[10px] font-bold text-cyan-950">भरलेले हप्ते</div>
                      <div className="text-xs font-black font-mono text-primary mt-0.5">
                        {selectedAcc.totalPaidInstallments}/{selectedAcc.durationMonths} महिने
                      </div>
                      <div className="text-[9.5px] font-semibold text-cyan-900 mt-0.5">
                        {isTermDone ? 'मुदत पूर्ण' : 'हप्ते सुरू'}
                      </div>
                    </div>
                  </div>

                  {/* 3. Read-Only Settlement Breakdown Table */}
                  <div className="border border-gray-200 rounded-sm divide-y divide-gray-200 bg-white overflow-hidden text-xs">
                    <div className="px-3 py-1.5 flex items-center justify-between gap-2">
                      <span className="text-gray-700 font-semibold">एकूण जमा मुद्दल (Principal)</span>
                      <span className="font-mono font-bold text-gray-900">₹ {formatINR(liveSettlement.principal)}</span>
                    </div>
                    <div className="px-3 py-1.5 bg-emerald-50/40 flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="text-emerald-950 font-semibold">पूर्वी तरतूद व्याज (Accrued GL)</span>
                      <span className="font-mono font-bold text-emerald-800">₹ {formatINR(liveSettlement.provisionedInterest)}</span>
                    </div>
                    <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="text-gray-700 font-semibold">
                        {liveSettlement.principalPenalty > 0 ? 'मुद्दलातून दंड वजावट' : 'प्रत्यक्ष देय व्याज'}
                      </span>
                      <span
                        className={`font-mono font-bold ${
                          liveSettlement.principalPenalty > 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {liveSettlement.principalPenalty > 0
                          ? `- ₹ ${formatINR(liveSettlement.principalPenalty)}`
                          : `+ ₹ ${formatINR(liveSettlement.effectiveInterest)}`}
                      </span>
                    </div>
                    {liveSettlement.extraExpenseDebit > 0 && (
                      <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-amber-900 font-semibold">अतिरिक्त व्याज खर्च (Dr)</span>
                        <span className="font-mono font-bold text-amber-800">+ ₹ {formatINR(liveSettlement.extraExpenseDebit)}</span>
                      </div>
                    )}
                    {liveSettlement.clawbackExpenseCredit > 0 && (
                      <div className="px-3 py-1.5 bg-purple-50/40 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-purple-900 font-semibold">तरतूद परत (Cr Clawback)</span>
                        <span className="font-mono font-bold text-purple-800">- ₹ {formatINR(liveSettlement.clawbackExpenseCredit)}</span>
                      </div>
                    )}
                    <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-gray-700 font-semibold truncate">
                        {activeSubTab === 'renew' ? 'नवीन योजना' : 'परतावा खाते'}
                      </span>
                      <span className="font-semibold text-slate-900 truncate max-w-[165px]" title={resolveSettlementCreditLedgerLabel()}>
                        {resolveSettlementCreditLedgerLabel()}
                      </span>
                    </div>

                    <div className="px-3 py-2.5 bg-teal-50/80 border-l-4 border-l-primary flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-gray-900">
                          {activeSubTab === 'renew' ? 'नवीन एफडी नूतनीकरण रक्कम' : 'अंतिम देय रक्कम'}
                        </div>
                        <div className="text-[10px] text-gray-600 mt-0.5">
                          {activeSubTab === 'renew' ? 'FD Renewal Amount' : 'Net Payable'}
                        </div>
                      </div>
                      <div className="text-base font-mono font-black text-primary whitespace-nowrap">
                        ₹ {formatINR(liveSettlement.finalPayout)}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-6 text-center text-gray-500 flex flex-col items-center justify-center min-h-[260px] space-y-2">
                  <div className="p-2.5 rounded-full bg-slate-100 text-gray-400 border border-gray-200">
                    <Landmark className="w-6 h-6" />
                  </div>
                  <div className="text-xs font-bold text-gray-700">कोणतेही आरडी खाते निवडलेले नाही</div>
                  <p className="text-[11px] text-gray-500 max-w-[230px]">
                    डावीकडील यादीतून आरडी खाते निवडताच येथे मुद्दल, तरतूद व्याज, दंड व अंतिम देय सेटलमेंट दिसेल.
                  </p>
                </div>
              )}
            </div>

            {/* Card 2: Collapsible Accounting Voucher Preview Card */}
            {selectedAcc && (
              <div className="bg-white rounded-sm shadow-xs border border-gray-200 overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-gray-200 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-primary" />
                    <span>लेखा व्हाउचर प्रिव्ह्यू</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-sm border ${
                        liveSettlement.isBalanced
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}
                    >
                      {liveSettlement.isBalanced ? 'संतुलित' : 'असंतुलित'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowVoucherPreview((prev) => !prev)}
                      className="text-[11px] text-primary hover:underline font-bold flex items-center gap-0.5 cursor-pointer"
                    >
                      {showVoucherPreview ? (
                        <>लपवा <ChevronUp className="w-3 h-3" /></>
                      ) : (
                        <>पाहा <ChevronDown className="w-3 h-3" /></>
                      )}
                    </button>
                  </div>
                </div>

                {showVoucherPreview && (
                  <div className="max-h-56 overflow-y-auto">
                    <table className="w-full border-collapse text-[11px] leading-tight">
                      <thead className="bg-[#5A1A14] text-amber-50 text-[10px] uppercase font-bold sticky top-0">
                        <tr>
                          <th className="py-1 px-2 text-left w-10">Dr/Cr</th>
                          <th className="py-1 px-2 text-left">खाते (Ledger)</th>
                          <th className="py-1 px-2 text-right w-24">रक्कम (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-100">
                        {liveSettlement.principal > 0 && (
                          <tr>
                            <td className="py-1 px-2 font-bold text-rose-700">Dr</td>
                            <td className="py-1 px-2 font-medium text-slate-800 truncate max-w-[160px]" title={`${rdLiabilityName} (मुद्दल निर्लेखन)`}>
                              {rdLiabilityName}
                            </td>
                            <td className="py-1 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {formatINR(liveSettlement.principal)}
                            </td>
                          </tr>
                        )}
                        {liveSettlement.payableDebit > 0 && (
                          <tr>
                            <td className="py-1 px-2 font-bold text-rose-700">Dr</td>
                            <td className="py-1 px-2 font-medium text-slate-800 truncate max-w-[160px]" title={`${intPayableName} (तरतूद निर्लेखन)`}>
                              {intPayableName}
                            </td>
                            <td className="py-1 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {formatINR(liveSettlement.payableDebit)}
                            </td>
                          </tr>
                        )}
                        {liveSettlement.extraExpenseDebit > 0 && (
                          <tr>
                            <td className="py-1 px-2 font-bold text-rose-700">Dr</td>
                            <td className="py-1 px-2 font-medium text-slate-800 truncate max-w-[160px]" title={`${intExpenseName} (चालू व्याज खर्च)`}>
                              {intExpenseName}
                            </td>
                            <td className="py-1 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {formatINR(liveSettlement.extraExpenseDebit)}
                            </td>
                          </tr>
                        )}
                        {liveSettlement.finalPayout > 0 && (
                          <tr className="bg-emerald-50/40">
                            <td className="py-1 px-2 font-bold text-emerald-700">Cr</td>
                            <td className="py-1 px-2 font-bold text-emerald-900 truncate max-w-[160px]" title={`${resolveSettlementCreditLedgerLabel()} (अंतिम परतावा)`}>
                              {resolveSettlementCreditLedgerLabel()}
                            </td>
                            <td className="py-1 px-2 text-right font-mono font-bold text-emerald-800 whitespace-nowrap">
                              {formatINR(liveSettlement.finalPayout)}
                            </td>
                          </tr>
                        )}
                        {liveSettlement.clawbackExpenseCredit > 0 && (
                          <tr>
                            <td className="py-1 px-2 font-bold text-emerald-700">Cr</td>
                            <td className="py-1 px-2 font-medium text-slate-800 truncate max-w-[160px]" title={`${intExpenseName} (जास्तीची तरतूद परत)`}>
                              {intExpenseName}
                            </td>
                            <td className="py-1 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {formatINR(liveSettlement.clawbackExpenseCredit)}
                            </td>
                          </tr>
                        )}
                        {liveSettlement.principalPenalty > 0 && (
                          <tr>
                            <td className="py-1 px-2 font-bold text-emerald-700">Cr</td>
                            <td className="py-1 px-2 font-medium text-slate-800 truncate max-w-[160px]" title={`${penaltyLedgerName} (मुद्दलातून दंड वजावट)`}>
                              {penaltyLedgerName}
                            </td>
                            <td className="py-1 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {formatINR(liveSettlement.principalPenalty)}
                            </td>
                          </tr>
                        )}
                      </tbody>
                      <tfoot className="bg-slate-50 border-t border-gray-200 font-bold text-[10.5px]">
                        <tr>
                          <td colSpan={2} className="py-1 px-2 text-right text-slate-600">Dr / Cr बेरीज:</td>
                          <td className="py-1 px-2 text-right font-mono text-primary">
                            {formatINR(liveSettlement.totalDr)} / {formatINR(liveSettlement.totalCr)}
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
      </form>

      {/* Reject Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-md max-w-md w-full p-4 space-y-3 shadow-xl">
            <h3 className="text-sm font-bold text-red-600">व्हाउचर नामंजूर / रद्द करा</h3>
            <p className="text-xs text-gray-600">
              कृपया हे व्हाउचर का नामंजूर किंवा रद्द करत आहात याचे स्पष्ट कारण लिहा (व्हाउचर रद्द केल्यावर आरडी खाते व
              बचत/एफडी शिल्लक सुरक्षितपणे पूर्ववत होईल):
            </p>
            <textarea
              className="w-full border border-gray-300 rounded p-2 text-xs focus:ring-1 focus:ring-red-500"
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="नामंजूरीचे कारण नमूद करा..."
            />
            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="px-3 py-1.5 border border-gray-300 rounded text-xs font-semibold hover:bg-gray-50"
              >
                रद्द करा (Cancel)
              </button>
              <button
                type="button"
                disabled={passingActionLoading || !rejectReason.trim()}
                onClick={handleRejectVoucher}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded text-xs font-bold transition disabled:opacity-50"
              >
                {passingActionLoading ? 'प्रक्रिया सुरू...' : 'पुष्टी करा व रद्द करा'}
              </button>
            </div>
          </div>
        </div>
      )}

      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={() => setSaveSuccessModal(null)}
      />
    </div>
  );
}
