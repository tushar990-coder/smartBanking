import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { 
    Search, 
    Printer, 
    Shield, 
    ChevronDown, 
    ChevronRight, 
    AlertTriangle, 
    AlertCircle, 
    FileSpreadsheet, 
    RefreshCw, 
    Layers, 
    CheckCircle2, 
    Building2, 
    UserCheck,
    ListFilter
} from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import * as XLSX from 'xlsx';
import CbsReportLayout, { formatDisplayDate, CbsPaperSize } from './common/CbsReportLayout';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';

interface LoanDetail {
    loanAccountID?: number;
    loanAccountNo?: string;
    legacyAccountNumber?: string;
    loanApplicationID?: number;
    applicationNo?: string;
    borrowerName: string;
    borrowerCode?: string;
    borrowerCIF?: string;
    loanType: string;
    disbursementDate?: string;
    disbursementDateDisplay?: string;
    sanctionedAmount?: number;
    requestedAmount?: number;
    principalBalance?: number;
    interestBalance?: number;
    currentBalance?: number;
    guarantorType: string;
    isBorrowerOverdue?: boolean;
    status: string;
}

interface GuarantorRow {
    guarantorMemberID: number;
    guarantorCustomerID?: number;
    guarantorName: string;
    guarantorCode: string;
    cifNo: string;
    mobileNo: string;
    guarantorShares?: number;
    guarantorSavings?: number;
    ownLoansCount?: number;
    ownLoansSanctioned?: number;
    ownLoansPrincipal?: number;
    ownLoansInterest?: number;
    ownLoansBalance?: number;
    hasOverdueOwnLoan?: boolean;
    ownLoanInfo?: string;
    auditStatus?: string;
    auditAlertCode?: string; // NORMAL | EXCESS_GUARANTEE | DEFAULTER_GUARANTOR | OWN_BORROWER
    activeGuaranteedLoansCount: number;
    pendingGuaranteedAppsCount: number;
    totalGuaranteedSanctionedAmount: number;
    totalGuaranteedPrincipalBalance?: number;
    totalGuaranteedInterestBalance?: number;
    totalGuaranteedCurrentBalance: number;
    activeLoans: LoanDetail[];
    pendingApplications: LoanDetail[];
}

const GuarantorReport: React.FC = () => {
    const { user, globalBranchId } = useAuth();
    const isHOUser = isHeadOfficeUser(user);
    const lockedBranchId = getLockedBranchId(user);
    const [guarantors, setGuarantors] = useState<GuarantorRow[]>([]);
    const [sansthaInfo, setSansthaInfo] = useState<any>(null);
    const [members, setMembers] = useState<any[]>([]);
    const [branches, setBranches] = useState<any[]>([]);
    const [asOnDateDisplay, setAsOnDateDisplay] = useState<string>(new Date().toLocaleDateString('en-GB'));
    
    const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
    const initialBranchId = effectiveBranch === null ? 'all' : String(effectiveBranch);
    const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);

    const [selectedMemberId, setSelectedMemberId] = useState<number | ''>('');
    const [searchTerm, setSearchTerm] = useState<string>('');
    const [auditFilter, setAuditFilter] = useState<'all' | 'excess' | 'own_loan' | 'defaulter'>('all');
    const [viewMode, setViewMode] = useState<'detailed' | 'grouped'>('detailed');
    const [showSharesDepositsCol, setShowSharesDepositsCol] = useState<boolean>(false);
    const [loading, setLoading] = useState(false);
    const [expandedMemberIds, setExpandedMemberIds] = useState<number[]>([]);

    const fmtNum = (val?: number | null) => Math.round(Number(val || 0)).toLocaleString('en-IN');

    const formatShortPosition = (pos?: string) => {
        if (!pos) return '-';
        const clean = pos.trim();
        if (clean.includes('1') || clean.includes('१')) return 'जा.१';
        if (clean.includes('2') || clean.includes('२')) return 'जा.२';
        if (clean.includes('3') || clean.includes('३')) return 'जा.३';
        if (clean.includes('सह') || clean.toLowerCase().includes('co')) return 'सह-क.';
        return clean;
    };

    useEffect(() => {
        fetchBranches();
        fetchMembers();
        fetchSansthaDetails();
        fetchReport();
    }, []);

    const fetchSansthaDetails = async () => {
        try {
            const res = await axios.get('/api/SansthaDetails');
            if (res.data && Array.isArray(res.data) && res.data.length > 0) {
                setSansthaInfo(res.data[0]);
            }
        } catch (err) {
            console.error('Error fetching sanstha details:', err);
        }
    };

    const fetchBranches = async () => {
        try {
            const res = await axios.get('/api/Branches');
            setBranches(res.data || []);
        } catch (err) {
            console.error('Error fetching branches:', err);
        }
    };

    const fetchMembers = async () => {
        try {
            const res = await axios.get('/api/Members?ignoreSessionCutoff=true');
            setMembers(res.data || []);
        } catch (err) {
            console.error('Error fetching members:', err);
        }
    };

    const fetchReport = async (mId?: number, bId?: string) => {
        setLoading(true);
        try {
            const params: any = {};
            const memberToUse = mId !== undefined ? mId : selectedMemberId;
            const branchToUse = bId !== undefined ? bId : selectedBranchId;
            
            if (memberToUse) params.memberId = Number(memberToUse);
            if (branchToUse && branchToUse !== 'all') params.branchId = Number(branchToUse);

            const res = await axios.get('/api/Reports/GuarantorReport', { params });
            const list: GuarantorRow[] = res.data.guarantors || [];
            setGuarantors(list);
            if (res.data.sansthaInfo) {
                setSansthaInfo(res.data.sansthaInfo);
            }
            if (res.data.asOnDateDisplay) {
                setAsOnDateDisplay(res.data.asOnDateDisplay);
            }
            
            // Expand all by default for immediate audit visibility
            setExpandedMemberIds(list.map(g => g.guarantorMemberID));
        } catch (err) {
            console.error('Error fetching Guarantor Report:', err);
        } finally {
            setLoading(false);
        }
    };

    const toggleMemberExpand = (mId: number) => {
        setExpandedMemberIds(prev => 
            prev.includes(mId) ? prev.filter(id => id !== mId) : [...prev, mId]
        );
    };

    const toggleAllExpand = () => {
        if (expandedMemberIds.length === displayGuarantors.length) {
            setExpandedMemberIds([]);
        } else {
            setExpandedMemberIds(displayGuarantors.map(g => g.guarantorMemberID));
        }
    };

    const handleFilter = () => {
        fetchReport();
    };

    const handleReset = () => {
        setSelectedMemberId('');
        const resetBranch = !isHOUser && lockedBranchId ? String(lockedBranchId) : (globalBranchId ? String(globalBranchId) : 'all');
        setSelectedBranchId(resetBranch);
        setSearchTerm('');
        setAuditFilter('all');
        fetchReport(undefined, resetBranch);
    };

    // Filter Guarantors based on live search & audit risk category
    const displayGuarantors = guarantors.filter(g => {
        // Audit Category Filter
        if (auditFilter === 'excess' && g.activeGuaranteedLoansCount <= 2) return false;
        if (auditFilter === 'own_loan' && (!g.ownLoansCount || g.ownLoansCount === 0)) return false;
        if (auditFilter === 'defaulter' && !g.hasOverdueOwnLoan) return false;

        // Search text matching
        if (!searchTerm.trim()) return true;
        const term = searchTerm.toLowerCase().trim();
        const nameMatch = g.guarantorName.toLowerCase().includes(term);
        const codeMatch = Boolean(g.guarantorCode && g.guarantorCode.toLowerCase().includes(term));
        const cifMatch = Boolean(g.cifNo && g.cifNo.toLowerCase().includes(term));
        const mobileMatch = Boolean(g.mobileNo && g.mobileNo.includes(term));
        const loanMatch = g.activeLoans && g.activeLoans.some(l => 
            (l.loanAccountNo && l.loanAccountNo.toLowerCase().includes(term)) ||
            (l.legacyAccountNumber && l.legacyAccountNumber.toLowerCase().includes(term)) ||
            (l.borrowerName && l.borrowerName.toLowerCase().includes(term)) ||
            (l.borrowerCode && l.borrowerCode.toLowerCase().includes(term))
        );
        return nameMatch || codeMatch || cifMatch || mobileMatch || loanMatch;
    });

    // Statistical KPI calculations
    const totalGuarantorsCount = displayGuarantors.length;
    const totalGuaranteedLoansCount = displayGuarantors.reduce((sum, g) => sum + g.activeGuaranteedLoansCount, 0);
    const totalSanctionedAmtSum = displayGuarantors.reduce((sum, g) => sum + g.totalGuaranteedSanctionedAmount, 0);
    const totalPrincipalBalSum = displayGuarantors.reduce((sum, g) => sum + (g.totalGuaranteedPrincipalBalance || 0), 0);
    const totalInterestBalSum = displayGuarantors.reduce((sum, g) => sum + (g.totalGuaranteedInterestBalance || 0), 0);
    const totalCurrentBalSum = displayGuarantors.reduce((sum, g) => sum + g.totalGuaranteedCurrentBalance, 0);
    const excessGuarantorsCount = displayGuarantors.filter(g => g.activeGuaranteedLoansCount > 2).length;
    const defaulterGuarantorsCount = displayGuarantors.filter(g => g.hasOverdueOwnLoan).length;
    const ownLoanGuarantorsCount = displayGuarantors.filter(g => (g.ownLoansCount || 0) > 0).length;

    const memberOptions = members.map(m => {
        const legacyBadge = m.legacyMemberNo ? ` [🏷️ जुना: ${m.legacyMemberNo}]` : '';
        return {
            value: m.memberID,
            label: `${m.firstName} ${m.middleName || ''} ${m.lastName} (${m.memberCode})${legacyBadge} [CIF: ${m.cifNo || 'N/A'}]`
        };
    });

    const isAllExpanded = displayGuarantors.length > 0 && expandedMemberIds.length === displayGuarantors.length;

    // Excel Export according to Statutory Audit Template
    const handleExportExcel = () => {
        if (displayGuarantors.length === 0) {
            alert('एक्सपोर्ट करण्यासाठी कोणताही डेटा उपलब्ध नाही.');
            return;
        }

        const excelRows: any[] = [];
        let srNo = 1;

        displayGuarantors.forEach(g => {
            const loans = g.activeLoans && g.activeLoans.length > 0 ? g.activeLoans : [];

            if (loans.length === 0) {
                excelRows.push({
                    "अ.क्र.": srNo++,
                    "जामीनदाराचे नाव": g.guarantorName,
                    "सभासद कोड": g.guarantorCode,
                    "सीआयएफ क्र.": g.cifNo || "-",
                    "मोबाईल क्र.": g.mobileNo || "-",
                    "भागभांडवल (₹)": g.guarantorShares || 0,
                    "बचत ठेवी (₹)": g.guarantorSavings || 0,
                    "स्वतःचे कर्ज बाकी (₹)": g.ownLoansBalance || 0,
                    "मुख्य कर्जदाराचे नाव": "-",
                    "कर्ज खाते क्र.": "-",
                    "कर्ज योजना": "-",
                    "वाटप दिनांक": "-",
                    "मंजूर कर्ज रक्कम (₹)": 0,
                    "मुद्दल बाकी (₹)": 0,
                    "व्याज बाकी (₹)": 0,
                    "एकूण येणेबाकी (₹)": 0,
                    "स्थान": "-",
                    "लेखापरीक्षण शेरा / स्थिती": g.auditStatus || "नियमित"
                });
            } else {
                loans.forEach((l, lIdx) => {
                    excelRows.push({
                        "अ.क्र.": lIdx === 0 ? srNo++ : "",
                        "जामीनदाराचे नाव": lIdx === 0 ? g.guarantorName : "",
                        "सभासद कोड": lIdx === 0 ? g.guarantorCode : "",
                        "सीआयएफ क्र.": lIdx === 0 ? (g.cifNo || "-") : "",
                        "मोबाईल क्र.": lIdx === 0 ? (g.mobileNo || "-") : "",
                        "भागभांडवल (₹)": lIdx === 0 ? (g.guarantorShares || 0) : "",
                        "बचत ठेवी (₹)": lIdx === 0 ? (g.guarantorSavings || 0) : "",
                        "स्वतःचे कर्ज बाकी (₹)": lIdx === 0 ? (g.ownLoansBalance || 0) : "",
                        "मुख्य कर्जदाराचे नाव": `${l.borrowerName} (${l.borrowerCode || '-'})`,
                        "कर्ज खाते क्र.": l.legacyAccountNumber ? `${l.loanAccountNo} (जुना: ${l.legacyAccountNumber})` : (l.loanAccountNo || "-"),
                        "कर्ज योजना": l.loanType || "-",
                        "वाटप दिनांक": l.disbursementDateDisplay || formatDisplayDate(l.disbursementDate),
                        "मंजूर कर्ज रक्कम (₹)": l.sanctionedAmount || 0,
                        "मुद्दल बाकी (₹)": l.principalBalance || 0,
                        "व्याज बाकी (₹)": l.interestBalance || 0,
                        "एकूण येणेबाकी (₹)": l.currentBalance || 0,
                        "स्थान": l.guarantorType || "-",
                        "लेखापरीक्षण शेरा / स्थिती": lIdx === 0 ? (g.auditStatus || "नियमित") : ""
                    });
                });
            }
        });

        // Add Summary Total Row
        excelRows.push({
            "अ.क्र.": "",
            "जामीनदाराचे नाव": `एकूण जामीनदार: ${totalGuarantorsCount}`,
            "सभासद कोड": "",
            "सीआयएफ क्र.": "",
            "मोबाईल क्र.": "",
            "भागभांडवल (₹)": "",
            "बचत ठेवी (₹)": "",
            "स्वतःचे कर्ज बाकी (₹)": "",
            "मुख्य कर्जदाराचे नाव": `एकूण हमी खाती: ${totalGuaranteedLoansCount}`,
            "कर्ज खाते क्र.": "",
            "कर्ज योजना": "",
            "वाटप दिनांक": "एकूण बाकी:",
            "मंजूर कर्ज रक्कम (₹)": totalSanctionedAmtSum,
            "मुद्दल बाकी (₹)": totalPrincipalBalSum,
            "व्याज बाकी (₹)": totalInterestBalSum,
            "एकूण येणेबाकी (₹)": totalCurrentBalSum,
            "स्थान": "",
            "लेखापरीक्षण शेरा / स्थिती": ""
        });

        const worksheet = XLSX.utils.json_to_sheet(excelRows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Guarantor_Audit");
        XLSX.writeFile(workbook, `Guarantor_Audit_Statement_${new Date().toISOString().slice(0, 10)}.xlsx`);
    };

    const selectedBranchObj = branches.find(b => String(b.branchID) === String(selectedBranchId));
    const branchNameDisplay = selectedBranchId === 'all' ? 'सर्व शाखा (All Branches)' : (selectedBranchObj?.branchName || 'मुख्य शाखा');

    // Filter controls embedded inside CBS Unified Toolbar
    const filterToolbarControls = (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {/* Branch Selector */}
            <div className="flex items-center gap-1">
                <label className="text-[10.5px] font-semibold text-gray-600 whitespace-nowrap">शाखा:</label>
                <select 
                    value={selectedBranchId} 
                    disabled={!isHOUser} 
                    onChange={(e) => {
                        const val = e.target.value;
                        setSelectedBranchId(val);
                        fetchReport(selectedMemberId ? Number(selectedMemberId) : undefined, val);
                    }}
                    className="h-6 border border-gray-300 rounded-xs px-1 text-[10.5px] font-medium bg-white focus:outline-none focus:border-primary w-28 sm:w-32 disabled:bg-slate-100 disabled:text-slate-600"
                >
                    {isHOUser && <option value="all">सर्व शाखा (All)</option>}
                    {(isHOUser || !lockedBranchId ? branches : branches.filter(b => Number(b.branchID) === Number(lockedBranchId))).map(b => (
                        <option key={b.branchID} value={b.branchID}>{b.branchName}</option>
                    ))}
                </select>
            </div>

            {/* Member / Guarantor Searchable Select */}
            <div className="flex items-center gap-1 min-w-[190px] max-w-[260px]">
                <label className="text-[10.5px] font-semibold text-gray-600 whitespace-nowrap">जामीनदार:</label>
                <div className="flex-1">
                    <SearchableSelect 
                        options={memberOptions}
                        value={selectedMemberId}
                        onChange={(e: any) => {
                            const val = e?.target ? e.target.value : e;
                            const id = val ? Number(val) : '';
                            setSelectedMemberId(id);
                            fetchReport(id ? Number(id) : undefined, selectedBranchId);
                        }}
                        placeholder="-- सर्व जामीनदार --"
                        className="text-xs h-6"
                    />
                </div>
            </div>

            {/* View Mode Toggle (Detailed Register vs Grouped) */}
            <div className="flex items-center bg-slate-100 p-0.5 rounded-xs border border-slate-300 text-[10.5px]">
                <button
                    type="button"
                    onClick={() => setViewMode('detailed')}
                    className={`px-1.5 py-0.5 rounded-xs font-semibold cursor-pointer transition-colors ${
                        viewMode === 'detailed' 
                            ? 'bg-primary text-white font-bold shadow-2xs' 
                            : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="सविस्तर ऑडिट नोंदवही (Detailed Audit Statement)"
                >
                    सविस्तर नोंदवही
                </button>
                <button
                    type="button"
                    onClick={() => setViewMode('grouped')}
                    className={`px-1.5 py-0.5 rounded-xs font-semibold cursor-pointer transition-colors ${
                        viewMode === 'grouped' 
                            ? 'bg-primary text-white font-bold shadow-2xs' 
                            : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="जामीनदारवार गटवारी (Grouped Summary)"
                >
                    जामीनदारवार गट
                </button>
            </div>

            {/* Audit Compliance Filter */}
            <div className="flex items-center gap-1">
                <label className="text-[10.5px] font-semibold text-gray-600 whitespace-nowrap">ऑडिट निकष:</label>
                <select
                    value={auditFilter}
                    onChange={(e) => setAuditFilter(e.target.value as any)}
                    className="h-6 border border-gray-300 rounded-xs px-1 text-[10.5px] font-bold bg-white focus:outline-none focus:border-primary text-slate-800"
                >
                    <option value="all">सर्व (All)</option>
                    <option value="excess">⚠️ २+ जामीन (मर्यादा उल्लंघन)</option>
                    <option value="own_loan">स्वतःचे कर्ज असणारे</option>
                    <option value="defaulter">⚠️ स्वतः थकीत कर्जदार</option>
                </select>
            </div>

            {/* Live Search Input */}
            <div className="relative w-36 sm:w-48">
                <Search size={11} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input 
                    type="text"
                    placeholder="नाव / खाते / CIF शोधा..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-5 pr-1 py-0.5 h-6 border border-gray-300 rounded-xs text-[10.5px] focus:outline-none focus:border-primary bg-white"
                />
            </div>

            {/* Action Buttons */}
            <button 
                onClick={handleFilter}
                disabled={loading}
                className="h-6 bg-primary hover:opacity-90 text-white px-2 rounded-xs text-[11px] font-bold shadow-2xs transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
                <Search size={11} />
                <span>पहा</span>
            </button>

            <button 
                onClick={handleReset}
                className="h-6 bg-slate-600 hover:bg-slate-700 text-white px-1.5 rounded-xs text-[11px] font-medium shadow-2xs cursor-pointer flex items-center gap-1"
                title="फिल्टर रिसेट करा"
            >
                <RefreshCw size={11} /> रिसेट
            </button>

            {viewMode === 'detailed' && (
                <label className="flex items-center gap-1 text-[10.5px] font-semibold text-slate-700 bg-white border border-gray-300 rounded-xs px-1.5 h-6 cursor-pointer select-none whitespace-nowrap" title="भागभांडवल व बचत ठेवी कॉलम दाखवा/लपवा">
                    <input
                        type="checkbox"
                        checked={showSharesDepositsCol}
                        onChange={(e) => setShowSharesDepositsCol(e.target.checked)}
                        className="accent-primary w-3 h-3 cursor-pointer"
                    />
                    <span>भाग/ठेवी</span>
                </label>
            )}

            {viewMode === 'grouped' && (
                <button 
                    onClick={toggleAllExpand}
                    className="h-6 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-200 px-1.5 rounded-xs text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    title={isAllExpanded ? 'सर्व तपशील बंद करा' : 'सर्व तपशील उघडा'}
                >
                    <Layers size={11} /> {isAllExpanded ? 'बंद करा' : 'सर्व उघडा'}
                </button>
            )}
        </div>
    );

    // Compact KPI Summary Strip displayed at the top of the report
    const summaryBanner = (
        <div className="grid grid-cols-3 md:grid-cols-6 gap-1.5 text-xs print:grid-cols-6">
            <div className="bg-white py-1 px-2 rounded-xs border border-slate-200 flex items-baseline justify-between gap-1">
                <span className="text-[9.5px] text-slate-500 font-bold truncate">जामीनदार</span>
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 font-mono">{totalGuarantorsCount}</span>
            </div>
            <div className="bg-white py-1 px-2 rounded-xs border border-slate-200 flex items-baseline justify-between gap-1">
                <span className="text-[9.5px] text-slate-500 font-bold truncate">हमी खाती</span>
                <span className="text-xs sm:text-sm font-extrabold text-[#9A3412] font-mono">{totalGuaranteedLoansCount}</span>
            </div>
            <div className="bg-white py-1 px-2 rounded-xs border border-slate-200 flex items-baseline justify-between gap-1">
                <span className="text-[9.5px] text-slate-500 font-bold truncate">मंजूर जामीन</span>
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 font-mono">₹{fmtNum(totalSanctionedAmtSum)}</span>
            </div>
            <div className="bg-white py-1 px-2 rounded-xs border border-slate-200 flex items-baseline justify-between gap-1">
                <span className="text-[9.5px] text-slate-500 font-bold truncate">मुद्दल बाकी</span>
                <span className="text-xs sm:text-sm font-extrabold text-[#9A3412] font-mono">₹{fmtNum(totalPrincipalBalSum)}</span>
            </div>
            <div className="py-1 px-2 rounded-xs border border-emerald-300 bg-emerald-50/50 flex items-baseline justify-between gap-1">
                <span className="text-[9.5px] text-emerald-800 font-bold truncate">एकूण बाकी</span>
                <span className="text-xs sm:text-sm font-black text-emerald-800 font-mono">₹{fmtNum(totalCurrentBalSum)}</span>
            </div>
            <div className={`py-1 px-2 rounded-xs border flex items-baseline justify-between gap-1 ${excessGuarantorsCount > 0 || defaulterGuarantorsCount > 0 ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                <span className="text-[9.5px] font-bold truncate">आक्षेप (२+/थकीत)</span>
                <span className="text-xs sm:text-sm font-black font-mono">
                    {excessGuarantorsCount}/{defaulterGuarantorsCount}
                </span>
            </div>
        </div>
    );

    return (
        <CbsReportLayout
            defaultPaperSize="a4-landscape"
            allowPaperSizeToggle={true}
            titleStyle="classic-badge"
            reportTitle="सभासद जामीनदार अहवाल (Guarantor Audit Statement)"
            reportSubtitle="सहकारी संस्था अधिनियम व पोटनियमान्वये जामीनकी देयता व वैधानिक लेखापरीक्षण नोंदवही"
            periodText={`दिनांक: आजअखेर (${asOnDateDisplay})`}
            branchName={branchNameDisplay}
            sansthaInfo={sansthaInfo}
            summaryBanner={summaryBanner}
            signatureTier="4-tier"
            signatureTitles={[
                { title: 'लिपिक / तयार करणार', subtitle: '(Clerk / Maker)' },
                { title: 'कर्ज विभाग प्रमुख / तपासनीस', subtitle: '(Loan In-charge / Checker)' },
                { title: 'शाखा व्यवस्थापक / मानद सचिव', subtitle: '(Manager / Secretary)' },
                { title: 'वैधानिक लेखापरीक्षक (सही व शिक्का)', subtitle: '(Statutory Auditor / CA)' }
            ]}
            onExportExcel={handleExportExcel}
            extraToolbarControls={filterToolbarControls}
            isLoading={loading}
            hasData={displayGuarantors.length > 0}
            preparedBy="Admin"
            emptyState={
                <div className="bg-white p-12 text-center text-slate-500 rounded-xs border border-slate-200 shadow-xs max-w-4xl mx-auto">
                    <Shield size={36} className="mx-auto mb-2 text-primary/40" />
                    <p className="font-semibold text-xs text-slate-700">कोणतेही जामीनदार रेकॉर्ड आढळले नाहीत.</p>
                    <p className="text-[11px] text-slate-500 mt-1">कृपया वरील फिल्टर निवडून 'पहा' बटणावर क्लिक करा.</p>
                </div>
            }
        >
            {/* 1. COMPACT SINGLE-LINE STATUTORY AUDIT REGISTER TABLE (नमुना - स्वच्छ व सुटसुटीत जामीनदार नोंदवही) */}
            {viewMode === 'detailed' ? (
                <div className="overflow-x-auto">
                    <table className="cbs-table w-full border-collapse border border-slate-800 text-[10.5px] leading-tight">
                        <thead>
                            <tr className="bg-slate-100 text-slate-950 border-b border-slate-800 font-bold text-[10px] whitespace-nowrap">
                                <th className="border border-slate-400 py-1 px-1 text-center w-7">अ.क्र.</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-left">जामीनदाराचे नाव (कोड)</th>
                                {showSharesDepositsCol && (
                                    <th className="border border-slate-400 py-1 px-1.5 text-right">भाग / ठेवी (₹)</th>
                                )}
                                <th className="border border-slate-400 py-1 px-1.5 text-right">स्वतःचे कर्ज (₹)</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-left">मुख्य कर्जदार</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-center">कर्ज खाते क्र.</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-left">कर्ज योजना</th>
                                <th className="border border-slate-400 py-1 px-1 text-center">दिनांक</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-right">मंजूर (₹)</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-right">मुद्दल (₹)</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-right">व्याज (₹)</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-right font-extrabold">एकूण बाकी (₹)</th>
                                <th className="border border-slate-400 py-1 px-1 text-center">स्थान</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-center">शेरा</th>
                            </tr>
                        </thead>
                        <tbody>
                            {displayGuarantors.map((g, gIdx) => {
                                const loans = g.activeLoans && g.activeLoans.length > 0 ? g.activeLoans : [];
                                const guarantorTooltip = `${g.guarantorName} | कोड: ${g.guarantorCode || '-'} | CIF: ${g.cifNo || '-'} | मो: ${g.mobileNo || '-'}`;

                                if (loans.length === 0) {
                                    return (
                                        <tr key={g.guarantorMemberID} className="hover:bg-amber-50/40 text-slate-900 border-t border-slate-400">
                                            <td className="border border-slate-300 py-0.5 px-1 text-center font-mono whitespace-nowrap">{gIdx + 1}</td>
                                            <td className="border border-slate-300 py-0.5 px-1.5 whitespace-nowrap max-w-[200px] truncate" title={guarantorTooltip}>
                                                <span className="font-bold text-slate-950">{g.guarantorName}</span>
                                                {g.guarantorCode && <span className="ml-1 text-[9.5px] font-mono text-slate-500">({g.guarantorCode})</span>}
                                            </td>
                                            {showSharesDepositsCol && (
                                                <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono text-[10px] whitespace-nowrap" title={`भागभांडवल: ₹${fmtNum(g.guarantorShares)} | बचत ठेवी: ₹${fmtNum(g.guarantorSavings)}`}>
                                                    {fmtNum(g.guarantorShares)} / {fmtNum(g.guarantorSavings)}
                                                </td>
                                            )}
                                            <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono text-[10px] whitespace-nowrap" title={g.ownLoanInfo || ''}>
                                                {(g.ownLoansBalance || 0) > 0 ? fmtNum(g.ownLoansBalance) : '-'}
                                            </td>
                                            <td colSpan={9} className="border border-slate-300 py-0.5 px-2 text-center text-slate-400 italic text-[10px]">
                                                कोणतेही चालू जामीन खाते नाही
                                            </td>
                                            <td className="border border-slate-300 py-0.5 px-1 text-center whitespace-nowrap">
                                                <span className="text-[9.5px] font-bold text-emerald-800">{g.auditStatus || 'नियमित'}</span>
                                            </td>
                                        </tr>
                                    );
                                }

                                return (
                                    <React.Fragment key={g.guarantorMemberID}>
                                        {loans.map((l, lIdx) => {
                                            const isFirstRow = lIdx === 0;
                                            const borrowerTooltip = `${l.borrowerName}${l.borrowerCode ? ` (${l.borrowerCode})` : ''}${l.borrowerCIF ? ` | CIF: ${l.borrowerCIF}` : ''}`;
                                            const accTooltip = l.legacyAccountNumber ? `${l.loanAccountNo} (जुने खाते क्र.: ${l.legacyAccountNumber})` : (l.loanAccountNo || '');
                                            return (
                                                <tr 
                                                    key={`${g.guarantorMemberID}-${lIdx}`} 
                                                    className={`hover:bg-amber-50/50 text-slate-900 ${
                                                        isFirstRow
                                                            ? `border-t border-slate-500 ${gIdx % 2 === 1 ? 'bg-slate-50/45' : 'bg-white'}`
                                                            : `${gIdx % 2 === 1 ? 'bg-slate-50/45' : 'bg-white'}`
                                                    }`}
                                                >
                                                    {/* Sr No */}
                                                    <td className="border border-slate-300 py-0.5 px-1 text-center font-mono text-[10px] whitespace-nowrap">
                                                        {isFirstRow ? gIdx + 1 : ''}
                                                    </td>

                                                    {/* Guarantor Name (Code) - Single Compact Line */}
                                                    <td
                                                        className="border border-slate-300 py-0.5 px-1.5 whitespace-nowrap max-w-[205px] truncate print:whitespace-normal print:max-w-none"
                                                        title={isFirstRow ? guarantorTooltip : `जामीनदार: ${g.guarantorName} (खाते क्र. ${lIdx + 1})`}
                                                    >
                                                        {isFirstRow ? (
                                                            <>
                                                                <span className="font-bold text-slate-950">{g.guarantorName}</span>
                                                                {g.guarantorCode && (
                                                                    <span className="ml-1 text-[9.5px] font-mono text-slate-500">({g.guarantorCode})</span>
                                                                )}
                                                                {loans.length > 1 && (
                                                                    <span className="ml-1 text-[9px] bg-amber-100 text-[#7C2418] font-bold px-1 rounded-xs">
                                                                        {loans.length}
                                                                    </span>
                                                                )}
                                                            </>
                                                        ) : (
                                                            <span className="text-[9.5px] text-slate-400 pl-3 font-mono">↳ खाते {lIdx + 1}</span>
                                                        )}
                                                    </td>

                                                    {/* Optional Shares / Deposits Column */}
                                                    {showSharesDepositsCol && (
                                                        <td
                                                            className="border border-slate-300 py-0.5 px-1.5 text-right font-mono text-[10px] whitespace-nowrap"
                                                            title={isFirstRow ? `भागभांडवल: ₹${fmtNum(g.guarantorShares)} | बचत ठेवी: ₹${fmtNum(g.guarantorSavings)}` : ''}
                                                        >
                                                            {isFirstRow ? (
                                                                <span>
                                                                    {fmtNum(g.guarantorShares)} <span className="text-slate-400">/</span> <span className="text-slate-600">{fmtNum(g.guarantorSavings)}</span>
                                                                </span>
                                                            ) : ''}
                                                        </td>
                                                    )}

                                                    {/* Guarantor's Own Loan - Single Compact Line */}
                                                    <td
                                                        className="border border-slate-300 py-0.5 px-1.5 text-right font-mono text-[10px] whitespace-nowrap"
                                                        title={isFirstRow && g.ownLoanInfo ? g.ownLoanInfo : ''}
                                                    >
                                                        {isFirstRow ? (
                                                            g.hasOverdueOwnLoan ? (
                                                                <span className="text-rose-700 font-bold">
                                                                    थकीत {fmtNum(g.ownLoansBalance)}
                                                                </span>
                                                            ) : (g.ownLoansCount || 0) > 0 ? (
                                                                <span className="text-slate-800 font-medium">
                                                                    {fmtNum(g.ownLoansBalance)}
                                                                </span>
                                                            ) : (
                                                                <span className="text-slate-400">-</span>
                                                            )
                                                        ) : ''}
                                                    </td>

                                                    {/* Borrower Name - Single Compact Line */}
                                                    <td
                                                        className="border border-slate-300 py-0.5 px-1.5 whitespace-nowrap max-w-[185px] truncate print:whitespace-normal print:max-w-none"
                                                        title={borrowerTooltip}
                                                    >
                                                        <span className="font-semibold text-slate-900">{l.borrowerName}</span>
                                                        {l.borrowerCode && (
                                                            <span className="ml-1 text-[9.5px] font-mono text-slate-500">({l.borrowerCode})</span>
                                                        )}
                                                    </td>

                                                    {/* Loan Account No (+ compact legacy no inline) */}
                                                    <td
                                                        className="border border-slate-300 py-0.5 px-1.5 text-center font-mono text-[10px] whitespace-nowrap"
                                                        title={accTooltip}
                                                    >
                                                        <span className="font-bold text-primary print:text-slate-950">{l.loanAccountNo}</span>
                                                        {l.legacyAccountNumber && (
                                                            <span className="ml-1 text-[9px] text-purple-800 font-semibold">({l.legacyAccountNumber})</span>
                                                        )}
                                                    </td>

                                                    {/* Loan Type / Scheme */}
                                                    <td
                                                        className="border border-slate-300 py-0.5 px-1.5 text-slate-800 whitespace-nowrap max-w-[125px] truncate print:whitespace-normal print:max-w-none"
                                                        title={l.loanType}
                                                    >
                                                        {l.loanType}
                                                    </td>

                                                    {/* Sanction Date */}
                                                    <td className="border border-slate-300 py-0.5 px-1 text-center font-mono text-[10px] whitespace-nowrap">
                                                        {l.disbursementDateDisplay || formatDisplayDate(l.disbursementDate)}
                                                    </td>

                                                    {/* Sanctioned Amount */}
                                                    <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono text-slate-900 whitespace-nowrap">
                                                        {l.sanctionedAmount ? fmtNum(l.sanctionedAmount) : '-'}
                                                    </td>

                                                    {/* Principal Balance */}
                                                    <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono text-slate-800 whitespace-nowrap">
                                                        {fmtNum(l.principalBalance)}
                                                    </td>

                                                    {/* Interest Balance */}
                                                    <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono text-slate-700 whitespace-nowrap">
                                                        {fmtNum(l.interestBalance)}
                                                    </td>

                                                    {/* Total Current Outstanding */}
                                                    <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono font-extrabold text-emerald-900 bg-emerald-50/25 whitespace-nowrap">
                                                        {fmtNum(l.currentBalance)}
                                                    </td>

                                                    {/* Position */}
                                                    <td
                                                        className="border border-slate-300 py-0.5 px-1 text-center font-semibold text-slate-700 text-[9.5px] whitespace-nowrap"
                                                        title={l.guarantorType}
                                                    >
                                                        {formatShortPosition(l.guarantorType)}
                                                    </td>

                                                    {/* Audit Remarks */}
                                                    <td className="border border-slate-300 py-0.5 px-1 text-center text-[9.5px] whitespace-nowrap">
                                                        {isFirstRow ? (
                                                            g.auditAlertCode === 'EXCESS_GUARANTEE' ? (
                                                                <span className="px-1 py-0.2 rounded-xs text-amber-900 bg-amber-100 font-bold">
                                                                    २+ जामीन
                                                                </span>
                                                            ) : g.auditAlertCode === 'DEFAULTER_GUARANTOR' ? (
                                                                <span className="px-1 py-0.2 rounded-xs text-rose-800 bg-rose-100 font-bold">
                                                                    थकीत
                                                                </span>
                                                            ) : g.auditAlertCode === 'OWN_BORROWER' ? (
                                                                <span className="px-1 py-0.2 rounded-xs text-[#5A1A14] bg-amber-50 font-semibold">
                                                                    कर्जदार
                                                                </span>
                                                            ) : (
                                                                <span className="text-emerald-800 font-semibold">
                                                                    नियमित
                                                                </span>
                                                            )
                                                        ) : ''}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                        <tfoot>
                            <tr className="bg-slate-100 font-black text-slate-950 border-t-2 border-slate-800 text-[10.5px] whitespace-nowrap">
                                <td colSpan={showSharesDepositsCol ? 4 : 3} className="border border-slate-400 py-1 px-2 text-right">
                                    एकूण गोषवारा (Grand Total):
                                </td>
                                <td colSpan={4} className="border border-slate-400 py-1 px-2 text-left text-primary print:text-slate-950 font-bold">
                                    जामीनदार: {totalGuarantorsCount} | हमी खाती: {totalGuaranteedLoansCount}
                                </td>
                                <td className="border border-slate-400 py-1 px-1.5 text-right font-mono font-bold">
                                    ₹{fmtNum(totalSanctionedAmtSum)}
                                </td>
                                <td className="border border-slate-400 py-1 px-1.5 text-right font-mono text-[#5A1A14] print:text-slate-950 font-bold">
                                    ₹{fmtNum(totalPrincipalBalSum)}
                                </td>
                                <td className="border border-slate-400 py-1 px-1.5 text-right font-mono font-bold">
                                    ₹{fmtNum(totalInterestBalSum)}
                                </td>
                                <td className="border border-slate-400 py-1 px-1.5 text-right font-mono text-emerald-900 font-black bg-emerald-100/50">
                                    ₹{fmtNum(totalCurrentBalSum)}
                                </td>
                                <td colSpan={2} className="border border-slate-400 py-1 px-1 text-center text-[9.5px] text-slate-600 font-semibold">
                                    पूर्ण पूर्तता
                                </td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            ) : (
                /* 2. COMPACT GROUPED AUDIT VIEW (गटवारी नमुना - जामीनदारनिहाय सारांश व विस्तार) */
                <div className="overflow-x-auto">
                    <table className="cbs-table w-full border-collapse border border-slate-800 text-[10.5px] leading-tight">
                        <thead>
                            <tr className="bg-slate-100 text-slate-950 border-b border-slate-800 text-center font-bold text-[10px] whitespace-nowrap">
                                <th className="border border-slate-400 py-1 px-1 w-8 text-center">अ.क्र.</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-left">जामीनदाराचे नाव (कोड)</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-right">भाग / ठेवी (₹)</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-right">स्वतःचे कर्ज (₹)</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-center">हमी खाती</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-right">मंजूर जामीन (₹)</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-right">चालू बाकी (₹)</th>
                                <th className="border border-slate-400 py-1 px-1.5 text-center">शेरा</th>
                            </tr>
                        </thead>
                        <tbody>
                            {displayGuarantors.map((g, gIdx) => {
                                const loans = g.activeLoans && g.activeLoans.length > 0 ? g.activeLoans : [];
                                const isExpanded = expandedMemberIds.includes(g.guarantorMemberID);

                                return (
                                    <React.Fragment key={g.guarantorMemberID}>
                                        {/* Master Guarantor Summary Row */}
                                        <tr className="bg-slate-50/80 hover:bg-amber-50/40 border-t border-slate-500 font-semibold text-slate-900">
                                            <td className="border border-slate-300 py-0.5 px-1 text-center font-mono font-bold text-slate-800 whitespace-nowrap">
                                                {gIdx + 1}
                                            </td>
                                            <td className="border border-slate-300 py-0.5 px-1.5 whitespace-nowrap">
                                                <div className="flex items-center gap-1">
                                                    <button 
                                                        type="button"
                                                        onClick={() => toggleMemberExpand(g.guarantorMemberID)}
                                                        className="text-primary hover:text-[#5A1A14] no-print cursor-pointer p-0.5 rounded hover:bg-amber-100"
                                                        title={isExpanded ? 'खाती लपवा' : 'खाती पहा'}
                                                    >
                                                        {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                                    </button>
                                                    <span className="font-extrabold text-slate-950">{g.guarantorName}</span>
                                                    <span className="text-[9.5px] font-mono text-slate-500">
                                                        ({g.guarantorCode}{g.mobileNo ? ` | ${g.mobileNo}` : ''})
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono text-[10px] whitespace-nowrap" title={`भागभांडवल: ₹${fmtNum(g.guarantorShares)} | बचत ठेवी: ₹${fmtNum(g.guarantorSavings)}`}>
                                                {fmtNum(g.guarantorShares)} <span className="text-slate-400">/</span> <span className="text-slate-600">{fmtNum(g.guarantorSavings)}</span>
                                            </td>
                                            <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono text-[10px] whitespace-nowrap" title={g.ownLoanInfo || ''}>
                                                {g.hasOverdueOwnLoan ? (
                                                    <span className="text-rose-700 font-bold">थकीत {fmtNum(g.ownLoansBalance)}</span>
                                                ) : (g.ownLoansCount || 0) > 0 ? (
                                                    <span className="text-slate-800 font-medium">{fmtNum(g.ownLoansBalance)}</span>
                                                ) : (
                                                    <span className="text-slate-400">-</span>
                                                )}
                                            </td>
                                            <td className="border border-slate-300 py-0.5 px-1.5 text-center whitespace-nowrap">
                                                <span className="text-[9.5px] bg-primary/10 text-primary px-1.5 py-0.2 rounded-xs font-bold">
                                                    {loans.length} खाती
                                                </span>
                                            </td>
                                            <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono font-bold text-slate-950 whitespace-nowrap">
                                                {fmtNum(g.totalGuaranteedSanctionedAmount)}
                                            </td>
                                            <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono font-black text-emerald-900 bg-emerald-50/35 whitespace-nowrap">
                                                {fmtNum(g.totalGuaranteedCurrentBalance)}
                                            </td>
                                            <td className="border border-slate-300 py-0.5 px-1.5 text-center text-[9.5px] whitespace-nowrap">
                                                {g.auditAlertCode === 'EXCESS_GUARANTEE' ? (
                                                    <span className="px-1 rounded-xs text-amber-900 bg-amber-100 font-bold">२+ जामीन</span>
                                                ) : g.auditAlertCode === 'DEFAULTER_GUARANTOR' ? (
                                                    <span className="px-1 rounded-xs text-rose-800 bg-rose-100 font-bold">थकीत</span>
                                                ) : (
                                                    <span className="text-emerald-800 font-semibold">नियमित</span>
                                                )}
                                            </td>
                                        </tr>

                                        {/* Collapsible Compact Sub-Table for Guarantor's Loans */}
                                        {isExpanded && loans.length > 0 && (
                                            <tr>
                                                <td colSpan={8} className="p-0 border border-slate-300 bg-slate-50/40">
                                                    <div className="px-4 py-1">
                                                        <table className="w-full text-[10px] leading-tight border-collapse border border-slate-300 bg-white">
                                                            <thead>
                                                                <tr className="bg-slate-100 text-slate-900 font-bold text-center whitespace-nowrap">
                                                                    <th className="border border-slate-300 py-0.5 px-1 w-6">#</th>
                                                                    <th className="border border-slate-300 py-0.5 px-1.5">कर्ज खाते क्र.</th>
                                                                    <th className="border border-slate-300 py-0.5 px-1.5 text-left">मुख्य कर्जदार</th>
                                                                    <th className="border border-slate-300 py-0.5 px-1.5 text-left">कर्ज योजना</th>
                                                                    <th className="border border-slate-300 py-0.5 px-1 text-center">दिनांक</th>
                                                                    <th className="border border-slate-300 py-0.5 px-1.5 text-right">मंजूर (₹)</th>
                                                                    <th className="border border-slate-300 py-0.5 px-1.5 text-right">मुद्दल (₹)</th>
                                                                    <th className="border border-slate-300 py-0.5 px-1.5 text-right">व्याज (₹)</th>
                                                                    <th className="border border-slate-300 py-0.5 px-1.5 text-right font-bold">एकूण बाकी (₹)</th>
                                                                    <th className="border border-slate-300 py-0.5 px-1 text-center">स्थान</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {loans.map((l, lIdx) => (
                                                                    <tr key={lIdx} className="hover:bg-amber-50/40 border-b border-slate-200 whitespace-nowrap">
                                                                        <td className="border border-slate-300 py-0.5 px-1 text-center font-mono">{lIdx + 1}</td>
                                                                        <td className="border border-slate-300 py-0.5 px-1.5 text-center font-mono font-bold text-primary">
                                                                            {l.loanAccountNo}
                                                                            {l.legacyAccountNumber && <span className="ml-1 text-[9px] text-purple-800">({l.legacyAccountNumber})</span>}
                                                                        </td>
                                                                        <td className="border border-slate-300 py-0.5 px-1.5 font-semibold text-slate-900">
                                                                            {l.borrowerName} {l.borrowerCode && <span className="text-[9.5px] text-slate-500 font-mono">({l.borrowerCode})</span>}
                                                                        </td>
                                                                        <td className="border border-slate-300 py-0.5 px-1.5 text-slate-800">{l.loanType}</td>
                                                                        <td className="border border-slate-300 py-0.5 px-1 text-center font-mono">
                                                                            {l.disbursementDateDisplay || formatDisplayDate(l.disbursementDate)}
                                                                        </td>
                                                                        <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono">{l.sanctionedAmount ? fmtNum(l.sanctionedAmount) : '-'}</td>
                                                                        <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono">{fmtNum(l.principalBalance)}</td>
                                                                        <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono">{fmtNum(l.interestBalance)}</td>
                                                                        <td className="border border-slate-300 py-0.5 px-1.5 text-right font-mono font-bold text-emerald-900 bg-emerald-50/25">{fmtNum(l.currentBalance)}</td>
                                                                        <td className="border border-slate-300 py-0.5 px-1 text-center text-[9.5px] font-semibold text-slate-700" title={l.guarantorType}>
                                                                            {formatShortPosition(l.guarantorType)}
                                                                        </td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                        <tfoot>
                            <tr className="bg-slate-100 font-black text-slate-950 border-t-2 border-slate-800 text-[10.5px] whitespace-nowrap">
                                <td colSpan={4} className="border border-slate-400 py-1 px-2 text-right">
                                    एकूण एकत्रित बाकी (Grand Total):
                                </td>
                                <td className="border border-slate-400 py-1 px-1.5 text-center text-primary print:text-slate-950 font-bold">
                                    {totalGuaranteedLoansCount} खाती
                                </td>
                                <td className="border border-slate-400 py-1 px-1.5 text-right font-mono font-bold">
                                    ₹{fmtNum(totalSanctionedAmtSum)}
                                </td>
                                <td className="border border-slate-400 py-1 px-1.5 text-right font-mono text-emerald-900 font-black bg-emerald-100/50">
                                    ₹{fmtNum(totalCurrentBalSum)}
                                </td>
                                <td className="border border-slate-400 py-1 px-1.5 text-center text-[10px] text-slate-600 font-semibold">
                                    {totalGuarantorsCount} जामीनदार
                                </td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            )}

            {/* 3. COMPACT STATUTORY CO-OPERATIVE AUDIT NOTES */}
            <div className="mt-2.5 px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-xs text-[10px] text-slate-700 leading-snug">
                <div className="font-bold text-slate-900 flex items-center gap-1 mb-0.5">
                    <Shield size={11} className="text-primary" />
                    <span>वैधानिक लेखापरीक्षण मार्गदर्शक सूचना:</span>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-0.5">
                    <span>• <strong>जामीन मर्यादा:</strong> एका सभासदास सर्वसाधारणपणे कमाल २ कर्जास जामीन राहता येते (२+ जामीन आक्षेपार्ह).</span>
                    <span>• <strong>थकीत प्रतिबंध:</strong> स्वतःचे कर्ज थकीत (Overdue/NPA) असल्यास जामीनदार म्हणून वैधानिक बंदी आहे.</span>
                </div>
            </div>
        </CbsReportLayout>
    );
};

export default GuarantorReport;
