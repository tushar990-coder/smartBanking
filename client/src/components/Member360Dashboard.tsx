import React, { useState, useEffect, useMemo } from 'react';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import api from '../utils/api';
import { getCachedMasterData, invalidateApiCache } from '../utils/apiCache';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId } from '../utils/branchAccess';
import {
    Search,
    Award,
    ChevronRight,
    ChevronLeft,
    ChevronDown,
    AlertTriangle,
    FileText,
    FolderClosed,
    CreditCard,
    RefreshCw,
    History,
    ArrowUpRight,
    ArrowDownLeft,
    Landmark,
    Wallet,
    Coins,
    PiggyBank,
    Clock,
    Scale,
    Printer,
    Pencil,
    Phone,
    ShieldAlert,
    Lock,
    List,
    X,
    Calendar,
    FileBadge,
    Eye,
    ExternalLink,
    ArrowLeft
} from 'lucide-react';
import CustomerSearchSelect from './common/CustomerSearchSelect';

interface Member360DashboardProps {
    onNavigate: (tab: string, params?: any) => void;
}

interface MemberInfoDto {
    customerID?: number;
    memberID: number;
    hasValidMemberRecord?: boolean;
    branchID?: number;
    memberCode: string;
    membershipType?: string;
    oldMemberCode?: string;
    legacyCustomerNo?: string;
    customerType?: string;
    cifNo?: string;
    firstName: string;
    middleName?: string;
    lastName: string;
    nickName?: string;
    mobileNo: string;
    aadhaarNo: string;
    hasAadhaar?: boolean;
    panNo?: string;
    address?: string;
    village?: string;
    taluka?: string;
    district?: string;
    nomineeName?: string;
    nomineeRelation?: string;
    kycStatus?: string;
    hasBankDetails?: boolean;
    bankSummary?: string;
    branchName: string;
    joiningDate: string;
    status: string;
    photoPath?: string;
    signaturePath?: string;
    aadhaarDocPath?: string;
    panDocPath?: string;
}

interface ProductSummaryDto {
    accounts: number;
    closedAccounts?: number;
    balance: number;
    statusColor: string;
    lastTxDate?: string | null;
    folioNo?: string | null;
    shareCount?: number;
    dividendPayable?: number;
    lienAccounts?: number;
    dormantAccounts?: number;
    npaAccounts?: number;
    upcomingMaturityCount?: number;
}

interface PortfolioSummaryDto {
    savings: ProductSummaryDto;
    fixedDeposits: ProductSummaryDto;
    recurringDeposits: ProductSummaryDto;
    pigmy: ProductSummaryDto;
    loans: ProductSummaryDto;
    shares: ProductSummaryDto;
}

interface Member360AccountRowDto {
    accountId: number;
    accountNo: string;
    legacyNo?: string | null;
    schemeOrType?: string | null;
    balance: number;
    secondaryAmount?: number | null;
    interestRate?: number | null;
    openingDate?: string | null;
    maturityDate?: string | null;
    status: string;
    isActive: boolean;
    isLienMarked?: boolean;
    lienRefNo?: string | null;
    npaClass?: string | null;
    isOverdue?: boolean;
    overdueAmount?: number;
    extraInfo?: string | null;
}

interface Member360AccountDetailsDto {
    savings: Member360AccountRowDto[];
    fixedDeposits: Member360AccountRowDto[];
    recurringDeposits: Member360AccountRowDto[];
    pigmy: Member360AccountRowDto[];
    loans: Member360AccountRowDto[];
    shares: Member360AccountRowDto[];
}

interface Member360GuarantorLoanDto {
    loanAccountId: number;
    loanAccountNo: string;
    legacyAccountNo?: string | null;
    borrowerCustomerId?: number | null;
    borrowerName: string;
    borrowerMobile?: string | null;
    loanType?: string | null;
    outstandingAmount: number;
    overdueAmount: number;
    status: string;
    npaClass?: string | null;
    isOverdue: boolean;
    guarantorRole: string;
}

interface Member360LockerDto {
    allotmentId: number;
    lockerAccountNo: string;
    lockerNo?: string | null;
    expiryDate?: string | null;
    annualRent: number;
    status: string;
    isRentDue: boolean;
}

interface Member360AlertDto {
    code: string;
    severity: 'danger' | 'warning' | 'success' | 'info' | string;
    label: string;
    targetTab?: string | null;
}

interface RecentTransactionDto {
    date: string;
    module: string;
    moduleKey?: string;
    transactionType: string;
    isCredit?: boolean;
    amount: number;
    branch: string;
    voucherNo: string;
    accountNo?: string | null;
}

interface Member360Data {
    memberInfo: MemberInfoDto;
    balances: {
        totalDeposits: number;
        totalLoansOutstanding: number;
        shareCapital: number;
        dividendPayable?: number;
        lienLockedDeposits?: number;
        guarantorExposure?: number;
        overdueLoanAmount?: number;
    };
    portfolio: PortfolioSummaryDto;
    accountDetails?: Member360AccountDetailsDto;
    guarantorLoans?: Member360GuarantorLoanDto[];
    lockers?: Member360LockerDto[];
    smartAlerts?: Member360AlertDto[];
    recentTransactions: RecentTransactionDto[];
}

type ModuleKey = 'savings' | 'fd' | 'rd' | 'pigmy' | 'loans' | 'shares';

const fmtMoney = (n?: number | null) =>
    Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function Member360Dashboard({ onNavigate, onClose }: Member360DashboardProps & { onClose?: () => void }) {
    const { user, globalBranchId } = useAuth();
    const effectiveBranchId = getEffectiveBranchId(user, globalBranchId);
    const defaultBusinessDate = (user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0]);
    // Locked strictly to the active session Business Date (Read-Only — cannot be manually altered)
    const selectedAsOfDate = defaultBusinessDate;
    const [sansthaInfo, setSansthaInfo] = useState<any>(null);

    const customerListCacheUrl = effectiveBranchId
        ? `/api/Customers?branchId=${effectiveBranchId}&lightweight=true`
        : '/api/Customers?lightweight=true';
    const resolveCachedCustomerList = () =>
        getCachedMasterData<any[]>(customerListCacheUrl) ||
        getCachedMasterData<any[]>('/api/Customers?lightweight=true') ||
        (effectiveBranchId ? getCachedMasterData<any[]>(`/api/Customers?branchId=${effectiveBranchId}`) : null) ||
        getCachedMasterData<any[]>('/api/Customers');

    const [rawCustomers, setRawCustomers] = useState<any[]>(() => {
        const custList = resolveCachedCustomerList();
        if (Array.isArray(custList) && custList.length > 0) {
            return effectiveBranchId
                ? custList.filter((c: any) => !c.branchID || Number(c.branchID) === Number(effectiveBranchId))
                : custList;
        }
        try {
            const cached = sessionStorage.getItem('cbs_customers_cache');
            const parsed = cached ? JSON.parse(cached) : [];
            if (Array.isArray(parsed)) {
                return effectiveBranchId
                    ? parsed.filter((c: any) => !c.branchID || Number(c.branchID) === Number(effectiveBranchId))
                    : parsed;
            }
            return [];
        } catch {
            return [];
        }
    });

    const [selectedCustomerId, setSelectedCustomerId] = useState<string>(() => {
        const params = new URLSearchParams(window.location.search);
        const fromUrl = params.get('customerId') || params.get('memberId');
        if (fromUrl) return fromUrl;
        const saved = sessionStorage.getItem('last_khatedar360_customer_id') || sessionStorage.getItem('last_member360_selected_id');
        if (saved) return saved;
        const custList = resolveCachedCustomerList();
        if (Array.isArray(custList) && custList.length > 0) {
            return String(custList[0].customerID || custList[0].id);
        }
        try {
            const cached = sessionStorage.getItem('cbs_customers_cache');
            if (cached) {
                const list = JSON.parse(cached);
                if (list && list.length > 0) {
                    return String(list[0].customerID || list[0].id);
                }
            }
        } catch {}
        return '';
    });

    const [loading, setLoading] = useState<boolean>(false);
    const [txLoading, setTxLoading] = useState<boolean>(false);
    const [txLoadedKey, setTxLoadedKey] = useState<string>('');
    const [data, setData] = useState<Member360Data | null>(() => {
        try {
            const dirtyUntil = Number(sessionStorage.getItem('cbs_customer360_dirty_until') || 0);
            if (sessionStorage.getItem('cbs_customer360_dirty') === '1' || Date.now() < dirtyUntil) return null;
            const params = new URLSearchParams(window.location.search);
            const targetId = params.get('customerId') || params.get('memberId') || sessionStorage.getItem('last_khatedar360_customer_id') || sessionStorage.getItem('last_member360_selected_id');
            if (targetId) {
                const memHit =
                    getCachedMasterData<Member360Data>(`/api/Reports/Customer360/${targetId}?asOfDate=${encodeURIComponent(defaultBusinessDate)}&includeTransactions=false`) ||
                    getCachedMasterData<Member360Data>(`/api/Reports/Customer360/${targetId}?asOfDate=${encodeURIComponent(defaultBusinessDate)}`);
                if (memHit) return memHit;
                const cached = sessionStorage.getItem(`cbs_customer360_cache_${targetId}_${defaultBusinessDate}`);
                if (cached) return JSON.parse(cached);
            }
        } catch {}
        return null;
    });
    const [error, setError] = useState<string>('');

    // Interactive drawers & filters
    const [showTransactions, setShowTransactions] = useState<boolean>(false);
    const [txModuleFilter, setTxModuleFilter] = useState<'ALL' | ModuleKey>('ALL');
    const [activeReportModule, setActiveReportModule] = useState<ModuleKey | null>(null);
    const [activeAccountModule, setActiveAccountModule] = useState<ModuleKey | null>(null);
    const [showClosedAccounts, setShowClosedAccounts] = useState<boolean>(false);
    const [showRiskLockerPanel, setShowRiskLockerPanel] = useState<boolean>(false);
    const [showKycDocsPanel, setShowKycDocsPanel] = useState<boolean>(false);
    const [selectedKycPrintKeys, setSelectedKycPrintKeys] = useState<Record<string, boolean>>({
        photo: true,
        signature: true,
        aadhaar: true,
        pan: true,
    });
    const [printMode, setPrintMode] = useState<'portfolio' | 'kyc'>('portfolio');
    const [isStatementPreviewOpen, setIsStatementPreviewOpen] = useState<boolean>(false);
    const [includeClosedInStatement, setIncludeClosedInStatement] = useState<boolean>(false);
    const [kycSinglePrintKey, setKycSinglePrintKey] = useState<string | null>(null);
    const [kycZoomDoc, setKycZoomDoc] = useState<{ key: string; title: string; subtitle?: string; url: string } | null>(null);
    const [photoZoomOpen, setPhotoZoomOpen] = useState<boolean>(false);

    useEffect(() => {
        const handleAfterPrint = () => {
            setPrintMode('portfolio');
            setKycSinglePrintKey(null);
        };
        window.addEventListener('afterprint', handleAfterPrint);
        return () => window.removeEventListener('afterprint', handleAfterPrint);
    }, []);

    useEffect(() => {
        setIsStatementPreviewOpen(false);
    }, [selectedCustomerId]);

    const triggerPrintView = (mode: 'portfolio' | 'kyc', singleKey: string | null = null) => {
        setPrintMode(mode);
        setKycSinglePrintKey(singleKey);
        setTimeout(() => {
            window.print();
        }, 120);
    };

    const handleOpenStatementPreview = () => {
        if (!data) return;
        setPrintMode('portfolio');
        setKycSinglePrintKey(null);
        setIsStatementPreviewOpen(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const handleDirectStatementPrint = () => {
        setPrintMode('portfolio');
        setKycSinglePrintKey(null);
        setTimeout(() => {
            window.print();
        }, 80);
    };

    const resolveKycDocUrl = (raw?: string | null) => {
        const clean = String(raw || '').trim();
        if (!clean) return '';
        if (/^(https?:\/\/|data:|blob:|\/)/i.test(clean)) return clean;
        return `/${clean.replace(/^\/+/, '')}`;
    };

    const isPdfDocUrl = (url: string) => /\.pdf(\?.*)?$/i.test(url) || url.startsWith('data:application/pdf');

    useEffect(() => {
        api.get('/SansthaDetails')
            .then((res) => {
                const row = Array.isArray(res.data) ? res.data[0] : res.data;
                if (row) setSansthaInfo(row);
            })
            .catch(() => {});
    }, []);

    const handleReportNavigate = (rawId: string) => {
        if (rawId.includes('&')) {
            const [tab, query] = rawId.split('&');
            const extraParams: any = {};
            const searchParams = new URLSearchParams(query);
            searchParams.forEach((v, k) => {
                extraParams[k] = v;
            });
            onNavigate(tab, getUniversalNavParams(extraParams));
        } else {
            onNavigate(rawId, getUniversalNavParams());
        }
    };

    const getUniversalNavParams = (extra?: any) => {
        const info = data?.memberInfo;
        const custId = Number(info?.customerID ?? (info as any)?.customerId ?? (selectedCustomerId ? Number(selectedCustomerId) : 0)) || undefined;
        const cif = String(info?.cifNo ?? (info as any)?.CIFNo ?? '').trim();
        const memId = info?.hasValidMemberRecord && Number(info?.memberID || 0) > 0
            ? Number(info.memberID)
            : undefined;
        const name = info ? `${info.firstName || ''} ${info.lastName || ''}`.trim() : '';
        const params: any = {
            customerId: custId,
            cifNo: cif,
            ...(memId ? { memberId: memId } : {}),
            customerName: name,
            sourceModule: 'khatedar-360',
            ...(typeof extra === 'string' ? { type: extra } : (extra || {}))
        };
        try {
            sessionStorage.setItem('cbs_active_customer_transfer', JSON.stringify(params));
        } catch (e) {
            console.error('Session storage error:', e);
        }
        return params;
    };
    const getSavingNavParams = getUniversalNavParams;

    const moduleReportsConfig = {
        savings: {
            title: 'बचत ठेव (SAVING) अहवाल',
            countLabel: '३ अहवाल उपलब्ध',
            borderColor: 'border-orange-600',
            headerBg: 'bg-orange-50/90',
            headerBorder: 'border-orange-200',
            headerText: 'text-orange-950',
            iconColor: 'text-orange-700',
            hoverBorder: 'hover:border-orange-500',
            hoverBg: 'hover:bg-orange-50/60',
            hoverText: 'hover:text-orange-950',
            containerBg: 'bg-orange-50/20',
            closeBtnHover: 'hover:bg-orange-100',
            reports: [
                { id: 'saving-account-list-report', name: '१. बचत खाते यादी (Saving Account List)' },
                { id: 'saving-khatavani-report', name: '२. बचत ठेव खतावणी (Saving Ledger Statement)' },
                { id: 'saving-passbook', name: '३. बचत पासबुक प्रिंट (Passbook Print)' },
            ]
        },
        fd: {
            title: 'मुदत ठेव (FD) अहवाल',
            countLabel: '८ अहवाल उपलब्ध',
            borderColor: 'border-teal-600',
            headerBg: 'bg-teal-50/90',
            headerBorder: 'border-teal-200',
            headerText: 'text-teal-900',
            iconColor: 'text-teal-600',
            hoverBorder: 'hover:border-teal-500',
            hoverBg: 'hover:bg-teal-50/50',
            hoverText: 'hover:text-teal-900',
            containerBg: 'bg-teal-50/20',
            closeBtnHover: 'hover:bg-teal-100',
            reports: [
                { id: 'fd-reports&reportType=Register', name: '१. मुदत ठेव नोंदवही (FD Register)' },
                { id: 'fd-reports&reportType=Outstanding', name: '२. मुदत ठेव बाकी रिपोर्ट (FD Outstanding)' },
                { id: 'fd-reports&reportType=MaturityDue', name: '३. मुदतपूर्ती देय रिपोर्ट (Maturity Due)' },
                { id: 'fd-reports&reportType=MemberLedger', name: '४. मुदत ठेव खातावणी अहवाल (FD Account Ledger)' },
                { id: 'fd-reports&reportType=VoucherPassing', name: '५. मुदत ठेव व्हाउचर पासिंग अहवाल (Voucher Passing)' },
                { id: 'fd-reports&reportType=DeletedEntries', name: '६. थेट रद्द नोंदी व रोलबॅक अहवाल (Deleted & Rollback)' },
                { id: 'fd-reports&reportType=MigratedFD', name: '७. स्थलांतरित मुदत ठेव यादी अहवाल (Migrated FD Report)' },
                { id: 'fd-reports&reportType=CustomerSummary', name: '८. मुदतबंद ठेव यादी (ग्राहक-निहाय एकत्रित ठेवी)' }
            ]
        },
        rd: {
            title: 'आवर्ती ठेव (RD) अहवाल',
            countLabel: '६ अहवाल उपलब्ध',
            borderColor: 'border-amber-600',
            headerBg: 'bg-amber-50/90',
            headerBorder: 'border-amber-200',
            headerText: 'text-amber-900',
            iconColor: 'text-amber-600',
            hoverBorder: 'hover:border-amber-500',
            hoverBg: 'hover:bg-amber-50/50',
            hoverText: 'hover:text-amber-900',
            containerBg: 'bg-amber-50/20',
            closeBtnHover: 'hover:bg-amber-100',
            reports: [
                { id: 'rd-reports&reportType=register', name: '१. आरडी नोंदवही (RD Register)' },
                { id: 'rd-reports&reportType=outstanding', name: '२. आरडी बाकी रिपोर्ट (RD Outstanding)' },
                { id: 'rd-reports&reportType=defaulters', name: '३. थकीत खातेदार यादी (Defaulters List)' },
                { id: 'rd-reports&reportType=maturity', name: '४. मुदतपूर्ती देय रिपोर्ट (Maturity Due)' },
                { id: 'rd-reports&reportType=closed', name: '५. खाते बंद अहवाल (Closure Report)' },
                { id: 'rd-khatavani-report', name: '६. आरडी खतावणी (RD Khatavani / Ledger)' },
            ]
        },
        pigmy: {
            title: 'पिग्मी ठेव (PIGMY) अहवाल',
            countLabel: '५ अहवाल उपलब्ध',
            borderColor: 'border-emerald-600',
            headerBg: 'bg-emerald-50/90',
            headerBorder: 'border-emerald-200',
            headerText: 'text-emerald-900',
            iconColor: 'text-emerald-600',
            hoverBorder: 'hover:border-emerald-500',
            hoverBg: 'hover:bg-emerald-50/50',
            hoverText: 'hover:text-emerald-900',
            containerBg: 'bg-emerald-50/20',
            closeBtnHover: 'hover:bg-emerald-100',
            reports: [
                { id: 'pigmy-reports&reportType=account-register', name: '१. पिग्मी ठेव नोंदवही (Pigmy Accounts Register)' },
                { id: 'pigmy-daybook', name: '२. एजंट रोख ताळमेळ (Daily Settlement / Daybook)' },
                { id: 'pigmy-commission', name: '३. एजंट कमिशन विवरणपत्रक (Commission Statement)' },
                { id: 'pigmy-khatavani-report', name: '४. पिग्मी खाते लेजर (Pigmy Khatavani / Ledger)' },
                { id: 'pigmy-reports&reportType=collection-register', name: '५. दैनिक वसुली रजिस्टर (Daily Collection Register)' },
            ]
        },
        loans: {
            title: 'कर्ज विभाग (LOAN) अहवाल',
            countLabel: '८ अहवाल उपलब्ध',
            borderColor: 'border-rose-600',
            headerBg: 'bg-rose-50/90',
            headerBorder: 'border-rose-200',
            headerText: 'text-rose-900',
            iconColor: 'text-rose-600',
            hoverBorder: 'hover:border-rose-500',
            hoverBg: 'hover:bg-rose-50/50',
            hoverText: 'hover:text-rose-900',
            containerBg: 'bg-rose-50/20',
            closeBtnHover: 'hover:bg-rose-100',
            reports: [
                { id: 'loan-disbursement-register', name: '१. कर्ज वाटप रजिस्टर (Disbursement Register)' },
                { id: 'loan-collection-register', name: '२. कर्ज वसुली रजिस्टर (Collection Register)' },
                { id: 'loan-ledger-report', name: '३. कर्ज खतावणी अहवाल (Loan Ledger)' },
                { id: 'loan-overdue-report', name: '४. थकीत कर्ज यादी (Overdue Loan List)' },
                { id: 'loan-recovery-notice-report', name: '५. लवादपूर्व कर्ज नोटीस (Notice Report)' },
                { id: 'guarantor-loan-report', name: '६. सभासद जामीनदार अहवाल (Guarantor Loan Report)' },
                { id: 'npa-register', name: '७. NPA तरतूद माहिती (NPA Register)' },
                { id: 'interest-waiver-register', name: '८. कर्ज व्याज सूट व तडजोड (OTS & Waiver)' },
            ]
        },
        shares: {
            title: 'भाग भांडवल (SHARES) अहवाल',
            countLabel: '६ अहवाल उपलब्ध',
            borderColor: 'border-purple-600',
            headerBg: 'bg-purple-50/90',
            headerBorder: 'border-purple-200',
            headerText: 'text-purple-900',
            iconColor: 'text-purple-600',
            hoverBorder: 'hover:border-purple-500',
            hoverBg: 'hover:bg-purple-50/50',
            hoverText: 'hover:text-purple-900',
            containerBg: 'bg-purple-50/20',
            closeBtnHover: 'hover:bg-purple-100',
            reports: [
                { id: 'shares-khatavani-report', name: '१. शेअर्स खतावणी (Shares Ledger)' },
                { id: 'i-namuna-report', name: '२. नमूना आय रजिस्टर (I-Namuna Register)' },
                { id: 'sabhasad-labhansh-report', name: '३. सभासद लाभांश यादी (Dividend List)' },
                { id: 'member-balance-report', name: '४. सभासद शेअर्स यादी (Member Shares List)' },
                { id: 'member-list-report', name: '५. सभासद यादी (Member Master List)' },
                { id: 'aadhaar-list', name: '६. आधार कार्ड यादी (Aadhaar Card List)' },
            ]
        }
    };

    // Keep selectedCustomerId synced in sessionStorage and URL search params
    useEffect(() => {
        if (selectedCustomerId) {
            sessionStorage.setItem('last_khatedar360_customer_id', selectedCustomerId);
            sessionStorage.setItem('last_member360_selected_id', selectedCustomerId);
            const params = new URLSearchParams(window.location.search);
            if (params.get('customerId') !== selectedCustomerId || params.has('memberId')) {
                params.set('customerId', selectedCustomerId);
                params.delete('memberId');
                const newUrl = `${window.location.pathname}?${params.toString()}`;
                window.history.replaceState(null, '', newUrl);
            }
        }
    }, [selectedCustomerId]);

    const isFetchingCustomers = React.useRef(false);
    const active360AbortRef = React.useRef<AbortController | null>(null);
    const activeTxAbortRef = React.useRef<AbortController | null>(null);

    // Fetch customers on load (lightweight projection + branch-scoped + shared in-memory cache across modules)
    const fetchCustomers = async (force = false) => {
        if (isFetchingCustomers.current) return;
        if (!force && rawCustomers.length > 0 && resolveCachedCustomerList()) {
            return;
        }
        isFetchingCustomers.current = true;
        try {
            setError('');
            const reqUrl = effectiveBranchId
                ? `/Customers?branchId=${effectiveBranchId}&lightweight=true`
                : '/Customers?lightweight=true';
            const res = await api.get(reqUrl);
            const list = Array.isArray(res.data) ? res.data : [];
            setRawCustomers(list);
            // Only write to sessionStorage for small lists (<= 500) to avoid main-thread JSON.stringify freeze & 5MB QuotaExceededError
            if (list.length <= 500) {
                try {
                    sessionStorage.setItem('cbs_customers_cache', JSON.stringify(list));
                } catch {}
            } else {
                try {
                    sessionStorage.removeItem('cbs_customers_cache');
                } catch {}
            }

            if (list.length > 0) {
                setSelectedCustomerId((prev) => {
                    if (prev && list.some((m: any) => String(m.customerID || m.memberID) === prev)) {
                        return prev;
                    }
                    const params = new URLSearchParams(window.location.search);
                    const urlCustomerId = params.get('customerId') || params.get('memberId');
                    const savedCustomerId = sessionStorage.getItem('last_khatedar360_customer_id') || sessionStorage.getItem('last_member360_selected_id');
                    const targetId = urlCustomerId || savedCustomerId;

                    if (targetId && list.some((m: any) => String(m.customerID || m.memberID) === targetId)) {
                        return targetId;
                    }
                    return String(list[0].customerID || list[0].memberID);
                });
            }
        } catch (err: any) {
            console.error('Failed to load customer list', err);
            const msg = err?.response?.data?.message || err?.message;
            if (rawCustomers.length === 0) {
                setError(msg ? `खातेदारांची यादी लोड करता आली नाही (${msg})` : 'खातेदारांची यादी लोड करता आली नाही. सर्व्हर कनेक्शन तपासा.');
            }
        } finally {
            isFetchingCustomers.current = false;
        }
    };

    useEffect(() => {
        fetchCustomers();
    }, [effectiveBranchId]);

    // On-demand lazy loader for top 30 recent transactions across all 6 modules
    const fetchRecentTransactions = async (custId: string, forceRefresh = false) => {
        if (!custId) return;
        const targetKey = `${custId}_${selectedAsOfDate}`;
        if (!forceRefresh && txLoadedKey === targetKey && (data?.recentTransactions?.length || 0) > 0) {
            return;
        }
        if (activeTxAbortRef.current) {
            activeTxAbortRef.current.abort();
        }
        const controller = new AbortController();
        activeTxAbortRef.current = controller;
        setTxLoading(true);
        try {
            const url = `/Reports/Customer360/${custId}/transactions?asOfDate=${encodeURIComponent(selectedAsOfDate)}${forceRefresh ? '&refresh=true' : ''}`;
            const res = await api.get(url, { signal: controller.signal });
            if (controller.signal.aborted) return;
            const txList: RecentTransactionDto[] = Array.isArray(res.data) ? res.data : [];
            setData((prev) => (prev ? { ...prev, recentTransactions: txList } : prev));
            setTxLoadedKey(targetKey);
        } catch (err: any) {
            if (controller.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
                return;
            }
            console.error('Failed to load recent transactions', err);
        } finally {
            if (!controller.signal.aborted) {
                setTxLoading(false);
            }
        }
    };

    // Fetch 360 view when customer selection or As-Of Date changes (fast summary mode + AbortController + instant cache hit)
    const fetch360Data = async (forceRefresh = false) => {
        if (!selectedCustomerId) return;

        if (active360AbortRef.current) {
            active360AbortRef.current.abort();
        }
        const controller = new AbortController();
        active360AbortRef.current = controller;

        let shouldForceRefresh = forceRefresh;
        try {
            const dirtyUntil = Number(sessionStorage.getItem('cbs_customer360_dirty_until') || 0);
            if (sessionStorage.getItem('cbs_customer360_dirty') === '1' || Date.now() < dirtyUntil) {
                sessionStorage.removeItem('cbs_customer360_dirty');
                shouldForceRefresh = true;
            }
        } catch {}

        const cacheStorageKey = `cbs_customer360_cache_${selectedCustomerId}_${selectedAsOfDate}`;
        const memSummaryUrl = `/api/Reports/Customer360/${selectedCustomerId}?asOfDate=${encodeURIComponent(selectedAsOfDate)}&includeTransactions=false`;
        const memFullUrl = `/api/Reports/Customer360/${selectedCustomerId}?asOfDate=${encodeURIComponent(selectedAsOfDate)}`;

        if (shouldForceRefresh) {
            invalidateApiCache('/api/reports/customer360');
            setTxLoadedKey('');
            setLoading(true);
        } else {
            try {
                const memHit =
                    getCachedMasterData<Member360Data>(memFullUrl) ||
                    getCachedMasterData<Member360Data>(memSummaryUrl);
                if (memHit) {
                    setData(memHit);
                    if (memHit.recentTransactions && memHit.recentTransactions.length > 0) {
                        setTxLoadedKey(`${selectedCustomerId}_${selectedAsOfDate}`);
                    }
                    setLoading(false);
                    setError('');
                    if (showTransactions && (!memHit.recentTransactions || memHit.recentTransactions.length === 0)) {
                        fetchRecentTransactions(selectedCustomerId);
                    }
                    return;
                }
                const cached = sessionStorage.getItem(cacheStorageKey);
                if (cached) {
                    setData(JSON.parse(cached));
                }
                setLoading(true);
            } catch {
                setLoading(true);
            }
        }

        setError('');
        try {
            const includeTxNow = showTransactions;
            const url = `/Reports/Customer360/${selectedCustomerId}?asOfDate=${encodeURIComponent(selectedAsOfDate)}&includeTransactions=${includeTxNow ? 'true' : 'false'}${shouldForceRefresh ? '&refresh=true' : ''}`;
            const res = await api.get(url, { signal: controller.signal });
            if (controller.signal.aborted) return;
            setData(res.data);
            if (includeTxNow) {
                setTxLoadedKey(`${selectedCustomerId}_${selectedAsOfDate}`);
            }
            try {
                sessionStorage.setItem(cacheStorageKey, JSON.stringify(res.data));
            } catch {}
        } catch (err: any) {
            if (controller.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
                return;
            }
            console.error('Failed to load 360 summary', err);
            const status = err?.response?.status;
            const msg = status === 403
                ? 'तुम्हाला दुसऱ्या शाखेतील खातेदाराची माहिती पाहण्याची परवानगी नाही.'
                : err?.response?.data?.message || (status === 404 ? 'सदर खातेदाराची माहिती उपलब्ध नाही.' : err?.message);
            setError(msg && typeof msg === 'string' && msg.length < 180 ? `खातेदार ३६०° सारांश लोड करता आला नाही (${msg})` : 'खातेदार ३६०° सारांश लोड करता आला नाही. सर्व्हर कनेक्शन किंवा लॉगिन तपासा.');
            if (status === 403 || status === 404 || !data) setData(null);
        } finally {
            if (!controller.signal.aborted) {
                setLoading(false);
            }
        }
    };

    useEffect(() => {
        if (selectedCustomerId) {
            fetch360Data();
        }
        return () => {
            if (active360AbortRef.current) {
                active360AbortRef.current.abort();
            }
            if (activeTxAbortRef.current) {
                activeTxAbortRef.current.abort();
            }
        };
    }, [selectedCustomerId, selectedAsOfDate]);

    useEffect(() => {
        if (showTransactions && selectedCustomerId && txLoadedKey !== `${selectedCustomerId}_${selectedAsOfDate}`) {
            fetchRecentTransactions(selectedCustomerId);
        }
    }, [showTransactions, selectedCustomerId, selectedAsOfDate]);

    // Prev / Next customer navigation index
    const currentCustomerIndex = useMemo(() => {
        if (!selectedCustomerId || rawCustomers.length === 0) return -1;
        return rawCustomers.findIndex((c: any) => String(c.customerID || c.id || c.memberID) === String(selectedCustomerId));
    }, [rawCustomers, selectedCustomerId]);

    const handleStepCustomer = (delta: -1 | 1) => {
        if (rawCustomers.length === 0) return;
        const nextIdx = currentCustomerIndex < 0 ? 0 : currentCustomerIndex + delta;
        if (nextIdx >= 0 && nextIdx < rawCustomers.length) {
            const nextCust = rawCustomers[nextIdx];
            const nextId = String(nextCust.customerID || nextCust.id || nextCust.memberID);
            if (nextId) {
                setActiveAccountModule(null);
                setActiveReportModule(null);
                setShowKycDocsPanel(false);
                setSelectedCustomerId(nextId);
            }
        }
    };

    const formatDate = (dateStr?: string | null) => {
        if (!dateStr) return '-';
        try {
            const cleanStr = String(dateStr).trim();
            if (!cleanStr || cleanStr === '-' || cleanStr.startsWith('0001') || cleanStr.startsWith('1900')) return '-';
            if (/^\d{2}\/\d{2}\/\d{4}$/.test(cleanStr)) return cleanStr;
            if (/^\d{4}-\d{2}-\d{2}/.test(cleanStr)) {
                const [year, month, day] = cleanStr.substring(0, 10).split('-');
                return `${day.padStart(2, '0')}/${month.padStart(2, '0')}/${year}`;
            }
            const d = new Date(cleanStr);
            if (isNaN(d.getTime()) || d.getFullYear() <= 1900) return '-';
            return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
        } catch {
            return '-';
        }
    };

    const formatDateTime = (dateStr?: string | null) => {
        if (!dateStr) return '-';
        const clean = String(dateStr).trim();
        if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(clean)) {
            const [dPart, tPart] = clean.split(/\s+/);
            const [y, m, d] = dPart.split('-');
            return tPart && tPart !== '00:00' ? `${d}/${m}/${y} ${tPart.substring(0, 5)}` : `${d}/${m}/${y}`;
        }
        return formatDate(clean);
    };

    const getStatusBadge = (color: string) => {
        switch ((color || '').toLowerCase()) {
            case 'green':
                return 'bg-emerald-500/15 text-emerald-700 border-emerald-300';
            case 'yellow':
                return 'bg-amber-500/15 text-amber-700 border-amber-300';
            case 'red':
                return 'bg-rose-500/15 text-rose-700 border-rose-300';
            default:
                return 'bg-slate-500/10 text-slate-600 border-slate-200';
        }
    };

    // Active Account Drilldown Rows
    const activeAccountRows = useMemo(() => {
        if (!activeAccountModule || !data?.accountDetails) return [];
        const map: Record<ModuleKey, Member360AccountRowDto[]> = {
            savings: data.accountDetails.savings || [],
            fd: data.accountDetails.fixedDeposits || [],
            rd: data.accountDetails.recurringDeposits || [],
            pigmy: data.accountDetails.pigmy || [],
            loans: data.accountDetails.loans || [],
            shares: data.accountDetails.shares || [],
        };
        const all = map[activeAccountModule] || [];
        return showClosedAccounts ? all : all.filter((r) => r.isActive);
    }, [activeAccountModule, data?.accountDetails, showClosedAccounts]);

    const activeAccountAllCount = useMemo(() => {
        if (!activeAccountModule || !data?.accountDetails) return 0;
        const map: Record<ModuleKey, Member360AccountRowDto[]> = {
            savings: data.accountDetails.savings || [],
            fd: data.accountDetails.fixedDeposits || [],
            rd: data.accountDetails.recurringDeposits || [],
            pigmy: data.accountDetails.pigmy || [],
            loans: data.accountDetails.loans || [],
            shares: data.accountDetails.shares || [],
        };
        return (map[activeAccountModule] || []).length;
    }, [activeAccountModule, data?.accountDetails]);

    const handleDrilldownRowAction = (mod: ModuleKey, row: Member360AccountRowDto) => {
        if (mod === 'savings') {
            onNavigate('saving-transaction', getUniversalNavParams({ savingAccountId: row.accountId, accountNo: row.accountNo }));
        } else if (mod === 'fd') {
            onNavigate('fd-withdrawal', getUniversalNavParams({ fdAccountId: row.accountId, accountId: row.accountId }));
        } else if (mod === 'rd') {
            onNavigate('rd-collect', getUniversalNavParams({ rdAccountId: row.accountId, accountId: row.accountId }));
        } else if (mod === 'pigmy') {
            onNavigate('pigmy-collect', getUniversalNavParams({ pigmyAccountId: row.accountId, accountId: row.accountId }));
        } else if (mod === 'loans') {
            onNavigate('loan-collection', getUniversalNavParams({ loanAccountId: row.accountId, accountId: row.accountId }));
        } else if (mod === 'shares') {
            onNavigate('shares-khatavani-report', getUniversalNavParams({ shareAccountId: row.accountId }));
        }
    };

    const filteredRecentTxs = useMemo(() => {
        const list = data?.recentTransactions || [];
        if (txModuleFilter === 'ALL') return list;
        return list.filter((tx) => {
            if (tx.moduleKey) return tx.moduleKey === txModuleFilter;
            const m = (tx.module || '').toLowerCase();
            if (txModuleFilter === 'savings') return m.includes('saving') || m.includes('बचत');
            if (txModuleFilter === 'fd') return m.includes('fd') || m.includes('मुदत');
            if (txModuleFilter === 'rd') return m.includes('rd') || m.includes('आवर्ती');
            if (txModuleFilter === 'pigmy') return m.includes('pigmy') || m.includes('पिग्मी');
            if (txModuleFilter === 'loans') return m.includes('loan') || m.includes('कर्ज');
            if (txModuleFilter === 'shares') return m.includes('share') || m.includes('भाग');
            return true;
        });
    }, [data?.recentTransactions, txModuleFilter]);

    const guarantorLoans = data?.guarantorLoans || [];
    const lockers = data?.lockers || [];
    const smartAlerts = data?.smartAlerts || [];
    const hasRiskOrLocker = guarantorLoans.length > 0 || lockers.length > 0;
    const anyGuarantorOverdue = guarantorLoans.some((g) => g.isOverdue);

    const addressSummary = useMemo(() => {
        const info = data?.memberInfo;
        if (!info) return '-';
        const parts = [info.village, info.taluka, info.district].filter((x) => x && String(x).trim());
        if (parts.length > 0) return parts.join(', ');
        return info.address?.trim() || '-';
    }, [data?.memberInfo]);

    const membershipLabel = (mt?: string) => {
        if (!mt || mt === 'Non-Member') return 'अ-सभासद (Customer)';
        if (mt === 'Regular') return 'नियमित सभासद';
        if (mt === 'Nominal') return 'नाममात्र सभासद';
        return mt;
    };

    const drilldownModuleMeta: Record<ModuleKey, { title: string; border: string; headerBg: string; accentText: string; secondaryCol: string }> = {
        savings: { title: 'बचत ठेव खाती यादी (Saving Accounts)', border: 'border-orange-500', headerBg: 'bg-orange-50', accentText: 'text-orange-950', secondaryCol: 'व्याजदर / तारण' },
        fd: { title: 'मुदत ठेव पावत्या यादी (Fixed Deposits)', border: 'border-teal-600', headerBg: 'bg-teal-50', accentText: 'text-teal-900', secondaryCol: 'मुदतपूर्ती रक्कम (₹)' },
        rd: { title: 'आवर्ती ठेव खाती यादी (Recurring Deposits)', border: 'border-amber-600', headerBg: 'bg-amber-50', accentText: 'text-amber-900', secondaryCol: 'मासिक हप्ता (₹)' },
        pigmy: { title: 'पिग्मी ठेव खाती यादी (Pigmy Accounts)', border: 'border-emerald-600', headerBg: 'bg-emerald-50', accentText: 'text-emerald-900', secondaryCol: 'दैनिक हप्ता (₹)' },
        loans: { title: 'कर्ज खाती यादी (Loan Accounts)', border: 'border-rose-600', headerBg: 'bg-rose-50', accentText: 'text-rose-900', secondaryCol: 'मंजूर रक्कम (₹)' },
        shares: { title: 'भाग भांडवल खाते तपशील (Share Account)', border: 'border-purple-600', headerBg: 'bg-purple-50', accentText: 'text-purple-900', secondaryCol: 'देणे लाभांश (₹)' },
    };

    const cleanMobileDigits = (data?.memberInfo?.mobileNo || '').replace(/\D/g, '');
    const netWorth =
        (data?.balances?.totalDeposits || 0) +
        (data?.balances?.shareCapital || data?.portfolio?.shares?.balance || 0) -
        (data?.balances?.totalLoansOutstanding || 0);

    const kycDocuments = useMemo(() => {
        const info = data?.memberInfo;
        if (!info) return [];
        const fullName = [info.firstName, info.middleName, info.lastName].filter(Boolean).join(' ').trim();
        return [
            {
                key: 'photo',
                title: 'खातेदार फोटो',
                engTitle: 'Customer Photo',
                subtitle: fullName || '-',
                url: resolveKycDocUrl(info.photoPath),
                isContain: false,
            },
            {
                key: 'signature',
                title: 'नमुना स्वाक्षरी',
                engTitle: 'Specimen Signature',
                subtitle: 'डिजिटल / स्कॅन स्वाक्षरी',
                url: resolveKycDocUrl(info.signaturePath),
                isContain: true,
            },
            {
                key: 'aadhaar',
                title: 'आधार कार्ड',
                engTitle: 'Aadhaar Card',
                subtitle: info.aadhaarNo ? `आधार क्र.: ${info.aadhaarNo}` : 'आधार प्रत',
                url: resolveKycDocUrl(info.aadhaarDocPath),
                isContain: true,
            },
            {
                key: 'pan',
                title: 'पॅन कार्ड',
                engTitle: 'PAN Card',
                subtitle: info.panNo ? `PAN क्र.: ${info.panNo}` : 'पॅन प्रत',
                url: resolveKycDocUrl(info.panDocPath),
                isContain: true,
            },
        ];
    }, [data?.memberInfo]);

    const uploadedKycDocs = useMemo(() => kycDocuments.filter((d) => Boolean(d.url)), [kycDocuments]);
    const hasAnyKycDocs = uploadedKycDocs.length > 0;
    const printableKycDocs = useMemo(() => {
        if (kycSinglePrintKey) {
            return uploadedKycDocs.filter((d) => d.key === kycSinglePrintKey);
        }
        const selected = uploadedKycDocs.filter((d) => selectedKycPrintKeys[d.key] !== false);
        return selected.length > 0 ? selected : uploadedKycDocs;
    }, [uploadedKycDocs, selectedKycPrintKeys, kycSinglePrintKey]);

    return (
        <div
            className="p-3.5 max-w-full min-h-full flex flex-col text-xs font-sans relative overflow-y-auto print:p-0 print:bg-white"
            style={{
                background:
                    'radial-gradient(circle at 12% 10%, #FDE8E1 0%, rgba(253,232,225,0) 45%), radial-gradient(circle at 88% 12%, #FDE6C4 0%, rgba(253,230,196,0) 44%), radial-gradient(circle at 78% 85%, #FCD9B6 0%, rgba(252,217,182,0) 44%), radial-gradient(circle at 12% 88%, #F9DFD8 0%, rgba(249,223,216,0) 44%), linear-gradient(135deg, #FDF2EE 0%, #FFFBF7 44%, #FEF3E2 78%, #FCE3BE 100%)',
            }}
        >
            {/* Print-Specific Styles */}
            <style>{`
                @media print {
                    @page { size: A4 portrait; margin: 10mm; }
                    body { background: #ffffff !important; }
                    .no-print { display: none !important; }
                    .print-only-360 { display: block !important; }
                }
            `}</style>

            {/* Subtle Architectural Dot Grid & Ambient Warm Pastel Orbs */}
            <div
                className="no-print absolute inset-0 opacity-[0.12] pointer-events-none"
                style={{
                    backgroundImage: 'radial-gradient(#B44814 0.8px, transparent 0.8px)',
                    backgroundSize: '28px 28px',
                }}
            />
            <div className="no-print absolute -top-28 -left-28 w-80 h-80 bg-[#9A3412]/8 rounded-full blur-3xl pointer-events-none" />
            <div className="no-print absolute top-1/3 -right-24 w-80 h-80 bg-[#F59E0B]/12 rounded-full blur-3xl pointer-events-none" />
            <div className="no-print absolute -bottom-24 left-1/3 w-80 h-80 bg-[#D97706]/10 rounded-full blur-3xl pointer-events-none" />

            {/* ================================================================
                INTERACTIVE SCREEN VIEW (Hidden on Print & Statement Preview)
               ================================================================ */}
            <div className={`no-print relative z-10 flex flex-col gap-3 ${isStatementPreviewOpen ? 'hidden' : ''}`}>
                {/* 1. Top Navigation, Search, Prev/Next, As-Of Date & Print Bar */}
                <div className="relative z-50 backdrop-blur-xl bg-white/88 border border-amber-200/80 rounded-2xl shadow-[0_8px_28px_rgba(124,36,24,0.08)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5">
                        <div
                            className="w-9 h-9 rounded-xl text-white flex items-center justify-center shadow-[0_6px_16px_rgba(154,52,18,0.28)] border border-amber-200/60 shrink-0"
                            style={{ background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
                        >
                            <Award className="w-4.5 h-4.5 text-white" />
                        </div>
                        <div>
                            <h2 className="text-sm md:text-base font-extrabold text-[#5A1A14] tracking-tight flex items-center gap-2">
                                <span>
                                    खातेदार{' '}
                                    <span className="bg-gradient-to-r from-[#7C2418] via-[#B44814] to-[#D97706] bg-clip-text text-transparent">
                                        ३६०°
                                    </span>
                                </span>
                                <span className="text-xs font-semibold text-[#B45309]/85 hidden sm:inline">(Khatedar 360°)</span>
                            </h2>
                            <p className="text-[11px] text-[#7A5243] font-medium hidden md:block">
                                सर्वसमावेशक खातेदार माहिती, खातेनिहाय तपशील, जामीनदार जोखीम व जलद व्यवहार
                            </p>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto relative z-50 justify-end">
                        {/* Prev / Next Customer Switcher */}
                        {rawCustomers.length > 1 && (
                            <div className="inline-flex items-center rounded-xl border border-amber-200/90 bg-white/95 shadow-2xs overflow-hidden shrink-0">
                                <button
                                    type="button"
                                    onClick={() => handleStepCustomer(-1)}
                                    disabled={currentCustomerIndex <= 0}
                                    title="मागील खातेदार"
                                    className="p-1.5 text-[#7C2418] hover:bg-amber-50 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed border-r border-amber-200/70"
                                >
                                    <ChevronLeft className="w-4 h-4" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleStepCustomer(1)}
                                    disabled={currentCustomerIndex < 0 || currentCustomerIndex >= rawCustomers.length - 1}
                                    title="पुढील खातेदार"
                                    className="p-1.5 text-[#7C2418] hover:bg-amber-50 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                                >
                                    <ChevronRight className="w-4 h-4" />
                                </button>
                            </div>
                        )}

                        {/* Customer Search Select */}
                        <div className="flex-1 min-w-[230px] sm:flex-none sm:w-80 md:w-96 flex items-center gap-2 bg-white/95 border border-amber-200/90 focus-within:border-[#B44814] rounded-xl px-2.5 py-1 shadow-2xs relative z-50 transition-colors">
                            <Search className="w-4 h-4 text-[#B44814]/80 shrink-0" />
                            <div className="flex-1 text-slate-800 text-xs relative z-50">
                                <CustomerSearchSelect
                                    customers={rawCustomers}
                                    value={selectedCustomerId ? Number(selectedCustomerId) : ''}
                                    onChange={(val) => {
                                        setActiveAccountModule(null);
                                        setActiveReportModule(null);
                                        setShowKycDocsPanel(false);
                                        setSelectedCustomerId(val ? String(val) : '');
                                    }}
                                    placeholder="-- खातेदार नाव, CIF किंवा जुना खातेदार नं शोधा --"
                                    menuAlign="right"
                                />
                            </div>
                        </div>

                        {/* Locked System Business Date (Read-Only) */}
                        <div
                            className="flex items-center gap-1.5 bg-amber-50/90 border border-amber-200/90 rounded-xl px-2.5 py-1.5 shadow-2xs shrink-0 select-none cursor-default"
                            title="संस्थेचा चालू व्यवहार दिनांक — लॉक केलेला (Read-Only)"
                        >
                            <Calendar className="w-3.5 h-3.5 text-[#B44814] shrink-0" />
                            <span className="text-[11px] font-bold text-[#5A1A14] tabular-nums">
                                {formatDate(selectedAsOfDate)}
                            </span>
                            <Lock className="w-3 h-3 text-[#B44814]/75 shrink-0" />
                        </div>

                        {/* Refresh */}
                        <button
                            type="button"
                            onClick={() => fetch360Data(true)}
                            disabled={loading || !selectedCustomerId}
                            title="रिफ्रेश करा (Refresh)"
                            className="p-2 rounded-xl border border-amber-200/90 bg-white/95 hover:bg-amber-50 text-[#9A3412] hover:text-[#7C2418] shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                        >
                            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#B44814]' : ''}`} />
                        </button>

                        {/* 360° Portfolio Print Preview */}
                        <button
                            type="button"
                            onClick={handleOpenStatementPreview}
                            disabled={!data}
                            title="खातेदाराचे एकत्रित ३६०° पोर्टफोलिओ स्टेटमेंट प्रिव्ह्यू पहा / प्रिंट काढा"
                            className="px-2.5 py-1.5 rounded-xl text-white font-bold text-[11px] flex items-center gap-1.5 shadow-xs hover:brightness-105 cursor-pointer disabled:opacity-45 shrink-0"
                            style={{ background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
                        >
                            <Eye className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">३६०° स्टेटमेंट</span>
                        </button>

                        {onClose && <CbsFormCloseButton onClose={onClose} variant="light" />}
                    </div>
                </div>

                {/* 2. Initial Loading State (only when no prior data to display) */}
                {loading && !data && (
                    <div className="backdrop-blur-xl bg-white/85 border border-amber-200/80 rounded-2xl p-10 shadow-xs flex flex-col items-center justify-center">
                        <div className="w-8 h-8 border-3 border-[#B44814] border-t-transparent rounded-full animate-spin" />
                        <span className="text-xs text-[#5A1A14] font-semibold mt-3">खातेदार ३६०° तपशील लोड होत आहे...</span>
                    </div>
                )}

                {/* 3. Error Alert */}
                {error && (
                    <div className="backdrop-blur-xl bg-rose-50/90 border border-rose-200 text-rose-800 text-xs p-3.5 rounded-2xl shadow-xs flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5">
                            <AlertTriangle size={16} className="text-rose-600 shrink-0" />
                            <span className="font-semibold">{error}</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                if (rawCustomers.length === 0) fetchCustomers(true);
                                else fetch360Data(true);
                            }}
                            className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-lg cursor-pointer transition-colors shadow-2xs"
                        >
                            पुनः प्रयत्न करा (Retry)
                        </button>
                    </div>
                )}

                {/* 4. Empty State */}
                {!loading && !data && !error && (
                    <div className="backdrop-blur-xl bg-white/80 border border-dashed border-amber-300 rounded-2xl p-14 text-center flex flex-col items-center justify-center">
                        <Search size={36} className="stroke-[1.5] mb-2.5 text-[#D97706]" />
                        <span className="text-xs md:text-sm font-bold text-[#5A1A14]">कृपया प्रोफाइल पाहण्यासाठी वरील शोध बारमधून खातेदार निवडा.</span>
                    </div>
                )}

                {/* 5. Main 360 Degree View Content (Stays mounted while switching customers with soft overlay!) */}
                {data && (
                    <div className={`relative z-10 flex flex-col gap-3 transition-opacity duration-150 ${loading ? 'opacity-65 pointer-events-none' : 'opacity-100'}`}>
                        {loading && (
                            <div className="fixed top-16 right-6 z-50 bg-[#5A1A14] text-amber-50 px-3 py-1.5 rounded-full shadow-lg border border-amber-300/60 flex items-center gap-2 text-[11px] font-bold">
                                <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-300" />
                                <span>नवीन खातेदार माहिती लोड होत आहे...</span>
                            </div>
                        )}

                        {/* Customer Profile Hero Pastel Rose-Ivory-Apricot Glass Banner */}
                        <div
                            className="backdrop-blur-xl text-[#5A1A14] rounded-2xl shadow-[0_10px_30px_rgba(124,36,24,0.10)] p-3.5 pt-4 border border-amber-300/75 relative overflow-hidden flex flex-wrap lg:flex-nowrap gap-3.5 items-center"
                            style={{
                                background: 'linear-gradient(125deg, #FCEAE4 0%, #FFF9F2 46%, #FEF0D8 82%, #FCE0B8 100%)',
                            }}
                        >
                            <div
                                className="absolute top-0 left-0 right-0 h-[3px]"
                                style={{ background: 'linear-gradient(90deg, #7C2418 0%, #B44814 50%, #D97706 100%)' }}
                            />
                            <div className="absolute -top-10 right-12 w-72 h-36 bg-[#F59E0B]/15 rounded-full blur-3xl pointer-events-none" />
                            <div className="absolute -bottom-12 left-1/3 w-72 h-32 bg-[#9A3412]/8 rounded-full blur-3xl pointer-events-none" />

                            {/* Avatar / Photo (Click to zoom if photo exists) */}
                            <button
                                type="button"
                                onClick={() => data.memberInfo.photoPath && setPhotoZoomOpen(true)}
                                title={data.memberInfo.photoPath ? 'फोटो मोठा करून पहा' : undefined}
                                className={`w-15 h-15 rounded-2xl p-0.5 shadow-[0_8px_20px_rgba(124,36,24,0.20)] flex items-center justify-center text-white font-black text-base shrink-0 relative z-10 ${data.memberInfo.photoPath ? 'cursor-pointer hover:scale-105 transition-transform' : 'cursor-default'}`}
                                style={{ background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
                            >
                                {data.memberInfo.photoPath ? (
                                    <img src={resolveKycDocUrl(data.memberInfo.photoPath)} alt="Photo" className="w-full h-full rounded-[14px] object-cover" />
                                ) : (
                                    <div className="w-full h-full rounded-[14px] bg-[#FFF8F1] flex items-center justify-center text-[#7C2418] tracking-wide">
                                        {`${(data.memberInfo?.firstName || 'K')[0]}${(data.memberInfo?.lastName || 'K')[0]}`}
                                    </div>
                                )}
                            </button>

                            {/* Customer Details (Zero duplication + MemberCode, MembershipType, PAN, Village/Address, Quick Edit) */}
                            <div className="flex-1 min-w-[280px] relative z-10">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    <h3 className="text-sm md:text-base font-extrabold tracking-tight text-[#4A1410]">
                                        {data.memberInfo.firstName} {data.memberInfo.middleName || ''} {data.memberInfo.lastName}
                                    </h3>
                                    {data.memberInfo.nickName && (
                                        <span className="text-[#B45309] text-xs font-semibold">({data.memberInfo.nickName})</span>
                                    )}

                                    {data.memberInfo.cifNo && (
                                        <span className="text-[10px] bg-amber-100/90 text-[#7C2418] border border-amber-300/80 px-2 py-0.5 rounded-full font-mono font-bold">
                                            CIF: {data.memberInfo.cifNo}
                                        </span>
                                    )}

                                    {data.memberInfo.memberCode && (
                                        <span className="text-[10px] bg-purple-100/90 text-purple-900 border border-purple-300/80 px-2 py-0.5 rounded-full font-mono font-bold">
                                            सभासद क्र.: {data.memberInfo.memberCode}
                                        </span>
                                    )}

                                    <span className="text-[10px] bg-white/85 text-[#7C2418] border border-amber-200 px-2 py-0.5 rounded-full font-bold">
                                        {membershipLabel(data.memberInfo.membershipType)}
                                    </span>

                                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${data.memberInfo.status === 'Active' ? 'bg-emerald-100/90 text-emerald-800 border-emerald-300/80' : 'bg-rose-100/90 text-rose-800 border-rose-300/80'}`}>
                                        {data.memberInfo.status === 'Active' ? 'सक्रीय (Active)' : 'निष्क्रिय (Inactive)'}
                                    </span>

                                    <button
                                        type="button"
                                        onClick={() => onNavigate('customers', getUniversalNavParams({ editCustomerId: data.memberInfo.customerID }))}
                                        className="ml-auto sm:ml-1 px-2 py-0.5 rounded-full bg-white/90 hover:bg-amber-50 text-[#9A3412] border border-amber-300/80 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                                        title="खातेदार माहिती संपादित करा"
                                    >
                                        <Pencil className="w-2.5 h-2.5" />
                                        <span>प्रोफाइल एडिट</span>
                                    </button>
                                </div>

                                {/* Demographics Grid (6 distinct fields — zero repetition!) */}
                                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-1.5 mt-2 text-[11px] text-[#4A1410] font-semibold">
                                    <div>
                                        <span className="text-[#8C4A32]/85 block text-[9.5px] font-bold uppercase tracking-wider">जुना खातेदार नं:</span>
                                        <span className="font-mono">{data.memberInfo.legacyCustomerNo || data.memberInfo.oldMemberCode || '-'}</span>
                                    </div>
                                    <div>
                                        <span className="text-[#8C4A32]/85 block text-[9.5px] font-bold uppercase tracking-wider">मोबाईल:</span>
                                        <div className="inline-flex items-center gap-1.5">
                                            <span className="font-mono">{data.memberInfo.mobileNo || '-'}</span>
                                            {cleanMobileDigits.length >= 10 && (
                                                <>
                                                    <a
                                                        href={`tel:${cleanMobileDigits}`}
                                                        className="text-emerald-700 hover:text-emerald-900"
                                                        title="थेट कॉल करा"
                                                    >
                                                        <Phone className="w-3 h-3" />
                                                    </a>
                                                    <a
                                                        href={`https://wa.me/91${cleanMobileDigits.slice(-10)}`}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="text-[9.5px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-1 rounded"
                                                        title="WhatsApp संदेश पाठवा"
                                                    >
                                                        WA
                                                    </a>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                    <div>
                                        <span className="text-[#8C4A32]/85 block text-[9.5px] font-bold uppercase tracking-wider">आधार / PAN:</span>
                                        <span className="font-mono truncate block" title={`${data.memberInfo.aadhaarNo || '-'} | PAN: ${data.memberInfo.panNo || '-'}`}>
                                            {data.memberInfo.aadhaarNo || '-'} {data.memberInfo.panNo ? `• ${data.memberInfo.panNo}` : ''}
                                        </span>
                                    </div>
                                    <div>
                                        <span className="text-[#8C4A32]/85 block text-[9.5px] font-bold uppercase tracking-wider">गाव / पत्ता:</span>
                                        <span className="truncate block" title={data.memberInfo.address || addressSummary}>{addressSummary}</span>
                                    </div>
                                    <div>
                                        <span className="text-[#8C4A32]/85 block text-[9.5px] font-bold uppercase tracking-wider">शाखा:</span>
                                        <span className="truncate block">{data.memberInfo.branchName || '-'}</span>
                                    </div>
                                    <div>
                                        <span className="text-[#8C4A32]/85 block text-[9.5px] font-bold uppercase tracking-wider">नोंदणी तारीख:</span>
                                        <span className="font-mono">{formatDate(data.memberInfo.joiningDate)}</span>
                                    </div>
                                </div>
                            </div>

                            {/* 4 Financial Stat Glass Panels */}
                            <div className="flex gap-2 border-t lg:border-t-0 lg:border-l border-amber-300/65 pt-3 lg:pt-0 lg:pl-3.5 w-full lg:w-auto justify-between lg:justify-end shrink-0 flex-wrap sm:flex-nowrap relative z-10">
                                <div className="backdrop-blur-md bg-white/82 px-3 py-2 rounded-xl border border-emerald-200/90 text-right flex-1 sm:flex-none shadow-2xs">
                                    <div className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">एकूण ठेव (Deposits)</div>
                                    <div className="text-sm font-black text-emerald-800 mt-0.5 font-mono">₹ {fmtMoney(data.balances?.totalDeposits)}</div>
                                </div>

                                <div className="backdrop-blur-md bg-white/82 px-3 py-2 rounded-xl border border-purple-200/90 text-right flex-1 sm:flex-none shadow-2xs">
                                    <div className="text-[10px] font-bold text-purple-700 uppercase tracking-wider">भाग भांडवल (Shares)</div>
                                    <div className="text-sm font-black text-purple-800 mt-0.5 font-mono">₹ {fmtMoney(data.balances?.shareCapital || data.portfolio?.shares?.balance)}</div>
                                    {(data.balances?.dividendPayable || 0) > 0 && (
                                        <div className="text-[9.5px] font-bold text-amber-700 mt-0.5 font-mono">
                                            लाभांश: ₹ {fmtMoney(data.balances?.dividendPayable)}
                                        </div>
                                    )}
                                </div>

                                <div className="backdrop-blur-md bg-white/82 px-3 py-2 rounded-xl border border-rose-200/90 text-right flex-1 sm:flex-none shadow-2xs">
                                    <div className="text-[10px] font-bold text-rose-700 uppercase tracking-wider">कर्ज बाकी (Loans)</div>
                                    <div className="text-sm font-black text-rose-800 mt-0.5 font-mono">₹ {fmtMoney(data.balances?.totalLoansOutstanding)}</div>
                                </div>

                                <div className="backdrop-blur-md bg-gradient-to-br from-[#FFF9EE] to-[#FDE8C8]/90 px-3 py-2 rounded-xl border border-amber-300/90 text-right flex-1 sm:flex-none shadow-xs">
                                    <div className="text-[10px] font-bold text-[#9A3412] uppercase tracking-wider">निव्वळ शिल्लक (Net)</div>
                                    <div className="text-sm font-black text-[#7C2418] mt-0.5 font-mono">₹ {fmtMoney(netWorth)}</div>
                                </div>
                            </div>
                        </div>

                        {/* Smart KYC / Risk / Maturity / Guarantor Alerts Ribbon */}
                        {smartAlerts.length > 0 && (
                            <div className="bg-white/88 backdrop-blur-md border border-amber-200/80 rounded-xl px-3 py-1.5 shadow-2xs flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-extrabold text-[#7C2418] uppercase tracking-wider mr-1">स्थिती व सूचना:</span>
                                {smartAlerts.map((al, i) => {
                                    const cls =
                                        al.severity === 'danger'
                                            ? 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100'
                                            : al.severity === 'warning'
                                            ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                                            : al.severity === 'success'
                                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100';
                                    return (
                                        <button
                                            key={`${al.code}-${i}`}
                                            type="button"
                                            onClick={() => {
                                                if (al.code === 'GUARANTOR' || al.code === 'LOCKER') {
                                                    setShowRiskLockerPanel(true);
                                                } else if (al.code === 'LIEN') {
                                                    setActiveAccountModule('fd');
                                                } else if (al.targetTab) {
                                                    onNavigate(al.targetTab, getUniversalNavParams());
                                                }
                                            }}
                                            className={`px-2 py-0.5 rounded-full border text-[10.5px] font-bold transition-colors cursor-pointer ${cls}`}
                                        >
                                            {al.label}
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                        {/* Section Header: Product Accounts + Quick Panels */}
                        <div className="flex flex-wrap items-center justify-between gap-2 mt-0.5 px-1">
                            <h4 className="text-xs font-extrabold text-[#5A1A14] tracking-wider uppercase flex items-center gap-1.5">
                                <span
                                    className="w-6 h-6 rounded-lg flex items-center justify-center text-white shadow-2xs"
                                    style={{ background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
                                >
                                    <CreditCard size={13} />
                                </span>
                                <span>पोर्टफोलिओ प्रॉडक्ट्स (Product Accounts)</span>
                            </h4>

                            <div className="flex flex-wrap items-center gap-2">
                                {hasAnyKycDocs && (
                                    <button
                                        type="button"
                                        onClick={() => setShowKycDocsPanel((p) => !p)}
                                        className={`text-[11px] font-bold px-3 py-1 rounded-full flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs border ${
                                            showKycDocsPanel
                                                ? 'bg-[#9A3412] text-white border-[#7C2418]'
                                                : 'bg-amber-50/95 hover:bg-amber-100 text-[#7C2418] border-amber-300'
                                        }`}
                                        title="खातेदाराचे KYC फोटो, स्वाक्षरी, आधार कार्ड व पॅन कार्ड पहा आणि प्रिंट काढा"
                                    >
                                        <FileBadge size={13} />
                                        <span>KYC कागदपत्रे व प्रिंट ({uploadedKycDocs.length}/4)</span>
                                        {showKycDocsPanel ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                    </button>
                                )}

                                {hasRiskOrLocker && (
                                    <button
                                        type="button"
                                        onClick={() => setShowRiskLockerPanel((p) => !p)}
                                        className={`text-[11px] font-bold px-3 py-1 rounded-full flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs border ${
                                            showRiskLockerPanel
                                                ? 'bg-[#7C2418] text-white border-[#7C2418]'
                                                : anyGuarantorOverdue
                                                ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border-rose-300'
                                                : 'bg-white/90 hover:bg-amber-50 text-[#7C2418] border-amber-300'
                                        }`}
                                    >
                                        <ShieldAlert size={13} />
                                        <span>
                                            जामीनदार ({guarantorLoans.length}) / लॉकर ({lockers.length})
                                        </span>
                                        {showRiskLockerPanel ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={() => onNavigate('employee-bank', getUniversalNavParams({ source: '360dashboard' }))}
                                    className="text-[11px] font-bold text-[#7C2418] hover:text-[#5A1A14] bg-white/90 hover:bg-amber-50 border border-amber-200/90 px-3 py-1 rounded-full flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                                    title="या खातेदाराचा कर्मचारी व वैयक्तिक बँक तपशील पहा / बदला"
                                >
                                    <Landmark size={13} className="text-[#B44814]" />
                                    <span>बँक व कर्मचारी तपशील</span>
                                </button>

                                {(Boolean(
                                    (data.recentTransactions && data.recentTransactions.length > 0) ||
                                    data.portfolio?.savings?.lastTxDate ||
                                    data.portfolio?.fixedDeposits?.lastTxDate ||
                                    data.portfolio?.recurringDeposits?.lastTxDate ||
                                    data.portfolio?.pigmy?.lastTxDate ||
                                    data.portfolio?.loans?.lastTxDate ||
                                    data.portfolio?.shares?.lastTxDate
                                )) && (
                                    <button
                                        type="button"
                                        onClick={() => setShowTransactions(!showTransactions)}
                                        className={`text-[11px] font-bold px-3 py-1 rounded-full flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs border ${
                                            showTransactions
                                                ? 'bg-emerald-700 text-white border-emerald-700'
                                                : 'text-[#047857] hover:text-emerald-950 bg-white/90 hover:bg-emerald-50 border-emerald-200/90'
                                        }`}
                                    >
                                        <History size={13} />
                                        <span>
                                            अलिकडील व्यवहार
                                            {data.recentTransactions && data.recentTransactions.length > 0 ? ` (${data.recentTransactions.length})` : ''}
                                        </span>
                                        {showTransactions ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Dedicated KYC Documents & Print Panel (Shown when user clicks KYC tab) */}
                        {hasAnyKycDocs && showKycDocsPanel && (
                            <div className="backdrop-blur-xl bg-white/95 border-2 border-[#B44814]/55 rounded-2xl shadow-[0_12px_32px_rgba(124,36,24,0.12)] overflow-hidden">
                                <div
                                    className="px-3.5 py-2.5 border-b border-amber-200/90 flex flex-wrap items-center justify-between gap-2"
                                    style={{ background: 'linear-gradient(120deg, #FCEAE4 0%, #FFF9F2 55%, #FCE0B8 100%)' }}
                                >
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span
                                            className="w-7 h-7 rounded-lg text-white flex items-center justify-center shadow-xs"
                                            style={{ background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
                                        >
                                            <FileBadge size={15} />
                                        </span>
                                        <div>
                                            <h4 className="text-xs sm:text-sm font-extrabold text-[#4A1410] flex items-center gap-2">
                                                <span>खातेदार KYC कागदपत्रे व प्रिंट (Photo, Signature, Aadhaar, PAN)</span>
                                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/90 border border-amber-300 text-[#7C2418]">
                                                    उपलब्ध: {uploadedKycDocs.length}/4
                                                </span>
                                            </h4>
                                            <p className="text-[10.5px] text-[#7A5243] font-medium">
                                                प्रिंटसाठी हवी असलेली कागदपत्रे चेकबॉक्सने निवडा किंवा कोणत्याही एका कागदपत्रावर थेट प्रिंट क्लिक करा
                                            </p>
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => triggerPrintView('kyc', null)}
                                            disabled={printableKycDocs.length === 0}
                                            className="px-3 py-1.5 rounded-xl text-white font-bold text-xs flex items-center gap-1.5 shadow-sm hover:brightness-105 cursor-pointer disabled:opacity-45"
                                            style={{ background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
                                        >
                                            <Printer className="w-3.5 h-3.5" />
                                            <span>KYC कागदपत्रे प्रिंट करा ({printableKycDocs.length})</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setShowKycDocsPanel(false)}
                                            className="px-2.5 py-1.5 rounded-xl bg-white/90 hover:bg-amber-50 text-[#7C2418] border border-amber-300/80 font-bold text-xs cursor-pointer"
                                        >
                                            ✕ बंद करा
                                        </button>
                                    </div>
                                </div>

                                <div className="p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-[#FFFBF7]">
                                    {kycDocuments.map((doc) => {
                                        const isUploaded = Boolean(doc.url);
                                        const isPdf = isUploaded && isPdfDocUrl(doc.url);
                                        const isChecked = selectedKycPrintKeys[doc.key] !== false;

                                        return (
                                            <div
                                                key={doc.key}
                                                className={`rounded-xl border overflow-hidden flex flex-col justify-between transition-all ${
                                                    isUploaded
                                                        ? isChecked
                                                            ? 'bg-white border-amber-300 shadow-xs'
                                                            : 'bg-white/75 border-slate-200 opacity-75'
                                                        : 'bg-slate-50/70 border-dashed border-slate-300'
                                                }`}
                                            >
                                                {/* Card Header */}
                                                <div className="px-2.5 py-1.5 bg-gradient-to-r from-[#FDF2EE] to-[#FFFBF7] border-b border-amber-100 flex items-center justify-between gap-2">
                                                    <label className={`flex items-center gap-1.5 min-w-0 ${isUploaded ? 'cursor-pointer' : 'cursor-default'}`}>
                                                        {isUploaded && (
                                                            <input
                                                                type="checkbox"
                                                                checked={isChecked}
                                                                onChange={(e) =>
                                                                    setSelectedKycPrintKeys((prev) => ({
                                                                        ...prev,
                                                                        [doc.key]: e.target.checked,
                                                                    }))
                                                                }
                                                                className="w-3.5 h-3.5 accent-[#9A3412] shrink-0"
                                                            />
                                                        )}
                                                        <div className="min-w-0">
                                                            <div className="text-[11.5px] font-extrabold text-[#4A1410] truncate">{doc.title}</div>
                                                            <div className="text-[9.5px] text-[#7A5243] font-mono truncate">{doc.subtitle}</div>
                                                        </div>
                                                    </label>
                                                    <span
                                                        className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold shrink-0 border ${
                                                            isUploaded
                                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                                : 'bg-slate-100 text-slate-500 border-slate-200'
                                                        }`}
                                                    >
                                                        {isUploaded ? 'उपलब्ध' : 'अपलोड नाही'}
                                                    </span>
                                                </div>

                                                {/* Preview Canvas */}
                                                <div className="h-44 p-2 flex items-center justify-center bg-white relative group">
                                                    {!isUploaded ? (
                                                        <div className="text-center space-y-1.5">
                                                            <div className="text-[11px] font-semibold text-slate-400">{doc.engTitle} उपलब्ध नाही</div>
                                                            <button
                                                                type="button"
                                                                onClick={() => onNavigate('customers', getUniversalNavParams({ editCustomerId: data.memberInfo.customerID }))}
                                                                className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-[#9A3412] border border-amber-200 text-[10px] font-bold cursor-pointer"
                                                            >
                                                                अपलोड करा ➔
                                                            </button>
                                                        </div>
                                                    ) : isPdf ? (
                                                        <div className="text-center space-y-2">
                                                            <FileText className="w-10 h-10 text-rose-600 mx-auto" />
                                                            <div className="text-[11px] font-bold text-slate-700">PDF डॉक्युमेंट</div>
                                                            <a
                                                                href={doc.url}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#7C2418] text-white text-[10.5px] font-bold hover:brightness-110"
                                                            >
                                                                <ExternalLink className="w-3 h-3" />
                                                                <span>PDF उघडा व प्रिंट करा</span>
                                                            </a>
                                                        </div>
                                                    ) : (
                                                        <img
                                                            src={doc.url}
                                                            alt={doc.title}
                                                            onClick={() => setKycZoomDoc({ key: doc.key, title: doc.title, subtitle: doc.subtitle, url: doc.url })}
                                                            className={`max-h-full max-w-full rounded-lg border border-slate-200 cursor-zoom-in transition-transform group-hover:scale-[1.02] ${
                                                                doc.isContain ? 'object-contain bg-slate-50 p-1' : 'object-contain bg-slate-50'
                                                            }`}
                                                        />
                                                    )}
                                                </div>

                                                {/* Card Footer Actions */}
                                                {isUploaded && (
                                                    <div className="px-2.5 py-1.5 bg-slate-50/90 border-t border-amber-100 flex items-center justify-between gap-1.5">
                                                        {isPdf ? (
                                                            <a
                                                                href={doc.url}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="flex-1 py-1 px-2 rounded-lg bg-white hover:bg-amber-50 text-[#7C2418] border border-amber-200 font-bold text-[10.5px] flex items-center justify-center gap-1"
                                                            >
                                                                <ExternalLink className="w-3 h-3" />
                                                                <span>PDF पहा</span>
                                                            </a>
                                                        ) : (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setKycZoomDoc({ key: doc.key, title: doc.title, subtitle: doc.subtitle, url: doc.url })}
                                                                    className="flex-1 py-1 px-2 rounded-lg bg-white hover:bg-amber-50 text-[#7C2418] border border-amber-200 font-bold text-[10.5px] flex items-center justify-center gap-1 cursor-pointer"
                                                                >
                                                                    <Eye className="w-3 h-3" />
                                                                    <span>मोठे पहा</span>
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => triggerPrintView('kyc', doc.key)}
                                                                    className="flex-1 py-1 px-2 rounded-lg bg-[#7C2418] hover:bg-[#5A1A14] text-white font-bold text-[10.5px] flex items-center justify-center gap-1 cursor-pointer"
                                                                >
                                                                    <Printer className="w-3 h-3" />
                                                                    <span>प्रिंट</span>
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* 6 Portfolio Product Cards */}
                        {(() => {
                            const sav = data.portfolio.savings;
                            const fd = data.portfolio.fixedDeposits;
                            const rd = data.portfolio.recurringDeposits;
                            const pig = data.portfolio.pigmy;
                            const ln = data.portfolio.loans;
                            const sh = data.portfolio.shares;

                            const hasSavings = (sav?.accounts || 0) > 0 || (sav?.balance || 0) > 0 || Boolean(sav?.lastTxDate);
                            const hasFD = (fd?.accounts || 0) > 0 || (fd?.balance || 0) > 0 || Boolean(fd?.lastTxDate);
                            const hasRD = (rd?.accounts || 0) > 0 || (rd?.balance || 0) > 0 || Boolean(rd?.lastTxDate);
                            const hasPigmy = (pig?.accounts || 0) > 0 || (pig?.balance || 0) > 0 || Boolean(pig?.lastTxDate);
                            const hasLoans = (ln?.accounts || 0) > 0 || (ln?.balance || 0) > 0 || Boolean(ln?.lastTxDate);
                            const hasShares = (sh?.accounts || 0) > 0 || (sh?.balance || 0) > 0 || Boolean(sh?.folioNo);

                            const totalSavingsAccs = (data.accountDetails?.savings || []).length;
                            const totalFdAccs = (data.accountDetails?.fixedDeposits || []).length;
                            const totalRdAccs = (data.accountDetails?.recurringDeposits || []).length;
                            const totalPigmyAccs = (data.accountDetails?.pigmy || []).length;
                            const totalLoanAccs = (data.accountDetails?.loans || []).length;
                            const totalShareAccs = (data.accountDetails?.shares || []).length;

                            const toggleDrilldown = (mod: ModuleKey) => {
                                setActiveAccountModule((prev) => (prev === mod ? null : mod));
                            };

                            return (
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 items-start">
                                    {/* 1. SAVINGS DEPOSIT CARD */}
                                    <div className="backdrop-blur-md bg-white/92 hover:bg-white border border-amber-200/70 hover:border-[#B44814]/50 rounded-2xl shadow-[0_6px_22px_rgba(124,36,24,0.07)] hover:shadow-[0_12px_28px_rgba(180,72,20,0.14)] flex flex-col justify-between transition-all duration-200 overflow-hidden group">
                                        <div className="p-2.5 border-b border-orange-100/80 bg-gradient-to-b from-[#FFF3EB] to-white/75 border-t-[3px] border-t-[#B44814]">
                                            <div className="flex justify-between items-center gap-1.5">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0 shadow-xs" style={{ background: 'linear-gradient(135deg, #EA580C 0%, #B44814 55%, #7C2418 100%)' }}>
                                                        <Wallet size={13} />
                                                    </span>
                                                    <span className="text-xs font-extrabold text-[#5A1A14] truncate" title="१. बचत ठेव (Savings)">१. बचत ठेव</span>
                                                </div>
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(sav.statusColor)}`}>
                                                    {(sav.dormantAccounts || 0) > 0 ? 'Dormant' : hasSavings ? 'सुरू' : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">
                                                        खाती: <span className="font-bold text-slate-700">{sav.accounts}</span>
                                                        {(sav.closedAccounts || 0) > 0 && <span className="text-[9px] text-slate-400"> (+{sav.closedAccounts} बंद)</span>}
                                                    </div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {fmtMoney(sav.balance)}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(sav.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-[#FFFBF7]/50">
                                            <div className="flex flex-col gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => onNavigate('saving-account', getSavingNavParams())}
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-orange-50/90 hover:bg-orange-100 text-orange-950 border-orange-200 hover:border-orange-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasSavings ? '+ नवीन बचत खाते' : 'नवे बचत खाते उघडा'}</span>
                                                    <ChevronRight size={13} className="text-orange-700 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {totalSavingsAccs > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleDrilldown('savings')}
                                                        className={`w-full text-left py-1 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between border cursor-pointer transition-all ${
                                                            activeAccountModule === 'savings'
                                                                ? 'bg-[#7C2418] text-white border-[#7C2418]'
                                                                : 'bg-amber-50/80 hover:bg-amber-100/80 text-[#7C2418] border-amber-200'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1 truncate"><List size={11} /> खाती पहा ({totalSavingsAccs})</span>
                                                        {activeAccountModule === 'savings' ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                    </button>
                                                )}

                                                {hasSavings && (
                                                    <>
                                                        <button type="button" onClick={() => onNavigate('saving-transaction', getSavingNavParams('Deposit'))} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-orange-50/60 border border-amber-100/90 hover:border-orange-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-orange-950">बचत जमा नोंदणी</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-orange-700 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('saving-transaction', getSavingNavParams('Withdrawal'))} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-orange-50/60 border border-amber-100/90 hover:border-orange-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-orange-950">बचत उचल नोंदणी</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-orange-700 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('saving-passbook', getSavingNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-orange-50/60 border border-amber-100/90 hover:border-orange-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-orange-950">पासबुक प्रिंट करा</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-orange-700 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('saving-closing', getSavingNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-orange-50/60 border border-amber-100/90 hover:border-orange-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-orange-950">खाते बंद प्रक्रिया</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-orange-700 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasSavings && (
                                                <div className="pt-2 mt-auto">
                                                    <button
                                                        type="button"
                                                        onClick={() => setActiveReportModule((prev) => (prev === 'savings' ? null : 'savings'))}
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'savings'
                                                                ? 'bg-[#B44814] text-white'
                                                                : 'bg-orange-50/90 border border-orange-200 text-orange-950 hover:bg-orange-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate"><span>📊</span> बचत अहवाल</span>
                                                        {activeReportModule === 'savings' ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* 2. FIXED DEPOSIT CARD */}
                                    <div className="backdrop-blur-md bg-white/92 hover:bg-white border border-amber-200/70 hover:border-[#0F766E]/45 rounded-2xl shadow-[0_6px_22px_rgba(124,36,24,0.07)] hover:shadow-[0_12px_28px_rgba(15,118,110,0.14)] flex flex-col justify-between transition-all duration-200 overflow-hidden group">
                                        <div className="p-2.5 border-b border-teal-100/80 bg-gradient-to-b from-[#F0FDFA] to-white/75 border-t-[3px] border-t-[#0F766E]">
                                            <div className="flex justify-between items-center gap-1.5">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0 shadow-xs" style={{ background: 'linear-gradient(135deg, #2DD4BF 0%, #0D9488 55%, #0F766E 100%)' }}>
                                                        <Landmark size={13} />
                                                    </span>
                                                    <span className="text-xs font-extrabold text-[#5A1A14] truncate" title="२. मुदत ठेव (FD)">२. मुदत ठेव (FD)</span>
                                                </div>
                                                <div className="flex items-center gap-1 shrink-0">
                                                    {(fd.lienAccounts || 0) > 0 && (
                                                        <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold" title="तारण (Lien) पावत्या">
                                                            🔒 {fd.lienAccounts}
                                                        </span>
                                                    )}
                                                    <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold ${getStatusBadge(fd.statusColor)}`}>
                                                        {hasFD ? 'सुरू' : 'शून्य'}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">
                                                        पावत्या: <span className="font-bold text-slate-700">{fd.accounts}</span>
                                                        {(fd.closedAccounts || 0) > 0 && <span className="text-[9px] text-slate-400"> (+{fd.closedAccounts} बंद)</span>}
                                                    </div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {fmtMoney(fd.balance)}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(fd.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => onNavigate('fd-account', getUniversalNavParams())}
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-teal-50/90 hover:bg-teal-100 text-teal-900 border-teal-200 hover:border-teal-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasFD ? '+ नवीन FD उघडा' : 'नवे FD उघडा'}</span>
                                                    <ChevronRight size={13} className="text-teal-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {totalFdAccs > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleDrilldown('fd')}
                                                        className={`w-full text-left py-1 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between border cursor-pointer transition-all ${
                                                            activeAccountModule === 'fd'
                                                                ? 'bg-teal-700 text-white border-teal-700'
                                                                : 'bg-teal-50/70 hover:bg-teal-100/80 text-teal-900 border-teal-200'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1 truncate"><List size={11} /> पावत्या पहा ({totalFdAccs})</span>
                                                        {activeAccountModule === 'fd' ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                    </button>
                                                )}

                                                {hasFD && (
                                                    <>
                                                        <button type="button" onClick={() => onNavigate('fd-withdrawal', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-teal-50/60 border border-slate-200/90 hover:border-teal-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-teal-900">मुदतपूर्ती / नूतनीकरण</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-teal-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => handleReportNavigate('fd-reports&reportType=MemberLedger')} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-teal-50/60 border border-slate-200/90 hover:border-teal-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-teal-900">मुदत ठेव खतावणी</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-teal-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasFD && (
                                                <div className="pt-2 mt-auto">
                                                    <button
                                                        type="button"
                                                        onClick={() => setActiveReportModule((prev) => (prev === 'fd' ? null : 'fd'))}
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'fd'
                                                                ? 'bg-teal-600 text-white'
                                                                : 'bg-teal-50/90 border border-teal-200 text-teal-900 hover:bg-teal-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate"><span>📊</span> मुदत ठेव अहवाल</span>
                                                        {activeReportModule === 'fd' ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* 3. RECURRING DEPOSIT CARD */}
                                    <div className="backdrop-blur-md bg-white/92 hover:bg-white border border-amber-200/70 hover:border-[#D97706]/50 rounded-2xl shadow-[0_6px_22px_rgba(124,36,24,0.07)] hover:shadow-[0_12px_28px_rgba(217,119,6,0.15)] flex flex-col justify-between transition-all duration-200 overflow-hidden group">
                                        <div className="p-2.5 border-b border-amber-100/80 bg-gradient-to-b from-[#FFFBEB] to-white/75 border-t-[3px] border-t-[#D97706]">
                                            <div className="flex justify-between items-center gap-1.5">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0 shadow-xs" style={{ background: 'linear-gradient(135deg, #FBBF24 0%, #F59E0B 55%, #D97706 100%)' }}>
                                                        <Clock size={13} />
                                                    </span>
                                                    <span className="text-xs font-extrabold text-[#5A1A14] truncate" title="३. आवर्ती ठेव (RD)">३. आवर्ती ठेव (RD)</span>
                                                </div>
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(rd.statusColor)}`}>
                                                    {hasRD ? 'सुरू' : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">
                                                        खाती: <span className="font-bold text-slate-700">{rd.accounts}</span>
                                                        {(rd.closedAccounts || 0) > 0 && <span className="text-[9px] text-slate-400"> (+{rd.closedAccounts} बंद)</span>}
                                                    </div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {fmtMoney(rd.balance)}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(rd.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => onNavigate('rd-account', getUniversalNavParams())}
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-amber-50/90 hover:bg-amber-100 text-amber-900 border-amber-200 hover:border-amber-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasRD ? '+ नवीन RD उघडा' : 'नवे RD उघडा'}</span>
                                                    <ChevronRight size={13} className="text-amber-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {totalRdAccs > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleDrilldown('rd')}
                                                        className={`w-full text-left py-1 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between border cursor-pointer transition-all ${
                                                            activeAccountModule === 'rd'
                                                                ? 'bg-amber-700 text-white border-amber-700'
                                                                : 'bg-amber-50/75 hover:bg-amber-100/80 text-amber-900 border-amber-200'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1 truncate"><List size={11} /> खाती पहा ({totalRdAccs})</span>
                                                        {activeAccountModule === 'rd' ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                    </button>
                                                )}

                                                {hasRD && (
                                                    <>
                                                        <button type="button" onClick={() => onNavigate('rd-collect', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900">मासिक हप्ता वसुली</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('rd-withdrawal', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900">मुदतपूर्ती प्रक्रिया</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => handleReportNavigate('rd-reports&reportType=defaulters')} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900">थकीत खातेदार यादी</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('rd-khatavani-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900 font-bold text-amber-800">📖 आरडी खतावणी (Ledger)</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasRD && (
                                                <div className="pt-2 mt-auto">
                                                    <button
                                                        type="button"
                                                        onClick={() => setActiveReportModule((prev) => (prev === 'rd' ? null : 'rd'))}
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'rd'
                                                                ? 'bg-amber-600 text-white'
                                                                : 'bg-amber-50/90 border border-amber-200 text-amber-900 hover:bg-amber-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate"><span>📊</span> आरडी अहवाल</span>
                                                        {activeReportModule === 'rd' ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* 4. PIGMY DEPOSIT CARD (Fixed broken report links!) */}
                                    <div className="backdrop-blur-md bg-white/92 hover:bg-white border border-amber-200/70 hover:border-[#16A34A]/50 rounded-2xl shadow-[0_6px_22px_rgba(124,36,24,0.07)] hover:shadow-[0_12px_28px_rgba(22,163,74,0.14)] flex flex-col justify-between transition-all duration-200 overflow-hidden group">
                                        <div className="p-2.5 border-b border-emerald-100/80 bg-gradient-to-b from-[#ECFDF5] to-white/75 border-t-[3px] border-t-[#16A34A]">
                                            <div className="flex justify-between items-center gap-1.5">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0 shadow-xs" style={{ background: 'linear-gradient(135deg, #4ADE80 0%, #22C55E 55%, #15803D 100%)' }}>
                                                        <PiggyBank size={13} />
                                                    </span>
                                                    <span className="text-xs font-extrabold text-[#5A1A14] truncate" title="४. पिग्मी ठेव (Pigmy)">४. पिग्मी ठेव</span>
                                                </div>
                                                <div className="flex items-center gap-1 shrink-0">
                                                    {(pig?.lienAccounts || 0) > 0 && (
                                                        <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold">
                                                            🔒 {pig.lienAccounts}
                                                        </span>
                                                    )}
                                                    <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold ${getStatusBadge(pig?.statusColor || 'Gray')}`}>
                                                        {hasPigmy ? 'सुरू' : 'शून्य'}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">
                                                        खाती: <span className="font-bold text-slate-700">{pig?.accounts || 0}</span>
                                                        {(pig?.closedAccounts || 0) > 0 && <span className="text-[9px] text-slate-400"> (+{pig.closedAccounts} बंद)</span>}
                                                    </div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {fmtMoney(pig?.balance)}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(pig?.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => onNavigate('pigmy-account', getUniversalNavParams())}
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-emerald-50/90 hover:bg-emerald-100 text-emerald-900 border-emerald-200 hover:border-emerald-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasPigmy ? '+ नवीन पिग्मी खाते' : 'नवे पिग्मी खाते उघडा'}</span>
                                                    <ChevronRight size={13} className="text-emerald-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {totalPigmyAccs > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleDrilldown('pigmy')}
                                                        className={`w-full text-left py-1 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between border cursor-pointer transition-all ${
                                                            activeAccountModule === 'pigmy'
                                                                ? 'bg-emerald-700 text-white border-emerald-700'
                                                                : 'bg-emerald-50/75 hover:bg-emerald-100/80 text-emerald-900 border-emerald-200'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1 truncate"><List size={11} /> खाती पहा ({totalPigmyAccs})</span>
                                                        {activeAccountModule === 'pigmy' ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                    </button>
                                                )}

                                                {hasPigmy && (
                                                    <>
                                                        <button type="button" onClick={() => onNavigate('pigmy-collect', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900">पिग्मी जमा वसुली</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('pigmy-closure', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900">पिग्मी खाते बंद</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('pigmy-daybook', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900">एजंट रोख ताळमेळ</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('pigmy-khatavani-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900 font-bold text-emerald-800">📖 पिग्मी खतावणी (Ledger)</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasPigmy && (
                                                <div className="pt-2 mt-auto">
                                                    <button
                                                        type="button"
                                                        onClick={() => setActiveReportModule((prev) => (prev === 'pigmy' ? null : 'pigmy'))}
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'pigmy'
                                                                ? 'bg-emerald-600 text-white'
                                                                : 'bg-emerald-50/90 border border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate"><span>📊</span> पिग्मी अहवाल</span>
                                                        {activeReportModule === 'pigmy' ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* 5. LOAN DEPARTMENT CARD */}
                                    <div className="backdrop-blur-md bg-white/92 hover:bg-white border border-amber-200/70 hover:border-rose-400/55 rounded-2xl shadow-[0_6px_22px_rgba(124,36,24,0.07)] hover:shadow-[0_12px_28px_rgba(190,18,60,0.14)] flex flex-col justify-between transition-all duration-200 overflow-hidden group">
                                        <div className="p-2.5 border-b border-rose-100/80 bg-gradient-to-b from-[#FFF1F2] to-white/75 border-t-[3px] border-t-rose-600">
                                            <div className="flex justify-between items-center gap-1.5">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0 shadow-xs" style={{ background: 'linear-gradient(135deg, #FB7185 0%, #E11D48 55%, #BE123C 100%)' }}>
                                                        <Scale size={13} />
                                                    </span>
                                                    <span className="text-xs font-extrabold text-[#5A1A14] truncate" title="५. कर्ज विभाग (Loans)">५. कर्ज विभाग</span>
                                                </div>
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(ln.statusColor)}`}>
                                                    {(ln.npaAccounts || 0) > 0 ? 'NPA' : hasLoans ? (ln.statusColor === 'Red' ? 'थकीत' : 'सुरू') : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">
                                                        खाती: <span className="font-bold text-slate-700">{ln.accounts}</span>
                                                        {(ln.closedAccounts || 0) > 0 && <span className="text-[9px] text-slate-400"> (+{ln.closedAccounts} बंद)</span>}
                                                    </div>
                                                    <div className="text-sm font-black text-rose-600 leading-none mt-1">₹ {fmtMoney(ln.balance)}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(ln.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => onNavigate('loan-process', getUniversalNavParams({ subTab: 1 }))}
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-rose-50/90 hover:bg-rose-100 text-rose-900 border-rose-200 hover:border-rose-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasLoans ? '+ नवीन कर्ज मागणी' : 'कर्ज मागणी नोंदणी'}</span>
                                                    <ChevronRight size={13} className="text-rose-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {totalLoanAccs > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleDrilldown('loans')}
                                                        className={`w-full text-left py-1 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between border cursor-pointer transition-all ${
                                                            activeAccountModule === 'loans'
                                                                ? 'bg-rose-700 text-white border-rose-700'
                                                                : 'bg-rose-50/75 hover:bg-rose-100/80 text-rose-900 border-rose-200'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1 truncate"><List size={11} /> कर्जे पहा ({totalLoanAccs})</span>
                                                        {activeAccountModule === 'loans' ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                    </button>
                                                )}

                                                {hasLoans && (
                                                    <>
                                                        <button type="button" onClick={() => onNavigate('loan-process', getUniversalNavParams({ subTab: 2 }))} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">कर्ज मंजुरी व वितरण</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('loan-collection', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">कर्ज हप्ता वसुली</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('loan-ledger-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">कर्ज खाते स्टेटमेंट</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('loan-overdue-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">थकीत वसुली नोंदणी</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('loan-process', getUniversalNavParams({ subTab: 4 }))} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">कर्ज हप्ता तक्ता</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasLoans && (
                                                <div className="pt-2 mt-auto">
                                                    <button
                                                        type="button"
                                                        onClick={() => setActiveReportModule((prev) => (prev === 'loans' ? null : 'loans'))}
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'loans'
                                                                ? 'bg-rose-600 text-white'
                                                                : 'bg-rose-50/90 border border-rose-200 text-rose-800 hover:bg-rose-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate"><span>📊</span> कर्ज अहवाल</span>
                                                        {activeReportModule === 'loans' ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* 6. SHARE CAPITAL CARD (Real TotalShareCount + Dividend Payable!) */}
                                    <div className="backdrop-blur-md bg-white/92 hover:bg-white border border-amber-200/70 hover:border-[#9333EA]/45 rounded-2xl shadow-[0_6px_22px_rgba(124,36,24,0.07)] hover:shadow-[0_12px_28px_rgba(147,51,234,0.14)] flex flex-col justify-between transition-all duration-200 overflow-hidden group">
                                        <div className="p-2.5 border-b border-purple-100/80 bg-gradient-to-b from-[#FAF5FF] to-white/75 border-t-[3px] border-t-[#9333EA]">
                                            <div className="flex justify-between items-center gap-1.5">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0 shadow-xs" style={{ background: 'linear-gradient(135deg, #C084FC 0%, #9333EA 55%, #6B21A8 100%)' }}>
                                                        <Coins size={13} />
                                                    </span>
                                                    <span className="text-xs font-extrabold text-[#5A1A14] truncate" title="६. भाग भांडवल (Shares)">६. भाग भांडवल</span>
                                                </div>
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(sh.statusColor)}`}>
                                                    {hasShares ? 'सुरू' : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">
                                                        देणे लाभांश: <span className="font-bold text-amber-700 font-mono">₹ {fmtMoney(sh.dividendPayable)}</span>
                                                    </div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {fmtMoney(sh.balance)}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">शेअर्स संख्या</div>
                                                    <div className="text-[11px] font-black text-purple-800 leading-none mt-1 font-mono">
                                                        {sh.shareCount ?? 0}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => onNavigate('share-master', getUniversalNavParams())}
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-purple-50/90 hover:bg-purple-100 text-purple-900 border-purple-200 hover:border-purple-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasShares ? '+ नवीन शेअर्स खरेदी' : 'शेअर्स खरेदी व वाटप'}</span>
                                                    <ChevronRight size={13} className="text-purple-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {totalShareAccs > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleDrilldown('shares')}
                                                        className={`w-full text-left py-1 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between border cursor-pointer transition-all ${
                                                            activeAccountModule === 'shares'
                                                                ? 'bg-purple-700 text-white border-purple-700'
                                                                : 'bg-purple-50/75 hover:bg-purple-100/80 text-purple-900 border-purple-200'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1 truncate"><List size={11} /> खाते तपशील ({totalShareAccs})</span>
                                                        {activeAccountModule === 'shares' ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                                    </button>
                                                )}

                                                {hasShares && (
                                                    <>
                                                        <button type="button" onClick={() => onNavigate('share-withdrawal', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-purple-50/60 border border-slate-200/90 hover:border-purple-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-purple-900">भाग हस्तांतरण व परतावा</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-purple-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('shares-khatavani-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-purple-50/60 border border-slate-200/90 hover:border-purple-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-purple-900">भाग खाते खतावणी</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-purple-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('sabhasad-labhansh-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-purple-50/60 border border-slate-200/90 hover:border-purple-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-purple-900">लाभांश यादी (Dividend)</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-purple-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button type="button" onClick={() => onNavigate('i-namuna-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-purple-50/60 border border-slate-200/90 hover:border-purple-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-purple-900">आय नमुना शेअर नोंदवही</span>
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-purple-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasShares && (
                                                <div className="pt-2 mt-auto">
                                                    <button
                                                        type="button"
                                                        onClick={() => setActiveReportModule((prev) => (prev === 'shares' ? null : 'shares'))}
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'shares'
                                                                ? 'bg-purple-600 text-white'
                                                                : 'bg-purple-50/90 border border-purple-200 text-purple-900 hover:bg-purple-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate"><span>📊</span> शेअर्स अहवाल</span>
                                                        {activeReportModule === 'shares' ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* ================================================================
                            ACCOUNT-LEVEL DRILLDOWN PANEL (खाती पहा ▾)
                           ================================================================ */}
                        {activeAccountModule && (
                            <div className={`bg-white/95 backdrop-blur-md border-2 ${drilldownModuleMeta[activeAccountModule].border} rounded-2xl shadow-[0_10px_30px_rgba(124,36,24,0.10)] overflow-hidden`}>
                                <div className={`${drilldownModuleMeta[activeAccountModule].headerBg} border-b border-amber-200/80 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2`}>
                                    <div className="flex items-center gap-2">
                                        <List className={`w-4 h-4 ${drilldownModuleMeta[activeAccountModule].accentText}`} />
                                        <h4 className={`text-xs font-extrabold ${drilldownModuleMeta[activeAccountModule].accentText}`}>
                                            {drilldownModuleMeta[activeAccountModule].title}
                                        </h4>
                                        <span className="text-[10px] bg-white font-bold px-2 py-0.5 rounded-full border border-amber-200 text-[#7C2418]">
                                            दाखवत आहे: {activeAccountRows.length} / {activeAccountAllCount}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#5A1A14] cursor-pointer bg-white/85 px-2.5 py-0.5 rounded-full border border-amber-200">
                                            <input
                                                type="checkbox"
                                                checked={showClosedAccounts}
                                                onChange={(e) => setShowClosedAccounts(e.target.checked)}
                                                className="accent-[#9A3412] cursor-pointer"
                                            />
                                            <span>बंद खाती पहा</span>
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => setActiveAccountModule(null)}
                                            className="px-2 py-0.5 rounded-lg hover:bg-amber-100/80 text-[#7C2418] text-[11px] font-bold cursor-pointer"
                                        >
                                            ✕ बंद करा
                                        </button>
                                    </div>
                                </div>

                                <div className="overflow-x-auto max-h-72 overflow-y-auto">
                                    {activeAccountRows.length === 0 ? (
                                        <div className="p-6 text-center text-xs text-slate-500 font-semibold">
                                            सक्रिय खाती उपलब्ध नाहीत. {activeAccountAllCount > 0 ? 'बंद खाती पाहण्यासाठी वरील "बंद खाती पहा" चेकबॉक्स निवडा.' : ''}
                                        </div>
                                    ) : (
                                        <table className="w-full text-[11px] text-left border-collapse whitespace-nowrap leading-tight">
                                            <thead className="bg-[#5A1A14] text-amber-50 font-bold text-[10.5px] sticky top-0 z-10">
                                                <tr>
                                                    <th className="py-1.5 px-2 text-center w-9 border-r border-white/10">#</th>
                                                    <th className="py-1.5 px-2 border-r border-white/10">खाते / पावती क्र.</th>
                                                    <th className="py-1.5 px-2 border-r border-white/10">जुना क्र.</th>
                                                    <th className="py-1.5 px-2 border-r border-white/10">योजना / प्रकार</th>
                                                    <th className="py-1.5 px-2 text-right border-r border-white/10">शिल्लक / मुद्दल (₹)</th>
                                                    <th className="py-1.5 px-2 text-right border-r border-white/10">{drilldownModuleMeta[activeAccountModule].secondaryCol}</th>
                                                    <th className="py-1.5 px-2 text-center border-r border-white/10">दर %</th>
                                                    <th className="py-1.5 px-2 text-center border-r border-white/10">सुरुवात / मुदतपूर्ती</th>
                                                    <th className="py-1.5 px-2 text-center border-r border-white/10">स्थिती / संकेत</th>
                                                    <th className="py-1.5 px-2 text-center sticky right-0 bg-[#5A1A14]">कृती</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-amber-100/80">
                                                {activeAccountRows.map((row, idx) => (
                                                    <tr key={`${row.accountId}-${idx}`} className={`h-[30px] ${idx % 2 === 0 ? 'bg-white' : 'bg-[#FFFBF7]'} hover:bg-amber-50/70`}>
                                                        <td className="py-1 px-2 text-center font-bold text-[#8C5E4F] border-r border-amber-100/70">{idx + 1}</td>
                                                        <td className="py-1 px-2 font-mono font-bold text-[#5A1A14] border-r border-amber-100/70">{row.accountNo || '-'}</td>
                                                        <td className="py-1 px-2 font-mono text-slate-600 border-r border-amber-100/70">{row.legacyNo || '-'}</td>
                                                        <td className="py-1 px-2 font-semibold text-slate-700 border-r border-amber-100/70">
                                                            {row.schemeOrType || '-'}
                                                            {row.extraInfo && <span className="ml-1.5 text-[10px] text-[#9A3412] font-bold">({row.extraInfo})</span>}
                                                        </td>
                                                        <td className="py-1 px-2 text-right font-mono font-black text-emerald-800 border-r border-amber-100/70">₹ {fmtMoney(row.balance)}</td>
                                                        <td className="py-1 px-2 text-right font-mono font-semibold text-slate-700 border-r border-amber-100/70">
                                                            {row.secondaryAmount != null ? `₹ ${fmtMoney(row.secondaryAmount)}` : (row.lienRefNo || '-')}
                                                        </td>
                                                        <td className="py-1 px-2 text-center font-mono text-slate-700 border-r border-amber-100/70">
                                                            {row.interestRate != null && row.interestRate > 0 ? `${row.interestRate}%` : '-'}
                                                        </td>
                                                        <td className="py-1 px-2 text-center font-mono text-slate-600 border-r border-amber-100/70">
                                                            {formatDate(row.openingDate)} {row.maturityDate ? `➔ ${formatDate(row.maturityDate)}` : ''}
                                                        </td>
                                                        <td className="py-1 px-2 text-center border-r border-amber-100/70">
                                                            <div className="inline-flex items-center gap-1">
                                                                <span className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-bold border ${
                                                                    row.isOverdue || (row.npaClass && row.npaClass !== 'Standard')
                                                                        ? 'bg-rose-50 text-rose-700 border-rose-300'
                                                                        : row.isActive
                                                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                                        : 'bg-slate-100 text-slate-600 border-slate-200'
                                                                }`}>
                                                                    {row.npaClass && row.npaClass !== 'Standard' ? row.npaClass : row.isOverdue ? 'थकीत' : row.status}
                                                                </span>
                                                                {row.isLienMarked && (
                                                                    <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-100 text-amber-900 border border-amber-300" title={row.lienRefNo || 'तारण'}>
                                                                        🔒 तारण
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>
                                                        <td className={`py-0.5 px-2 text-center sticky right-0 ${idx % 2 === 0 ? 'bg-white' : 'bg-[#FFFBF7]'}`}>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDrilldownRowAction(activeAccountModule, row)}
                                                                className="px-2 py-0.5 rounded bg-[#B44814] hover:bg-[#7C2418] text-white text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                                                            >
                                                                <span>उघडा</span>
                                                                <ArrowUpRight className="w-3 h-3" />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* ================================================================
                            GUARANTOR LIABILITY & LOCKER PANEL
                           ================================================================ */}
                        {showRiskLockerPanel && hasRiskOrLocker && (
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                {/* Guarantor Liability Card */}
                                <div className="bg-white/95 rounded-2xl border border-rose-200/90 shadow-sm overflow-hidden">
                                    <div className="px-3.5 py-2 bg-rose-50/90 border-b border-rose-200 flex items-center justify-between">
                                        <div className="flex items-center gap-2">
                                            <ShieldAlert className="w-4 h-4 text-rose-700" />
                                            <h4 className="text-xs font-extrabold text-rose-900">
                                                जामीनदार जबाबदारी (Guarantor Liability — {guarantorLoans.length})
                                            </h4>
                                        </div>
                                        <span className="text-[10.5px] font-black text-rose-800 font-mono">
                                            एकूण जोखीम: ₹ {fmtMoney(data.balances?.guarantorExposure)}
                                        </span>
                                    </div>
                                    <div className="overflow-x-auto max-h-60 overflow-y-auto">
                                        {guarantorLoans.length === 0 ? (
                                            <div className="p-5 text-center text-xs text-slate-500">हा खातेदार कोणत्याही सक्रिय कर्जासाठी जामीनदार नाही.</div>
                                        ) : (
                                            <table className="w-full text-[11px] text-left border-collapse whitespace-nowrap">
                                                <thead className="bg-[#5A1A14] text-amber-50 font-bold text-[10px] sticky top-0">
                                                    <tr>
                                                        <th className="py-1.5 px-2">कर्ज क्र.</th>
                                                        <th className="py-1.5 px-2">मूळ कर्जदार</th>
                                                        <th className="py-1.5 px-2">प्रकार / भूमिका</th>
                                                        <th className="py-1.5 px-2 text-right">येणे बाकी (₹)</th>
                                                        <th className="py-1.5 px-2 text-center">स्थिती</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-amber-100">
                                                    {guarantorLoans.map((g) => (
                                                        <tr key={g.loanAccountId} className="h-[29px] hover:bg-rose-50/40">
                                                            <td className="py-1 px-2 font-mono font-bold text-[#5A1A14]">{g.loanAccountNo}</td>
                                                            <td className="py-1 px-2">
                                                                {g.borrowerCustomerId ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setSelectedCustomerId(String(g.borrowerCustomerId))}
                                                                        className="font-bold text-[#9A3412] hover:underline cursor-pointer"
                                                                        title="या कर्जदाराचे ३६०° पहा"
                                                                    >
                                                                        {g.borrowerName}
                                                                    </button>
                                                                ) : (
                                                                    <span className="font-bold text-slate-800">{g.borrowerName}</span>
                                                                )}
                                                            </td>
                                                            <td className="py-1 px-2 text-slate-600">{g.loanType} • {g.guarantorRole}</td>
                                                            <td className="py-1 px-2 text-right font-mono font-black text-rose-700">₹ {fmtMoney(g.outstandingAmount)}</td>
                                                            <td className="py-1 px-2 text-center">
                                                                <span className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-bold border ${g.isOverdue ? 'bg-rose-100 text-rose-800 border-rose-300' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                                                                    {g.npaClass && g.npaClass !== 'Standard' ? g.npaClass : g.isOverdue ? 'थकीत!' : 'नियमित'}
                                                                </span>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        )}
                                    </div>
                                </div>

                                {/* Locker Summary Card */}
                                <div className="bg-white/95 rounded-2xl border border-amber-200/90 shadow-sm overflow-hidden">
                                    <div className="px-3.5 py-2 bg-amber-50/90 border-b border-amber-200 flex items-center justify-between">
                                        <div className="flex items-center gap-2">
                                            <Lock className="w-4 h-4 text-[#9A3412]" />
                                            <h4 className="text-xs font-extrabold text-[#5A1A14]">
                                                लॉकर तपशील (Active Lockers — {lockers.length})
                                            </h4>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setShowRiskLockerPanel(false)}
                                            className="text-[11px] font-bold text-[#9A3412] hover:text-[#5A1A14] cursor-pointer"
                                        >
                                            ✕ लपवा
                                        </button>
                                    </div>
                                    <div className="overflow-x-auto max-h-60 overflow-y-auto">
                                        {lockers.length === 0 ? (
                                            <div className="p-5 text-center text-xs text-slate-500">या खातेदाराकडे सध्या कोणतेही सक्रिय लॉकर नाही.</div>
                                        ) : (
                                            <table className="w-full text-[11px] text-left border-collapse whitespace-nowrap">
                                                <thead className="bg-[#5A1A14] text-amber-50 font-bold text-[10px] sticky top-0">
                                                    <tr>
                                                        <th className="py-1.5 px-2">लॉकर खाते क्र.</th>
                                                        <th className="py-1.5 px-2">लॉकर नं.</th>
                                                        <th className="py-1.5 px-2 text-center">भाडे मुदत</th>
                                                        <th className="py-1.5 px-2 text-right">वार्षिक भाडे</th>
                                                        <th className="py-1.5 px-2 text-center">कृती</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-amber-100">
                                                    {lockers.map((lk) => (
                                                        <tr key={lk.allotmentId} className="h-[29px] hover:bg-amber-50/50">
                                                            <td className="py-1 px-2 font-mono font-bold text-[#5A1A14]">{lk.lockerAccountNo}</td>
                                                            <td className="py-1 px-2 font-bold text-slate-700">{lk.lockerNo || '-'}</td>
                                                            <td className="py-1 px-2 text-center font-mono">
                                                                <span className={lk.isRentDue ? 'text-rose-700 font-bold' : 'text-slate-700'}>
                                                                    {formatDate(lk.expiryDate)}
                                                                </span>
                                                            </td>
                                                            <td className="py-1 px-2 text-right font-mono font-bold text-emerald-700">₹ {fmtMoney(lk.annualRent)}</td>
                                                            <td className="py-1 px-2 text-center">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => onNavigate('locker-rent-renewal', getUniversalNavParams({ allotmentId: lk.allotmentId }))}
                                                                    className="px-2 py-0.5 rounded bg-[#B44814] hover:bg-[#7C2418] text-white text-[10px] font-bold cursor-pointer"
                                                                >
                                                                    भाडे / पहा ➔
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Collapsible Module Reports Drawer */}
                        {activeReportModule && moduleReportsConfig[activeReportModule] && (() => {
                            const cfg = moduleReportsConfig[activeReportModule];
                            return (
                                <div className={`bg-white/95 backdrop-blur-md border-2 ${cfg.borderColor} rounded-2xl shadow-[0_10px_30px_rgba(124,36,24,0.10)] overflow-hidden`}>
                                    <div className={`${cfg.headerBg} border-b ${cfg.headerBorder} px-3 py-1.5 flex items-center justify-between`}>
                                        <div className="flex items-center gap-2">
                                            <FolderClosed className={`w-3.5 h-3.5 ${cfg.iconColor}`} />
                                            <h4 className={`text-xs font-bold ${cfg.headerText} tracking-tight`}>{cfg.title}</h4>
                                            <span className="text-[9.5px] bg-white/90 font-bold px-2 py-0.5 rounded-full border border-gray-300 shadow-2xs">{cfg.countLabel}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setActiveReportModule(null)}
                                            className={`${cfg.headerText} ${cfg.closeBtnHover} px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer`}
                                        >
                                            ✕ बंद करा
                                        </button>
                                    </div>
                                    <div className={`p-2.5 ${cfg.containerBg}`}>
                                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                            {cfg.reports.map((rpt) => (
                                                <button
                                                    key={rpt.id}
                                                    type="button"
                                                    onClick={() => handleReportNavigate(rpt.id)}
                                                    className={`bg-white border border-gray-200 ${cfg.hoverBorder} ${cfg.hoverBg} py-1.5 px-2.5 rounded-md shadow-2xs flex items-center gap-2 text-left text-[11px] font-semibold text-gray-800 ${cfg.hoverText} transition-all cursor-pointer group active:scale-[0.99]`}
                                                >
                                                    <FileText className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                                                    <span className="flex-1 truncate">{rpt.name}</span>
                                                    <ChevronRight className="w-3 h-3 text-gray-300 group-hover:translate-x-0.5 transition-all shrink-0" />
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Recent Transactions Accordion Tray (Lazy On-Demand Across All 6 Modules + Filter Chips + dd/MM/yyyy!) */}
                        {showTransactions && (
                            <div className="backdrop-blur-xl bg-white/92 border border-amber-200/80 rounded-2xl shadow-[0_10px_30px_rgba(124,36,24,0.09)] overflow-hidden">
                                <div className="bg-gradient-to-r from-[#FDF2EE] via-[#FFFBF7] to-[#FEF3E2] border-b border-amber-200/80 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                        <History className="w-4 h-4 text-[#B44814]" />
                                        <span className="text-xs md:text-sm font-extrabold text-[#5A1A14]">
                                            {txLoading
                                                ? 'अलिकडील व्यवहार लोड होत आहेत...'
                                                : `अलिकडील व्यवहार इतिहास (Top ${filteredRecentTxs.length})`}
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1">
                                        {[
                                            { key: 'ALL', label: 'सर्व' },
                                            { key: 'savings', label: 'बचत' },
                                            { key: 'fd', label: 'FD' },
                                            { key: 'rd', label: 'RD' },
                                            { key: 'pigmy', label: 'पिग्मी' },
                                            { key: 'loans', label: 'कर्ज' },
                                            { key: 'shares', label: 'शेअर्स' },
                                        ].map((f) => (
                                            <button
                                                key={f.key}
                                                type="button"
                                                onClick={() => setTxModuleFilter(f.key as any)}
                                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer transition-all ${
                                                    txModuleFilter === f.key
                                                        ? 'bg-[#7C2418] text-white border-[#7C2418]'
                                                        : 'bg-white text-[#6E493C] border-amber-200 hover:bg-amber-50'
                                                }`}
                                            >
                                                {f.label}
                                            </button>
                                        ))}
                                        <button
                                            type="button"
                                            onClick={() => setShowTransactions(false)}
                                            className="ml-1 text-xs text-[#9A3412] hover:text-[#5A1A14] font-bold px-2 py-0.5 rounded-lg hover:bg-white/75 cursor-pointer"
                                        >
                                            ✕ लपवा
                                        </button>
                                    </div>
                                </div>
                                <div className="overflow-x-auto max-h-80 overflow-y-auto">
                                    {txLoading && filteredRecentTxs.length === 0 ? (
                                        <div className="p-6 text-center text-xs text-[#5A1A14] font-semibold flex items-center justify-center gap-2">
                                            <RefreshCw className="w-4 h-4 animate-spin text-[#B44814]" />
                                            <span>अलिकडील व्यवहार लोड होत आहेत...</span>
                                        </div>
                                    ) : (
                                        <table className="w-full text-[11px] text-left border-collapse whitespace-nowrap">
                                            <thead className="bg-[#5A1A14] text-amber-50 font-bold sticky top-0 z-10 text-[10.5px]">
                                                <tr>
                                                    <th className="py-1.5 px-2.5">दिनांक व वेळ</th>
                                                    <th className="py-1.5 px-2.5">विभाग</th>
                                                    <th className="py-1.5 px-2.5">खाते क्र.</th>
                                                    <th className="py-1.5 px-2.5">व्यवहार प्रकार</th>
                                                    <th className="py-1.5 px-2.5 text-right">रक्कम (₹)</th>
                                                    <th className="py-1.5 px-2.5">व्हाउचर / पावती क्र.</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-amber-100/80">
                                                {filteredRecentTxs.length === 0 ? (
                                                    <tr>
                                                        <td colSpan={6} className="p-6 text-center text-slate-500">निवडलेल्या विभागाचे अलिकडील व्यवहार नाहीत.</td>
                                                    </tr>
                                                ) : (
                                                    filteredRecentTxs.map((tx, idx) => {
                                                        const isCredit =
                                                            typeof tx.isCredit === 'boolean'
                                                                ? tx.isCredit
                                                                : tx.transactionType.includes('जमा') || tx.transactionType.includes('Deposit') || tx.transactionType.includes('Collection');
                                                        return (
                                                            <tr key={idx} className={`h-[29px] ${idx % 2 === 0 ? 'bg-white' : 'bg-[#FFFBF7]'} hover:bg-amber-50/50 transition-colors`}>
                                                                <td className="py-1 px-2.5 text-slate-600 font-mono">{formatDateTime(tx.date)}</td>
                                                                <td className="py-1 px-2.5 font-semibold text-slate-700">{tx.module}</td>
                                                                <td className="py-1 px-2.5 font-mono text-[#7C2418] font-semibold">{tx.accountNo || '-'}</td>
                                                                <td className="py-1 px-2.5">
                                                                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold text-[10px] border ${
                                                                        isCredit ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'
                                                                    }`}>
                                                                        {isCredit ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />}
                                                                        {tx.transactionType}
                                                                    </span>
                                                                </td>
                                                                <td className={`py-1 px-2.5 text-right font-bold font-mono ${isCredit ? 'text-emerald-700' : 'text-rose-700'}`}>
                                                                    {isCredit ? '+' : '-'} ₹ {fmtMoney(tx.amount)}
                                                                </td>
                                                                <td className="py-1 px-2.5 font-mono text-slate-600">{tx.voucherNo}</td>
                                                            </tr>
                                                        );
                                                    })
                                                )}
                                            </tbody>
                                        </table>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Photo Zoom Lightbox Modal */}
                {photoZoomOpen && data?.memberInfo?.photoPath && (
                    <div
                        className="fixed inset-0 z-[80] bg-stone-950/75 backdrop-blur-xs flex items-center justify-center p-4"
                        onClick={() => setPhotoZoomOpen(false)}
                    >
                        <div className="bg-white rounded-2xl p-3 max-w-sm w-full shadow-2xl border border-amber-300" onClick={(e) => e.stopPropagation()}>
                            <div className="flex justify-between items-center mb-2 pb-1.5 border-b border-amber-100">
                                <span className="text-xs font-extrabold text-[#5A1A14]">
                                    {data.memberInfo.firstName} {data.memberInfo.lastName} ({data.memberInfo.cifNo})
                                </span>
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setPhotoZoomOpen(false);
                                            triggerPrintView('kyc', 'photo');
                                        }}
                                        className="px-2 py-1 rounded-lg bg-[#7C2418] text-white text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                                    >
                                        <Printer className="w-3 h-3" />
                                        <span>प्रिंट</span>
                                    </button>
                                    <button type="button" onClick={() => setPhotoZoomOpen(false)} className="p-1 rounded-lg hover:bg-amber-50 text-[#7C2418] cursor-pointer">
                                        <X className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                            <img src={resolveKycDocUrl(data.memberInfo.photoPath)} alt="Customer Photo" className="w-full max-h-[65vh] object-contain rounded-xl bg-slate-50" />
                        </div>
                    </div>
                )}

                {/* KYC Document Full Zoom & Print Lightbox Modal */}
                {kycZoomDoc && (
                    <div
                        className="fixed inset-0 z-[85] bg-stone-950/80 backdrop-blur-xs flex items-center justify-center p-4"
                        onClick={() => setKycZoomDoc(null)}
                    >
                        <div className="bg-white rounded-2xl p-3.5 max-w-2xl w-full shadow-2xl border border-amber-300" onClick={(e) => e.stopPropagation()}>
                            <div className="flex justify-between items-center mb-2.5 pb-2 border-b border-amber-100 gap-2">
                                <div className="min-w-0">
                                    <div className="text-xs sm:text-sm font-extrabold text-[#5A1A14] truncate">{kycZoomDoc.title}</div>
                                    {kycZoomDoc.subtitle && (
                                        <div className="text-[10.5px] font-mono text-[#7A5243] truncate">{kycZoomDoc.subtitle}</div>
                                    )}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const k = kycZoomDoc.key;
                                            setKycZoomDoc(null);
                                            triggerPrintView('kyc', k);
                                        }}
                                        className="px-3 py-1.5 rounded-xl bg-[#7C2418] hover:bg-[#5A1A14] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <Printer className="w-3.5 h-3.5" />
                                        <span>प्रिंट काढा</span>
                                    </button>
                                    <button type="button" onClick={() => setKycZoomDoc(null)} className="p-1.5 rounded-lg hover:bg-amber-50 text-[#7C2418] cursor-pointer">
                                        <X className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                            <div className="bg-slate-50 rounded-xl p-2 flex items-center justify-center max-h-[72vh] overflow-auto">
                                <img src={kycZoomDoc.url} alt={kycZoomDoc.title} className="max-w-full max-h-[68vh] object-contain rounded-lg" />
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* ================================================================
                A4 PRINTABLE VIEW — SWITCHES CLEANLY BETWEEN KYC SHEET & 360° PORTFOLIO
               ================================================================ */}
            {data && printMode === 'kyc' && (
                <div className="hidden print-only-360 bg-white text-black font-sans text-[11px] leading-snug">
                    <div className="border-2 border-black p-3 text-center mb-3">
                        <div className="flex justify-between text-[10px] font-bold border-b border-gray-400 pb-1 mb-1">
                            <span>रजि. नं.: {sansthaInfo?.registrationNo || '-'}</span>
                            <span>शाखा: {data.memberInfo.branchName}</span>
                            <span>प्रिंट दिनांक: {formatDate(selectedAsOfDate)}</span>
                        </div>
                        <h1 className="text-base font-extrabold uppercase">{sansthaInfo?.sansthaName || 'सहकारी पतसंस्था मर्यादित'}</h1>
                        <p className="text-[10px]">{sansthaInfo?.address || ''}</p>
                        <div className="mt-1.5 inline-block border border-black px-4 py-0.5 font-extrabold text-xs">
                            खातेदार KYC कागदपत्रे प्रमाणित प्रत (Customer KYC Document Sheet)
                        </div>
                    </div>

                    {/* Customer KYC Identity Table */}
                    <table className="w-full border-collapse border border-black mb-3 text-[10.5px]">
                        <tbody>
                            <tr>
                                <td className="border border-black p-1.5 font-bold bg-gray-100 w-32">खातेदाराचे पूर्ण नाव</td>
                                <td className="border border-black p-1.5 font-extrabold">
                                    {data.memberInfo.firstName} {data.memberInfo.middleName || ''} {data.memberInfo.lastName}
                                </td>
                                <td className="border border-black p-1.5 font-bold bg-gray-100 w-28">CIF / सभासद क्र.</td>
                                <td className="border border-black p-1.5 font-mono">
                                    {data.memberInfo.cifNo || '-'} {data.memberInfo.memberCode ? `/ ${data.memberInfo.memberCode}` : ''}
                                </td>
                            </tr>
                            <tr>
                                <td className="border border-black p-1.5 font-bold bg-gray-100">आधार क्रमांक</td>
                                <td className="border border-black p-1.5 font-mono">{data.memberInfo.aadhaarNo || '-'}</td>
                                <td className="border border-black p-1.5 font-bold bg-gray-100">पॅन (PAN) क्रमांक</td>
                                <td className="border border-black p-1.5 font-mono">{data.memberInfo.panNo || '-'}</td>
                            </tr>
                            <tr>
                                <td className="border border-black p-1.5 font-bold bg-gray-100">मोबाईल / जुना क्र.</td>
                                <td className="border border-black p-1.5 font-mono">
                                    {data.memberInfo.mobileNo || '-'} • {data.memberInfo.legacyCustomerNo || data.memberInfo.oldMemberCode || '-'}
                                </td>
                                <td className="border border-black p-1.5 font-bold bg-gray-100">पत्ता / गाव</td>
                                <td className="border border-black p-1.5">{data.memberInfo.address || addressSummary}</td>
                            </tr>
                        </tbody>
                    </table>

                    {/* KYC Documents Print Grid (1-up centered for single doc, 2x2 for multi-doc) */}
                    <div className={`grid gap-3 ${printableKycDocs.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
                        {printableKycDocs.map((doc) => (
                            <div
                                key={`print-kyc-${doc.key}`}
                                className="border-2 border-black rounded p-2.5 flex flex-col justify-between break-inside-avoid"
                            >
                                <div className="border-b border-black pb-1 mb-2 flex items-center justify-between">
                                    <span className="font-extrabold text-xs">{doc.title} ({doc.engTitle})</span>
                                    <span className="font-mono text-[10px] font-bold">{doc.subtitle}</span>
                                </div>
                                <div className={`flex items-center justify-center bg-white ${printableKycDocs.length === 1 ? 'h-[420px]' : 'h-[245px]'}`}>
                                    {isPdfDocUrl(doc.url) ? (
                                        <div className="text-center text-xs font-bold border border-dashed border-black p-6">
                                            PDF डॉक्युमेंट अपलोड केले आहे — कृपया थेट PDF फाईलमधून प्रिंट काढा.
                                        </div>
                                    ) : (
                                        <img
                                            src={doc.url}
                                            alt={doc.title}
                                            className="max-h-full max-w-full object-contain"
                                        />
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className="mt-10 pt-4 flex justify-between text-[10.5px] font-bold">
                        <div>खातेदार स्वाक्षरी</div>
                        <div>तपासणी लिपिक</div>
                        <div>शाखा व्यवस्थापक / सचिव (सही व शिक्का)</div>
                    </div>
                </div>
            )}

            {isStatementPreviewOpen && data && printMode === 'portfolio' && (
                <div className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur-md px-3.5 py-2 rounded-sm border border-amber-300 border-b-2 border-b-[#B44814] shadow-sm mb-3 flex flex-wrap items-center justify-between gap-2 max-w-[210mm] w-full mx-auto">
                    <div className="flex items-center gap-2.5 flex-wrap">
                        <button
                            type="button"
                            onClick={() => setIsStatementPreviewOpen(false)}
                            className="px-3 py-1 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 font-bold rounded-sm text-[11px] flex items-center gap-1.5 cursor-pointer h-[30px]"
                        >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            <span>३६०° प्रोफाइलवर परत जा</span>
                        </button>
                        <div className="text-xs font-extrabold text-[#4A1410]">
                            प्रिंट प्रिव्ह्यू — ३६०° स्टेटमेंट: {data.memberInfo.firstName} {data.memberInfo.lastName}{' '}
                            <span className="font-mono text-[#9A3412] font-bold">({formatDate(selectedAsOfDate)})</span>
                        </div>
                    </div>

                    <div className="flex items-center gap-2.5 flex-wrap">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none px-2.5 py-1 rounded-sm bg-[#FFF8F1] border border-amber-200 text-[11px] font-bold text-[#5A1A14]">
                            <input
                                type="checkbox"
                                checked={includeClosedInStatement}
                                onChange={(e) => setIncludeClosedInStatement(e.target.checked)}
                                className="h-3.5 w-3.5 rounded border-amber-300 text-[#B44814] focus:ring-[#B44814] cursor-pointer"
                            />
                            <span>बंद खाती समाविष्ट करा</span>
                        </label>

                        <button
                            type="button"
                            onClick={handleDirectStatementPrint}
                            className="px-3.5 py-1 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-xs cursor-pointer h-[30px]"
                            title="प्रिंटरवर छापा किंवा PDF म्हणून सेव्ह करा"
                        >
                            <Printer className="w-3.5 h-3.5" />
                            <span>प्रिंट काढा / PDF</span>
                        </button>
                    </div>
                </div>
            )}

            {data && printMode === 'portfolio' && (
                <div
                    className={`${
                        isStatementPreviewOpen
                            ? 'block relative z-10 mx-auto w-full max-w-[210mm] bg-white border border-slate-300 shadow-[0_6px_24px_rgba(15,23,42,0.12)] p-6 mb-8 print:shadow-none print:border-0 print:p-0 print:m-0 print:max-w-none'
                            : 'hidden'
                    } print-only-360 bg-white text-black font-sans text-[11px] leading-snug`}
                >
                    <div className="border-2 border-black p-3 text-center mb-3">
                        <div className="flex justify-between text-[10px] font-bold border-b border-gray-400 pb-1 mb-1">
                            <span>रजि. नं.: {sansthaInfo?.registrationNo || '-'}</span>
                            <span>शाखा: {data.memberInfo.branchName}</span>
                            <span>दिनांक: {formatDate(selectedAsOfDate)}</span>
                        </div>
                        <h1 className="text-base font-extrabold uppercase">{sansthaInfo?.sansthaName || 'सहकारी पतसंस्था मर्यादित'}</h1>
                        <p className="text-[10px]">{sansthaInfo?.address || ''}</p>
                        <div className="mt-1.5 inline-block border border-black px-4 py-0.5 font-extrabold text-xs">
                            खातेदार ३६०° एकत्रित पोर्टफोलिओ विवरणपत्रक (Consolidated Customer Portfolio Statement)
                        </div>
                    </div>

                    {/* Customer Profile Box */}
                    <table className="w-full border-collapse border border-black mb-3 text-[10.5px]">
                        <tbody>
                            <tr>
                                <td className="border border-black p-1 font-bold bg-gray-100 w-28">खातेदाराचे नाव</td>
                                <td className="border border-black p-1 font-extrabold">{data.memberInfo.firstName} {data.memberInfo.middleName || ''} {data.memberInfo.lastName}</td>
                                <td className="border border-black p-1 font-bold bg-gray-100 w-24">CIF / सभासद क्र.</td>
                                <td className="border border-black p-1 font-mono">{data.memberInfo.cifNo || '-'} {data.memberInfo.memberCode ? `/ ${data.memberInfo.memberCode}` : ''}</td>
                            </tr>
                            <tr>
                                <td className="border border-black p-1 font-bold bg-gray-100">जुना खातेदार क्र.</td>
                                <td className="border border-black p-1 font-mono">{data.memberInfo.legacyCustomerNo || data.memberInfo.oldMemberCode || '-'}</td>
                                <td className="border border-black p-1 font-bold bg-gray-100">मोबाईल / आधार</td>
                                <td className="border border-black p-1 font-mono">{data.memberInfo.mobileNo || '-'} • {data.memberInfo.aadhaarNo || '-'}</td>
                            </tr>
                            <tr>
                                <td className="border border-black p-1 font-bold bg-gray-100">पत्ता / गाव</td>
                                <td className="border border-black p-1" colSpan={3}>{data.memberInfo.address || addressSummary}</td>
                            </tr>
                        </tbody>
                    </table>

                    {/* Financial Summary */}
                    <table className="w-full border-collapse border border-black mb-3 text-[10.5px]">
                        <thead>
                            <tr className="bg-gray-100">
                                <th className="border border-black p-1 text-right">एकूण ठेवी (₹)</th>
                                <th className="border border-black p-1 text-right">भाग भांडवल (₹)</th>
                                <th className="border border-black p-1 text-right">देणे लाभांश (₹)</th>
                                <th className="border border-black p-1 text-right">एकूण कर्ज बाकी (₹)</th>
                                <th className="border border-black p-1 text-right">जामीनदार जोखीम (₹)</th>
                                <th className="border border-black p-1 text-right">निव्वळ शिल्लक (₹)</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr className="font-mono font-bold">
                                <td className="border border-black p-1 text-right">₹ {fmtMoney(data.balances.totalDeposits)}</td>
                                <td className="border border-black p-1 text-right">₹ {fmtMoney(data.balances.shareCapital)}</td>
                                <td className="border border-black p-1 text-right">₹ {fmtMoney(data.balances.dividendPayable)}</td>
                                <td className="border border-black p-1 text-right">₹ {fmtMoney(data.balances.totalLoansOutstanding)}</td>
                                <td className="border border-black p-1 text-right">₹ {fmtMoney(data.balances.guarantorExposure)}</td>
                                <td className="border border-black p-1 text-right">₹ {fmtMoney(netWorth)}</td>
                            </tr>
                        </tbody>
                    </table>

                    {/* Active (or All if includeClosedInStatement) Account Tables */}
                    {(
                        [
                            {
                                label: includeClosedInStatement ? '१. बचत खाती (Savings)' : '१. सक्रिय बचत खाती (Savings)',
                                rows: (data.accountDetails?.savings || []).filter((r) => includeClosedInStatement || r.isActive)
                            },
                            {
                                label: includeClosedInStatement ? '२. मुदत ठेवी (Fixed Deposits)' : '२. सक्रिय मुदत ठेवी (Fixed Deposits)',
                                rows: (data.accountDetails?.fixedDeposits || []).filter((r) => includeClosedInStatement || r.isActive)
                            },
                            {
                                label: includeClosedInStatement ? '३. आवर्ती ठेवी (RD)' : '३. सक्रिय आवर्ती ठेवी (RD)',
                                rows: (data.accountDetails?.recurringDeposits || []).filter((r) => includeClosedInStatement || r.isActive)
                            },
                            {
                                label: includeClosedInStatement ? '४. पिग्मी ठेवी (Pigmy)' : '४. सक्रिय पिग्मी ठेवी (Pigmy)',
                                rows: (data.accountDetails?.pigmy || []).filter((r) => includeClosedInStatement || r.isActive)
                            },
                            {
                                label: includeClosedInStatement ? '५. कर्जे (Loans)' : '५. सक्रिय कर्जे (Active Loans)',
                                rows: (data.accountDetails?.loans || []).filter((r) => includeClosedInStatement || r.isActive)
                            },
                        ] as { label: string; rows: Member360AccountRowDto[] }[]
                    )
                        .filter((sec) => sec.rows.length > 0)
                        .map((sec) => (
                            <div key={sec.label} className="mb-2.5">
                                <div className="font-extrabold text-[10.5px] mb-1">{sec.label}</div>
                                <table className="w-full border-collapse border border-black text-[10px]">
                                    <thead>
                                        <tr className="bg-gray-100">
                                            <th className="border border-black p-1 text-left">खाते क्र.</th>
                                            <th className="border border-black p-1 text-left">जुना क्र.</th>
                                            <th className="border border-black p-1 text-left">योजना / प्रकार</th>
                                            <th className="border border-black p-1 text-center">मुदतपूर्ती</th>
                                            <th className="border border-black p-1 text-right">शिल्लक / बाकी (₹)</th>
                                            <th className="border border-black p-1 text-center">स्थिती</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {sec.rows.map((r, i) => (
                                            <tr key={`${r.accountId}-${i}`}>
                                                <td className="border border-black p-1 font-mono">{r.accountNo}</td>
                                                <td className="border border-black p-1 font-mono">{r.legacyNo || '-'}</td>
                                                <td className="border border-black p-1">{r.schemeOrType || '-'}</td>
                                                <td className="border border-black p-1 text-center font-mono">{formatDate(r.maturityDate)}</td>
                                                <td className="border border-black p-1 text-right font-mono font-bold">₹ {fmtMoney(r.balance)}</td>
                                                <td className="border border-black p-1 text-center">
                                                    {r.status}
                                                    {r.isLienMarked ? ' (तारण)' : ''}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        ))}

                    {guarantorLoans.length > 0 && (
                        <div className="mb-2.5">
                            <div className="font-extrabold text-[10.5px] mb-1">६. जामीनदार जबाबदारी (Guarantor Liability)</div>
                            <table className="w-full border-collapse border border-black text-[10px]">
                                <thead>
                                    <tr className="bg-gray-100">
                                        <th className="border border-black p-1 text-left">कर्ज क्र.</th>
                                        <th className="border border-black p-1 text-left">मूळ कर्जदार</th>
                                        <th className="border border-black p-1 text-left">प्रकार / भूमिका</th>
                                        <th className="border border-black p-1 text-right">येणे बाकी (₹)</th>
                                        <th className="border border-black p-1 text-center">स्थिती</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {guarantorLoans.map((g) => (
                                        <tr key={g.loanAccountId}>
                                            <td className="border border-black p-1 font-mono">{g.loanAccountNo}</td>
                                            <td className="border border-black p-1">{g.borrowerName}</td>
                                            <td className="border border-black p-1">{g.loanType} ({g.guarantorRole})</td>
                                            <td className="border border-black p-1 text-right font-mono font-bold">₹ {fmtMoney(g.outstandingAmount)}</td>
                                            <td className="border border-black p-1 text-center">{g.isOverdue ? 'थकीत' : 'नियमित'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}

                    <div className="mt-10 pt-4 flex justify-between text-[10.5px] font-bold">
                        <div>तयार करणार (लिपिक)</div>
                        <div>खातेदार स्वाक्षरी</div>
                        <div>शाखा व्यवस्थापक / सचिव</div>
                    </div>
                </div>
            )}
        </div>
    );
}
