import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { 
    X, Edit2, Trash2, Search, Filter, RefreshCw, FileText, 
    Layers, User, Calendar, CreditCard, Banknote, ShieldAlert, 
    CheckCircle2, FileSpreadsheet, Eye, IndianRupee, Landmark, Award
} from 'lucide-react';
import * as XLSX from 'xlsx';
import ShareCertificatePreview from './ShareCertificatePreview';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';

interface Props {
    onClose: () => void;
    onEdit?: (disbursement: any) => void;
    onDelete?: (id: number) => void;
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

const format14DigitDisplay = (num?: string) => {
    if (!num) return '-';
    const clean = num.replace(/\D/g, '');
    if (clean.length === 14) {
        return `${clean.substring(0, 3)}-${clean.substring(3, 3)}-${clean.substring(6, 7)}-${clean.substring(13, 1)}`;
    }
    return num;
};

const LoanDistributionListModal: React.FC<Props> = ({ onClose, onEdit, onDelete }) => {
    const { user, globalBranchId } = useAuth();
    const isHOUser = isHeadOfficeUser(user);
    const lockedBranchId = getLockedBranchId(user);
    const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

    const [selectedBranchId, setSelectedBranchId] = useState<string>(
        effectiveBranch === null ? 'all' : String(effectiveBranch)
    );
    const [branches, setBranches] = useState<any[]>([]);
    const [disbursements, setDisbursements] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedLoanType, setSelectedLoanType] = useState('');
    const [selectedPaymentMode, setSelectedPaymentMode] = useState('');
    const [selectedCertificate, setSelectedCertificate] = useState<any | null>(null);
    const [fetchingCertId, setFetchingCertId] = useState<number | null>(null);
    const [page, setPage] = useState<number>(1);
    const pageSize = 50;
    const [totalCount, setTotalCount] = useState<number>(0);

    useEffect(() => {
        axios.get('/api/Branches').then(res => setBranches(res.data || [])).catch(console.error);
    }, []);

    useEffect(() => {
        const timer = setTimeout(() => {
            fetchData(selectedBranchId, page);
        }, searchTerm ? 250 : 0);
        return () => clearTimeout(timer);
    }, [selectedBranchId, page, searchTerm, selectedLoanType, selectedPaymentMode]);

    const buildQueryParams = (targetBranch?: string, targetPage?: number, overridePageSize?: number) => {
        const b = targetBranch !== undefined ? targetBranch : selectedBranchId;
        const params: Record<string, any> = {
            page: targetPage ?? page,
            pageSize: overridePageSize !== undefined ? overridePageSize : pageSize
        };
        if (b && b !== 'all') params.branchId = b;
        if (searchTerm.trim()) params.search = searchTerm.trim();
        if (selectedLoanType.trim()) params.loanType = selectedLoanType.trim();
        if (selectedPaymentMode.trim()) params.paymentMode = selectedPaymentMode.trim();
        return params;
    };

    const fetchData = async (targetBranch?: string, targetPage?: number) => {
        try {
            setLoading(true);
            const params = buildQueryParams(targetBranch, targetPage);
            const res = await axios.get('/api/LoanDisbursements', { params });
            const list = Array.isArray(res.data) ? res.data : [];
            const rawHeader = res.headers?.['x-total-count'];
            const headerCount = rawHeader !== undefined && rawHeader !== null && String(rawHeader).trim() !== '' ? Number(rawHeader) : NaN;
            setTotalCount(Number.isFinite(headerCount) && headerCount >= 0 ? headerCount : list.length);
            setDisbursements(list);
        } catch (error) {
            console.error('Error fetching disbursements:', error);
        } finally {
            setLoading(false);
        }
    };

    const handlePrintShareCertificate = async (disbursementId: number) => {
        try {
            setFetchingCertId(disbursementId);
            const res = await axios.get(`/api/ShareCertificates/ByDisbursement/${disbursementId}`);
            if (res.data) {
                setSelectedCertificate(res.data);
            } else {
                alert('या वितरणासाठी शेअर प्रमाणपत्र आढळले नाही.');
            }
        } catch (err: any) {
            console.error('Error fetching share certificate:', err);
            const msg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : 'शेअर प्रमाणपत्र लोड करताना त्रुटी आली.');
            alert(msg);
        } finally {
            setFetchingCertId(null);
        }
    };

    const getBorrowerName = (d: any) => {
        const acc = d.loanAccount || {};
        const cust = acc.customer || acc.loanApplication?.customer;
        if (cust) {
            return `${cust.firstName || ''} ${cust.middleName ? cust.middleName + ' ' : ''}${cust.lastName || ''}`.trim();
        }
        return '-';
    };

    const getBorrowerCif = (d: any) => {
        const acc = d.loanAccount || {};
        const cust = acc.customer || acc.loanApplication?.customer;
        return cust?.cifNo || '';
    };

    const getBorrowerCode = (d: any) => {
        const acc = d.loanAccount || {};
        const cust = acc.customer || acc.loanApplication?.customer;
        return cust?.customerNo || cust?.cifNo || acc.member?.memberCode || '';
    };

    const getGuarantor1Name = (d: any) => {
        const acc = d.loanAccount || {};
        const g1 = acc.guarantor1Customer || acc.loanApplication?.guarantor1Customer || acc.coCustomer || acc.loanApplication?.coCustomer;
        if (g1) return `${g1.firstName || ''} ${g1.middleName ? g1.middleName + ' ' : ''}${g1.lastName || ''}`.trim();
        return '-';
    };

    const getGuarantor2Name = (d: any) => {
        const acc = d.loanAccount || {};
        const g2 = acc.guarantor2Customer || acc.loanApplication?.guarantor2Customer || acc.coCustomer2 || acc.loanApplication?.coCustomer2;
        if (g2) return `${g2.firstName || ''} ${g2.middleName ? g2.middleName + ' ' : ''}${g2.lastName || ''}`.trim();
        return '-';
    };

    const getBranchName = (d: any) => {
        const bId = d.branchID || d.loanAccount?.branchID || 1;
        return d.branch?.branchName || d.loanAccount?.branch?.branchName || branches.find(b => b.branchID === bId)?.branchName || `शाखा क्र. ${bId}`;
    };

    const getBranchCode = (d: any) => {
        const bId = d.branchID || d.loanAccount?.branchID || 1;
        return d.branch?.branchCode || d.loanAccount?.branch?.branchCode || branches.find(b => b.branchID === bId)?.branchCode || 'HO';
    };

    const filteredData = disbursements.filter(d => {
        const term = searchTerm.toLowerCase().trim();
        const bName = getBorrowerName(d).toLowerCase();
        const bCif = getBorrowerCif(d).toLowerCase();
        const bCode = getBorrowerCode(d).toLowerCase();
        const g1 = getGuarantor1Name(d).toLowerCase();
        const g2 = getGuarantor2Name(d).toLowerCase();
        const accNo = (d.loanAccount?.loanAccountNo || '').toLowerCase();

        const matchesTerm = !term || (
            bName.includes(term) ||
            bCif.includes(term) ||
            bCode.includes(term) ||
            g1.includes(term) ||
            g2.includes(term) ||
            accNo.includes(term)
        );

        const matchesType = !selectedLoanType || (
            (d.loanAccount?.loanRate?.loanType || '').toLowerCase().includes(selectedLoanType.toLowerCase()) ||
            (d.loanAccount?.loanRate?.shortName || '').toLowerCase().includes(selectedLoanType.toLowerCase())
        );

        const matchesMode = !selectedPaymentMode || (
            (d.paymentMode || '').toLowerCase() === selectedPaymentMode.toLowerCase()
        );

        return matchesTerm && matchesType && matchesMode;
    });

    const handleDelete = async (id: number) => {
        if (window.confirm("तुम्हाला हे कर्ज वितरण कायमचे डिलीट करायचे आहे का?")) {
            try {
                await axios.delete(`/api/LoanDisbursements/${id}`);
                await fetchData();
                if (onDelete) onDelete(id);
            } catch (error: any) {
                console.error('Error deleting disbursement:', error);
                const msg = error.response?.data?.message || (typeof error.response?.data === 'string' ? error.response.data : error.message);
                alert(msg || "कर्ज वितरण डिलीट करताना त्रुटी आली.");
            }
        }
    };

    const handleExportExcel = async () => {
        let rowsToExport = filteredData;
        if (totalCount > filteredData.length) {
            try {
                const res = await axios.get('/api/LoanDisbursements', {
                    params: buildQueryParams(selectedBranchId, 1, 0)
                });
                if (Array.isArray(res.data) && res.data.length > 0) {
                    rowsToExport = res.data;
                }
            } catch (err) {
                console.error('Full export fetch failed, exporting current page:', err);
            }
        }
        if (rowsToExport.length === 0) {
            alert('एक्सपोर्ट करण्यासाठी कोणतीही माहिती उपलब्ध नाही.');
            return;
        }

        const exportRows = rowsToExport.map((d, index) => {
            const acc = d.loanAccount || {};
            const totalDeds = (d.deductions || []).reduce((s: number, item: any) => s + (item.amount || 0), 0);
            return {
                "अ.क्र.": index + 1,
                "शाखा": getBranchName(d),
                "शाखा कोड": getBranchCode(d),
                "वितरण क्र.": d.loanDisbursementID,
                "कर्ज खाते क्र.": acc.loanAccountNo || `L-${d.loanAccountID}`,
                "सभासद कोड": getBorrowerCode(d) || '-',
                "CIF क्र.": getBorrowerCif(d) || '-',
                "कर्जदार नाव": getBorrowerName(d),
                "जामीनदार १": getGuarantor1Name(d),
                "जामीनदार २": getGuarantor2Name(d),
                "कर्ज योजना": acc.loanRate?.shortName || acc.loanRate?.loanType || '-',
                "मंजूर रक्कम ₹": acc.sanctionedAmount || d.sanctionedAmount || 0,
                "वाटप रक्कम ₹": d.disbursementAmount || 0,
                "वितरण दिनांक": formatDateSafe(d.disbursementDate),
                "हप्ता रक्कम ₹": acc.installmentAmount || 0,
                "व्याजदर (%)": acc.interestRate || 0,
                "हप्ते संख्या": acc.noOfInstallments || '-',
                "एकूण कपात ₹": totalDeds,
                "निव्वळ अदा ₹": d.netAmountPaid || 0,
                "पेमेंट पद्धत": d.paymentMode || 'Cash',
                "शेरा": d.remarks || '-'
            };
        });

        const ws = XLSX.utils.json_to_sheet(exportRows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Loan_Disbursements");
        XLSX.writeFile(wb, `Loan_Disbursement_Register_${new Date().toISOString().split('T')[0]}.xlsx`);
    };

    const totalFilteredDisbursed = filteredData.reduce((s, d) => s + (d.disbursementAmount || 0), 0);
    const totalFilteredNetPaid = filteredData.reduce((s, d) => s + (d.netAmountPaid || 0), 0);

    return (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150 font-sans">
            <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-[96vw] xl:max-w-[92vw] w-full max-h-[92vh] flex flex-col overflow-hidden">
                
                {/* Modal Header (Matching LoanApplicationMaster.tsx) */}
                <div className="bg-primary text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-primary/20">
                    <div className="flex items-center gap-2">
                        <Landmark className="w-5 h-5 text-white" />
                        <h2 className="text-sm font-bold flex items-center gap-2">
                            <span>नोंदवलेली कर्ज वितरण यादी (Loan Disbursement Register)</span>
                            <span className="bg-white/20 text-white text-[10px] px-2 py-0.5 rounded-full font-mono">
                                {totalCount || filteredData.length} नोंदी
                            </span>
                        </h2>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => fetchData(selectedBranchId, page)}
                            className="text-white/80 hover:text-white hover:bg-white/10 p-1 rounded-sm transition-colors cursor-pointer"
                            title="रिफ्रेश करा"
                        >
                            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
                        </button>
                        <button 
                            type="button" 
                            onClick={onClose} 
                            className="text-white/80 hover:text-white hover:bg-white/10 p-1 rounded-sm transition-colors cursor-pointer"
                            title="बंद करा (Close)"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>
                
                {/* Modal Filter Toolbar (Matching LoanApplicationMaster.tsx) */}
                <div className="p-2.5 bg-slate-50 border-b border-gray-200 flex flex-wrap justify-between items-center gap-2 shrink-0 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative">
                            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2" />
                            <input 
                                type="text" 
                                placeholder="खाते क्र., सभासद नाव, कोड किंवा CIF शोधा..." 
                                value={searchTerm}
                                onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                                className="pl-8 pr-6 py-1 border border-gray-300 rounded-sm text-xs h-[30px] w-64 lg:w-80 focus:outline-none focus:border-primary bg-white shadow-2xs"
                            />
                            {searchTerm && (
                                <button 
                                    onClick={() => { setSearchTerm(''); setPage(1); }} 
                                    className="absolute right-2.5 top-1.5 text-gray-400 hover:text-gray-600 text-xs cursor-pointer"
                                >
                                    ✕
                                </button>
                            )}
                        </div>

                        <div className="flex items-center gap-1">
                            <label className="text-gray-600 font-bold text-[11px] shrink-0">शाखा:</label>
                            <select 
                                className="border border-gray-300 px-2 py-1 rounded-sm text-xs h-[30px] bg-white focus:outline-none focus:border-primary shadow-2xs font-medium"
                                value={selectedBranchId}
                                onChange={(e) => { setSelectedBranchId(e.target.value); setPage(1); }}
                                disabled={!isHOUser}
                            >
                                {isHOUser && <option value="all">सर्व शाखा (All Branches)</option>}
                                {(lockedBranchId ? branches.filter((b: any) => b.branchID === lockedBranchId) : branches).map((b: any) => (
                                    <option key={b.branchID} value={b.branchID}>
                                        {b.branchName} ({b.branchCode})
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="flex items-center gap-1">
                            <label className="text-gray-600 font-bold text-[11px] shrink-0">कर्ज प्रकार:</label>
                            <select 
                                className="border border-gray-300 px-2 py-1 rounded-sm text-xs h-[30px] bg-white focus:outline-none focus:border-primary shadow-2xs font-medium"
                                value={selectedLoanType}
                                onChange={(e) => { setSelectedLoanType(e.target.value); setPage(1); }}
                            >
                                <option value="">सर्व कर्ज प्रकार (All)</option>
                                <option value="वैयक्तिक">वैयक्तिक कर्ज</option>
                                <option value="तारण">तारण कर्ज</option>
                                <option value="वाहन">वाहन कर्ज</option>
                                <option value="सोने">सोने तारण कर्ज</option>
                                <option value="व्यावसायिक">व्यावसायिक कर्ज</option>
                            </select>
                        </div>

                        <div className="flex items-center gap-1">
                            <label className="text-gray-600 font-bold text-[11px] shrink-0">पेमेंट:</label>
                            <select 
                                className="border border-gray-300 px-2 py-1 rounded-sm text-xs h-[30px] bg-white focus:outline-none focus:border-primary shadow-2xs font-medium"
                                value={selectedPaymentMode}
                                onChange={(e) => { setSelectedPaymentMode(e.target.value); setPage(1); }}
                            >
                                <option value="">सर्व पद्धती</option>
                                <option value="Cash">Cash (रोख)</option>
                                <option value="Bank">Bank Transfer</option>
                                <option value="Cheque">Cheque</option>
                                <option value="Saving Transfer">Saving Transfer</option>
                            </select>
                        </div>

                        {(searchTerm || selectedLoanType || selectedPaymentMode || (isHOUser && selectedBranchId !== 'all')) && (
                            <button 
                                onClick={() => { setSearchTerm(''); setSelectedLoanType(''); setSelectedPaymentMode(''); if (isHOUser) setSelectedBranchId('all'); setPage(1); }} 
                                className="text-gray-500 hover:text-gray-800 text-xs font-semibold px-2 py-1 bg-gray-200 hover:bg-gray-300 rounded-sm transition cursor-pointer"
                            >
                                ✕ फिल्टर काढा
                            </button>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                        <div className="hidden sm:flex items-center gap-3 text-gray-700 text-[11px] font-medium bg-white px-2.5 py-1 border border-gray-200 rounded-sm shadow-2xs">
                            <span>वाटप{totalCount > pageSize ? ' (या पानावर)' : ''}: <strong className="text-[#5A1A14] font-mono font-bold">₹{totalFilteredDisbursed.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</strong></span>
                            <span className="text-gray-300">|</span>
                            <span>निव्वळ अदा{totalCount > pageSize ? ' (या पानावर)' : ''}: <strong className="text-emerald-800 font-mono font-bold">₹{totalFilteredNetPaid.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</strong></span>
                        </div>

                        <button
                            type="button"
                            onClick={handleExportExcel}
                            disabled={filteredData.length === 0}
                            className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1 rounded-sm text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer h-[30px]"
                            title="एक्सेल फाइल डाउनलोड करा"
                        >
                            <FileSpreadsheet size={13} />
                            <span>एक्सेल एक्सपोर्ट</span>
                        </button>
                    </div>
                </div>

                {/* Modal Table Content */}
                <div className="flex-1 overflow-hidden flex flex-col p-2 bg-slate-100 min-h-0">
                    <div className="flex-1 overflow-x-auto overflow-y-auto bg-white rounded-sm shadow-xs border border-gray-200">
                        <table className="w-full text-left border-collapse min-w-[1850px] text-[11px] leading-tight">
                            <thead className="bg-[#5A1A14] sticky top-0 z-10 shadow-2xs text-amber-50 font-bold border-b border-amber-400/30">
                                <tr>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-center w-24 whitespace-nowrap">कृती</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-center w-10 whitespace-nowrap">अ.क्र.</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">शाखा</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">खाते क्र. व टप्पा</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">कर्जदार सभासद नाव</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-left bg-amber-50/70 text-amber-950 whitespace-nowrap">जामीनदार १</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-left bg-amber-50/70 text-amber-950 whitespace-nowrap">जामीनदार २</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">कर्ज प्रकार</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">मंजूर रक्कम ₹</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-right bg-amber-50/70 text-[#4A1410] whitespace-nowrap">वाटप रक्कम ₹</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">वितरण दिनांक</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">हप्ता रक्कम ₹</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">व्याजदर (%)</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">हप्ते संख्या</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-right text-rose-200 whitespace-nowrap">एकूण कपात ₹</th>
                                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-right bg-emerald-50/70 text-emerald-950 whitespace-nowrap">निव्वळ अदा ₹</th>
                                    <th className="px-2 py-1.5 text-left w-28 whitespace-nowrap">पेमेंट पद्धत</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-amber-100 text-[11px] bg-white">
                                {loading ? (
                                    <tr>
                                        <td colSpan={17} className="text-center py-12 text-gray-500">
                                            <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary mb-2" />
                                            <span>माहिती लोड होत आहे...</span>
                                        </td>
                                    </tr>
                                ) : filteredData.length === 0 ? (
                                    <tr>
                                        <td colSpan={17} className="text-center py-12 text-gray-400">
                                            <FileText className="w-8 h-8 mx-auto mb-1.5 opacity-40" />
                                            <span>कोणतीही कर्ज वितरण नोंद सापडली नाही.</span>
                                        </td>
                                    </tr>
                                ) : (
                                    filteredData.map((d, index) => {
                                        const acc = d.loanAccount || {};
                                        const g1Name = getGuarantor1Name(d);
                                        const g2Name = getGuarantor2Name(d);
                                        
                                        const accountDisbursements = disbursements
                                            .filter(x => x.loanAccountID === d.loanAccountID)
                                            .sort((a, b) => new Date(a.disbursementDate).getTime() - new Date(b.disbursementDate).getTime() || a.loanDisbursementID - b.loanDisbursementID);
                                        
                                        const trancheIdx = accountDisbursements.findIndex(x => x.loanDisbursementID === d.loanDisbursementID);
                                        const trancheNo = trancheIdx >= 0 ? trancheIdx + 1 : 1;
                                        const hasMultipleTranches = accountDisbursements.length > 1;

                                        const totalDeds = (d.deductions || []).reduce((s: number, item: any) => s + (item.amount || 0), 0);

                                        return (
                                            <tr key={d.loanDisbursementID} className="hover:bg-primary/5 transition-colors">
                                                <td className="px-2 py-1 border-r border-gray-200 text-center whitespace-nowrap align-middle">
                                                    <div className="flex items-center justify-center gap-1">
                                                        <button 
                                                            type="button" 
                                                            onClick={() => onEdit && onEdit(d)} 
                                                            className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer"
                                                            title="वितरण फॉर्ममध्ये लोड करा (Edit)"
                                                        >
                                                            <Edit2 className="w-3 h-3" />
                                                            <span>सुधारा</span>
                                                        </button>
                                                        <button 
                                                            type="button" 
                                                            onClick={() => handleDelete(d.loanDisbursementID)} 
                                                            className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer"
                                                            title="वितरण डिलीट करा (Delete)"
                                                        >
                                                            <Trash2 className="w-3 h-3" />
                                                            <span>बाद</span>
                                                        </button>
                                                        {(d.shareDeduction > 0 || (d.deductions && d.deductions.some((x: any) => (x.amount > 0 && ((x.ledger?.ledgerName || '').toLowerCase().includes('share') || (x.ledger?.ledgerName || '').includes('भाग')))))) && (
                                                            <button 
                                                                type="button" 
                                                                onClick={() => handlePrintShareCertificate(d.loanDisbursementID)} 
                                                                disabled={fetchingCertId === d.loanDisbursementID}
                                                                className="px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer shadow-2xs"
                                                                title="शेअर प्रमाणपत्र प्रिंट करा"
                                                            >
                                                                <Award className="w-3 h-3 text-emerald-600" />
                                                                <span>{fetchingCertId === d.loanDisbursementID ? '...' : 'प्रमाणपत्र'}</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-2 py-1 text-center text-gray-500 font-mono text-[11px] border-r border-gray-200 align-middle">
                                                    {(page - 1) * pageSize + index + 1}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 whitespace-nowrap align-middle">
                                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-[#7C2418] border border-amber-200">
                                                        {getBranchName(d)}
                                                    </span>
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 font-mono align-middle">
                                                    <div className="font-bold text-gray-900 tracking-tight">{format14DigitDisplay(acc.loanAccountNo) || `L-${d.loanAccountID}`}</div>
                                                    {acc.legacyAccountNumber && (
                                                        <div className="text-[9.5px] text-amber-950 bg-amber-100 border border-amber-300 rounded px-1.5 py-0.2 mt-0.5 font-bold inline-block">
                                                            जुना क्र: {acc.legacyAccountNumber}
                                                        </div>
                                                    )}
                                                    {hasMultipleTranches && (
                                                        <span className="inline-block text-[9px] bg-amber-100 text-amber-900 font-bold px-1.5 py-0.2 rounded border border-amber-300 mt-0.5 ml-1">
                                                            टप्पा {trancheNo}/{accountDisbursements.length}
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 align-middle">
                                                    <div className="font-bold text-primary">{getBorrowerName(d)}</div>
                                                    <div className="flex items-center gap-1.5 text-[10px] text-gray-500 font-mono mt-0.5">
                                                        {getBorrowerCode(d) && <span>कोड: {getBorrowerCode(d)}</span>}
                                                        {getBorrowerCif(d) && <span>CIF: {getBorrowerCif(d)}</span>}
                                                    </div>
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-amber-950 bg-amber-50/30 font-medium align-middle">
                                                    {g1Name}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-amber-950 bg-amber-50/30 font-medium align-middle">
                                                    {g2Name}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 font-semibold text-gray-700 align-middle">
                                                    {acc.loanRate?.shortName || acc.loanRate?.loanType || '-'}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-right font-mono font-bold text-gray-800 align-middle">
                                                    ₹{(acc.sanctionedAmount || d.sanctionedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-right font-mono font-black text-[#5A1A14] bg-amber-50/30 align-middle">
                                                    ₹{(d.disbursementAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-center font-mono text-[11px] font-semibold text-gray-700 align-middle">
                                                    {formatDateSafe(d.disbursementDate)}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-right font-mono font-bold text-gray-700 align-middle">
                                                    ₹{(acc.installmentAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-center font-mono font-semibold align-middle">
                                                    {acc.interestRate}%
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-center font-mono font-semibold align-middle">
                                                    {acc.noOfInstallments || '-'}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-right font-mono font-bold text-red-600 align-middle">
                                                    ₹{totalDeds.toFixed(2)}
                                                </td>
                                                <td className="px-2 py-1 border-r border-gray-200 text-right font-mono font-black text-emerald-800 bg-emerald-50/30 align-middle">
                                                    ₹{(d.netAmountPaid || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="px-2 py-1 font-medium align-middle">
                                                    <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-gray-100 border border-gray-200">
                                                        {d.paymentMode || 'Cash'}
                                                    </span>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Modal Footer (Matching LoanApplicationMaster.tsx) */}
                <div className="bg-slate-50 px-4 py-2 border-t border-gray-200 flex flex-wrap justify-between items-center gap-2 text-xs shrink-0">
                    <span className="text-gray-500 font-medium">
                        दाखवलेल्या नोंदी: <strong>{filteredData.length}</strong> / एकूण <strong>{totalCount || filteredData.length}</strong>
                    </span>
                    <div className="flex items-center gap-2">
                        {totalCount > pageSize && (
                            <div className="flex items-center gap-1.5 mr-2">
                                <button
                                    type="button"
                                    disabled={page <= 1 || loading}
                                    onClick={() => setPage(p => Math.max(1, p - 1))}
                                    className="px-2.5 py-1 bg-white border border-gray-300 rounded-sm text-xs font-bold text-gray-700 hover:bg-gray-100 disabled:opacity-40 cursor-pointer"
                                >
                                    मागील
                                </button>
                                <span className="text-[11px] font-mono font-bold text-gray-700 px-1">
                                    पृष्ठ {page} / {Math.max(1, Math.ceil(totalCount / pageSize))}
                                </span>
                                <button
                                    type="button"
                                    disabled={page >= Math.ceil(totalCount / pageSize) || loading}
                                    onClick={() => setPage(p => p + 1)}
                                    className="px-2.5 py-1 bg-white border border-gray-300 rounded-sm text-xs font-bold text-gray-700 hover:bg-gray-100 disabled:opacity-40 cursor-pointer"
                                >
                                    पुढील
                                </button>
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-sm text-xs transition cursor-pointer"
                        >
                            बंद करा (Close)
                        </button>
                    </div>
                </div>
            </div>

            {/* 🖨️ SHARE CERTIFICATE PREVIEW MODAL */}
            {selectedCertificate && (
                <ShareCertificatePreview 
                    certificate={selectedCertificate} 
                    onClose={() => setSelectedCertificate(null)} 
                />
            )}
        </div>
    );
};

export default LoanDistributionListModal;
