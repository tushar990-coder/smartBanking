import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import { PlusCircle, Search, Save, Edit, Trash2, X, FileText, CheckSquare, Printer, Calendar, CheckCircle, AlertCircle, Clock, Layers, CreditCard, ArrowRight, Building2, Award, Lock, Coins, Landmark, UserCheck, Users, RotateCcw, RefreshCw, Share2, ShieldCheck, Zap, ArrowLeft } from 'lucide-react';
import CustomerSearchSelect from './common/CustomerSearchSelect';
import BankLedgerSelect from './common/BankLedgerSelect';
import SearchableSelect, { SearchableSelectOption } from './SearchableSelect';
import { filterBankAccountLedgers, isBankAccountLedger, isCashLedgerOption } from '../utils/bankLedgerUtils';
import LoanCollectionReceiptPrint from './LoanCollectionReceiptPrint';
import {
    openLoanReceiptInNewTab,
    fetchAndOpenLoanReceiptInNewTab,
    LoanReceiptData
} from '../utils/loanReceiptPrint';
import AddLoanRecoveryExpenseModal from './common/AddLoanRecoveryExpenseModal';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';
import { useAuth } from '../context/AuthContext';
import { resolveBranchIdOrFallback, resolveWriteBranchId } from '../utils/branchAccess';
import { getCachedMasterData, markCustomer360Dirty } from '../utils/apiCache';
import CbsDateInput from './common/CbsDateInput';
import CbsFormCloseButton from './common/CbsFormCloseButton';

export interface LoanCollectionMasterProps {
    onNavigate?: (tab: string, params?: any) => void;
    onClose?: () => void;
}

export const format14DigitDisplay = (num?: string) => {
    if (!num) return '-';
    const clean = num.replace(/\D/g, '');
    if (clean.length === 14) {
        return `${clean.substring(0, 3)}-${clean.substring(3, 3)}-${clean.substring(6, 7)}-${clean.substring(13, 1)}`;
    }
    return num;
};

interface LoanAccount {
    loanAccountID: number;
    loanAccountNo: string;
    branchID?: number;
    branch?: {
        branchID: number;
        branchName: string;
        branchCode: string;
    };
    memberID: number;
    customerID?: number;
    sanctionedAmount: number;
    principalBalance: number;
    purePrincipalBalance?: number;
    capitalizedInterestAmount?: number;
    capitalizedRecoveryCharges?: number;
    interestBalance: number;
    overdueInterestBalance: number;
    installmentAmount: number;
    member?: {
        firstName: string;
        lastName: string;
        memberCode?: string;
    };
    customer?: {
        customerID?: number;
        firstName?: string;
        middleName?: string;
        lastName?: string;
        cifNo?: string;
        mobileNo?: string;
    };
    loanRateID?: number;
    legacyAccountNumber?: string;
    loanRate?: {
        loanRateID?: number;
        loanType: string;
        loanCode?: string;
        shortName?: string;
        interestRate?: number;
        interestCalculationMethod?: string;
        loanInstallmentType?: string;
        interestPostingFrequency?: string;
        securityType?: string;
    };
    interestRate?: number;
    loanDisbursementDate?: string;
    lastInstallmentPaidDate?: string;
    lastInterestPostingDate?: string;
    openingDate: string;
    maturityDate: string;
    isOpeningBalance?: boolean;
    status?: string;
}

interface LoanInstallmentScheduleDto {
    installmentNo: number;
    dueDate: string;
    principalAmount: number;
    interestAmount: number;
    totalAmount: number;
    totalInstallment?: number;
    status: string;
    paidDate?: string;
    openingBalance?: number;
    closingBalance?: number;
    days?: number;
    interestRate?: number;
    paidPrincipal?: number;
    paidInterest?: number;
    remainingPrincipal?: number;
    overdueDays?: number;
    receiptNo?: string;
}

interface LoanTrancheDetail {
    disbursementID: number;
    disbursementDate: string;
    disbursementAmount: number;
    paymentMode: string;
    netAmountPaid: number;
}

interface GoldLoanAutoCharge {
    feeType: string;
    labelMarathi: string;
    ratePercent: number;
    basis: string;
    days: number;
    basePrincipal: number;
    grossCalculatedAmount: number;
    alreadyPaidAmount: number;
    netDueAmount: number;
    ledgerID: number;
    ledgerName: string;
}

interface AccountDetailsAndSchedule {
    sanctionedAmount: number;
    disbursementDate: string;
    march31Balance: number;
    isOpeningBalance: boolean;
    currentPrincipalBalance: number;
    purePrincipalBalance?: number;
    capitalizedInterestAmount?: number;
    capitalizedRecoveryCharges?: number;
    pendingPrincipalCharges?: number;
    unpaidRecoveryExpenses?: number;
    pendingRecoveryExpenses?: number;
    currentInterestBalance: number;
    currentOverdueInterestBalance: number;
    totalDisbursedAmount?: number;
    disbursementCount?: number;
    pendingSanctionedAmount?: number;
    lastInstallmentPaidDate?: string;
    lastInterestPostingDate?: string;
    lastPenalPostingDate?: string;
    accruedPenalInterest?: number;
    effectivePenalInterestDue?: number;
    penalInterestRate?: number;
    penalOverdueDays?: number;
    penalGraceDays?: number;
    penalInterestBasis?: string;
    allowManualPenalInRecovery?: boolean;
    isGoldLoanScheme?: boolean;
    isPenalInterestApplicable?: boolean;
    autoSchemeCharges?: GoldLoanAutoCharge[];
    tranches?: LoanTrancheDetail[];
    schedule: LoanInstallmentScheduleDto[];
}

interface Ledger {
    ledgerID: number;
    ledgerCode?: string;
    ledgerName: string;
    ledgerNameEnglish?: string;
    accountType?: string;
    reportType?: string;
    isActive?: boolean;
    accountGroup?: {
        groupID: number;
        groupCode?: string;
        groupName: string;
        groupNameEnglish?: string;
        natureOfGroup?: string;
    };
}

interface LoanCollectionFee {
    loanCollectionFeeID?: number;
    loanCollectionID?: number;
    ledgerID: number;
    amount: number;
    ledger?: Ledger;
    _autoFeeType?: string;
    _autoLabel?: string;
    _autoRate?: number;
    _autoBasis?: string;
    _autoDays?: number;
    _autoGross?: number;
    _autoAlreadyPaid?: number;
    _autoNetDue?: number;
    _isManualFeeOverride?: boolean;
}

interface LoanCollection {
    loanCollectionID: number;
    loanAccountID: number;
    branchID?: number;
    collectingCashierID?: number;
    createdByUserID?: number;
    isCrossBranch?: boolean;
    homeBranchID?: number;
    branch?: any;
    collectionDate: string;
    receiptNo: string;
    totalAmountReceived: number;
    surchargeCollected: number;
    penaltyInterestCollected: number;
    receivableInterestCollected?: number;
    interestCollected: number;
    principalCollected: number;
    interestWaived?: number;
    penaltyWaived?: number;
    isOTS?: boolean;
    resolutionNo?: string;
    approvedByUserID?: number;
    paymentMode: string;
    bankName?: string;
    chequeNo?: string;
    bankAccountLedgerID?: number;
    sourceSavingAccountID?: number;
    transferFromSavingAccountNo?: string;
    savingCustomerName?: string;
    sourcePigmyAccountID?: number;
    transferFromPigmyAccountNo?: string;
    pigmyTransferType?: 'PARTIAL' | 'CLOSURE';
    pigmyBalanceBefore?: number;
    pigmyBalanceAfter?: number;
    pigmyConsentRemark?: string;
    remarks?: string;
    loanAccount?: LoanAccount;
    voucherID?: number;
    homeBranchVoucherID?: number;
    voucher?: { voucherID: number; voucherNo?: string; status?: string };
    homeBranchVoucher?: { voucherID: number; voucherNo?: string; status?: string };
    fees?: LoanCollectionFee[];
}

const parseDateSafe = (dateVal: string | Date | undefined | null): Date => {
    if (!dateVal) return new Date();
    if (dateVal instanceof Date) return isNaN(dateVal.getTime()) ? new Date() : dateVal;
    const str = String(dateVal).trim();
    if (!str) return new Date();
    // Normalize dots to colons in ISO time (e.g. T00.00.00 -> T00:00:00)
    const cleanStr = str.replace(/T(\d{2})\.(\d{2})\.(\d{2})/, 'T$1:$2:$3');
    const d = new Date(cleanStr);
    if (!isNaN(d.getTime())) return d;
    // Format YYYY-MM-DD
    const matchYmd = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (matchYmd) {
        return new Date(parseInt(matchYmd[1], 10), parseInt(matchYmd[2], 10) - 1, parseInt(matchYmd[3], 10));
    }
    // Format DD-MM-YYYY or DD/MM/YYYY
    const matchDmy = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
    if (matchDmy) {
        return new Date(parseInt(matchDmy[3], 10), parseInt(matchDmy[2], 10) - 1, parseInt(matchDmy[1], 10));
    }
    return new Date();
};

const formatDateSafe = (dateVal: string | Date | undefined | null): string => {
    if (!dateVal) return '-';
    if (dateVal instanceof Date) {
        return isNaN(dateVal.getTime()) ? '-' : dateVal.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }
    const str = String(dateVal).trim();
    if (!str) return '-';
    // Check if ISO with dots or colons
    const cleanStr = str.replace(/T(\d{2})\.(\d{2})\.(\d{2})/, 'T$1:$2:$3');
    const d = new Date(cleanStr);
    if (!isNaN(d.getTime())) {
        return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }
    // Check YYYY-MM-DD
    const matchYmd = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (matchYmd) {
        return `${matchYmd[3].padStart(2, '0')}/${matchYmd[2].padStart(2, '0')}/${matchYmd[1]}`;
    }
    // Check DD-MM-YYYY
    const matchDmy = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
    if (matchDmy) {
        return `${matchDmy[1].padStart(2, '0')}/${matchDmy[2].padStart(2, '0')}/${matchDmy[3]}`;
    }
    return str;
};

interface LienReleasePrompt {
    loanAccountId: number;
    loanAccountNo: string;
    activeCollaterals: Array<{
        collateralID: number;
        depositAccountNo: string;
        collateralType: string;
        depositAccountID: number;
        lienAmount: number;
        lienStatus: string;
    }>;
    collectionId?: number;
}

interface GoldCustodyClosurePrompt {
    loanAccountId: number;
    loanAccountNo: string;
    packetNumber?: string;
    custodyStatus?: string;
    locationDisplay?: string;
    isRepledged?: boolean;
    repledgedLenderName?: string | null;
    repledgedBorrowingNo?: string | null;
}

const isGoldLoanAccountObj = (acc: any): boolean => {
    if (!acc) return false;
    const cat = String(acc.loanRate?.collateralCategory || '').toLowerCase();
    if (cat === 'gold') return true;
    const text = [
        acc.loanRate?.loanType,
        acc.loanRate?.shortName,
        acc.loanRate?.securityType,
        acc.loanType,
        acc.securityDetails
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
    return (
        text.includes('gold') ||
        text.includes('सोने') ||
        text.includes('सोन्या') ||
        text.includes('सुवर्ण') ||
        text.includes('दागिन') ||
        text.includes('अलंकार') ||
        text.includes('ornament') ||
        text.includes('jewel')
    );
};

const LoanCollectionMaster: React.FC<LoanCollectionMasterProps> = ({ onNavigate, onClose }) => {
    const { user, globalBranchId } = useAuth();
    const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];
    const isHOUser = user?.role === 'Admin' || user?.role === 'SuperAdmin' || user?.role === 'Super Admin' || user?.role === 'HeadOffice' || user?.role === 'HO_Manager';

    const defaultLoanCollBranchId = resolveWriteBranchId(user, globalBranchId);
  const [selectedBranchId, setSelectedBranchId] = useState<number>(defaultLoanCollBranchId);
    const [branches, setBranches] = useState<any[]>(() => {
        const cached = getCachedMasterData<any[]>('/api/Branches');
        if (Array.isArray(cached) && cached.length > 0) return cached;
        return [
            {
                branchID: defaultLoanCollBranchId,
                branchName: user?.branchName || 'मुख्य शाखा (Main Branch)',
                branchCode: defaultLoanCollBranchId === 1 ? '001' : String(defaultLoanCollBranchId).padStart(3, '0')
            }
        ];
    });

    const [collections, setCollections] = useState<LoanCollection[]>([]);
    const [accounts, setAccounts] = useState<LoanAccount[]>([]);
    const [ledgers, setLedgers] = useState<Ledger[]>(() => {
        const cached = getCachedMasterData<Ledger[]>('/api/Ledgers');
        return Array.isArray(cached) ? cached : [];
    });
    const [feeIncomeLedgers, setFeeIncomeLedgers] = useState<Ledger[]>([]);
    const [isFormOpen, setIsFormOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [showAddRecoveryChargeModal, setShowAddRecoveryChargeModal] = useState(false);

    // Passing Mode State (व्हाउचर तपासणी व मंजुरी मोड)
    const [isPassingMode, setIsPassingMode] = useState(false);
    const [passingVoucherId, setPassingVoucherId] = useState<number | null>(null);
    const [passingCollection, setPassingCollection] = useState<LoanCollection | null>(null);
    const [passingVoucher, setPassingVoucher] = useState<any | null>(null);
    const [passingActionLoading, setPassingActionLoading] = useState(false);
    const [rejectModalOpen, setRejectModalOpen] = useState(false);
    const [rejectionReason, setRejectionReason] = useState('');
    
    // Printing state
    const [lastSavedCollectionId, setLastSavedCollectionId] = useState<number | null>(null);
    const [lastSavedReceiptData, setLastSavedReceiptData] = useState<LoanReceiptData | null>(null);
    const [autoPrintReceipt, setAutoPrintReceipt] = useState<boolean>(() => {
        try {
            return localStorage.getItem('cbs_loan_auto_open_receipt') === '1';
        } catch {
            return false;
        }
    });
    const [printingCollectionId, setPrintingCollectionId] = useState<number | null>(null);
    const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);

    // Lien release on loan closure prompt state
    const [lienPromptData, setLienPromptData] = useState<LienReleasePrompt | null>(null);
    const [releasingLien, setReleasingLien] = useState(false);
    const [goldCustodyPromptData, setGoldCustodyPromptData] = useState<GoldCustodyClosurePrompt | null>(null);
    const [activeGoldCustody, setActiveGoldCustody] = useState<any | null>(null);

    // View All Receipts Modal State
    const [showReceiptsModal, setShowReceiptsModal] = useState(false);
    const [receiptSearch, setReceiptSearch] = useState<string>('');
    const [receiptPage, setReceiptPage] = useState<number>(1);
    const [receiptPageSize, setReceiptPageSize] = useState<number>(50);
    const [editingReceiptId, setEditingReceiptId] = useState<number | null>(null);
    const [editData, setEditData] = useState<any>({});

    // Installment Schedule Modal State
    const [showInstallmentModal, setShowInstallmentModal] = useState(false);
    const [modalFilter, setModalFilter] = useState<'ALL' | 'OVERDUE' | 'PENDING' | 'PAID' | 'PARTIAL'>('ALL');
    const [isSchedulePrintView, setIsSchedulePrintView] = useState(false);
    const [showFeesPanel, setShowFeesPanel] = useState(false);
    const [showAllocationMismatchModal, setShowAllocationMismatchModal] = useState(false);
    const [isManualInterestOverride, setIsManualInterestOverride] = useState(false);
    const lastFetchedAsOfRef = useRef<string>('');

    const [formData, setFormData] = useState<Partial<LoanCollection>>({
        collectionDate: activeBusinessDate,
        receiptNo: '',
        paymentMode: "Cash",
        totalAmountReceived: 0,
        surchargeCollected: 0,
        penaltyInterestCollected: 0,
        receivableInterestCollected: 0,
        interestCollected: 0,
        principalCollected: 0,
        fees: []
    });

    useEffect(() => {
        if (user?.businessDate) {
            setFormData(prev => ({ ...prev, collectionDate: user.businessDate.split('T')[0] }));
        }
    }, [user?.businessDate]);

    const [customerMatchingLoans, setCustomerMatchingLoans] = useState<LoanAccount[]>([]);
    const [showMultiLoanModal, setShowMultiLoanModal] = useState(false);
    const [multiLoanCustomerInfo, setMultiLoanCustomerInfo] = useState<{
        name: string;
        cifNo: string;
        customerId?: number;
    } | null>(null);
    const [noLoanFoundAlert, setNoLoanFoundAlert] = useState<string | null>(null);

    const [selectedAccount, setSelectedAccount] = useState<LoanAccount | null>(null);
    const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
    const [selectedBorrowerKey, setSelectedBorrowerKey] = useState<string | null>(null);
    const [selectedSchemeId, setSelectedSchemeId] = useState<number | null>(null);
    const [loanSchemes, setLoanSchemes] = useState<any[]>(() => {
        const cached = getCachedMasterData<any[]>('/api/LoanRates');
        return Array.isArray(cached) ? cached : [];
    });
    const [isSaving, setIsSaving] = useState(false);
    const [accountDetails, setAccountDetails] = useState<AccountDetailsAndSchedule | null>(null);
    const [npaStatus, setNpaStatus] = useState<{ category: string, overdueDays: number, categoryMarathi: string } | null>(null);

    useEffect(() => {
        const accId = selectedAccount?.loanAccountID;
        if (!accId || !isGoldLoanAccountObj(selectedAccount)) {
            setActiveGoldCustody(null);
            return;
        }
        let cancelled = false;
        axios
            .get(`/api/GoldCustody/by-loan/${accId}`)
            .then(res => {
                if (!cancelled && res.data?.isGoldLoan) {
                    setActiveGoldCustody(res.data);
                }
            })
            .catch(() => {
                if (!cancelled) setActiveGoldCustody(null);
            });
        return () => {
            cancelled = true;
        };
    }, [selectedAccount?.loanAccountID]);
    const [todayTotalCash, setTodayTotalCash] = useState(0);
    const [todayTotalBank, setTodayTotalBank] = useState(0);
    const [totalCollectionsCount, setTotalCollectionsCount] = useState(0);
    const [receiptsTotalCount, setReceiptsTotalCount] = useState(0);
    const [receiptsLoading, setReceiptsLoading] = useState(false);
    const [sanstha, setSanstha] = useState<any>(() => {
        const cached = getCachedMasterData<any[]>('/api/SansthaDetails');
        return Array.isArray(cached) && cached.length > 0 ? cached[0] : null;
    });

    // Pigmy Transfer State
    const [customerPigmyAccounts, setCustomerPigmyAccounts] = useState<any[]>([]);
    const [loadingPigmyAccounts, setLoadingPigmyAccounts] = useState(false);
    const [selectedPigmyAccount, setSelectedPigmyAccount] = useState<any | null>(null);
    const [pigmyAccountSourceType, setPigmyAccountSourceType] = useState<'SELF' | 'OTHER'>('SELF');
    const [pigmyOldAccSearchQuery, setPigmyOldAccSearchQuery] = useState('');
    const [otherPigmySearchResults, setOtherPigmySearchResults] = useState<any[]>([]);
    const [loadingOtherPigmySearch, setLoadingOtherPigmySearch] = useState(false);

    const fetchCustomerPigmyAccounts = async (cId: number) => {
        if (!cId) {
            setCustomerPigmyAccounts([]);
            setSelectedPigmyAccount(null);
            return;
        }
        setLoadingPigmyAccounts(true);
        try {
            const res = await axios.get(`/api/PigmyAccounts/Customer/${cId}`);
            const list = res.data || [];
            // Filter active accounts
            const valid = list.filter((p: any) => p.status === 'Active');
            setCustomerPigmyAccounts(valid);
            if (valid.length > 0) {
                const acc = valid[0];
                setSelectedPigmyAccount(acc);
                setPigmyAccountSourceType('SELF');
                setFormData(p => p.paymentMode === 'Pigmy Transfer' ? ({
                    ...p,
                    sourcePigmyAccountID: acc.pigmyAccountID,
                    transferFromPigmyAccountNo: acc.accountNo
                }) : p);
            } else {
                setSelectedPigmyAccount(null);
                setPigmyAccountSourceType('OTHER');
                setFormData(p => p.paymentMode === 'Pigmy Transfer' ? ({
                    ...p,
                    sourcePigmyAccountID: undefined,
                    transferFromPigmyAccountNo: undefined
                }) : p);
            }
        } catch (err) {
            console.error('Failed to load pigmy accounts for customer:', err);
            setCustomerPigmyAccounts([]);
            setSelectedPigmyAccount(null);
        } finally {
            setLoadingPigmyAccounts(false);
        }
    };

    const searchOtherPigmyAccounts = async (query: string) => {
        if (!query || query.trim().length < 1) {
            setOtherPigmySearchResults([]);
            return;
        }
        setLoadingOtherPigmySearch(true);
        try {
            const res = await axios.get(`/api/PigmyAccounts?search=${encodeURIComponent(query.trim())}`);
            const list = (res.data || []).filter((p: any) => p.status === 'Active');
            setOtherPigmySearchResults(list);
        } catch (err) {
            console.error('Failed to search other pigmy accounts:', err);
            setOtherPigmySearchResults([]);
        } finally {
            setLoadingOtherPigmySearch(false);
        }
    };

    // Saving Transfer State
    const [customerSavingAccounts, setCustomerSavingAccounts] = useState<any[]>([]);
    const [loadingSavingAccounts, setLoadingSavingAccounts] = useState(false);
    const [selectedSavingAccount, setSelectedSavingAccount] = useState<any | null>(null);
    const [savingAccountSourceType, setSavingAccountSourceType] = useState<'SELF' | 'OTHER'>('SELF');
    const [otherSavingSearchQuery, setOtherSavingSearchQuery] = useState('');
    const [otherSavingSearchResults, setOtherSavingSearchResults] = useState<any[]>([]);
    const [loadingOtherSavingSearch, setLoadingOtherSavingSearch] = useState(false);

    const fetchCustomerSavingAccounts = async (cId: number) => {
        if (!cId) {
            setCustomerSavingAccounts([]);
            setSelectedSavingAccount(null);
            return;
        }
        setLoadingSavingAccounts(true);
        try {
            const res = await axios.get(`/api/SavingAccounts?customerId=${cId}`);
            const list = res.data || [];
            const valid = list.filter((s: any) => s.status === 'Active');
            setCustomerSavingAccounts(valid);
            if (valid.length > 0) {
                const acc = valid[0];
                setSelectedSavingAccount(acc);
                setSavingAccountSourceType('SELF');
                setFormData(p => p.paymentMode === 'Saving Transfer' ? ({
                    ...p,
                    sourceSavingAccountID: acc.savingAccountID,
                    transferFromSavingAccountNo: acc.accountNo,
                    savingCustomerName: acc.customerName || ''
                }) : p);
            } else {
                setSelectedSavingAccount(null);
                setSavingAccountSourceType('OTHER');
                setFormData(p => p.paymentMode === 'Saving Transfer' ? ({
                    ...p,
                    sourceSavingAccountID: undefined,
                    transferFromSavingAccountNo: undefined,
                    savingCustomerName: undefined
                }) : p);
            }
        } catch (err) {
            console.error('Failed to load saving accounts for customer:', err);
            setCustomerSavingAccounts([]);
            setSelectedSavingAccount(null);
        } finally {
            setLoadingSavingAccounts(false);
        }
    };

    const searchOtherSavingAccounts = async (query: string) => {
        if (!query || query.trim().length < 1) {
            setOtherSavingSearchResults([]);
            return;
        }
        setLoadingOtherSavingSearch(true);
        try {
            const res = await axios.get(`/api/SavingAccounts?search=${encodeURIComponent(query.trim())}`);
            const list = (res.data || []).filter((s: any) => s.status === 'Active');
            setOtherSavingSearchResults(list);
        } catch (err) {
            console.error('Failed to search other saving accounts:', err);
            setOtherSavingSearchResults([]);
        } finally {
            setLoadingOtherSavingSearch(false);
        }
    };

    const fetchSanstha = async () => {
        try {
            const res = await axios.get('/api/SansthaDetails');
            if (res.data && res.data.length > 0) {
                setSanstha(res.data[0]);
            }
        } catch (err) {
            console.error("Failed to fetch sanstha details", err);
        }
    };

    const fetchLoanSchemes = async () => {
        try {
            const res = await axios.get('/api/LoanRates');
            setLoanSchemes(res.data || []);
        } catch (err) {
            console.error("Failed to load loan schemes", err);
        }
    };

    // 1. Available Loan Schemes (कर्ज प्रकार / योजना) - Instant Load from LoanRates with fallback
    const availableLoanSchemes = useMemo(() => {
        if (loanSchemes && loanSchemes.length > 0) {
            return loanSchemes.map((r: any) => ({
                id: r.loanRateID,
                name: r.shortName || r.loanType || `योजना #${r.loanRateID}`
            })).sort((a, b) => a.name.localeCompare(b.name));
        }

        const schemeMap = new Map<number, { id: number; name: string }>();
        accounts.forEach((a: any) => {
            const rId = a.loanRateID || a.loanRate?.loanRateID;
            if (rId) {
                const name = a.loanRate?.shortName || a.loanRate?.loanType || `योजना #${rId}`;
                if (!schemeMap.has(rId)) {
                    schemeMap.set(rId, { id: rId, name });
                }
            }
        });
        return Array.from(schemeMap.values()).sort((a, b) => a.name.localeCompare(b.name));
    }, [loanSchemes, accounts]);

    // 2. Filter accounts by selected loan scheme (empty if no scheme selected to prevent software lag)
    const filteredAccountsForBorrowers = useMemo(() => {
        if (!selectedSchemeId) return [];
        return accounts.filter((a: any) => {
            const rId = a.loanRateID || a.loanRate?.loanRateID;
            return Number(rId) === Number(selectedSchemeId);
        });
    }, [accounts, selectedSchemeId]);

    // 3. Extract unique borrowers (Customers) from active loan accounts filtered by selected loan scheme
    const borrowerCustomers = useMemo(() => {
        if (!selectedSchemeId) return [];
        const map = new Map<number, any>();
        filteredAccountsForBorrowers.forEach((a: any) => {
            const custId = Number(a.customerID || a.customer?.customerID || a.memberID || 0);
            if (custId <= 0) return;

            const legacyAccNo = (a.legacyAccountNumber || '').trim();
            const currentAccNo = (a.loanAccountNo || '').trim();

            if (!map.has(custId)) {
                let fName = '';
                let mName = '';
                let lName = '';
                let fullName = '';
                let cif = '';
                let legacyCust = '';
                let mobile = '';

                if (a.customer) {
                    fName = a.customer.firstName || '';
                    mName = a.customer.middleName || '';
                    lName = a.customer.lastName || '';
                    fullName = [fName, mName, lName].filter(Boolean).join(' ').trim();
                    cif = a.customer.cifNo || '';
                    legacyCust = a.customer.legacyCustomerNo || '';
                    mobile = a.customer.mobileNo || '';
                } else if (a.member) {
                    fName = a.member.firstName || '';
                    mName = a.member.middleName || '';
                    lName = a.member.lastName || '';
                    fullName = [fName, mName, lName].filter(Boolean).join(' ').trim();
                    cif = a.member.memberCode || '';
                } else {
                    fName = 'खातेदार';
                    lName = `#${custId}`;
                    fullName = `खातेदार #${custId}`;
                    cif = a.loanAccountNo || '';
                    legacyCust = a.legacyAccountNumber || '';
                }

                map.set(custId, {
                    customerID: custId,
                    cifNo: cif,
                    legacyCustomerNo: legacyCust,
                    legacyLoanAccountNos: legacyAccNo ? [legacyAccNo] : [],
                    loanAccountNos: currentAccNo ? [currentAccNo] : [],
                    firstName: fName,
                    middleName: mName,
                    lastName: lName,
                    fullName: fullName || `खातेदार #${custId}`,
                    mobileNo: mobile
                });
            } else {
                const existing = map.get(custId);
                if (legacyAccNo && !existing.legacyLoanAccountNos.includes(legacyAccNo)) {
                    existing.legacyLoanAccountNos.push(legacyAccNo);
                }
                if (currentAccNo && !existing.loanAccountNos.includes(currentAccNo)) {
                    existing.loanAccountNos.push(currentAccNo);
                }
            }
        });

        const result = Array.from(map.values()).map(item => ({
            ...item,
            legacyLoanAccountNo: item.legacyLoanAccountNos.join(', '),
            loanAccountNo: item.loanAccountNos.join(', ')
        }));

        return result.sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));
    }, [filteredAccountsForBorrowers, selectedSchemeId]);

    // Backward-compat alias
    const borrowerOptions = borrowerCustomers;

    // 4. Loans of selected borrower, filtered by selected loan scheme
    const borrowerLoans = useMemo(() => {
        if (!selectedBorrowerKey && !selectedCustomerId) return [];
        return accounts.filter((a: any) => {
            const custId = Number(a.customerID || a.customer?.customerID || a.memberID || 0);
            const belongsToBorrower = (selectedCustomerId && custId === Number(selectedCustomerId)) ||
                   (selectedBorrowerKey && (
                       selectedBorrowerKey === `C_${custId}` || 
                       selectedBorrowerKey === `M_${a.memberID}` || 
                       selectedBorrowerKey === `ACC_${a.loanAccountID}`
                   ));
            if (!belongsToBorrower) return false;
            if (selectedSchemeId) {
                const rId = a.loanRateID || a.loanRate?.loanRateID;
                return Number(rId) === Number(selectedSchemeId);
            }
            return true;
        });
    }, [accounts, selectedBorrowerKey, selectedCustomerId, selectedSchemeId]);
    const memberLoans = borrowerLoans;

    const bankLedgers = useMemo(() => filterBankAccountLedgers(ledgers), [ledgers]);

    const isStrictIncomeLedgerClient = (l: Ledger | undefined | null): boolean => {
        if (!l) return false;
        if (l.isActive === false) return false;
        if (isCashLedgerOption(l as any) || isBankAccountLedger(l as any)) return false;

        const rptType = String(l.reportType || '').trim().toLowerCase();
        if (rptType.includes('ताळेबंद') || rptType.includes('balance sheet')) return false;

        const nature = String(l.accountGroup?.natureOfGroup || '').trim().toLowerCase();
        const accType = String(l.accountType || '').trim().toLowerCase();
        if (nature) {
            return nature === 'income' || nature === 'revenue' || nature === 'उत्पन्न';
        }
        return (
            accType === 'income' ||
            accType === 'revenue' ||
            accType === 'direct income' ||
            accType === 'indirect income' ||
            accType === 'उत्पन्न'
        );
    };

    const feeLedgerOptions = useMemo<SearchableSelectOption[]>(() => {
        const pool = feeIncomeLedgers.length > 0
            ? feeIncomeLedgers
            : ledgers.filter(isStrictIncomeLedgerClient);

        const sorted = [...pool].sort((a, b) => (a.ledgerID || 0) - (b.ledgerID || 0));
        const options: SearchableSelectOption[] = sorted.map((l) => {
            const codePart = l.ledgerCode && String(l.ledgerCode).trim() !== String(l.ledgerID)
                ? ` (${String(l.ledgerCode).trim()})`
                : '';
            const metaParts = [
                `लेजर नं.: ${l.ledgerID}`,
                l.ledgerCode ? `कोड: ${l.ledgerCode}` : '',
                l.accountGroup?.groupName ? `गट: ${l.accountGroup.groupName}` : '',
                l.ledgerNameEnglish || ''
            ].filter(Boolean);

            return {
                value: String(l.ledgerID),
                label: `[${l.ledgerID}] ${l.ledgerName}${codePart}`,
                subLabel: metaParts.join(' | '),
                badge: l.accountGroup?.groupName || 'उत्पन्न खाते',
                badgeColor: 'bg-emerald-100 text-emerald-800 border-emerald-300'
            };
        });

        // In Passing Mode only, keep previously saved legacy fee ledger visible if it wasn't an Income ledger
        if (isPassingMode && formData.fees && formData.fees.length > 0) {
            formData.fees.forEach((f) => {
                const fId = Number(f.ledgerID) || 0;
                if (fId > 0 && !options.some((o) => Number(o.value) === fId)) {
                    const legacyLedger = f.ledger || ledgers.find((l) => l.ledgerID === fId);
                    if (legacyLedger) {
                        options.unshift({
                            value: String(legacyLedger.ledgerID),
                            label: `⚠️ [${legacyLedger.ledgerID}] ${legacyLedger.ledgerName}`,
                            subLabel: `लेजर नं.: ${legacyLedger.ledgerID} | गट: ${legacyLedger.accountGroup?.groupName || legacyLedger.accountType || 'अज्ञात'}`,
                            badge: 'जुनी नोंद',
                            badgeColor: 'bg-amber-100 text-amber-800 border-amber-300'
                        });
                    }
                }
            });
        }

        return options;
    }, [feeIncomeLedgers, ledgers, isPassingMode, formData.fees]);

    const fetchBranches = async () => {
        try {
            const res = await axios.get('/api/Branches');
            setBranches(res.data || []);
        } catch (err) {
            console.error("Failed to load branches", err);
        }
    };

    const fetchNextReceiptNo = async (targetBranchId?: number, targetAccountId?: number) => {
        try {
            const bId = resolveBranchIdOrFallback(user, targetBranchId || selectedBranchId, globalBranchId);
            const url = targetAccountId 
                ? `/api/LoanCollections/next-receipt-no?branchId=${bId}&loanAccountId=${targetAccountId}`
                : `/api/LoanCollections/next-receipt-no?branchId=${bId}`;
            const res = await axios.get(url);
            if (res.data && res.data.receiptNo) {
                setFormData(prev => ({ ...prev, receiptNo: res.data.receiptNo }));
            }
        } catch (err) {
            console.error("Failed to fetch next receipt number", err);
        }
    };

    const loadCollectionForPassing = async (vId: number) => {
        setLoading(true);
        try {
            const res = await axios.get(`/api/LoanCollections/by-voucher/${vId}`);
            const col: LoanCollection = res.data;
            if (!col) {
                alert('या व्हाउचरशी जोडलेली कोणतीही कर्ज वसुली पावती सापडली नाही.');
                return;
            }
            setPassingCollection(col);
            setPassingVoucher((col as any).voucher || null);
            const loadedFeesSum = Math.round(((col.fees || []).reduce((acc, f) => acc + (Number(f.amount) || 0), 0)) * 100) / 100;
            setFormData({
                ...col,
                collectionDate: col.collectionDate ? col.collectionDate.split('T')[0] : activeBusinessDate,
                totalAmountReceived: Math.round(((Number(col.totalAmountReceived) || 0) + loadedFeesSum) * 100) / 100,
                fees: col.fees || []
            });
            setLastSavedCollectionId(col.loanCollectionID);

            if (col.loanAccount) {
                const acc = col.loanAccount;
                const accSchemeId = acc.loanRateID || acc.loanRate?.loanRateID;
                if (accSchemeId) setSelectedSchemeId(accSchemeId);
                setSelectedAccount(acc);
                const custId = acc.customerID || acc.customer?.customerID;
                const bKey = custId ? `C_${custId}` : (acc.memberID ? `M_${acc.memberID}` : `ACC_${acc.loanAccountID}`);
                setSelectedBorrowerKey(bKey);
                setSelectedCustomerId(custId || null);
                (window as any).selectedLoanCustomerId = custId;
                (window as any).selectedLoanAccountId = acc.loanAccountID;
                (window as any).selectedLoanMemberId = acc.memberID;

                try {
                    const schedRes = await axios.get(`/api/LoanAccounts/${col.loanAccountID}/AccountDetailsAndSchedule`);
                    if (schedRes.data) {
                        setAccountDetails(schedRes.data);
                    }
                } catch (e) {
                    console.error('Error fetching loan schedule in passing mode:', e);
                }

                try {
                    const npaRes = await axios.get(`/api/Npa/status/${col.loanAccountID}`);
                    if (npaRes.data) {
                        setNpaStatus(npaRes.data);
                    }
                } catch (e) {}
            }
        } catch (err: any) {
            console.error('Failed to load collection for passing:', err);
            alert('कर्ज वसुली पावती लोड करताना त्रुटी आली.');
        } finally {
            setLoading(false);
        }
    };

    const handlePassVoucher = async () => {
        const vId = passingVoucher?.voucherID || passingVoucherId;
        const vNo = passingVoucher?.voucherNo || formData.receiptNo;
        if (!vId) {
            alert('व्हाउचर आयडी सापडला नाही.');
            return;
        }

        setPassingActionLoading(true);
        try {
            const payload = {
                voucherIds: [vId],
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
                alert(`कर्ज वसुली व्हाउचर क्र. ${vNo} यशस्वीरीत्या पास करण्यात आले!${scrollInfo}`);
                if (onNavigate) {
                    onNavigate('voucher-posting');
                } else {
                    window.location.href = '/?tab=voucher-posting';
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
        const vId = passingVoucher?.voucherID || passingVoucherId;
        const vNo = passingVoucher?.voucherNo || formData.receiptNo;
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
                alert(resData?.message || `कर्ज वसुली पावती/व्हाउचर क्र. ${vNo} नामंजूर / रद्द करण्यात आले.`);
                setRejectModalOpen(false);
                if (onNavigate) {
                    onNavigate('voucher-posting');
                } else {
                    window.location.href = '/?tab=voucher-posting';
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

    useEffect(() => {
        fetchSanstha();
        fetchBranches();
        fetchLoanSchemes();
        fetchTodaySummary();
        fetchAccounts();
        fetchLedgers();

        const params = new URLSearchParams(window.location.search);
        const mode = params.get('passingMode');
        const vId = params.get('voucherId');
        if (mode === 'true' && vId) {
            setIsPassingMode(true);
            setPassingVoucherId(Number(vId));
            loadCollectionForPassing(Number(vId));
        } else {
            fetchNextReceiptNo(selectedBranchId);
        }

        return () => {
            (window as any).selectedLoanCustomerId = undefined;
            (window as any).selectedLoanAccountId = undefined;
            (window as any).selectedLoanMemberId = undefined;
        };
    }, []);

    const fetchTodaySummary = async (overrideBranchId?: number) => {
        try {
            const bId = overrideBranchId !== undefined ? overrideBranchId : selectedBranchId;
            const todayStr = activeBusinessDate || new Date().toISOString().split('T')[0];
            const params: Record<string, any> = { date: todayStr };
            if (bId && bId > 0) params.branchId = bId;
            const res = await axios.get('/api/LoanCollections/today-summary', { params });
            if (res.data) {
                setTodayTotalCash(Number(res.data.todayCash) || 0);
                setTodayTotalBank(Number(res.data.todayBank) || 0);
                setTotalCollectionsCount(Number(res.data.totalCount) || 0);
            }
        } catch (err) {
            console.error('Failed to fetch today collection summary:', err);
        }
    };

    const fetchData = async (
        overrideBranchId?: number,
        overridePage?: number,
        overridePageSize?: number,
        overrideSearch?: string
    ) => {
        setReceiptsLoading(true);
        setLoading(true);
        try {
            const bId = overrideBranchId !== undefined ? overrideBranchId : selectedBranchId;
            const targetPage = overridePage !== undefined ? overridePage : receiptPage;
            const targetPageSize = overridePageSize !== undefined ? overridePageSize : receiptPageSize;
            const targetSearch = overrideSearch !== undefined ? overrideSearch : receiptSearch;
            const params: Record<string, any> = {
                page: targetPage,
                pageSize: targetPageSize
            };
            if (bId && bId > 0) params.branchId = bId;
            if (targetSearch && targetSearch.trim()) params.search = targetSearch.trim();

            const res = await axios.get('/api/LoanCollections', { params });
            const list = Array.isArray(res.data) ? res.data : [];
            setCollections(list);
            const rawHeader = res.headers?.['x-total-count'];
            const headerCount = rawHeader !== undefined && rawHeader !== null && String(rawHeader).trim() !== '' ? Number(rawHeader) : NaN;
            const resolvedTotal = Number.isFinite(headerCount) && headerCount >= 0 ? headerCount : list.length;
            setReceiptsTotalCount(resolvedTotal);
            if (!targetSearch || !targetSearch.trim()) {
                setTotalCollectionsCount(resolvedTotal);
            }
        } catch (err) {
            console.error(err);
        } finally {
            setReceiptsLoading(false);
            setLoading(false);
        }
    };

    useEffect(() => {
        if (!showReceiptsModal) return;
        const timer = setTimeout(() => {
            fetchData(selectedBranchId, receiptPage, receiptPageSize, receiptSearch);
        }, receiptSearch.trim() ? 250 : 0);
        return () => clearTimeout(timer);
    }, [showReceiptsModal, selectedBranchId, receiptPage, receiptPageSize, receiptSearch]);

    const handleSaveEdit = async () => {
        if (!editingReceiptId) return;
        try {
            const original = collections.find(c => c.loanCollectionID === editingReceiptId);
            if (!original) return;

            const isBankOrChequeEdit = editData.paymentMode === 'Bank' || editData.paymentMode === 'Cheque';
            if (isBankOrChequeEdit && (!editData.bankAccountLedgerID || Number(editData.bankAccountLedgerID) <= 0)) {
                alert("बँक / चेक मोडसाठी कृपया वैध बँक जी.एल. खाते (Bank GL Account) निवडा.");
                return;
            }
            
            const payload = {
                ...original,
                collectionDate: editData.collectionDate,
                paymentMode: editData.paymentMode,
                bankAccountLedgerID: isBankOrChequeEdit ? Number(editData.bankAccountLedgerID) : null,
                bankName: isBankOrChequeEdit ? (editData.bankName || original.bankName || null) : null,
                chequeNo: isBankOrChequeEdit ? (editData.chequeNo !== undefined ? (editData.chequeNo || null) : (original.chequeNo || null)) : null,
                remarks: editData.remarks
            };
            
            await axios.put(`/api/LoanCollections/${editingReceiptId}`, payload);
            const updatedReceiptNo = String(original?.receiptNo || editData?.receiptNo || '');
            setEditingReceiptId(null);
            setSaveSuccessModal({
                title: 'पावती अपडेट झाली!',
                subtitle: 'पावती यशस्वीरित्या अपडेट झाली!',
                details: updatedReceiptNo ? [{ label: 'पावती क्र.', value: updatedReceiptNo, mono: true }] : undefined,
            });
            fetchTodaySummary();
            if (showReceiptsModal) fetchData();
        } catch (err: any) {
            console.error("Failed to update receipt", err);
            const msg = typeof err.response?.data === 'string'
                ? err.response.data
                : (err.response?.data?.message || "पावती अपडेट करताना त्रुटी आली.");
            alert(msg);
        }
    };

    const handleDeleteReceipt = async (id: number) => {
        if (window.confirm("तुम्हाला ही पावती खरोखर डिलीट करायची आहे का? (Are you sure you want to delete this receipt?)")) {
            try {
                await axios.delete(`/api/LoanCollections/${id}`);
                setSaveSuccessModal({
                    title: 'पावती डिलीट झाली!',
                    subtitle: 'पावती यशस्वीरित्या डिलीट झाली!',
                });
                fetchTodaySummary();
                if (showReceiptsModal) fetchData();
                await fetchAccounts();
                if (selectedAccount) {
                    selectLoanAccountById(selectedAccount.loanAccountID);
                }
            } catch (err: any) {
                console.error("Failed to delete receipt", err);
                alert(err.response?.data?.message || "पावती डिलीट करताना त्रुटी आली.");
            }
        }
    };

    const fetchAccounts = async () => {
        try {
            const params = new URLSearchParams(window.location.search);
            let cifStr = params.get('cifNo') || params.get('cif');
            let customerIdStr = params.get('customerId') || params.get('customerID');
            let memberIdStr = params.get('memberId') || params.get('memberID');
            let loanAccNo = params.get('loanAccountNo');
            let loanAccountIdStr = params.get('loanAccountId') || params.get('accountId');
            let customerNameStr = params.get('customerName');
            let legacyLoanNo = params.get('legacyLoanAccountNo') || params.get('legacyAccNo') || params.get('oldLoanAccountNo') || params.get('oldAccNo');

            // Also check universal sessionStorage transfer bridge
            if (!cifStr && !customerIdStr && !memberIdStr && !loanAccNo && !loanAccountIdStr && !legacyLoanNo) {
                try {
                    const rawBridge = sessionStorage.getItem('cbs_active_customer_transfer');
                    if (rawBridge) {
                        sessionStorage.removeItem('cbs_active_customer_transfer');
                        const bridgeData = JSON.parse(rawBridge);
                        if (bridgeData) {
                            cifStr = bridgeData.cifNo || bridgeData.cif;
                            customerIdStr = bridgeData.customerId ? String(bridgeData.customerId) : null;
                            memberIdStr = bridgeData.memberId ? String(bridgeData.memberId) : null;
                            loanAccNo = bridgeData.loanAccountNo || loanAccNo;
                            legacyLoanNo = bridgeData.legacyLoanAccountNo || bridgeData.legacyAccountNumber || legacyLoanNo;
                            customerNameStr = bridgeData.customerName || customerNameStr;
                        }
                    }
                } catch (e) {
                    console.error('Failed to read sessionStorage transfer:', e);
                }
            }

            // Safe property extractors
            const getAccCustId = (a: any) => Number(a.customerID ?? a.customerId ?? a.CustomerID ?? a.customer?.customerID ?? 0);
            const getAccMemId = (a: any) => Number(a.memberID ?? a.memberId ?? a.MemberID ?? a.member?.memberID ?? 0);
            const getAccCif = (a: any) => String(a.customer?.cifNo ?? a.cifNo ?? a.CIFNo ?? '').trim().toUpperCase();

            const cId = customerIdStr ? parseInt(customerIdStr, 10) : 0;
            const mId = memberIdStr ? parseInt(memberIdStr, 10) : 0;
            const targetAccId = loanAccountIdStr ? parseInt(loanAccountIdStr, 10) : 0;
            let fastTrackDone = false;

            // ⚡ FAST-TRACK 1: Direct targeted account ID lookup (~15-20ms)
            if (targetAccId > 0) {
                try {
                    const singleRes = await axios.get(`/api/LoanAccounts/${targetAccId}`);
                    if (singleRes.data && singleRes.data.loanAccountID) {
                        const acc = singleRes.data;
                        setAccounts([acc]);
                        selectLoanAccountById(acc.loanAccountID, [acc]);
                        setCustomerMatchingLoans([acc]);
                        fastTrackDone = true;
                    }
                } catch (err) {
                    console.warn('Fast-track targeted Loan lookup failed, falling back', err);
                }
            }
            // ⚡ FAST-TRACK 2: Direct targeted customer / member ID lookup (~20-30ms)
            else if (cId > 0 || mId > 0) {
                try {
                    const qParam = cId > 0 ? `customerId=${cId}` : `memberId=${mId}`;
                    const custRes = await axios.get(`/api/LoanAccounts?${qParam}`);
                    const active = (custRes.data || []).filter((a: any) => a.status === 'Active');
                    if (active.length > 0) {
                        setAccounts(active);
                        if (active.length === 1) {
                            selectLoanAccountById(active[0].loanAccountID, active);
                            setCustomerMatchingLoans(active);
                            setNoLoanFoundAlert(null);
                        } else {
                            setCustomerMatchingLoans(active);
                            const custName = customerNameStr || (active[0].customer ? `${active[0].customer.firstName || ''} ${active[0].customer.lastName || ''}`.trim() : 'कर्जदार खातेदार');
                            const primaryCif = cifStr || getAccCif(active[0]) || '-';
                            setMultiLoanCustomerInfo({
                                name: custName,
                                cifNo: primaryCif,
                                customerId: cId || getAccCustId(active[0])
                            });
                            const firstCustId = getAccCustId(active[0]);
                            const bKey = firstCustId ? `C_${firstCustId}` : (active[0].memberID ? `M_${active[0].memberID}` : `ACC_${active[0].loanAccountID}`);
                            setSelectedBorrowerKey(bKey);
                            if (firstCustId) setSelectedCustomerId(firstCustId);
                            setShowMultiLoanModal(true);
                            setNoLoanFoundAlert(null);
                        }
                        fastTrackDone = true;
                    }
                } catch (err) {
                    console.warn('Fast-track customer Loan lookup failed, falling back', err);
                }
            }

            if (!fastTrackDone) {
                const bIdParam = selectedBranchId ? `branchId=${selectedBranchId}&` : '';
                const res = await axios.get(`/api/LoanAccounts?${bIdParam}status=Active&lightweight=true`);
                const activeAccs = (res.data || []).filter((a: any) => a.status === 'Active');
                setAccounts(activeAccs);

            if (loanAccNo || legacyLoanNo) {
                const cleanLegacy = legacyLoanNo ? legacyLoanNo.trim().toLowerCase() : '';
                const matchedAcc = activeAccs.find((a: any) => 
                    (loanAccNo && a.loanAccountNo === loanAccNo) ||
                    (cleanLegacy && a.legacyAccountNumber && String(a.legacyAccountNumber).trim().toLowerCase() === cleanLegacy)
                );
                if (matchedAcc) {
                    selectLoanAccountById(matchedAcc.loanAccountID, activeAccs);
                    setCustomerMatchingLoans([matchedAcc]);
                }
            } else if (cifStr || customerIdStr || memberIdStr) {
                const cId = customerIdStr ? parseInt(customerIdStr, 10) : 0;
                const mId = memberIdStr ? parseInt(memberIdStr, 10) : 0;
                const cleanCif = cifStr ? cifStr.trim().toUpperCase() : '';
                const cleanDigits = cleanCif ? cleanCif.replace(/\D/g, '') : '';

                // Tiered CIF-First Matching
                let matched: LoanAccount[] = [];

                // Tier 1: CIF Match
                if (cleanCif) {
                    matched = activeAccs.filter((a: any) => {
                        const aCif = getAccCif(a);
                        if (!aCif) return false;
                        if (aCif === cleanCif) return true;
                        if (cleanDigits && aCif.replace(/\D/g, '') === cleanDigits) return true;
                        return false;
                    });
                }

                // Tier 2: CustomerID Match
                if (matched.length === 0 && cId > 0) {
                    matched = activeAccs.filter((a: any) => getAccCustId(a) === cId);
                }

                // Tier 3: MemberID Match
                if (matched.length === 0 && mId > 0) {
                    matched = activeAccs.filter((a: any) => getAccMemId(a) === mId || getAccCustId(a) === mId);
                }

                if (matched.length === 1) {
                    selectLoanAccountById(matched[0].loanAccountID, activeAccs);
                    setCustomerMatchingLoans(matched);
                    setNoLoanFoundAlert(null);
                } else if (matched.length > 1) {
                    setCustomerMatchingLoans(matched);
                    const custName = customerNameStr || (matched[0].customer ? `${matched[0].customer.firstName || ''} ${matched[0].customer.lastName || ''}`.trim() : (matched[0].member ? `${matched[0].member.firstName || ''} ${matched[0].member.lastName || ''}`.trim() : 'कर्जदार खातेदार'));
                    const primaryCif = cleanCif || getAccCif(matched[0]) || '-';
                    setMultiLoanCustomerInfo({
                        name: custName,
                        cifNo: primaryCif,
                        customerId: cId || getAccCustId(matched[0])
                    });
                    const firstCustId = getAccCustId(matched[0]);
                    const bKey = firstCustId ? `C_${firstCustId}` : (matched[0].memberID ? `M_${matched[0].memberID}` : `ACC_${matched[0].loanAccountID}`);
                    setSelectedBorrowerKey(bKey);
                    if (firstCustId) setSelectedCustomerId(firstCustId);

                    setShowMultiLoanModal(true);
                    setNoLoanFoundAlert(null);
                } else {
                    setCustomerMatchingLoans([]);
                    const identifier = cleanCif ? `CIF: ${cleanCif}` : (cId ? `ID: ${cId}` : `Member: ${mId}`);
                    setNoLoanFoundAlert(`निवडलेल्या खातेदाराचे (${customerNameStr || identifier}) कोणतेही सक्रिय कर्ज खाते आढळले नाही.`);
                }
            }
        }
    } catch (err) {
        console.error(err);
    }
    };

    const fetchLedgers = async () => {
        try {
            const [allRes, feeRes] = await Promise.allSettled([
                axios.get('/api/Ledgers'),
                axios.get('/api/LoanCollections/fee-ledgers')
            ]);
            if (allRes.status === 'fulfilled' && Array.isArray(allRes.value.data)) {
                setLedgers(allRes.value.data);
            }
            if (feeRes.status === 'fulfilled' && Array.isArray(feeRes.value.data)) {
                setFeeIncomeLedgers(feeRes.value.data);
            }
        } catch (err) {
            console.error(err);
        }
    };

    const handleSelectLoanFromModal = (acc: LoanAccount) => {
        selectLoanAccountById(acc.loanAccountID);
        setShowMultiLoanModal(false);
    };

    const selectLoanAccountById = async (accId: number, accountList?: LoanAccount[]) => {
        const pool = accountList && accountList.length > 0 ? accountList : accounts;
        const acc = pool.find(a => a.loanAccountID === accId);
        if (!acc) return;

        const accSchemeId = acc.loanRateID || acc.loanRate?.loanRateID;
        if (accSchemeId && selectedSchemeId !== accSchemeId) {
            setSelectedSchemeId(accSchemeId);
        }

        setSelectedAccount(acc);
        const custId = acc.customerID || acc.customer?.customerID;
        const bKey = custId ? `C_${custId}` : (acc.memberID ? `M_${acc.memberID}` : `ACC_${acc.loanAccountID}`);
        setSelectedBorrowerKey(bKey);
        setSelectedCustomerId(custId || null);
        (window as any).selectedLoanCustomerId = custId;
        (window as any).selectedLoanAccountId = acc.loanAccountID;
        (window as any).selectedLoanMemberId = acc.memberID;
        setFormData(p => ({ ...p, loanAccountID: acc.loanAccountID, fees: [] }));
        setShowFeesPanel(false);
        setAccountDetails(null);
        setNpaStatus(null);

        if (custId && Number(custId) !== Number(selectedCustomerId)) {
            if (formData.paymentMode === 'Pigmy Transfer') {
                fetchCustomerPigmyAccounts(Number(custId));
            }
            if (formData.paymentMode === 'Saving Transfer') {
                fetchCustomerSavingAccounts(Number(custId));
            }
        }

        fetchNextReceiptNo(selectedBranchId, acc.loanAccountID);
        if (acc.loanRate) {
            calculateInterest(acc, formData.collectionDate || new Date().toISOString().split('T')[0], []);
        }

        try {
            const targetAsOf = formData.collectionDate || activeBusinessDate;
            lastFetchedAsOfRef.current = `${accId}|${targetAsOf}`;
            const [scheduleOutcome, npaOutcome] = await Promise.allSettled([
                axios.get(`/api/LoanAccounts/${accId}/AccountDetailsAndSchedule?asOfDate=${encodeURIComponent(targetAsOf)}`),
                axios.get(`/api/Npa/status/${accId}`)
            ]);

            if (scheduleOutcome.status === 'fulfilled' && scheduleOutcome.value?.data) {
                const data = scheduleOutcome.value.data;
                setAccountDetails(data);
                setSelectedAccount(prev => {
                    if (!prev || prev.loanAccountID !== accId) return prev;
                    return {
                        ...prev,
                        principalBalance: data.currentPrincipalBalance !== undefined ? data.currentPrincipalBalance : prev.principalBalance,
                        purePrincipalBalance: data.purePrincipalBalance !== undefined ? data.purePrincipalBalance : prev.purePrincipalBalance,
                        capitalizedInterestAmount: data.capitalizedInterestAmount !== undefined ? data.capitalizedInterestAmount : prev.capitalizedInterestAmount,
                        capitalizedRecoveryCharges: data.capitalizedRecoveryCharges !== undefined ? data.capitalizedRecoveryCharges : prev.capitalizedRecoveryCharges,
                        interestBalance: data.currentInterestBalance !== undefined ? data.currentInterestBalance : prev.interestBalance,
                        overdueInterestBalance: data.currentOverdueInterestBalance !== undefined ? data.currentOverdueInterestBalance : prev.overdueInterestBalance,
                        sanctionedAmount: data.sanctionedAmount !== undefined ? data.sanctionedAmount : prev.sanctionedAmount,
                        loanDisbursementDate: data.disbursementDate || prev.loanDisbursementDate,
                        lastInstallmentPaidDate: data.lastInstallmentPaidDate !== undefined ? data.lastInstallmentPaidDate : prev.lastInstallmentPaidDate,
                        lastInterestPostingDate: data.lastInterestPostingDate !== undefined ? data.lastInterestPostingDate : prev.lastInterestPostingDate
                    };
                });
            } else if (scheduleOutcome.status === 'rejected') {
                console.error("Failed to fetch schedule", scheduleOutcome.reason);
                setAccountDetails(null);
            }

            if (npaOutcome.status === 'fulfilled' && npaOutcome.value?.data) {
                setNpaStatus(npaOutcome.value.data);
            } else if (npaOutcome.status === 'rejected' && npaOutcome.reason?.response?.status !== 404) {
                console.error("Failed to fetch NPA status", npaOutcome.reason);
            }
        } catch (err) {
            console.error("Failed to fetch schedule", err);
            setAccountDetails(null);
        }
    };

    useEffect(() => {
        if (!selectedCustomerId) return;
        if (formData.paymentMode === 'Pigmy Transfer') {
            fetchCustomerPigmyAccounts(Number(selectedCustomerId));
        } else if (formData.paymentMode === 'Saving Transfer') {
            fetchCustomerSavingAccounts(Number(selectedCustomerId));
        }
    }, [formData.paymentMode, selectedCustomerId]);

    useEffect(() => {
        if (isPassingMode || !selectedAccount?.loanAccountID) return;
        const accId = selectedAccount.loanAccountID;
        const targetAsOf = formData.collectionDate || activeBusinessDate;
        const fetchKey = `${accId}|${targetAsOf}`;
        if (lastFetchedAsOfRef.current === fetchKey) return;

        lastFetchedAsOfRef.current = fetchKey;
        let cancelled = false;
        axios
            .get(`/api/LoanAccounts/${accId}/AccountDetailsAndSchedule?asOfDate=${encodeURIComponent(targetAsOf)}`)
            .then((res) => {
                if (!cancelled && res.data && lastFetchedAsOfRef.current === fetchKey) {
                    setAccountDetails(res.data);
                }
            })
            .catch((err) => {
                if (!cancelled) console.error('Failed to refresh penal dues for collectionDate:', err);
            });
        return () => {
            cancelled = true;
        };
    }, [formData.collectionDate, selectedAccount?.loanAccountID, isPassingMode, activeBusinessDate]);

    const handleSchemeChange = (schemeId: number | null) => {
        setSelectedSchemeId(schemeId);

        if (!schemeId) {
            setSelectedBorrowerKey(null);
            setSelectedCustomerId(null);
            setSelectedAccount(null);
            setAccountDetails(null);
            setNpaStatus(null);
            (window as any).selectedLoanCustomerId = undefined;
            (window as any).selectedLoanAccountId = undefined;
            (window as any).selectedLoanMemberId = undefined;
            setFormData(p => ({ ...p, loanAccountID: undefined }));
            return;
        }

        // If a borrower is already selected, verify if they have any loans in this new scheme
        if (selectedBorrowerKey || selectedCustomerId) {
            const matchingBorrowerLoans = accounts.filter((a: any) => {
                const custId = Number(a.customerID || a.customer?.customerID || a.memberID || 0);
                const belongsToBorrower = (selectedCustomerId && custId === Number(selectedCustomerId)) ||
                    (selectedBorrowerKey && (
                        selectedBorrowerKey === `C_${custId}` || 
                        selectedBorrowerKey === `M_${a.memberID}` || 
                        selectedBorrowerKey === `ACC_${a.loanAccountID}`
                    ));
                if (!belongsToBorrower) return false;
                const rId = a.loanRateID || a.loanRate?.loanRateID;
                return Number(rId) === Number(schemeId);
            });

            if (matchingBorrowerLoans.length === 0) {
                // Current borrower has no loans in this scheme -> reset selection cleanly
                setSelectedBorrowerKey(null);
                setSelectedCustomerId(null);
                setSelectedAccount(null);
                setAccountDetails(null);
                setNpaStatus(null);
                (window as any).selectedLoanCustomerId = undefined;
                (window as any).selectedLoanAccountId = undefined;
                (window as any).selectedLoanMemberId = undefined;
                setFormData(p => ({ ...p, loanAccountID: undefined }));
            } else if (matchingBorrowerLoans.length === 1) {
                // Exactly 1 loan in this scheme -> auto-select it!
                selectLoanAccountById(matchingBorrowerLoans[0].loanAccountID);
            } else {
                // Multiple loans in this scheme -> keep account unset so the inline grid prompts user
                setSelectedAccount(null);
                setAccountDetails(null);
                setNpaStatus(null);
                (window as any).selectedLoanAccountId = undefined;
                setFormData(p => ({ ...p, loanAccountID: undefined }));
            }
        }
    };

    const findMatchingLoanBySearchQuery = (customerLoans: LoanAccount[], rawQuery?: string): LoanAccount | null => {
        const q = (rawQuery || '').trim().toLowerCase();
        if (!q || customerLoans.length <= 1) return null;

        // If the query contains Marathi/English name letters (and is not a numeric account code), user searched by customer name -> do NOT auto-select
        const hasNameLetters = /[a-zA-Z\u0900-\u097F]/.test(q) && !q.startsWith('00');
        if (hasNameLetters) {
            return null;
        }

        const qDigits = q.replace(/\D/g, '');
        if (!qDigits) return null;

        // 1. Exact match on legacyAccountNumber (e.g. "2057")
        const exactLegacyMatches = customerLoans.filter(l => {
            const leg = (l.legacyAccountNumber || '').trim().toLowerCase();
            const legDigits = leg.replace(/\D/g, '');
            return leg === q || (legDigits && legDigits === qDigits);
        });
        if (exactLegacyMatches.length === 1) {
            return exactLegacyMatches[0];
        }

        // 2. Exact match on full loanAccountNo or formatted 14-digit loanAccountNo
        const exactLoanNoMatches = customerLoans.filter(l => {
            const rawNo = (l.loanAccountNo || '').trim().toLowerCase();
            const noDigits = rawNo.replace(/\D/g, '');
            return rawNo === q || (noDigits && noDigits === qDigits);
        });
        if (exactLoanNoMatches.length === 1) {
            return exactLoanNoMatches[0];
        }

        // 3. Match on trailing serial part of 14-digit loanAccountNo (e.g. "000069" or "012050000069")
        if (qDigits.length >= 3) {
            const suffixLoanMatches = customerLoans.filter(l => {
                const noDigits = (l.loanAccountNo || '').replace(/\D/g, '');
                return noDigits.endsWith(qDigits);
            });
            if (suffixLoanMatches.length === 1) {
                return suffixLoanMatches[0];
            }
        }

        // 4. Unique substring match on legacyAccountNumber (only if it does NOT match customer's mobile or CIF)
        const sampleCust = customerLoans[0]?.customer;
        const custMobile = (sampleCust?.mobileNo || '').replace(/\D/g, '');
        const custCifDigits = (sampleCust?.cifNo || '').replace(/\D/g, '');
        const custLegacyCifDigits = ((sampleCust as any)?.legacyCustomerNo || '').replace(/\D/g, '');
        const isCustomerIdentifierQuery =
            (custMobile && custMobile.includes(qDigits)) ||
            (custCifDigits && custCifDigits === qDigits) ||
            (custLegacyCifDigits && custLegacyCifDigits === qDigits);

        if (!isCustomerIdentifierQuery) {
            const partialLegacyMatches = customerLoans.filter(l => {
                const leg = (l.legacyAccountNumber || '').trim().toLowerCase();
                return leg.includes(q);
            });
            if (partialLegacyMatches.length === 1) {
                return partialLegacyMatches[0];
            }
        }

        return null;
    };

    const handleCustomerSelect = (customerId: number | '', searchQuery?: string) => {
        const cId = customerId ? Number(customerId) : null;
        setSelectedCustomerId(cId);
        (window as any).selectedLoanCustomerId = cId || undefined;

        if (!cId) {
            setSelectedBorrowerKey(null);
            setSelectedAccount(null);
            setAccountDetails(null);
            setNpaStatus(null);
            setCustomerPigmyAccounts([]);
            setSelectedPigmyAccount(null);
            setCustomerSavingAccounts([]);
            setSelectedSavingAccount(null);
            setSavingAccountSourceType('SELF');
            setOtherSavingSearchQuery('');
            setOtherSavingSearchResults([]);
            (window as any).selectedLoanAccountId = undefined;
            (window as any).selectedLoanMemberId = undefined;
            setFormData(p => ({ ...p, loanAccountID: undefined, sourcePigmyAccountID: undefined, transferFromPigmyAccountNo: undefined, sourceSavingAccountID: undefined, transferFromSavingAccountNo: undefined, savingCustomerName: undefined }));
            return;
        }

        setSelectedBorrowerKey(`C_${cId}`);
        if (formData.paymentMode === 'Pigmy Transfer') {
            fetchCustomerPigmyAccounts(cId);
        }
        if (formData.paymentMode === 'Saving Transfer') {
            fetchCustomerSavingAccounts(cId);
        }

        // Loans of this customer matching the chosen scheme
        const loans = accounts.filter((a: any) => {
            const custId = Number(a.customerID || a.customer?.customerID || a.memberID || 0);
            if (custId !== cId) return false;
            if (selectedSchemeId) {
                const rId = a.loanRateID || a.loanRate?.loanRateID;
                return Number(rId) === Number(selectedSchemeId);
            }
            return true;
        });

        if (loans.length === 1) {
            selectLoanAccountById(loans[0].loanAccountID);
        } else {
            // Check if the user searched by a specific loan account number (e.g. old loan no "2057" or 14-digit loan no)
            const matchedLoan = findMatchingLoanBySearchQuery(loans, searchQuery);
            if (matchedLoan) {
                selectLoanAccountById(matchedLoan.loanAccountID);
            } else {
                // User searched by customer name / CIF / mobile: do not auto-select, show inline multi-loan grid
                setSelectedAccount(null);
                setAccountDetails(null);
                setNpaStatus(null);
                (window as any).selectedLoanAccountId = undefined;
                setFormData(p => ({ ...p, loanAccountID: undefined }));
            }
        }
    };

    const handleMemberChange = (e: any) => {
        const val = e?.target?.value || e;
        if (!val) {
            handleCustomerSelect('');
            return;
        }
        if (typeof val === 'number') {
            handleCustomerSelect(val);
        } else {
            const numericId = parseInt(String(val).replace(/\D/g, ''), 10);
            handleCustomerSelect(numericId || '');
        }
    };

    const handleLoanAccountSelect = (e: any) => {
        const val = e.target.value;
        if (!val) {
            setSelectedAccount(null);
            setAccountDetails(null);
            setNpaStatus(null);
            setFormData(p => ({ ...p, loanAccountID: undefined }));
            return;
        }
        selectLoanAccountById(parseInt(val));
    };

    const getInterestStartDate = (acc: any): string | null => {
        if (!acc) return null;

        const candidates: Array<{ date: Date; dateStr: string }> = [];

        const addCandidate = (dStr: string | undefined | null) => {
            if (!dStr) return;
            const d = parseDateSafe(dStr);
            if (!isNaN(d.getTime())) {
                candidates.push({ date: d, dateStr: dStr });
            }
        };

        addCandidate(acc.lastInterestPostingDate || accountDetails?.lastInterestPostingDate);
        addCandidate(acc.lastInstallmentPaidDate || accountDetails?.lastInstallmentPaidDate);

        let latest: { date: Date; dateStr: string } | null = null;
        for (const c of candidates) {
            if (!latest || c.date.getTime() > latest.date.getTime()) {
                latest = c;
            }
        }

        // Priority 1: Explicit last interest posting date or last installment paid date
        if (latest) {
            return latest.dateStr;
        }

        // Priority 2: For opening balance loans where 31/03 interest was already booked into opening receivable/capitalized interest,
        // start new interest calculation from openingDate (31/03/2026).
        const hasOpeningBookedInterest =
            ((acc.interestBalance || 0) > 0) ||
            ((acc.capitalizedInterestAmount || 0) > 0) ||
            ((accountDetails?.currentInterestBalance || 0) > 0);

        if (acc.isOpeningBalance && hasOpeningBookedInterest && acc.openingDate) {
            return acc.openingDate;
        }

        // Priority 3: For Flat-rate multi-installment scheduled loans where earlier installments are fully 'Paid', use the latest paid installment's dueDate
        const loanRate = acc.loanRate;
        const isFlatMethod = Boolean(
            loanRate &&
            (loanRate.interestCalculationMethod?.toLowerCase().includes("flat") || loanRate.interestCalculationMethod?.includes("फ्लॅट"))
        );
        const isDailyReducing = !isFlatMethod;
        if (!isDailyReducing && accountDetails?.schedule && accountDetails.schedule.length > 1) {
            const paidInsts = accountDetails.schedule.filter(s => s.status === 'Paid');
            if (paidInsts.length > 0) {
                const lastPaidInst = paidInsts[paidInsts.length - 1];
                if (lastPaidInst?.dueDate) {
                    return lastPaidInst.dueDate;
                }
            }
        }

        // Priority 4: Actual Loan Disbursement Date, falling back to Opening Date
        return acc.loanDisbursementDate || accountDetails?.disbursementDate || acc.openingDate || null;
    };

    // Core banking day count: (toDate - fromDate) inherently counts 1 day per night held (first day included, payment day excluded)
    // E.g., 05/04/2026 to 30/06/2026 = 86 days.
    const calculateElapsedDays = (fromDateStr: string | Date | null | undefined, toDateVal: string | Date | null | undefined): number => {
        if (!fromDateStr) return 0;
        const fromDate = parseDateSafe(fromDateStr);
        fromDate.setHours(0, 0, 0, 0);
        const toDate = parseDateSafe(toDateVal || new Date());
        toDate.setHours(0, 0, 0, 0);

        const rawDiffDays = Math.round((toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24));
        if (rawDiffDays <= 0) return 0;

        // Core banking standard: (toDate - fromDate) inherently includes the first day and excludes the payment day.
        // If an institution explicitly configures both boundary dates to be included, add 1:
        const isIncludeBothDays = sanstha?.loanInterestDayCountMethod === 'IncludeBothDays' || sanstha?.loanInterestDayCountMethod === 'IncludePaymentDay';
        return isIncludeBothDays ? rawDiffDays + 1 : rawDiffDays;
    };

    // Helper to split Current Principal Balance (चालू मुद्दल बाकी) into Pure Principal (मुद्दल) + Posted/Capitalized Interest (व्याज) + Capitalized Recovery/Postage Charges (वसूली/पोसटेज खर्च)
    const getPrincipalAndPostedInterestSplit = (acc: any, details?: AccountDetailsAndSchedule | null) => {
        if (!acc) return { totalBalance: 0, purePrincipal: 0, postedInterest: 0, capCharges: 0 };
        const totalBalance = details?.currentPrincipalBalance !== undefined ? details.currentPrincipalBalance : (acc.principalBalance || 0);
        const baseDisbursed = details?.totalDisbursedAmount || details?.sanctionedAmount || acc.sanctionedAmount || 0;
        const explicitCapCharges = details?.capitalizedRecoveryCharges !== undefined
            ? details.capitalizedRecoveryCharges
            : (acc.capitalizedRecoveryCharges || 0);
        const capCharges = Math.min(totalBalance, Math.max(0, explicitCapCharges));
        const maxNonChargeBalance = Math.max(0, totalBalance - capCharges);

        const explicitCapInt = details?.capitalizedInterestAmount !== undefined
            ? details.capitalizedInterestAmount
            : (acc.capitalizedInterestAmount || 0);
        const explicitPurePrin = details?.purePrincipalBalance !== undefined
            ? details.purePrincipalBalance
            : (acc.purePrincipalBalance || 0);

        let postedInterest = 0;
        let purePrincipal = maxNonChargeBalance;

        if (explicitCapInt > 0) {
            postedInterest = Math.min(maxNonChargeBalance, explicitCapInt);
            purePrincipal = Math.max(0, maxNonChargeBalance - postedInterest);
        } else if (baseDisbursed > 0 && maxNonChargeBalance > baseDisbursed) {
            purePrincipal = (explicitPurePrin > 0 && explicitPurePrin < maxNonChargeBalance) ? explicitPurePrin : baseDisbursed;
            postedInterest = Math.max(0, maxNonChargeBalance - purePrincipal);
        } else if (explicitPurePrin > 0 && explicitPurePrin < maxNonChargeBalance) {
            purePrincipal = explicitPurePrin;
            postedInterest = Math.max(0, maxNonChargeBalance - purePrincipal);
        }

        return {
            totalBalance: Math.round(totalBalance * 100) / 100,
            purePrincipal: Math.round(purePrincipal * 100) / 100,
            postedInterest: Math.round(postedInterest * 100) / 100,
            capCharges: Math.round(capCharges * 100) / 100
        };
    };

    // Helper to compute Overdue Principal (थकीत मुद्दल), 1-Installment Principal (१ हप्ता मुद्दल), and Collectible Principal (वसूलपात्र मुद्दल)
    const getPrincipalDuesBreakdown = (acc: any, dateVal: string | Date | null | undefined) => {
        if (!acc) return { paikiThakbaki: 0, vasulpatra: 0, oneInstallmentPrincipal: 0, regularInstallmentAmount: 0, isMultiInstallmentLoan: false };
        const yeneBaki = accountDetails?.currentPrincipalBalance !== undefined ? accountDetails.currentPrincipalBalance : (acc.principalBalance || 0);
        const { purePrincipal, postedInterest, capCharges } = getPrincipalAndPostedInterestSplit(acc, accountDetails);
        const collectionDateObj = parseDateSafe(dateVal || new Date());
        collectionDateObj.setHours(0, 0, 0, 0);

        const scheduleList = accountDetails?.schedule || [];
        const firstSchedulePrin = scheduleList.length > 0
            ? (scheduleList[0].principalAmount || scheduleList[0].totalInstallment || 0)
            : 0;
        const regularInstallmentAmount = (acc.installmentAmount && acc.installmentAmount > 0)
            ? acc.installmentAmount
            : firstSchedulePrin;

        // Multi-installment loan if schedule has > 1 installment, or if configured installment is smaller than pure principal
        const isMultiInstallmentLoan =
            scheduleList.length > 1 ||
            (regularInstallmentAmount > 0 && purePrincipal > 0 && regularInstallmentAmount < purePrincipal - 0.5);

        let paikiThakbaki = 0;
        let oneInstallmentPrincipal = 0;
        let vasulpatra = 0;

        if (scheduleList.length > 0) {
            const validUnpaidSchedule = scheduleList.filter(s => {
                if (s.status === 'Paid') return false;
                if (acc.isOpeningBalance && acc.openingDate) {
                    const dueDateObj = parseDateSafe(s.dueDate);
                    dueDateObj.setHours(0, 0, 0, 0);
                    const openingDateObj = parseDateSafe(acc.openingDate);
                    openingDateObj.setHours(0, 0, 0, 0);
                    if (dueDateObj <= openingDateObj) return false;
                }
                return true;
            });

            const overdueInstallments = validUnpaidSchedule.filter(s => {
                const dueDateObj = parseDateSafe(s.dueDate);
                dueDateObj.setHours(0, 0, 0, 0);
                return dueDateObj <= collectionDateObj;
            });

            const firstUnpaid = validUnpaidSchedule[0] || scheduleList.find(s => s.status !== 'Paid');
            if (firstUnpaid) {
                const nextP = firstUnpaid.remainingPrincipal !== undefined ? firstUnpaid.remainingPrincipal : (firstUnpaid.principalAmount || 0);
                oneInstallmentPrincipal = nextP > 0 ? nextP : (regularInstallmentAmount || yeneBaki);
            } else {
                oneInstallmentPrincipal = regularInstallmentAmount || yeneBaki;
            }

            if (overdueInstallments.length > 0) {
                paikiThakbaki = overdueInstallments.reduce(
                    (sum, s) => sum + (s.remainingPrincipal !== undefined ? s.remainingPrincipal : (s.principalAmount || 0)),
                    0
                );
                vasulpatra = paikiThakbaki;
            } else {
                vasulpatra = oneInstallmentPrincipal;
            }
        } else {
            oneInstallmentPrincipal = regularInstallmentAmount || yeneBaki;
            vasulpatra = oneInstallmentPrincipal;
        }

        // Only include posted/capitalized interest in collectible/1-installment balance for single-bullet loans (e.g. सोनेतारण कर्ज 1 installment)
        if (!isMultiInstallmentLoan && postedInterest > 0) {
            oneInstallmentPrincipal = Math.min(yeneBaki, oneInstallmentPrincipal + postedInterest);
            vasulpatra = Math.min(yeneBaki, vasulpatra + postedInterest);
        }

        // Always include Capitalized Recovery/Postage Charges added into PrincipalBalance inside overdue & collectible principal
        if (capCharges > 0) {
            paikiThakbaki = Math.min(yeneBaki, paikiThakbaki + capCharges);
            vasulpatra = Math.min(yeneBaki, vasulpatra + capCharges);
        }

        // If past Maturity Date (परतफेड दि. ओलांडली), full PrincipalBalance is overdue
        if (acc.maturityDate) {
            const matObj = parseDateSafe(acc.maturityDate);
            matObj.setHours(0, 0, 0, 0);
            if (!isNaN(matObj.getTime()) && matObj <= collectionDateObj && yeneBaki > 0) {
                paikiThakbaki = Math.max(paikiThakbaki, yeneBaki);
                vasulpatra = Math.max(vasulpatra, yeneBaki);
            }
        }

        paikiThakbaki = Math.min(yeneBaki, Math.max(0, paikiThakbaki));
        oneInstallmentPrincipal = Math.min(yeneBaki, Math.max(0, oneInstallmentPrincipal));
        vasulpatra = Math.min(yeneBaki, Math.max(0, vasulpatra));
        return { paikiThakbaki, vasulpatra, oneInstallmentPrincipal, regularInstallmentAmount, isMultiInstallmentLoan };
    };

    const getEffectivePenalBreakdown = (acc: any) => {
        const bookedPenal = accountDetails?.currentOverdueInterestBalance !== undefined
            ? accountDetails.currentOverdueInterestBalance
            : (acc?.overdueInterestBalance || 0);
        const accruedPenal = accountDetails?.accruedPenalInterest || 0;
        const totalPenal = Math.round((Math.max(0, bookedPenal) + Math.max(0, accruedPenal)) * 100) / 100;
        const penalDays = accountDetails?.penalOverdueDays || 0;
        const penalRate = accountDetails?.penalInterestRate ?? acc?.loanRate?.overdueInterestRate ?? 0;
        const allowManualPenal = accountDetails?.allowManualPenalInRecovery ?? acc?.loanRate?.allowManualPenalInRecovery ?? true;
        return { bookedPenal, accruedPenal, totalPenal, penalDays, penalRate, allowManualPenal };
    };

    const getFeesSum = (fees?: LoanCollectionFee[]) =>
        Math.round(((fees || []).reduce((acc, f) => acc + (Number(f.amount) || 0), 0)) * 100) / 100;

    const getTargetFeesDueSum = (fees?: LoanCollectionFee[], resetAutoOverrides: boolean = false) =>
        Math.round(
            ((fees || []).reduce((acc, f) => {
                if (f._autoFeeType && (resetAutoOverrides || !f._isManualFeeOverride)) {
                    return acc + (Number(f._autoNetDue ?? f.amount) || 0);
                }
                return acc + (Number(f.amount) || 0);
            }, 0)) * 100
        ) / 100;

    const calculateInterest = (acc: any, dateStr: string, feesOverride?: LoanCollectionFee[]) => {
        if (!acc) return;
        const loanRate = acc.loanRate;
        const isFlatMethod = Boolean(
            loanRate &&
            (loanRate.interestCalculationMethod?.toLowerCase().includes("flat") || loanRate.interestCalculationMethod?.includes("फ्लॅट"))
        );
        const isDailyReducing = !isFlatMethod;

        const rate = acc.loanRate?.interestRate || acc.interestRate || 0;
        const principal = accountDetails?.currentPrincipalBalance !== undefined ? accountDetails.currentPrincipalBalance : (acc.principalBalance || 0);
        const yeneVyaj = accountDetails?.currentInterestBalance !== undefined ? accountDetails.currentInterestBalance : (acc.interestBalance || 0);
        const { totalPenal: penal } = getEffectivePenalBreakdown(acc);

        const { oneInstallmentPrincipal } = getPrincipalDuesBreakdown(acc, dateStr);
        const installment = oneInstallmentPrincipal > 0 ? oneInstallmentPrincipal : Math.min(principal, acc.installmentAmount || principal);

        let currentInterestDue = 0;
        if (!isDailyReducing && accountDetails?.schedule && accountDetails.schedule.length > 0) {
            const collectionDateObj = parseDateSafe(dateStr || new Date());
            collectionDateObj.setHours(0, 0, 0, 0);

            const overdueInstallments = accountDetails.schedule.filter(s => {
                const dueDateObj = parseDateSafe(s.dueDate);
                dueDateObj.setHours(0, 0, 0, 0);
                if (acc.isOpeningBalance && acc.openingDate) {
                    const openingDateObj = parseDateSafe(acc.openingDate);
                    openingDateObj.setHours(0, 0, 0, 0);
                    if (dueDateObj <= openingDateObj) return false;
                }
                return dueDateObj <= collectionDateObj && s.status !== 'Paid';
            });

            if (overdueInstallments.length > 0) {
                currentInterestDue = overdueInstallments.reduce((sum, s) => sum + (s.interestAmount || 0), 0);
            } else {
                const nextInstallment = accountDetails.schedule.find(s => s.status !== 'Paid');
                if (nextInstallment) {
                    currentInterestDue = nextInstallment.interestAmount || 0;
                }
            }
        } else {
            const fromDateStr = getInterestStartDate(acc);
            if (fromDateStr) {
                const diffDays = calculateElapsedDays(fromDateStr, dateStr || new Date());
                if (diffDays > 0) {
                    currentInterestDue = Math.round((principal * rate * diffDays) / 36500);
                }
            }
        }

        // Auto-select 1 Installment (१ हप्ता): Gold/Scheme Charges FIRST + 1 Installment principal + old receivable interest + current days/schedule interest + penalty
        const effectiveFees = (feesOverride !== undefined ? feesOverride : (formData.fees || [])).map(f =>
            f._autoFeeType ? { ...f, _isManualFeeOverride: false } : f
        );
        const currentFeesSum = getTargetFeesDueSum(effectiveFees, true);
        const totalDue = Math.round((installment + yeneVyaj + currentInterestDue + penal + currentFeesSum) * 100) / 100;
        setIsManualInterestOverride(false);
        autoApportion(totalDue, effectiveFees, acc, dateStr, false);
    };

    // Watch for collectionDate and accountDetails changes to recalculate interest, penal dues, and Gold Loan auto-scheme charges
    useEffect(() => {
        if (isPassingMode) return;
        if (selectedAccount) {
            const targetDate = formData.collectionDate || new Date().toISOString().split('T')[0];
            if (accountDetails) {
                const manualFees = (formData.fees || []).filter(f => !f._autoFeeType);
                const autoGoldFees: LoanCollectionFee[] = (accountDetails.isGoldLoanScheme && Array.isArray(accountDetails.autoSchemeCharges))
                    ? accountDetails.autoSchemeCharges
                        .filter(c => (Number(c.netDueAmount) || 0) > 0 && (Number(c.ledgerID) || 0) > 0)
                        .map(c => {
                            const netDueRounded = Math.round((Number(c.netDueAmount) || 0) * 100) / 100;
                            return {
                                ledgerID: Number(c.ledgerID),
                                amount: netDueRounded,
                                _autoFeeType: c.feeType,
                                _autoLabel: c.labelMarathi,
                                _autoRate: c.ratePercent,
                                _autoBasis: c.basis,
                                _autoDays: c.days,
                                _autoGross: c.grossCalculatedAmount,
                                _autoAlreadyPaid: c.alreadyPaidAmount,
                                _autoNetDue: netDueRounded,
                                _isManualFeeOverride: false
                            };
                        })
                    : [];
                const mergedFees = [...autoGoldFees, ...manualFees];
                if (manualFees.length === 0) {
                    setShowFeesPanel(false);
                }
                calculateInterest(selectedAccount, targetDate, mergedFees);
            } else {
                calculateInterest(selectedAccount, targetDate);
            }
        }
    }, [formData.collectionDate, accountDetails, selectedAccount]);

    const applyQuickAmount = (type: '1_INST' | 'OVERDUE_ONLY' | 'INTEREST_ONLY' | 'FULL_DUE') => {
        const account = selectedAccount;
        if (!account) return;
        setIsManualInterestOverride(false);
        const dateStr = formData.collectionDate || new Date().toISOString().split('T')[0];
        const { totalPenal: penal } = getEffectivePenalBreakdown(account);
        const yeneVyaj = accountDetails?.currentInterestBalance !== undefined ? accountDetails.currentInterestBalance : (account.interestBalance || 0);

        const loanRate = account.loanRate;
        const isFlatMethod = Boolean(
            loanRate &&
            (loanRate.interestCalculationMethod?.toLowerCase().includes("flat") || loanRate.interestCalculationMethod?.includes("फ्लॅट"))
        );
        const isDailyReducing = !isFlatMethod;

        let currentInterestDue = 0;
        const { paikiThakbaki, vasulpatra, oneInstallmentPrincipal } = getPrincipalDuesBreakdown(account, dateStr);

        if (!isDailyReducing && accountDetails?.schedule && accountDetails.schedule.length > 0) {
            const collectionDateObj = parseDateSafe(dateStr);
            collectionDateObj.setHours(0, 0, 0, 0);

            const overdueInstallments = accountDetails.schedule.filter(s => {
                const dueDateObj = parseDateSafe(s.dueDate);
                dueDateObj.setHours(0, 0, 0, 0);
                if (account.isOpeningBalance && account.openingDate) {
                    const openingDateObj = parseDateSafe(account.openingDate);
                    openingDateObj.setHours(0, 0, 0, 0);
                    if (dueDateObj <= openingDateObj) return false;
                }
                return dueDateObj <= collectionDateObj && s.status !== 'Paid';
            });

            let targetInstallments: any[] = [];
            if (overdueInstallments.length > 0) {
                targetInstallments = overdueInstallments;
            } else {
                const nextInstallment = accountDetails.schedule.find(s => s.status !== 'Paid');
                if (nextInstallment) targetInstallments = [nextInstallment];
            }

            if (targetInstallments.length > 0) {
                currentInterestDue = targetInstallments.reduce((sum, s) => sum + s.interestAmount, 0);
            }
        } else {
            const rate = account.loanRate?.interestRate || account.interestRate || 0;
            const principal = accountDetails?.currentPrincipalBalance !== undefined ? accountDetails.currentPrincipalBalance : (account.principalBalance || 0);
            const fromDateStr = getInterestStartDate(account);
            if (fromDateStr) {
                const diffDays = calculateElapsedDays(fromDateStr, dateStr);
                if (diffDays > 0) {
                    currentInterestDue = Math.round((principal * rate * diffDays) / 36500);
                }
            }
        }

        const resetFees = (formData.fees || []).map(f => (f._autoFeeType ? { ...f, _isManualFeeOverride: false } : f));
        const currentFeesSum = getTargetFeesDueSum(resetFees, true);
        const unpaidRecoveryExp = Math.max(0, accountDetails?.unpaidRecoveryExpenses || 0);
        if (type === 'INTEREST_ONLY') {
            const total = Math.round((unpaidRecoveryExp + penal + yeneVyaj + currentInterestDue + currentFeesSum) * 100) / 100;
            autoApportion(total, resetFees, undefined, undefined, false);
        } else if (type === 'OVERDUE_ONLY') {
            const overduePrin = paikiThakbaki > 0 ? paikiThakbaki : vasulpatra;
            const total = Math.round((unpaidRecoveryExp + overduePrin + penal + yeneVyaj + currentInterestDue + currentFeesSum) * 100) / 100;
            autoApportion(total, resetFees, undefined, undefined, false);
        } else if (type === '1_INST') {
            const total = Math.round((unpaidRecoveryExp + oneInstallmentPrincipal + penal + yeneVyaj + currentInterestDue + currentFeesSum) * 100) / 100;
            autoApportion(total, resetFees, undefined, undefined, false);
        } else if (type === 'FULL_DUE') {
            const maxPrincipal = accountDetails?.currentPrincipalBalance !== undefined ? accountDetails.currentPrincipalBalance : (account.principalBalance || 0);
            const total = Math.round((unpaidRecoveryExp + maxPrincipal + penal + yeneVyaj + currentInterestDue + currentFeesSum) * 100) / 100;
            autoApportion(total, resetFees, undefined, undefined, false);
        }
    };

    const handleTotalAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = Math.max(0, parseFloat(e.target.value) || 0);
        autoApportion(val, formData.fees || [], undefined, undefined, isManualInterestOverride);
    };

    const autoApportion = (
        totalAmt: number,
        currentFees: any[],
        accountOverride?: any,
        dateOverride?: string,
        preserveManualInterest: boolean = false
    ) => {
        const account = accountOverride || selectedAccount;
        if (!account) return;
        
        const dateStr = dateOverride || formData.collectionDate || new Date().toISOString().split('T')[0];
        let remaining = Math.max(0, Math.round(totalAmt * 100) / 100);

        // STAGE 1: Deduct Gold Loan Scheme Charges (1 -> 2 -> 3 -> 4) & Fee rows FIRST before default recovery components
        const apportionedFees: LoanCollectionFee[] = (currentFees || []).map((f: LoanCollectionFee) => {
            const targetRowDue = f._autoFeeType
                ? (f._isManualFeeOverride
                    ? Math.max(0, Number(f.amount) || 0)
                    : Math.max(0, Number(f._autoNetDue ?? f.amount) || 0))
                : Math.max(0, Number(f.amount) || 0);
            const allocated = Math.round(Math.min(remaining, targetRowDue) * 100) / 100;
            remaining = Math.max(0, Math.round((remaining - allocated) * 100) / 100);
            return {
                ...f,
                amount: allocated
            };
        });

        // STAGE 2: Default CBS Recovery Waterfall on remaining amount
        // 0. Separate Unpaid Recovery Expenses (OverdueRecoveryLedgers) deducted first on server
        const unpaidRecoveryExp = Math.max(0, accountDetails?.unpaidRecoveryExpenses || 0);
        const expensesCollected = Math.min(remaining, unpaidRecoveryExp);
        remaining -= expensesCollected;

        // 1. Penalty Interest (Booked Overdue + Scheme-Accrued Penal)
        const { totalPenal: penaltyDue } = getEffectivePenalBreakdown(account);
        const penaltyCollected = Math.min(remaining, penaltyDue);
        remaining -= penaltyCollected;

        const loanRate = account.loanRate;
        const isFlatMethod = Boolean(
            loanRate &&
            (loanRate.interestCalculationMethod?.toLowerCase().includes("flat") || loanRate.interestCalculationMethod?.includes("फ्लॅट"))
        );
        const isDailyReducing = !isFlatMethod;

        // 2. Past Posted / Accrued Receivable Interest (येणे व्याज)
        const receivableDue = accountDetails?.currentInterestBalance !== undefined ? accountDetails.currentInterestBalance : (account.interestBalance || 0);
        const receivableCollected = Math.min(remaining, receivableDue);
        remaining -= receivableCollected;

        let currentInterestDue = 0;
        const { vasulpatra } = getPrincipalDuesBreakdown(account, dateStr);
        let principalDue = vasulpatra;

        if (preserveManualInterest) {
            currentInterestDue = Math.max(0, Number(formData.interestCollected) || 0);
        } else if (!isDailyReducing && accountDetails?.schedule && accountDetails.schedule.length > 0) {
            const collectionDateObj = parseDateSafe(dateStr);
            collectionDateObj.setHours(0, 0, 0, 0);

            const overdueInstallments = accountDetails.schedule.filter(s => {
                const dueDateObj = parseDateSafe(s.dueDate);
                dueDateObj.setHours(0, 0, 0, 0);

                if (account.isOpeningBalance && account.openingDate) {
                    const openingDateObj = parseDateSafe(account.openingDate);
                    openingDateObj.setHours(0, 0, 0, 0);
                    if (dueDateObj <= openingDateObj) return false;
                }

                return dueDateObj <= collectionDateObj && s.status !== 'Paid';
            });

            let targetInstallments: any[] = [];
            if (overdueInstallments.length > 0) {
                targetInstallments = overdueInstallments;
            } else {
                const nextInstallment = accountDetails.schedule.find(s => s.status !== 'Paid');
                if (nextInstallment) targetInstallments = [nextInstallment];
            }

            if (targetInstallments.length > 0) {
                currentInterestDue = targetInstallments.reduce((sum, s) => sum + s.interestAmount, 0);
            }
        } else {
            // Dynamic day-wise reducing balance calculation for all Reducing schemes
            const rate = account.loanRate?.interestRate || account.interestRate || 0;
            const principal = accountDetails?.currentPrincipalBalance !== undefined ? accountDetails.currentPrincipalBalance : (account.principalBalance || 0);
            const fromDateStr = getInterestStartDate(account);
            if (fromDateStr) {
                const diffDays = calculateElapsedDays(fromDateStr, dateStr);
                if (diffDays > 0) {
                    currentInterestDue = Math.round((principal * rate * diffDays) / 36500);
                }
            }
        }

        // 3. Current Period Interest (मेंबर व्याज)
        const currentInterestCollected = Math.min(remaining, currentInterestDue);
        remaining -= currentInterestCollected;

        // 4. Principal (capped strictly at maxPrincipal; NEVER auto-send excess to Surcharge)
        const maxPrincipal = accountDetails?.currentPrincipalBalance !== undefined ? accountDetails.currentPrincipalBalance : (account.principalBalance || 0);
        const targetPrincipal = principalDue > 0 ? principalDue : maxPrincipal;
        const basePrincipalCollected = Math.min(remaining, targetPrincipal);
        remaining -= basePrincipalCollected;

        const actualPrincipalCol = Math.min(maxPrincipal, basePrincipalCollected + remaining);
        const surchargeCol = 0;

        setFormData(p => ({
            ...p,
            totalAmountReceived: Math.round(totalAmt * 100) / 100,
            penaltyInterestCollected: penaltyCollected,
            receivableInterestCollected: receivableCollected,
            interestCollected: currentInterestCollected,
            principalCollected: actualPrincipalCol,
            surchargeCollected: surchargeCol,
            fees: apportionedFees
        }));
    };

    const handleSplitChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value } = e.target;
        const val = Math.max(0, parseFloat(value) || 0);

        if (name === 'interestCollected') {
            setIsManualInterestOverride(true);
        }

        setFormData(p => {
            const nextState: Partial<LoanCollection> = {
                ...p,
                [name]: val
            };

            if (name === 'principalCollected') {
                return nextState;
            }

            // मेंबर व्याज (interestCollected), येणे व्याज, दंड व्याज किंवा सरचार्ज बदलल्यास:
            // एकूण जमा (totalAmountReceived) रक्कम कधीही बदलू नये; इतर वसुली वजा करून मुद्दल (principalCollected) रक्कम बदलावी!
            const currentTotal = Number(p.totalAmountReceived) || 0;
            const currentFeesSum = getFeesSum(p.fees);
            const unpaidRecoveryExp = Math.max(0, accountDetails?.unpaidRecoveryExpenses || 0);
            const expectedExpenses = Math.min(Math.max(0, currentTotal - currentFeesSum), unpaidRecoveryExp);
            const newReceivable = Number(name === 'receivableInterestCollected' ? val : p.receivableInterestCollected) || 0;
            const newInterest = Number(name === 'interestCollected' ? val : p.interestCollected) || 0;
            const newPenalty = Number(name === 'penaltyInterestCollected' ? val : p.penaltyInterestCollected) || 0;
            const newSurcharge = Number(name === 'surchargeCollected' ? val : p.surchargeCollected) || 0;
            const nonPrincipalSum = Math.round((newReceivable + newInterest + newPenalty + newSurcharge + currentFeesSum + expectedExpenses) * 100) / 100;

            nextState.principalCollected = Math.max(0, Math.round((currentTotal - nonPrincipalSum) * 100) / 100);
            return nextState;
        });
    };

    const handleFeeChange = (index: number, field: string, val: any) => {
        const prevFees = formData.fees || [];
        const targetFee = prevFees[index];

        if (field === 'amount' && targetFee?._autoFeeType) {
            const manualAmt = Math.max(0, parseFloat(val) || 0);
            const updatedFees = prevFees.map((f, idx) =>
                idx === index
                    ? { ...f, amount: manualAmt, _isManualFeeOverride: true }
                    : f
            );
            const oldFeesSum = getFeesSum(prevFees);
            const newFeesSum = getFeesSum(updatedFees);
            const feeDelta = Math.round((newFeesSum - oldFeesSum) * 100) / 100;
            const currentTotal = Number(formData.totalAmountReceived) || 0;
            const maxPrincipal = accountDetails?.currentPrincipalBalance !== undefined
                ? accountDetails.currentPrincipalBalance
                : (selectedAccount?.principalBalance || 0);
            const curPrincipal = Number(formData.principalCollected) || 0;

            // If at full principal settlement (or increasing charge above total), adjust total; otherwise keep total fixed and flow freed balance into default waterfall!
            const shouldAdjustTotal = curPrincipal >= maxPrincipal - 0.01 || currentTotal < newFeesSum;
            const effectiveTotal = shouldAdjustTotal
                ? Math.max(newFeesSum, Math.round((currentTotal + feeDelta) * 100) / 100)
                : currentTotal;

            autoApportion(effectiveTotal, updatedFees, undefined, undefined, isManualInterestOverride);
            return;
        }

        setFormData(p => {
            const curFees = p.fees || [];
            const oldFeesSum = getFeesSum(curFees);
            const newFees = [...curFees];
            newFees[index] = {
                ...newFees[index],
                [field]: field === 'amount' ? Math.max(0, parseFloat(val) || 0) : (parseInt(val, 10) || 0)
            };
            const newFeesSum = getFeesSum(newFees);
            const feeDelta = newFeesSum - oldFeesSum;
            const nextTotal = field === 'amount'
                ? Math.max(0, Math.round(((Number(p.totalAmountReceived) || 0) + feeDelta) * 100) / 100)
                : p.totalAmountReceived;

            return {
                ...p,
                totalAmountReceived: nextTotal,
                fees: newFees
            };
        });
    };

    const handleResetAutoFeeRow = (index: number) => {
        const prevFees = formData.fees || [];
        const target = prevFees[index];
        if (!target?._autoFeeType) return;
        const restoredAmt = Math.max(0, Number(target._autoNetDue ?? 0));
        const updatedFees = prevFees.map((f, idx) =>
            idx === index
                ? { ...f, amount: restoredAmt, _isManualFeeOverride: false }
                : f
        );
        const oldFeesSum = getFeesSum(prevFees);
        const newFeesSum = getFeesSum(updatedFees);
        const feeDelta = Math.round((newFeesSum - oldFeesSum) * 100) / 100;
        const currentTotal = Number(formData.totalAmountReceived) || 0;
        const maxPrincipal = accountDetails?.currentPrincipalBalance !== undefined
            ? accountDetails.currentPrincipalBalance
            : (selectedAccount?.principalBalance || 0);
        const curPrincipal = Number(formData.principalCollected) || 0;
        const effectiveTotal = curPrincipal >= maxPrincipal - 0.01 || currentTotal < newFeesSum
            ? Math.max(newFeesSum, Math.round((currentTotal + feeDelta) * 100) / 100)
            : currentTotal;
        autoApportion(effectiveTotal, updatedFees, undefined, undefined, isManualInterestOverride);
    };

    const addFeeRow = () => {
        setFormData(p => ({
            ...p,
            fees: [...(p.fees || []), { ledgerID: 0, amount: 0 }]
        }));
    };

    const removeFeeRow = (index: number) => {
        setFormData(p => {
            const prevFees = p.fees || [];
            const oldFeesSum = getFeesSum(prevFees);
            const newFees = prevFees.filter((_, i) => i !== index);
            const newFeesSum = getFeesSum(newFees);
            const feeDelta = newFeesSum - oldFeesSum;
            return {
                ...p,
                totalAmountReceived: Math.max(0, Math.round(((Number(p.totalAmountReceived) || 0) + feeDelta) * 100) / 100),
                fees: newFees
            };
        });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSaving || isPassingMode) {
            return;
        }
        
        if ((formData.isOTS || (formData.interestWaived || 0) > 0 || (formData.penaltyWaived || 0) > 0) && !formData.resolutionNo?.trim()) {
            alert('एकरकम तडजोड (OTS) किंवा व्याज सूटीसाठी संचालक मंडळाचा ठराव क्रमांक (Resolution No.) प्रविष्ट करणे अनिवार्य आहे.');
            return;
        }

        const rawFees = formData.fees || [];
        if (rawFees.some(f => (Number(f.amount) || 0) < 0)) {
            alert('इतर वसूल फी रक्कम शून्यापेक्षा कमी असू शकत नाही.');
            return;
        }
        const unmappedFee = rawFees.find(f => (Number(f.amount) || 0) > 0 && (!f.ledgerID || Number(f.ledgerID) <= 0));
        if (unmappedFee) {
            alert(`कृपया ₹${(Number(unmappedFee.amount) || 0).toLocaleString('en-IN')} इतर वसुली रकमेसाठी संबंधित 'उत्पन्नाचे लेजर खाते' निवडा किंवा ती ओळ हटवा.`);
            return;
        }
        const validFees = rawFees
            .filter(f => (Number(f.amount) || 0) > 0 && Number(f.ledgerID) > 0)
            .map(f => ({ ledgerID: Number(f.ledgerID), amount: Math.round((Number(f.amount) || 0) * 100) / 100 }));
        const validFeesTotal = getFeesSum(validFees);

        const enteredTotalAmt = Math.round((Number(formData.totalAmountReceived) || 0) * 100) / 100;
        if (!formData.isOTS && enteredTotalAmt <= 0) {
            alert('कृपया जमा रक्कम किंवा इतर वसूल फी प्रविष्ट करा.');
            return;
        }

        const unpaidRecoveryExp = Math.max(0, accountDetails?.unpaidRecoveryExpenses || 0);
        const loanOnlyTotal = Math.max(0, Math.round((enteredTotalAmt - validFeesTotal) * 100) / 100);
        const expectedExpenses = formData.isOTS ? 0 : Math.min(loanOnlyTotal, unpaidRecoveryExp);

        const allocatedSplitSum =
            Math.round(((
                (Number(formData.principalCollected) || 0) +
                (Number(formData.receivableInterestCollected) || 0) +
                (Number(formData.interestCollected) || 0) +
                (Number(formData.penaltyInterestCollected) || 0) +
                (Number(formData.surchargeCollected) || 0) +
                expectedExpenses +
                validFeesTotal
            )) * 100) / 100;
        const splitDiff = Math.round((enteredTotalAmt - allocatedSplitSum) * 100) / 100;

        if (!formData.isOTS && Math.abs(splitDiff) > 0.01) {
            setShowAllocationMismatchModal(true);
            return;
        }

        if (!formData.isOTS && selectedAccount && formData.principalCollected && selectedAccount.principalBalance !== undefined) {
            if (formData.principalCollected > selectedAccount.principalBalance + 0.01) {
                alert(`जमा मुद्दल रक्कम (₹${formData.principalCollected.toLocaleString('en-IN')}) ही शिल्लक मुद्दल रक्कमेपेक्षा (₹${selectedAccount.principalBalance.toLocaleString('en-IN')}) जास्त असू शकत नाही.`);
                return;
            }
        }

        if (!formData.isOTS && duesSummary && !duesSummary.allowManualPenal) {
            const enteredPenalty = Number(formData.penaltyInterestCollected) || 0;
            if (enteredPenalty > duesSummary.dandVyaj + 0.01) {
                alert(`या कर्ज योजनेत थकीत व मोजलेल्या दंड व्याजापेक्षा (₹${duesSummary.dandVyaj.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) जास्त जादा/दंड व्याज (₹${enteredPenalty.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) घेण्याची परवानगी सेटिंगमध्ये बंद आहे.`);
                return;
            }
        }

        if (formData.paymentMode === 'Pigmy Transfer') {
            if (!formData.sourcePigmyAccountID) {
                alert('कृपया वर्ग करण्यासाठी पिग्मी खाते निवडा (Please select a Pigmy account).');
                return;
            }
            if (selectedPigmyAccount) {
                const avail = Math.max(0, (selectedPigmyAccount.totalDepositedAmount || 0) - (selectedPigmyAccount.isLienMarked ? (selectedPigmyAccount.lienAmount || 0) : 0));
                const totalReq = enteredTotalAmt;
                if (totalReq > avail + 0.01) {
                    alert(`पिग्मी खात्यात शिल्लक कमी आहे! उपलब्ध शिल्लक: ₹${avail.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`);
                    return;
                }
            }
        }

        if (formData.paymentMode === 'Saving Transfer') {
            if (!formData.sourceSavingAccountID && !formData.transferFromSavingAccountNo) {
                alert('कृपया वर्ग करण्यासाठी बचत खाते निवडा (Please select a Saving account).');
                return;
            }
            if (selectedSavingAccount) {
                const avail = Math.max(0, (selectedSavingAccount.currentBalance || 0) - (selectedSavingAccount.lienAmount || 0) - (selectedSavingAccount.minimumBalance || 0));
                const totalReq = enteredTotalAmt;
                if (totalReq > avail + 0.01) {
                    alert(`बचत खात्यात शिल्लक कमी आहे! उपलब्ध शिल्लक: ₹${avail.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`);
                    return;
                }
            }
        }

        if (formData.paymentMode === 'Bank' || formData.paymentMode === 'Cheque') {
            if (!formData.bankAccountLedgerID || Number(formData.bankAccountLedgerID) <= 0) {
                alert('बँक / चेक वसुलीसाठी कृपया वैध बँक जी.एल. खाते (Bank GL Account) निवडा.');
                return;
            }
            if (formData.paymentMode === 'Cheque' && !formData.chequeNo?.trim()) {
                alert('चेक वसुलीसाठी कृपया वैध चेक क्रमांक (Cheque No) प्रविष्ट करा.');
                return;
            }
        }

        const targetAccountId = formData.loanAccountID || selectedAccount?.loanAccountID || (window as any).selectedLoanAccountId;
        if (!targetAccountId) {
            alert('कृपया आधी कर्जदार व सक्रिय कर्ज खाते निवडा.');
            return;
        }

        setIsSaving(true);
        try {
            const isBankOrCheque = formData.paymentMode === 'Bank' || formData.paymentMode === 'Cheque';
            const isPigmy = formData.paymentMode === 'Pigmy Transfer';
            const isSaving = formData.paymentMode === 'Saving Transfer';
            const loanOnlyTotalAmountReceived = Math.max(0, Math.round((enteredTotalAmt - validFeesTotal) * 100) / 100);
            const payload = {
                ...formData,
                totalAmountReceived: loanOnlyTotalAmountReceived,
                fees: validFees,
                bankAccountLedgerID: isBankOrCheque ? Number(formData.bankAccountLedgerID) : null,
                bankName: isBankOrCheque ? (formData.bankName || null) : null,
                chequeNo: isBankOrCheque ? (formData.chequeNo?.trim() || null) : null,
                sourcePigmyAccountID: isPigmy ? (formData.sourcePigmyAccountID || null) : null,
                transferFromPigmyAccountNo: isPigmy ? (formData.transferFromPigmyAccountNo || null) : null,
                pigmyTransferType: isPigmy ? (formData.pigmyTransferType || 'PARTIAL') : null,
                sourceSavingAccountID: isSaving ? (formData.sourceSavingAccountID || null) : null,
                transferFromSavingAccountNo: isSaving ? (formData.transferFromSavingAccountNo || null) : null,
                savingCustomerName: isSaving ? (formData.savingCustomerName || null) : null,
                loanAccountID: targetAccountId,
                branchID: selectedBranchId,
                isManualInterestOverride: isManualInterestOverride
            };
            const res = await axios.post('/api/LoanCollections', payload);
            const savedCollectionId = res.data?.loanCollectionID || res.data?.LoanCollectionID;

            const savedCustId =
                selectedCustomerId ||
                selectedAccount?.customerID ||
                selectedAccount?.customer?.customerID ||
                selectedAccount?.memberID ||
                selectedAccount?.member?.memberID;
            markCustomer360Dirty(savedCustId);

            // Save the ID and snapshot receipt data for instant printing
            if (savedCollectionId) {
                setLastSavedCollectionId(savedCollectionId);
            }

            const savedFeesList = (Array.isArray(formData.fees) ? formData.fees : [])
                .filter((f: any) => Number(f.amount || 0) > 0)
                .map((f: any) => {
                    const matchedLed = ledgers.find((l) => Number(l.ledgerID) === Number(f.ledgerID));
                    return {
                        name: matchedLed?.ledgerName || 'इतर वसूल',
                        amount: Number(f.amount || 0),
                    };
                });
            const savedFeesTotal = savedFeesList.reduce((s, f) => s + f.amount, 0);
            const savedPrincipal = Number(res.data?.principalCollected ?? formData.principalCollected ?? 0);
            const prevPrinBal = Number(selectedAccount?.principalBalance || 0);
            const remPrinBal = Math.max(0, prevPrinBal - savedPrincipal);
            const collectingBrObj = branches.find((b: any) => Number(b.branchID) === Number(selectedBranchId));
            const homeBrId = Number(selectedAccount?.branchID || selectedBranchId);
            const homeBrObj = branches.find((b: any) => Number(b.branchID) === homeBrId);
            const borrowerObj = selectedAccount?.customer;
            const borrowerFullName = borrowerObj
                ? `${borrowerObj.firstName || ''} ${borrowerObj.middleName || ''} ${borrowerObj.lastName || ''}`.replace(/\s+/g, ' ').trim()
                : (selectedAccount?.customerName || 'खातेदार');
            const totalWithFees = Number(
                res.data?.totalReceiptAmount ?? (Number(formData.totalAmountReceived || 0) + savedFeesTotal)
            );

            const savedReceiptSnapshot: LoanReceiptData = {
                loanCollectionID: savedCollectionId,
                receiptNo: String(res.data?.receiptNo || formData.receiptNo || '-'),
                collectionDate: String(res.data?.collectionDate || formData.collectionDate || activeBusinessDate),
                loanAccountNo: String(res.data?.settledLoanAccountNo || selectedAccount?.loanAccountNo || '-'),
                legacyAccountNumber: selectedAccount?.legacyAccountNumber || null,
                loanType: selectedAccount?.loanRate?.shortName || selectedAccount?.loanRate?.loanType || null,
                borrowerName: borrowerFullName,
                cifNo: borrowerObj?.cifNo || selectedAccount?.cifNo || null,
                mobileNo: borrowerObj?.mobileNo || selectedAccount?.mobileNo || null,
                collectingBranchName: collectingBrObj?.branchName || user?.branchName || null,
                homeBranchName: homeBrObj?.branchName || null,
                isCrossBranch: Boolean(selectedBranchId && homeBrId && Number(selectedBranchId) !== homeBrId),
                paymentMode: String(formData.paymentMode || 'Cash'),
                bankName: isBankOrCheque ? (formData.bankName || null) : null,
                chequeNo: isBankOrCheque ? (formData.chequeNo || null) : null,
                transferFromPigmyAccountNo: isPigmy ? (selectedPigmyAccount?.accountNo || formData.transferFromPigmyAccountNo || null) : null,
                transferFromSavingAccountNo: isSaving ? (selectedSavingAccount?.accountNo || formData.transferFromSavingAccountNo || null) : null,
                savingCustomerName: isSaving ? (selectedSavingAccount?.customerName || formData.savingCustomerName || null) : null,
                fees: savedFeesList,
                penaltyInterestCollected: Number(res.data?.penaltyInterestCollected ?? formData.penaltyInterestCollected ?? 0),
                receivableInterestCollected: Number(res.data?.receivableInterestCollected ?? formData.receivableInterestCollected ?? 0),
                interestCollected: Number(res.data?.interestCollected ?? formData.interestCollected ?? 0),
                surchargeCollected: Number(res.data?.surchargeCollected ?? formData.surchargeCollected ?? 0),
                principalCollected: savedPrincipal,
                totalCollected: totalWithFees,
                previousPrincipalBalance: prevPrinBal,
                remainingPrincipalBalance: remPrinBal,
                isOTS: Boolean(formData.isOTS),
                isLoanClosed: Boolean(res.data?.isLoanFullySettled || remPrinBal <= 0.01),
                remarks: formData.remarks || null,
                cashierName: user?.username || null,
                isDuplicate: false,
            };
            setLastSavedReceiptData(savedReceiptSnapshot);

            if (autoPrintReceipt) {
                openLoanReceiptInNewTab(savedReceiptSnapshot, sanstha);
            }

            // In-memory update of account balance to prevent sluggishness from re-fetching all accounts
            if (selectedAccount) {
                const collected = formData.principalCollected || 0;
                const remainingBal = Math.max(0, (selectedAccount.principalBalance || 0) - collected);
                setAccounts(prev => prev.map(a => a.loanAccountID === selectedAccount.loanAccountID ? {
                    ...a,
                    principalBalance: remainingBal,
                    status: remainingBal <= 0 ? 'Closed' : a.status
                } : a));
            }

            // Check if loan was fully settled and has active collaterals or gold custody handover pending
            const hasLienPrompt = Boolean(
                res.data?.isLoanFullySettled &&
                res.data?.activeCollaterals &&
                res.data.activeCollaterals.length > 0
            );
            const hasGoldCustodyPrompt = Boolean(
                res.data?.isLoanFullySettled &&
                res.data?.goldCustodySummary?.isGoldLoan &&
                !res.data.goldCustodySummary.isAlreadyReleased
            );

            if (hasLienPrompt) {
                setLienPromptData({
                    loanAccountId: res.data.loanAccountID || res.data.LoanAccountID || selectedAccount?.loanAccountID,
                    loanAccountNo: res.data.settledLoanAccountNo || selectedAccount?.loanAccountNo || '',
                    activeCollaterals: res.data.activeCollaterals,
                    collectionId: savedCollectionId
                });
            }

            if (hasGoldCustodyPrompt) {
                const gSummary = res.data.goldCustodySummary;
                setGoldCustodyPromptData({
                    loanAccountId: Number(res.data.loanAccountID || res.data.LoanAccountID || selectedAccount?.loanAccountID || 0),
                    loanAccountNo: res.data.settledLoanAccountNo || selectedAccount?.loanAccountNo || '',
                    packetNumber: gSummary.packetNumber,
                    custodyStatus: gSummary.custodyStatus,
                    locationDisplay: gSummary.locationDisplay,
                    isRepledged: Boolean(gSummary.isRepledged),
                    repledgedLenderName: gSummary.repledgedLenderName,
                    repledgedBorrowingNo: gSummary.repledgedBorrowingNo
                });
            }

            if (!hasLienPrompt && !hasGoldCustodyPrompt) {
                const savedReceiptNo = String(res.data?.receiptNo || formData.receiptNo || '');
                const savedLoanAccNo = String(res.data?.settledLoanAccountNo || selectedAccount?.loanAccountNo || '');
                const savedTotalAmt = savedReceiptSnapshot.totalCollected;
                setSaveSuccessModal({
                    title: 'पावती यशस्वीरित्या जतन झाली!',
                    subtitle: 'कर्ज वसुली पावतीची नोंद पूर्ण झाली आहे.',
                    details: [
                        ...(savedReceiptNo ? [{ label: 'पावती क्र.', value: savedReceiptNo, mono: true }] : []),
                        ...(savedLoanAccNo ? [{ label: 'कर्ज खाते क्र.', value: savedLoanAccNo, mono: true }] : []),
                    ],
                    amountLabel: savedTotalAmt > 0 ? 'एकूण जमा रक्कम' : undefined,
                    amountValue: savedTotalAmt > 0 ? `₹${savedTotalAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : undefined,
                    secondaryAmountLabel: 'उर्वरित मुद्दल',
                    secondaryAmountValue: `₹${(savedReceiptSnapshot.remainingPrincipalBalance ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
                    secondaryAction: {
                        label: 'पावती प्रिंट करा (P)',
                        shortcutKey: 'p',
                        onClick: () => {
                            const ok = openLoanReceiptInNewTab(savedReceiptSnapshot, sanstha);
                            if (!ok && savedCollectionId) setPrintingCollectionId(savedCollectionId);
                        },
                    },
                });
            }

            // Reset form
            setFormData({
                collectionDate: activeBusinessDate,
                receiptNo: '',
                paymentMode: "Cash",
                totalAmountReceived: 0,
                surchargeCollected: 0,
                penaltyInterestCollected: 0,
                receivableInterestCollected: 0,
                interestCollected: 0,
                principalCollected: 0,
                fees: []
            });
            setShowFeesPanel(false);
            setIsManualInterestOverride(false);
            setSelectedBorrowerKey(null);
            setSelectedCustomerId(null);
            setSelectedAccount(null);
            setAccountDetails(null);
            setCustomerPigmyAccounts([]);
            setSelectedPigmyAccount(null);
            setCustomerSavingAccounts([]);
            setSelectedSavingAccount(null);
            setSavingAccountSourceType('SELF');
            setOtherSavingSearchQuery('');
            setOtherSavingSearchResults([]);
            (window as any).selectedLoanCustomerId = undefined;
            (window as any).selectedLoanAccountId = undefined;
            (window as any).selectedLoanMemberId = undefined;
            fetchTodaySummary();
            if (showReceiptsModal) fetchData();
            fetchNextReceiptNo(selectedBranchId);
        } catch (err: any) {
            let errorMsg = 'अज्ञात तांत्रिक अडचण आली.';
            if (err.response?.data) {
                const data = err.response.data;
                if (typeof data === 'string') {
                    errorMsg = data;
                } else if (data.message) {
                    errorMsg = data.message;
                } else if (data.errors && typeof data.errors === 'object') {
                    errorMsg = Object.values(data.errors).flat().join('\n');
                } else if (data.title) {
                    errorMsg = data.detail ? `${data.title} (${data.detail})` : data.title;
                } else {
                    try {
                        errorMsg = JSON.stringify(data);
                    } catch {
                        errorMsg = String(data);
                    }
                }
            } else if (err.message) {
                errorMsg = err.message;
            }
            alert('माहिती जतन करण्यास अडचण आली:\n' + errorMsg);
            console.error(err);
        } finally {
            setIsSaving(false);
        }
    };

    const handleDirectWhatsAppShare = (c: any) => {
        if (!c) return;
        const sansthaName = sanstha?.sansthaName || 'स्मार्ट मल्टीस्टेट पतसंस्था लि.';
        const borrower = c.loanAccount?.customer;
        const memberName = borrower ? `${borrower.firstName || ''} ${borrower.lastName || ''}`.trim() : 'खातेदार';
        const mobileNo = borrower?.mobileNo || '';

        const feesList = (c.fees || []).filter((f: any) => (Number(f.amount) || 0) > 0);
        const totalFees = feesList.reduce((acc: number, f: any) => acc + (Number(f.amount) || 0), 0);
        const totalAmount = (c.totalAmountReceived || 0) + totalFees;
        const feesTextBlock = feesList
            .map((f: any) => {
                const lName = f.ledger?.ledgerName || ledgers.find((l) => l.ledgerID === Number(f.ledgerID))?.ledgerName || `इतर वसूल #${f.ledgerID}`;
                return `• ${lName}: ₹ ${Number(f.amount).toLocaleString('en-IN')}\n`;
            })
            .join('');

        const message = 
`🏦 *${sansthaName}*
----------------------------------------
🧾 *कर्ज जमा पावती (Loan Receipt)*

नमस्कार *${memberName}*,
तुमची कर्ज वसुली जमा पावती यशस्वीरित्या नोंदवली गेली आहे:

📄 *पावती क्रमांक:* ${c.receiptNo}
🗓️ *जमा दिनांक:* ${new Date(c.collectionDate).toLocaleDateString('en-GB')}
👤 *कर्ज खाते क्र.:* ${c.loanAccount?.loanAccountNo}
📊 *कर्ज प्रकार:* ${c.loanAccount?.loanRate?.shortName || c.loanAccount?.loanRate?.loanType || '-'}

💵 *जमा रक्कम तपशील:*
${feesTextBlock}${c.penaltyInterestCollected > 0 ? `• जादा व्याज: ₹ ${c.penaltyInterestCollected?.toLocaleString('en-IN')}\n` : ''}${(c.receivableInterestCollected || 0) > 0 ? `• थकीत येणे व्याज: ₹ ${(c.receivableInterestCollected || 0).toLocaleString('en-IN')}\n` : ''}• चालू व्याज जमा: ₹ ${c.interestCollected?.toLocaleString('en-IN') || '0.00'}
${c.surchargeCollected > 0 ? `• सरचार्ज: ₹ ${c.surchargeCollected?.toLocaleString('en-IN')}\n` : ''}• मुद्दल जमा: ₹ ${c.principalCollected?.toLocaleString('en-IN') || '0.00'}
💰 *एकूण जमा रक्कम:* ₹ ${totalAmount?.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
💳 *पेमेंट पद्धत:* ${c.paymentMode}

सदर पावती संगणक प्रणालीद्वारे तयार करण्यात आली आहे.
धन्यवाद! 🙏
*${sansthaName}*`;

        const encodedMsg = encodeURIComponent(message);
        const cleanMobile = mobileNo ? mobileNo.replace(/\D/g, '') : '';
        const phoneParam = cleanMobile ? (cleanMobile.length === 10 ? `phone=91${cleanMobile}&` : `phone=${cleanMobile}&`) : '';
        if (!navigator.onLine) {
            alert('इंटरनेट कनेक्शन उपलब्ध नाही (Offline Mode). कृपया पावती प्रिंट करा.');
            return;
        }

        const waUrl = `https://api.whatsapp.com/send?${phoneParam}text=${encodedMsg}`;
        window.open(waUrl, '_blank');
    };

    const getCollateralTypeName = (type: string) => {
        switch (type) {
            case 'FixedDeposit': return 'मुदत ठेव (FD)';
            case 'PigmyDeposit': return 'पिग्मी ठेव (Pigmy)';
            case 'RecurringDeposit': return 'आवर्ती ठेव (RD)';
            case 'SavingDeposit': return 'बचत खाते (Saving)';
            default: return type;
        }
    };

    const handleReleaseAllLiens = async () => {
        if (!lienPromptData) return;
        setReleasingLien(true);
        try {
            const res = await axios.post(`/api/LoanCollaterals/ReleaseAllByLoan/${lienPromptData.loanAccountId}`);
            setSaveSuccessModal({
                title: 'बोजा मुक्त केला!',
                subtitle: res.data?.message || 'तारण ठेवींवरील बोजा यशस्वीरित्या काढण्यात आला!',
                details: lienPromptData.loanAccountNo
                    ? [{ label: 'कर्ज खाते क्र.', value: lienPromptData.loanAccountNo, mono: true }]
                    : undefined,
            });
            setLienPromptData(null);
        } catch (err: any) {
            alert('बोजा मोकळा करण्यास अडचण आली: ' + (err.response?.data?.message || err.response?.data || err.message));
            console.error(err);
        } finally {
            setReleasingLien(false);
        }
    };

    const handlePrintClick = () => {
        if (lastSavedReceiptData && lastSavedReceiptData.loanCollectionID === lastSavedCollectionId) {
            const ok = openLoanReceiptInNewTab(lastSavedReceiptData, sanstha);
            if (!ok && lastSavedCollectionId) {
                setPrintingCollectionId(lastSavedCollectionId);
            }
        } else if (lastSavedCollectionId) {
            fetchAndOpenLoanReceiptInNewTab(lastSavedCollectionId, sanstha, false, user?.username).then((ok) => {
                if (!ok) setPrintingCollectionId(lastSavedCollectionId);
            });
        } else {
            alert('कृपया आधी माहिती जतन (Save) करा. (Please save the entry first)');
        }
    };

    if (printingCollectionId) {
        return <LoanCollectionReceiptPrint collectionId={printingCollectionId} onBack={() => setPrintingCollectionId(null)} />;
    }

    const inputClass = "w-full text-[11px] border border-gray-300 rounded-sm px-2.5 py-1 bg-white text-gray-800 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary h-[30px] transition-colors disabled:bg-slate-100 disabled:cursor-not-allowed";
    const labelClass = "block text-[11px] font-bold text-gray-700 mb-0.5";

    const handleResetForm = () => {
        setFormData({
            collectionDate: activeBusinessDate,
            receiptNo: '',
            paymentMode: "Cash",
            totalAmountReceived: 0,
            surchargeCollected: 0,
            penaltyInterestCollected: 0,
            receivableInterestCollected: 0,
            interestCollected: 0,
            principalCollected: 0,
            fees: []
        });
        setShowFeesPanel(false);
        setIsManualInterestOverride(false);
        setShowAllocationMismatchModal(false);
        setNoLoanFoundAlert(null);
        setSelectedCustomerId(null);
        setSelectedBorrowerKey(null);
        setSelectedAccount(null);
        setAccountDetails(null);
        lastFetchedAsOfRef.current = '';
        setNpaStatus(null);
        setCustomerPigmyAccounts([]);
        setSelectedPigmyAccount(null);
        setPigmyAccountSourceType('SELF');
        setPigmyOldAccSearchQuery('');
        setOtherPigmySearchResults([]);
        setCustomerSavingAccounts([]);
        setSelectedSavingAccount(null);
        setSavingAccountSourceType('SELF');
        setOtherSavingSearchQuery('');
        setOtherSavingSearchResults([]);
        (window as any).selectedLoanCustomerId = undefined;
        (window as any).selectedLoanAccountId = undefined;
        (window as any).selectedLoanMemberId = undefined;
        setLastSavedCollectionId(null);
        setLastSavedReceiptData(null);
        fetchNextReceiptNo(selectedBranchId);
    };

    const selectedBorrowerName = selectedAccount
        ? (selectedAccount.customer
            ? [selectedAccount.customer.firstName, selectedAccount.customer.middleName, selectedAccount.customer.lastName].filter(Boolean).join(' ').trim()
            : [selectedAccount.member?.firstName, selectedAccount.member?.lastName].filter(Boolean).join(' ').trim()) || 'कर्जदार खातेदार'
        : '';

    const selectedBorrowerCif = selectedAccount?.customer?.cifNo || selectedAccount?.member?.memberCode || '';
    const activeBranchObj = branches.find(b => b.branchID === selectedBranchId);
    const effectiveSchemeId = selectedSchemeId || selectedAccount?.loanRateID || selectedAccount?.loanRate?.loanRateID || '';
    const totalMatchingLoansCount = Math.max(borrowerLoans.length, customerMatchingLoans.length);

    const totalFeesAmount = getFeesSum(formData.fees);
    const allocatedLoanRecoveryTotal =
        (Number(formData.principalCollected) || 0) +
        (Number(formData.receivableInterestCollected) || 0) +
        (Number(formData.interestCollected) || 0) +
        (Number(formData.penaltyInterestCollected) || 0) +
        (Number(formData.surchargeCollected) || 0);
    const enteredTotalAmount = Math.round((Number(formData.totalAmountReceived) || 0) * 100) / 100;
    const unpaidRecoveryExpDue = Math.max(0, accountDetails?.unpaidRecoveryExpenses || 0);
    const expectedExpensesRecovered = formData.isOTS
        ? 0
        : Math.min(Math.max(0, Math.round((enteredTotalAmount - totalFeesAmount) * 100) / 100), unpaidRecoveryExpDue);
    const allocatedRecoveryTotal = Math.round((allocatedLoanRecoveryTotal + expectedExpensesRecovered + totalFeesAmount) * 100) / 100;
    const allocationDifference = Math.round((enteredTotalAmount - allocatedRecoveryTotal) * 100) / 100;
    const hasAllocationMismatch = !formData.isOTS && Math.abs(allocationDifference) > 0.01;

    const duesSummary = (() => {
        if (!selectedAccount) return null;
        const loanRate = selectedAccount.loanRate;
        const isFlatMethod = Boolean(
            loanRate &&
            (loanRate.interestCalculationMethod?.toLowerCase().includes("flat") || loanRate.interestCalculationMethod?.includes("फ्लॅट"))
        );
        const isDailyReducing = !isFlatMethod;

        const disbursementDate = accountDetails?.disbursementDate || selectedAccount.loanDisbursementDate || selectedAccount.openingDate;
        const totalDisbursed = accountDetails?.totalDisbursedAmount || accountDetails?.sanctionedAmount || selectedAccount.sanctionedAmount || 0;
        const sanctionedAmount = accountDetails?.sanctionedAmount || selectedAccount.sanctionedAmount || 0;
        const interestRate = selectedAccount.loanRate?.interestRate || selectedAccount.interestRate || 0;
        const yeneBaki = accountDetails?.currentPrincipalBalance !== undefined ? accountDetails.currentPrincipalBalance : (selectedAccount.principalBalance || 0);
        const { purePrincipal, postedInterest: postedInterestInPrincipal, capCharges: postedRecoveryChargesInPrincipal } = getPrincipalAndPostedInterestSplit(selectedAccount, accountDetails);
        const pendingPrincipalCharges = Math.max(0, accountDetails?.pendingPrincipalCharges || 0);
        const unpaidRecoveryExpenses = Math.max(0, accountDetails?.unpaidRecoveryExpenses || 0);
        const pendingRecoveryExpenses = Math.max(0, accountDetails?.pendingRecoveryExpenses || 0);

        let thakitDinank = "-";
        const { paikiThakbaki, vasulpatra, regularInstallmentAmount, isMultiInstallmentLoan } = getPrincipalDuesBreakdown(selectedAccount, formData.collectionDate);
        let vyaj = 0;
        const yeneVyaj = accountDetails?.currentInterestBalance !== undefined ? accountDetails.currentInterestBalance : (selectedAccount.interestBalance || 0);
        const {
            bookedPenal,
            accruedPenal,
            totalPenal: dandVyaj,
            penalDays,
            penalRate,
            allowManualPenal
        } = getEffectivePenalBreakdown(selectedAccount);
        const surcharge = formData.surchargeCollected || 0;
        const vasuliFee = (formData.fees || []).reduce((acc, f) => acc + (Number(f.amount) || 0), 0);

        const collectionDateObj = parseDateSafe(formData.collectionDate || new Date());
        collectionDateObj.setHours(0, 0, 0, 0);

        let isCollectionBeforeDisbursement = false;
        if (disbursementDate && formData.collectionDate) {
            const disbObj = parseDateSafe(disbursementDate);
            disbObj.setHours(0, 0, 0, 0);
            if (!isNaN(disbObj.getTime()) && !isNaN(collectionDateObj.getTime()) && collectionDateObj < disbObj) {
                isCollectionBeforeDisbursement = true;
            }
        }

        let thakitHapteCount = 0;
        if (accountDetails?.schedule && accountDetails.schedule.length > 0) {
            thakitHapteCount = accountDetails.schedule.filter(s => {
                if (s.status === 'Paid') return false;
                const dDate = parseDateSafe(s.dueDate);
                dDate.setHours(0, 0, 0, 0);
                if (selectedAccount.isOpeningBalance && selectedAccount.openingDate) {
                    const openingDateObj = parseDateSafe(selectedAccount.openingDate);
                    openingDateObj.setHours(0, 0, 0, 0);
                    if (dDate <= openingDateObj) return false;
                }
                return dDate <= collectionDateObj;
            }).length;
        }

        if (!isDailyReducing && accountDetails?.schedule && accountDetails.schedule.length > 0) {
            const overdueInstallments = accountDetails.schedule.filter(s => {
                if (s.status === 'Paid') return false;
                const dueDateObj = parseDateSafe(s.dueDate);
                dueDateObj.setHours(0, 0, 0, 0);
                if (selectedAccount.isOpeningBalance && selectedAccount.openingDate) {
                    const openingDateObj = parseDateSafe(selectedAccount.openingDate);
                    openingDateObj.setHours(0, 0, 0, 0);
                    if (dueDateObj <= openingDateObj) return false;
                }
                return dueDateObj <= collectionDateObj;
            });

            if (overdueInstallments.length > 0) {
                vyaj = overdueInstallments.reduce((sum, s) => sum + s.interestAmount, 0);
            } else {
                const nextInstallment = accountDetails.schedule.find(s => s.status !== 'Paid');
                if (nextInstallment) {
                    vyaj = nextInstallment.interestAmount || 0;
                }
            }
        } else {
            const fromDateStr = getInterestStartDate(selectedAccount);
            if (fromDateStr) {
                const diffDays = calculateElapsedDays(fromDateStr, formData.collectionDate);
                if (diffDays > 0) {
                    vyaj = Math.round((yeneBaki * interestRate * diffDays) / 36500);
                }
            }
        }

        if (accountDetails?.schedule && accountDetails.schedule.length > 0) {
            const firstUnpaid = accountDetails.schedule.find(s => s.status !== 'Paid');
            if (firstUnpaid) {
                const dDate = parseDateSafe(firstUnpaid.dueDate);
                dDate.setHours(0, 0, 0, 0);
                if (dDate <= collectionDateObj) {
                    thakitDinank = formatDateSafe(dDate);
                }
            }
        }

        let days = 0;
        const fromDateStrGrid = getInterestStartDate(selectedAccount);
        if (fromDateStrGrid) {
            days = calculateElapsedDays(fromDateStrGrid, formData.collectionDate);
        }

        const systemVyaj = vyaj;
        if (isManualInterestOverride) {
            vyaj = Math.max(0, Number(formData.interestCollected) || 0);
        }
        const shillakKarjRakkam = Math.max(0, yeneBaki - (formData.principalCollected || 0));
        const ekunVasulpatra = vasulpatra + vyaj + yeneVyaj + dandVyaj + surcharge + vasuliFee + unpaidRecoveryExpenses;

        return {
            disbursementDate,
            totalDisbursed,
            sanctionedAmount,
            interestRate,
            yeneBaki,
            purePrincipal,
            postedInterestInPrincipal,
            postedRecoveryChargesInPrincipal,
            pendingPrincipalCharges,
            unpaidRecoveryExpenses,
            pendingRecoveryExpenses,
            thakitDinank,
            vasulpatra,
            paikiThakbaki,
            vyaj,
            systemVyaj,
            yeneVyaj,
            dandVyaj,
            bookedPenal,
            accruedPenal,
            penalDays,
            penalRate,
            allowManualPenal,
            isCollectionBeforeDisbursement,
            thakitHapteCount,
            fromDateStrGrid,
            days,
            shillakKarjRakkam,
            vasuliFee,
            ekunVasulpatra,
            regularInstallmentAmount,
            isMultiInstallmentLoan,
            isDailyReducing
        };
    })();

    return (
        <div className="p-1.5 max-w-7xl mx-auto bg-gray-50 min-h-screen font-sans pb-4 space-y-2">
            {/* 1. STANDARD CBS TOP HEADER BANNER (border-b-2 border-primary) */}
            <div className="bg-white px-3.5 py-2 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                    <div className="p-1.5 rounded-sm bg-primary/10 border border-primary/20 text-primary">
                        <Landmark className="w-4 h-4" />
                    </div>
                    <div>
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="text-sm font-bold text-gray-900 leading-tight">
                                कर्ज वसुली (Loan Recovery & Collection)
                            </h1>
                            {isHOUser ? (
                                <div className="inline-flex items-center gap-1 bg-slate-50 border border-gray-300 rounded-sm px-1.5 py-0.5">
                                    <Building2 className="w-3 h-3 text-primary" />
                                    <select
                                        value={selectedBranchId}
                                        onChange={(e) => {
                                            const bId = parseInt(e.target.value, 10);
                                            setSelectedBranchId(bId);
                                            setReceiptPage(1);
                                            fetchTodaySummary(bId);
                                            fetchNextReceiptNo(bId, selectedAccount?.loanAccountID);
                                        }}
                                        disabled={isPassingMode}
                                        className="text-[11px] font-bold text-gray-800 bg-transparent focus:outline-none cursor-pointer disabled:cursor-not-allowed"
                                        title="वसुली शाखा निवडा"
                                    >
                                        {branches.map(b => (
                                            <option key={b.branchID} value={b.branchID}>
                                                {b.branchName} ({b.branchCode})
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-primary/10 border border-primary/20 text-primary text-[10.5px] font-bold">
                                    <Building2 className="w-3 h-3" />
                                    <span>{activeBranchObj ? `${activeBranchObj.branchName}` : `शाखा #${selectedBranchId}`}</span>
                                </span>
                            )}
                        </div>
                        <p className="text-[10.5px] text-gray-500">
                            मुद्दल, येणे/चालू व्याज, दंड व खाते समायोजन पावती प्रणाली
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {selectedAccount && (
                        <button
                            type="button"
                            onClick={() => setShowInstallmentModal(true)}
                            className="px-2.5 py-1 rounded-sm bg-primary/10 hover:bg-primary hover:text-white text-primary border border-primary/25 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                            title="कर्ज हप्ता परतफेड वेळापत्रक चार्ट पहा"
                        >
                            <Calendar className="w-3.5 h-3.5" />
                            <span>हप्ता वेळापत्रक</span>
                            {accountDetails?.schedule && accountDetails.schedule.length > 0 && (
                                <span className="px-1.5 py-0.2 rounded-sm bg-white/90 text-primary font-mono text-[10px] font-bold border border-primary/20">
                                    {accountDetails.schedule.length}
                                </span>
                            )}
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={() => setShowReceiptsModal(true)}
                        className="px-2.5 py-1 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                    >
                        <FileText className="w-3.5 h-3.5 text-primary" />
                        <span>सर्व जमापावती</span>
                        <span className="px-1.5 py-0.2 rounded-sm bg-primary/10 text-primary font-mono text-[10px] font-bold">
                            {totalCollectionsCount}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            fetchTodaySummary(selectedBranchId);
                            fetchAccounts();
                            if (showReceiptsModal) fetchData(selectedBranchId);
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
                <div className="p-2.5 bg-amber-50/90 border border-amber-300 border-l-4 border-l-amber-600 rounded-sm shadow-2xs flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                        <div className="p-1.5 rounded-sm bg-amber-100 text-amber-800 border border-amber-300">
                            <ShieldCheck className="w-4 h-4" />
                        </div>
                        <div>
                            <div className="font-bold text-xs text-amber-950 flex items-center gap-2">
                                <span>व्हाउचर तपासणी व मंजुरी मोड (Maker-Checker Passing)</span>
                                <span className="bg-amber-200/80 text-amber-900 text-[10px] px-2 py-0.5 rounded-sm font-bold border border-amber-300">
                                    फक्त वाचन (Read-Only)
                                </span>
                            </div>
                            <div className="text-[11px] text-amber-900 flex flex-wrap items-center gap-3 mt-0.5">
                                <span>पावती / व्हाउचर क्र.: <strong className="font-mono">{passingVoucher?.voucherNo || formData.receiptNo || '-'}</strong></span>
                                {passingVoucher?.scrollNo && <span>स्क्रोल क्र.: <strong className="font-mono">{passingVoucher.scrollNo}</strong></span>}
                                {passingVoucher?.createdByUser?.username && (
                                    <span>नोंद करणारा (Maker): <strong>{passingVoucher.createdByUser.username}</strong></span>
                                )}
                                <span>जमा रक्कम: <strong className="font-mono text-emerald-800">₹{(formData.totalAmountReceived || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>{totalFeesAmount > 0 && <span className="ml-1 text-[10px] text-amber-800 font-semibold">(कर्ज: ₹{allocatedLoanRecoveryTotal.toLocaleString('en-IN')} + फी: ₹{totalFeesAmount.toLocaleString('en-IN')})</span>}</span>
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => onNavigate ? onNavigate('voucher-posting') : window.location.href = '/?tab=voucher-posting'}
                            className="bg-white hover:bg-slate-100 text-gray-700 border border-gray-300 text-[11px] font-bold px-2.5 py-1 rounded-sm transition-colors flex items-center gap-1 cursor-pointer"
                        >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            <span>मागे जा</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setRejectModalOpen(true)}
                            disabled={passingActionLoading}
                            className="bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold px-2.5 py-1 rounded-sm transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>रिजेक्ट करा</span>
                        </button>
                        <button
                            type="button"
                            onClick={handlePassVoucher}
                            disabled={passingActionLoading}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-1 rounded-sm shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                            <CheckCircle className="w-3.5 h-3.5" />
                            <span>{passingActionLoading ? 'पास होत आहे...' : 'पावती पास करा (Approve)'}</span>
                        </button>
                    </div>
                </div>
            )}

            {/* No Loan Found Alert */}
            {noLoanFoundAlert && (
                <div className="p-2.5 bg-amber-50 text-amber-900 rounded-sm border border-amber-300 flex items-center justify-between text-xs shadow-2xs">
                    <div className="flex items-center gap-2 font-semibold">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>{noLoanFoundAlert}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setNoLoanFoundAlert(null)}
                        className="text-amber-800 hover:text-amber-950 p-0.5 cursor-pointer"
                    >
                        <X className="w-3.5 h-3.5" />
                    </button>
                </div>
            )}

            {/* 2. MAIN 12-COLUMN CBS WORKSPACE: LEFT ENTRY FORM (8) + RIGHT LOAN & DUES PANEL (4) */}
            <form onSubmit={handleSubmit}>
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
                    {/* LEFT 8 COLUMNS: LOAN COLLECTION ENTRY CARD */}
                    <div className="lg:col-span-8 bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-visible">
                        {/* Card Top Strip: Title + Receipt No + Inline Today Recovery Pills */}
                        <div className="px-3.5 py-2 bg-slate-50/80 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <span className="border-l-4 border-primary pl-2 text-primary font-bold text-xs">
                                    वसुली पावती नोंद (Collection Entry)
                                </span>
                                <span className="px-2 py-0.5 rounded-sm bg-primary/10 border border-primary/20 text-primary font-mono text-[10.5px] font-bold">
                                    पावती क्र.: {formData.receiptNo || 'Auto'}
                                </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                                <span className="px-2 py-0.5 rounded-sm bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                                    आज रोख: <b className="font-mono">₹{todayTotalCash.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                </span>
                                <span className="px-2 py-0.5 rounded-sm bg-primary/5 border border-primary/20 text-primary font-semibold">
                                    आज बँक/इतर: <b className="font-mono">₹{todayTotalBank.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                </span>
                                <span className="px-2 py-0.5 rounded-sm bg-white border border-gray-300 text-gray-800 font-bold">
                                    आज एकूण: <b className="font-mono text-primary">₹{(todayTotalCash + todayTotalBank).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                </span>
                                {!isPassingMode && (
                                    <button
                                        type="button"
                                        onClick={handleResetForm}
                                        className="px-2 py-0.5 rounded-sm bg-white hover:bg-slate-100 text-gray-700 border border-gray-300 font-bold flex items-center gap-1 cursor-pointer transition-colors"
                                        title="फॉर्म रिकामा करा (Reset)"
                                    >
                                        <RotateCcw className="w-3 h-3 text-primary" />
                                        <span>रीसेट</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="p-3.5 space-y-3">
                            {/* STEP 1: Loan Scheme & Borrower Customer Selection */}
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                                <div className="md:col-span-4">
                                    <label className={`${labelClass} text-primary flex items-center gap-1`}>
                                        <Layers className="w-3 h-3 text-primary" />
                                        <span>१. कर्ज प्रकार / योजना <span className="text-rose-600">*</span></span>
                                    </label>
                                    <select
                                        value={effectiveSchemeId ? effectiveSchemeId.toString() : ''}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            handleSchemeChange(val ? parseInt(val) : null);
                                        }}
                                        disabled={isPassingMode}
                                        className={`${inputClass} font-semibold ${effectiveSchemeId ? 'bg-primary/5 border-primary text-primary font-bold' : ''}`}
                                    >
                                        <option value="">-- कर्ज प्रकार निवडा --</option>
                                        {availableLoanSchemes.map(s => (
                                            <option key={s.id} value={s.id}>
                                                {s.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="md:col-span-8">
                                    <div className="flex items-center justify-between mb-0.5">
                                        <label className="text-[11px] font-bold text-gray-700 flex items-center gap-1.5">
                                            <span>२. कर्जदार खातेदार निवडा <span className="text-rose-600">*</span></span>
                                            {selectedSchemeId && (
                                                <span className="text-[10px] font-semibold text-gray-500">
                                                    ({borrowerCustomers.length} कर्जदार)
                                                </span>
                                            )}
                                        </label>

                                        {totalMatchingLoansCount > 1 && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (customerMatchingLoans.length <= 1 && borrowerLoans.length > 1) {
                                                        setCustomerMatchingLoans(borrowerLoans);
                                                    }
                                                    setShowMultiLoanModal(true);
                                                }}
                                                className="text-[10px] font-bold text-primary bg-primary/10 hover:bg-primary/15 border border-primary/25 px-2 py-0.2 rounded-sm flex items-center gap-1 transition-all cursor-pointer"
                                                title="खातेदाराच्या इतर कर्ज खात्यांची यादी उघडा"
                                            >
                                                <Layers className="w-3 h-3 text-primary" />
                                                <span>खाते बदला ({totalMatchingLoansCount} खाती)</span>
                                            </button>
                                        )}
                                    </div>

                                    <div className="relative z-30">
                                        <CustomerSearchSelect
                                            customers={borrowerCustomers}
                                            value={selectedCustomerId || ''}
                                            onChange={handleCustomerSelect}
                                            isDisabled={isPassingMode || !effectiveSchemeId}
                                            placeholder={!effectiveSchemeId ? "-- आधी कर्ज प्रकार निवडा --" : "-- नाव, जुने कर्ज क्र., CIF किंवा मोबाईलने शोधा --"}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Compact 1-Click Loan Switcher Strip when Borrower has >1 Loans in Scheme */}
                            {borrowerLoans.length > 1 && (
                                <div className="p-2.5 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary space-y-1.5">
                                    <div className="flex items-center justify-between text-[11px]">
                                        <span className="font-bold text-primary flex items-center gap-1.5">
                                            <CreditCard className="w-3.5 h-3.5" />
                                            <span>
                                                {selectedAccount
                                                    ? `या योजनेत खातेदाराची ${borrowerLoans.length} कर्ज खाती उपलब्ध आहेत:`
                                                    : `कृपया वसुलीसाठी खालील ${borrowerLoans.length} कर्ज खात्यांपैकी एक खाते निवडा:`}
                                            </span>
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                                        {borrowerLoans.map((acc: LoanAccount) => {
                                            const isSelected = selectedAccount?.loanAccountID === acc.loanAccountID;
                                            const cardSplit = getPrincipalAndPostedInterestSplit(acc, isSelected ? accountDetails : null);
                                            return (
                                                <button
                                                    key={acc.loanAccountID}
                                                    type="button"
                                                    onClick={() => selectLoanAccountById(acc.loanAccountID)}
                                                    className={`w-full px-2.5 py-1.5 rounded-sm border text-left transition-all cursor-pointer flex items-start gap-2 text-[11px] ${
                                                        isSelected
                                                            ? 'bg-primary text-white border-primary shadow-2xs font-bold'
                                                            : 'bg-white hover:bg-primary/5 text-gray-800 border-gray-300'
                                                    }`}
                                                >
                                                    <CheckCircle className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${isSelected ? 'text-white' : 'text-gray-300'}`} />
                                                    <div className="min-w-0 flex-1">
                                                        <div className="font-mono font-bold leading-tight flex items-center justify-between gap-1">
                                                            <span className="truncate">{format14DigitDisplay(acc.loanAccountNo)}</span>
                                                            {acc.legacyAccountNumber && (
                                                                <span className={`px-1.5 py-0.2 rounded-sm text-[10px] shrink-0 ${isSelected ? 'bg-white/20 text-white' : 'bg-primary/10 text-primary'}`}>
                                                                    जुना: {acc.legacyAccountNumber}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className={`text-[10px] mt-0.5 leading-snug ${isSelected ? 'text-white/95' : 'text-gray-600'}`}>
                                                            <div>
                                                                मुद्दल बाकी: <b>₹{(acc.principalBalance || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</b>
                                                                {acc.installmentAmount > 0 && ` | हप्ता: ₹${(acc.installmentAmount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`}
                                                            </div>
                                                            {cardSplit.postedInterest > 0 && (
                                                                <div className={`text-[9.5px] font-mono mt-0.5 ${isSelected ? 'text-amber-100' : 'text-[#7C2418] font-semibold'}`}>
                                                                    मुद्दल: ₹{cardSplit.purePrincipal.toLocaleString('en-IN', { maximumFractionDigits: 2 })} + व्याज: ₹{cardSplit.postedInterest.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Cross-Branch Compact Alert */}
                            {selectedAccount && selectedAccount.branchID && selectedAccount.branchID !== selectedBranchId && (
                                <div className="px-2.5 py-1.5 bg-amber-50 border border-amber-300 rounded-sm text-amber-900 text-[11px] flex items-center gap-2">
                                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    <span>
                                        <b>आंतर-शाखा वसुली (Cross-Branch):</b> मूळ शाखा <b>{selectedAccount.branch?.branchName || `#${selectedAccount.branchID}`}</b> — जमा रोकड <b>{activeBranchObj?.branchName || `#${selectedBranchId}`}</b> च्या गल्ल्यात नोंदवली जाईल.
                                    </span>
                                </div>
                            )}

                            {/* STEP 2: Date, Payment Mode & Remarks */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-12 gap-3 items-start">
                                <div className="md:col-span-3">
                                    <div className="flex items-center justify-between mb-0.5">
                                        <label className="text-[11px] font-bold text-gray-700">
                                            दिनांक (Date) <span className="text-rose-600">*</span>
                                        </label>
                                        <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded-sm border border-emerald-200">
                                            <Lock className="w-2.5 h-2.5" /> लॉक
                                        </span>
                                    </div>
                                    <CbsDateInput
                                        name="collectionDate"
                                        value={formData.collectionDate || activeBusinessDate}
                                        onChange={(e) => setFormData(p => ({ ...p, collectionDate: e.target.value }))}
                                        required
                                        disabled
                                        readOnly
                                        className={`${inputClass} font-mono font-bold bg-slate-100 text-slate-800 cursor-not-allowed select-none`}
                                    />
                                    {duesSummary?.isCollectionBeforeDisbursement && (
                                        <p className="text-[9.5px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xs px-1.5 py-0.5 font-bold mt-0.5">
                                            ⚠️ वसुली दिनांक कर्ज उचल दिनांकापूर्वीची ({formatDateSafe(duesSummary.disbursementDate)}) आहे!
                                        </p>
                                    )}
                                </div>

                                <div className="md:col-span-4">
                                    <label className={labelClass}>
                                        पेमेंट पद्धत (Mode) <span className="text-rose-600">*</span>
                                    </label>
                                    <select
                                        name="paymentMode"
                                        value={formData.paymentMode}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            const isBankOrCheque = val === 'Bank' || val === 'Cheque';
                                            const isPigmy = val === 'Pigmy Transfer';
                                            const isSaving = val === 'Saving Transfer';
                                            setFormData(p => ({
                                                ...p,
                                                paymentMode: val,
                                                bankAccountLedgerID: isBankOrCheque ? p.bankAccountLedgerID : undefined,
                                                bankName: isBankOrCheque ? p.bankName : undefined,
                                                chequeNo: isBankOrCheque ? p.chequeNo : undefined,
                                                sourcePigmyAccountID: isPigmy ? (selectedPigmyAccount?.pigmyAccountID || p.sourcePigmyAccountID) : undefined,
                                                transferFromPigmyAccountNo: isPigmy ? (selectedPigmyAccount?.accountNo || p.transferFromPigmyAccountNo) : undefined,
                                                sourceSavingAccountID: isSaving ? (selectedSavingAccount?.savingAccountID || p.sourceSavingAccountID) : undefined,
                                                transferFromSavingAccountNo: isSaving ? (selectedSavingAccount?.accountNo || p.transferFromSavingAccountNo) : undefined,
                                                savingCustomerName: isSaving ? (selectedSavingAccount?.customerName || p.savingCustomerName) : undefined
                                            }));
                                            const cId = selectedCustomerId || selectedAccount?.customerID || selectedAccount?.customer?.customerID;
                                            if (isPigmy && cId) {
                                                fetchCustomerPigmyAccounts(Number(cId));
                                            }
                                            if (isSaving && cId) {
                                                fetchCustomerSavingAccounts(Number(cId));
                                            }
                                        }}
                                        disabled={isPassingMode}
                                        className={`${inputClass} font-bold`}
                                    >
                                        <option value="Cash">रोख (Cash)</option>
                                        <option value="Bank">बँक ट्रान्सफर (Bank)</option>
                                        <option value="Cheque">चेक (Cheque)</option>
                                        <option value="Saving Transfer">बचत खाते वर्ग (Saving Transfer)</option>
                                        <option value="Pigmy Transfer">पिग्मी ठेव वर्ग (Pigmy Transfer)</option>
                                    </select>
                                </div>

                                <div className="sm:col-span-2 md:col-span-5">
                                    <label className={labelClass}>तपशील / शेरा (Remarks)</label>
                                    <input
                                        type="text"
                                        value={formData.remarks || ''}
                                        onChange={(e) => setFormData(p => ({ ...p, remarks: e.target.value }))}
                                        disabled={isPassingMode}
                                        className={inputClass}
                                        placeholder="हप्ता / पावती संदर्भात शेरा..."
                                    />
                                </div>
                            </div>

                            {/* Conditional Bank / Cheque Sub-Panel */}
                            {(formData.paymentMode === 'Bank' || formData.paymentMode === 'Cheque') && (
                                <div className="p-2.5 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                                    <div className="md:col-span-8">
                                        <label className={labelClass}>
                                            बँक जी.एल. खाते निवडा (Bank GL Account) <span className="text-rose-600">*</span>
                                        </label>
                                        <BankLedgerSelect
                                            name="bankAccountLedgerID"
                                            ledgers={ledgers}
                                            value={formData.bankAccountLedgerID}
                                            hideLabel
                                            placeholder="-- बँक जी.एल. खाते निवडा (खाते क्र. / नाव) --"
                                            disabled={isPassingMode}
                                            onChange={(ledgerId) => {
                                                const selectedBank = bankLedgers.find(l => Number(l.ledgerID) === Number(ledgerId));
                                                setFormData(p => ({
                                                    ...p,
                                                    bankAccountLedgerID: ledgerId > 0 ? ledgerId : undefined,
                                                    bankName: selectedBank ? selectedBank.ledgerName : undefined
                                                }));
                                            }}
                                        />
                                    </div>
                                    <div className="md:col-span-4">
                                        <label className={labelClass}>
                                            {formData.paymentMode === 'Cheque' ? (
                                                <>चेक क्रमांक (Cheque No) <span className="text-rose-600">*</span></>
                                            ) : (
                                                <>UTR / ट्रान्सफर संदर्भ क्र. (Ref No.)</>
                                            )}
                                        </label>
                                        <input
                                            type="text"
                                            value={formData.chequeNo || ''}
                                            onChange={(e) => setFormData(p => ({ ...p, chequeNo: e.target.value }))}
                                            placeholder={formData.paymentMode === 'Cheque' ? 'चेक क्र. टाका' : 'UTR / व्यवहार संदर्भ क्र. टाका'}
                                            disabled={isPassingMode}
                                            className={`${inputClass} font-mono font-bold`}
                                            required={formData.paymentMode === 'Cheque'}
                                        />
                                    </div>
                                </div>
                            )}

                            {/* Conditional Pigmy Transfer Sub-Panel */}
                            {formData.paymentMode === 'Pigmy Transfer' && (
                                <div className="p-2.5 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-[11px] font-bold text-primary flex items-center gap-1.5">
                                            <Coins className="w-3.5 h-3.5 text-primary" />
                                            <span>पिग्मी ठेव कर्ज समायोजन (Pigmy Transfer)</span>
                                        </span>
                                        <div className="inline-flex items-center p-0.5 bg-white border border-gray-300 rounded-sm gap-0.5 text-[10.5px]">
                                            <button
                                                type="button"
                                                disabled={isPassingMode}
                                                onClick={() => {
                                                    setPigmyAccountSourceType('SELF');
                                                    if (customerPigmyAccounts.length > 0) {
                                                        const acc = customerPigmyAccounts[0];
                                                        setSelectedPigmyAccount(acc);
                                                        setFormData(p => ({
                                                            ...p,
                                                            sourcePigmyAccountID: acc.pigmyAccountID,
                                                            transferFromPigmyAccountNo: acc.accountNo
                                                        }));
                                                    } else {
                                                        setSelectedPigmyAccount(null);
                                                        setFormData(p => ({
                                                            ...p,
                                                            sourcePigmyAccountID: undefined,
                                                            transferFromPigmyAccountNo: undefined
                                                        }));
                                                    }
                                                }}
                                                className={`px-2.5 py-0.5 rounded-sm font-bold transition-colors cursor-pointer ${
                                                    pigmyAccountSourceType === 'SELF' ? 'bg-primary text-white' : 'text-gray-700 hover:bg-slate-100'
                                                }`}
                                            >
                                                स्वतःचे पिग्मी खाते
                                            </button>
                                            <button
                                                type="button"
                                                disabled={isPassingMode}
                                                onClick={() => {
                                                    setPigmyAccountSourceType('OTHER');
                                                    setSelectedPigmyAccount(null);
                                                    setFormData(p => ({
                                                        ...p,
                                                        sourcePigmyAccountID: undefined,
                                                        transferFromPigmyAccountNo: undefined
                                                    }));
                                                }}
                                                className={`px-2.5 py-0.5 rounded-sm font-bold transition-colors cursor-pointer ${
                                                    pigmyAccountSourceType === 'OTHER' ? 'bg-primary text-white' : 'text-gray-700 hover:bg-slate-100'
                                                }`}
                                            >
                                                इतर खाते / जुना क्र. शोधा
                                            </button>
                                        </div>
                                    </div>

                                    {loadingPigmyAccounts && (
                                        <div className="text-[10.5px] text-gray-500 flex items-center gap-1.5">
                                            <Clock className="w-3 h-3 animate-spin text-primary" /> पिग्मी खाती लोड होत आहेत...
                                        </div>
                                    )}

                                    {pigmyAccountSourceType === 'SELF' ? (
                                        customerPigmyAccounts.length > 0 ? (
                                            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                                                <div className="md:col-span-6">
                                                    <div className="flex items-center justify-between mb-0.5">
                                                        <label className="text-[11px] font-bold text-gray-700">
                                                            पिग्मी खाते निवडा <span className="text-rose-600">*</span>
                                                        </label>
                                                        {customerPigmyAccounts.length > 1 && (
                                                            <input
                                                                type="text"
                                                                placeholder="जुना क्र. फिल्टर..."
                                                                value={pigmyOldAccSearchQuery}
                                                                onChange={(e) => {
                                                                    const q = e.target.value;
                                                                    setPigmyOldAccSearchQuery(q);
                                                                    if (q.trim()) {
                                                                        const matched = customerPigmyAccounts.find(a =>
                                                                            (a.oldAccountNo && a.oldAccountNo.toLowerCase().includes(q.toLowerCase())) ||
                                                                            (a.legacyAccountNumber && a.legacyAccountNumber.toLowerCase().includes(q.toLowerCase())) ||
                                                                            (a.previousAccountNo && a.previousAccountNo.toLowerCase().includes(q.toLowerCase())) ||
                                                                            (a.accountNo && a.accountNo.includes(q))
                                                                        );
                                                                        if (matched) {
                                                                            setSelectedPigmyAccount(matched);
                                                                            setFormData(p => ({
                                                                                ...p,
                                                                                sourcePigmyAccountID: matched.pigmyAccountID,
                                                                                transferFromPigmyAccountNo: matched.accountNo
                                                                            }));
                                                                        }
                                                                    }
                                                                }}
                                                                className="text-[10px] px-1.5 py-0.2 border border-gray-300 rounded-sm focus:border-primary focus:outline-none w-24 bg-white"
                                                            />
                                                        )}
                                                    </div>
                                                    <select
                                                        value={formData.sourcePigmyAccountID || ''}
                                                        disabled={isPassingMode || loadingPigmyAccounts}
                                                        onChange={(e) => {
                                                            const accId = parseInt(e.target.value);
                                                            const acc = customerPigmyAccounts.find(a => a.pigmyAccountID === accId);
                                                            setSelectedPigmyAccount(acc || null);
                                                            setFormData(p => ({
                                                                ...p,
                                                                sourcePigmyAccountID: accId || undefined,
                                                                transferFromPigmyAccountNo: acc ? acc.accountNo : undefined
                                                            }));
                                                        }}
                                                        className={`${inputClass} font-semibold`}
                                                        required
                                                    >
                                                        <option value="">-- पिग्मी खाते निवडा --</option>
                                                        {customerPigmyAccounts.map(a => {
                                                            const oldNo = a.oldAccountNo || a.legacyAccountNumber || a.previousAccountNo;
                                                            return (
                                                                <option key={a.pigmyAccountID} value={a.pigmyAccountID}>
                                                                    {format14DigitDisplay(a.accountNo)} {oldNo ? `[जुना: ${oldNo}]` : ''} - {a.pigmyScheme?.schemeName || 'दैनिक ठेव'} (₹{(a.totalDepositedAmount || 0).toLocaleString('en-IN')})
                                                                </option>
                                                            );
                                                        })}
                                                    </select>
                                                </div>

                                                {selectedPigmyAccount && (
                                                    <div className="md:col-span-6 flex flex-wrap gap-1.5 text-[10.5px] items-center pb-0.5">
                                                        {(selectedPigmyAccount.oldAccountNo || selectedPigmyAccount.legacyAccountNumber || selectedPigmyAccount.previousAccountNo) && (
                                                            <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-sm border border-primary/20 font-bold font-mono">
                                                                जुना: {selectedPigmyAccount.oldAccountNo || selectedPigmyAccount.legacyAccountNumber || selectedPigmyAccount.previousAccountNo}
                                                            </span>
                                                        )}
                                                        <span className="bg-white px-2 py-0.5 rounded-sm border border-gray-300 text-gray-700 font-semibold">
                                                            ठेव: <b className="font-mono text-gray-900">₹{(selectedPigmyAccount.totalDepositedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                                        </span>
                                                        <span className="bg-emerald-50 text-emerald-900 px-2 py-0.5 rounded-sm border border-emerald-300 font-bold">
                                                            वर्गपात्र: <b className="font-mono text-emerald-700">₹{Math.max(0, (selectedPigmyAccount.totalDepositedAmount || 0) - (selectedPigmyAccount.isLienMarked ? (selectedPigmyAccount.lienAmount || 0) : 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-amber-50 border border-amber-300 rounded-sm text-[11px] text-amber-900">
                                                <span>या कर्जदाराचे सक्रिय पिग्मी खाते आढळले नाही.</span>
                                                <button
                                                    type="button"
                                                    onClick={() => setPigmyAccountSourceType('OTHER')}
                                                    className="text-primary font-bold underline cursor-pointer"
                                                >
                                                    इतर खाते शोधा
                                                </button>
                                            </div>
                                        )
                                    ) : (
                                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                                            <div className="md:col-span-5">
                                                <label className={labelClass}>जुना पिग्मी क्र. / नाव / मोबाईल शोधा</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={pigmyOldAccSearchQuery}
                                                        onChange={(e) => {
                                                            const q = e.target.value;
                                                            setPigmyOldAccSearchQuery(q);
                                                            searchOtherPigmyAccounts(q);
                                                        }}
                                                        placeholder="उदा. 104, नाव किंवा मोबाईल..."
                                                        disabled={isPassingMode}
                                                        className={`${inputClass} pr-7`}
                                                    />
                                                    <Search className="w-3.5 h-3.5 absolute right-2 top-2 text-gray-400 pointer-events-none" />
                                                </div>
                                            </div>

                                            {otherPigmySearchResults.length > 0 && !selectedPigmyAccount && (
                                                <div className="md:col-span-7">
                                                    <label className={`${labelClass} text-primary`}>
                                                        शोध निकाल ({otherPigmySearchResults.length} खाती)
                                                    </label>
                                                    <select
                                                        onChange={(e) => {
                                                            const accId = parseInt(e.target.value);
                                                            const acc = otherPigmySearchResults.find(a => a.pigmyAccountID === accId);
                                                            if (acc) {
                                                                setSelectedPigmyAccount(acc);
                                                                setFormData(p => ({
                                                                    ...p,
                                                                    sourcePigmyAccountID: acc.pigmyAccountID,
                                                                    transferFromPigmyAccountNo: acc.accountNo
                                                                }));
                                                            }
                                                        }}
                                                        defaultValue=""
                                                        className={`${inputClass} border-primary font-semibold`}
                                                    >
                                                        <option value="" disabled>-- पिग्मी खाते निवडा --</option>
                                                        {otherPigmySearchResults.map(a => {
                                                            const oldNo = a.oldAccountNo || a.legacyAccountNumber || a.previousAccountNo;
                                                            const custName = a.customerName || (a.customer ? `${a.customer.firstName || ''} ${a.customer.lastName || ''}`.trim() : '');
                                                            return (
                                                                <option key={a.pigmyAccountID} value={a.pigmyAccountID}>
                                                                    {format14DigitDisplay(a.accountNo)} {oldNo ? `[जुना: ${oldNo}]` : ''} - {custName} (₹{(a.totalDepositedAmount || 0).toLocaleString('en-IN')})
                                                                </option>
                                                            );
                                                        })}
                                                    </select>
                                                </div>
                                            )}

                                            {selectedPigmyAccount && (
                                                <div className="md:col-span-7 flex flex-wrap gap-1.5 text-[10.5px] items-center pb-0.5">
                                                    <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-sm border border-primary/20 font-bold">
                                                        {selectedPigmyAccount.customerName || (selectedPigmyAccount.customer ? `${selectedPigmyAccount.customer.firstName || ''} ${selectedPigmyAccount.customer.lastName || ''}`.trim() : '')} ({format14DigitDisplay(selectedPigmyAccount.accountNo)})
                                                    </span>
                                                    <span className="bg-emerald-50 text-emerald-900 px-2 py-0.5 rounded-sm border border-emerald-300 font-bold">
                                                        वर्गपात्र: <b className="font-mono text-emerald-700">₹{Math.max(0, (selectedPigmyAccount.totalDepositedAmount || 0) - (selectedPigmyAccount.isLienMarked ? (selectedPigmyAccount.lienAmount || 0) : 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedPigmyAccount(null);
                                                            setFormData(p => ({
                                                                ...p,
                                                                sourcePigmyAccountID: undefined,
                                                                transferFromPigmyAccountNo: undefined
                                                            }));
                                                        }}
                                                        className="text-rose-600 hover:text-rose-800 font-bold underline cursor-pointer"
                                                    >
                                                        बदला
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Conditional Saving Transfer Sub-Panel */}
                            {formData.paymentMode === 'Saving Transfer' && (
                                <div className="p-2.5 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-[11px] font-bold text-primary flex items-center gap-1.5">
                                            <Landmark className="w-3.5 h-3.5 text-primary" />
                                            <span>बचत ठेव कर्ज समायोजन (Saving Transfer)</span>
                                        </span>
                                        <div className="inline-flex items-center p-0.5 bg-white border border-gray-300 rounded-sm gap-0.5 text-[10.5px]">
                                            <button
                                                type="button"
                                                disabled={isPassingMode}
                                                onClick={() => {
                                                    setSavingAccountSourceType('SELF');
                                                    if (customerSavingAccounts.length > 0) {
                                                        const acc = customerSavingAccounts[0];
                                                        setSelectedSavingAccount(acc);
                                                        setFormData(p => ({
                                                            ...p,
                                                            sourceSavingAccountID: acc.savingAccountID,
                                                            transferFromSavingAccountNo: acc.accountNo,
                                                            savingCustomerName: acc.customerName || ''
                                                        }));
                                                    } else {
                                                        setSelectedSavingAccount(null);
                                                        setFormData(p => ({
                                                            ...p,
                                                            sourceSavingAccountID: undefined,
                                                            transferFromSavingAccountNo: undefined,
                                                            savingCustomerName: undefined
                                                        }));
                                                    }
                                                }}
                                                className={`px-2.5 py-0.5 rounded-sm font-bold transition-colors cursor-pointer ${
                                                    savingAccountSourceType === 'SELF' ? 'bg-primary text-white' : 'text-gray-700 hover:bg-slate-100'
                                                }`}
                                            >
                                                स्वतःचे बचत खाते
                                            </button>
                                            <button
                                                type="button"
                                                disabled={isPassingMode}
                                                onClick={() => {
                                                    setSavingAccountSourceType('OTHER');
                                                    setSelectedSavingAccount(null);
                                                    setFormData(p => ({
                                                        ...p,
                                                        sourceSavingAccountID: undefined,
                                                        transferFromSavingAccountNo: undefined,
                                                        savingCustomerName: undefined
                                                    }));
                                                }}
                                                className={`px-2.5 py-0.5 rounded-sm font-bold transition-colors cursor-pointer ${
                                                    savingAccountSourceType === 'OTHER' ? 'bg-primary text-white' : 'text-gray-700 hover:bg-slate-100'
                                                }`}
                                            >
                                                इतर खातेदार / जामीनदार
                                            </button>
                                        </div>
                                    </div>

                                    {loadingSavingAccounts && (
                                        <div className="text-[10.5px] text-gray-500 flex items-center gap-1.5">
                                            <Clock className="w-3 h-3 animate-spin text-primary" /> बचत खाती लोड होत आहेत...
                                        </div>
                                    )}

                                    {savingAccountSourceType === 'SELF' ? (
                                        customerSavingAccounts.length > 0 ? (
                                            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                                                <div className="md:col-span-6">
                                                    <label className={labelClass}>
                                                        बचत खाते निवडा <span className="text-rose-600">*</span>
                                                    </label>
                                                    <select
                                                        value={formData.sourceSavingAccountID || ''}
                                                        disabled={isPassingMode || loadingSavingAccounts}
                                                        onChange={(e) => {
                                                            const accId = parseInt(e.target.value);
                                                            const acc = customerSavingAccounts.find(a => a.savingAccountID === accId);
                                                            setSelectedSavingAccount(acc || null);
                                                            setFormData(p => ({
                                                                ...p,
                                                                sourceSavingAccountID: accId || undefined,
                                                                transferFromSavingAccountNo: acc ? acc.accountNo : undefined,
                                                                savingCustomerName: acc ? acc.customerName : undefined
                                                            }));
                                                        }}
                                                        className={`${inputClass} font-semibold`}
                                                        required
                                                    >
                                                        <option value="">-- बचत खाते निवडा --</option>
                                                        {customerSavingAccounts.map(a => {
                                                            const oldNo = a.oldAccountNo || a.legacyAccountNumber;
                                                            return (
                                                                <option key={a.savingAccountID} value={a.savingAccountID}>
                                                                    {format14DigitDisplay(a.accountNo)} {oldNo ? `[जुना: ${oldNo}]` : ''} - {a.schemeName || 'बचत ठेव'} (₹{(a.currentBalance || 0).toLocaleString('en-IN')})
                                                                </option>
                                                            );
                                                        })}
                                                    </select>
                                                </div>

                                                {selectedSavingAccount && (
                                                    <div className="md:col-span-6 flex flex-wrap gap-1.5 text-[10.5px] items-center pb-0.5">
                                                        {(selectedSavingAccount.oldAccountNo || selectedSavingAccount.legacyAccountNumber) && (
                                                            <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-sm border border-primary/20 font-bold font-mono">
                                                                जुना: {selectedSavingAccount.oldAccountNo || selectedSavingAccount.legacyAccountNumber}
                                                            </span>
                                                        )}
                                                        <span className="bg-white px-2 py-0.5 rounded-sm border border-gray-300 text-gray-700 font-semibold">
                                                            शिल्लक: <b className="font-mono text-gray-900">₹{(selectedSavingAccount.currentBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                                        </span>
                                                        {(selectedSavingAccount.minimumBalance || 0) > 0 && (
                                                            <span className="bg-white px-2 py-0.5 rounded-sm border border-gray-300 text-gray-600">
                                                                किमान: <b className="font-mono">₹{(selectedSavingAccount.minimumBalance || 0).toLocaleString('en-IN')}</b>
                                                            </span>
                                                        )}
                                                        <span className="bg-emerald-50 text-emerald-900 px-2 py-0.5 rounded-sm border border-emerald-300 font-bold">
                                                            वर्गपात्र: <b className="font-mono text-emerald-700">₹{Math.max(0, (selectedSavingAccount.currentBalance || 0) - (selectedSavingAccount.lienAmount || 0) - (selectedSavingAccount.minimumBalance || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-amber-50 border border-amber-300 rounded-sm text-[11px] text-amber-900">
                                                <span>या कर्जदाराचे सक्रिय बचत खाते आढळले नाही.</span>
                                                <button
                                                    type="button"
                                                    onClick={() => setSavingAccountSourceType('OTHER')}
                                                    className="text-primary font-bold underline cursor-pointer"
                                                >
                                                    इतर बचत खाते शोधा
                                                </button>
                                            </div>
                                        )
                                    ) : (
                                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                                            <div className="md:col-span-5">
                                                <label className={labelClass}>इतर बचत खाते शोधा (खाते क्र. / नाव / CIF)</label>
                                                <div className="relative">
                                                    <input
                                                        type="text"
                                                        value={otherSavingSearchQuery}
                                                        onChange={(e) => {
                                                            const q = e.target.value;
                                                            setOtherSavingSearchQuery(q);
                                                            searchOtherSavingAccounts(q);
                                                        }}
                                                        placeholder="खाते क्र., नाव, मोबाईल किंवा CIF..."
                                                        disabled={isPassingMode}
                                                        className={`${inputClass} pr-7`}
                                                    />
                                                    <Search className="w-3.5 h-3.5 absolute right-2 top-2 text-gray-400 pointer-events-none" />
                                                </div>
                                            </div>

                                            {otherSavingSearchResults.length > 0 && !selectedSavingAccount && (
                                                <div className="md:col-span-7">
                                                    <label className={`${labelClass} text-primary`}>
                                                        शोध निकाल ({otherSavingSearchResults.length} खाती)
                                                    </label>
                                                    <select
                                                        onChange={(e) => {
                                                            const accId = parseInt(e.target.value);
                                                            const acc = otherSavingSearchResults.find(a => a.savingAccountID === accId);
                                                            if (acc) {
                                                                setSelectedSavingAccount(acc);
                                                                setFormData(p => ({
                                                                    ...p,
                                                                    sourceSavingAccountID: acc.savingAccountID,
                                                                    transferFromSavingAccountNo: acc.accountNo,
                                                                    savingCustomerName: acc.customerName || ''
                                                                }));
                                                            }
                                                        }}
                                                        defaultValue=""
                                                        className={`${inputClass} border-primary font-semibold`}
                                                    >
                                                        <option value="" disabled>-- बचत खाते निवडा --</option>
                                                        {otherSavingSearchResults.map(a => {
                                                            const oldNo = a.oldAccountNo || a.legacyAccountNumber;
                                                            return (
                                                                <option key={a.savingAccountID} value={a.savingAccountID}>
                                                                    {format14DigitDisplay(a.accountNo)} {oldNo ? `[जुना: ${oldNo}]` : ''} - {a.customerName} (₹{(a.currentBalance || 0).toLocaleString('en-IN')})
                                                                </option>
                                                            );
                                                        })}
                                                    </select>
                                                </div>
                                            )}

                                            {selectedSavingAccount && (
                                                <div className="md:col-span-7 flex flex-wrap gap-1.5 text-[10.5px] items-center pb-0.5">
                                                    <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-sm border border-primary/20 font-bold">
                                                        {selectedSavingAccount.customerName} ({format14DigitDisplay(selectedSavingAccount.accountNo)}{selectedSavingAccount.oldAccountNo || selectedSavingAccount.legacyAccountNumber ? ` | जुना: ${selectedSavingAccount.oldAccountNo || selectedSavingAccount.legacyAccountNumber}` : ''})
                                                    </span>
                                                    <span className="bg-emerald-50 text-emerald-900 px-2 py-0.5 rounded-sm border border-emerald-300 font-bold">
                                                        वर्गपात्र: <b className="font-mono text-emerald-700">₹{Math.max(0, (selectedSavingAccount.currentBalance || 0) - (selectedSavingAccount.lienAmount || 0) - (selectedSavingAccount.minimumBalance || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedSavingAccount(null);
                                                            setFormData(p => ({
                                                                ...p,
                                                                sourceSavingAccountID: undefined,
                                                                transferFromSavingAccountNo: undefined,
                                                                savingCustomerName: undefined
                                                            }));
                                                        }}
                                                        className="text-rose-600 hover:text-rose-800 font-bold underline cursor-pointer"
                                                    >
                                                        बदला
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* STEP 3: Amount & Allocation Split Panel */}
                            <div className="bg-amber-50/40 border border-amber-200/80 rounded-sm p-3 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-amber-200/70">
                                    <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                                        <Coins className="w-3.5 h-3.5 text-primary" />
                                        <span>३. रक्कम व वसुली विभागणी (Amount & Allocation)</span>
                                    </span>

                                    {selectedAccount && !isPassingMode && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => applyQuickAmount('1_INST')}
                                                className="px-2.5 py-1 text-[10.5px] font-bold bg-amber-100/80 text-[#5A1A14] hover:bg-amber-200/90 border border-amber-300 rounded-sm transition-colors flex items-center gap-1 cursor-pointer"
                                                title="१ हप्ता मुद्दल + सर्व व्याज व फी"
                                            >
                                                <Zap className="w-3 h-3 text-[#9A3412]" />
                                                <span>१ हप्ता</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => applyQuickAmount('OVERDUE_ONLY')}
                                                className="px-2.5 py-1 text-[10.5px] font-bold bg-orange-100/80 text-orange-900 hover:bg-orange-200/90 border border-orange-300 rounded-sm transition-colors flex items-center gap-1 cursor-pointer"
                                                title="थकीत मुद्दल + सर्व व्याज व दंड"
                                            >
                                                <Zap className="w-3 h-3 text-orange-700" />
                                                <span>थकीत मुद्दल</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => applyQuickAmount('INTEREST_ONLY')}
                                                className="px-2.5 py-1 text-[10.5px] font-bold bg-emerald-100/80 text-emerald-900 hover:bg-emerald-200/90 border border-emerald-300 rounded-sm transition-colors flex items-center gap-1 cursor-pointer"
                                                title="थकीत येणे व्याज + मेंबर व्याज + दंड"
                                            >
                                                <Zap className="w-3 h-3 text-emerald-700" />
                                                <span>फक्त व्याज</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => applyQuickAmount('FULL_DUE')}
                                                className="px-2.5 py-1 text-[10.5px] font-bold bg-amber-100/80 text-amber-900 hover:bg-amber-200/90 border border-amber-300 rounded-sm transition-colors flex items-center gap-1 cursor-pointer"
                                                title="संपूर्ण मुद्दल + सर्व व्याज + दंड (पूर्ण नील)"
                                            >
                                                <Zap className="w-3 h-3 text-amber-700" />
                                                <span>पूर्ण नील</span>
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* Compact Single-Row Gold Loan Auto Charges Strip */}
                                {accountDetails?.isGoldLoanScheme && (formData.fees || []).some(f => Boolean(f._autoFeeType)) && (() => {
                                    const autoFeeEntries = (formData.fees || [])
                                        .map((fee, index) => ({ fee, index }))
                                        .filter(({ fee }) => Boolean(fee._autoFeeType));
                                    const autoFeesSum = Math.round(
                                        autoFeeEntries.reduce((acc, { fee }) => acc + (Number(fee.amount) || 0), 0) * 100
                                    ) / 100;
                                    return (
                                        <div className="p-2 bg-amber-50/40 rounded-sm border border-amber-200 space-y-1.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-950">
                                                    <span>🏅 सोने तारण इतर आकारणी</span>
                                                    <span className="text-[10px] font-normal text-amber-700">(प्रथम वसुली)</span>
                                                </div>
                                                <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300 font-mono text-[10px] font-bold">
                                                    एकूण: ₹{autoFeesSum.toLocaleString('en-IN')}
                                                </span>
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                                                {autoFeeEntries.map(({ fee, index }) => {
                                                    const basisText =
                                                        fee._autoBasis === 'FlatPrincipal'
                                                            ? 'Flat %'
                                                            : fee._autoBasis === 'OverdueFlatPrincipal'
                                                                ? 'मुदतीनंतर Flat %'
                                                                : fee._autoBasis === 'OverdueAnnualDays'
                                                                    ? `मुदतीनंतर ${fee._autoDays || 0} दि.`
                                                                    : `${fee._autoDays || 0} दि.`;
                                                    const tooltipText = `[${fee.ledgerID}] ${fee._autoLabel} • ${Number(fee._autoRate || 0).toFixed(2)}% (${basisText}) = देय ₹${Number(fee._autoNetDue ?? fee.amount ?? 0).toLocaleString('en-IN')}${
                                                        (fee._autoAlreadyPaid || 0) > 0
                                                            ? ` (एकूण ₹${Number(fee._autoGross || 0).toLocaleString('en-IN')} − आधी वसूल ₹${Number(fee._autoAlreadyPaid).toLocaleString('en-IN')})`
                                                            : ''
                                                    }`;
                                                    return (
                                                        <div key={index} className="p-1.5 rounded-sm bg-white border border-amber-200" title={tooltipText}>
                                                            <div className="flex items-center justify-between gap-1 mb-0.5">
                                                                <label className="text-[11px] font-bold text-amber-950 truncate">
                                                                    {fee._autoLabel || `आकारणी ${index + 1}`}
                                                                </label>
                                                                <div className="flex items-center gap-1 shrink-0">
                                                                    {fee._isManualFeeOverride && !isPassingMode && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleResetAutoFeeRow(index)}
                                                                            className="px-1 py-0.2 text-[9px] font-bold bg-amber-200/90 hover:bg-amber-300 text-amber-950 rounded-xs border border-amber-400 cursor-pointer"
                                                                            title="सिस्टीमने मोजलेली देय आकारणी पुन्हा लागू करा"
                                                                        >
                                                                            Auto
                                                                        </button>
                                                                    )}
                                                                    <span className="text-[9.5px] font-mono font-semibold text-amber-800">
                                                                        ₹{Number(fee._autoNetDue ?? 0).toLocaleString('en-IN')}
                                                                    </span>
                                                                </div>
                                                            </div>
                                                            <input
                                                                type="number"
                                                                value={fee.amount === 0 ? 0 : (fee.amount || '')}
                                                                onChange={(e) => handleFeeChange(index, 'amount', e.target.value)}
                                                                min="0"
                                                                placeholder="0.00"
                                                                disabled={isPassingMode}
                                                                className={`${inputClass} h-[30px] text-right font-mono font-bold border-amber-300 text-amber-950 bg-white focus:border-amber-600`}
                                                            />
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    );
                                })()}

                                {/* Total Amount + 5 Split Inputs Grid */}
                                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5 items-end">
                                    <div className="p-1.5 rounded-sm bg-amber-50/90 border border-amber-200">
                                        <div className="flex items-center justify-between mb-0.5">
                                            <label className="block text-[11px] font-bold text-[#4A1410]">
                                                एकूण जमा (Total ₹) <span className="text-rose-600">*</span>
                                            </label>
                                            {totalFeesAmount > 0 && (
                                                <span className="text-[9.5px] font-mono font-bold text-emerald-700" title="या रकमेत आकारणी / इतर फी समाविष्ट आहे">
                                                    +फी ₹{totalFeesAmount.toLocaleString('en-IN')}
                                                </span>
                                            )}
                                        </div>
                                        <input
                                            type="number"
                                            name="totalAmountReceived"
                                            value={formData.totalAmountReceived || ''}
                                            onChange={handleTotalAmountChange}
                                            min="0"
                                            disabled={isPassingMode}
                                            placeholder="0.00"
                                            className={`w-full border border-amber-400 px-2 py-1 rounded-sm font-mono font-bold text-xs text-right h-[30px] focus:outline-none focus:ring-1 focus:ring-[#B44814] ${
                                                isPassingMode ? 'bg-slate-100 text-gray-700 cursor-not-allowed' : 'bg-white text-[#4A1410]'
                                            }`}
                                        />
                                    </div>

                                    <div className="p-1.5 rounded-sm bg-orange-50/70 border border-amber-200">
                                        <div className="flex items-center justify-between mb-0.5">
                                            <label className="text-[11px] font-bold text-[#4A1410]">मुद्दल (Principal ₹)</label>
                                            {duesSummary && duesSummary.paikiThakbaki > 0 && (
                                                <span className="text-[9.5px] font-mono font-bold text-orange-700" title="थकीत मुद्दल">
                                                    थकीत: ₹{duesSummary.paikiThakbaki.toLocaleString('en-IN')}
                                                </span>
                                            )}
                                        </div>
                                        <input
                                            type="number"
                                            name="principalCollected"
                                            value={formData.principalCollected !== undefined ? formData.principalCollected : ''}
                                            onChange={handleSplitChange}
                                            min="0"
                                            disabled={isPassingMode}
                                            placeholder="0.00"
                                            className={`${inputClass} h-[30px] text-right font-mono font-bold border-amber-300 text-[#4A1410] bg-white focus:border-[#B44814]`}
                                        />
                                    </div>

                                    <div className="p-1.5 rounded-sm bg-emerald-50/70 border border-emerald-200">
                                        <div className="flex items-center justify-between mb-0.5">
                                            <label className="text-[11px] font-bold text-emerald-900">येणे व्याज</label>
                                            {duesSummary && duesSummary.yeneVyaj > 0 && (
                                                <span className="text-[9.5px] font-mono font-bold text-emerald-700">
                                                    ₹{duesSummary.yeneVyaj.toLocaleString('en-IN')}
                                                </span>
                                            )}
                                        </div>
                                        <input
                                            type="number"
                                            name="receivableInterestCollected"
                                            value={formData.receivableInterestCollected !== undefined ? formData.receivableInterestCollected : ''}
                                            onChange={handleSplitChange}
                                            min="0"
                                            disabled={isPassingMode}
                                            placeholder="0.00"
                                            className={`${inputClass} h-[30px] text-right font-mono font-bold border-emerald-300 text-emerald-950 bg-white focus:border-emerald-600`}
                                        />
                                    </div>

                                    <div className="p-1.5 rounded-sm bg-amber-50/80 border border-amber-200">
                                        <div className="flex items-center justify-between mb-0.5 gap-1">
                                            <label className="text-[11px] font-bold text-amber-950">मेंबर व्याज</label>
                                            <div className="flex items-center gap-1">
                                                {isManualInterestOverride && !isPassingMode && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsManualInterestOverride(false);
                                                            const baseTot = Number(formData.totalAmountReceived) || 0;
                                                            autoApportion(baseTot, formData.fees || [], undefined, undefined, false);
                                                        }}
                                                        className="px-1 py-0.2 text-[9px] font-bold bg-amber-200/90 hover:bg-amber-300 text-amber-950 rounded-xs border border-amber-400 cursor-pointer"
                                                        title="सिस्टीमने मोजलेले व्याज पुन्हा लागू करा"
                                                    >
                                                        Auto
                                                    </button>
                                                )}
                                                {duesSummary && duesSummary.days > 0 && (
                                                    <span className="text-[9.5px] font-mono font-semibold text-amber-800">
                                                        {duesSummary.days} दिवस
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        <input
                                            type="number"
                                            name="interestCollected"
                                            value={formData.interestCollected !== undefined ? formData.interestCollected : ''}
                                            onChange={handleSplitChange}
                                            min="0"
                                            disabled={isPassingMode}
                                            placeholder="0.00"
                                            className={`${inputClass} h-[30px] text-right font-mono font-bold border-amber-300 text-amber-950 bg-white focus:border-amber-600`}
                                        />
                                    </div>

                                    <div className="p-1.5 rounded-sm bg-rose-50/70 border border-rose-200">
                                        <div className="flex items-center justify-between mb-0.5 gap-1">
                                            <label className="text-[11px] font-bold text-rose-900">जादा/दंड व्याज</label>
                                            <div className="flex items-center gap-1">
                                                {duesSummary && duesSummary.penalDays > 0 && duesSummary.accruedPenal > 0 && (
                                                    <span className="text-[9px] font-mono font-semibold text-rose-800">
                                                        {duesSummary.penalDays} दि.
                                                    </span>
                                                )}
                                                {duesSummary && duesSummary.dandVyaj > 0 && (
                                                    <span className="text-[9.5px] font-mono font-bold text-rose-700">
                                                        ₹{duesSummary.dandVyaj.toLocaleString('en-IN')}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        <input
                                            type="number"
                                            name="penaltyInterestCollected"
                                            value={formData.penaltyInterestCollected !== undefined ? formData.penaltyInterestCollected : ''}
                                            onChange={handleSplitChange}
                                            min="0"
                                            disabled={isPassingMode}
                                            placeholder="0.00"
                                            className={`${inputClass} h-[30px] text-right font-mono font-semibold border-rose-300 text-rose-950 bg-white focus:border-rose-500`}
                                        />
                                        {duesSummary && !duesSummary.allowManualPenal && (
                                            <div className="text-[9px] text-rose-700 font-semibold mt-0.5">
                                                कमाल अनुज्ञेय: ₹{duesSummary.dandVyaj.toLocaleString('en-IN')}
                                            </div>
                                        )}
                                    </div>

                                    <div className="p-1.5 rounded-sm bg-purple-50/70 border border-purple-200">
                                        <label className="block text-[11px] font-bold text-purple-950 mb-0.5 truncate">सरचार्ज (₹)</label>
                                        <input
                                            type="number"
                                            name="surchargeCollected"
                                            value={formData.surchargeCollected !== undefined ? formData.surchargeCollected : ''}
                                            onChange={handleSplitChange}
                                            min="0"
                                            disabled={isPassingMode}
                                            placeholder="0.00"
                                            className={`${inputClass} h-[30px] text-right font-mono font-semibold border-purple-300 text-purple-950 bg-white focus:border-purple-500`}
                                        />
                                    </div>
                                </div>

                                {/* Compact Optional Toggles Row: Other Fee Ledgers & OTS Waiver */}
                                <div className="pt-2 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <div className="flex items-center gap-2">
                                        {!isPassingMode && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setShowFeesPanel(true);
                                                    addFeeRow();
                                                }}
                                                className="text-primary hover:underline font-bold flex items-center gap-1 cursor-pointer"
                                            >
                                                <PlusCircle className="w-3.5 h-3.5" />
                                                <span>इतर वसूल खाते / फी जोडा</span>
                                            </button>
                                        )}
                                        {(formData.fees || []).filter(f => !f._autoFeeType).length > 0 && (
                                            <span className="px-1.5 py-0.2 rounded-sm bg-primary/10 text-primary font-mono text-[10px] font-bold">
                                                {(formData.fees || []).filter(f => !f._autoFeeType).length} फी खाते
                                            </span>
                                        )}
                                    </div>

                                    <label className="flex items-center gap-1.5 cursor-pointer select-none font-semibold text-amber-900">
                                        <input
                                            type="checkbox"
                                            checked={formData.isOTS || false}
                                            onChange={(e) => setFormData(p => ({ ...p, isOTS: e.target.checked }))}
                                            disabled={isPassingMode}
                                            className="w-3.5 h-3.5 rounded-sm accent-primary cursor-pointer disabled:cursor-not-allowed"
                                        />
                                        <Award className="w-3.5 h-3.5 text-amber-700" />
                                        <span>एकरकमी तडजोड (OTS) / व्याज सूट सवलत</span>
                                    </label>
                                </div>

                                {/* Expanded Dynamic Manual Fee Rows */}
                                {(showFeesPanel || (formData.fees || []).some(f => !f._autoFeeType)) && (
                                    <div className="p-2 bg-white rounded-sm border border-gray-200 space-y-1.5">
                                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] font-bold text-gray-600">
                                            <span>इतर वसूल खाते तपशील (Other Fee Ledgers — फक्त उत्पन्न खाती)</span>
                                            {(formData.fees || []).filter(f => !f._autoFeeType).length === 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowFeesPanel(false)}
                                                    className="text-gray-400 hover:text-gray-700 cursor-pointer"
                                                >
                                                    <X className="w-3.5 h-3.5" />
                                                </button>
                                            )}
                                        </div>
                                        {(formData.fees || [])
                                            .map((fee, index) => ({ fee, index }))
                                            .filter(({ fee }) => !fee._autoFeeType)
                                            .map(({ fee, index }) => (
                                            <div key={index} className="grid grid-cols-12 gap-2 items-center">
                                                <div className="col-span-8">
                                                    <SearchableSelect
                                                        options={feeLedgerOptions}
                                                        value={fee.ledgerID ? String(fee.ledgerID) : ''}
                                                        onChange={(e) => handleFeeChange(index, 'ledgerID', e.target.value)}
                                                        disabled={isPassingMode}
                                                        placeholder="-- लेजर क्र. / उत्पन्नाचे खाते शोधा --"
                                                        searchPlaceholder="लेजर नंबर, कोड किंवा उत्पन्नाचे नाव टाइप करा..."
                                                        countLabel="उत्पन्न खाती"
                                                        minMenuWidth={380}
                                                    />
                                                </div>
                                                <div className="col-span-3">
                                                    <input
                                                        type="number"
                                                        value={fee.amount === 0 ? 0 : (fee.amount || '')}
                                                        onChange={(e) => handleFeeChange(index, 'amount', e.target.value)}
                                                        min="0"
                                                        placeholder="रक्कम ₹"
                                                        disabled={isPassingMode}
                                                        className={`${inputClass} text-right font-mono font-bold`}
                                                    />
                                                </div>
                                                <div className="col-span-1 text-center">
                                                    {!isPassingMode && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                const remainingManual = (formData.fees || []).filter((f, i) => i !== index && !f._autoFeeType).length;
                                                                removeFeeRow(index);
                                                                if (remainingManual === 0) {
                                                                    setShowFeesPanel(false);
                                                                }
                                                            }}
                                                            className="text-rose-500 hover:text-rose-700 p-1 cursor-pointer"
                                                            title="हटवा"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {/* Expanded OTS & Interest Waiver Panel (Only when ticked or waiver > 0) */}
                                {(formData.isOTS || (formData.interestWaived && formData.interestWaived > 0) || (formData.penaltyWaived && formData.penaltyWaived > 0)) && (
                                    <div className="p-2.5 bg-amber-50/90 rounded-sm border border-amber-300 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                        <div>
                                            <label className="block text-[10.5px] font-bold text-amber-900 mb-0.5">
                                                माफ करावयाचे व्याज (Waived ₹)
                                            </label>
                                            <input
                                                type="number"
                                                value={formData.interestWaived || ''}
                                                onChange={(e) => setFormData(p => ({ ...p, interestWaived: parseFloat(e.target.value) || 0 }))}
                                                disabled={isPassingMode}
                                                placeholder="0.00"
                                                className={`${inputClass} border-amber-300 font-mono font-bold text-amber-950 text-right`}
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10.5px] font-bold text-amber-900 mb-0.5">
                                                माफ दंड व्याज (Penalty Waived ₹)
                                            </label>
                                            <input
                                                type="number"
                                                value={formData.penaltyWaived || ''}
                                                onChange={(e) => setFormData(p => ({ ...p, penaltyWaived: parseFloat(e.target.value) || 0 }))}
                                                disabled={isPassingMode}
                                                placeholder="0.00"
                                                className={`${inputClass} border-amber-300 font-mono font-bold text-amber-950 text-right`}
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10.5px] font-bold text-amber-900 mb-0.5">
                                                संचालक मंडळ ठराव क्र. <span className="text-rose-600">*</span>
                                            </label>
                                            <input
                                                type="text"
                                                value={formData.resolutionNo || ''}
                                                onChange={(e) => setFormData(p => ({ ...p, resolutionNo: e.target.value }))}
                                                disabled={isPassingMode}
                                                placeholder="उदा. BR-2026/45"
                                                required
                                                className={`${inputClass} border-amber-300 font-bold text-amber-950`}
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* STEP 4: Clean Horizontal Footer Action Bar */}
                            <div className="pt-2.5 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="px-2.5 py-1 rounded-sm bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold">
                                        पावती एकूण: <b className="font-mono text-emerald-700">₹{(formData.totalAmountReceived || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                    </span>
                                    <span className={`px-2.5 py-1 rounded-sm font-semibold border ${
                                        hasAllocationMismatch
                                            ? 'bg-rose-50 border-rose-300 text-rose-900'
                                            : 'bg-slate-50 border-gray-200 text-gray-800'
                                    }`}>
                                        घेतलेला वसूल: <b className={`font-mono ${hasAllocationMismatch ? 'text-rose-700' : 'text-gray-900'}`}>₹{allocatedRecoveryTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                    </span>
                                    {(totalFeesAmount > 0 || expectedExpensesRecovered > 0) && (
                                        <span className="px-2 py-1 rounded-sm bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                                            (कर्ज: <b className="font-mono">₹{allocatedLoanRecoveryTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                            {expectedExpensesRecovered > 0 && <> + येणे खर्च: <b className="font-mono text-rose-800">₹{expectedExpensesRecovered.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b></>}
                                            {totalFeesAmount > 0 && <> + इतर फी: <b className="font-mono text-emerald-800">₹{totalFeesAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b></>}
                                            )
                                        </span>
                                    )}
                                    {hasAllocationMismatch && (
                                        <span className="px-2.5 py-1 rounded-sm bg-rose-100 border border-rose-400 text-rose-900 font-bold">
                                            तफावत: <b className="font-mono text-rose-700">{allocationDifference > 0 ? '+' : '-'}₹{Math.abs(allocationDifference).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                        </span>
                                    )}
                                    {duesSummary && (
                                        <span className="px-2.5 py-1 rounded-sm bg-primary/5 border border-primary/20 text-gray-800 font-semibold">
                                            नवीन मुद्दल बाकी: <b className="font-mono text-primary">₹{duesSummary.shillakKarjRakkam.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b>
                                        </span>
                                    )}
                                </div>

                                {isPassingMode ? (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={handlePrintClick}
                                            className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                                        >
                                            <Printer className="w-3.5 h-3.5 text-primary" />
                                            <span>प्रिंट पूर्वावलोकन</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setRejectModalOpen(true)}
                                            disabled={passingActionLoading}
                                            className="px-3 py-1.5 rounded-sm bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                        >
                                            <Trash2 className="w-3.5 h-3.5" />
                                            <span>पावती रिजेक्ट करा</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handlePassVoucher}
                                            disabled={passingActionLoading}
                                            className="px-4 py-1.5 rounded-sm bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                        >
                                            <CheckCircle className="w-3.5 h-3.5" />
                                            <span>{passingActionLoading ? 'पास होत आहे...' : 'पावती पास करा (Approve)'}</span>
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
                                            <span>नवीन पावती</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (lastSavedCollectionId) {
                                                    let found = collections.find(c => c.loanCollectionID === lastSavedCollectionId);
                                                    if (!found) {
                                                        try {
                                                            const res = await axios.get(`/api/LoanCollections/${lastSavedCollectionId}`);
                                                            if (res.data) found = res.data;
                                                        } catch {
                                                            // handled below
                                                        }
                                                    }
                                                    if (found) handleDirectWhatsAppShare(found);
                                                    else alert('पावती सापडली नाही.');
                                                } else {
                                                    alert('कृपया आधी जमा माहिती जतन (Save) करा.');
                                                }
                                            }}
                                            className="px-3 py-1.5 rounded-sm bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                                        >
                                            <Share2 className="w-3.5 h-3.5" />
                                            <span>WhatsApp</span>
                                        </button>

                                        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer select-none pr-1">
                                            <input
                                                type="checkbox"
                                                checked={autoPrintReceipt}
                                                onChange={(e) => {
                                                    const next = e.target.checked;
                                                    setAutoPrintReceipt(next);
                                                    try {
                                                        localStorage.setItem('cbs_loan_auto_open_receipt', next ? '1' : '0');
                                                    } catch {}
                                                }}
                                                className="rounded border-gray-300 text-primary focus:ring-primary"
                                            />
                                            <span>सेव्ह होताच पावती उघडा</span>
                                        </label>

                                        <button
                                            type="button"
                                            onClick={handlePrintClick}
                                            className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-primary border border-primary/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                                        >
                                            <Printer className="w-3.5 h-3.5" />
                                            <span>प्रिंट</span>
                                        </button>

                                        <button
                                            type="submit"
                                            disabled={isSaving}
                                            className={`px-5 py-1.5 rounded-sm bg-primary hover:opacity-90 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer transition-all ${
                                                isSaving ? 'opacity-70 cursor-not-allowed' : ''
                                            }`}
                                        >
                                            {isSaving ? (
                                                <>
                                                    <Clock className="w-3.5 h-3.5 animate-spin" />
                                                    <span>जतन होत आहे...</span>
                                                </>
                                            ) : (
                                                <>
                                                    <Save className="w-3.5 h-3.5" />
                                                    <span>जतन करा (Save)</span>
                                                </>
                                            )}
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* RIGHT 4 COLUMNS: CONSOLIDATED LOAN ACCOUNT & DUES PANEL */}
                    <div className="lg:col-span-4 bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-hidden">
                        {/* Card Strip */}
                        <div className="px-3.5 py-2 bg-teal-50/70 border-b border-teal-200/70 flex items-center justify-between gap-2">
                            <span className="border-l-4 border-primary pl-2 text-primary font-bold text-xs">
                                कर्ज खाते स्थिती व थकबाकी (Loan & Dues)
                            </span>
                            <div className="flex items-center gap-1.5">
                                {!isPassingMode && selectedAccount && (
                                    <button
                                        type="button"
                                        onClick={() => setShowAddRecoveryChargeModal(true)}
                                        className="px-2 py-0.5 rounded-sm bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer transition shadow-2xs"
                                        title="थकबाकी कर्जाच्या येणे बाकीत वसूली / पोसटेज खर्च अ‍ॅड करा (Dr कर्ज / Cr उत्पन्न)"
                                    >
                                        <PlusCircle className="w-3 h-3 text-amber-800" />
                                        <span>+ वसूली / पोसटेज खर्च</span>
                                    </button>
                                )}
                                {npaStatus && (
                                    <span
                                        className={`px-2 py-0.5 rounded-sm text-[10px] font-bold border ${
                                            npaStatus.category === 'Standard'
                                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                : 'bg-rose-50 text-rose-800 border-rose-300'
                                        }`}
                                    >
                                        {npaStatus.categoryMarathi}
                                    </span>
                                )}
                            </div>
                        </div>

                        {selectedAccount && duesSummary ? (
                            <div className="p-3 space-y-2.5">
                                {/* 1. Account Identity Box */}
                                <div className="p-2.5 rounded-sm bg-teal-50/50 border border-teal-200/80 space-y-1.5">
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <div className="text-xs font-bold text-gray-900 leading-snug">
                                                {selectedBorrowerName}
                                            </div>
                                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10.5px]">
                                                <span className="font-mono font-bold text-primary">
                                                    {format14DigitDisplay(selectedAccount.loanAccountNo)}
                                                </span>
                                                {selectedBorrowerCif && (
                                                    <span className="px-1.5 py-0.2 rounded-sm bg-white border border-teal-200 text-gray-700 font-mono text-[10px] font-semibold">
                                                        CIF: {selectedBorrowerCif}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {selectedAccount.legacyAccountNumber && (
                                            <span className="px-2 py-0.5 rounded-sm bg-white border border-teal-300 text-primary font-mono text-[10.5px] font-bold shrink-0 shadow-2xs">
                                                जुना क्र.: {selectedAccount.legacyAccountNumber}
                                            </span>
                                        )}
                                    </div>

                                    <div className="pt-1.5 border-t border-teal-200/70 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10.5px] text-gray-700">
                                        <span>
                                            योजना: <b className="text-gray-900">{selectedAccount.loanRate?.shortName || selectedAccount.loanRate?.loanType || '-'}</b>
                                        </span>
                                        <span>
                                            दर: <b className="font-mono text-primary">{duesSummary.interestRate.toFixed(2)}%</b>
                                        </span>
                                        <span>
                                            पद्धत: <b>{selectedAccount.loanRate?.interestCalculationMethod || 'Daily Reducing'}</b>
                                        </span>
                                        {selectedAccount.branch?.branchName && (
                                            <span>
                                                शाखा: <b>{selectedAccount.branch.branchName}</b>
                                            </span>
                                        )}
                                    </div>

                                    {activeGoldCustody && (
                                        <div
                                            className={`mt-1.5 px-2 py-1.5 rounded-sm border text-[10.5px] flex flex-wrap items-center justify-between gap-1.5 ${
                                                activeGoldCustody.custodyStatus === 'REPLEDGED_BORROWING'
                                                    ? 'bg-rose-50 border-rose-300 text-rose-900'
                                                    : activeGoldCustody.custodyStatus === 'RELEASED_TO_CUSTOMER'
                                                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                                      : 'bg-amber-50 border-amber-300 text-amber-950'
                                            }`}
                                        >
                                            <div>
                                                <span className="font-bold">🏅 दागिने कस्टडी:</span>{' '}
                                                <b>{activeGoldCustody.locationSummary || 'शाखा तिजोरी'}</b>
                                                {activeGoldCustody.custody?.packetNumber && (
                                                    <span className="ml-1 font-mono font-bold">
                                                        (पाकीट: {activeGoldCustody.custody.packetNumber})
                                                    </span>
                                                )}
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    sessionStorage.setItem('cbs_target_collateral_loan_id', String(selectedAccount.loanAccountID));
                                                    if (onNavigate) onNavigate('loan-documents', { loanAccountId: selectedAccount.loanAccountID });
                                                }}
                                                className="px-1.5 py-0.5 rounded bg-white border border-amber-400 text-amber-900 font-bold text-[9.5px] hover:bg-amber-100 cursor-pointer"
                                            >
                                                ट्रॅकिंग पहा
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* 2. Four Key KPI Tiles (2x2 Grid) in Soft Pastel Shades */}
                                <div className="grid grid-cols-2 gap-2">
                                    <div className="p-2 rounded-sm bg-amber-50/80 border border-amber-200 flex flex-col justify-between">
                                        <div>
                                            <div className="text-[10px] font-bold text-[#5A1A14]">चालू मुद्दल बाकी</div>
                                            <div className="text-sm font-black font-mono text-[#4A1410] mt-0.5">
                                                ₹{duesSummary.yeneBaki.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                            </div>
                                        </div>
                                        <div className="text-[9.5px] font-bold text-[#5A1A14] mt-1 leading-snug bg-white/85 px-1.5 py-0.5 rounded-xs border border-amber-200/80 font-mono flex flex-wrap items-center gap-x-1">
                                            <span className="whitespace-nowrap">मुद्दल: ₹{duesSummary.purePrincipal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                                            {(duesSummary.postedInterestInPrincipal > 0 || duesSummary.postedRecoveryChargesInPrincipal === 0) && (
                                                <span className="whitespace-nowrap">+ व्याज: ₹{duesSummary.postedInterestInPrincipal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                                            )}
                                            {duesSummary.postedRecoveryChargesInPrincipal > 0 && (
                                                <span className="whitespace-nowrap text-amber-800">+ खर्च: ₹{duesSummary.postedRecoveryChargesInPrincipal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                                            )}
                                        </div>
                                    </div>

                                    <div className="p-2 rounded-sm bg-amber-50/80 border border-amber-200 flex flex-col justify-between">
                                        <div>
                                            <div className="text-[10px] font-bold text-amber-900">आज एकूण देय रक्कम</div>
                                            <div className="text-sm font-black font-mono text-amber-950 mt-0.5">
                                                ₹{duesSummary.ekunVasulpatra.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                            </div>
                                        </div>
                                        <div className="text-[9.5px] font-bold text-amber-900 mt-1 leading-snug bg-white/85 px-1.5 py-0.5 rounded-xs border border-amber-200/80 font-mono flex flex-wrap items-center gap-x-1">
                                            <span className="whitespace-nowrap">₹{duesSummary.vasulpatra.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                                            <span className="whitespace-nowrap">+ मेंबर व्याज: ₹{duesSummary.vyaj.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                                            {(duesSummary.yeneVyaj + duesSummary.dandVyaj) > 0 && (
                                                <span className="whitespace-nowrap">+ इतर: ₹{(duesSummary.yeneVyaj + duesSummary.dandVyaj).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                                            )}
                                            {duesSummary.vasuliFee > 0 && (
                                                <span className="whitespace-nowrap text-emerald-800">+ फी: ₹{duesSummary.vasuliFee.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                                            )}
                                        </div>
                                    </div>

                                    <div className="p-2 rounded-sm bg-orange-50/70 border border-amber-200">
                                        <div className="flex items-center justify-between text-[10px] font-bold text-[#5A1A14]">
                                            <span>मंजूर / एकूण वाटप</span>
                                            {accountDetails?.disbursementCount && accountDetails.disbursementCount > 1 ? (
                                                <span className="px-1 rounded-sm bg-amber-100 text-amber-900 text-[9px]">
                                                    {accountDetails.disbursementCount} टप्पे
                                                </span>
                                            ) : null}
                                        </div>
                                        <div className="text-xs font-bold font-mono text-[#4A1410] mt-0.5">
                                            ₹{duesSummary.totalDisbursed.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </div>
                                        {(accountDetails?.pendingSanctionedAmount || 0) > 0 && (
                                            <div className="text-[9.5px] text-[#7C2418] font-semibold mt-0.5">
                                                शिल्लक मंजुरी: ₹{accountDetails?.pendingSanctionedAmount?.toLocaleString('en-IN')}
                                            </div>
                                        )}
                                    </div>

                                    <div className="p-2 rounded-sm bg-emerald-50/70 border border-emerald-200">
                                        <div className="text-[10px] font-bold text-emerald-900">
                                            {selectedAccount.loanRate?.loanInstallmentType?.includes('व्याजवरती') ? 'हप्ता प्रकार: व्याजवरती' : 'नियमित हप्ता (EMI)'}
                                        </div>
                                        <div className="text-xs font-bold font-mono text-emerald-800 mt-0.5">
                                            ₹{(duesSummary.regularInstallmentAmount || selectedAccount.installmentAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </div>
                                        <div className="text-[9.5px] text-emerald-900/80 mt-0.5">
                                            उचल: {duesSummary.disbursementDate ? formatDateSafe(duesSummary.disbursementDate) : '-'}
                                        </div>
                                    </div>
                                </div>

                                {/* 3. Clean Scannable Dues & Interest Breakdown List in Soft Pastel Shades */}
                                <div className="border border-gray-200 rounded-sm divide-y divide-gray-200/70 text-[11px] overflow-hidden">
                                    <div className="px-2.5 py-1.5 flex items-center justify-between bg-teal-50/60">
                                        <span className="text-teal-950 font-semibold">कर्ज उचल दिनांक</span>
                                        <span className="font-mono font-bold text-teal-950">
                                            {duesSummary.disbursementDate ? formatDateSafe(duesSummary.disbursementDate) : '-'}
                                        </span>
                                    </div>

                                    <div className="px-2.5 py-1.5 flex items-center justify-between bg-cyan-50/60">
                                        <span className="text-cyan-950 font-semibold">व्याज आकारणी पासून</span>
                                        <span className="font-mono font-bold text-cyan-950">
                                            {duesSummary.fromDateStrGrid ? formatDateSafe(duesSummary.fromDateStrGrid) : '-'}
                                        </span>
                                    </div>

                                    <div className="px-2.5 py-1.5 flex items-center justify-between bg-amber-50/60">
                                        <span className="text-[#4A1410] font-semibold">व्याज आकारणी दिवस</span>
                                        <span className="font-mono font-bold text-primary">
                                            {duesSummary.days} दिवस
                                        </span>
                                    </div>

                                    <div className="px-2.5 py-1.5 flex items-center justify-between bg-rose-50/60">
                                        <span className="text-rose-950 font-semibold">थकीत हप्ते / थकीत दिनांक</span>
                                        <span className="font-mono font-bold text-rose-700">
                                            {duesSummary.thakitHapteCount} हप्ते
                                            {duesSummary.thakitDinank !== '-' && (
                                                <span className="text-rose-800/80 font-normal ml-1">({duesSummary.thakitDinank})</span>
                                            )}
                                        </span>
                                    </div>

                                    <div className="px-2.5 py-1.5 flex items-center justify-between bg-orange-50/70">
                                        <span className="text-orange-950 font-semibold">थकीत मुद्दल</span>
                                        <span className="font-mono font-bold text-orange-800">
                                            ₹{duesSummary.paikiThakbaki.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>

                                    <div className="px-2.5 py-1.5 flex items-center justify-between bg-amber-50/60">
                                        <span className="text-[#4A1410] font-semibold">
                                            वसूलपात्र मुद्दल
                                            {!duesSummary.isMultiInstallmentLoan && duesSummary.postedInterestInPrincipal > 0 && (
                                                <span className="text-[10px] text-[#7C2418]/80 font-normal ml-1">
                                                    (मुद्दल ₹{duesSummary.purePrincipal.toLocaleString('en-IN')} + व्याज ₹{duesSummary.postedInterestInPrincipal.toLocaleString('en-IN')})
                                                </span>
                                            )}
                                        </span>
                                        <span className="font-mono font-bold text-[#4A1410]">
                                            ₹{duesSummary.vasulpatra.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>

                                    <div className="px-2.5 py-1.5 flex items-center justify-between bg-amber-50/70">
                                        <span className="text-amber-950 font-semibold">
                                            मेंबर व्याज
                                            {isManualInterestOverride && duesSummary.systemVyaj !== duesSummary.vyaj && (
                                                <span className="text-[9.5px] text-amber-800/80 font-normal ml-1">
                                                    (सिस्टीम: ₹{duesSummary.systemVyaj.toLocaleString('en-IN')})
                                                </span>
                                            )}
                                        </span>
                                        <span className="font-mono font-bold text-amber-900">
                                            ₹{duesSummary.vyaj.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>

                                    <div className="px-2.5 py-1.5 flex items-center justify-between bg-emerald-50/60">
                                        <span className="text-emerald-950 font-semibold">मागील येणे व्याज</span>
                                        <span className="font-mono font-bold text-emerald-800">
                                            ₹{duesSummary.yeneVyaj.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>

                                    <div className="px-2.5 py-1.5 flex items-center justify-between bg-pink-50/60">
                                        <span className="text-pink-950 font-semibold">
                                            दंड / जादा व्याज
                                            {duesSummary.accruedPenal > 0 && (
                                                <span className="text-[9.5px] text-rose-800/80 font-normal ml-1">
                                                    ({duesSummary.penalRate}% · {duesSummary.penalDays} दि.
                                                    {duesSummary.bookedPenal > 0 ? ` + बुक ₹${duesSummary.bookedPenal.toLocaleString('en-IN')}` : ''})
                                                </span>
                                            )}
                                        </span>
                                        <span className="font-mono font-bold text-rose-700">
                                            ₹{duesSummary.dandVyaj.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>

                                    {accountDetails && (
                                        <div className="px-2.5 py-1.5 flex items-center justify-between bg-purple-50/50">
                                            <span className="text-purple-950 font-semibold">३१/३ अखेर बाकी</span>
                                            <span className="font-mono font-bold text-purple-950">
                                                ₹{accountDetails.march31Balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    )}

                                    {duesSummary.vasuliFee > 0 && (
                                        <div className="px-2.5 py-1.5 flex items-center justify-between bg-emerald-50/70">
                                            <span className="text-emerald-950 font-semibold">इतर वसूल फी</span>
                                            <span className="font-mono font-bold text-emerald-800">
                                                ₹{duesSummary.vasuliFee.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    )}

                                    {(duesSummary.postedRecoveryChargesInPrincipal > 0 || duesSummary.pendingPrincipalCharges > 0 || duesSummary.unpaidRecoveryExpenses > 0) && (
                                        <div className="px-2.5 py-1.5 flex items-center justify-between bg-amber-50/70">
                                            <span className="text-amber-950 font-semibold">
                                                वसूली / पोसटेज खर्च
                                                {duesSummary.pendingPrincipalCharges > 0 && (
                                                    <span className="text-[9.5px] text-amber-800 ml-1">
                                                        (पासिंग प्रलंबित: ₹{duesSummary.pendingPrincipalCharges.toLocaleString('en-IN')})
                                                    </span>
                                                )}
                                            </span>
                                            <span className="font-mono font-bold text-amber-900">
                                                {duesSummary.postedRecoveryChargesInPrincipal > 0 && `मुद्दलात ₹${duesSummary.postedRecoveryChargesInPrincipal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
                                                {duesSummary.postedRecoveryChargesInPrincipal > 0 && duesSummary.unpaidRecoveryExpenses > 0 && ' | '}
                                                {duesSummary.unpaidRecoveryExpenses > 0 && `येणे ₹${duesSummary.unpaidRecoveryExpenses.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
                                                {duesSummary.postedRecoveryChargesInPrincipal === 0 && duesSummary.unpaidRecoveryExpenses === 0 && `प्रलंबित ₹${duesSummary.pendingPrincipalCharges.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
                                            </span>
                                        </div>
                                    )}

                                    <div className="px-2.5 py-2 flex items-center justify-between bg-teal-50/90 border-l-4 border-l-primary">
                                        <span className="text-teal-950 font-bold">वसुलीनंतर नवीन शिल्लक कर्ज</span>
                                        <span className="font-mono font-black text-xs text-primary">
                                            ₹{duesSummary.shillakKarjRakkam.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>
                                </div>

                                {/* Multiple Disbursement Tranches (if >1) */}
                                {accountDetails?.tranches && accountDetails.tranches.length > 1 && (
                                    <div className="p-2 rounded-sm bg-amber-50/70 border border-amber-200 text-[10.5px] space-y-1">
                                        <div className="font-bold text-amber-900">टप्पानिहाय वाटप तपशील:</div>
                                        <div className="flex flex-wrap gap-1.5">
                                            {accountDetails.tranches.filter(Boolean).map((t, idx) => (
                                                <span key={t.disbursementID || idx} className="px-1.5 py-0.5 bg-white rounded-sm border border-amber-300 text-gray-800 font-mono">
                                                    टप्पा {idx + 1}: <b>₹{(t?.disbursementAmount || 0).toLocaleString('en-IN')}</b> ({t?.disbursementDate ? new Date(t.disbursementDate).toLocaleDateString('en-GB') : '-'})
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {/* Schedule Chart Action Button */}
                                <button
                                    type="button"
                                    onClick={() => setShowInstallmentModal(true)}
                                    className="w-full py-1.5 px-3 rounded-sm bg-primary/10 hover:bg-primary hover:text-white text-primary border border-primary/25 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                >
                                    <Calendar className="w-3.5 h-3.5" />
                                    <span>हप्ता परतफेड वेळापत्रक चार्ट पहा</span>
                                    {accountDetails?.schedule && accountDetails.schedule.length > 0 && (
                                        <span className="font-mono text-[10.5px] opacity-90">
                                            ({accountDetails.schedule.length} हप्ते)
                                        </span>
                                    )}
                                </button>
                            </div>
                        ) : (
                            <div className="p-6 text-center text-gray-500 flex flex-col items-center justify-center min-h-[260px] space-y-2">
                                <div className="p-2.5 rounded-full bg-slate-100 text-gray-400 border border-gray-200">
                                    <Landmark className="w-6 h-6" />
                                </div>
                                <div className="text-xs font-bold text-gray-700">
                                    {borrowerLoans.length > 1
                                        ? 'डावीकडील यादीतून कर्ज खाते निवडा'
                                        : 'कोणतेही कर्ज खाते निवडलेले नाही'}
                                </div>
                                <p className="text-[11px] text-gray-500 max-w-[230px]">
                                    कर्ज प्रकार व कर्जदार निवडताच येथे मुद्दल बाकी, चालू/येणे व्याज, थकीत हप्ते आणि NPA स्थिती दिसेल.
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            </form>

            {/* Installment Schedule Modal Window - Matching Smart Banking ERP Theme */}
            {showInstallmentModal && selectedAccount && (
                <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-2 animate-in fade-in duration-150">
                    <div className="bg-white rounded-sm shadow-2xl w-full max-w-[97vw] xl:max-w-[1460px] max-h-[92vh] flex flex-col overflow-hidden border border-gray-300">
                        {/* Modal Header */}
                        <div className="bg-primary text-white p-2.5 flex justify-between items-center rounded-t-sm shadow-xs border-b border-primary/30">
                            <div className="flex items-center gap-2.5">
                                <div className="p-1.5 bg-white/10 rounded-sm">
                                    <Calendar className="w-4 h-4 text-white" />
                                </div>
                                <div>
                                    <h2 className="text-sm font-bold flex items-center gap-2 flex-wrap">
                                        <span>कर्ज हप्ता परतफेड वेळापत्रक चार्ट (Loan Installment Schedule)</span>
                                        <span className="bg-white/20 text-white text-[11px] px-2 py-0.5 rounded-sm font-mono font-bold">
                                            {selectedAccount.loanAccountNo}
                                        </span>
                                        {selectedAccount.legacyAccountNumber && (
                                            <span className="bg-amber-300 text-slate-950 text-[11px] px-2 py-0.5 rounded-sm font-mono font-bold">
                                                जुना क्र.: {selectedAccount.legacyAccountNumber}
                                            </span>
                                        )}
                                    </h2>
                                    <p className="text-[11px] text-white/90 mt-0.5 flex flex-wrap items-center gap-2">
                                        <span>खातेदार: <strong className="text-white">{selectedBorrowerName}</strong></span>
                                        {selectedBorrowerCif && (
                                            <>
                                                <span>•</span>
                                                <span>CIF: <strong className="text-white font-mono">{selectedBorrowerCif}</strong></span>
                                            </>
                                        )}
                                        <span>•</span>
                                        <span>कर्ज प्रकार: <strong className="text-white">{selectedAccount.loanRate?.shortName || selectedAccount.loanRate?.loanType || '-'}</strong></span>
                                        <span>•</span>
                                        <span>कर्ज वाटप दिनांक: <strong className="text-amber-200 font-mono">{formatDateSafe(accountDetails?.disbursementDate || selectedAccount.loanDisbursementDate || selectedAccount.openingDate)}</strong></span>
                                        <span>•</span>
                                        <span>मंजूर रक्कम: <strong className="text-white">₹{(accountDetails?.sanctionedAmount || selectedAccount.sanctionedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></span>
                                        <span>•</span>
                                        <span>व्याजदर: <strong className="text-white">{selectedAccount.loanRate?.interestRate || selectedAccount.interestRate || 0}%</strong></span>
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => window.print()}
                                    className="px-2.5 py-1 bg-white/15 hover:bg-white/25 text-white rounded-sm text-xs font-bold transition-colors flex items-center gap-1 border border-white/30 cursor-pointer"
                                >
                                    <Printer size={13} /> प्रिंट
                                </button>
                                <button
                                    onClick={() => setShowInstallmentModal(false)}
                                    className="text-white/80 hover:text-white hover:bg-white/20 p-1 rounded-sm transition-colors cursor-pointer"
                                    title="बंद करा"
                                >
                                    <X size={18} />
                                </button>
                            </div>
                        </div>

                        {/* Modal Body */}
                        <div className="p-2.5 overflow-y-auto flex-1 bg-gray-50 flex flex-col gap-2.5">
                            {/* KPI Summary Cards */}
                            {(() => {
                                const schedule = accountDetails?.schedule || [];
                                const totalCount = schedule.length;
                                const totalPrincipal = schedule.reduce((sum, s) => sum + (s.principalAmount || 0), 0);
                                const totalInterest = schedule.reduce((sum, s) => sum + (s.interestAmount || 0), 0);
                                const totalEMI = schedule.reduce((sum, s) => sum + (s.totalAmount || 0), 0);

                                const paidList = schedule.filter(s => s.status === 'Paid');
                                const paidCount = paidList.length;
                                const paidPrincipal = paidList.reduce((sum, s) => sum + (s.paidPrincipal || s.principalAmount || 0), 0);
                                const paidTotal = paidList.reduce((sum, s) => sum + (s.totalAmount || 0), 0);

                                const partialList = schedule.filter(s => s.status === 'Partially Paid');
                                const partialCount = partialList.length;
                                const partialPaidPrincipal = partialList.reduce((sum, s) => sum + (s.paidPrincipal || 0), 0);

                                const collectionDateObj = parseDateSafe(formData.collectionDate || new Date());
                                collectionDateObj.setHours(0, 0, 0, 0);

                                const overdueList = schedule.filter(s => {
                                    if (s.status === 'Paid') return false;
                                    const dDate = parseDateSafe(s.dueDate);
                                    dDate.setHours(0, 0, 0, 0);
                                    return s.status === 'Overdue' || (dDate <= collectionDateObj && s.status !== 'Paid');
                                });
                                const overdueCount = overdueList.length;
                                const overduePrincipal = overdueList.reduce((sum, s) => sum + (s.remainingPrincipal || s.principalAmount || 0), 0);

                                const pendingList = schedule.filter(s => s.status !== 'Paid');
                                const pendingCount = pendingList.length;
                                const currentBalance = selectedAccount.principalBalance || 0;

                                return (
                                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                                        {/* 1. Total EMIs */}
                                        <div className="bg-white p-2 rounded-sm border border-slate-200 shadow-xs flex flex-col justify-between">
                                            <div className="flex items-center justify-between text-primary">
                                                <span className="text-[10px] font-bold uppercase tracking-wider">एकूण हप्ते (Total EMIs)</span>
                                                <FileText size={13} />
                                            </div>
                                            <div className="mt-1 flex items-baseline justify-between">
                                                <span className="text-base font-bold text-slate-800">{totalCount}</span>
                                                <span className="text-xs text-primary font-bold">₹ {totalEMI.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                            </div>
                                            <span className="text-[10px] text-gray-500 mt-0.5 truncate">मुद्दल: ₹{totalPrincipal.toLocaleString('en-IN')} | व्याज: ₹{totalInterest.toLocaleString('en-IN')}</span>
                                        </div>

                                        {/* 2. Paid / Nil EMIs */}
                                        <div className="bg-emerald-50/40 p-2 rounded-sm border border-emerald-300 shadow-xs flex flex-col justify-between">
                                            <div className="flex items-center justify-between text-emerald-800">
                                                <span className="text-[10px] font-bold uppercase tracking-wider">पूर्ण भरले / निल (Nil)</span>
                                                <CheckCircle size={13} />
                                            </div>
                                            <div className="mt-1 flex items-baseline justify-between">
                                                <span className="text-base font-bold text-emerald-700">{paidCount}</span>
                                                <span className="text-xs text-emerald-700 font-bold">₹ {paidPrincipal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                            </div>
                                            <span className="text-[10px] text-emerald-700 mt-0.5 truncate">हप्ते निल झाले: {paidCount} / {totalCount}</span>
                                        </div>

                                        {/* 3. Partially Paid EMIs */}
                                        <div className="bg-amber-50/40 p-2 rounded-sm border border-amber-300 shadow-xs flex flex-col justify-between">
                                            <div className="flex items-center justify-between text-amber-800">
                                                <span className="text-[10px] font-bold uppercase tracking-wider">अंशतः भरले (Partial)</span>
                                                <Clock size={13} />
                                            </div>
                                            <div className="mt-1 flex items-baseline justify-between">
                                                <span className="text-base font-bold text-amber-800">{partialCount}</span>
                                                <span className="text-xs text-amber-800 font-bold">₹ {partialPaidPrincipal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                            </div>
                                            <span className="text-[10px] text-amber-700 mt-0.5 truncate">अंशतः वसूल मुद्दल</span>
                                        </div>

                                        {/* 4. Overdue EMIs */}
                                        <div className="bg-rose-50/40 p-2 rounded-sm border border-rose-300 shadow-xs flex flex-col justify-between">
                                            <div className="flex items-center justify-between text-rose-700">
                                                <span className="text-[10px] font-bold uppercase tracking-wider">आजअखेर थकीत (Overdue)</span>
                                                <AlertCircle size={13} />
                                            </div>
                                            <div className="mt-1 flex items-baseline justify-between">
                                                <span className="text-base font-bold text-rose-700">{overdueCount}</span>
                                                <span className="text-xs text-rose-700 font-bold">₹ {overduePrincipal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                            </div>
                                            <span className="text-[10px] text-rose-600 mt-0.5 truncate">थकीत मुद्दल रक्कम</span>
                                        </div>

                                        {/* 5. Pending Principal Balance */}
                                        <div className="bg-amber-50/40 p-2 rounded-sm border border-amber-200 shadow-xs flex flex-col justify-between">
                                            <div className="flex items-center justify-between text-primary">
                                                <span className="text-[10px] font-bold uppercase tracking-wider">शिल्लक मुद्दल (Balance)</span>
                                                <Calendar size={13} />
                                            </div>
                                            <div className="mt-1 flex items-baseline justify-between">
                                                <span className="text-base font-bold text-primary">{pendingCount} <span className="text-[10px] text-gray-500 font-normal">हप्ते</span></span>
                                                <span className="text-xs text-primary font-black">₹ {currentBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                            </div>
                                            <span className="text-[10px] text-gray-600 mt-0.5 truncate">चालू कर्ज बाकी</span>
                                        </div>
                                    </div>
                                );
                            })()}

                            {/* Filter Tabs */}
                            <div className="flex flex-wrap justify-between items-center bg-white p-1.5 rounded-sm border border-slate-200 gap-1.5 shadow-xs">
                                <div className="flex items-center gap-1">
                                    <span className="text-[11px] font-bold text-gray-600 mr-1">फिल्टर:</span>
                                    {(['ALL', 'PAID', 'PARTIAL', 'OVERDUE', 'PENDING'] as const).map(filter => {
                                        const schedule = accountDetails?.schedule || [];
                                        const collectionDateObj = parseDateSafe(formData.collectionDate || new Date());
                                        collectionDateObj.setHours(0, 0, 0, 0);

                                        let count = schedule.length;
                                        if (filter === 'PAID') {
                                            count = schedule.filter(s => s.status === 'Paid').length;
                                        } else if (filter === 'PARTIAL') {
                                            count = schedule.filter(s => s.status === 'Partially Paid').length;
                                        } else if (filter === 'OVERDUE') {
                                            count = schedule.filter(s => {
                                                if (s.status === 'Paid') return false;
                                                const dDate = parseDateSafe(s.dueDate);
                                                dDate.setHours(0, 0, 0, 0);
                                                return s.status === 'Overdue' || (dDate <= collectionDateObj && s.status !== 'Paid');
                                            }).length;
                                        } else if (filter === 'PENDING') {
                                            count = schedule.filter(s => s.status !== 'Paid').length;
                                        }

                                        const labels = {
                                            ALL: 'सर्व हप्ते',
                                            PAID: '🟢 पूर्ण भरले (Nil)',
                                            PARTIAL: '🟡 अंशतः भरले',
                                            OVERDUE: '🔴 थकीत (Overdue)',
                                            PENDING: '🔵 येणे बाकी'
                                        };

                                        const isActive = modalFilter === filter;
                                        return (
                                            <button
                                                key={filter}
                                                type="button"
                                                onClick={() => setModalFilter(filter)}
                                                className={`px-2 py-0.5 rounded-sm text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer ${
                                                    isActive
                                                        ? 'bg-primary text-white shadow-xs'
                                                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200 border border-gray-300'
                                                }`}
                                            >
                                                {labels[filter]}
                                                <span className={`text-[9px] px-1 py-0.2 rounded-sm font-mono ${
                                                    isActive ? 'bg-white/20 text-white' : 'bg-gray-200 text-gray-800'
                                                }`}>
                                                    {count}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                                <div className="text-[11px] text-gray-600 font-medium flex flex-wrap items-center gap-2">
                                    <span className="px-2 py-0.5 rounded-sm bg-amber-50 border border-amber-200 text-[#4A1410]">
                                        कर्ज वाटप दिनांक: <strong className="font-mono font-bold text-primary">{formatDateSafe(accountDetails?.disbursementDate || selectedAccount.loanDisbursementDate || selectedAccount.openingDate)}</strong>
                                    </span>
                                    <span>|</span>
                                    <span>हप्ता वारंवारता: <span className="font-bold text-gray-800">{selectedAccount.loanRate?.loanInstallmentType || 'मासिक'}</span></span>
                                    <span>|</span>
                                    <span>प्रकार: <span className="font-bold text-primary">{selectedAccount.loanRate?.shortName || selectedAccount.loanRate?.loanType}</span></span>
                                </div>
                            </div>

                            {/* Detailed Schedule Table */}
                            <div className="bg-white rounded-sm border border-gray-300 shadow-xs overflow-hidden flex-1 max-h-[420px] overflow-y-auto">
                                <table className="w-full text-[11px] text-center border-collapse leading-tight">
                                    <thead className="bg-[#5A1A14] text-amber-50 border-b-2 border-primary sticky top-0 shadow-xs z-10 font-bold text-amber-50">
                                        <tr>
                                            <th className="p-1.5 border-r border-amber-400/25 w-12 whitespace-nowrap">हप्ता क्र.</th>
                                            <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">देय दिनांक (Due Date)</th>
                                            <th className="p-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">सुरुवातीची बाकी</th>
                                            <th className="p-1.5 border-r border-amber-400/25 text-right text-amber-200 font-bold whitespace-nowrap">मुद्दल हप्ता (₹)</th>
                                            <th className="p-1.5 border-r border-amber-400/25 text-right text-orange-800 font-bold whitespace-nowrap">हप्ता व्याज (₹)</th>
                                            <th className="p-1.5 border-r border-amber-400/25 text-right bg-primary/10 text-amber-200 font-bold whitespace-nowrap">एकूण हप्ता (EMI ₹)</th>
                                            <th className="p-1.5 border-r border-amber-400/25 text-right text-emerald-200 font-bold whitespace-nowrap">भरलेली मुद्दल (₹)</th>
                                            <th className="p-1.5 border-r border-amber-400/25 text-right text-rose-200 font-bold whitespace-nowrap">शिल्लक मुद्दल (₹)</th>
                                            <th className="p-1.5 border-r border-amber-400/25 text-right text-amber-50 font-bold whitespace-nowrap">अखेरची बाकी (₹)</th>
                                            <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">पावती / दिनांक</th>
                                            <th className="p-1.5 min-w-[130px] whitespace-nowrap">हप्ता स्थिती (Status)</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-amber-100">
                                        {(() => {
                                            const schedule = accountDetails?.schedule || [];
                                            const collectionDateObj = parseDateSafe(formData.collectionDate || new Date());
                                            collectionDateObj.setHours(0, 0, 0, 0);

                                            const filteredSchedule = schedule.filter(s => {
                                                if (modalFilter === 'ALL') return true;
                                                if (modalFilter === 'PAID') return s.status === 'Paid';
                                                if (modalFilter === 'PARTIAL') return s.status === 'Partially Paid';
                                                if (modalFilter === 'PENDING') return s.status !== 'Paid';
                                                if (modalFilter === 'OVERDUE') {
                                                    if (s.status === 'Paid') return false;
                                                    const dDate = parseDateSafe(s.dueDate);
                                                    dDate.setHours(0, 0, 0, 0);
                                                    return s.status === 'Overdue' || (dDate <= collectionDateObj && s.status !== 'Paid');
                                                }
                                                return true;
                                            });

                                            if (filteredSchedule.length === 0) {
                                                return (
                                                    <tr>
                                                        <td colSpan={11} className="p-6 text-center text-gray-500 italic">
                                                            या फिल्टर अंतर्गत कोणताही हप्ता उपलब्ध नाही.
                                                        </td>
                                                    </tr>
                                                );
                                            }

                                            return filteredSchedule.map(row => {
                                                const dDate = parseDateSafe(row.dueDate);
                                                dDate.setHours(0, 0, 0, 0);
                                                const isPaid = row.status === 'Paid';
                                                const isPartial = row.status === 'Partially Paid';
                                                const isOverdue = !isPaid && (row.status === 'Overdue' || dDate <= collectionDateObj);

                                                const paidPrincipal = row.paidPrincipal !== undefined ? row.paidPrincipal : (isPaid ? row.principalAmount : 0);
                                                const remainingPrincipal = row.remainingPrincipal !== undefined ? row.remainingPrincipal : (isPaid ? 0 : row.principalAmount);

                                                return (
                                                    <tr
                                                        key={row.installmentNo}
                                                        className={`transition-colors ${
                                                            isPaid
                                                                ? 'bg-emerald-50/40 hover:bg-emerald-100/50 text-slate-800'
                                                                : isPartial
                                                                ? 'bg-amber-50/50 hover:bg-amber-100/60 font-medium'
                                                                : isOverdue
                                                                ? 'bg-rose-50/50 hover:bg-rose-100/60 font-medium'
                                                                : 'hover:bg-primary/5 text-slate-700'
                                                        }`}
                                                    >
                                                        {/* Installment No */}
                                                        <td className="p-1 border-r border-gray-200 font-bold text-gray-700 align-middle">
                                                            #{row.installmentNo}
                                                        </td>
                                                        {/* Due Date */}
                                                        <td className="p-1 border-r border-gray-200 font-mono font-medium align-middle">
                                                            {formatDateSafe(row.dueDate)}
                                                        </td>
                                                        {/* Opening Balance */}
                                                        <td className="p-1 border-r border-gray-200 text-right text-gray-600 font-mono align-middle">
                                                            ₹ {((row.openingBalance ?? 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                        {/* Principal Amount */}
                                                        <td className="p-1 border-r border-gray-200 text-right font-bold text-primary font-mono align-middle">
                                                            ₹ {row.principalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                        {/* Interest Amount */}
                                                        <td className="p-1 border-r border-gray-200 text-right font-semibold text-orange-800 font-mono align-middle">
                                                            ₹ {row.interestAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                        {/* Total EMI */}
                                                        <td className="p-1 border-r border-gray-200 text-right font-bold text-primary bg-primary/5 font-mono align-middle">
                                                            ₹ {row.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                        {/* Paid Principal */}
                                                        <td className="p-1 border-r border-gray-200 text-right font-bold text-emerald-700 font-mono align-middle">
                                                            ₹ {paidPrincipal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                        {/* Remaining Principal */}
                                                        <td className="p-1 border-r border-gray-200 text-right font-bold text-rose-700 font-mono align-middle">
                                                            ₹ {remainingPrincipal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                        {/* Closing Balance */}
                                                        <td className="p-1 border-r border-gray-200 text-right font-semibold text-gray-800 font-mono align-middle">
                                                            ₹ {((row.closingBalance ?? 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                        {/* Receipt No & Paid Date */}
                                                        <td className="p-1 border-r border-gray-200 text-[10px] align-middle">
                                                            {row.receiptNo || row.paidDate ? (
                                                                <div className="flex flex-col items-center">
                                                                    {row.receiptNo && (
                                                                        <span className="font-mono font-bold text-primary bg-primary/10 px-1 rounded-sm border border-primary/20">
                                                                            {row.receiptNo}
                                                                        </span>
                                                                    )}
                                                                    {row.paidDate && (
                                                                        <span className="text-gray-500 font-mono mt-0.5">
                                                                            {formatDateSafe(row.paidDate)}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <span className="text-gray-400">-</span>
                                                            )}
                                                        </td>
                                                        {/* Status Badge */}
                                                        <td className="p-1 align-middle">
                                                            {isPaid ? (
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                                                    <CheckCircle size={10} /> पूर्ण भरला (Nil)
                                                                </span>
                                                            ) : isPartial ? (
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                                                                    <Clock size={10} /> अंशतः भरला
                                                                </span>
                                                            ) : isOverdue ? (
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                                                                    <AlertCircle size={10} /> थकीत {row.overdueDays ? `(${row.overdueDays} दिवस)` : ''}
                                                                </span>
                                                            ) : (
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                                                                    <Calendar size={10} /> आगामी देय
                                                                </span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            });
                                        })()}
                                    </tbody>
                                    {accountDetails?.schedule && accountDetails.schedule.length > 0 && (
                                        <tfoot className="bg-gray-100 font-bold border-t-2 border-primary sticky bottom-0 z-10 text-slate-800">
                                            <tr>
                                                <td colSpan={3} className="p-1.5 border-r border-gray-300 text-right">
                                                    एकूण हप्ता वेळापत्रक बेरीज (Total Schedule):
                                                </td>
                                                <td className="p-1.5 border-r border-gray-300 text-right text-primary font-bold font-mono">
                                                    ₹ {accountDetails.schedule.reduce((sum, s) => sum + s.principalAmount, 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="p-1.5 border-r border-gray-300 text-right text-orange-800 font-bold font-mono">
                                                    ₹ {accountDetails.schedule.reduce((sum, s) => sum + s.interestAmount, 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="p-1.5 border-r border-gray-300 text-right text-primary font-bold bg-primary/10 font-mono">
                                                    ₹ {accountDetails.schedule.reduce((sum, s) => sum + s.totalAmount, 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="p-1.5 border-r border-gray-300 text-right text-emerald-800 font-bold font-mono">
                                                    ₹ {accountDetails.schedule.reduce((sum, s) => sum + (s.paidPrincipal || (s.status === 'Paid' ? s.principalAmount : 0)), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="p-1.5 border-r border-gray-300 text-right text-rose-700 font-bold font-mono">
                                                    ₹ {accountDetails.schedule.reduce((sum, s) => sum + (s.remainingPrincipal !== undefined ? s.remainingPrincipal : (s.status === 'Paid' ? 0 : s.principalAmount)), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </td>
                                                <td colSpan={3} className="p-1.5 text-left text-[11px] text-gray-500 italic">
                                                    (एकूण {accountDetails.schedule.length} हप्ते | चालू शिल्लक: ₹{(selectedAccount.principalBalance || 0).toLocaleString('en-IN')})
                                                </td>
                                            </tr>
                                        </tfoot>
                                    )}
                                </table>
                            </div>
                        </div>

                        {/* Modal Footer */}
                        <div className="flex justify-between items-center p-2 bg-gray-100 border-t border-gray-300 rounded-b-sm">
                            <div className="text-[11px] text-gray-600 font-medium flex flex-wrap items-center gap-3">
                                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-600 inline-block" /> पूर्ण भरले (Nil): <strong className="text-emerald-700">{accountDetails?.schedule?.filter(s => s.status === 'Paid').length || 0}</strong></span>
                                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> अंशतः भरले: <strong className="text-amber-800">{accountDetails?.schedule?.filter(s => s.status === 'Partially Paid').length || 0}</strong></span>
                                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-600 inline-block" /> थकीत: <strong className="text-rose-700">{accountDetails?.schedule?.filter(s => {
                                    if (s.status === 'Paid') return false;
                                    const dDate = parseDateSafe(s.dueDate);
                                    dDate.setHours(0, 0, 0, 0);
                                    const cDate = parseDateSafe(formData.collectionDate || new Date());
                                    cDate.setHours(0, 0, 0, 0);
                                    return s.status === 'Overdue' || (dDate <= cDate && s.status !== 'Paid');
                                }).length || 0}</strong></span>
                                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-primary inline-block" /> येणे बाकी: <strong className="text-primary">{accountDetails?.schedule?.filter(s => s.status !== 'Paid').length || 0}</strong></span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => window.print()}
                                    className="px-3 py-1 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-sm text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer border border-gray-300"
                                >
                                    <Printer size={13} /> प्रिंट करा (Print)
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowInstallmentModal(false)}
                                    className="px-3.5 py-1 bg-primary hover:bg-primary/90 text-white rounded-sm text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                                >
                                    <X size={13} /> बंद करा (Close)
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {showReceiptsModal && (() => {
                const totalMatched = receiptsTotalCount;
                const totalReceiptPages = receiptPageSize === 0 ? 1 : Math.max(1, Math.ceil(totalMatched / receiptPageSize));
                const safeReceiptPage = Math.min(receiptPage, totalReceiptPages);
                const paginatedReceipts = collections;

                return (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex justify-center items-center z-50 p-2">
                    <div className="bg-white rounded-sm shadow-xl w-full max-w-[97vw] xl:max-w-[1460px] flex flex-col max-h-[90vh]">
                        <div className="bg-primary text-white p-2 px-3 flex justify-between items-center rounded-t-sm">
                            <h2 className="text-sm font-bold flex items-center gap-2">
                                <FileText size={16} />
                                <span>सर्व जमा पावत्या (All Receipts: {totalMatched})</span>
                            </h2>
                            <button onClick={() => setShowReceiptsModal(false)} className="hover:text-red-200 cursor-pointer"><X size={16} /></button>
                        </div>

                        <div className="p-2 px-3 bg-slate-50 border-b border-gray-200 flex flex-wrap justify-between items-center gap-2 text-xs">
                            <div className="relative w-full sm:w-80">
                                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                <input
                                    type="text"
                                    value={receiptSearch}
                                    onChange={(e) => {
                                        setReceiptSearch(e.target.value);
                                        setReceiptPage(1);
                                    }}
                                    placeholder="पावती क्र., नाव, कर्ज खाते क्र., जुना क्र. किंवा CIF ने शोधा..."
                                    className="w-full pl-8 pr-6 py-1 border border-gray-300 rounded-sm bg-white text-xs h-[28px] focus:outline-none focus:border-primary"
                                />
                                {receiptSearch && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setReceiptSearch('');
                                            setReceiptPage(1);
                                        }}
                                        className="absolute right-2 top-1.5 text-gray-400 hover:text-gray-600 cursor-pointer"
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>
                            <div className="flex items-center gap-2">
                                <span className="font-bold text-gray-700">प्रति पान:</span>
                                <select
                                    value={receiptPageSize}
                                    onChange={(e) => {
                                        setReceiptPageSize(Number(e.target.value));
                                        setReceiptPage(1);
                                    }}
                                    className="border border-gray-300 px-2 py-0.5 rounded-sm bg-white font-bold text-primary h-[28px]"
                                >
                                    <option value={50}>50</option>
                                    <option value={100}>100</option>
                                    <option value={200}>200</option>
                                    <option value={500}>500</option>
                                    <option value={0}>सर्व ({totalMatched})</option>
                                </select>
                            </div>
                        </div>
                        
                        <div className="p-2 flex-1 overflow-auto bg-gray-50">
                            <table className="w-full text-[11px] text-left border-collapse bg-white shadow-sm rounded-sm overflow-hidden leading-tight">
                                <thead className="bg-[#5A1A14] text-amber-50 border-b-2 border-primary text-amber-50">
                                    <tr>
                                        <th className="p-1 border-r font-bold whitespace-nowrap">दिनांक</th>
                                        <th className="p-1 border-r font-bold whitespace-nowrap">पावती क्र.</th>
                                        <th className="p-1 border-r font-bold whitespace-nowrap">सभासद / खाते</th>
                                        <th className="p-1 border-r font-bold text-right whitespace-nowrap">एकूण रक्कम</th>
                                        <th className="p-1 border-r font-bold whitespace-nowrap">मोड</th>
                                        <th className="p-1 border-r font-bold whitespace-nowrap">शेरा</th>
                                        <th className="p-1 font-bold text-center whitespace-nowrap">कृती (Action)</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {paginatedReceipts.map(c => {
                                        const isEditing = editingReceiptId === c.loanCollectionID;
                                        const cFeesSum = (c.fees || []).reduce((acc, f) => acc + (Number(f.amount) || 0), 0);
                                        const cGrandTotal = (Number(c.totalAmountReceived) || 0) + cFeesSum;
                                        const cFeeTip = cFeesSum > 0
                                            ? ` | इतर फी: ₹${cFeesSum.toFixed(2)} (${(c.fees || []).map(f => f.ledger?.ledgerName || `#${f.ledgerID}`).join(', ')})`
                                            : '';
                                        return (
                                            <tr key={c.loanCollectionID} className="border-b hover:bg-amber-50/30 transition-colors">
                                                <td className="p-1 border-r align-middle">
                                                    {isEditing ? (
                                                        <CbsDateInput value={editData.collectionDate?.split('T')[0] || ''} onChange={e => setEditData({...editData, collectionDate: e.target.value})} className="border p-0.5 text-[11px] h-[22px] w-full" />
                                                    ) : new Date(c.collectionDate).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                                                </td>
                                                <td className="p-1 border-r font-semibold align-middle">{c.receiptNo}</td>
                                                <td className="p-1 border-r align-middle">
                                                    <div>{c.loanAccount?.customer ? `${c.loanAccount.customer.firstName || ''} ${c.loanAccount.customer.lastName || ''}`.trim() : `${c.loanAccount?.member?.firstName || ''} ${c.loanAccount?.member?.lastName || ''}`.trim()}</div>
                                                    <span className="text-[10px] text-gray-500 font-mono block">
                                                        {c.loanAccount?.loanAccountNo} {c.loanAccount?.legacyAccountNumber ? `| जुना क्र: ${c.loanAccount.legacyAccountNumber}` : ''} {c.loanAccount?.customer?.cifNo ? `| CIF: ${c.loanAccount.customer.cifNo}` : (c.loanAccount?.member?.memberCode ? `| ${c.loanAccount.member.memberCode}` : '')}
                                                    </span>
                                                </td>
                                                <td className="p-1 border-r text-right font-bold text-green-700 align-middle" title={`मुद्दल: ₹${c.principalCollected?.toFixed(2) || '0.00'} | थकीत येणे व्याज: ₹${(c.receivableInterestCollected || 0).toFixed(2)} | मेंबर व्याज: ₹${c.interestCollected?.toFixed(2) || '0.00'}${cFeeTip}`}>
                                                    <div>₹{cGrandTotal.toFixed(2)}</div>
                                                    {cFeesSum > 0 && (
                                                        <span className="text-[9.5px] font-normal text-amber-800 block">
                                                            (फी: ₹{cFeesSum.toFixed(2)})
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="p-1 border-r min-w-[140px] align-middle">
                                                    {isEditing ? (
                                                        (c.paymentMode === 'Saving Transfer' || c.paymentMode === 'Saving' || c.paymentMode === 'Pigmy Transfer' || c.paymentMode === 'Pigmy') ? (
                                                            <div className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded-sm text-[10px] font-bold text-slate-700 inline-flex items-center gap-1" title="खाते वर्ग (Transfer) पावतीची पेमेंट पद्धत बदलता येत नाही">
                                                                <Lock className="w-2.5 h-2.5" /> {c.paymentMode}
                                                            </div>
                                                        ) : (
                                                            <div className="space-y-1">
                                                                <select
                                                                    value={editData.paymentMode || 'Cash'}
                                                                    onChange={e => {
                                                                        const nextMode = e.target.value;
                                                                        setEditData({
                                                                            ...editData,
                                                                            paymentMode: nextMode,
                                                                            ...(nextMode === 'Cash' ? { bankAccountLedgerID: 0, bankName: '', chequeNo: '' } : {})
                                                                        });
                                                                    }}
                                                                    className="border p-0.5 text-[11px] h-[22px] w-full bg-white"
                                                                >
                                                                    <option value="Cash">Cash (रोख)</option>
                                                                    <option value="Bank">Bank (बँक)</option>
                                                                    <option value="Cheque">Cheque (चेक)</option>
                                                                </select>
                                                                {(editData.paymentMode === 'Bank' || editData.paymentMode === 'Cheque') && (
                                                                    <BankLedgerSelect
                                                                        label=""
                                                                        required={false}
                                                                        ledgers={ledgers}
                                                                        value={editData.bankAccountLedgerID || 0}
                                                                        onChange={(bankLId) => {
                                                                            const selectedLedger = bankLedgers.find(l => Number(l.ledgerID) === Number(bankLId));
                                                                            setEditData({
                                                                                ...editData,
                                                                                bankAccountLedgerID: bankLId,
                                                                                bankName: selectedLedger?.ledgerName || editData.bankName || ''
                                                                            });
                                                                        }}
                                                                        placeholder="-- बँक खाते निवडा --"
                                                                        className="border border-primary/40 p-0.5 text-[10px] h-[22px] w-full bg-primary/5 font-semibold"
                                                                    />
                                                                )}
                                                            </div>
                                                        )
                                                    ) : c.paymentMode}
                                                </td>
                                                <td className="p-1 border-r text-gray-500 align-middle">
                                                    {isEditing ? (
                                                        <input type="text" value={editData.remarks || ''} onChange={e => setEditData({...editData, remarks: e.target.value})} className="border p-0.5 text-[11px] h-[22px] w-full" placeholder="शेरा..." />
                                                    ) : c.remarks}
                                                </td>
                                                <td className="px-1.5 py-1 text-center whitespace-nowrap align-middle">
                                                    <div className="inline-flex items-center justify-center gap-1">
                                                    {isEditing ? (
                                                        <>
                                                            <button type="button" onClick={handleSaveEdit} className="bg-green-600 hover:bg-green-700 text-white p-1 rounded-sm shadow-sm" title="Save"><Save size={12} /></button>
                                                            <button type="button" onClick={() => setEditingReceiptId(null)} className="bg-gray-500 hover:bg-gray-600 text-white p-1 rounded-sm shadow-sm" title="Cancel"><X size={12} /></button>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <button type="button" onClick={() => {
                                                                setEditingReceiptId(c.loanCollectionID);
                                                                setEditData({
                                                                    collectionDate: c.collectionDate,
                                                                    paymentMode: c.paymentMode,
                                                                    bankAccountLedgerID: c.bankAccountLedgerID || 0,
                                                                    bankName: c.bankName || '',
                                                                    chequeNo: c.chequeNo || '',
                                                                    remarks: c.remarks || ''
                                                                });
                                                            }} className="bg-slate-600 hover:bg-slate-700 text-white p-1 rounded-sm shadow-2xs cursor-pointer" title="Edit"><Edit size={12} /></button>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    fetchAndOpenLoanReceiptInNewTab(c.loanCollectionID, sanstha, true, user?.username).then((ok) => {
                                                                        if (!ok) setPrintingCollectionId(c.loanCollectionID);
                                                                    });
                                                                }}
                                                                className="bg-amber-500 hover:bg-amber-600 text-white p-1 rounded-sm shadow-2xs cursor-pointer"
                                                                title="पावती (डुप्लिकेट प्रत) नवीन टॅबमध्ये प्रिंट करा"
                                                            >
                                                                <Printer size={12} />
                                                            </button>
                                                            <button onClick={() => handleDirectWhatsAppShare(c)} className="bg-emerald-600 hover:bg-emerald-700 text-white p-1 rounded-sm shadow-2xs flex items-center justify-center cursor-pointer" title="WhatsApp वर पाठवा"><Share2 size={12} /></button>
                                                            {(!c.voucher || c.voucher.status !== 'Approved') && (!c.homeBranchVoucher || c.homeBranchVoucher.status !== 'Approved') && (
                                                                <button type="button" onClick={() => handleDeleteReceipt(c.loanCollectionID)} className="bg-rose-600 hover:bg-rose-700 text-white p-1 rounded-sm shadow-2xs cursor-pointer" title="पावती व व्हाउचर डिलीट करा (Hard Delete)"><Trash2 size={12} /></button>
                                                            )}
                                                            
                                                        </>
                                                    )}
                                                    </div>
                                                </td>
                                            </tr>
                                        )
                                    })}
                                    {receiptsLoading && (
                                        <tr>
                                            <td colSpan={7} className="p-4 text-center text-primary font-semibold">पावत्या लोड होत आहेत...</td>
                                        </tr>
                                    )}
                                    {!receiptsLoading && paginatedReceipts.length === 0 && (
                                        <tr>
                                            <td colSpan={7} className="p-4 text-center text-gray-500 italic">कोणतीही पावती उपलब्ध नाही.</td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>

                        <div className="p-2 px-3 bg-slate-100 border-t border-gray-200 flex flex-wrap justify-between items-center gap-2 text-xs">
                            <span className="text-gray-600 font-medium">
                                दाखवत आहे:{' '}
                                <b className="text-gray-900">
                                    {totalMatched === 0
                                        ? 0
                                        : receiptPageSize === 0
                                            ? `1 ते ${paginatedReceipts.length}`
                                            : `${(safeReceiptPage - 1) * receiptPageSize + 1} ते ${Math.min(safeReceiptPage * receiptPageSize, totalMatched)}`}
                                </b>{' '}
                                (एकूण पावत्या: <b className="text-primary">{totalMatched}</b>)
                            </span>
                            <div className="flex items-center gap-1.5">
                                {receiptPageSize > 0 && totalReceiptPages > 1 && (
                                    <>
                                        <button
                                            type="button"
                                            disabled={safeReceiptPage <= 1}
                                            onClick={() => setReceiptPage(1)}
                                            className="px-2 py-1 bg-white border border-gray-300 rounded-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                                        >
                                            ⏮️ पहिले
                                        </button>
                                        <button
                                            type="button"
                                            disabled={safeReceiptPage <= 1}
                                            onClick={() => setReceiptPage(p => Math.max(1, p - 1))}
                                            className="px-2.5 py-1 bg-white border border-gray-300 rounded-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                                        >
                                            ⬅️ मागील पान
                                        </button>
                                        <span className="px-2.5 py-1 bg-primary text-white rounded-sm font-bold font-mono">
                                            पान {safeReceiptPage} / {totalReceiptPages}
                                        </span>
                                        <button
                                            type="button"
                                            disabled={safeReceiptPage >= totalReceiptPages}
                                            onClick={() => setReceiptPage(p => Math.min(totalReceiptPages, p + 1))}
                                            className="px-2.5 py-1 bg-white border border-gray-300 rounded-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                                        >
                                            पुढील पान ➡️
                                        </button>
                                        <button
                                            type="button"
                                            disabled={safeReceiptPage >= totalReceiptPages}
                                            onClick={() => setReceiptPage(totalReceiptPages)}
                                            className="px-2 py-1 bg-white border border-gray-300 rounded-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-40 cursor-pointer"
                                        >
                                            शेवटचे ⏭️
                                        </button>
                                    </>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setShowReceiptsModal(false)}
                                    className="px-3.5 py-1 bg-slate-700 hover:bg-slate-800 text-white rounded-sm font-bold cursor-pointer ml-2"
                                >
                                    बंद करा (Close)
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
                );
            })()}

            {/* Auto Lien Release Confirmation Modal on Loan Closure */}
            {lienPromptData && (
                <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex justify-center items-center z-50 p-3 animate-fade-in">
                    <div className="bg-white rounded-md shadow-2xl w-full max-w-lg overflow-hidden border border-emerald-500/30">
                        {/* Header */}
                        <div className="bg-gradient-to-r from-emerald-700 via-teal-700 to-emerald-800 text-white p-3.5 flex justify-between items-center">
                            <div className="flex items-center gap-2.5">
                                <div className="p-1.5 bg-white/20 rounded-full">
                                    <CheckCircle className="text-white" size={20} />
                                </div>
                                <div>
                                    <h2 className="text-sm font-bold leading-tight">
                                        कर्ज खाते पूर्ण नील झाले! (Loan Fully Settled)
                                    </h2>
                                    <p className="text-[11px] text-emerald-100 font-mono">
                                        खाते क्र.: {lienPromptData.loanAccountNo}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setLienPromptData(null)}
                                className="text-white/80 hover:text-white p-1 rounded-sm transition-colors cursor-pointer"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Body */}
                        <div className="p-4 bg-gray-50/50 space-y-3.5">
                            <div className="bg-emerald-50 border border-emerald-200 rounded p-3 text-[12px] text-emerald-900 leading-relaxed">
                                <p className="font-semibold text-emerald-950 mb-1">
                                    🎉 सदर कर्ज खात्याची सर्व येणे मुद्दल व व्याज भरणा पूर्ण झाला असून खाते 'Closed' झाले आहे.
                                </p>
                                <p className="text-emerald-800">
                                    या कर्जापोटी खालील तारण ठेव खात्यांवर बोजा (Lien) नोंदवला आहे. हा बोजा आपण आता <strong className="text-emerald-950 underline">तात्काळ मोकळा (Release)</strong> करू इच्छिता का?
                                </p>
                            </div>

                            {/* Table of Collaterals */}
                            <div className="border border-gray-200 rounded overflow-hidden bg-white shadow-xs">
                                <div className="bg-gray-100 px-3 py-1.5 border-b border-gray-200 text-[11px] font-bold text-gray-700 flex justify-between items-center">
                                    <span>तारण ठेव तपशील (Linked Collaterals)</span>
                                    <span className="text-xs bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-mono font-semibold">
                                        {lienPromptData.activeCollaterals.length} खाती
                                    </span>
                                </div>
                                <div className="max-h-48 overflow-y-auto">
                                    <table className="w-full text-[11px] text-left border-collapse leading-tight">
                                        <thead className="bg-[#5A1A14] border-b border-amber-400/30 text-amber-50 font-semibold">
                                            <tr>
                                                <th className="px-2 py-1.5 border-r border-amber-400/25 whitespace-nowrap">ठेव प्रकार</th>
                                                <th className="px-2 py-1.5 border-r border-amber-400/25 font-mono whitespace-nowrap">खाते क्र.</th>
                                                <th className="px-2 py-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">बोजा रक्कम (₹)</th>
                                                <th className="px-2 py-1.5 text-center whitespace-nowrap">स्थिती</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-amber-100">
                                            {lienPromptData.activeCollaterals.map((c, idx) => (
                                                <tr key={idx} className="hover:bg-emerald-50/30">
                                                    <td className="px-2 py-1 border-r border-gray-100 font-medium text-gray-800 align-middle">
                                                        {getCollateralTypeName(c.collateralType)}
                                                    </td>
                                                    <td className="px-2 py-1 border-r border-gray-100 font-mono font-semibold text-primary align-middle">
                                                        {c.depositAccountNo}
                                                    </td>
                                                    <td className="px-2 py-1 border-r border-gray-100 text-right font-mono font-bold text-gray-800 align-middle">
                                                        ₹{(c.lienAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                    </td>
                                                    <td className="px-2 py-1 text-center align-middle">
                                                        <span className="bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded text-[10px] font-bold border border-amber-300">
                                                            बोजा नोंदवला
                                                        </span>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            <p className="text-[11px] text-gray-500 italic">
                                * बोजा तात्काळ मोकळा केल्यास खातेदाराला आपल्या ठेवीवरील रक्कम आहरण किंवा मुदतपूर्ती लाभ त्वरित घेता येईल.
                            </p>
                        </div>

                        {/* Footer Buttons */}
                        <div className="p-3 bg-gray-100 border-t border-gray-200 flex justify-end items-center gap-2">
                            <button
                                type="button"
                                disabled={releasingLien}
                                onClick={() => setLienPromptData(null)}
                                className="px-3.5 py-1.5 text-xs font-semibold text-gray-700 bg-white hover:bg-gray-50 border border-gray-300 rounded shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                            >
                                नंतर करा (Do Later)
                            </button>
                            <button
                                type="button"
                                disabled={releasingLien}
                                onClick={handleReleaseAllLiens}
                                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                                {releasingLien ? (
                                    <>मोकळा करत आहे...</>
                                ) : (
                                    <>
                                        <CheckCircle size={14} /> होय, बोजा तात्काळ मोकळा करा
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 🏅 Gold Loan Closure — Ornament Location & Handover / Re-pledge Guard Modal */}
            {goldCustodyPromptData && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-2xs">
                    <div
                        className={`bg-white rounded-md shadow-2xl w-full max-w-lg overflow-hidden border border-t-4 animate-in fade-in zoom-in-95 duration-150 ${
                            goldCustodyPromptData.isRepledged
                                ? 'border-rose-300 border-t-rose-600'
                                : 'border-amber-300 border-t-amber-600'
                        }`}
                    >
                        <div
                            className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${
                                goldCustodyPromptData.isRepledged
                                    ? 'bg-rose-50 border-rose-200'
                                    : 'bg-amber-50 border-amber-200'
                            }`}
                        >
                            <div className="flex items-center gap-2">
                                <Coins
                                    className={`w-5 h-5 ${
                                        goldCustodyPromptData.isRepledged ? 'text-rose-600' : 'text-amber-600'
                                    }`}
                                />
                                <div>
                                    <h3
                                        className={`text-sm font-bold ${
                                            goldCustodyPromptData.isRepledged ? 'text-rose-950' : 'text-amber-950'
                                        }`}
                                    >
                                        {goldCustodyPromptData.isRepledged
                                            ? '⚠️ बाह्य कर्जात पुनर्गहाण दागिने — तात्काळ परत देता येणार नाहीत!'
                                            : '🏅 सोने तारण कर्ज पूर्ण वसूल — दागिने कस्टडी ठिकाण व सुपूर्दगी'}
                                    </h3>
                                    <p className="text-[11px] text-slate-700 font-mono">
                                        कर्ज खाते क्र.: <b>{goldCustodyPromptData.loanAccountNo}</b>
                                        {goldCustodyPromptData.packetNumber && (
                                            <> | पाकीट क्र.: <b>{goldCustodyPromptData.packetNumber}</b></>
                                        )}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setGoldCustodyPromptData(null)}
                                className="text-slate-500 hover:text-slate-900 font-bold text-sm px-1.5 cursor-pointer"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="p-4 space-y-3 text-xs">
                            <div className="bg-emerald-50 border border-emerald-200 rounded p-2.5 text-emerald-950 font-semibold">
                                🎉 सदर सोने तारण कर्ज खात्याची सर्व येणे मुद्दल व व्याज वसुली पूर्ण झाली आहे!
                            </div>

                            {goldCustodyPromptData.isRepledged ? (
                                <div className="bg-rose-50 border border-rose-300 rounded p-3 text-rose-950 space-y-1.5 leading-relaxed">
                                    <div className="font-bold text-rose-900">
                                        🛑 महत्त्वाची सूचना (Re-Pledged Gold Hard Guard):
                                    </div>
                                    <p>
                                        या खात्याचे सोन्याचे दागिने सध्या{' '}
                                        <b className="underline">
                                            {goldCustodyPromptData.repledgedLenderName || 'बाह्य बँक / पतसंस्था'}
                                        </b>{' '}
                                        कडे बाह्य कर्ज क्र.{' '}
                                        <b className="font-mono">
                                            {goldCustodyPromptData.repledgedBorrowingNo || '-'}
                                        </b>{' '}
                                        अंतर्गत पुनर्गहाण (Re-pledged) ठेवलेले आहेत.
                                    </p>
                                    <p className="text-[11px] text-rose-800">
                                        ग्राहकाला दागिने परत देण्यापूर्वी आधी बाह्य कर्जाची परतफेड करा किंवा दागिन्यांचे पाकीट पुनर्गहाणातून मोकळे (Unpledge) करा.
                                    </p>
                                </div>
                            ) : (
                                <div className="bg-amber-50 border border-amber-300 rounded p-3 text-amber-950 space-y-1.5">
                                    <div className="text-[11px] font-bold uppercase text-amber-800">
                                        📍 दागिने येथून काढा (Current Custody Location):
                                    </div>
                                    <div className="text-sm font-black text-slate-900">
                                        {goldCustodyPromptData.locationDisplay || 'शाखा तिजोरी (Branch Safe)'}
                                    </div>
                                    <p className="text-[11px] text-amber-900">
                                        वरील ठिकाणाहून दागिन्यांचे पाकीट काढून खातेदारास सुपूर्द करा व पोचपावती (Release Receipt) प्रिंट करा.
                                    </p>
                                </div>
                            )}
                        </div>

                        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setGoldCustodyPromptData(null)}
                                className="px-3 py-1.5 rounded bg-white border border-slate-300 text-slate-700 font-semibold text-xs hover:bg-slate-100 cursor-pointer"
                            >
                                नंतर करा
                            </button>
                            {goldCustodyPromptData.isRepledged ? (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setGoldCustodyPromptData(null);
                                        if (onNavigate) onNavigate('bank-borrowing');
                                        else window.location.href = '/?tab=bank-borrowing';
                                    }}
                                    className="px-4 py-1.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-2xs flex items-center gap-1.5 cursor-pointer"
                                >
                                    <Landmark size={14} />
                                    <span>बाह्य कर्ज परतफेड / दागिने मोकळे करा →</span>
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const targetLoanId = goldCustodyPromptData.loanAccountId;
                                        sessionStorage.setItem('cbs_target_collateral_loan_id', String(targetLoanId));
                                        setGoldCustodyPromptData(null);
                                        if (onNavigate) onNavigate('loan-documents', { loanAccountId: targetLoanId });
                                        else window.location.href = `/?tab=loan-documents&loanAccountId=${targetLoanId}`;
                                    }}
                                    className="px-4 py-1.5 rounded bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-2xs flex items-center gap-1.5 cursor-pointer"
                                >
                                    <CheckCircle size={14} />
                                    <span>दागिने सुपूर्द करा व पोचपावती प्रिंट करा →</span>
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* 🛑 Rejection Reason Modal */}
            {rejectModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-2xs">
                    <div className="bg-white rounded-md shadow-2xl w-full max-w-md overflow-hidden border border-rose-300 border-t-4 border-t-rose-600 animate-in fade-in zoom-in-95 duration-150">
                        <div className="bg-rose-50 px-4 py-3 border-b border-rose-100 flex items-center gap-2">
                            <Trash2 className="w-5 h-5 text-rose-600" />
                            <div>
                                <h3 className="text-sm font-bold text-rose-900">कर्ज पावती नामंजूर / रद्द करा (Reject Collection)</h3>
                                <p className="text-[11px] text-rose-700">पावती / व्हाउचर क्र: <span className="font-mono font-bold">{passingVoucher?.voucherNo || formData.receiptNo || '-'}</span></p>
                            </div>
                        </div>
                        
                        <div className="p-4 space-y-3">
                            <label className="block text-xs font-semibold text-gray-700">
                                नामंजूर करण्याचे कारण लिहा (Reason for Rejection): <span className="text-rose-500">*</span>
                            </label>
                            <textarea
                                value={rejectionReason}
                                onChange={(e) => setRejectionReason(e.target.value)}
                                placeholder="उदा. रक्कम जुळत नाही / चुकीच्या कर्ज खात्यात जमा केली आहे / चेक बाऊन्स झाला आहे..."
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

            {/* Interactive Multi-Loan Account Selector Modal (CIF-First) */}
            {showMultiLoanModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
                    <div className="bg-white rounded-sm shadow-2xl max-w-2xl w-full overflow-hidden border border-slate-300">
                        {/* Modal Header */}
                        <div className="bg-primary px-4 py-3 text-white flex items-center justify-between border-b border-primary/20 shadow-xs">
                            <div className="flex items-center gap-2.5">
                                <div className="p-1.5 bg-white/15 rounded-sm">
                                    <Layers className="w-5 h-5 text-amber-300" />
                                </div>
                                <div>
                                    <div className="font-bold text-sm flex items-center gap-2">
                                        <span>कर्ज खाते निवडा (Select Loan Account)</span>
                                        <span className="text-[11px] bg-amber-400 text-slate-950 font-bold px-2 py-0.5 rounded-sm shadow-2xs">
                                            एकूण {customerMatchingLoans.length} कर्ज खाती
                                        </span>
                                    </div>
                                    <p className="text-xs text-white/90 mt-0.5">
                                        खातेदार: <strong className="text-white">{multiLoanCustomerInfo?.name || 'कर्जदार'}</strong>
                                        {multiLoanCustomerInfo?.cifNo && multiLoanCustomerInfo.cifNo !== '-' && (
                                            <span className="ml-2 font-mono text-amber-300 bg-black/20 px-1.5 py-0.5 rounded-sm text-[11px]">
                                                [CIF: {multiLoanCustomerInfo.cifNo}]
                                            </span>
                                        )}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowMultiLoanModal(false)}
                                className="text-white/80 hover:text-white hover:bg-white/20 p-1.5 rounded-sm cursor-pointer transition-colors"
                                title="बंद करा"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Modal Sub-header Notice */}
                        <div className="bg-slate-100/90 px-4 py-2 border-b border-slate-200 flex items-center justify-between text-xs text-slate-700">
                            <span className="font-semibold">कृपया वसुली जमा करण्यासाठी योग्य कर्ज खाते निवडा:</span>
                            <span className="text-[11px] text-slate-500 font-medium">खात्यावर किंवा बटनावर क्लिक करा</span>
                        </div>

                        {/* Modal Body: List of Loans */}
                        <div className="p-4 max-h-[60vh] overflow-y-auto space-y-2.5 bg-slate-50/70">
                            <div className="grid grid-cols-1 gap-2.5">
                                {customerMatchingLoans.map((acc: LoanAccount) => {
                                    const isCurrent = selectedAccount?.loanAccountID === acc.loanAccountID;
                                    const displayAccNo = format14DigitDisplay(acc.loanAccountNo);
                                    const schemeName = acc.loanRate?.shortName || acc.loanRate?.loanType || 'कर्ज योजना';
                                    const loanCategory = (acc.loanRate?.shortName && acc.loanRate?.loanType && acc.loanRate.shortName !== acc.loanRate.loanType)
                                        ? acc.loanRate.loanType
                                        : (acc.loanRate?.loanType || 'विनातारणी');
                                    const interestRate = acc.loanRate?.interestRate || acc.interestRate || 0;
                                    const loanCode = acc.loanRate?.loanCode;

                                    return (
                                        <div
                                            key={acc.loanAccountID}
                                            onClick={() => handleSelectLoanFromModal(acc)}
                                            className={`p-3.5 rounded-sm border text-left cursor-pointer transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs ${
                                                isCurrent
                                                    ? 'bg-primary/5 border-primary ring-2 ring-primary/40 shadow-sm'
                                                    : 'bg-white hover:bg-slate-50/90 border-slate-200 hover:border-primary/50'
                                            }`}
                                        >
                                            <div className="flex items-start gap-3">
                                                <div className={`p-2 rounded-sm mt-0.5 ${isCurrent ? 'bg-primary text-white' : 'bg-slate-100 text-slate-700 border border-slate-200'}`}>
                                                    <CreditCard className="w-4 h-4" />
                                                </div>
                                                <div>
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className="font-mono font-bold text-xs text-slate-900 tracking-wide">
                                                            {displayAccNo}
                                                        </span>
                                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-sm bg-emerald-100 text-emerald-800 border border-emerald-300">
                                                            Active
                                                        </span>
                                                        {acc.legacyAccountNumber && (
                                                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-sm bg-purple-100 text-purple-900 border border-purple-300 shadow-2xs">
                                                                🏷️ जुने कर्ज क्र: {acc.legacyAccountNumber}
                                                            </span>
                                                        )}
                                                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-sm bg-primary/10 text-primary border border-primary/25">
                                                            <Award className="w-3.5 h-3.5 text-primary" />
                                                            योजना: {schemeName}
                                                        </span>
                                                        {loanCode && (
                                                            <span className="text-[10px] font-mono font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-sm border border-slate-200">
                                                                कोड: {loanCode}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-[11px] text-slate-600 mt-1.5 flex flex-wrap items-center gap-x-2">
                                                        <span>कर्ज प्रकार: <strong className="text-slate-800">{loanCategory}</strong></span>
                                                        {interestRate > 0 && (
                                                            <span>| व्याजदर: <strong className="text-slate-800">{interestRate}%</strong></span>
                                                        )}
                                                        {acc.loanDisbursementDate && (
                                                            <span>
                                                                | वितरण: <span className="text-slate-600 font-medium">{new Date(acc.loanDisbursementDate).toLocaleDateString('en-GB')}</span>
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-x-2">
                                                        <span>मंजूर रक्कम: <strong className="text-slate-800 font-semibold">₹{(acc.sanctionedAmount || 0).toLocaleString('en-IN')}</strong></span>
                                                        {acc.installmentAmount > 0 && (
                                                            <span>
                                                                | हप्ता: <strong className="text-emerald-700 font-semibold">₹{(acc.installmentAmount || 0).toLocaleString('en-IN')}</strong>
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-3 sm:text-right w-full sm:w-auto justify-between sm:justify-end border-t sm:border-t-0 pt-2.5 sm:pt-0 border-slate-100">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">मुद्दल शिल्लक</div>
                                                    <div className="text-base font-black text-rose-700">
                                                        ₹ {(acc.principalBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleSelectLoanFromModal(acc);
                                                    }}
                                                    className={`px-3 py-1.5 rounded-sm text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                                                        isCurrent
                                                            ? 'bg-primary text-white shadow-sm'
                                                            : 'bg-white hover:bg-primary hover:text-white text-primary border border-primary/40'
                                                    }`}
                                                >
                                                    <CheckCircle className="w-3.5 h-3.5" />
                                                    <span>{isCurrent ? 'निवडलेले आहे' : 'हे कर्ज खाते निवडा'}</span>
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Modal Footer */}
                        <div className="bg-slate-100 px-4 py-2.5 border-t border-slate-200 flex justify-between items-center text-xs">
                            <span className="text-slate-600 font-medium">
                                कर्ज खाते निवडल्यावर त्याचे हप्ता व व्याज तपशील आपोआप लोड होतील.
                            </span>
                            <button
                                type="button"
                                onClick={() => setShowMultiLoanModal(false)}
                                className="px-3.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-sm font-bold cursor-pointer transition-colors border border-slate-300"
                            >
                                बंद करा (Close)
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Allocation Discrepancy (तफावत) Pop-up Modal triggered on Save click (Soft Pastel Shades) */}
            {showAllocationMismatchModal && (
                <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-50 flex items-center justify-center p-3 animate-in fade-in duration-150">
                    <div className="bg-white rounded-sm shadow-xl w-full max-w-lg overflow-hidden border border-rose-200">
                        {/* Modal Header in Soft Pastel Rose Shade */}
                        <div className="bg-rose-100/90 text-rose-950 px-4 py-3 flex items-center justify-between border-b border-rose-200">
                            <div className="flex items-center gap-2.5">
                                <div className="p-1.5 bg-white/80 border border-rose-200 rounded-sm">
                                    <AlertCircle className="w-5 h-5 text-rose-700" />
                                </div>
                                <div>
                                    <h3 className="text-sm font-bold leading-snug text-rose-950">
                                        एकूण जमा रक्कम आणि घेतलेला वसूल यामध्ये तफावत (फरक) आहे!
                                    </h3>
                                    <p className="text-[11px] text-rose-800">
                                        वसुली विभागणी तफावत सूचना (Allocation Discrepancy Alert)
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowAllocationMismatchModal(false)}
                                className="text-rose-800 hover:text-rose-950 hover:bg-rose-200/60 p-1 rounded-sm transition-colors cursor-pointer"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        {/* Modal Body */}
                        <div className="p-4 space-y-3 bg-rose-50/40">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono text-xs">
                                <div className="bg-amber-50/80 p-2.5 rounded-sm border border-amber-200 shadow-2xs">
                                    <div className="font-sans text-[10.5px] text-[#5A1A14] font-bold">
                                        एकूण जमा (Total ₹)
                                    </div>
                                    <div className="text-sm font-black text-[#4A1410] mt-0.5">
                                        ₹{enteredTotalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </div>
                                </div>

                                <div className="bg-emerald-50/80 p-2.5 rounded-sm border border-emerald-200 shadow-2xs">
                                    <div className="font-sans text-[10.5px] text-emerald-900 font-bold">
                                        घेतलेला वसूल (Allocated ₹)
                                    </div>
                                    <div className="text-sm font-black text-emerald-800 mt-0.5">
                                        ₹{allocatedRecoveryTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </div>
                                </div>

                                <div className="bg-rose-100/80 p-2.5 rounded-sm border border-rose-200 shadow-2xs">
                                    <div className="font-sans text-[10.5px] text-rose-900 font-bold">
                                        तफावत / फरक
                                    </div>
                                    <div className="text-sm font-black text-rose-800 mt-0.5">
                                        {allocationDifference > 0 ? '+' : '-'}₹{Math.abs(allocationDifference).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </div>
                                </div>
                            </div>

                            <div className="p-3 bg-amber-50/70 rounded-sm border border-amber-200 border-l-4 border-l-rose-400 text-xs text-rose-950 leading-relaxed font-medium">
                                {allocationDifference > 0
                                    ? `एकूण जमा रकमेपेक्षा ₹${Math.abs(allocationDifference).toLocaleString('en-IN', { minimumFractionDigits: 2 })} रक्कम वसूल विभागणीत कमी घेतली आहे (अविभाजित शिल्लक). तफावत ₹0.00 असल्याशिवाय पावती सेव्ह होणार नाही.`
                                    : `एकूण जमा रकमेपेक्षा ₹${Math.abs(allocationDifference).toLocaleString('en-IN', { minimumFractionDigits: 2 })} जास्त रक्कम वसूल विभागणीत टाकली आहे. तफावत ₹0.00 असल्याशिवाय पावती सेव्ह होणार नाही.`}
                            </div>
                        </div>

                        {/* Modal Footer */}
                        <div className="bg-slate-50 px-4 py-2.5 border-t border-rose-200/70 flex flex-wrap items-center justify-end gap-2">
                            {!isPassingMode && allocatedRecoveryTotal > 0 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setFormData(p => ({
                                            ...p,
                                            totalAmountReceived: allocatedRecoveryTotal
                                        }));
                                        setShowAllocationMismatchModal(false);
                                    }}
                                    className="px-3 py-1.5 rounded-sm bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-bold cursor-pointer transition-colors"
                                >
                                    एकूण जमा = ₹{allocatedRecoveryTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })} करा
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => setShowAllocationMismatchModal(false)}
                                className="px-4 py-1.5 rounded-sm bg-rose-200/80 hover:bg-rose-300/80 text-rose-950 border border-rose-300 text-xs font-bold cursor-pointer transition-colors shadow-2xs"
                            >
                                ठीक आहे / दुरुस्त करा
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {/* Add Recovery / Postage Charge Modal (Adds to Principal Balance via Maker-Checker Voucher) */}
            <AddLoanRecoveryExpenseModal
                isOpen={showAddRecoveryChargeModal}
                onClose={() => setShowAddRecoveryChargeModal(false)}
                branchId={selectedBranchId}
                preselectedLoanAccountId={selectedAccount?.loanAccountID}
                onSuccess={async () => {
                    if (selectedAccount?.loanAccountID) {
                        await selectLoanAccountById(selectedAccount.loanAccountID);
                    }
                }}
            />

            <OpeningBalanceSaveSuccessModal
                data={saveSuccessModal}
                onClose={() => setSaveSuccessModal(null)}
            />
        </div>
    );
};

export default LoanCollectionMaster;

