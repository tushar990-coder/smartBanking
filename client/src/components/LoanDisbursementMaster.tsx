import React, { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { 
    Landmark, CheckCircle2, AlertCircle, Calendar, UserCheck, 
    Search, BookOpen, ShieldCheck, RotateCcw, X, List, Percent, 
    IndianRupee, Edit2, Trash2, FileSpreadsheet, Plus, Layers, 
    CheckCircle, XCircle, Save, Calculator, UserPlus, Clock, 
    Sparkles, Eye, FileText, Banknote, RefreshCw, CreditCard, 
    Wallet, Receipt, ArrowRight, ChevronRight, Lock, Printer
} from 'lucide-react';
import SearchableSelect, { SearchableSelectOption } from './SearchableSelect';
import LoanDistributionListModal from './LoanDistributionListModal';
import CashLedgerReflectBadge from './common/CashLedgerReflectBadge';
import BankLedgerSelect from './common/BankLedgerSelect';
import { filterBankAccountLedgers } from '../utils/bankLedgerUtils';
import { getCachedMasterData, setCachedMasterData } from '../utils/apiCache';
import { useAuth } from '../context/AuthContext';
import { isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Member {
    memberID: number;
    firstName: string;
    middleName?: string;
    lastName: string;
    memberCode: string;
    cifNo?: string;
    mobileNo?: string;
    customerID?: number;
    customerId?: number;
    customer?: any;
}

interface LoanApplication {
    loanApplicationID: number;
    applicationNo: string;
    branchID?: number;
    branch?: any;
    applicationDate: string;
    memberID?: number;
    customerID?: number;
    coCustomerID?: number | null;
    coCustomer2ID?: number | null;
    guarantor1CustomerID?: number | null;
    guarantor2CustomerID?: number | null;
    guarantor1Customer?: any;
    guarantor2Customer?: any;
    securityDetails?: string;
    securityValue?: number;
    requestedAmount: number;
    sanctionStatus?: string;
    sanctionNo?: string;
    sanctionDate?: string;
    resolutionNo?: string;
    sanctionedAmount?: number;
    sanctionedInterestRate?: number;
    sanctionedDurationMonths?: number;
    sanctionedNoOfInstallments?: number;
    sanctionedInstallmentAmount?: number;
    sanctionExpiryDate?: string;
    interestRate: number;
    durationMonths: number;
    installmentFrequency: string;
    status: string;
    customer?: any;
    coCustomer?: any;
    coCustomer2?: any;
    member?: Member;
    loanRateID: number;
    noOfInstallments?: number;
    installmentAmount?: number;
    firstInstallmentDate?: string;
    maturityDate?: string;
    loanAccountNo?: string;
    totalDisbursedAmount?: number;
    pendingSanctionedAmount?: number;
    disbursementCount?: number;
    disbursementStatus?: string;
    linkedLoanAccountID?: number;
    memberShareBalance?: number;
    loanRate?: {
        loanRateID: number;
        loanType: string;
        shortName?: string;
        interestCalculationMethod?: string;
        loanInstallmentType?: string;
    };
}

interface LoanAccount {
    loanAccountID: number;
    loanAccountNo: string;
    branchID?: number;
    legacyAccountNumber?: string;
    customerID?: number | null;
    memberID?: number | null;
    loanApplicationID?: number;
    coCustomerID?: number | null;
    coCustomer2ID?: number | null;
    guarantor1CustomerID?: number | null;
    guarantor2CustomerID?: number | null;
    guarantor1Customer?: any;
    guarantor2Customer?: any;
    securityDetails?: string;
    securityValue?: number;
    sanctionedAmount: number;
    interestRate: number;
    durationMonths: number;
    installmentFrequency: string;
    loanRateID?: number;
    customer?: any;
    coCustomer?: any;
    coCustomer2?: any;
    member?: Member;
    noOfInstallments?: number;
    installmentAmount?: number;
    openingDate?: string;
    firstInstallmentDate?: string;
    maturityDate?: string;
    status?: string;
    isOpeningBalance?: boolean;
    alreadyDisbursedAmount?: number;
    pendingSanctionedAmount?: number;
    existingTrancheCount?: number;
    nextTrancheNo?: number;
    isRevolvingLimit?: boolean;
    cumulativeDisbursedAmount?: number;
    memberShareBalance?: number;
    customerName?: string;
    cifNo?: string;
    loanDisbursements?: any[];
    loanRate?: {
        loanRateID: number;
        loanType: string;
        shortName?: string;
        interestCalculationMethod?: string;
        loanInstallmentType?: string;
    };
}

interface LoanDisbursementDeduction {
    ledgerID: number;
    amount: number;
    ledgerName?: string;
}

interface LoanDisbursement {
    loanDisbursementID: number;
    loanAccountID: number;
    branchID?: number;
    disbursementDate: string;
    sanctionedAmount: number;
    disbursementAmount: number;
    netAmountPaid: number;
    processingFee?: number;
    shareDeduction?: number;
    insuranceDeduction?: number;
    stationeryCharges?: number;
    otherDeductions?: number;
    loanInstallmentType?: string;
    paymentMode: string;
    paymentDetails?: string;
    bankName?: string;
    chequeNo?: string;
    transferToSavingAccountNo?: string;
    bankAccountLedgerID?: number;
    remarks?: string;
    loanAccount?: LoanAccount;
    deductions?: LoanDisbursementDeduction[];
}

interface Props {
    draftApplication?: any;
    editingDisbursement?: any;
    onRequestEditApplication?: (d: any) => void;
    onSaveSuccess?: (savedInfo?: {
        loanAccountID?: number;
        loanAccountNo?: string;
        isGoldLoan?: boolean;
        goldPacketNumber?: string;
    }) => void;
    onNavigate?: (tab: string, params?: any) => void;
    initialSuccessMessage?: string;
}

const formatDateSafe = (dateVal: any): string => {
    if (!dateVal) return '-';
    if (typeof dateVal === 'string') {
        const str = dateVal.trim();
        if (!str) return '-';
        const ddmmyyyyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
        if (ddmmyyyyMatch) {
            const day = ddmmyyyyMatch[1].padStart(2, '0');
            const month = ddmmyyyyMatch[2].padStart(2, '0');
            const year = ddmmyyyyMatch[3];
            return `${day}/${month}/${year}`;
        }
        const yyyymmddMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
        if (yyyymmddMatch) {
            const year = yyyymmddMatch[1];
            const month = yyyymmddMatch[2].padStart(2, '0');
            const day = yyyymmddMatch[3].padStart(2, '0');
            return `${day}/${month}/${year}`;
        }
    }
    const d = new Date(dateVal);
    if (!isNaN(d.getTime())) {
        return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }
    return String(dateVal);
};

export const format14DigitDisplay = (num?: string) => {
    if (!num) return '-';
    const clean = num.replace(/\D/g, '');
    if (clean.length === 14) {
        return `${clean.substring(0, 3)}-${clean.substring(3, 3)}-${clean.substring(6, 7)}-${clean.substring(13, 1)}`;
    }
    return num;
};

const LoanDisbursementMaster: React.FC<Props> = ({ draftApplication, editingDisbursement, onRequestEditApplication, onSaveSuccess, onNavigate, initialSuccessMessage }) => {
    const { user, globalBranchId } = useAuth();
    
    // Passing / Checker Mode URL Parameters
    const queryParams = new URLSearchParams(window.location.search);
    const voucherIdFromUrl = queryParams.get('voucherId');
    const isPassingMode = queryParams.get('passingMode') === 'true' && Boolean(voucherIdFromUrl);

    const [passingVoucher, setPassingVoucher] = useState<any>(null);
    const [passingActionLoading, setPassingActionLoading] = useState(false);
    const [rejectModalOpen, setRejectModalOpen] = useState(false);
    const [lastDisbursedGoldLoan, setLastDisbursedGoldLoan] = useState<{
        loanAccountID: number;
        loanAccountNo: string;
        goldPacketNumber?: string;
    } | null>(null);
    const [rejectionReason, setRejectionReason] = useState('');
    const [applications, setApplications] = useState<LoanApplication[]>([]);
    const [accounts, setAccounts] = useState<LoanAccount[]>([]);
    const [loadingTrancheAccounts, setLoadingTrancheAccounts] = useState<boolean>(false);
    const [trancheLoadedForBranchId, setTrancheLoadedForBranchId] = useState<number | null>(null);
    const [schemeLegacyAccounts, setSchemeLegacyAccounts] = useState<{
        loanAccountID: number;
        loanApplicationID?: number | null;
        loanAccountNo: string;
        legacyAccountNumber: string;
        customerName?: string;
        source?: string;
    }[]>([]);
    const [bankLedgers, setBankLedgers] = useState<any[]>(() => filterBankAccountLedgers(getCachedMasterData<any[]>('/api/Ledgers') || []));
    const [allLedgers, setAllLedgers] = useState<any[]>(() => getCachedMasterData<any[]>('/api/Ledgers') || []);
    const [branches, setBranches] = useState<any[]>(() => getCachedMasterData<any[]>('/api/Branches') || []);
    const [savingAccounts, setSavingAccounts] = useState<any[]>(() => getCachedMasterData<any[]>('/api/SavingAccounts') || []);
    
    const initialBranchId = resolveWriteBranchId(user, globalBranchId);
    const [selectedBranchId, setSelectedBranchId] = useState<number>(initialBranchId);
    
    const [showListModal, setShowListModal] = useState(false);
    const [loading, setLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [editingId, setEditingId] = useState<number | null>(null);
    const [successMessage, setSuccessMessage] = useState(initialSuccessMessage || '');
    const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
    const pendingAfterDisburseModalRef = useRef<(() => void) | null>(null);
    const handleCloseSaveSuccessModal = () => {
        const nextAction = pendingAfterDisburseModalRef.current;
        pendingAfterDisburseModalRef.current = null;
        setSaveSuccessModal(null);
        if (nextAction) nextAction();
    };

    useEffect(() => {
        if (initialSuccessMessage) {
            setSuccessMessage(initialSuccessMessage);
        }
    }, [initialSuccessMessage, draftApplication]);
    const [errorMessage, setErrorMessage] = useState('');
    
    // Live Schedule & Summary Side Panel State (Matching LoanApplicationMaster.tsx)
    const [showSchedule, setShowSchedule] = useState<boolean>(false);
    const [scheduleTab, setScheduleTab] = useState<'summary' | 'schedule'>('summary');
    const [scheduleData, setScheduleData] = useState<any[]>([]);
    
    // Multi-Tranche Tracking State
    const [alreadyDisbursedAmount, setAlreadyDisbursedAmount] = useState<number>(0);
    const [pendingSanctionedLimit, setPendingSanctionedLimit] = useState<number>(0);
    const [currentTrancheNo, setCurrentTrancheNo] = useState<number>(1);

    // Limits and member specific data
    const maxShareLimit = 10000;
    const [memberShareBalance, setMemberShareBalance] = useState(0);
    const [isShareManuallyEdited, setIsShareManuallyEdited] = useState<boolean>(false);
    const [isEditingTotalDeduction, setIsEditingTotalDeduction] = useState<boolean>(false);
    const [totalDeductionDraft, setTotalDeductionDraft] = useState<string>('');
    const [nextShareConfig, setNextShareConfig] = useState<{
        nextCertificateNo: string;
        nextFromShareNo: number;
        nextMemberCode?: string;
        faceValue?: number;
        requireMultipleOfFaceValue?: boolean;
        shareCapitalLedgerID?: number;
        shareCapitalLedgerName?: string;
    }>({ nextCertificateNo: 'CERT-2026-00001', nextFromShareNo: 1, nextMemberCode: '', faceValue: 100, requireMultipleOfFaceValue: false });

    const shareCapitalLedger = useMemo(() => {
        if (!allLedgers || allLedgers.length === 0) return undefined;
        if (nextShareConfig.shareCapitalLedgerID && Number(nextShareConfig.shareCapitalLedgerID) > 0) {
            const byConfig = allLedgers.find(l => Number(l.ledgerID) === Number(nextShareConfig.shareCapitalLedgerID));
            if (byConfig) return byConfig;
        }
        return (
            allLedgers.find(l => l.accountType === 'Share Capital') ||
            allLedgers.find(l => {
                const n = (l.ledgerName || '').toLowerCase();
                return n.includes('share') || n.includes('भाग') || n.includes('शेअर') || n.includes('भांडवल');
            })
        );
    }, [allLedgers, nextShareConfig.shareCapitalLedgerID]);

    const isShareLedgerEntry = (ledgerID?: number, ledgerName?: string): boolean => {
        if (shareCapitalLedger && Number(ledgerID) === Number(shareCapitalLedger.ledgerID)) return true;
        const ledgerObj = ledgerID ? allLedgers.find(l => Number(l.ledgerID) === Number(ledgerID)) : undefined;
        if (ledgerObj?.accountType === 'Share Capital') return true;
        const name = (ledgerName || ledgerObj?.ledgerName || '').toLowerCase();
        return name.includes('share') || name.includes('भाग') || name.includes('शेअर');
    };

    // Automatic System-Generated Loan Account Number and Legacy Number state
    const [autoLoanAccountNo, setAutoLoanAccountNo] = useState<string>('');
    const [legacyLoanAccountNo, setLegacyLoanAccountNo] = useState<string>('');
    const [newAccountData, setNewAccountData] = useState<Partial<LoanAccount>>({
        loanAccountNo: '',
        installmentFrequency: "मासिक"
    });

    const deductionLedgerOptions = useMemo(
        () => allLedgers.map(l => ({ value: l.ledgerID.toString(), label: `${l.ledgerID} - ${l.ledgerName}` })),
        [allLedgers]
    );

    const formContainerRef = useRef<HTMLDivElement>(null);

    // Exact matching theme classes from LoanApplicationMaster.tsx
    const labelClass = "block text-[11px] font-bold text-gray-700 mb-1 truncate";
    const inputClass = "w-full text-[11px] border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-medium transition duration-150 h-[30px]";

    const fetchNextShareConfig = async () => {
        try {
            const cached = getCachedMasterData<any>('/api/ShareAccounts/NextShareConfig');
            if (cached) {
                setNextShareConfig(cached);
                return;
            }
            const res = await axios.get('/api/ShareAccounts/NextShareConfig');
            if (res.data) {
                setNextShareConfig(res.data);
                setCachedMasterData('/api/ShareAccounts/NextShareConfig', res.data, 300000);
            }
        } catch (e) {
            console.error(e);
        }
    };

    const fetchNextLoanAccountNo = async (
        bId: number,
        rateId?: number,
        options?: { presetLegacyNo?: string; excludeAppId?: number }
    ) => {
        try {
            const params: any = { branchId: bId, loanRateId: rateId || 1 };
            if (options?.excludeAppId && options.excludeAppId > 0) {
                params.excludeApplicationId = options.excludeAppId;
            }
            const res = await axios.get('/api/LoanAccounts/next-account-no', { params });
            if (res.data) {
                const nextNo = res.data.formattedAccountNo || res.data.displayAccountNo || res.data.accountNo || res.data.nextAccountNo || '';
                setAutoLoanAccountNo(nextNo);
                setNewAccountData(prev => ({
                    ...prev,
                    loanAccountNo: nextNo
                }));
                // Preserve Legacy Loan A/C No entered during Loan Application; otherwise auto-suggest next legacy number
                const preset = (options?.presetLegacyNo || '').trim();
                const nextLegacy = preset || (res.data.nextLegacyAccountNo ? String(res.data.nextLegacyAccountNo) : '1');
                setLegacyLoanAccountNo(nextLegacy);
                setSchemeLegacyAccounts(Array.isArray(res.data.existingLegacyAccounts) ? res.data.existingLegacyAccounts : []);
            }
        } catch (e) {
            console.error(e);
        }
    };

    // Real-time duplicate detection of Old Loan Account No under the selected Loan Scheme (includes both new & 31/03 OB loans without loading all accounts)
    const duplicateLegacyAccount = useMemo(() => {
        if (!legacyLoanAccountNo || !legacyLoanAccountNo.trim() || !newAccountData.loanRateID) {
            return null;
        }
        const cleanLegacy = legacyLoanAccountNo.trim().toLowerCase();
        const currentAppId = Number(newAccountData.loanApplicationID || 0);
        const fromSchemeList = schemeLegacyAccounts.find(
            (acc) =>
                (acc.legacyAccountNumber || '').trim().toLowerCase() === cleanLegacy &&
                (!newAccountData.loanAccountID || acc.loanAccountID !== newAccountData.loanAccountID) &&
                (!currentAppId || Number(acc.loanApplicationID || 0) !== currentAppId)
        );
        if (fromSchemeList) {
            return fromSchemeList as any;
        }
        const currentRateId = Number(newAccountData.loanRateID);
        return (
            accounts.find(
                (acc) =>
                    Number(acc.loanRateID) === currentRateId &&
                    (acc.legacyAccountNumber || '').trim().toLowerCase() === cleanLegacy &&
                    (!newAccountData.loanAccountID || acc.loanAccountID !== newAccountData.loanAccountID)
            ) || null
        );
    }, [legacyLoanAccountNo, newAccountData.loanRateID, newAccountData.loanAccountID, schemeLegacyAccounts, accounts]);

    const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];
    const isHOUser = user?.role === 'Admin' || user?.role === 'SuperAdmin' || user?.role === 'Super Admin' || user?.role === 'HeadOffice' || user?.role === 'HO_Manager';

    const [formData, setFormData] = useState<Partial<LoanDisbursement>>({
        disbursementDate: activeBusinessDate,
        paymentMode: "Cash",
        sanctionedAmount: 0,
        disbursementAmount: 0,
        netAmountPaid: 0,
        remarks: ''
    });

    useEffect(() => {
        if (user?.businessDate && !isPassingMode) {
            setFormData(prev => ({ ...prev, disbursementDate: user.businessDate.split('T')[0] }));
        }
    }, [user?.businessDate, isPassingMode]);

    const [deductions, setDeductions] = useState<LoanDisbursementDeduction[]>([]);
    const [sharePercent, setSharePercent] = useState<number>(5);

    const [sourceType, setSourceType] = useState<'Draft' | 'Application' | 'ExistingAccount'>('Application');
    const [selectedSourceId, setSelectedSourceId] = useState<number | ''>('');

    const resolveAppSanctionedAmount = (a: any): number => {
        if (!a) return 0;
        const sAmt = Number(a.sanctionedAmount ?? a.SanctionedAmount ?? 0);
        return sAmt > 0 ? sAmt : Number(a.requestedAmount ?? a.RequestedAmount ?? 0);
    };

    useEffect(() => {
        if (draftApplication && !editingId && !editingDisbursement) {
            setSourceType('Draft');
            setSelectedSourceId('');
            const effSanctioned = resolveAppSanctionedAmount(draftApplication);
            const alreadyDisb = Number(draftApplication.totalDisbursedAmount || 0);
            const effPending = draftApplication.pendingSanctionedAmount !== undefined && draftApplication.pendingSanctionedAmount > 0
                ? Number(draftApplication.pendingSanctionedAmount)
                : Math.max(0, effSanctioned - alreadyDisb);
            const effRate = Number(draftApplication.sanctionedInterestRate || draftApplication.interestRate || 0);
            const effMonths = Number(draftApplication.sanctionedDurationMonths || draftApplication.durationMonths || 12);
            const effInstCount = Number(draftApplication.sanctionedNoOfInstallments || draftApplication.noOfInstallments || effMonths);
            const effInstAmt = Number(draftApplication.sanctionedInstallmentAmount || draftApplication.installmentAmount || 0);

            setAlreadyDisbursedAmount(alreadyDisb);
            setPendingSanctionedLimit(effPending);
            setCurrentTrancheNo((Number(draftApplication.disbursementCount) || 0) + 1);

            const currentDisbDate = activeBusinessDate || new Date().toISOString().split('T')[0];
            const firstDue = new Date(currentDisbDate);
            firstDue.setMonth(firstDue.getMonth() + 1);
            const firstDueStr = firstDue.toISOString().split('T')[0];

            setFormData(prev => ({
                ...prev,
                disbursementDate: prev.disbursementDate || currentDisbDate,
                sanctionedAmount: effSanctioned,
                disbursementAmount: effPending,
                netAmountPaid: effPending
            }));
            
            setIsShareManuallyEdited(false);
            fetchCustomerShareBalance(
                draftApplication.customerID || draftApplication.customer?.customerID,
                draftApplication.memberShareBalance
            );

            setNewAccountData({
                loanAccountID: Number((draftApplication as any).linkedLoanAccountID) || 0,
                loanApplicationID: draftApplication.loanApplicationID || (draftApplication as any).loanApplicationId,
                customerID: draftApplication.customerID || (draftApplication as any).customer?.customerID || null,
                memberID: draftApplication.memberID || null,
                coCustomerID: draftApplication.coCustomerID || null,
                coCustomer2ID: draftApplication.coCustomer2ID || (draftApplication as any).coCustomer2ID || null,
                guarantor1CustomerID: draftApplication.guarantor1CustomerID || null,
                guarantor2CustomerID: draftApplication.guarantor2CustomerID || null,
                securityDetails: draftApplication.securityDetails ? String(draftApplication.securityDetails).slice(0, 500) : undefined,
                securityValue: Number(draftApplication.securityValue) || 0,
                loanRateID: draftApplication.loanRateID,
                sanctionedAmount: effSanctioned,
                interestRate: effRate,
                durationMonths: effMonths,
                noOfInstallments: effInstCount,
                installmentAmount: effInstAmt,
                installmentFrequency: draftApplication.installmentFrequency || 'मासिक',
                openingDate: currentDisbDate,
                firstInstallmentDate: draftApplication.firstInstallmentDate && draftApplication.firstInstallmentDate >= currentDisbDate
                    ? draftApplication.firstInstallmentDate
                    : firstDueStr,
                maturityDate: draftApplication.maturityDate,
                status: "Active",
                loanAccountNo: 'AUTO'
            });
            fetchNextLoanAccountNo(draftApplication.branchID || initialBranchId, draftApplication.loanRateID, {
                presetLegacyNo: ((draftApplication as any).legacyAccountNumber || (draftApplication as any).legacyLoanAccountNo || '').trim(),
                excludeAppId: draftApplication.loanApplicationID || (draftApplication as any).loanApplicationId || undefined
            });
        } else if (editingDisbursement && draftApplication && (!editingId || editingId === editingDisbursement.loanDisbursementID)) {
            const effSanctioned = resolveAppSanctionedAmount(draftApplication);
            setEditingId(editingDisbursement.loanDisbursementID);
            setSourceType('Draft');
            setSelectedSourceId('');

            setFormData(prev => ({
                ...prev,
                loanDisbursementID: editingDisbursement.loanDisbursementID,
                loanAccountID: editingDisbursement.loanAccountID,
                disbursementDate: new Date(editingDisbursement.disbursementDate).toISOString().split('T')[0],
                paymentMode: editingDisbursement.paymentMode || 'Cash',
                sanctionedAmount: effSanctioned,
                disbursementAmount: editingDisbursement.disbursementAmount || effSanctioned,
                netAmountPaid: editingDisbursement.netAmountPaid || effSanctioned,
                bankAccountLedgerID: editingDisbursement.bankAccountLedgerID,
                chequeNo: editingDisbursement.chequeNo,
                transferToSavingAccountNo: editingDisbursement.transferToSavingAccountNo,
                remarks: editingDisbursement.remarks
            }));

            const deds = editingDisbursement.deductions?.map((d: any) => ({
                ledgerID: d.ledgerID,
                amount: d.amount
            })) || [];
            setIsShareManuallyEdited(true);
            setDeductions(deds);

            fetchCustomerShareBalance(
                draftApplication.customerID || draftApplication.customer?.customerID,
                draftApplication.memberShareBalance
            );

            setNewAccountData({
                loanAccountID: editingDisbursement.loanAccountID,
                loanApplicationID: draftApplication.loanApplicationID || (draftApplication as any).loanApplicationId,
                customerID: draftApplication.customerID || (draftApplication as any).customer?.customerID || null,
                memberID: draftApplication.memberID,
                coCustomerID: draftApplication.coCustomerID || null,
                coCustomer2ID: draftApplication.coCustomer2ID || (draftApplication as any).coCustomer2ID || null,
                guarantor1CustomerID: draftApplication.guarantor1CustomerID || null,
                guarantor2CustomerID: draftApplication.guarantor2CustomerID || null,
                loanRateID: draftApplication.loanRateID,
                sanctionedAmount: effSanctioned,
                interestRate: Number(draftApplication.sanctionedInterestRate || draftApplication.interestRate || 0),
                durationMonths: Number(draftApplication.sanctionedDurationMonths || draftApplication.durationMonths || 12),
                noOfInstallments: Number(draftApplication.sanctionedNoOfInstallments || draftApplication.noOfInstallments || 0),
                installmentAmount: Number(draftApplication.sanctionedInstallmentAmount || draftApplication.installmentAmount || 0),
                installmentFrequency: draftApplication.installmentFrequency || 'मासिक',
                openingDate: formData.disbursementDate || new Date().toISOString().split('T')[0],
                firstInstallmentDate: draftApplication.firstInstallmentDate,
                maturityDate: draftApplication.maturityDate,
                status: "Active",
                loanAccountNo: editingDisbursement.loanAccount?.loanAccountNo || 'AUTO'
            });
            if (editingDisbursement.loanAccount?.loanAccountNo) {
                setAutoLoanAccountNo(editingDisbursement.loanAccount.loanAccountNo);
            }
        }

        fetchNextShareConfig();
        fetchDropdowns(initialBranchId);
    }, [draftApplication, editingDisbursement]);

    // Load Loan Disbursement in Passing Mode
    useEffect(() => {
        if (!isPassingMode || !voucherIdFromUrl) return;

        const loadPassingDisbursement = async () => {
            try {
                setLoading(true);
                const res = await axios.get(`/api/LoanDisbursements/by-voucher/${voucherIdFromUrl}`);
                const d = res.data;
                if (!d) return;

                setPassingVoucher(d.voucher || null);
                setEditingId(d.loanDisbursementID);
                setSourceType('ExistingAccount');
                setSelectedSourceId(d.loanAccountID);
                if (d.branchID && d.branchID > 0) {
                    setSelectedBranchId(d.branchID);
                } else if (d.loanAccount?.branchID && d.loanAccount.branchID > 0) {
                    setSelectedBranchId(d.loanAccount.branchID);
                }

                const resolvedSanctionedAmt = d.sanctionedAmount || d.loanAccount?.sanctionedAmount || d.disbursementAmount || 0;
                setPendingSanctionedLimit(resolvedSanctionedAmt);

                const autoDisbDate = d.disbursementDate 
                    ? d.disbursementDate.split('T')[0] 
                    : new Date().toISOString().split('T')[0];

                setFormData({
                    loanDisbursementID: d.loanDisbursementID,
                    loanAccountID: d.loanAccountID,
                    disbursementDate: autoDisbDate,
                    paymentMode: d.paymentMode || 'Cash',
                    sanctionedAmount: resolvedSanctionedAmt,
                    disbursementAmount: d.disbursementAmount || 0,
                    netAmountPaid: d.netAmountPaid || 0,
                    processingFee: d.processingFee || 0,
                    shareDeduction: d.shareDeduction || 0,
                    insuranceDeduction: d.insuranceDeduction || 0,
                    stationeryCharges: d.stationeryCharges || 0,
                    otherDeductions: d.otherDeductions || 0,
                    bankAccountLedgerID: d.bankAccountLedgerID,
                    chequeNo: d.chequeNo || '',
                    transferToSavingAccountNo: d.transferToSavingAccountNo || '',
                    remarks: d.remarks || '',
                    loanInstallmentType: d.loanInstallmentType || 'कर्जावरती'
                });

                setIsShareManuallyEdited(true);
                if (d.deductions && d.deductions.length > 0) {
                    setDeductions(d.deductions.map((ded: any) => ({
                        ledgerID: ded.ledgerID,
                        amount: ded.amount,
                        ledgerName: ded.ledger?.ledgerName || allLedgers.find(l => l.ledgerID === ded.ledgerID)?.ledgerName
                    })));
                }

                if (d.loanAccount) {
                    const sanitizedAccount = {
                        ...d.loanAccount,
                        loanDisbursements: Array.isArray(d.loanAccount.loanDisbursements)
                            ? d.loanAccount.loanDisbursements.filter(Boolean)
                            : []
                    };
                    setAccounts(prev => {
                        if (!prev.some(a => a.loanAccountID === d.loanAccountID)) {
                            return [sanitizedAccount, ...prev];
                        }
                        return prev;
                    });
                    if (d.loanAccount.customerID) {
                        fetchCustomerShareBalance(d.loanAccount.customerID);
                    }
                }
            } catch (err) {
                console.error("Failed to load disbursement for passing:", err);
                alert("कर्ज वितरण पावती लोड करताना त्रुटी आली.");
            } finally {
                setLoading(false);
            }
        };

        loadPassingDisbursement();
    }, [isPassingMode, voucherIdFromUrl]);

    const handlePassVoucher = async () => {
        const vId = passingVoucher?.voucherID || voucherIdFromUrl;
        const vNo = passingVoucher?.voucherNo || `Voucher #${vId}`;
        if (!vId) return;

        if (!window.confirm(`तुम्हाला कर्ज वितरण व्हाउचर क्र. ${vNo} पास व मंजूर करायचे आहे का?`)) {
            return;
        }

        setPassingActionLoading(true);
        try {
            const payload = {
                voucherIds: [Number(vId)],
                approvedBy: user?.userID || 1
            };

            const res = await fetch('/api/VoucherPosting/Post', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (res.ok) {
                const data = await res.json();
                const scrollInfo = data.results && data.results[0] ? ` (Scroll No: ${data.results[0].scrollNo})` : '';
                alert(`कर्ज वितरण व्हाउचर क्र. ${vNo} यशस्वीरीत्या पास करण्यात आले!${scrollInfo}`);
                if (onNavigate) {
                    onNavigate('voucher-posting');
                } else {
                    window.location.href = '/voucher/passing';
                }
            } else {
                const errText = await res.text();
                alert(`त्रुटी: ${errText}`);
            }
        } catch (e) {
            alert('व्हाउचर पास करताना नेटवर्क त्रुटी आली.');
        } finally {
            setPassingActionLoading(false);
        }
    };

    const handleRejectVoucher = async () => {
        const vId = passingVoucher?.voucherID || voucherIdFromUrl;
        const vNo = passingVoucher?.voucherNo || `Voucher #${vId}`;
        if (!vId) return;
        if (!rejectionReason.trim()) {
            alert('कृपया नामंजूर करण्याचे कारण लिहा.');
            return;
        }

        setPassingActionLoading(true);
        try {
            const res = await fetch(`/api/VoucherPosting/${vId}`, {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    reason: rejectionReason.trim(),
                    userId: user?.userID || 1,
                    username: user?.username || 'Admin',
                    userRole: user?.roleName || user?.role || 'Admin'
                })
            });

            const resData = await res.json().catch(() => null);
            if (res.ok) {
                alert(resData?.message || `कर्ज वितरण व्हाउचर क्र. ${vNo} नामंजूर / रद्द करण्यात आले.`);
                setRejectModalOpen(false);
                if (onNavigate) {
                    onNavigate('voucher-posting');
                } else {
                    window.location.href = '/voucher/passing';
                }
            } else {
                alert(resData?.message || resData || 'व्हाउचर नामंजूर करताना त्रुटी आली.');
            }
        } catch (e) {
            alert('व्हाउचर नामंजूर करताना त्रुटी आली.');
        } finally {
            setPassingActionLoading(false);
        }
    };

    const fetchPendingTrancheAccounts = async (targetBranchId?: number, forceRefresh = false) => {
        const bId = targetBranchId ?? selectedBranchId;
        if (!forceRefresh && trancheLoadedForBranchId === (bId || 0)) {
            return accounts;
        }

        setLoadingTrancheAccounts(true);
        try {
            const url = bId ? `/api/LoanAccounts/pending-tranches?branchId=${bId}` : '/api/LoanAccounts/pending-tranches';
            const res = await axios.get(url);
            const list: LoanAccount[] = Array.isArray(res.data) ? res.data : [];
            setAccounts(list);
            setTrancheLoadedForBranchId(bId || 0);
            return list;
        } catch (err) {
            console.error('Failed to load pending tranche loan accounts:', err);
            setAccounts([]);
            return [];
        } finally {
            setLoadingTrancheAccounts(false);
        }
    };

    const fetchDropdowns = async (targetBranchId?: number) => {
        setLoading(true);
        try {
            const bId = targetBranchId ?? selectedBranchId;
            if (branches.length === 0) {
                const cachedBranches = getCachedMasterData<any[]>('/api/Branches');
                if (cachedBranches && cachedBranches.length > 0) {
                    setBranches(cachedBranches);
                } else {
                    axios.get('/api/Branches')
                        .then(res => {
                            const data = res.data || [];
                            setBranches(data);
                            setCachedMasterData('/api/Branches', data, 300000);
                        })
                        .catch(err => console.error(err));
                }
            }

            if (allLedgers.length === 0) {
                const cachedLedgers = getCachedMasterData<any[]>('/api/Ledgers');
                if (cachedLedgers && cachedLedgers.length > 0) {
                    setBankLedgers(filterBankAccountLedgers(cachedLedgers));
                    setAllLedgers(cachedLedgers);
                } else {
                    axios.get('/api/Ledgers')
                        .then(res => {
                            const data = res.data || [];
                            setBankLedgers(filterBankAccountLedgers(data));
                            setAllLedgers(data);
                            setCachedMasterData('/api/Ledgers', data, 300000);
                        })
                        .catch(err => console.error(err));
                }
            }

            const appRes = await axios.get(
                bId ? `/api/LoanApplications/pending-disbursements?branchId=${bId}` : '/api/LoanApplications/pending-disbursements'
            );

            // Pending applications are pre-filtered and enriched directly by the server
            const appsList = Array.isArray(appRes.data) ? appRes.data : [];
            const availableApps = appsList.filter((a: any) => {
                const effSanc = resolveAppSanctionedAmount(a);
                const pending = a.pendingSanctionedAmount !== undefined
                    ? a.pendingSanctionedAmount
                    : Math.max(0, effSanc - (a.totalDisbursedAmount || 0));
                return pending > 0;
            });
            setApplications(availableApps);
            return availableApps;
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    };

    // Lazy load SavingAccounts only when paymentMode is Saving Transfer (branch-scoped + cached)
    const [savingAccountsLoadedBranchId, setSavingAccountsLoadedBranchId] = useState<number | null>(null);
    useEffect(() => {
        if (formData.paymentMode !== 'Saving Transfer') return;
        const targetBranch = selectedBranchId || 0;
        if (savingAccountsLoadedBranchId === targetBranch && savingAccounts.length > 0) return;

        const url = targetBranch > 0 ? `/api/SavingAccounts?branchId=${targetBranch}` : '/api/SavingAccounts';
        const cached = getCachedMasterData<any[]>(url);
        if (cached && cached.length > 0) {
            setSavingAccounts(cached);
            setSavingAccountsLoadedBranchId(targetBranch);
            return;
        }

        axios.get(url)
            .then(res => {
                const list = Array.isArray(res.data) ? res.data : [];
                setSavingAccounts(list);
                setSavingAccountsLoadedBranchId(targetBranch);
                setCachedMasterData(url, list, 120000);
            })
            .catch(err => console.error(err));
    }, [formData.paymentMode, selectedBranchId, savingAccountsLoadedBranchId, savingAccounts.length]);

    const fetchCustomerShareBalance = async (customerId?: number, preloadedBalance?: number | null) => {
        if (!customerId) {
            setMemberShareBalance(0);
            return;
        }
        // Use pre-fetched share balance from pending-tranches / pending-disbursements (0 HTTP calls!)
        if (preloadedBalance !== undefined && preloadedBalance !== null && !Number.isNaN(Number(preloadedBalance))) {
            setMemberShareBalance(Number(preloadedBalance));
            return;
        }
        try {
            // Ultra-fast lightweight endpoint (< 10ms) instead of heavy Customer360
            const res = await axios.get(`/api/ShareAccounts/customer-balance/${customerId}`);
            setMemberShareBalance(Number(res.data?.shareCapital) || 0);
        } catch (err) {
            console.error("Error fetching share balance:", err);
            setMemberShareBalance(0);
        }
    };

    // Calculate dynamic shares when share percent or sanctioned amount changes (respecting manual user override!)
    useEffect(() => {
        if (isShareManuallyEdited || isPassingMode || editingId) return;
        if (!shareCapitalLedger || !formData.disbursementAmount) return;

        const activeFaceVal = Number(nextShareConfig.faceValue) > 0 ? Number(nextShareConfig.faceValue) : 100;
        const requireMultiple = Boolean(nextShareConfig.requireMultipleOfFaceValue);
        let calculatedShare = (formData.disbursementAmount || 0) * (sharePercent / 100);

        if (requireMultiple && calculatedShare > 0 && activeFaceVal > 0) {
            calculatedShare = Math.floor(calculatedShare / activeFaceVal) * activeFaceVal;
        } else {
            calculatedShare = Math.round(calculatedShare * 100) / 100;
        }

        setDeductions(prev => {
            const existingShareIndex = prev.findIndex(d => Number(d.ledgerID) === Number(shareCapitalLedger.ledgerID));
            if (existingShareIndex !== -1) {
                if (Number(prev[existingShareIndex].amount) === calculatedShare) {
                    return prev; // Avoid redundant re-render when share amount is unchanged
                }
                const next = [...prev];
                next[existingShareIndex] = { ...next[existingShareIndex], amount: calculatedShare };
                return next;
            }
            return [{ ledgerID: shareCapitalLedger.ledgerID, amount: calculatedShare, ledgerName: shareCapitalLedger.ledgerName }, ...prev];
        });
    }, [sharePercent, formData.disbursementAmount, shareCapitalLedger, nextShareConfig.faceValue, nextShareConfig.requireMultipleOfFaceValue, isShareManuallyEdited, isPassingMode, editingId]);

    // Recalculate net amount whenever deductions or disbursement amount changes (with no-op bailout)
    useEffect(() => {
        const totalDeductions = Array.isArray(deductions) ? deductions.reduce((sum, d) => sum + (parseFloat(d.amount as any) || 0), 0) : 0;
        const disburseAmt = parseFloat(formData.disbursementAmount as any) || 0;
        const nextNet = Math.max(0, disburseAmt - totalDeductions);
        setFormData(prev => {
            if (prev.netAmountPaid === nextNet) return prev;
            return {
                ...prev,
                netAmountPaid: nextNet
            };
        });
    }, [deductions, formData.disbursementAmount]);

    const getCurrentApplicantCustomerId = () => {
        if (draftApplication) return draftApplication.customerID || draftApplication.customer?.customerID || 0;
        if (sourceType === 'Application' && selectedSourceId) {
            const app = applications.find(a => a.loanApplicationID === selectedSourceId);
            if (app) return app.customerID || app.customer?.customerID || 0;
        }
        if (sourceType === 'ExistingAccount' && selectedSourceId) {
            const acc = accounts.find(a => a.loanAccountID === selectedSourceId);
            if (acc) return acc.customerID || acc.customer?.customerID || 0;
        }
        return 0;
    };

    const getEffectiveLoanBranchId = () => {
        if (draftApplication?.branchID && draftApplication.branchID > 0) {
            return draftApplication.branchID;
        }
        if (sourceType === 'Application' && selectedSourceId) {
            const app = applications.find(a => a.loanApplicationID === selectedSourceId);
            if (app?.branchID && app.branchID > 0) return app.branchID;
        }
        if (sourceType === 'ExistingAccount' && selectedSourceId) {
            const acc = accounts.find(a => a.loanAccountID === selectedSourceId);
            if (acc?.branchID && acc.branchID > 0) return acc.branchID;
        }
        return selectedBranchId || 0;
    };

    // Auto-select applicant's primary same-branch saving account when payment mode is Saving Transfer
    // (Never overwrite an already-selected valid same-branch third-party saving account or edit/passing state)
    useEffect(() => {
        if (isPassingMode || editingId) return;
        if (formData.paymentMode !== 'Saving Transfer' || savingAccounts.length === 0) return;

        const effectiveBranchId = getEffectiveLoanBranchId();
        const isValidSameBranchActive = (s: any) =>
            (s.status === 'Active' || !s.status) &&
            (!effectiveBranchId || !s.branchID || s.branchID === effectiveBranchId);

        if (formData.transferToSavingAccountNo) {
            const currentSelected = savingAccounts.find(s => s.accountNo === formData.transferToSavingAccountNo);
            if (currentSelected && isValidSameBranchActive(currentSelected)) {
                return;
            }
        }

        const applicantCustId = getCurrentApplicantCustomerId();
        const appAcc = applicantCustId
            ? savingAccounts.find(s => s.customerID === applicantCustId && isValidSameBranchActive(s))
            : undefined;

        const nextAccNo = appAcc ? appAcc.accountNo : '';
        if ((formData.transferToSavingAccountNo || '') !== nextAccNo) {
            setFormData(prev => ({ ...prev, transferToSavingAccountNo: nextAccNo }));
        }
    }, [formData.paymentMode, selectedSourceId, sourceType, draftApplication, savingAccounts, selectedBranchId, isPassingMode, editingId]);

    const handleSourceSelection = (e: any) => {
        const val = e.target.value;
        setErrorMessage('');
        setSuccessMessage('');
        if (!val) {
            setSelectedSourceId('');
            setAlreadyDisbursedAmount(0);
            setPendingSanctionedLimit(0);
            setCurrentTrancheNo(1);
            setScheduleData([]);
            return;
        }
        const id = parseInt(val, 10);
        setSelectedSourceId(id);

        let sancAmount = 0;
        let memberId = 0;
        let customerId = 0;
        let preloadedShareBal: number | null | undefined = undefined;
        let alreadyDisb = 0;
        let pendingLimit = 0;
        let trancheNo = 1;

        if (sourceType === 'Application') {
            const app = applications.find(a => a.loanApplicationID === id);
            if (app) {
                if (app.branchID && app.branchID > 0) {
                    setSelectedBranchId(app.branchID);
                }
                
                // Core Banking Rule: Disbursement date is ALWAYS the active business date (व्यवहार दिनांक), NOT the historical applicationDate!
                const currentDisbDate = formData.disbursementDate || activeBusinessDate || new Date().toISOString().split('T')[0];

                // Ensure first installment date is aligned with the active disbursement date
                let calculatedFirstInstDate = app.firstInstallmentDate;
                if (!calculatedFirstInstDate || calculatedFirstInstDate < currentDisbDate) {
                    const dDate = new Date(currentDisbDate);
                    dDate.setMonth(dDate.getMonth() + 1);
                    calculatedFirstInstDate = dDate.toISOString().split('T')[0];
                }

                sancAmount = resolveAppSanctionedAmount(app);
                memberId = app.memberID || 0;
                customerId = app.customerID || app.customer?.customerID || 0;
                preloadedShareBal = app.memberShareBalance;
                
                alreadyDisb = app.totalDisbursedAmount || 0;
                pendingLimit = app.pendingSanctionedAmount !== undefined ? app.pendingSanctionedAmount : Math.max(0, sancAmount - alreadyDisb);
                trancheNo = (app.disbursementCount || 0) + 1;

                if (app.sanctionExpiryDate && String(app.sanctionExpiryDate).split('T')[0] < currentDisbDate && alreadyDisb === 0) {
                    setErrorMessage(`सूचना: या अर्जाची मंजुरी वैधता दि. ${formatDateSafe(app.sanctionExpiryDate)} रोजी संपलेली आहे. कृपया पडताळणी करूनच वाटप करा.`);
                }

                setAlreadyDisbursedAmount(alreadyDisb);
                setPendingSanctionedLimit(pendingLimit);
                setCurrentTrancheNo(trancheNo);

                setNewAccountData({
                    loanAccountID: Number(app.linkedLoanAccountID) || 0,
                    loanApplicationID: app.loanApplicationID,
                    memberID: app.memberID || null,
                    customerID: app.customerID || app.customer?.customerID || null,
                    coCustomerID: app.coCustomerID || null,
                    coCustomer2ID: app.coCustomer2ID || null,
                    guarantor1CustomerID: app.guarantor1CustomerID || null,
                    guarantor2CustomerID: app.guarantor2CustomerID || null,
                    securityDetails: app.securityDetails ? String(app.securityDetails).slice(0, 500) : undefined,
                    securityValue: Number(app.securityValue) || 0,
                    loanRateID: app.loanRateID,
                    sanctionedAmount: sancAmount,
                    interestRate: Number(app.sanctionedInterestRate || app.interestRate),
                    durationMonths: Number(app.sanctionedDurationMonths || app.durationMonths),
                    noOfInstallments: Number(app.sanctionedNoOfInstallments || app.noOfInstallments) || 0,
                    installmentAmount: Number(app.sanctionedInstallmentAmount || app.installmentAmount) || 0,
                    installmentFrequency: app.installmentFrequency || 'मासिक',
                    openingDate: currentDisbDate,
                    firstInstallmentDate: calculatedFirstInstDate,
                    maturityDate: app.maturityDate,
                    status: "Active",
                    loanAccountNo: app.loanAccountNo || ''
                });

                if (!app.linkedLoanAccountID) {
                    fetchNextLoanAccountNo(app.branchID || selectedBranchId, app.loanRateID, {
                        presetLegacyNo: ((app as any).legacyAccountNumber || (app as any).legacyLoanAccountNo || '').trim(),
                        excludeAppId: app.loanApplicationID
                    });
                }

                setFormData(prev => ({
                    ...prev,
                    loanAccountID: app.linkedLoanAccountID || 0,
                    sanctionedAmount: sancAmount,
                    disbursementAmount: pendingLimit,
                    disbursementDate: currentDisbDate,
                    transferToSavingAccountNo: ''
                }));
            }
        } else {
            const acc = accounts.find(a => a.loanAccountID === id);
            if (acc) {
                if (acc.branchID && acc.branchID > 0) {
                    setSelectedBranchId(acc.branchID);
                }
                sancAmount = acc.sanctionedAmount;
                memberId = acc.memberID || 0;
                customerId = acc.customerID || acc.customer?.customerID || 0;
                preloadedShareBal = acc.memberShareBalance;
                
                if (acc.alreadyDisbursedAmount !== undefined && acc.pendingSanctionedAmount !== undefined) {
                    alreadyDisb = acc.alreadyDisbursedAmount;
                    pendingLimit = acc.pendingSanctionedAmount;
                    trancheNo = acc.nextTrancheNo || ((acc.existingTrancheCount || 1) + 1);
                } else {
                    const disbList = Array.isArray(acc.loanDisbursements) ? acc.loanDisbursements.filter(Boolean) : [];
                    alreadyDisb = disbList.reduce((sum: number, d: any) => sum + (d?.disbursementAmount || 0), 0);
                    pendingLimit = Math.max(0, sancAmount - alreadyDisb);
                    trancheNo = disbList.length + 1;
                }

                // Ensure FirstInstallmentDate defaults cleanly when opening a new tranche in a new financial year
                const currentDisbDate = formData.disbursementDate || activeBusinessDate || new Date().toISOString().split('T')[0];
                let effectiveFirstInstDate = acc.firstInstallmentDate;
                if (!effectiveFirstInstDate) {
                    const dDate = new Date(currentDisbDate);
                    dDate.setMonth(dDate.getMonth() + 1);
                    effectiveFirstInstDate = dDate.toISOString().split('T')[0];
                }

                setAlreadyDisbursedAmount(alreadyDisb);
                setPendingSanctionedLimit(pendingLimit);
                setCurrentTrancheNo(trancheNo);

                setNewAccountData({
                    loanAccountID: acc.loanAccountID,
                    memberID: acc.memberID || null,
                    customerID: acc.customerID || acc.customer?.customerID || null,
                    coCustomerID: acc.coCustomerID || null,
                    coCustomer2ID: acc.coCustomer2ID || null,
                    guarantor1CustomerID: acc.guarantor1CustomerID || null,
                    guarantor2CustomerID: acc.guarantor2CustomerID || null,
                    securityDetails: acc.securityDetails,
                    securityValue: acc.securityValue,
                    loanRateID: acc.loanRateID,
                    sanctionedAmount: acc.sanctionedAmount,
                    interestRate: acc.interestRate,
                    durationMonths: acc.durationMonths,
                    noOfInstallments: acc.noOfInstallments || 0,
                    installmentAmount: acc.installmentAmount || 0,
                    installmentFrequency: acc.installmentFrequency || 'मासिक',
                    openingDate: acc.openingDate,
                    firstInstallmentDate: effectiveFirstInstDate,
                    maturityDate: acc.maturityDate,
                    status: "Active",
                    loanAccountNo: acc.loanAccountNo
                });

                setFormData(p => ({ 
                    ...p, 
                    loanAccountID: acc.loanAccountID,
                    sanctionedAmount: sancAmount,
                    disbursementAmount: pendingLimit > 0 ? pendingLimit : sancAmount,
                    transferToSavingAccountNo: ''
                }));
            }
        }

        setIsShareManuallyEdited(false);
        fetchCustomerShareBalance(customerId, preloadedShareBal);
        setDeductions([]);
    };

    // Calculate Live EMI / Repayment Schedule (Matching LoanApplicationMaster.tsx)
    const calculateSchedule = async () => {
        setErrorMessage('');

        const disbAmount = parseFloat(String(formData.disbursementAmount || '0'));
        const intRate = parseFloat(String(newAccountData.interestRate || '0'));
        const instCount = parseInt(String(newAccountData.noOfInstallments || '12'), 10);
        const rateId = parseInt(String(newAccountData.loanRateID || '0'), 10);

        if (disbAmount <= 0) {
            setErrorMessage('कृपया वैध कर्ज वाटप रक्कम टाका!');
            return;
        }

        try {
            const payload = {
                loanRateID: rateId || 1,
                loanAmount: disbAmount,
                interestRate: intRate > 0 ? intRate : 12,
                noOfInstallments: instCount > 0 ? instCount : 12,
                durationMonths: newAccountData.durationMonths || 12,
                installmentFrequency: newAccountData.installmentFrequency || 'मासिक',
                loanDisbursementDate: formData.disbursementDate || new Date().toISOString().split('T')[0],
                firstInstallmentDate: newAccountData.firstInstallmentDate ? newAccountData.firstInstallmentDate : null,
                customInstallmentAmount: newAccountData.installmentAmount && newAccountData.installmentAmount > 0 ? newAccountData.installmentAmount : null
            };

            const res = await axios.post('/api/LoanAccounts/PreviewSchedule', payload);
            
            const mappedSchedule = res.data.map((row: any) => {
                const roundedPrincipal = Math.round(row.principal);
                const roundedInterest = Math.round(row.interest);
                const roundedTotal = roundedPrincipal + roundedInterest;
                return {
                    instNo: row.no,
                    dueDate: formatDateSafe(row.date),
                    principal: roundedPrincipal,
                    interest: roundedInterest,
                    total: roundedTotal,
                    balance: Math.round(row.balance),
                    openingBalance: Math.round(row.openingBalance),
                    closingBalance: Math.round(row.closingBalance),
                    days: row.days,
                    interestRate: row.interestRate
                };
            });

            setScheduleData(mappedSchedule);
            setScheduleTab('schedule');
            setShowSchedule(true);
        } catch (err) {
            console.error(err);
            setErrorMessage('हप्ता वेळापत्रक लोड करताना त्रुटी आली.');
        }
    };

    const addDeductionRow = () => {
        setDeductions(prev => [...prev, { ledgerID: 0, amount: 0 }]);
    };

    const removeDeductionRow = (index: number) => {
        const targetRow = deductions[index];
        if (targetRow && isShareLedgerEntry(targetRow.ledgerID, targetRow.ledgerName)) {
            setIsShareManuallyEdited(true);
        }
        setDeductions(prev => prev.filter((_, i) => i !== index));
    };

    const handleDeductionChange = (index: number, field: string, value: any) => {
        const currentRow = deductions[index];
        const nextLedgerId = field === 'ledgerID' ? Number(value) : currentRow?.ledgerID;
        const nextLedgerName = field === 'ledgerID'
            ? allLedgers.find(l => Number(l.ledgerID) === Number(value))?.ledgerName
            : currentRow?.ledgerName;
        if (isShareLedgerEntry(currentRow?.ledgerID, currentRow?.ledgerName) || isShareLedgerEntry(nextLedgerId, nextLedgerName)) {
            setIsShareManuallyEdited(true);
        }
        setDeductions(prev => {
            const next = [...prev];
            next[index] = { ...next[index], [field]: value };
            if (field === 'ledgerID') {
                const ledger = allLedgers.find(l => l.ledgerID === value);
                next[index].ledgerName = ledger?.ledgerName;
            }
            return next;
        });
    };

    const handleExportScheduleExcel = () => {
        if (!scheduleData || scheduleData.length === 0) return;

        const data: any[][] = [
            ['कर्ज वाटप व हप्ता वेळापत्रक पत्रक (Disbursement & Live Schedule)'],
            ['खाते / अर्ज क्र.', selectedAccountNo || '-', 'वितरण दिनांक', formData.disbursementDate || '-'],
            ['कर्जदार सभासद', selectedName || '-', 'कर्ज योजना', selectedLoanType || '-'],
            ['मंजूर मर्यादा', formData.sanctionedAmount || 0, 'सध्याचे वाटप', formData.disbursementAmount || 0],
            ['निव्वळ अदा रक्कम', formData.netAmountPaid || 0, 'व्याज दर', `${newAccountData.interestRate || 12}%`],
            [],
            ['हप्ता क्र.', 'हप्ता दिनांक', 'मुद्दल (₹)', 'व्याज (₹)', 'एकूण हप्ता (₹)', 'बाकी शिल्लक (₹)']
        ];

        scheduleData.forEach((row) => {
            data.push([
                row.instNo,
                row.dueDate,
                Math.round(row.principal || 0),
                Math.round(row.interest || 0),
                Math.round(row.total || 0),
                Math.round(row.balance || 0)
            ]);
        });

        const totalPrin = Array.isArray(scheduleData) ? scheduleData.reduce((acc, r) => acc + Math.round(r.principal || 0), 0) : 0;
        const totalInt = Array.isArray(scheduleData) ? scheduleData.reduce((acc, r) => acc + Math.round(r.interest || 0), 0) : 0;
        const totalAll = Array.isArray(scheduleData) ? scheduleData.reduce((acc, r) => acc + Math.round(r.total || 0), 0) : 0;

        data.push(['एकूण (Total)', '', totalPrin, totalInt, totalAll, '']);

        const ws = XLSX.utils.aoa_to_sheet(data);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'वेळापत्रक');
        XLSX.writeFile(wb, `Loan_Disbursement_${selectedAccountNo || 'DISB'}.xlsx`);
    };

    const handlePrintSchedule = () => {
        if (!scheduleData || scheduleData.length === 0) return;
        const totalPrin = Array.isArray(scheduleData) ? scheduleData.reduce((acc, r) => acc + Math.round(r.principal || 0), 0) : 0;
        const totalInt = Array.isArray(scheduleData) ? scheduleData.reduce((acc, r) => acc + Math.round(r.interest || 0), 0) : 0;
        const totalAll = Array.isArray(scheduleData) ? scheduleData.reduce((acc, r) => acc + Math.round(r.total || 0), 0) : 0;

        const printWin = window.open('', '_blank', 'width=850,height=900');
        if (!printWin) {
            alert('कृपया पॉपअप ब्लॉकर बंद करा.');
            return;
        }

        const html = `
            <!DOCTYPE html>
            <html>
            <head>
                <title>कर्ज वाटप वेळापत्रक - ${selectedAccountNo || 'DISB'}</title>
                <style>
                    @page { size: A4 portrait; margin: 15mm; }
                    body { font-family: Arial, sans-serif; font-size: 12px; color: #111; margin: 0; padding: 10px; }
                    .header { text-align: center; border-bottom: 2px solid #333; padding-bottom: 8px; margin-bottom: 12px; }
                    .header h2 { margin: 0 0 4px 0; font-size: 18px; color: #047857; }
                    .header p { margin: 0; font-size: 12px; color: #555; }
                    .meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; background: #f8fafc; border: 1px solid #cbd5e1; padding: 10px; border-radius: 4px; margin-bottom: 14px; }
                    .meta-item { font-size: 11px; }
                    .meta-item span { display: block; color: #64748b; font-size: 10px; }
                    .meta-item strong { font-size: 12px; color: #0f172a; }
                    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
                    th, td { border: 1px solid #cbd5e1; padding: 5px 8px; font-size: 11px; }
                    th { background: #f1f5f9; font-weight: bold; text-align: center; }
                    .text-right { text-align: right; }
                    .text-center { text-align: center; }
                    tfoot tr td { font-weight: bold; background: #f8fafc; border-top: 2px solid #475569; }
                    .footer-sign { margin-top: 40px; display: flex; justify-content: space-between; padding: 0 30px; font-weight: bold; font-size: 11px; }
                </style>
            </head>
            <body>
                <div class="header">
                    <h2>कर्ज वाटप व हप्ता वेळापत्रक (Loan Disbursement Schedule)</h2>
                    <p>खाते / अर्ज क्र.: <strong>${selectedAccountNo || '-'}</strong> | वाटप दिनांक: <strong>${formData.disbursementDate || '-'}</strong></p>
                </div>
                <div class="meta-grid">
                    <div class="meta-item"><span>कर्जदार सभासद:</span><strong>${selectedName || '-'}</strong></div>
                    <div class="meta-item"><span>कर्ज योजना:</span><strong>${selectedLoanType || '-'}</strong></div>
                    <div class="meta-item"><span>मंजूर मर्यादा:</span><strong>₹${(formData.sanctionedAmount || 0).toLocaleString('en-IN')}</strong></div>
                    <div class="meta-item"><span>सध्याचे वाटप:</span><strong>₹${(formData.disbursementAmount || 0).toLocaleString('en-IN')}</strong></div>
                    <div class="meta-item"><span>निव्वळ प्रदान रक्कम:</span><strong>₹${(formData.netAmountPaid || 0).toLocaleString('en-IN')}</strong></div>
                    <div class="meta-item"><span>व्याज दर:</span><strong>${newAccountData.interestRate || 12}% p.a.</strong></div>
                    <div class="meta-item"><span>हप्ता रक्कम:</span><strong>₹${(newAccountData.installmentAmount || 0).toLocaleString('en-IN')}</strong></div>
                    <div class="meta-item"><span>हप्ते संख्या:</span><strong>${newAccountData.noOfInstallments || 12} हप्ते</strong></div>
                </div>
                <table>
                    <thead>
                        <tr>
                            <th style="width: 40px;">हप्ता</th>
                            <th>हप्ता दिनांक</th>
                            <th class="text-right">मुद्दल (₹)</th>
                            <th class="text-right">व्याज (₹)</th>
                            <th class="text-right">एकूण हप्ता (₹)</th>
                            <th class="text-right">बाकी शिल्लक (₹)</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${scheduleData.map(r => `
                            <tr>
                                <td class="text-center">${r.instNo}</td>
                                <td class="text-center">${r.dueDate || '-'}</td>
                                <td class="text-right">${Math.round(r.principal || 0).toLocaleString('en-IN')}</td>
                                <td class="text-right">${Math.round(r.interest || 0).toLocaleString('en-IN')}</td>
                                <td class="text-right" style="font-weight: bold;">${Math.round(r.total || 0).toLocaleString('en-IN')}</td>
                                <td class="text-right">${Math.round(r.balance || 0).toLocaleString('en-IN')}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                    <tfoot>
                        <tr>
                            <td colspan="2" class="text-center">एकूण (Total)</td>
                            <td class="text-right">₹${totalPrin.toLocaleString('en-IN')}</td>
                            <td class="text-right">₹${totalInt.toLocaleString('en-IN')}</td>
                            <td class="text-right">₹${totalAll.toLocaleString('en-IN')}</td>
                            <td class="text-right">-</td>
                        </tr>
                    </tfoot>
                </table>
                <div class="footer-sign">
                    <div>लिपिक / अधिकारी स्वाक्षरी</div>
                    <div>शाखा व्यवस्थापक स्वाक्षरी</div>
                    <div>कर्जदार स्वाक्षरी</div>
                </div>
                <script>
                    window.onload = function() { window.print(); }
                </script>
            </body>
            </html>
        `;
        printWin.document.write(html);
        printWin.document.close();
    };

    const handleEdit = (d: LoanDisbursement) => {
        if (d.loanAccount?.loanApplicationID && onRequestEditApplication) {
            onRequestEditApplication(d);
            setShowListModal(false);
            return;
        }

        setEditingId(d.loanDisbursementID);
        setSourceType('ExistingAccount');
        setSelectedSourceId(d.loanAccountID);
        if (d.loanAccount) {
            const sanitizedAccount = {
                ...d.loanAccount,
                loanDisbursements: Array.isArray(d.loanAccount.loanDisbursements)
                    ? d.loanAccount.loanDisbursements.filter(Boolean)
                    : []
            };
            setAccounts(prev => prev.some(a => a.loanAccountID === d.loanAccountID) ? prev : [sanitizedAccount, ...prev]);
        }
        fetchPendingTrancheAccounts(d.branchID || selectedBranchId);
        setFormData({
            loanDisbursementID: d.loanDisbursementID,
            disbursementDate: new Date(d.disbursementDate).toISOString().split('T')[0],
            paymentMode: d.paymentMode || 'Cash',
            sanctionedAmount: d.sanctionedAmount,
            disbursementAmount: d.disbursementAmount,
            netAmountPaid: d.netAmountPaid,
            bankAccountLedgerID: d.bankAccountLedgerID,
            chequeNo: d.chequeNo,
            transferToSavingAccountNo: d.transferToSavingAccountNo,
            remarks: d.remarks || ''
        });

        const deds = d.deductions?.map(ded => ({
            ledgerID: ded.ledgerID,
            amount: ded.amount,
            ledgerName: ded.ledgerName || allLedgers.find(l => l.ledgerID === ded.ledgerID)?.ledgerName
        })) || [];
        setIsShareManuallyEdited(true);
        setDeductions(deds);
        
        setShowListModal(false);
        if (formContainerRef.current) {
            formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    };

    const handleResetForm = () => {
        setEditingId(null);
        setSourceType('Application');
        setSelectedSourceId('');
        setAlreadyDisbursedAmount(0);
        setPendingSanctionedLimit(0);
        setCurrentTrancheNo(1);
        setDeductions([]);
        setIsShareManuallyEdited(false);
        setMemberShareBalance(0);
        setNewAccountData({});
        setScheduleData([]);
        setShowSchedule(false);
        setAutoLoanAccountNo('');
        setLegacyLoanAccountNo('');
        setErrorMessage('');
        setSuccessMessage('');
        setFormData({
            disbursementDate: activeBusinessDate,
            paymentMode: "Cash",
            sanctionedAmount: 0,
            disbursementAmount: 0,
            netAmountPaid: 0,
            remarks: ''
        });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setErrorMessage('');
        setSuccessMessage('');

        const curDisbAmt = parseFloat(formData.disbursementAmount as any) || 0;
        const allowedMax = pendingSanctionedLimit > 0 ? pendingSanctionedLimit : (formData.sanctionedAmount || 0);

        if (!selectedSourceId && sourceType !== 'Draft') {
            const m = 'कृपया मंजूर कर्ज अर्ज किंवा कर्ज खाते निवडा!';
            setErrorMessage(m);
            alert(m);
            return;
        }

        if (duplicateLegacyAccount) {
            const m = `जुना कर्ज खाते क्रमांक '${legacyLoanAccountNo.trim()}' हा या कर्ज योजनेमध्ये आधीच खाते क्र. ${duplicateLegacyAccount.loanAccountNo} साठी नोंदवलेला आहे! एकाच योजनेत जुना खाते क्र. डबल घेता येत नाही.`;
            setErrorMessage(m);
            alert(m);
            return;
        }

        if (curDisbAmt <= 0) {
            const m = 'कृपया वैध कर्ज वाटप रक्कम टाका!';
            setErrorMessage(m);
            alert(m);
            return;
        }

        if (curDisbAmt > allowedMax) {
            const m = `वाटप रक्कम (₹${curDisbAmt.toLocaleString('en-IN')}) मंजूर शिल्लक मर्यादेपेक्षा (₹${allowedMax.toLocaleString('en-IN')}) जास्त असू शकत नाही!`;
            setErrorMessage(m);
            alert(m);
            return;
        }

        if ((formData.netAmountPaid || 0) < 0) {
            const m = 'एकूण कपातींची रक्कम वाटप रक्कमेपेक्षा जास्त असू शकत नाही! कृपया कपाती तपासा.';
            setErrorMessage(m);
            alert(m);
            return;
        }

        const effectiveBranchId = getEffectiveLoanBranchId();

        if (formData.paymentMode === 'Saving Transfer') {
            const cleanSavNo = (formData.transferToSavingAccountNo || '').trim();
            if (!cleanSavNo) {
                const m = 'बचत खाते वर्ग (Saving Transfer) साठी कृपया वैध सेव्हिंग खाते निवडा!';
                setErrorMessage(m);
                alert(m);
                return;
            }
            const targetSaving = savingAccounts.find(s => s.accountNo === cleanSavNo);
            if (!targetSaving) {
                const m = `निवडलेले बचत खाते (${cleanSavNo}) सापडले नाही. कृपया यादीतून वैध बचत खाते निवडा!`;
                setErrorMessage(m);
                alert(m);
                return;
            }
            if (targetSaving.status && targetSaving.status !== 'Active') {
                const m = `निवडलेले बचत खाते (#${cleanSavNo}) '${targetSaving.status}' स्थितीत असल्याने त्यावर कर्ज रक्कम वर्ग करता येणार नाही!`;
                setErrorMessage(m);
                alert(m);
                return;
            }
            if (effectiveBranchId > 0 && targetSaving.branchID && targetSaving.branchID !== effectiveBranchId) {
                const m = `आंतर-शाखा बचत वर्ग अनुमत नाही! कर्ज खाते शाखा #${effectiveBranchId} मधील असून निवडलेले बचत खाते शाखा #${targetSaving.branchID} मधील आहे. कृपया एकाच शाखेतील बचत खाते निवडा.`;
                setErrorMessage(m);
                alert(m);
                return;
            }
        } else if (formData.paymentMode === 'Bank' || formData.paymentMode === 'Cheque') {
            if (!formData.bankAccountLedgerID || Number(formData.bankAccountLedgerID) <= 0) {
                const m = 'बँक / चेक पेमेंटसाठी कृपया वैध बँक जी.एल. खाते (Bank GL Account) निवडा!';
                setErrorMessage(m);
                alert(m);
                return;
            }
        }

        setIsSaving(true);
        try {
            const isBankOrCheque = formData.paymentMode === 'Bank' || formData.paymentMode === 'Cheque';
            const resolvedBranchId = Number(effectiveBranchId || selectedBranchId) || 1;
            const payload: any = { 
                ...formData, 
                loanDisbursementID: editingId ? Number(editingId) : 0,
                loanAccountID: Number(formData.loanAccountID) || 0,
                sanctionedAmount: Number(formData.sanctionedAmount) || Number(formData.disbursementAmount) || 0,
                disbursementAmount: Number(formData.disbursementAmount) || 0,
                netAmountPaid: Number(formData.netAmountPaid) || 0,
                processingFee: Number(formData.processingFee) || 0,
                shareDeduction: Number(formData.shareDeduction) || 0,
                insuranceDeduction: Number(formData.insuranceDeduction) || 0,
                stationeryCharges: Number(formData.stationeryCharges) || 0,
                otherDeductions: Number(formData.otherDeductions) || 0,
                bankAccountLedgerID: isBankOrCheque ? Number(formData.bankAccountLedgerID) : null,
                chequeNo: formData.paymentMode === 'Cheque' ? (formData.chequeNo || '') : null,
                remarks: formData.remarks ? String(formData.remarks).slice(0, 200) : '',
                branchID: resolvedBranchId,
                deductions: deductions
                    .filter(d => Number(d.ledgerID) > 0 && Number(d.amount) > 0)
                    .map(d => ({
                        ledgerID: Number(d.ledgerID),
                        amount: Number(d.amount)
                    }))
            };

            if (sourceType === 'Application' || sourceType === 'Draft') {
                const currentApp = sourceType === 'Draft' 
                    ? draftApplication 
                    : applications.find(a => String(a.loanApplicationID) === String(selectedSourceId));

                const rawSecurityDetails = newAccountData.securityDetails ?? currentApp?.securityDetails ?? null;

                payload.loanAccount = {
                    ...newAccountData,
                    loanAccountID: Number(newAccountData.loanAccountID || currentApp?.linkedLoanAccountID) || 0,
                    customerID: Number(newAccountData.customerID || currentApp?.customerID || currentApp?.customer?.customerID) || null,
                    memberID: Number(newAccountData.memberID || currentApp?.memberID) || null,
                    coCustomerID: Number(newAccountData.coCustomerID || currentApp?.coCustomerID) || null,
                    coCustomer2ID: Number(newAccountData.coCustomer2ID || currentApp?.coCustomer2ID) || null,
                    guarantor1CustomerID: Number(newAccountData.guarantor1CustomerID || currentApp?.guarantor1CustomerID) || null,
                    guarantor2CustomerID: Number(newAccountData.guarantor2CustomerID || currentApp?.guarantor2CustomerID) || null,
                    recommendedByDirectorID: Number(newAccountData.recommendedByDirectorID || currentApp?.recommendedByDirectorID) || null,
                    loanRateID: Number(newAccountData.loanRateID || currentApp?.loanRateID) || 0,
                    sanctionedAmount: Number(newAccountData.sanctionedAmount || currentApp?.requestedAmount || formData.sanctionedAmount || formData.disbursementAmount) || 0,
                    interestRate: Number(newAccountData.interestRate ?? currentApp?.interestRate ?? 0) || 0,
                    durationMonths: Number(newAccountData.durationMonths || currentApp?.durationMonths || 12) || 12,
                    noOfInstallments: Number(newAccountData.noOfInstallments ?? currentApp?.noOfInstallments ?? 0) || 0,
                    installmentAmount: Number(newAccountData.installmentAmount ?? currentApp?.installmentAmount ?? 0) || 0,
                    installmentFrequency: String(newAccountData.installmentFrequency || currentApp?.installmentFrequency || 'मासिक').trim().slice(0, 50) || 'मासिक',
                    securityDetails: rawSecurityDetails ? String(rawSecurityDetails).slice(0, 500) : null,
                    securityValue: Number(newAccountData.securityValue ?? currentApp?.securityValue ?? 0) || 0,
                    branchID: resolvedBranchId,
                    loanAccountNo: (autoLoanAccountNo || newAccountData.loanAccountNo || 'AUTO').trim(),
                    legacyAccountNumber: (legacyLoanAccountNo || '').trim() || null,
                    openingDate: formData.disbursementDate,
                    loanDisbursementDate: formData.disbursementDate,
                    firstInstallmentDate: newAccountData.firstInstallmentDate || currentApp?.firstInstallmentDate || null,
                    maturityDate: newAccountData.maturityDate || currentApp?.maturityDate || null,
                    principalBalance: Number(formData.disbursementAmount) || 0,
                    interestBalance: 0,
                    overdueInterestBalance: 0,
                    initialNpaClassification: 'Standard',
                    status: 'Active'
                } as any;
            }

            // Strict CBS Single-Call Atomicity: Link Application ID directly into payload
            // The unified database transaction in POST /api/LoanDisbursements commits or rolls back atomically.
            if (sourceType === 'Application' && selectedSourceId) {
                if (payload.loanAccount) {
                    payload.loanAccount.loanApplicationID = selectedSourceId;
                }
            } else if (sourceType === 'Draft' && draftApplication) {
                if (payload.loanAccount && draftApplication.loanApplicationID) {
                    payload.loanAccount.loanApplicationID = draftApplication.loanApplicationID;
                }
            }

            let sMsg = '';
            let modalTitle = '';
            let savedVoucherNo = '';
            let savedVoucherStatus = '';
            const savedDisburseAmt = Number(formData.disbursementAmount || 0);
            const savedNetPaidAmt = Number(formData.netAmountPaid || 0);
            let savedGoldInfo: {
                loanAccountID?: number;
                loanAccountNo?: string;
                isGoldLoan?: boolean;
                goldPacketNumber?: string;
            } | undefined;

            if (editingId) {
                await axios.put(`/api/LoanDisbursements/${editingId}`, payload);
                modalTitle = 'कर्ज वाटप अद्यतनित झाले!';
                sMsg = `कर्ज वाटप #${editingId} यशस्वीरीत्या अद्यतनित (Updated) झाले!`;
                setLastDisbursedGoldLoan(null);
            } else {
                const res = await axios.post('/api/LoanDisbursements', payload);
                savedVoucherNo = String(res.data?.voucherNo || '');
                const vNo = savedVoucherNo ? ` (${savedVoucherNo})` : '';
                const vStatus = res.data?.voucherStatus || '';
                savedVoucherStatus = String(vStatus || '');
                const netPaidFormatted = (formData.netAmountPaid || 0).toLocaleString('en-IN');

                if (res.data?.isGoldLoan && res.data?.loanAccountID) {
                    savedGoldInfo = {
                        loanAccountID: Number(res.data.loanAccountID),
                        loanAccountNo: res.data.loanAccountNo || '',
                        isGoldLoan: true,
                        goldPacketNumber: res.data.goldPacketNumber || undefined
                    };
                    setLastDisbursedGoldLoan({
                        loanAccountID: Number(res.data.loanAccountID),
                        loanAccountNo: res.data.loanAccountNo || '',
                        goldPacketNumber: res.data.goldPacketNumber || undefined
                    });
                } else {
                    setLastDisbursedGoldLoan(null);
                }

                if (vStatus === 'Pending') {
                    modalTitle = 'कर्ज वाटप नोंद जतन झाली!';
                    sMsg = formData.paymentMode === 'Saving Transfer'
                        ? `कर्ज वाटप नोंद जतन झाली! व्हाउचर${vNo} सध्या 'प्रलंबित (Pending)' आहे. चेकरकडून व्हाउचर पासिंग (Voucher Passing) झाल्यावरच निवडलेल्या बचत खात्यात ₹${netPaidFormatted} जमा दिसतील.`
                        : `कर्ज वाटप नोंद जतन झाली! व्हाउचर${vNo} मंजुरीसाठी 'प्रलंबित (Pending)' यादीत पाठवले आहे.`;
                } else {
                    modalTitle = 'कर्ज वाटप पूर्ण झाले!';
                    sMsg = `नवीन कर्ज वाटप यशस्वीरीत्या पूर्ण व ऑटो-पास झाले! व्हाउचर${vNo} तयार झाले.`;
                }
            }
            
            setTrancheLoadedForBranchId(null);
            fetchDropdowns(effectiveBranchId || selectedBranchId);
            if (sourceType === 'ExistingAccount') {
                fetchPendingTrancheAccounts(effectiveBranchId || selectedBranchId, true);
            }
            handleResetForm();
            const badges: OpeningBalanceSuccessModalData['badges'] = [];
            if (savedVoucherNo) {
                badges.push({ label: 'व्हाउचर', value: savedVoucherNo, tone: 'emerald' });
            }
            if (savedVoucherStatus === 'Pending') {
                badges.push({ value: 'प्रलंबित (Pending)', tone: 'amber' });
            }
            pendingAfterDisburseModalRef.current = onSaveSuccess ? () => onSaveSuccess(savedGoldInfo) : null;
            setSaveSuccessModal({
                title: modalTitle,
                subtitle: sMsg,
                badges: badges.length > 0 ? badges : undefined,
                amountLabel: savedDisburseAmt > 0 ? 'वितरण रक्कम' : undefined,
                amountValue: savedDisburseAmt > 0 ? `₹${savedDisburseAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : undefined,
                secondaryAmountLabel: savedNetPaidAmt > 0 && savedNetPaidAmt !== savedDisburseAmt ? 'निव्वळ देय' : undefined,
                secondaryAmountValue: savedNetPaidAmt > 0 && savedNetPaidAmt !== savedDisburseAmt ? `₹${savedNetPaidAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : undefined,
            });
        } catch (err: any) {
            console.error(err);
            const validationErrorsObj = err.response?.data?.errors;
            const validationDetailText =
                validationErrorsObj && typeof validationErrorsObj === 'object'
                    ? Object.entries(validationErrorsObj)
                          .map(([field, msgs]) => `${field}: ${Array.isArray(msgs) ? msgs.join(', ') : String(msgs)}`)
                          .join('\n')
                    : '';
            const msg =
                err.response?.data?.message ||
                validationDetailText ||
                err.response?.data?.title ||
                (typeof err.response?.data === 'string' ? err.response.data : err.message);
            const finalMsg = msg || 'कर्ज वाटप सेव्ह करताना त्रुटी आली.';
            setErrorMessage(finalMsg);
            alert(`कर्ज वाटप त्रुटी (Disbursement Error):\n${finalMsg}`);
        } finally {
            setIsSaving(false);
        }
    };

    // Derived values for right panel & summary
    let selectedName = "";
    let selectedCif = "";
    let selectedAccountNo = "";
    let selectedLegacyLoanNo = "";
    let selectedLoanType = "";
    let selectedGuarantor1 = "-";
    let selectedGuarantor2 = "-";
    let selectedSecurity = "-";

    const formatSchemeDisplay = (lr?: any) => {
        if (!lr) return 'General Loan';
        const sName = (lr.shortName || '').trim();
        const lType = (lr.loanType || '').trim();
        if (sName && lType && sName.toLowerCase() !== lType.toLowerCase()) {
            return `${sName} (${lType})`;
        }
        return sName || lType || 'General Loan';
    };

    if (draftApplication) {
        const borrower = draftApplication.customer;
        selectedName = borrower ? `${borrower.firstName || ''} ${borrower.lastName || ''}`.trim() : (draftApplication.customerID ? `ग्राहक #${draftApplication.customerID}` : 'अर्जदार');
        selectedCif = draftApplication.customer?.cifNo || '';
        selectedAccountNo = draftApplication.applicationNo || 'DRAFT';
        selectedLoanType = formatSchemeDisplay(draftApplication.loanRate);
        const g1 = draftApplication.guarantor1Customer;
        selectedGuarantor1 = g1 ? `${g1.firstName || ''} ${g1.lastName || ''}`.trim() : '-';
        const g2 = draftApplication.guarantor2Customer;
        selectedGuarantor2 = g2 ? `${g2.firstName || ''} ${g2.lastName || ''}`.trim() : '-';
        selectedSecurity = draftApplication.securityDetails || '-';
    } else if (sourceType === 'Application' && selectedSourceId) {
        const app = applications.find(a => a.loanApplicationID === selectedSourceId);
        if (app) {
            const borrower = app.customer;
            selectedName = borrower ? `${borrower.firstName || ''} ${borrower.lastName || ''}`.trim() : (app.customerID ? `ग्राहक #${app.customerID}` : 'अर्जदार');
            selectedCif = app.customer?.cifNo || '';
            selectedAccountNo = app.applicationNo || '';
            selectedLoanType = formatSchemeDisplay(app.loanRate);
            const g1 = app.guarantor1Customer;
            selectedGuarantor1 = g1 ? `${g1.firstName || ''} ${g1.lastName || ''}`.trim() : '-';
            const g2 = app.guarantor2Customer;
            selectedGuarantor2 = g2 ? `${g2.firstName || ''} ${g2.lastName || ''}`.trim() : '-';
            selectedSecurity = app.securityDetails || '-';
        }
    } else if (sourceType === 'ExistingAccount' && selectedSourceId) {
        const acc = accounts.find(a => a.loanAccountID === selectedSourceId);
        if (acc) {
            const borrower = acc.customer;
            selectedName = borrower ? `${borrower.firstName || ''} ${borrower.lastName || ''}`.trim() : (acc.customerID ? `ग्राहक #${acc.customerID}` : 'खातेदार');
            selectedCif = acc.customer?.cifNo || '';
            selectedAccountNo = acc.loanAccountNo || '';
            selectedLegacyLoanNo = acc.legacyAccountNumber || '';
            selectedLoanType = formatSchemeDisplay(acc.loanRate);
            const g1 = acc.guarantor1Customer;
            selectedGuarantor1 = g1 ? `${g1.firstName || ''} ${g1.lastName || ''}`.trim() : '-';
            const g2 = acc.guarantor2Customer;
            selectedGuarantor2 = g2 ? `${g2.firstName || ''} ${g2.lastName || ''}`.trim() : '-';
            selectedSecurity = acc.securityDetails || '-';
        }
    }

    const currentApplicantCustomerId = getCurrentApplicantCustomerId();
    const effectiveLoanBranchId = getEffectiveLoanBranchId();

    const { applicantSavingAccounts, otherSavingAccounts, savingAccountOptions } = useMemo(() => {
        const isApplicantSaving = (s: any) =>
            Boolean(currentApplicantCustomerId && s.customerID === currentApplicantCustomerId);

        const isSameBranchEligibleSaving = (s: any) => {
            if (isPassingMode && formData.transferToSavingAccountNo && s.accountNo === formData.transferToSavingAccountNo) {
                return true;
            }
            const activeOk = s.status === 'Active' || !s.status;
            const branchOk = !effectiveLoanBranchId || !s.branchID || s.branchID === effectiveLoanBranchId;
            return activeOk && branchOk;
        };

        const formatSavingOption = (s: any, isApplicant: boolean): SearchableSelectOption => {
            const oldAcc = (s.oldAccountNo || s.legacyAccountNumber || s.previousAccountNo || '').toString().trim();
            const custName = (s.customerName || s.customerNameEng || s.memberName || (s.customer ? `${s.customer.firstName || ''} ${s.customer.lastName || ''}`.trim() : '') || 'खातेदार').trim();
            const balance = (Number(s.currentBalance) || 0).toLocaleString('en-IN');
            const rawAcc = (s.accountNo || '').toString().trim();
            const formattedAcc = (s.formattedAccountNo || rawAcc).toString().trim();

            const oldTag = oldAcc ? ` (जुना: ${oldAcc})` : '';
            const label = `${formattedAcc}${oldTag} - ${custName} (₹${balance})`;

            const subParts: string[] = [];
            if (oldAcc) subParts.push(`जुना खा. क्र.: ${oldAcc}`);
            if (s.cifNo) subParts.push(`CIF: ${s.cifNo}`);
            subParts.push(`शिल्लक: ₹${balance}`);
            if (s.mobileNo) subParts.push(`मो.: ${s.mobileNo}`);

            return {
                value: rawAcc,
                label,
                subLabel: subParts.join(' | '),
                badge: isApplicant ? '⭐ अर्जदार' : (oldAcc ? `जुना: ${oldAcc}` : undefined),
                badgeColor: isApplicant ? 'emerald' : 'amber'
            };
        };

        const appAccs: any[] = [];
        const othAccs: any[] = [];
        for (const s of savingAccounts) {
            if (!isSameBranchEligibleSaving(s)) continue;
            if (isApplicantSaving(s)) appAccs.push(s);
            else othAccs.push(s);
        }

        return {
            applicantSavingAccounts: appAccs,
            otherSavingAccounts: othAccs,
            savingAccountOptions: [
                ...appAccs.map(s => formatSavingOption(s, true)),
                ...othAccs.map(s => formatSavingOption(s, false))
            ]
        };
    }, [savingAccounts, currentApplicantCustomerId, effectiveLoanBranchId, isPassingMode, formData.transferToSavingAccountNo]);

    const applicationSelectOptions: SearchableSelectOption[] = useMemo(() => {
        return applications
            .filter(a => {
                const effSanc = resolveAppSanctionedAmount(a);
                const pending = a.pendingSanctionedAmount !== undefined
                    ? a.pendingSanctionedAmount
                    : (effSanc - (a.totalDisbursedAmount || 0));
                return pending > 0;
            })
            .map(a => {
                const effSanc = resolveAppSanctionedAmount(a);
                const borrower = a.customer;
                const name = borrower ? `${borrower.firstName || ''} ${borrower.lastName || ''}`.trim() : (a.customerID ? `ग्राहक #${a.customerID}` : 'अर्जदार');
                const cif = a.customer?.cifNo ? ` [CIF: ${a.customer.cifNo}]` : '';
                const schemeName = a.loanRate?.shortName || a.loanRate?.loanType ? ` - ${a.loanRate.shortName ? `${a.loanRate.shortName} (${a.loanRate.loanType})` : a.loanRate.loanType}` : '';
                const resTag = a.resolutionNo ? ` [ठराव: ${a.resolutionNo}]` : (a.sanctionNo ? ` [${a.sanctionNo}]` : '');
                const trancheTag = (a.disbursementCount || 0) > 0
                    ? ` [टप्पा ${(a.disbursementCount || 0) + 1} | शिल्लक: ₹${(a.pendingSanctionedAmount || 0).toLocaleString('en-IN')}]`
                    : ` - मंजूर: ₹${effSanc.toLocaleString('en-IN')}`;
                return {
                    value: a.loanApplicationID.toString(),
                    label: `${name} (${a.applicationNo || a.loanApplicationID})${resTag}${schemeName}${trancheTag}${cif}`
                };
            });
    }, [applications]);

    const existingAccountSelectOptions: SearchableSelectOption[] = useMemo(() => {
        return accounts
            .filter(a => {
                if (editingId && selectedSourceId === a.loanAccountID) return true;
                if (a.status === 'Closed') return false;
                const pending = a.pendingSanctionedAmount !== undefined
                    ? a.pendingSanctionedAmount
                    : Math.max(0, (a.sanctionedAmount || 0) - (Array.isArray(a.loanDisbursements) ? a.loanDisbursements.reduce((s: number, d: any) => s + (d?.disbursementAmount || 0), 0) : 0));
                return pending > 0.01;
            })
            .map(a => {
                const borrower = a.customer;
                const name = (a.customerName || (borrower ? `${borrower.firstName || ''} ${borrower.lastName || ''}`.trim() : '') || (a.customerID ? `ग्राहक #${a.customerID}` : 'खातेदार')).trim();
                const resolvedCif = a.cifNo || a.customer?.cifNo || '';
                const cif = resolvedCif ? ` [CIF: ${resolvedCif}]` : '';
                const legPart = a.legacyAccountNumber ? ` [जुने कर्ज: ${a.legacyAccountNumber}]` : '';
                const isRev = Boolean(a.isRevolvingLimit);
                const obTag = isRev ? ' [🔄 रिव्हॉल्व्हिंग]' : (a.isOpeningBalance ? ' [३१/०३ आरंभिक टप्पा]' : '');
                const accDisbursed = a.alreadyDisbursedAmount !== undefined
                    ? a.alreadyDisbursedAmount
                    : (Array.isArray(a.loanDisbursements) ? a.loanDisbursements.reduce((s: number, d: any) => s + (d?.disbursementAmount || 0), 0) : 0);
                const pending = a.pendingSanctionedAmount !== undefined
                    ? a.pendingSanctionedAmount
                    : Math.max(0, (a.sanctionedAmount || 0) - accDisbursed);
                const limitText = isRev
                    ? `मंजूर: ₹${(a.sanctionedAmount || 0).toLocaleString('en-IN')} | सध्याची बाकी: ₹${accDisbursed.toLocaleString('en-IN')} | पुन्हा उचल मर्यादा: ₹${pending.toLocaleString('en-IN')}`
                    : `मंजूर: ₹${(a.sanctionedAmount || 0).toLocaleString('en-IN')} | यापूर्वी: ₹${accDisbursed.toLocaleString('en-IN')} | शिल्लक: ₹${pending.toLocaleString('en-IN')}`;
                return {
                    value: a.loanAccountID.toString(),
                    label: `${name} (${format14DigitDisplay(a.loanAccountNo)})${legPart}${obTag} - ${a.loanRate?.shortName || a.loanRate?.loanType || ''} - ${limitText}${cif}`,
                    badge: isRev ? '🔄 रिव्हॉल्व्हिंग' : (a.isOpeningBalance ? '३१/०३ OB' : undefined),
                    badgeColor: isRev ? 'emerald' : (a.isOpeningBalance ? 'amber' : undefined)
                };
            });
    }, [accounts, editingId, selectedSourceId]);

    const totalDeductionsAmount = Array.isArray(deductions) ? deductions.reduce((sum, d) => sum + (parseFloat(d.amount as any) || 0), 0) : 0;
    const nonShareDeductionsAmount = Array.isArray(deductions)
        ? deductions
            .filter(d => !isShareLedgerEntry(d.ledgerID, d.ledgerName))
            .reduce((sum, d) => sum + (parseFloat(d.amount as any) || 0), 0)
        : 0;

    const handleTotalDeductionsChange = (rawVal: string) => {
        setTotalDeductionDraft(rawVal);
        if (isPassingMode) return;
        const parsed = rawVal === '' ? 0 : Math.max(0, parseFloat(rawVal) || 0);
        const targetShareAmt = Math.max(0, Math.round((parsed - nonShareDeductionsAmount) * 100) / 100);
        setIsShareManuallyEdited(true);
        setDeductions(prev => {
            const shareIdx = prev.findIndex(d => isShareLedgerEntry(d.ledgerID, d.ledgerName));
            if (shareIdx !== -1) {
                return prev.map((d, idx) => idx === shareIdx ? { ...d, amount: targetShareAmt } : d);
            }
            if (shareCapitalLedger) {
                return [{ ledgerID: shareCapitalLedger.ledgerID, amount: targetShareAmt, ledgerName: shareCapitalLedger.ledgerName }, ...prev];
            }
            return prev;
        });
    };
    const isExceedingPendingLimit = Boolean((formData.disbursementAmount || 0) > (pendingSanctionedLimit > 0 ? pendingSanctionedLimit : (formData.sanctionedAmount || 0)));
    const isSelectedRevolving = Boolean(
        sourceType === 'ExistingAccount' &&
        selectedSourceId &&
        accounts.find(a => a.loanAccountID === selectedSourceId)?.isRevolvingLimit
    );

    return (
        <div ref={formContainerRef} className="p-3 max-w-7xl mx-auto space-y-3 font-sans text-xs">
            
            {/* ⚠️ Passing Mode Verification Alert Banner */}
            {isPassingMode && (
                <div className="mb-2 p-2.5 bg-gradient-to-r from-amber-500 to-amber-600 text-white rounded-sm shadow-md border border-amber-600 flex flex-wrap items-center justify-between gap-2 animate-in fade-in duration-200">
                    <div className="flex items-center gap-2.5">
                        <span className="text-xl">⚠️</span>
                        <div>
                            <div className="font-black text-xs tracking-wide uppercase flex items-center gap-1.5">
                                <span>व्हाउचर तपासणी व पासिंग मोड (Checker Passing Mode)</span>
                                <span className="bg-amber-900/50 text-[10px] px-2 py-0.5 rounded-full font-mono font-bold">
                                    फक्त वाचन (Read-Only)
                                </span>
                            </div>
                            <div className="text-[11px] text-amber-100 flex flex-wrap items-center gap-3 mt-0.5">
                                <span>व्हाउचर क्र: <strong className="font-mono text-white">{passingVoucher?.voucherNo || `Voucher #${voucherIdFromUrl}`}</strong></span>
                                {passingVoucher?.scrollNo && <span>स्क्रोल क्र: <strong className="font-mono text-white">{passingVoucher.scrollNo}</strong></span>}
                                {passingVoucher?.createdByUser?.username && (
                                    <span>नोंद करणारा (Maker): <strong className="text-white">{passingVoucher.createdByUser.username}</strong></span>
                                )}
                                <span>निव्वळ वाटप रक्कम: <strong className="font-mono text-white">₹{(formData.netAmountPaid || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></span>
                            </div>
                            <div className="text-[10.5px] text-amber-100 font-medium mt-0.5">
                                कोर बँकिंग नियंत्रण: ही नोंद केवळ तपासणी व मंजुरीसाठी उघडली आहे. यात बदल किंवा डिलीट करता येणार नाही.
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => onNavigate ? onNavigate('voucher-posting') : window.location.href = '/voucher/passing'}
                            className="bg-white/20 hover:bg-white/30 text-white text-[11px] font-bold px-2.5 py-1 rounded shadow-2xs transition-colors flex items-center gap-1 cursor-pointer"
                        >
                            <span>↩️ मागे जा (Back to Queue)</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setRejectModalOpen(true)}
                            disabled={passingActionLoading}
                            className="bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold px-2.5 py-1 rounded shadow-2xs transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>व्हाउचर रिजेक्ट करा</span>
                        </button>
                        <button
                            type="button"
                            onClick={handlePassVoucher}
                            disabled={passingActionLoading}
                            className="bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold px-3 py-1 rounded shadow-2xs transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{passingActionLoading ? 'पास होत आहे...' : 'व्हाउचर पास करा (Approve)'}</span>
                        </button>
                    </div>
                </div>
            )}
            
            {/* ========================================================================= */}
            {/* TOP ERP HEADER CARD (Matching LoanApplicationMaster.tsx)                   */}
            {/* ========================================================================= */}
            <div className="bg-white p-3 sm:p-4 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary flex flex-col md:flex-row items-start md:items-center justify-between gap-3 mb-3">
                <div className="flex items-center gap-3">
                    <div className="p-2 bg-primary/10 text-primary border border-primary/20 rounded shrink-0">
                        <Banknote className="w-6 h-6" />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h1 className="text-base sm:text-lg font-bold text-gray-900 tracking-tight">
                                कर्ज वितरण / वाटप (Loan Disbursement Master)
                            </h1>
                            <span className="bg-primary text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-2xs">
                                CBS Core
                            </span>
                        </div>
                        <p className="text-xs text-gray-500 font-medium mt-0.5">
                            मंजूर कर्ज अर्जावरून कर्ज वाटप (Single & Multi-Tranche), कपाती (Deductions) व व्हाऊचर ऑटो-जनरेशन
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end">
                    <button
                        type="button"
                        onClick={handleResetForm}
                        className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1.5 transition-all"
                    >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>+ नवीन वाटप</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowListModal(true)}
                        className="px-3.5 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
                        title="सर्व नोंदवलेली कर्ज वाटप यादी पॉप-अप मध्ये पहा"
                    >
                        <Layers className="w-4 h-4" />
                        <span>📋 नोंदवलेले वाटप पहा</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            fetchDropdowns(selectedBranchId);
                            if (sourceType === 'ExistingAccount' || trancheLoadedForBranchId !== null) {
                                fetchPendingTrancheAccounts(selectedBranchId, true);
                            }
                        }}
                        className="p-1.5 bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-300 rounded-sm cursor-pointer transition"
                        title="रिफ्रेश करा"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${(loading || loadingTrancheAccounts) ? "animate-spin" : ""}`} />
                    </button>
                </div>
            </div>

            {/* Success Notification Banner */}
            {successMessage && (
                <div className="bg-emerald-50 border-l-4 border-emerald-500 p-3 rounded-sm shadow-xs flex items-center justify-between gap-2 mb-3 animate-in fade-in">
                    <div className="flex items-center gap-2 text-emerald-800 text-xs font-bold">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                        <span>{successMessage}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setSuccessMessage('')}
                        className="text-emerald-700 hover:text-emerald-950 font-bold text-xs p-1 cursor-pointer"
                    >
                        ✕
                    </button>
                </div>
            )}

            {lastDisbursedGoldLoan && (
                <div className="bg-amber-50 border border-amber-300 border-l-4 border-l-amber-600 p-3 rounded-sm shadow-xs flex flex-wrap items-center justify-between gap-2.5 mb-3">
                    <div className="text-xs text-amber-950">
                        <span className="font-bold">🏅 सोने तारण कस्टडी ट्रॅकिंग:</span>{' '}
                        कर्ज खाते <b className="font-mono">{lastDisbursedGoldLoan.loanAccountNo}</b> साठी पाकीट क्र.{' '}
                        <b className="font-mono">{lastDisbursedGoldLoan.goldPacketNumber || 'PKT'}</b> शाखेच्या तिजोरीत नोंदवले आहे. लॉकर / बँक लॉकर ठिकाण नोंदवण्यासाठी पुढे जा.
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => {
                                sessionStorage.setItem('cbs_target_collateral_loan_id', String(lastDisbursedGoldLoan.loanAccountID));
                                if (onNavigate) onNavigate('loan-documents', { loanAccountId: lastDisbursedGoldLoan.loanAccountID });
                                else window.location.href = `/?tab=loan-documents&loanAccountId=${lastDisbursedGoldLoan.loanAccountID}`;
                            }}
                            className="px-3 py-1.5 rounded-sm bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-2xs cursor-pointer"
                        >
                            🏅 दागिन्यांचे पाकीट व लॉकर ठिकाण नोंदवा →
                        </button>
                        <button
                            type="button"
                            onClick={() => setLastDisbursedGoldLoan(null)}
                            className="text-amber-800 hover:text-amber-950 text-xs font-bold px-1.5 cursor-pointer"
                        >
                            ✕
                        </button>
                    </div>
                </div>
            )}

            {/* Error Notification Banner */}
            {errorMessage && (
                <div className="bg-rose-50 border-l-4 border-rose-500 p-3 rounded-sm shadow-xs flex items-center justify-between gap-2 mb-3 animate-in fade-in">
                    <div className="flex items-center gap-2 text-rose-800 text-xs font-bold">
                        <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                        <div>
                            <span className="block font-black text-rose-900">त्रुटी (Error):</span>
                            <span>{errorMessage}</span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => setErrorMessage('')}
                        className="text-rose-700 hover:text-rose-950 font-bold text-xs p-1 cursor-pointer"
                    >
                        ✕
                    </button>
                </div>
            )}

            {/* ========================================================================= */}
            {/* MAIN WORKSPACE: 2-COLUMN BALANCED FORM LAYOUT                             */}
            {/* ========================================================================= */}
            <div className="w-full bg-white p-2.5 sm:p-3 rounded-sm shadow-xs border border-gray-200">
                <form onSubmit={handleSubmit} className="space-y-3">
                    <fieldset disabled={isPassingMode} className="contents space-y-3">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
                        
                        {/* ===================================================================== */}
                        {/* LEFT COLUMN: CARDS 1 & 2 (SOURCE, ACCOUNT & DISBURSEMENT LIMITS)       */}
                        {/* ===================================================================== */}
                        <div className="space-y-3">
                            
                            {/* Card 1: कर्ज स्त्रोत व खाते निवड */}
                            <div className="bg-white p-2.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2 shadow-2xs">
                                <div className="flex items-center justify-between border-b border-gray-200 pb-1 h-[24px]">
                                    <div className="flex items-center gap-1.5">
                                        <UserCheck className="w-3.5 h-3.5 text-primary" />
                                        <h2 className="text-xs font-bold text-primary">१. कर्ज स्त्रोत व खाते निवड (Loan Source & Account)</h2>
                                    </div>
                                    {alreadyDisbursedAmount > 0 && (
                                        <span className="text-[9.5px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.2 rounded-full font-mono">
                                            टप्पा क्र. {currentTrancheNo} वाटप (Multi-Tranche)
                                        </span>
                                    )}
                                </div>

                                {/* Row 1: Date & Branch (Option B: 2-column layout) */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-2">
                                    <div>
                                        <div className="flex items-center justify-between !mb-0.5">
                                            <label className={labelClass}>वितरण दिनांक (Date) <span className="text-red-500">*</span></label>
                                            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200">
                                                <Lock size={9} /> लॉक
                                            </span>
                                        </div>
                                        <CbsDateInput 
                                            name="disbursementDate" 
                                            value={formData.disbursementDate || activeBusinessDate} 
                                            onChange={(e) => {
                                                const newDate = e.target.value;
                                                setFormData(p => ({ ...p, disbursementDate: newDate }));
                                                setNewAccountData(a => ({ ...a, openingDate: newDate }));
                                            }} 
                                            required 
                                            disabled
                                            readOnly
                                            className={`${inputClass} bg-slate-100 cursor-not-allowed select-none font-semibold text-slate-800`} 
                                        />
                                    </div>

                                    <div>
                                        <label className={labelClass}>शाखा (Branch) <span className="text-red-500">*</span></label>
                                        <select 
                                            value={selectedBranchId} 
                                            onChange={(e) => {
                                                const newBid = parseInt(e.target.value, 10);
                                                setSelectedBranchId(newBid);
                                                setTrancheLoadedForBranchId(null);
                                                fetchDropdowns(newBid);
                                                if (sourceType === 'ExistingAccount') {
                                                    fetchPendingTrancheAccounts(newBid, true);
                                                }
                                                if (sourceType === 'Application' || sourceType === 'Draft') {
                                                    fetchNextLoanAccountNo(newBid, newAccountData.loanRateID);
                                                }
                                            }} 
                                            disabled={sourceType === 'ExistingAccount' || !isHeadOfficeUser(user)}
                                            className={inputClass}
                                        >
                                            {branches.map(b => (
                                                <option key={b.branchID} value={b.branchID}>{b.branchName}</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>

                                {/* Row 2: Account or Application Search Selector with Tranche Checkbox */}
                                <div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                                        <label className={labelClass}>
                                            {sourceType === 'ExistingAccount' 
                                                ? 'विद्यमान कर्ज खाते निवडा (पुढील टप्पा वाटप) ' 
                                                : (sourceType === 'Draft' ? 'नवीन मसुदा अर्ज ' : 'मंजूर कर्ज अर्ज निवडा ')}
                                            <span className="text-red-500">*</span>
                                        </label>

                                        {!editingId && !draftApplication && (
                                            <label className="flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-semibold text-gray-700 hover:text-primary transition">
                                                <input 
                                                    type="checkbox"
                                                    checked={sourceType === 'ExistingAccount'}
                                                    onChange={(e) => {
                                                        const isExisting = e.target.checked;
                                                        setSourceType(isExisting ? 'ExistingAccount' : 'Application');
                                                        setSelectedSourceId('');
                                                        setAlreadyDisbursedAmount(0);
                                                        setPendingSanctionedLimit(0);
                                                        setCurrentTrancheNo(1);
                                                        if (isExisting) {
                                                            fetchPendingTrancheAccounts(selectedBranchId);
                                                        }
                                                    }}
                                                    className="rounded-sm border-gray-300 text-primary focus:ring-primary w-3.5 h-3.5 cursor-pointer"
                                                />
                                                <span className={sourceType === 'ExistingAccount' ? 'font-bold text-primary' : 'text-gray-600'}>
                                                    विद्यमान खात्यात पुढील टप्पा वाटप (Subsequent Tranche)
                                                </span>
                                            </label>
                                        )}
                                    </div>
                                    {sourceType === 'Draft' ? (
                                        <div className="flex gap-1.5 items-center">
                                            <input 
                                                type="text" 
                                                value={draftApplication ? `मंजूर अर्ज: ${draftApplication.applicationNo || ''} ${draftApplication.resolutionNo ? `(ठराव: ${draftApplication.resolutionNo})` : ''} — मंजूर: ₹${resolveAppSanctionedAmount(draftApplication).toLocaleString('en-IN')}` : 'कोणताही मंजूर अर्ज निवडलेला नाही'} 
                                                readOnly 
                                                className={`${inputClass} bg-emerald-50/60 border-emerald-300 font-bold text-emerald-950`} 
                                            />
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSourceType('Application');
                                                    fetchDropdowns(selectedBranchId);
                                                }}
                                                className="px-2.5 h-[30px] bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-sm text-[10px] font-bold text-slate-700 shrink-0 cursor-pointer"
                                                title="इतर मंजूर अर्ज निवडा"
                                            >
                                                यादीतून निवडा
                                            </button>
                                        </div>
                                    ) : (
                                        <SearchableSelect 
                                            options={sourceType === 'Application' ? applicationSelectOptions : existingAccountSelectOptions}
                                            value={selectedSourceId.toString()} 
                                            onChange={handleSourceSelection} 
                                            placeholder={
                                                sourceType === 'ExistingAccount' && loadingTrancheAccounts
                                                    ? '⏳ पुढील टप्पा पात्र खाती लोड होत आहेत...'
                                                    : (sourceType === 'ExistingAccount'
                                                        ? (existingAccountSelectOptions.length === 0 && trancheLoadedForBranchId !== null
                                                            ? '-- या शाखेत पुढील टप्पा बाकी असलेले खाते नाही --'
                                                            : '-- विद्यमान कर्ज खाते निवडा (पुढील टप्पा) --')
                                                        : '-- मंजूर कर्ज अर्ज निवडा --')
                                            }
                                            className={`${inputClass} flex justify-between items-center text-left cursor-pointer`}
                                        />
                                    )}
                                </div>

                                {/* Selected Member Profile Ribbon (Compact & Informative) */}
                                {selectedSourceId ? (
                                    <div className="p-2 bg-primary/5 border border-primary/20 rounded text-[10px] space-y-1 text-gray-800 font-medium shadow-2xs">
                                        <div className="flex flex-wrap justify-between items-center gap-1 border-b border-primary/10 pb-1">
                                            <span><b>CIF No:</b> <span className="font-mono">{selectedCif || '-'}</span></span>
                                            <span className="flex items-center gap-1">
                                                <b>खाते / अर्ज क्र.:</b> 
                                                <span className="font-mono font-bold text-gray-900">{selectedAccountNo}</span>
                                                {selectedLegacyLoanNo && (
                                                    <span className="bg-purple-100 text-purple-950 border border-purple-300 px-1.5 py-0.2 rounded font-mono font-bold text-[9.5px]">
                                                        🏷️ जुने कर्ज: {selectedLegacyLoanNo}
                                                    </span>
                                                )}
                                            </span>
                                            <span><b>कर्ज योजना:</b> <span className="font-bold text-primary">{selectedLoanType}</span></span>
                                        </div>
                                        <div className="text-center pt-0.5 text-xs font-bold text-gray-900">
                                            <span className="text-gray-600 font-medium">कर्जदार सभासद नाव: </span>
                                            <span className="text-primary font-black text-xs">
                                                {selectedName}
                                            </span>
                                        </div>
                                        <div className="flex flex-wrap justify-between items-center gap-1 border-t border-primary/10 pt-1 text-[10px] text-gray-600">
                                            <span><b>जामीनदार १:</b> {selectedGuarantor1}</span>
                                            <span><b>जामीनदार २:</b> {selectedGuarantor2}</span>
                                            <span><b>तारण:</b> {selectedSecurity}</span>
                                        </div>
                                        {selectedLoanType.includes('विनातारणी') && (!selectedGuarantor1 || selectedGuarantor1 === '-') && (!selectedGuarantor2 || selectedGuarantor2 === '-') && (
                                            <div className="mt-1 px-2 py-1 bg-amber-50 border border-amber-300 rounded text-[10px] text-amber-900 flex items-center gap-1.5">
                                                <span className="shrink-0 text-amber-600 font-bold">⚠️</span>
                                                <span><b>सूचना:</b> ही विनातारणी (Unsecured) कर्ज योजना आहे, परंतु या अर्जात दोन्ही जामीनदार नोंदवलेले नाहीत.</span>
                                            </div>
                                        )}
                                    </div>
                                ) : null}

                                {/* Account Number & Legacy Number Row for New Loan Account */}
                                {(sourceType === 'Application' || sourceType === 'Draft') && !newAccountData.loanAccountID && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2 bg-amber-50/60 border border-amber-200 rounded">
                                        <div>
                                            <div className="flex items-center justify-between mb-0.5">
                                                <label className="text-[11px] font-bold text-[#4A1410] flex items-center gap-1">
                                                    नवीन कर्ज खाते क्र. (Loan A/c No) *
                                                </label>
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-[9.5px] font-bold px-1.5 py-0.2 rounded border bg-emerald-100 text-emerald-800 border-emerald-300">
                                                        ⚡ सिस्टीम जनरेटेड
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => fetchNextLoanAccountNo(selectedBranchId, newAccountData.loanRateID, { excludeAppId: newAccountData.loanApplicationID || undefined })}
                                                        title="नवीन खाते क्रमांक रिफ्रेश करा"
                                                        className="text-[9.5px] text-[#9A3412] hover:text-[#5A1A14] font-bold underline cursor-pointer"
                                                    >
                                                        ↺ रिफ्रेश
                                                    </button>
                                                </div>
                                            </div>
                                            <input 
                                                type="text"
                                                value={autoLoanAccountNo || newAccountData.loanAccountNo || 'क्रमांक लोड होत आहे...'}
                                                readOnly
                                                placeholder="उदा. 001-201-0000001-4"
                                                className="w-full text-[11px] border border-gray-300 bg-slate-100 rounded-sm px-2.5 py-1 font-mono font-bold text-primary select-all cursor-not-allowed h-[30px]"
                                            />
                                        </div>

                                        <div>
                                            <div className="flex items-center justify-between mb-0.5">
                                                <label className="text-[11px] font-bold text-gray-700">
                                                    जुना कर्ज खाते क्र. (Old/Legacy Loan No)
                                                </label>
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-[9.5px] font-bold px-1.5 py-0.2 rounded border bg-amber-100 text-amber-900 border-amber-300">
                                                        ⚡ स्वयं-सुचवलेला (Auto)
                                                    </span>
                                                    <span className="text-[9.5px] text-gray-500 font-medium">बदल करता येईल</span>
                                                </div>
                                            </div>
                                            <input 
                                                type="text"
                                                value={legacyLoanAccountNo}
                                                onChange={(e) => setLegacyLoanAccountNo(e.target.value)}
                                                placeholder="उदा. 151"
                                                className={`w-full text-[11px] border rounded-sm px-2 py-1 font-mono font-bold text-gray-900 focus:ring-1 focus:ring-primary h-[30px] ${
                                                    duplicateLegacyAccount 
                                                        ? 'border-red-500 bg-red-50 text-red-950 ring-1 ring-red-500' 
                                                        : 'border-amber-300 bg-amber-50/40 text-amber-950'
                                                }`}
                                            />
                                            {duplicateLegacyAccount && (
                                                <p className="text-[10px] text-red-600 font-bold mt-1 leading-tight flex items-start gap-1">
                                                    <span>⚠️</span>
                                                    <span>
                                                        हा जुना क्र. '{duplicateLegacyAccount.legacyAccountNumber}' या योजनेत आधीच खाते {duplicateLegacyAccount.loanAccountNo} {duplicateLegacyAccount.customerName ? `(${duplicateLegacyAccount.customerName})` : (duplicateLegacyAccount.customer ? `(${duplicateLegacyAccount.customer.firstName || ''} ${duplicateLegacyAccount.customer.lastName || ''})` : '')} साठी नोंदवला आहे!
                                                    </span>
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Card 2: कर्ज वाटप मर्यादा व रक्कम */}
                            <div className="bg-white p-2.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2 shadow-2xs">
                                <div className="flex items-center justify-between gap-1.5 border-b border-gray-200 pb-1 h-[24px]">
                                    <div className="flex items-center gap-1.5">
                                        <Percent className="w-3.5 h-3.5 text-primary" />
                                        <h2 className="text-xs font-bold text-primary">२. कर्ज वाटप मर्यादा व रक्कम (Disbursement Limits & Tranches)</h2>
                                    </div>
                                    {isSelectedRevolving && (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 text-[9.5px] font-bold">
                                            🔄 रिव्हॉल्व्हिंग मर्यादा (पुन्हा उचल)
                                        </span>
                                    )}
                                </div>

                                {/* 4-Col Quick Stats Grid */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                    <div className="bg-slate-50 p-1.5 rounded border border-slate-200">
                                        <div className="text-[9.5px] font-bold text-gray-500 uppercase">मंजूर मर्यादा</div>
                                        <div className="text-xs font-bold text-gray-800 font-mono mt-0.5">
                                            ₹{(formData.sanctionedAmount || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                        </div>
                                    </div>

                                    <div className="bg-amber-50 p-1.5 rounded border border-amber-200">
                                        <div className="text-[9.5px] font-bold text-amber-800 uppercase">
                                            {isSelectedRevolving ? 'सध्याची मुद्दल बाकी' : 'यापूर्वीचे वाटप'}
                                        </div>
                                        <div className="text-xs font-bold text-amber-900 font-mono mt-0.5">
                                            ₹{alreadyDisbursedAmount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                        </div>
                                    </div>

                                    <div className="bg-amber-50 p-1.5 rounded border border-amber-300">
                                        <div className="text-[9.5px] font-bold text-[#5A1A14] uppercase">
                                            {isSelectedRevolving ? 'पुन्हा उचल मर्यादा' : 'शिल्लक मंजुरी मर्यादा'}
                                        </div>
                                        <div className="text-xs font-black text-[#5A1A14] font-mono mt-0.5">
                                            ₹{pendingSanctionedLimit.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                        </div>
                                    </div>

                                    <div className={`p-1.5 rounded border ${isExceedingPendingLimit ? 'bg-red-50 border-red-400' : 'bg-emerald-50 border-emerald-300'}`}>
                                        <label className="text-[9.5px] font-bold text-emerald-900 uppercase block mb-0.5">सध्याचे वाटप <span className="text-red-500">*</span></label>
                                        <input 
                                            type="number" 
                                            name="disbursementAmount" 
                                            value={formData.disbursementAmount || ''} 
                                            max={pendingSanctionedLimit > 0 ? pendingSanctionedLimit : (formData.sanctionedAmount || 0)}
                                            onChange={(e) => {
                                                const val = e.target.value === '' ? 0 : parseFloat(e.target.value) || 0;
                                                setFormData(p => ({ ...p, disbursementAmount: val }));
                                            }}
                                            onFocus={(e) => e.target.select()} 
                                            required 
                                            min="1" 
                                            className={`w-full text-xs font-black font-mono px-2 py-0.5 rounded border focus:outline-none h-[26px] ${
                                                isExceedingPendingLimit 
                                                    ? 'border-red-500 bg-white text-red-700 ring-2 ring-red-300' 
                                                    : 'border-emerald-500 bg-white text-emerald-900'
                                            }`} 
                                        />
                                    </div>
                                </div>

                                {isExceedingPendingLimit && (
                                    <div className="p-1.5 bg-rose-50 border border-rose-300 text-rose-800 rounded font-bold text-[10.5px] flex items-center gap-1.5">
                                        <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                                        <span>वाटप रक्कम (₹{(formData.disbursementAmount || 0).toLocaleString('en-IN')}) ही शिल्लक मंजूर मर्यादेपेक्षा (₹{pendingSanctionedLimit.toLocaleString('en-IN')}) जास्त असू शकत नाही!</span>
                                    </div>
                                )}

                                {/* Multi-Tranche Progress Bar */}
                                {formData.sanctionedAmount ? (
                                    <div className="p-2 bg-gray-50 rounded border border-gray-200 text-[10.5px]">
                                        <div className="flex justify-between items-center text-gray-600 font-bold mb-1">
                                            <span>कर्ज वाटप प्रगती (Disbursement Progress)</span>
                                            <span className="font-mono font-bold text-primary">
                                                {Math.min(100, Math.round(((alreadyDisbursedAmount + (formData.disbursementAmount || 0)) / (formData.sanctionedAmount || 1)) * 100))}%
                                            </span>
                                        </div>
                                        <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden flex">
                                            <div 
                                                className="bg-amber-500 h-full transition-all duration-300"
                                                style={{ width: `${Math.min(100, ((alreadyDisbursedAmount) / (formData.sanctionedAmount || 1)) * 100)}%` }}
                                                title={`मागील वाटप: ₹${alreadyDisbursedAmount}`}
                                            />
                                            <div 
                                                className="bg-emerald-500 h-full transition-all duration-300"
                                                style={{ width: `${Math.min(100, ((formData.disbursementAmount || 0) / (formData.sanctionedAmount || 1)) * 100)}%` }}
                                                title={`आजचे वाटप: ₹${formData.disbursementAmount}`}
                                            />
                                        </div>
                                        <div className="flex justify-between text-[9.5px] text-gray-500 mt-1 font-medium">
                                            <span className="flex items-center gap-1">
                                                <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> मागील वाटप
                                            </span>
                                            <span className="flex items-center gap-1">
                                                <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" /> आजचे वाटप
                                            </span>
                                            <span className="flex items-center gap-1">
                                                <span className="w-2 h-2 rounded-full bg-gray-300 inline-block" /> उर्वरित शिल्लक
                                            </span>
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        </div>

                        {/* ===================================================================== */}
                        {/* RIGHT COLUMN: CARDS 3 & 4 (DEDUCTIONS, SHARES & PAYMENT EXECUTION)    */}
                        {/* ===================================================================== */}
                        <div className="space-y-3">
                            
                            {/* Card 3: कपाती, शेअर्स व निव्वळ अदा */}
                            <div className="bg-white p-2.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2 shadow-2xs">
                                <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1 h-[24px]">
                                    <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                                    <h2 className="text-xs font-bold text-primary">३. कपाती, शेअर्स व निव्वळ अदा (Deductions & Net Payout)</h2>
                                </div>

                                {/* Deductions Quick Row */}
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                                    <div>
                                        <label className={labelClass}>शेअर्स कपात (%)</label>
                                        <input 
                                            type="number" 
                                            value={sharePercent || ''} 
                                            onChange={(e) => {
                                                setIsShareManuallyEdited(false);
                                                setSharePercent(e.target.value === '' ? 0 : parseFloat(e.target.value) || 0);
                                            }} 
                                            onFocus={(e) => e.target.select()} 
                                            step="0.01" 
                                            min="0"
                                            className={inputClass} 
                                        />
                                    </div>

                                    <div>
                                        <label className={labelClass}>एकूण कपात (Deductions ₹)</label>
                                        <div className="relative">
                                            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-red-700 font-bold text-[11px] pointer-events-none">₹</span>
                                            <input 
                                                type="number"
                                                disabled={isPassingMode}
                                                min={nonShareDeductionsAmount}
                                                step="0.01"
                                                value={isEditingTotalDeduction ? totalDeductionDraft : (totalDeductionsAmount === 0 ? '0' : String(Math.round(totalDeductionsAmount * 100) / 100))}
                                                onFocus={(e) => {
                                                    setIsEditingTotalDeduction(true);
                                                    setTotalDeductionDraft(totalDeductionsAmount > 0 ? String(Math.round(totalDeductionsAmount * 100) / 100) : '');
                                                    e.target.select();
                                                }}
                                                onChange={(e) => handleTotalDeductionsChange(e.target.value)}
                                                onBlur={() => setIsEditingTotalDeduction(false)}
                                                placeholder="0.00"
                                                title="थेट शेअर/एकूण कपात रक्कम (₹) प्रविष्ट करा — कपात यादी व निव्वळ अदा रक्कम आपोआप अपडेट होईल"
                                                className={`${inputClass} pl-5 bg-red-50/70 focus:bg-white text-red-700 font-bold font-mono border-red-300`} 
                                            />
                                        </div>
                                    </div>

                                    <div>
                                        <label className="block text-[11px] font-bold text-emerald-800 mb-1 truncate">
                                            निव्वळ अदा रक्कम (Net Paid) *
                                        </label>
                                        <input 
                                            type="text" 
                                            disabled 
                                            value={`₹${(formData.netAmountPaid || 0).toFixed(2)}`} 
                                            className={`${inputClass} bg-emerald-50 text-emerald-800 font-black font-mono text-xs border-2 border-emerald-500`} 
                                        />
                                    </div>
                                </div>

                                {/* Dynamic Deductions List */}
                                <div className="bg-slate-50/70 border border-gray-200 rounded p-2">
                                    <div className="flex justify-between items-center mb-1.5 border-b border-gray-200 pb-1">
                                        <span className="text-[11px] font-bold text-gray-800 flex items-center gap-1">
                                            <Receipt className="w-3.5 h-3.5 text-primary" />
                                            कपातींची यादी (Deductions List)
                                        </span>
                                        <button 
                                            type="button" 
                                            onClick={addDeductionRow} 
                                            className="text-primary hover:text-[#5A1A14] flex items-center gap-1 text-[10.5px] font-bold bg-white hover:bg-amber-50 border border-amber-200 px-2 py-0.5 rounded cursor-pointer transition shadow-2xs"
                                        >
                                            <Plus className="w-3 h-3" /> + कपात जोडा
                                        </button>
                                    </div>

                                    <div className="space-y-1.5 max-h-[120px] overflow-y-auto pr-0.5">
                                        {deductions.map((deduction, index) => {
                                            const currentLedger = allLedgers.find(l => l.ledgerID === deduction.ledgerID);
                                            const ledgerDisplayName = currentLedger ? `${currentLedger.ledgerID} - ${currentLedger.ledgerName}` : (deduction.ledgerName || `खाते क्र. ${deduction.ledgerID}`);
                                            const isFirstAutoDeduction = index === 0 && Number(deduction.ledgerID) > 0 && Boolean(shareCapitalLedger) && Number(deduction.ledgerID) === Number(shareCapitalLedger?.ledgerID);

                                            return (
                                                <div key={index} className="flex gap-1.5 items-center animate-fadeIn">
                                                    <div className="flex-1">
                                                        {isFirstAutoDeduction ? (
                                                            <div 
                                                                className="flex items-center justify-between px-2 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10.5px] font-bold text-slate-800 h-[30px]"
                                                                title="हे सेटिंगमधील डीफॉल्ट अनिवार्य कपात खाते आहे (Read-Only)"
                                                            >
                                                                <div className="flex items-center gap-1.5 truncate">
                                                                    <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                                                                    <span className="truncate">{ledgerDisplayName}</span>
                                                                </div>
                                                                <span className="text-[9px] bg-amber-100 text-amber-800 border border-amber-200 px-1 py-0.2 rounded font-normal shrink-0 ml-1">
                                                                    (Default)
                                                                </span>
                                                            </div>
                                                        ) : (
                                                            <SearchableSelect 
                                                                options={deductionLedgerOptions}
                                                                value={deduction.ledgerID ? deduction.ledgerID.toString() : ''}
                                                                onChange={(e: any) => handleDeductionChange(index, 'ledgerID', parseInt(e.target.value, 10))}
                                                                placeholder="-- कपात खाते निवडा --" 
                                                                className={`${inputClass} flex justify-between items-center text-left cursor-pointer`}
                                                            />
                                                        )}
                                                    </div>
                                                    <div className="w-28 shrink-0">
                                                        <input 
                                                            type="number" 
                                                            value={deduction.amount !== undefined && deduction.amount !== null ? deduction.amount : ''} 
                                                            onChange={(e) => handleDeductionChange(index, 'amount', e.target.value === '' ? 0 : parseFloat(e.target.value) || 0)}
                                                            onFocus={(e) => e.target.select()}
                                                            placeholder="रक्कम ₹" 
                                                            required 
                                                            min="0"
                                                            className={`${inputClass} text-red-600 font-bold font-mono`} 
                                                            title="कपातीची रक्कम एडिट करू शकता"
                                                        />
                                                    </div>
                                                    {isFirstAutoDeduction ? (
                                                        <button 
                                                            type="button" 
                                                            disabled
                                                            className="p-1 text-gray-300 cursor-not-allowed shrink-0"
                                                            title="डीफॉल्ट सेटिंग कपात हटवता येत नाही"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                        </button>
                                                    ) : (
                                                        <button 
                                                            type="button" 
                                                            onClick={() => removeDeductionRow(index)} 
                                                            className="p-1 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition cursor-pointer shrink-0"
                                                            title="कपात हटवा"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })}

                                        {deductions.length === 0 && (
                                            <div className="text-center text-gray-400 text-[10.5px] py-1">
                                                कोणतीही कपात जोडलेली नाही. '+ कपात जोडा' बटणावर क्लिक करा.
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Auto Share Allocation Ribbon */}
                                {(() => {
                                    const shareDeductionItem = deductions.find(d => isShareLedgerEntry(d.ledgerID, d.ledgerName));
                                    
                                    const shareAmt = shareDeductionItem ? (parseFloat(shareDeductionItem.amount as any) || 0) : 0;
                                    const activeShareFaceValue = Number(nextShareConfig.faceValue) > 0 ? Number(nextShareConfig.faceValue) : 100;
                                    const requireMultiple = Boolean(nextShareConfig.requireMultipleOfFaceValue);
                                    const qty = Math.floor(shareAmt / activeShareFaceValue);
                                    const wholeAmt = Math.round(qty * activeShareFaceValue * 100) / 100;
                                    const fractionalAmt = Math.round((shareAmt - wholeAmt) * 100) / 100;
                                    const hasFractional = fractionalAmt > 0.001 && Math.abs(fractionalAmt - activeShareFaceValue) > 0.001;
                                    const lowerMultiple = wholeAmt;
                                    const upperMultiple = Math.round((qty + 1) * activeShareFaceValue * 100) / 100;
                                    const maxDisbAmt = Number(formData.disbursementAmount) || 0;
                                    const appObj = applications.find(a => a.loanApplicationID === selectedSourceId);
                                    const accObj = accounts.find(a => a.loanAccountID === selectedSourceId);
                                    const applicantMember = appObj?.member || accObj?.member || draftApplication?.member;

                                    const applyShareAmountManual = (targetAmt: number) => {
                                        if (isPassingMode) return;
                                        const cleanAmt = Math.max(0, Math.round(targetAmt * 100) / 100);
                                        setIsShareManuallyEdited(true);
                                        setDeductions(prev => {
                                            const targetIdx = prev.findIndex(d => isShareLedgerEntry(d.ledgerID, d.ledgerName));
                                            if (targetIdx !== -1) {
                                                return prev.map((d, idx) => idx === targetIdx ? { ...d, amount: cleanAmt } : d);
                                            }
                                            if (shareCapitalLedger) {
                                                return [{ ledgerID: shareCapitalLedger.ledgerID, amount: cleanAmt, ledgerName: shareCapitalLedger.ledgerName }, ...prev];
                                            }
                                            return prev;
                                        });
                                    };

                                    const applyShareMultipleAmount = (targetAmt: number) => {
                                        if (!shareDeductionItem || isPassingMode) return;
                                        applyShareAmountManual(targetAmt);
                                    };

                                    const isShareLimitComplete = memberShareBalance >= maxShareLimit;

                                    if (shareAmt <= 0) {
                                        const isMember = Boolean(applicantMember || memberShareBalance > 0 || appObj?.customer?.memberID || accObj?.customer?.memberID);
                                        if (isMember && isShareLimitComplete) {
                                            return (
                                                <div className="p-1.5 bg-emerald-50 border border-emerald-200 rounded text-[10px] text-emerald-900 flex items-center justify-between gap-1.5">
                                                    <span className="font-bold">
                                                        ✅ शेअर मर्यादा पूर्ण
                                                    </span>
                                                    <span className="text-[9.5px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.2 rounded font-bold font-mono">
                                                        विद्यमान: ₹{memberShareBalance.toLocaleString('en-IN')}
                                                    </span>
                                                </div>
                                            );
                                        }
                                        if (isMember) {
                                            return (
                                                <div className="p-1.5 bg-amber-50 border border-amber-200 rounded text-[10px] text-[#5A1A14] flex items-center justify-between">
                                                    <span className="font-medium">
                                                        ℹ️ विद्यमान शेअर्स भांडवल: ₹{memberShareBalance.toLocaleString('en-IN')} (नवीन शेअर्स कपात शून्य).
                                                    </span>
                                                    <span className="text-[9px] bg-amber-100 text-[#7C2418] border border-amber-300 px-1 py-0.2 rounded font-semibold font-mono">
                                                        Member
                                                    </span>
                                                </div>
                                            );
                                        }
                                        return (
                                            <div className="p-1.5 bg-amber-50/80 border border-amber-200 rounded text-[10px] text-amber-900 flex items-center justify-between">
                                                <span className="font-medium">
                                                    ℹ️ शेअर्स कपात शून्य आहे (बिगर-सभासद कर्ज).
                                                </span>
                                                <span className="text-[9px] bg-amber-200/70 text-amber-900 px-1 py-0.2 rounded font-semibold font-mono">
                                                    Non-Member
                                                </span>
                                            </div>
                                        );
                                    }

                                    const certNo = qty > 0 ? (nextShareConfig.nextCertificateNo || `CERT-${new Date().getFullYear()}-00001`) : '—';
                                    const fromNo = qty > 0 ? (nextShareConfig.nextFromShareNo || 1) : '—';
                                    const toNo = qty > 0 ? ((nextShareConfig.nextFromShareNo || 1) + qty - 1) : '—';

                                    return (
                                        <div className="p-2 bg-amber-50/90 border border-amber-200 rounded text-[10.5px] shadow-2xs space-y-1.5">
                                            <div className="font-bold text-[#5A1A14] flex flex-wrap items-center justify-between gap-1 border-b border-amber-200 pb-0.5">
                                                <span className="flex items-center gap-1.5">
                                                    <Percent className="w-3 h-3 text-[#9A3412]" />
                                                    ऑटो शेअर कपात वाटप (Auto Share Allocation)
                                                    {isShareLimitComplete && (
                                                        <span className="text-[9.5px] bg-emerald-100 text-emerald-900 border border-emerald-300 px-1.5 py-0.2 rounded font-bold">
                                                            ✅ शेअर मर्यादा पूर्ण
                                                        </span>
                                                    )}
                                                </span>
                                                <span className="flex items-center gap-1.5">
                                                    {memberShareBalance > 0 && (
                                                        <span className="text-[9.5px] bg-emerald-50 text-emerald-800 border border-emerald-200 px-1.5 py-0.2 rounded font-mono font-semibold">
                                                            विद्यमान ₹{memberShareBalance.toLocaleString('en-IN')} + नवीन ₹{shareAmt.toLocaleString('en-IN')} = एकूण ₹{(memberShareBalance + shareAmt).toLocaleString('en-IN')}
                                                        </span>
                                                    )}
                                                    <span className="text-[9.5px] bg-amber-100 text-[#5A1A14] px-1.5 py-0.2 rounded font-mono font-bold">
                                                        ₹{shareAmt.toLocaleString('en-IN')}
                                                    </span>
                                                </span>
                                            </div>
                                            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 text-[9.5px]">
                                                <div className="bg-white p-1 rounded border border-amber-100">
                                                    <div className="text-gray-400">सभासद क्र.</div>
                                                    <div className="font-bold text-[#4A1410] font-mono truncate">{applicantMember?.memberCode || 'Auto'}</div>
                                                </div>
                                                <div className="bg-white p-1 rounded border border-amber-100">
                                                    <div className="text-gray-400">वर्गवारी</div>
                                                    <div className="font-bold text-emerald-800">नियमित ('अ')</div>
                                                </div>
                                                <div className="bg-white p-1 rounded border border-amber-100">
                                                    <div className="text-gray-400">शेअर्स संख्या</div>
                                                    <div className="font-bold text-emerald-700">
                                                        {qty > 0 ? `${qty} (₹${activeShareFaceValue} दर)` : `0 (अपूर्णांक)`}
                                                    </div>
                                                </div>
                                                <div className="bg-white p-1 rounded border border-amber-100">
                                                    <div className="text-gray-400">सर्टिफिकेट क्र.</div>
                                                    <div className="font-mono font-bold text-[#9A3412] truncate">{certNo}</div>
                                                </div>
                                                <div className="bg-white p-1 rounded border border-amber-100">
                                                    <div className="text-gray-400">नं. पासून</div>
                                                    <div className="font-mono font-bold text-gray-800">{fromNo}</div>
                                                </div>
                                                <div className="bg-white p-1 rounded border border-amber-100">
                                                    <div className="text-gray-400">नं. पर्यंत</div>
                                                    <div className="font-mono font-bold text-gray-800">{toNo}</div>
                                                </div>
                                            </div>

                                            {hasFractional && (
                                                <div className={`p-1.5 rounded border flex flex-wrap items-center justify-between gap-1.5 text-[10px] ${
                                                    requireMultiple
                                                        ? 'bg-rose-50 border-rose-300 text-rose-900'
                                                        : 'bg-sky-50 border-sky-200 text-sky-900'
                                                }`}>
                                                    <span className="font-semibold">
                                                        {requireMultiple
                                                            ? `⚠️ सक्रिय शेअर योजनेनुसार कपात ₹${activeShareFaceValue.toLocaleString('en-IN')} च्या पूर्ण पटीत अनिवार्य आहे (अपूर्णांक: ₹${fractionalAmt.toLocaleString('en-IN')}).`
                                                            : qty > 0
                                                                ? `ℹ️ ${qty} पूर्ण शेअर्स (₹${wholeAmt.toLocaleString('en-IN')}) + ₹${fractionalAmt.toLocaleString('en-IN')} अपूर्णांक भाग भांडवल जमा`
                                                                : `ℹ️ ₹${shareAmt.toLocaleString('en-IN')} अपूर्णांक भाग भांडवल जमा (पूर्ण शेअर प्रमाणपत्र तयार होणार नाही)`}
                                                    </span>
                                                    {!isPassingMode && (
                                                        <div className="flex items-center gap-1 flex-wrap">
                                                            <span className="text-[9.5px] opacity-80 font-medium">
                                                                ₹{activeShareFaceValue.toLocaleString('en-IN')} च्या पटीत करा:
                                                            </span>
                                                            {lowerMultiple > 0 && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => applyShareMultipleAmount(lowerMultiple)}
                                                                    className={`px-1.5 py-0.5 rounded font-mono font-bold text-[9.5px] border cursor-pointer transition-colors ${
                                                                        requireMultiple
                                                                            ? 'bg-white hover:bg-rose-100 text-rose-800 border-rose-300'
                                                                            : 'bg-white hover:bg-sky-100 text-sky-800 border-sky-300'
                                                                    }`}
                                                                >
                                                                    ₹{lowerMultiple.toLocaleString('en-IN')}
                                                                </button>
                                                            )}
                                                            {(maxDisbAmt <= 0 || upperMultiple <= maxDisbAmt) && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => applyShareMultipleAmount(upperMultiple)}
                                                                    className={`px-1.5 py-0.5 rounded font-mono font-bold text-[9.5px] border cursor-pointer transition-colors ${
                                                                        requireMultiple
                                                                            ? 'bg-white hover:bg-rose-100 text-rose-800 border-rose-300'
                                                                            : 'bg-white hover:bg-sky-100 text-sky-800 border-sky-300'
                                                                    }`}
                                                                >
                                                                    ₹{upperMultiple.toLocaleString('en-IN')}
                                                                </button>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}
                            </div>

                            {/* Card 4: पेमेंट तपशील व शेरा */}
                            <div className="bg-white p-2.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5 shadow-2xs">
                                <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1 h-[24px]">
                                    <Banknote className="w-3.5 h-3.5 text-primary shrink-0" />
                                    <h2 className="text-xs font-bold text-primary">४. पेमेंट तपशील व शेरा (Payment Execution & Remarks)</h2>
                                </div>

                                {/* Row 1: Payment Mode + Same-height Target Field (Remarks for Cash, Bank GL for Bank/Cheque, Saving A/c for Saving Transfer) */}
                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
                                    <div className={formData.paymentMode === 'Cheque' ? 'sm:col-span-4' : 'sm:col-span-5'}>
                                        <label className={labelClass}>पेमेंट पद्धत (Mode) <span className="text-red-500">*</span></label>
                                        <select 
                                            name="paymentMode" 
                                            value={formData.paymentMode} 
                                            onChange={(e) => {
                                                const nextMode = e.target.value;
                                                setFormData(p => ({
                                                    ...p,
                                                    paymentMode: nextMode,
                                                    ...(nextMode !== 'Bank' && nextMode !== 'Cheque'
                                                        ? { bankAccountLedgerID: undefined, chequeNo: '' }
                                                        : nextMode !== 'Cheque'
                                                            ? { chequeNo: '' }
                                                            : {})
                                                }));
                                            }}
                                            className={inputClass}
                                        >
                                            <option value="Cash">Cash (रोख)</option>
                                            <option value="Bank">Bank Transfer (बँक वर्ग)</option>
                                            <option value="Cheque">Cheque (धनादेश)</option>
                                            <option value="Saving Transfer">Saving Transfer (बचत खाते वर्ग)</option>
                                        </select>
                                    </div>

                                    {formData.paymentMode === 'Cash' && (
                                        <div className="sm:col-span-7">
                                            <label className={labelClass}>शेरा / टिप (Remarks)</label>
                                            <input 
                                                type="text" 
                                                value={formData.remarks || ''} 
                                                onChange={(e) => setFormData(p => ({ ...p, remarks: e.target.value }))} 
                                                placeholder="कर्ज वाटपाबाबत विशेष शेरा..." 
                                                className={inputClass} 
                                            />
                                        </div>
                                    )}

                                    {(formData.paymentMode === 'Bank' || formData.paymentMode === 'Cheque') && (
                                        <div className={formData.paymentMode === 'Cheque' ? 'sm:col-span-5' : 'sm:col-span-7'}>
                                            <label className={labelClass}>
                                                बँक जी.एल. खाते (Bank GL Account) <span className="text-red-500">*</span>
                                            </label>
                                            <BankLedgerSelect
                                                name="bankAccountLedgerID"
                                                ledgers={allLedgers}
                                                value={formData.bankAccountLedgerID}
                                                onChange={(id) => setFormData(prev => ({ ...prev, bankAccountLedgerID: id > 0 ? id : undefined }))}
                                                disabled={isPassingMode}
                                                hideLabel
                                                className={`${inputClass} flex justify-between items-center text-left cursor-pointer`}
                                            />
                                        </div>
                                    )}

                                    {formData.paymentMode === 'Cheque' && (
                                        <div className="sm:col-span-3">
                                            <label className={labelClass}>चेक नंबर (Cheque No)</label>
                                            <input 
                                                type="text" 
                                                name="chequeNo" 
                                                value={formData.chequeNo || ''} 
                                                onChange={(e) => setFormData(p => ({ ...p, chequeNo: e.target.value }))} 
                                                placeholder="उदा. 123456"
                                                className={`${inputClass} font-mono`} 
                                            />
                                        </div>
                                    )}

                                    {formData.paymentMode === 'Saving Transfer' && (
                                        <div className="sm:col-span-7">
                                            <label className={labelClass}>
                                                बचत खाते क्र. (Saving A/c) <span className="text-red-500">*</span>
                                            </label>
                                            <SearchableSelect 
                                                name="transferToSavingAccountNo" 
                                                value={formData.transferToSavingAccountNo || ''} 
                                                onChange={(e: any) => setFormData(p => ({ ...p, transferToSavingAccountNo: e.target.value }))} 
                                                options={savingAccountOptions}
                                                placeholder="नवीन क्र., जुना क्र. किंवा नावाने शोधा..."
                                                className={`${inputClass} flex justify-between items-center text-left cursor-pointer`}
                                            />
                                        </div>
                                    )}
                                </div>

                                {/* Row 2: Full-width compact Cash Ledger Reflect strip (Cash) or Selected Saving Info + Remarks (Bank/Cheque/Saving) */}
                                {formData.paymentMode === 'Cash' && (
                                    <CashLedgerReflectBadge 
                                        transactionType="Disbursement" 
                                        customTitle="कर्ज वितरण रोख खाते"
                                        compact
                                    />
                                )}

                                {formData.paymentMode === 'Saving Transfer' && (() => {
                                    if (!formData.transferToSavingAccountNo) return null;
                                    const selectedSaving = savingAccounts.find(s => s.accountNo === formData.transferToSavingAccountNo);
                                    if (!selectedSaving) return null;
                                    const oldAcc = (selectedSaving.oldAccountNo || selectedSaving.legacyAccountNumber || selectedSaving.previousAccountNo || '').toString().trim();
                                    const custName = (selectedSaving.customerName || selectedSaving.customerNameEng || selectedSaving.memberName || 'खातेदार').trim();
                                    const balance = (Number(selectedSaving.currentBalance) || 0).toLocaleString('en-IN');
                                    return (
                                        <div className="text-[11px] bg-emerald-50 text-emerald-900 border border-emerald-300 rounded px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 shadow-2xs animate-in fade-in duration-150">
                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                                                <span>✅</span>
                                                <strong className="truncate">{custName}</strong>
                                                <span className="text-emerald-800">| खा. क्र.: <strong className="font-mono">{selectedSaving.accountNo}</strong></span>
                                                {oldAcc && (
                                                    <span className="bg-amber-100 text-amber-900 font-bold px-1.5 py-0.2 rounded font-mono border border-amber-300">
                                                        जुना क्र.: {oldAcc}
                                                    </span>
                                                )}
                                            </div>
                                            <span className="font-mono text-emerald-800 font-bold whitespace-nowrap">
                                                शिल्लक: ₹{balance}
                                            </span>
                                        </div>
                                    );
                                })()}

                                {formData.paymentMode !== 'Cash' && (
                                    <div>
                                        <label className={labelClass}>शेरा / टिप (Remarks)</label>
                                        <input 
                                            type="text" 
                                            value={formData.remarks || ''} 
                                            onChange={(e) => setFormData(p => ({ ...p, remarks: e.target.value }))} 
                                            placeholder="कर्ज वाटपाबाबत विशेष शेरा..." 
                                            className={inputClass} 
                                        />
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                    </fieldset>

                    {/* Bottom Error Banner right above Submit Button */}
                    {errorMessage && (
                        <div className="mb-2 p-2.5 bg-rose-50 border-2 border-rose-400 text-rose-900 rounded-sm flex items-center justify-between gap-2 shadow-xs animate-in fade-in">
                            <div className="flex items-center gap-2 text-xs font-bold">
                                <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
                                <div>
                                    <span className="font-black text-rose-950 block">वाटप त्रुटी (Disbursement Error):</span>
                                    <span>{errorMessage}</span>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setErrorMessage('')}
                                className="text-rose-700 hover:text-rose-950 font-bold text-xs p-1 cursor-pointer"
                            >
                                ✕
                            </button>
                        </div>
                    )}

                    {/* Form Action Buttons Bar (Full Width) */}
                    <div className="pt-2 flex flex-wrap justify-between items-center gap-2 border-t border-gray-200 bg-slate-50/70 -mx-2.5 sm:-mx-3 -mb-2.5 sm:-mb-3 p-2 rounded-b-sm">
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setShowListModal(true)}
                                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1.5 transition-all"
                            >
                                <Layers className="w-3.5 h-3.5 text-slate-600" />
                                <span>कर्ज वाटप यादी</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => {
                                    calculateSchedule();
                                    setShowSchedule(true);
                                }}
                                className="px-3 py-1.5 font-bold rounded-sm text-xs border cursor-pointer shadow-2xs flex items-center gap-1.5 transition-all bg-white hover:bg-slate-100 text-primary border-primary/30"
                                title="हप्ता वेळापत्रक व गोषवारा पहा"
                            >
                                <Calculator className="w-3.5 h-3.5 text-primary" />
                                <span>📊 वेळापत्रक व गोषवारा</span>
                            </button>
                        </div>

                        <div className="flex items-center gap-2">
                            {isPassingMode ? (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => onNavigate ? onNavigate('voucher-posting') : window.location.href = '/voucher/passing'}
                                        className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1.5 transition-all"
                                    >
                                        <RotateCcw className="w-3.5 h-3.5 text-slate-600" />
                                        <span>पासिंग यादीवर परत जा (Back)</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setRejectModalOpen(true)}
                                        disabled={passingActionLoading}
                                        className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all"
                                    >
                                        <Trash2 className="w-4 h-4" />
                                        <span>व्हाउचर रिजेक्ट करा (Reject)</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handlePassVoucher}
                                        disabled={passingActionLoading}
                                        className="px-6 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all"
                                    >
                                        <CheckCircle2 className="w-4 h-4" />
                                        <span>{passingActionLoading ? 'पास होत आहे...' : 'कर्ज वितरण व्हाउचर पास करा (Approve & Pass)'}</span>
                                    </button>
                                </>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        onClick={handleResetForm}
                                        className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1.5 transition-all"
                                    >
                                        <RotateCcw className="w-3.5 h-3.5 text-slate-600" />
                                        <span>{editingId ? 'संपादन रद्द करा' : 'नवीन फॉर्म (Reset)'}</span>
                                    </button>

                                    <button
                                        type="submit"
                                        disabled={isSaving || isExceedingPendingLimit}
                                        className={`px-6 py-1.5 ${
                                            editingId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:opacity-90'
                                        } text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all`}
                                    >
                                        <Save className="w-4 h-4" />
                                        <span>
                                            {isSaving
                                                ? 'जतन होत आहे...'
                                                : editingId
                                                ? 'बदल सेव्ह करा (Update)'
                                                : `वितरण सेव्ह करा (${alreadyDisbursedAmount > 0 ? `टप्पा ${currentTrancheNo}` : 'Save & Disburse'})`}
                                        </span>
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </form>
            </div>

            {/* ========================================================================= */}
            {/* ULTRA-REFINED NAJUK GLASSMORPHISM POPUP MODAL: SCHEDULE & SUMMARY         */}
            {/* ========================================================================= */}
            {showSchedule && (
                <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-2 sm:p-3 animate-in fade-in duration-150">
                    {/* Frosted Glass Backdrop */}
                    <div 
                        className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs transition-opacity cursor-pointer" 
                        onClick={() => setShowSchedule(false)} 
                    />
                    
                    {/* Compact Delicate Modal Box */}
                    <div className="relative w-full max-w-2xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-2xl rounded-xl ring-1 ring-black/5 flex flex-col z-10 animate-in zoom-in-95 duration-150 overflow-hidden max-h-[88vh]">
                        
                        {/* 1. Delicate Header (Slim & Crisp with Tab Switcher) */}
                        <div className="px-3.5 py-2 bg-gradient-to-r from-emerald-800 via-primary to-teal-800 text-white flex items-center justify-between shadow-2xs shrink-0">
                            <div className="flex items-center gap-2 min-w-0">
                                <div className="w-6 h-6 rounded bg-white/20 flex items-center justify-center text-white shrink-0">
                                    <Calendar className="w-3.5 h-3.5" />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                        <h3 className="text-xs font-bold text-white tracking-wide truncate">
                                            कर्ज वाटप गोषवारा व हप्ता पत्रक
                                        </h3>
                                        {selectedAccountNo && (
                                            <span className="text-[9.5px] font-mono bg-white/20 px-1.5 py-0.2 rounded text-emerald-100 shrink-0">
                                                {selectedAccountNo}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-[10px] text-emerald-100/90 truncate">
                                        {selectedName ? `${selectedName} • ${selectedLoanType}` : (selectedLoanType || 'थेट कर्ज वाटप व हप्ता गणना')}
                                    </p>
                                </div>
                            </div>

                            {/* Tab Switcher Pills */}
                            <div className="flex items-center gap-1.5 shrink-0 ml-2">
                                <button
                                    type="button"
                                    onClick={() => setScheduleTab('summary')}
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                        scheduleTab === 'summary' 
                                            ? 'bg-white text-emerald-900 shadow-2xs' 
                                            : 'bg-white/15 text-white hover:bg-white/25'
                                    }`}
                                >
                                    📋 गोषवारा
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setScheduleTab('schedule');
                                        if (scheduleData.length === 0) calculateSchedule();
                                    }}
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                        scheduleTab === 'schedule' 
                                            ? 'bg-white text-emerald-900 shadow-2xs' 
                                            : 'bg-white/15 text-white hover:bg-white/25'
                                    }`}
                                >
                                    📊 वेळापत्रक {scheduleData.length > 0 ? `(${scheduleData.length})` : ''}
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setShowSchedule(false)}
                                    className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/25 text-white flex items-center justify-center transition-all cursor-pointer ml-1"
                                    title="बंद करा (Close)"
                                >
                                    <X size={14} />
                                </button>
                            </div>
                        </div>

                        {/* 2. Micro Metrics Strip (Super Compact) */}
                        <div className="px-3.5 pt-2 pb-1.5 bg-slate-50/70 border-b border-slate-200 shrink-0">
                            <div className="grid grid-cols-4 gap-1.5 bg-white p-1.5 rounded-lg border border-slate-200/90 shadow-2xs text-[11px]">
                                <div className="px-1.5 py-0.5 border-r border-slate-100">
                                    <span className="text-[9.5px] text-slate-400 block leading-tight">मंजूर मर्यादा</span>
                                    <span className="font-bold text-slate-800 font-mono text-[11.5px] leading-tight">
                                        ₹{(formData.sanctionedAmount || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                    </span>
                                </div>
                                <div className="px-1.5 py-0.5 border-r border-slate-100">
                                    <span className="text-[9.5px] text-amber-600 block leading-tight">यापूर्वीचे वाटप</span>
                                    <span className="font-bold text-amber-700 font-mono text-[11.5px] leading-tight">
                                        ₹{alreadyDisbursedAmount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                    </span>
                                </div>
                                <div className="px-1.5 py-0.5 border-r border-slate-100">
                                    <span className="text-[9.5px] text-[#B44814] block leading-tight">सध्याचे वाटप</span>
                                    <span className="font-bold text-[#7C2418] font-mono text-[11.5px] leading-tight">
                                        ₹{(formData.disbursementAmount || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                    </span>
                                </div>
                                <div className="px-1.5 py-0.5">
                                    <span className="text-[9.5px] text-emerald-600 block leading-tight">निव्वळ प्रदान</span>
                                    <span className="font-bold text-emerald-800 font-mono text-[11.5px] leading-tight">
                                        ₹{(formData.netAmountPaid || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* 3. Modal Body: Tab 1 Summary OR Tab 2 Schedule */}
                        <div className="p-2 sm:p-2.5 flex-1 flex flex-col overflow-hidden min-h-[260px]">
                            {/* TAB 1: DISBURSEMENT LIVE SUMMARY */}
                            {scheduleTab === 'summary' && (
                                <div className="flex-1 overflow-auto space-y-2 p-0.5 text-xs">
                                    {selectedSourceId ? (
                                        <>
                                            {/* Financial Overview Breakdown */}
                                            <div className="bg-white p-2.5 rounded border border-slate-200 shadow-2xs space-y-1.5 text-[11px]">
                                                <div className="flex justify-between items-center text-gray-700">
                                                    <span>एकूण मंजूर मर्यादा:</span>
                                                    <span className="font-bold font-mono">₹{(formData.sanctionedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                                </div>

                                                {alreadyDisbursedAmount > 0 && (
                                                    <div className="flex justify-between items-center text-amber-800">
                                                        <span>यापूर्वीचे वाटप:</span>
                                                        <span className="font-bold font-mono">₹{alreadyDisbursedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                                    </div>
                                                )}

                                                <div className="flex justify-between items-center text-primary border-t border-slate-100 pt-1">
                                                    <span className="font-semibold">सध्याचे वाटप रक्कम:</span>
                                                    <span className="font-black font-mono text-xs">₹{(formData.disbursementAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                                </div>

                                                <div className="flex justify-between items-center text-emerald-800 border-t border-slate-100 pt-1">
                                                    <span className="font-semibold">या वाटपानंतर एकूण वाटप:</span>
                                                    <span className="font-bold font-mono">₹{(alreadyDisbursedAmount + (formData.disbursementAmount || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                                </div>

                                                <div className="flex justify-between items-center text-gray-600">
                                                    <span>उर्वरित शिल्लक मंजुरी मर्यादा:</span>
                                                    <span className="font-bold font-mono text-purple-800">
                                                        ₹{Math.max(0, (formData.sanctionedAmount || 0) - (alreadyDisbursedAmount + (formData.disbursementAmount || 0))).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                            </div>

                                            {/* Deductions Breakdown */}
                                            <div className="p-2.5 bg-red-50/60 border border-red-200 rounded text-[11px] shadow-2xs">
                                                <div className="text-[10px] font-bold text-red-900 uppercase mb-1">कपाती तपशील (Deductions Breakdown)</div>
                                                {deductions.map((d, i) => (
                                                    <div key={i} className="flex justify-between items-center mb-0.5 text-red-700">
                                                        <span>- {d.ledgerName || allLedgers.find(l => l.ledgerID === d.ledgerID)?.ledgerName || 'कपात खाते'}</span>
                                                        <span className="font-mono font-bold">₹{d.amount?.toFixed(2) || '0.00'}</span>
                                                    </div>
                                                ))}
                                                {deductions.length === 0 && (
                                                    <div className="text-[10.5px] text-gray-400 italic">कोणतीही कपात नाही.</div>
                                                )}
                                                <div className="flex justify-between items-center pt-1 mt-1 border-t border-red-200 font-bold text-red-900 text-xs">
                                                    <span>एकूण कपात:</span>
                                                    <span className="font-mono">₹{totalDeductionsAmount.toFixed(2)}</span>
                                                </div>
                                            </div>

                                            {/* Net Payout Highlight Box */}
                                            <div className="p-2.5 bg-gradient-to-r from-emerald-700 to-teal-800 text-white rounded shadow-xs flex items-center justify-between">
                                                <div>
                                                    <div className="text-[9.5px] font-bold uppercase tracking-wider text-emerald-100">
                                                        निव्वळ हातात मिळणारी रक्कम
                                                    </div>
                                                    <div className="text-[10.5px] font-medium text-emerald-200">
                                                        (Net Amount Payable)
                                                    </div>
                                                </div>
                                                <div className="text-lg font-black font-mono tracking-tight">
                                                    ₹{(formData.netAmountPaid || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </div>
                                            </div>
                                        </>
                                    ) : (
                                        <div className="py-10 text-center text-gray-400 space-y-1">
                                            <Banknote className="w-8 h-8 mx-auto text-gray-300" />
                                            <div className="text-xs font-semibold text-gray-500">गोषवारा पाहण्यासाठी कर्ज स्त्रोत व खाते निवडा.</div>
                                            <p className="text-[10.5px] text-gray-400">निवडलेल्या खात्याची मर्यादा व कपाती येथे थेट दिसतील.</p>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* TAB 2: LIVE EMI REPAYMENT SCHEDULE */}
                            {scheduleTab === 'schedule' && (
                                <div className="flex-1 flex flex-col overflow-hidden">
                                    {scheduleData.length === 0 ? (
                                        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-gray-400">
                                            <Calculator className="w-8 h-8 text-gray-300 mb-1 stroke-[1.5]" />
                                            <p className="text-[11px] font-semibold text-gray-600">हप्ता पत्रक तयार करण्यासाठी कर्ज वाटप रक्कम भरा.</p>
                                            <button
                                                type="button"
                                                onClick={calculateSchedule}
                                                className="mt-2 px-3 py-1 bg-primary text-white rounded text-[11px] font-bold shadow-2xs hover:opacity-90 cursor-pointer"
                                            >
                                                📊 वेळापत्रक लोड करा
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="flex-1 overflow-auto rounded border border-slate-200 shadow-2xs bg-white">
                                            <table className="w-full text-left border-collapse text-[10.5px] leading-tight">
                                                <thead className="bg-[#5A1A14] sticky top-0 shadow-2xs text-amber-50 font-bold border-b border-amber-400/30 z-10">
                                                    <tr>
                                                        <th className="py-1 px-1.5 border-r border-amber-400/25 text-center w-9 whitespace-nowrap">क्र.</th>
                                                        <th className="py-1 px-2 border-r border-amber-400/25 text-center w-24 whitespace-nowrap">हप्ता दिनांक</th>
                                                        <th className="py-1 px-2 border-r border-amber-400/25 text-right whitespace-nowrap">मुद्दल (₹)</th>
                                                        <th className="py-1 px-2 border-r border-amber-400/25 text-right whitespace-nowrap">व्याज (₹)</th>
                                                        <th className="py-1 px-2 border-r border-amber-400/25 text-right whitespace-nowrap">एकूण हप्ता (₹)</th>
                                                        <th className="py-1 px-2 text-right whitespace-nowrap">बाकी शिल्लक (₹)</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-amber-100 font-mono text-[10px] text-slate-700">
                                                    {scheduleData.map((row, i) => (
                                                        <tr key={i} className="hover:bg-emerald-50/50 transition-colors">
                                                            <td className="py-0.5 px-1.5 border-r border-slate-100 text-center font-bold text-slate-500 bg-slate-50/40 align-middle">{row.instNo}</td>
                                                            <td className="py-0.5 px-2 border-r border-slate-100 text-center text-slate-600 font-sans align-middle">
                                                                {row.dueDate || '-'}
                                                            </td>
                                                            <td className="py-0.5 px-2 border-r border-slate-100 text-right text-slate-800 align-middle">
                                                                {Math.round(row.principal || 0).toLocaleString('en-IN')}
                                                            </td>
                                                            <td className="py-0.5 px-2 border-r border-slate-100 text-right text-rose-600 align-middle">
                                                                {Math.round(row.interest || 0).toLocaleString('en-IN')}
                                                            </td>
                                                            <td className="py-0.5 px-2 border-r border-slate-100 text-right font-bold text-emerald-700 bg-emerald-50/20 align-middle">
                                                                {Math.round(row.total || 0).toLocaleString('en-IN')}
                                                            </td>
                                                            <td className="py-0.5 px-2 text-right text-slate-600 align-middle">
                                                                {Math.round(row.balance || 0).toLocaleString('en-IN')}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                                <tfoot className="bg-slate-100 font-mono font-bold text-slate-900 border-t-2 border-slate-300 sticky bottom-0 z-20 shadow-xs text-[10.5px]">
                                                    <tr>
                                                        <td colSpan={2} className="py-1 px-2 text-center font-sans text-[10.5px]">एकूण (Total):</td>
                                                        <td className="py-1 px-2 text-right text-slate-900 border-r border-slate-200">
                                                            ₹{(Array.isArray(scheduleData) ? scheduleData.reduce((acc, r) => acc + Math.round(r.principal || 0), 0) : 0).toLocaleString('en-IN')}
                                                        </td>
                                                        <td className="py-1 px-2 text-right text-rose-700 border-r border-slate-200">
                                                            ₹{(Array.isArray(scheduleData) ? scheduleData.reduce((acc, r) => acc + Math.round(r.interest || 0), 0) : 0).toLocaleString('en-IN')}
                                                        </td>
                                                        <td className="py-1 px-2 text-right text-emerald-800 border-r border-slate-200">
                                                            ₹{(Array.isArray(scheduleData) ? scheduleData.reduce((acc, r) => acc + Math.round(r.total || 0), 0) : 0).toLocaleString('en-IN')}
                                                        </td>
                                                        <td className="py-1 px-2 text-right text-slate-400 font-sans">-</td>
                                                    </tr>
                                                </tfoot>
                                            </table>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* 4. Delicate Footer Action Bar */}
                        <div className="px-3.5 py-1.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={handleExportScheduleExcel}
                                    disabled={scheduleData.length === 0}
                                    className="px-2.5 py-1 bg-white hover:bg-slate-100 text-emerald-800 font-bold rounded text-[11px] border border-emerald-300 shadow-2xs flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50"
                                    title="एक्सेल फाइल डाउनलोड करा"
                                >
                                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>एक्सेल (Excel)</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={handlePrintSchedule}
                                    disabled={scheduleData.length === 0}
                                    className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 font-bold rounded text-[11px] border border-slate-300 shadow-2xs flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50"
                                    title="वेळापत्रक प्रिंट करा"
                                >
                                    <Printer className="w-3.5 h-3.5 text-slate-600" />
                                    <span>प्रिंट (Print)</span>
                                </button>
                            </div>

                            <button
                                type="button"
                                onClick={() => setShowSchedule(false)}
                                className="px-3 py-1 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded text-[11px] shadow-2xs flex items-center gap-1 transition-all cursor-pointer"
                            >
                                <X className="w-3.5 h-3.5" />
                                <span>बंद करा (Close)</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* List Modal */}
            {showListModal && (
                <LoanDistributionListModal 
                    onClose={() => setShowListModal(false)} 
                    onEdit={handleEdit} 
                    onDelete={() => {
                        setTrancheLoadedForBranchId(null);
                        fetchDropdowns(selectedBranchId);
                        if (sourceType === 'ExistingAccount') {
                            fetchPendingTrancheAccounts(selectedBranchId, true);
                        }
                    }} 
                />
            )}

            {/* Rejection Reason Modal */}
            {rejectModalOpen && (
                <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-3 animate-in fade-in duration-150">
                    <div className="bg-white rounded-lg shadow-xl border border-rose-200 w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150">
                        <div className="bg-rose-50 px-4 py-3 border-b border-rose-100 flex items-center gap-2.5">
                            <Trash2 className="w-5 h-5 text-rose-600" />
                            <div>
                                <h3 className="text-sm font-bold text-rose-900">कर्ज वितरण व्हाउचर नामंजूर / रद्द करा (Reject Disbursement)</h3>
                                <p className="text-[11px] text-rose-700">व्हाउचर क्र: <span className="font-mono font-bold">{passingVoucher?.voucherNo || `Voucher #${voucherIdFromUrl}`}</span></p>
                            </div>
                        </div>
                        
                        <div className="p-4 space-y-3">
                            <label className="block text-xs font-semibold text-gray-700">
                                नामंजूर करण्याचे कारण लिहा (Reason for Rejection): <span className="text-rose-500">*</span>
                            </label>
                            <textarea
                                value={rejectionReason}
                                onChange={(e) => setRejectionReason(e.target.value)}
                                placeholder="उदा. कर्ज मंजुरी कागदपत्रे अपूर्ण आहेत / खात्यात त्रुटी आढळली / चुकीची रक्कम..."
                                rows={3}
                                className="w-full text-xs border border-gray-300 rounded p-2 focus:ring-2 focus:ring-rose-500 focus:outline-none"
                                autoFocus
                            />
                        </div>

                        <div className="bg-gray-50 px-4 py-3 border-t border-gray-200 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setRejectModalOpen(false);
                                    setRejectionReason('');
                                }}
                                disabled={passingActionLoading}
                                className="px-3 py-1.5 bg-gray-200 hover:bg-gray-300 text-gray-700 font-bold text-xs rounded transition-colors cursor-pointer"
                            >
                                रद्द करा (Cancel)
                            </button>
                            <button
                                type="button"
                                onClick={handleRejectVoucher}
                                disabled={passingActionLoading || !rejectionReason.trim()}
                                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:bg-rose-300 text-white font-bold text-xs rounded transition-colors flex items-center gap-1.5 cursor-pointer"
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>{passingActionLoading ? 'प्रक्रिया सुरू आहे...' : 'नामंजूर निश्चित करा (Confirm Reject)'}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <OpeningBalanceSaveSuccessModal
                data={saveSuccessModal}
                onClose={handleCloseSaveSuccessModal}
            />
        </div>
    );
};

export default LoanDisbursementMaster;
