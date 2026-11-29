import React, { useState, useEffect } from 'react';
import api from '../utils/api';
import { getCachedMasterData, invalidateApiCache } from '../utils/apiCache';
import { useAuth } from '../context/AuthContext';
import { 
    Search, 
    ShieldAlert, 
    Award, 
    ChevronRight, 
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
    Sparkles
} from 'lucide-react';
import CustomerSearchSelect from './common/CustomerSearchSelect';

interface Member360DashboardProps {
    onNavigate: (tab: string, params?: any) => void;
}

interface MemberInfoDto {
    customerID?: number;
    memberID: number;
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
    panNo?: string;
    branchName: string;
    joiningDate: string;
    status: string;
    photoPath?: string;
}

interface ProductSummaryDto {
    accounts: number;
    balance: number;
    statusColor: string;
    lastTxDate?: string | null;
    folioNo?: string | null;
}

interface PortfolioSummaryDto {
    savings: ProductSummaryDto;
    fixedDeposits: ProductSummaryDto;
    recurringDeposits: ProductSummaryDto;
    pigmy: ProductSummaryDto;
    loans: ProductSummaryDto;
    shares: ProductSummaryDto;
}

interface RecentTransactionDto {
    date: string;
    module: string;
    transactionType: string;
    amount: number;
    branch: string;
    voucherNo: string;
}

interface Member360Data {
    memberInfo: MemberInfoDto;
    balances: {
        totalDeposits: number;
        totalLoansOutstanding: number;
        shareCapital: number;
    };
    portfolio: PortfolioSummaryDto;
    recentTransactions: RecentTransactionDto[];
}

export default function Member360Dashboard({ onNavigate }: Member360DashboardProps) {
    const { user } = useAuth();
    const activeBusinessDate = user?.businessDate || new Date().toISOString().split('T')[0];

    const [rawCustomers, setRawCustomers] = useState<any[]>(() => {
        const custList = getCachedMasterData<any[]>('/api/Customers');
        if (Array.isArray(custList) && custList.length > 0) return custList;
        try {
            const cached = sessionStorage.getItem('cbs_customers_cache');
            return cached ? JSON.parse(cached) : [];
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
        const custList = getCachedMasterData<any[]>('/api/Customers');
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
    const [loading, setLoading] = useState<boolean>(() => {
        const params = new URLSearchParams(window.location.search);
        const targetId = params.get('customerId') || params.get('memberId') || sessionStorage.getItem('last_khatedar360_customer_id') || sessionStorage.getItem('last_member360_selected_id');
        if (targetId && (getCachedMasterData(`/api/Reports/Customer360/${targetId}?asOfDate=${encodeURIComponent(activeBusinessDate)}`) || sessionStorage.getItem(`cbs_customer360_cache_${targetId}_${activeBusinessDate}`))) {
            return false;
        }
        return false;
    });
    const [data, setData] = useState<Member360Data | null>(() => {
        try {
            const dirtyUntil = Number(sessionStorage.getItem('cbs_customer360_dirty_until') || 0);
            if (sessionStorage.getItem('cbs_customer360_dirty') === '1' || Date.now() < dirtyUntil) return null;
            const params = new URLSearchParams(window.location.search);
            const targetId = params.get('customerId') || params.get('memberId') || sessionStorage.getItem('last_khatedar360_customer_id') || sessionStorage.getItem('last_member360_selected_id');
            if (targetId) {
                const memHit = getCachedMasterData<Member360Data>(`/api/Reports/Customer360/${targetId}?asOfDate=${encodeURIComponent(activeBusinessDate)}`);
                if (memHit) return memHit;
                const cached = sessionStorage.getItem(`cbs_customer360_cache_${targetId}_${activeBusinessDate}`);
                if (cached) return JSON.parse(cached);
            }
        } catch {}
        return null;
    });
    const [error, setError] = useState<string>('');
    const [showTransactions, setShowTransactions] = useState<boolean>(false);
    const [activeReportModule, setActiveReportModule] = useState<'savings' | 'fd' | 'rd' | 'pigmy' | 'loans' | 'shares' | null>(null);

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
        const memId = Number(info?.memberID ?? (info as any)?.memberId ?? custId ?? 0) || undefined;
        const name = info ? `${info.firstName || ''} ${info.lastName || ''}`.trim() : '';
        const params: any = {
            customerId: custId,
            cifNo: cif,
            memberId: memId,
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
            countLabel: '४ अहवाल उपलब्ध',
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
                { id: 'saving-posting', name: '४. व्याज जमा पोस्टिंग (Interest Posting Statement)' },
            ]
        },
        fd: {
            title: 'मुदत ठेव (FD) अहवाल',
            countLabel: '९ अहवाल उपलब्ध',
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
                { id: 'fd-reports&reportType=AccrualProvision', name: '५. मुदत ठेव व्याज तरतूद (FD Interest Provision)' },
                { id: 'fd-reports&reportType=VoucherPassing', name: '६. मुदत ठेव व्हाउचर पासिंग अहवाल (Voucher Passing)' },
                { id: 'fd-reports&reportType=DeletedEntries', name: '७. थेट रद्द नोंदी व रोलबॅक अहवाल (Deleted & Rollback)' },
                { id: 'fd-reports&reportType=MigratedFD', name: '८. स्थलांतरित मुदत ठेव यादी अहवाल (Migrated FD Report)' },
                { id: 'fd-reports&reportType=CustomerSummary', name: '९. मुदतबंद ठेव यादी (ग्राहक-निहाय एकत्रित ठेवी)' }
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
                { id: 'rd-accrual', name: '६. आरडी व्याज तरतूद अहवाल (Accrual Posting)' },
                { id: 'rd-khatavani-report', name: '७. आरडी खतावणी (RD Khatavani / Ledger)' },
            ]
        },
        pigmy: {
            title: 'पिग्मी ठेव (PIGMY) अहवाल',
            countLabel: '६ अहवाल उपलब्ध',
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
            countLabel: '९ अहवाल उपलब्ध',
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
                { id: 'loan-rate', name: '९. कर्ज दर पत्रक (Loan Rate Master)' },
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

    // Fetch customers on load (skip redundant heavy fetch if fresh cache already loaded)
    const fetchCustomers = async (force = false) => {
        if (isFetchingCustomers.current) return;
        if (!force && rawCustomers.length > 0 && getCachedMasterData<any[]>('/api/Customers')) {
            return;
        }
        isFetchingCustomers.current = true;
        try {
            setError('');
            const res = await api.get('/Customers');
            const list = res.data || [];
            setRawCustomers(list);
            try {
                sessionStorage.setItem('cbs_customers_cache', JSON.stringify(list));
            } catch (e) {}
            
            if (list.length > 0) {
                setSelectedCustomerId(prev => {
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
            console.error("Failed to load customer list", err);
            const msg = err?.response?.data?.message || err?.message;
            if (rawCustomers.length === 0) {
                setError(msg ? `खातेदारांची यादी लोड करता आली नाही (${msg})` : "खातेदारांची यादी लोड करता आली नाही. सर्व्हर कनेक्शन तपासा.");
            }
        } finally {
            isFetchingCustomers.current = false;
        }
    };

    useEffect(() => {
        fetchCustomers();
    }, []);

    // Fetch 360 view when customer selection or business date changes (with AbortController & instant cache hit)
    const fetch360Data = async (forceRefresh = false) => {
        if (!selectedCustomerId) return;

        // Abort any previous in-flight customer 360 request immediately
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

        const cacheStorageKey = `cbs_customer360_cache_${selectedCustomerId}_${activeBusinessDate}`;
        const memCacheUrl = `/api/Reports/Customer360/${selectedCustomerId}?asOfDate=${encodeURIComponent(activeBusinessDate)}`;

        if (shouldForceRefresh) {
            invalidateApiCache('/api/reports/customer360');
            setLoading(true);
        } else {
            try {
                const memHit = getCachedMasterData<Member360Data>(memCacheUrl);
                if (memHit) {
                    setData(memHit);
                    setLoading(false);
                    setError('');
                    return; // Fresh in-memory hit (0ms) — skip redundant blocking server call!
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
            const url = `/Reports/Customer360/${selectedCustomerId}?asOfDate=${encodeURIComponent(activeBusinessDate)}${shouldForceRefresh ? '&refresh=true' : ''}`;
            const res = await api.get(url, { signal: controller.signal });
            if (controller.signal.aborted) return;
            setData(res.data);
            try {
                sessionStorage.setItem(cacheStorageKey, JSON.stringify(res.data));
            } catch (e) {}
        } catch (err: any) {
            if (controller.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
                return;
            }
            console.error("Failed to load 360 summary", err);
            const msg = err?.response?.data?.message || (err?.response?.status === 404 ? 'सदर खातेदाराची माहिती उपलब्ध नाही.' : err?.message);
            setError(msg && typeof msg === 'string' && msg.length < 150 ? `खातेदार ३६०° सारांश लोड करता आला नाही (${msg})` : "खातेदार ३६०° सारांश लोड करता आला नाही. सर्व्हर कनेक्शन किंवा लॉगिन तपासा.");
            if (!data) setData(null);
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
        };
    }, [selectedCustomerId, activeBusinessDate]);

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
            const day = String(d.getDate()).padStart(2, '0');
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const year = d.getFullYear();
            return `${day}/${month}/${year}`;
        } catch {
            return '-';
        }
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

    return (
        <div
            className="p-3.5 max-w-full min-h-full flex flex-col text-xs font-sans relative overflow-y-auto"
            style={{
                background:
                    'radial-gradient(circle at 12% 10%, #FDE8E1 0%, rgba(253,232,225,0) 45%), radial-gradient(circle at 88% 12%, #FDE6C4 0%, rgba(253,230,196,0) 44%), radial-gradient(circle at 78% 85%, #FCD9B6 0%, rgba(252,217,182,0) 44%), radial-gradient(circle at 12% 88%, #F9DFD8 0%, rgba(249,223,216,0) 44%), linear-gradient(135deg, #FDF2EE 0%, #FFFBF7 44%, #FEF3E2 78%, #FCE3BE 100%)',
            }}
        >
            {/* Subtle Architectural Dot Grid & Ambient Warm Pastel Orbs */}
            <div
                className="absolute inset-0 opacity-[0.12] pointer-events-none"
                style={{
                    backgroundImage: 'radial-gradient(#B44814 0.8px, transparent 0.8px)',
                    backgroundSize: '28px 28px',
                }}
            />
            <div className="absolute -top-28 -left-28 w-80 h-80 bg-[#9A3412]/8 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute top-1/3 -right-24 w-80 h-80 bg-[#F59E0B]/12 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -bottom-24 left-1/3 w-80 h-80 bg-[#D97706]/10 rounded-full blur-3xl pointer-events-none" />

            <div className="relative z-10 flex flex-col gap-3">
                
                {/* 1. Warm Pastel Frosted Glass Top Navigation & Customer Search Bar */}
                <div className="relative z-50 backdrop-blur-xl bg-white/88 border border-amber-200/80 rounded-2xl shadow-[0_8px_28px_rgba(124,36,24,0.08)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                        <div
                            className="w-9 h-9 rounded-xl text-white flex items-center justify-center shadow-[0_6px_16px_rgba(154,52,18,0.28)] border border-amber-200/60 shrink-0"
                            style={{
                                background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)',
                            }}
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
                            <p className="text-[11px] text-[#7A5243] font-medium hidden sm:block">सर्वसमावेशक खातेदार माहिती, पोर्टफोलिओ शिल्लक व जलद व्यवहार</p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2.5 w-full sm:w-auto relative z-50">
                        <div className="w-full sm:w-84 md:w-96 flex items-center gap-2 bg-white/95 border border-amber-200/90 focus-within:border-[#B44814] rounded-xl px-2.5 py-1 shadow-2xs relative z-50 transition-colors">
                            <Search className="w-4 h-4 text-[#B44814]/80 shrink-0" />
                            <div className="flex-1 text-slate-800 text-xs relative z-50">
                                <CustomerSearchSelect
                                    customers={rawCustomers}
                                    value={selectedCustomerId ? Number(selectedCustomerId) : ''}
                                    onChange={(val) => setSelectedCustomerId(val ? String(val) : '')}
                                    placeholder="-- खातेदार नाव, CIF किंवा जुना खातेदार नं शोधा --"
                                    menuAlign="right"
                                />
                            </div>
                        </div>

                        <button
                            onClick={() => fetch360Data(true)}
                            disabled={loading || !selectedCustomerId}
                            title="रिफ्रेश करा (Refresh)"
                            className="p-2 rounded-xl border border-amber-200/90 bg-white/95 hover:bg-amber-50 text-[#9A3412] hover:text-[#7C2418] shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                        >
                            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#B44814]' : ''}`} />
                        </button>
                    </div>
                </div>

                {/* 2. Loading State */}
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
                            onClick={() => {
                                if (rawCustomers.length === 0) {
                                    fetchCustomers();
                                } else {
                                    fetch360Data();
                                }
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

                {/* 5. Main 360 Degree View Content */}
                {!loading && data && (
                    <div className="relative z-10 flex flex-col gap-3">
                        
                        {/* Customer Profile Hero Pastel Rose-Ivory-Apricot Glass Banner */}
                        <div
                            className="backdrop-blur-xl text-[#5A1A14] rounded-2xl shadow-[0_10px_30px_rgba(124,36,24,0.10)] p-4 pt-4.5 border border-amber-300/75 relative overflow-hidden flex flex-wrap lg:flex-nowrap gap-3.5 items-center"
                            style={{
                                background:
                                    'linear-gradient(125deg, #FCEAE4 0%, #FFF9F2 46%, #FEF0D8 82%, #FCE0B8 100%)',
                            }}
                        >
                            {/* Subtle Top Maroon-to-Saffron Accent Ribbon */}
                            <div
                                className="absolute top-0 left-0 right-0 h-[3px]"
                                style={{
                                    background: 'linear-gradient(90deg, #7C2418 0%, #B44814 50%, #D97706 100%)',
                                }}
                            />
                            {/* Ambient Soft Pastel Highlights */}
                            <div className="absolute -top-10 right-12 w-72 h-36 bg-[#F59E0B]/15 rounded-full blur-3xl pointer-events-none" />
                            <div className="absolute -bottom-12 left-1/3 w-72 h-32 bg-[#9A3412]/8 rounded-full blur-3xl pointer-events-none" />

                            {/* Avatar / Photo */}
                            <div
                                className="w-15 h-15 rounded-2xl p-0.5 shadow-[0_8px_20px_rgba(124,36,24,0.20)] flex items-center justify-center text-white font-black text-base shrink-0 relative z-10"
                                style={{
                                    background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)',
                                }}
                            >
                                {data.memberInfo.photoPath ? (
                                    <img src={data.memberInfo.photoPath} alt="Photo" className="w-full h-full rounded-[14px] object-cover" />
                                ) : (
                                    <div className="w-full h-full rounded-[14px] bg-[#FFF8F1] flex items-center justify-center text-[#7C2418] tracking-wide">
                                        {`${(data.memberInfo?.firstName || 'K')[0]}${(data.memberInfo?.lastName || 'K')[0]}`}
                                    </div>
                                )}
                            </div>

                            {/* Customer Details */}
                            <div className="flex-1 min-w-[280px] relative z-10">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <h3 className="text-sm md:text-base font-extrabold tracking-tight text-[#4A1410]">
                                        {data.memberInfo.firstName} {data.memberInfo.middleName || ''} {data.memberInfo.lastName}
                                    </h3>
                                    {data.memberInfo.nickName && (
                                        <span className="text-[#B45309] text-xs font-semibold">({data.memberInfo.nickName})</span>
                                    )}

                                    {data.memberInfo.cifNo && (
                                        <span className="text-[10px] bg-amber-100/90 text-[#7C2418] border border-amber-300/80 px-2.5 py-0.5 rounded-full font-mono font-bold">
                                            CIF: {data.memberInfo.cifNo}
                                        </span>
                                    )}

                                    {(data.memberInfo.legacyCustomerNo || data.memberInfo.oldMemberCode) && (
                                        <span className="text-[10px] bg-orange-100/90 text-[#9A3412] border border-orange-300/75 px-2.5 py-0.5 rounded-full font-mono font-bold">
                                            जुना खातेदार नं: {data.memberInfo.legacyCustomerNo || data.memberInfo.oldMemberCode}
                                        </span>
                                    )}

                                    <span className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold border ${data.memberInfo.status === 'Active' ? 'bg-emerald-100/90 text-emerald-800 border-emerald-300/80' : 'bg-rose-100/90 text-rose-800 border-rose-300/80'}`}>
                                        {data.memberInfo.status === 'Active' ? 'सक्रीय (Active)' : 'निष्क्रिय (Inactive)'}
                                    </span>
                                </div>

                                {/* Demographics Grid */}
                                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-1.5 mt-2.5 text-[11px] text-[#4A1410] font-semibold">
                                    <div><span className="text-[#8C4A32]/85 block text-[10px] font-bold uppercase tracking-wider">CIF नं:</span> {data.memberInfo.cifNo || '-'}</div>
                                    <div><span className="text-[#8C4A32]/85 block text-[10px] font-bold uppercase tracking-wider">जुना खातेदार नं:</span> {data.memberInfo.legacyCustomerNo || data.memberInfo.oldMemberCode || '-'}</div>
                                    <div><span className="text-[#8C4A32]/85 block text-[10px] font-bold uppercase tracking-wider">मोबाईल:</span> {data.memberInfo.mobileNo || '-'}</div>
                                    <div><span className="text-[#8C4A32]/85 block text-[10px] font-bold uppercase tracking-wider">आधार क्रमांक:</span> {data.memberInfo.aadhaarNo || '-'}</div>
                                    <div><span className="text-[#8C4A32]/85 block text-[10px] font-bold uppercase tracking-wider">शाखा:</span> {data.memberInfo.branchName || '-'}</div>
                                    <div><span className="text-[#8C4A32]/85 block text-[10px] font-bold uppercase tracking-wider">नोंदणी तारीख:</span> {formatDate(data.memberInfo.joiningDate)}</div>
                                </div>
                            </div>

                            {/* 4 Financial Stat Glass Panels */}
                            <div className="flex gap-2 border-t lg:border-t-0 lg:border-l border-amber-300/65 pt-3 lg:pt-0 lg:pl-3.5 w-full lg:w-auto justify-between lg:justify-end shrink-0 flex-wrap sm:flex-nowrap relative z-10">
                                <div className="backdrop-blur-md bg-white/82 px-3 py-2 rounded-xl border border-emerald-200/90 text-right flex-1 sm:flex-none shadow-2xs">
                                    <div className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">एकूण ठेव (Deposits)</div>
                                    <div className="text-sm font-black text-emerald-800 mt-0.5 font-mono">₹ {(data.balances?.totalDeposits || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                                </div>

                                <div className="backdrop-blur-md bg-white/82 px-3 py-2 rounded-xl border border-purple-200/90 text-right flex-1 sm:flex-none shadow-2xs">
                                    <div className="text-[10px] font-bold text-purple-700 uppercase tracking-wider">भाग भांडवल (Shares)</div>
                                    <div className="text-sm font-black text-purple-800 mt-0.5 font-mono">₹ {(data.balances?.shareCapital || data.portfolio?.shares?.balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                                </div>

                                <div className="backdrop-blur-md bg-white/82 px-3 py-2 rounded-xl border border-rose-200/90 text-right flex-1 sm:flex-none shadow-2xs">
                                    <div className="text-[10px] font-bold text-rose-700 uppercase tracking-wider">कर्ज बाकी (Loans)</div>
                                    <div className="text-sm font-black text-rose-800 mt-0.5 font-mono">₹ {(data.balances?.totalLoansOutstanding || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                                </div>

                                <div className="backdrop-blur-md bg-gradient-to-br from-[#FFF9EE] to-[#FDE8C8]/90 px-3 py-2 rounded-xl border border-amber-300/90 text-right flex-1 sm:flex-none shadow-xs">
                                    <div className="text-[10px] font-bold text-[#9A3412] uppercase tracking-wider">निव्वळ शिल्लक (Net)</div>
                                    <div className="text-sm font-black text-[#7C2418] mt-0.5 font-mono">
                                        ₹ {((data.balances?.totalDeposits || 0) + (data.balances?.shareCapital || data.portfolio?.shares?.balance || 0) - (data.balances?.totalLoansOutstanding || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Section Header: Product Accounts */}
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

                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => onNavigate('employee-bank', getUniversalNavParams({ source: '360dashboard' }))}
                                    className="text-[11px] font-bold text-[#7C2418] hover:text-[#5A1A14] bg-white/90 hover:bg-amber-50 border border-amber-200/90 px-3 py-1 rounded-full flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                                    title="या खातेदाराचा कर्मचारी व वैयक्तिक बँक तपशील पहा / बदला"
                                >
                                    <Landmark size={13} className="text-[#B44814]" />
                                    <span>बँक व कर्मचारी तपशील</span>
                                </button>

                                {data.recentTransactions && data.recentTransactions.length > 0 && (
                                    <button
                                        onClick={() => setShowTransactions(!showTransactions)}
                                        className="text-[11px] font-bold text-[#047857] hover:text-emerald-950 bg-white/90 hover:bg-emerald-50 border border-emerald-200/90 px-3 py-1 rounded-full flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                                    >
                                        <History size={13} className="text-[#10B981]" />
                                        <span>अलिकडील व्यवहार ({data.recentTransactions.length})</span>
                                        {showTransactions ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* 6 Portfolio Product Cards */}
                        {(() => {
                            const hasSavings = (data.portfolio.savings?.accounts || 0) > 0 || (data.portfolio.savings?.balance || 0) > 0 || Boolean(data.portfolio.savings?.lastTxDate);
                            const hasFD = (data.portfolio.fixedDeposits?.accounts || 0) > 0 || (data.portfolio.fixedDeposits?.balance || 0) > 0 || Boolean(data.portfolio.fixedDeposits?.lastTxDate);
                            const hasRD = (data.portfolio.recurringDeposits?.accounts || 0) > 0 || (data.portfolio.recurringDeposits?.balance || 0) > 0 || Boolean(data.portfolio.recurringDeposits?.lastTxDate);
                            const hasPigmy = (data.portfolio.pigmy?.accounts || 0) > 0 || (data.portfolio.pigmy?.balance || 0) > 0 || Boolean(data.portfolio.pigmy?.lastTxDate);
                            const hasLoans = (data.portfolio.loans?.accounts || 0) > 0 || (data.portfolio.loans?.balance || 0) > 0 || Boolean(data.portfolio.loans?.lastTxDate);
                            const hasShares = (data.portfolio.shares?.accounts || 0) > 0 || (data.portfolio.shares?.balance || 0) > 0 || Boolean(data.portfolio.shares?.folioNo);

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
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(data.portfolio.savings.statusColor)}`}>
                                                    {hasSavings ? 'सुरू' : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">खाती: <span className="font-bold text-slate-700">{data.portfolio.savings.accounts}</span></div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {data.portfolio.savings.balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(data.portfolio.savings.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-[#FFFBF7]/50">
                                            <div className="flex flex-col gap-1.5">
                                                <button 
                                                    onClick={() => onNavigate('saving-account', getSavingNavParams())} 
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-orange-50/90 hover:bg-orange-100 text-orange-950 border-orange-200 hover:border-orange-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasSavings ? '+ नवीन बचत खाते' : 'नवे बचत खाते उघडा'}</span> 
                                                    <ChevronRight size={13} className="text-orange-700 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {hasSavings && (
                                                    <>
                                                        <button onClick={() => onNavigate('saving-transaction', getSavingNavParams('Deposit'))} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-orange-50/60 border border-amber-100/90 hover:border-orange-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-orange-950">बचत जमा नोंदणी</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-orange-700 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('saving-transaction', getSavingNavParams('Withdrawal'))} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-orange-50/60 border border-amber-100/90 hover:border-orange-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-orange-950">बचत उचल नोंदणी</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-orange-700 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('saving-posting')} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-orange-50/60 border border-amber-100/90 hover:border-orange-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-orange-950">व्याज जमा पोस्टिंग</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-orange-700 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('saving-passbook', getSavingNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-orange-50/60 border border-amber-100/90 hover:border-orange-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-orange-950">पासबुक प्रिंट करा</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-orange-700 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('saving-closing', getSavingNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-orange-50/60 border border-amber-100/90 hover:border-orange-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-orange-950">खाते बंद प्रक्रिया</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-orange-700 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasSavings && (
                                                <div className="pt-2 mt-auto">
                                                    <button 
                                                        onClick={() => setActiveReportModule(prev => prev === 'savings' ? null : 'savings')} 
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'savings'
                                                                ? 'bg-[#B44814] text-white' 
                                                                : 'bg-orange-50/90 border border-orange-200 text-orange-950 hover:bg-orange-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate">
                                                            <span>📊</span> बचत अहवाल
                                                        </span> 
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
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(data.portfolio.fixedDeposits.statusColor)}`}>
                                                    {hasFD ? 'सुरू' : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">खाती: <span className="font-bold text-slate-700">{data.portfolio.fixedDeposits.accounts}</span></div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {data.portfolio.fixedDeposits.balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(data.portfolio.fixedDeposits.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button 
                                                    onClick={() => onNavigate('fd-account', getUniversalNavParams())} 
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-teal-50/90 hover:bg-teal-100 text-teal-900 border-teal-200 hover:border-teal-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasFD ? '+ नवीन FD उघडा' : 'नवे FD उघडा'}</span> 
                                                    <ChevronRight size={13} className="text-teal-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {hasFD && (
                                                    <>
                                                        <button onClick={() => onNavigate('fd-scheme', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-teal-50/60 border border-slate-200/90 hover:border-teal-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-teal-900">ठेव योजना (Schemes)</span> 
                                                             <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-teal-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('fd-migrate', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-teal-50/60 border border-slate-200/90 hover:border-teal-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-teal-900">ठेव स्थलांतर (Migration)</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-teal-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('fd-accrual', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-teal-50/60 border border-slate-200/90 hover:border-teal-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-teal-900">व्याज तरतूद (Accrual)</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-teal-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('fd-withdrawal', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-teal-50/60 border border-slate-200/90 hover:border-teal-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-teal-900">मुदतपूर्ती प्रक्रिया</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-teal-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => handleReportNavigate('fd-reports&reportType=MemberLedger')} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-teal-50/60 border border-slate-200/90 hover:border-teal-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-teal-900">मुदत ठेव खतावणी</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-teal-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasFD && (
                                                <div className="pt-2 mt-auto">
                                                    <button 
                                                        onClick={() => setActiveReportModule(prev => prev === 'fd' ? null : 'fd')} 
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'fd'
                                                                ? 'bg-teal-600 text-white' 
                                                                : 'bg-teal-50/90 border border-teal-200 text-teal-900 hover:bg-teal-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate">
                                                            <span>📊</span> मुदत ठेव अहवाल
                                                        </span> 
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
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(data.portfolio.recurringDeposits.statusColor)}`}>
                                                    {hasRD ? 'सुरू' : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">खाती: <span className="font-bold text-slate-700">{data.portfolio.recurringDeposits.accounts}</span></div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {data.portfolio.recurringDeposits.balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(data.portfolio.recurringDeposits.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button 
                                                    onClick={() => onNavigate('rd-account', getUniversalNavParams())} 
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-amber-50/90 hover:bg-amber-100 text-amber-900 border-amber-200 hover:border-amber-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasRD ? '+ नवीन RD उघडा' : 'नवे RD उघडा'}</span> 
                                                    <ChevronRight size={13} className="text-amber-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {hasRD && (
                                                    <>
                                                        <button onClick={() => onNavigate('rd-collect', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900">मासिक हप्ता वसुली</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('rd-scheme', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900">ठेव योजना (Schemes)</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('rd-migrate', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900">ठेव स्थलांतर (Migration)</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('rd-withdrawal', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900">मुदतपूर्ती प्रक्रिया</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => handleReportNavigate('rd-reports&reportType=defaulters')} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900">थकीत खातेदार यादी</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('rd-khatavani-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-amber-50/60 border border-slate-200/90 hover:border-amber-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-amber-900 font-bold text-amber-800">📖 आरडी खतावणी (Ledger)</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasRD && (
                                                <div className="pt-2 mt-auto">
                                                    <button 
                                                        onClick={() => setActiveReportModule(prev => prev === 'rd' ? null : 'rd')} 
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'rd'
                                                                ? 'bg-amber-600 text-white' 
                                                                : 'bg-amber-50/90 border border-amber-200 text-amber-900 hover:bg-amber-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate">
                                                            <span>📊</span> आरडी अहवाल
                                                        </span> 
                                                        {activeReportModule === 'rd' ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* 4. PIGMY DEPOSIT CARD */}
                                    <div className="backdrop-blur-md bg-white/92 hover:bg-white border border-amber-200/70 hover:border-[#16A34A]/50 rounded-2xl shadow-[0_6px_22px_rgba(124,36,24,0.07)] hover:shadow-[0_12px_28px_rgba(22,163,74,0.14)] flex flex-col justify-between transition-all duration-200 overflow-hidden group">
                                        <div className="p-2.5 border-b border-emerald-100/80 bg-gradient-to-b from-[#ECFDF5] to-white/75 border-t-[3px] border-t-[#16A34A]">
                                             <div className="flex justify-between items-center gap-1.5">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0 shadow-xs" style={{ background: 'linear-gradient(135deg, #4ADE80 0%, #22C55E 55%, #15803D 100%)' }}>
                                                        <PiggyBank size={13} />
                                                    </span>
                                                    <span className="text-xs font-extrabold text-[#5A1A14] truncate" title="४. पिग्मी ठेव (Pigmy)">४. पिग्मी ठेव</span>
                                                </div>
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(data.portfolio.pigmy?.statusColor || 'Gray')}`}>
                                                    {hasPigmy ? 'सुरू' : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">खाती: <span className="font-bold text-slate-700">{data.portfolio.pigmy?.accounts || 0}</span></div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {(data.portfolio.pigmy?.balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(data.portfolio.pigmy?.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button 
                                                    onClick={() => onNavigate('pigmy-account', getUniversalNavParams())} 
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-emerald-50/90 hover:bg-emerald-100 text-emerald-900 border-emerald-200 hover:border-emerald-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasPigmy ? '+ नवीन पिग्मी खाते' : 'नवे पिग्मी खाते उघडा'}</span> 
                                                    <ChevronRight size={13} className="text-emerald-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {hasPigmy && (
                                                    <>
                                                        <button onClick={() => onNavigate('pigmy-collect', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900">पिग्मी जमा वसुली</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('pigmy-scheme', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900">ठेव योजना (Schemes)</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('pigmy-closure', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900">पिग्मी खाते बंद</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => handleReportNavigate('pigmy-reports&reportType=settlement')} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900">एजंट रोख ताळमेळ</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => handleReportNavigate('pigmy-reports&reportType=ledger')} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900">पिग्मी खाते लेजर</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('pigmy-khatavani-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-emerald-50/60 border border-slate-200/90 hover:border-emerald-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-emerald-900 font-bold text-emerald-800">📖 पिग्मी खतावणी (Ledger)</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-emerald-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasPigmy && (
                                                <div className="pt-2 mt-auto">
                                                    <button 
                                                        onClick={() => setActiveReportModule(prev => prev === 'pigmy' ? null : 'pigmy')} 
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'pigmy'
                                                                ? 'bg-emerald-600 text-white' 
                                                                : 'bg-emerald-50/90 border border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate">
                                                            <span>📊</span> पिग्मी अहवाल
                                                        </span> 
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
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(data.portfolio.loans.statusColor)}`}>
                                                    {hasLoans ? (data.portfolio.loans.statusColor === 'Red' ? 'थकीत' : 'सुरू') : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">खाती: <span className="font-bold text-slate-700">{data.portfolio.loans.accounts}</span></div>
                                                    <div className="text-sm font-black text-rose-600 leading-none mt-1">₹ {data.portfolio.loans.balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">अखेरचा व्यवहार</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1">{formatDate(data.portfolio.loans.lastTxDate)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button 
                                                    onClick={() => onNavigate('loan-process', getUniversalNavParams({ subTab: 1 }))} 
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-rose-50/90 hover:bg-rose-100 text-rose-900 border-rose-200 hover:border-rose-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasLoans ? '+ नवीन कर्ज मागणी' : 'कर्ज मागणी नोंदणी'}</span> 
                                                    <ChevronRight size={13} className="text-rose-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {hasLoans && (
                                                    <>
                                                        <button onClick={() => onNavigate('loan-process', getUniversalNavParams({ subTab: 2 }))} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">कर्ज मंजुरी व वितरण</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('loan-collection', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">कर्ज हप्ता वसुली</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('loan-ledger-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">कर्ज खाते स्टेटमेंट</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('loan-overdue-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">थकीत वसुली नोंदणी</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('loan-process', getUniversalNavParams({ subTab: 4 }))} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-rose-50/60 border border-slate-200/90 hover:border-rose-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-rose-900">कर्ज हप्ता तक्ता</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-rose-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('sec101-tracker', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-bold text-[10.5px] text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 hover:border-amber-300 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate">कलम १०१/९१ स्थिती व ट्रॅकर</span>
                                                            <ChevronRight size={12} className="text-amber-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasLoans && (
                                                <div className="pt-2 mt-auto">
                                                    <button 
                                                        onClick={() => setActiveReportModule(prev => prev === 'loans' ? null : 'loans')} 
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'loans' 
                                                                ? 'bg-rose-600 text-white' 
                                                                : 'bg-rose-50/90 border border-rose-200 text-rose-800 hover:bg-rose-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate">
                                                            <span>📊</span> कर्ज अहवाल
                                                        </span> 
                                                        {activeReportModule === 'loans' ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* 6. SHARE CAPITAL CARD */}
                                    <div className="backdrop-blur-md bg-white/92 hover:bg-white border border-amber-200/70 hover:border-[#9333EA]/45 rounded-2xl shadow-[0_6px_22px_rgba(124,36,24,0.07)] hover:shadow-[0_12px_28px_rgba(147,51,234,0.14)] flex flex-col justify-between transition-all duration-200 overflow-hidden group">
                                        <div className="p-2.5 border-b border-purple-100/80 bg-gradient-to-b from-[#FAF5FF] to-white/75 border-t-[3px] border-t-[#9333EA]">
                                            <div className="flex justify-between items-center gap-1.5">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0 shadow-xs" style={{ background: 'linear-gradient(135deg, #C084FC 0%, #9333EA 55%, #6B21A8 100%)' }}>
                                                        <Coins size={13} />
                                                    </span>
                                                    <span className="text-xs font-extrabold text-[#5A1A14] truncate" title="६. भाग भांडवल (Shares)">६. भाग भांडवल</span>
                                                </div>
                                                <span className={`text-[9.5px] px-2 py-0.5 rounded-full border font-bold shrink-0 ${getStatusBadge(data.portfolio.shares.statusColor)}`}>
                                                    {hasShares ? 'सुरू' : 'शून्य'}
                                                </span>
                                            </div>
                                            <div className="mt-1.5 flex justify-between items-end">
                                                <div>
                                                    <div className="text-[10px] text-slate-500 font-semibold leading-none">CIF नं: <span className="font-bold text-slate-700">{data.memberInfo.cifNo || '-'}</span></div>
                                                    <div className="text-sm font-black text-slate-900 leading-none mt-1">₹ {data.portfolio.shares.balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-[9px] text-slate-400 font-medium leading-none">शेअर्स संख्या</div>
                                                    <div className="text-[10px] font-bold text-slate-600 leading-none mt-1 font-mono">{Math.floor(data.portfolio.shares.balance / 100)}</div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-2 flex flex-col justify-between flex-1 bg-slate-50/20">
                                            <div className="flex flex-col gap-1.5">
                                                <button 
                                                    onClick={() => onNavigate('share-master', getUniversalNavParams())} 
                                                    className="w-full text-left py-1.5 px-2 rounded-md font-bold text-[11px] flex items-center justify-between transition-all duration-150 shadow-2xs border cursor-pointer bg-purple-50/90 hover:bg-purple-100 text-purple-900 border-purple-200 hover:border-purple-300 group/btn"
                                                >
                                                    <span className="truncate">{!hasShares ? '+ नवीन शेअर्स खरेदी' : 'शेअर्स खरेदी व वाटप'}</span> 
                                                    <ChevronRight size={13} className="text-purple-600 group-hover/btn:translate-x-0.5 transition-transform shrink-0" />
                                                </button>

                                                {hasShares && (
                                                    <>
                                                        <button onClick={() => onNavigate('share-withdrawal', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-purple-50/60 border border-slate-200/90 hover:border-purple-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-purple-900">भाग हस्तांतरण व परतावा</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-purple-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('shares-khatavani-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-purple-50/60 border border-slate-200/90 hover:border-purple-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-purple-900">भाग खाते खतावणी</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-purple-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('sabhasad-labhansh-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-purple-50/60 border border-slate-200/90 hover:border-purple-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-purple-900">लाभांश जमा (Dividend)</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-purple-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('i-namuna-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-purple-50/60 border border-slate-200/90 hover:border-purple-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-purple-900">आय नमुना शेअर नोंदवही</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-purple-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                        <button onClick={() => onNavigate('member-list-report', getUniversalNavParams())} className="w-full text-left py-1 px-2 rounded-md font-semibold text-[10.5px] text-slate-700 bg-white hover:bg-purple-50/60 border border-slate-200/90 hover:border-purple-200 shadow-2xs flex items-center justify-between group/btn cursor-pointer transition-all">
                                                            <span className="truncate group-hover/btn:text-purple-900">जे नमुना सभासद यादी (Member List)</span> 
                                                            <ChevronRight size={12} className="text-slate-400 group-hover/btn:text-purple-600 group-hover/btn:translate-x-0.5 transition-all shrink-0" />
                                                        </button>
                                                    </>
                                                )}
                                            </div>

                                            {hasShares && (
                                                <div className="pt-2 mt-auto">
                                                    <button 
                                                        onClick={() => setActiveReportModule(prev => prev === 'shares' ? null : 'shares')} 
                                                        className={`w-full text-left py-1.5 px-2 rounded-md font-bold text-[10.5px] flex items-center justify-between cursor-pointer transition-all shadow-2xs ${
                                                            activeReportModule === 'shares'
                                                                ? 'bg-purple-600 text-white' 
                                                                : 'bg-purple-50/90 border border-purple-200 text-purple-900 hover:bg-purple-100'
                                                        }`}
                                                    >
                                                        <span className="flex items-center gap-1.5 truncate">
                                                            <span>📊</span> शेअर्स अहवाल
                                                        </span> 
                                                        {activeReportModule === 'shares' ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                </div>
                            );
                        })()}

                        {/* Collapsible Module Reports Drawer (Restored Original Style with Compact Resolution) */}
                        {activeReportModule && moduleReportsConfig[activeReportModule] && (() => {
                            const cfg = moduleReportsConfig[activeReportModule];

                            return (
                                <div className={`bg-white/95 backdrop-blur-md border-2 ${cfg.borderColor} rounded-2xl shadow-[0_10px_30px_rgba(124,36,24,0.10)] overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200`}>
                                    
                                    {/* Header matching original style */}
                                    <div className={`${cfg.headerBg} border-b ${cfg.headerBorder} px-3 py-1.5 flex items-center justify-between`}>
                                        <div className="flex items-center gap-2">
                                            <FolderClosed className={`w-3.5 h-3.5 ${cfg.iconColor}`} />
                                            <h4 className={`text-xs font-bold ${cfg.headerText} tracking-tight`}>
                                                {cfg.title}
                                            </h4>
                                            <span className="text-[9.5px] bg-white/90 font-bold px-2 py-0.2 rounded-full border border-gray-300 shadow-2xs">
                                                {cfg.countLabel}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setActiveReportModule(null)}
                                            className={`${cfg.headerText} ${cfg.closeBtnHover} px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer`}
                                            title="बंद करा"
                                        >
                                            ✕ बंद करा
                                        </button>
                                    </div>

                                    {/* Reports Buttons with Compact Resolution */}
                                    <div className={`p-2.5 ${cfg.containerBg}`}>
                                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                            {cfg.reports.map((rpt) => (
                                                <button
                                                    key={rpt.id}
                                                    type="button"
                                                    onClick={() => handleReportNavigate(rpt.id)}
                                                    className={`bg-white border border-gray-200 ${cfg.hoverBorder} ${cfg.hoverBg} py-1.5 px-2.5 rounded-md shadow-2xs flex items-center gap-2 text-left text-[11px] font-semibold text-gray-800 ${cfg.hoverText} transition-all cursor-pointer group active:scale-[0.99]`}
                                                >
                                                    <FileText className={`w-3.5 h-3.5 text-gray-400 group-hover:${cfg.iconColor} transition-colors shrink-0`} />
                                                    <span className="flex-1 truncate">{rpt.name}</span>
                                                    <ChevronRight className={`w-3 h-3 text-gray-300 group-hover:${cfg.iconColor} group-hover:translate-x-0.5 transition-all shrink-0`} />
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Recent Transactions Accordion Tray */}
                        {showTransactions && data.recentTransactions && data.recentTransactions.length > 0 && (
                            <div className="backdrop-blur-xl bg-white/92 border border-amber-200/80 rounded-2xl shadow-[0_10px_30px_rgba(124,36,24,0.09)] overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
                                <div className="bg-gradient-to-r from-[#FDF2EE] via-[#FFFBF7] to-[#FEF3E2] border-b border-amber-200/80 px-3.5 py-2.5 flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <History className="w-4 h-4 text-[#B44814]" />
                                        <span className="text-xs md:text-sm font-extrabold text-[#5A1A14]">अलिकडील व्यवहार इतिहास (Recent Transactions - Top 20)</span>
                                    </div>
                                    <button
                                        onClick={() => setShowTransactions(false)}
                                        className="text-xs text-[#9A3412] hover:text-[#5A1A14] font-bold px-2.5 py-1 rounded-lg hover:bg-white/75 cursor-pointer transition-colors"
                                    >
                                        ✕ लपवा
                                    </button>
                                </div>
                                <div className="overflow-x-auto max-h-80 overflow-y-auto">
                                    <table className="w-full text-xs text-left border-collapse">
                                        <thead className="bg-[#FEF6EC] text-[#7C2418] font-bold sticky top-0 border-b border-amber-200/80 z-10">
                                            <tr>
                                                <th className="p-2.5">दिनांक व वेळ</th>
                                                <th className="p-2.5">विभाग</th>
                                                <th className="p-2.5">व्यवहार प्रकार</th>
                                                <th className="p-2.5 text-right">रक्कम (₹)</th>
                                                <th className="p-2.5">शाखा</th>
                                                <th className="p-2.5">व्हाउचर / पावती क्र.</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-amber-100/80">
                                            {data.recentTransactions.map((tx, idx) => {
                                                const isCredit = tx.transactionType.includes('जमा') || tx.transactionType.includes('Deposit') || tx.transactionType.includes('Collection');
                                                return (
                                                    <tr key={idx} className="hover:bg-amber-50/50 transition-colors">
                                                        <td className="p-2.5 text-slate-600 font-mono whitespace-nowrap">{tx.date}</td>
                                                        <td className="p-2.5 font-semibold text-slate-700">{tx.module}</td>
                                                        <td className="p-2.5">
                                                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold text-[10px] border ${
                                                                isCredit ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'
                                                            }`}>
                                                                {isCredit ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />}
                                                                {tx.transactionType}
                                                            </span>
                                                        </td>
                                                        <td className={`p-2.5 text-right font-bold font-mono ${isCredit ? 'text-emerald-700' : 'text-rose-700'}`}>
                                                            {isCredit ? '+' : '-'} ₹ {Number(tx.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                        <td className="p-2.5 text-slate-600 truncate">{tx.branch}</td>
                                                        <td className="p-2.5 font-mono text-slate-600">{tx.voucherNo}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}

                    </div>
                )}
            </div>
        </div>
    );
}
