import React, { useState, useEffect, useRef } from 'react';
import api from '../utils/api';
import { toast } from 'react-hot-toast';
import {
  Coins,
  Layers,
  CheckCircle,
  XCircle,
  RotateCcw,
  Save,
  Edit2,
  Trash2,
  Search,
  FileSpreadsheet,
  X,
  Plus,
  IndianRupee,
  Calendar,
  UserCheck,
  BookOpen,
  User,
  CheckCircle2,
  Printer,
  Sparkles,
  ShieldCheck,
  ArrowRight,
  Upload,
  Download,
  Building2
} from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import CustomerSearchSelect, { CustomerSearchSelectHandle } from './common/CustomerSearchSelect';
import { getCachedMasterArray, safeArray, filterSchemesForBranch } from '../utils/apiCache';
import * as XLSX from 'xlsx';
import CbsDateInput from './common/CbsDateInput';
import { useOpeningBalanceLock } from '../hooks/useOpeningBalanceLock';
import OpeningBalanceLockBanner from './OpeningBalanceLockBanner';
import { useAuth } from '../context/AuthContext';
import { getLockedBranchId, isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';

export default function PigmyOpeningBalance() {
  const obLock = useOpeningBalanceLock();
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const activeBranchId = resolveWriteBranchId(user, globalBranchId);

  const [branches, setBranches] = useState<any[]>(
    () => getCachedMasterArray<any>('/api/Branches')
  );
  const [customers, setCustomers] = useState<any[]>(
    () => getCachedMasterArray<any>('/api/Customers')
  );
  const [schemes, setSchemes] = useState<any[]>(
    () => filterSchemesForBranch(getCachedMasterArray<any>('/api/PigmySchemes'), activeBranchId)
  );
  const [agents, setAgents] = useState<any[]>(
    () => getCachedMasterArray<any>('/api/PigmyAgents')
  );
  const [financialYears, setFinancialYears] = useState<any[]>(
    () => getCachedMasterArray<any>('/api/FinancialYears')
  );
  const [migratedAccounts, setMigratedAccounts] = useState<any[]>(
    () => getCachedMasterArray<any>('/api/PigmyAccounts').filter((a: any) => Number(a?.openingBalance || 0) > 0 || Boolean(a?.asOfDate))
  );
  const [showMigratedModal, setShowMigratedModal] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [modalSchemeFilter, setModalSchemeFilter] = useState('ALL');
  const [modalAgentFilter, setModalAgentFilter] = useState('ALL');
  const [modalBranchFilter, setModalBranchFilter] = useState<string>(() => (isHOUser ? 'ALL' : String(activeBranchId)));
  const [selectedAccountIds, setSelectedAccountIds] = useState<number[]>([]);
  const [bulkTargetBranchId, setBulkTargetBranchId] = useState<string>('');
  const [bulkRegenerateAccNo, setBulkRegenerateAccNo] = useState<boolean>(true);
  const [bulkReassigning, setBulkReassigning] = useState<boolean>(false);
  const [editingAccountId, setEditingAccountId] = useState<number | null>(null);
  const [successModalData, setSuccessModalData] = useState<any | null>(null);
  const [glRecon, setGlRecon] = useState<any | null>(null);
  const [reconciling, setReconciling] = useState(false);

  const importFileInputRef = useRef<HTMLInputElement>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [rawExcelImportData, setRawExcelImportData] = useState<{ fileName: string; rawRows: any[] } | null>(null);
  const [excelImportPreview, setExcelImportPreview] = useState<{
    fileName: string;
    defaultBranchID: number;
    rows: Array<{
      rowNumber: number;
      branchCodeOrName: string;
      branchID?: number;
      branchName: string;
      customerCif: string;
      customerID?: number;
      customerName: string;
      schemeCodeOrName: string;
      pigmySchemeID?: number;
      schemeName: string;
      agentCodeOrName: string;
      pigmyAgentID?: number;
      agentName: string;
      legacyAccountNumber: string;
      openingDate: string;
      openingBalance: number;
      openingPayableInterest: number;
      dailyDepositAmount: number;
      financialYear: string;
      asOfDate: string;
      isValid: boolean;
      error?: string;
    }>;
    branchSummary: Array<{ branchId: number; branchName: string; count: number; totalBalance: number }>;
    schemeSummary: Array<{ schemeId: number; schemeName: string; count: number; totalBalance: number; totalPayable: number }>;
  } | null>(null);

  const formContainerRef = useRef<HTMLDivElement>(null);
  const customerSelectRef = useRef<CustomerSearchSelectHandle>(null);
  const balanceInputRef = useRef<HTMLInputElement>(null);
  
  const [formData, setFormData] = useState({
    customerID: '',
    branchID: String(activeBranchId),
    pigmySchemeID: '',
    pigmyAgentID: '',
    legacyAccountNumber: '',
    openingDate: new Date().toISOString().split('T')[0],
    openingBalance: '',
    openingPayableInterest: '',
    financialYear: '2025-2026',
    asOfDate: new Date().toISOString().split('T')[0]
  });

  const [loading, setLoading] = useState(false);

  const getBranchLabel = (branchId?: number | string | null, fallbackName?: string | null): string => {
    const numId = Number(branchId || 0);
    const matched = safeArray(branches).find((b: any) => Number(b.branchID) === numId);
    if (matched) {
      return matched.branchCode ? `${matched.branchCode} - ${matched.branchName}` : matched.branchName;
    }
    if (fallbackName) return fallbackName;
    if (user?.branchID && Number(user.branchID) === numId && user.branchName) return user.branchName;
    return numId > 0 ? `शाखा #${numId}` : '-';
  };

  const getBranchDisplayName = (acc: any): string => {
    if (acc?.branch?.branchName) return acc.branch.branchName;
    if (acc?.branchName) return acc.branchName;
    const matched = safeArray(branches).find((b: any) => Number(b.branchID) === Number(acc?.branchID || 0));
    if (matched?.branchName) return matched.branchName;
    if (acc?.branchID && Number(user?.branchID) === Number(acc.branchID) && user?.branchName) return user.branchName;
    return acc?.branchID ? `शाखा #${acc.branchID}` : '-';
  };

  useEffect(() => {
    fetchMasters();
    const timer = setTimeout(() => {
      fetchGlReconciliation(activeBranchId);
    }, 40);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!editingAccountId) {
      const nextBranch = resolveWriteBranchId(user, globalBranchId);
      setFormData(prev => (String(prev.branchID) === String(nextBranch) ? prev : { ...prev, branchID: String(nextBranch) }));
      fetchGlReconciliation(nextBranch);
      if (!isHOUser) {
        setModalBranchFilter(String(nextBranch));
      }
    }
  }, [user?.branchID, globalBranchId]);

  const fetchGlReconciliation = async (branchIdOverride?: string | number) => {
    try {
      setReconciling(true);
      const targetBranch = Number(branchIdOverride ?? formData.branchID ?? activeBranchId);
      const q = Number.isFinite(targetBranch) && targetBranch > 0 ? `?branchId=${targetBranch}` : '';
      const res = await api.get(`/api/PigmyAccounts/GlReconciliation${q}`);
      if (res.data) setGlRecon(res.data);
    } catch (error) {
      console.error('Failed to fetch Pigmy GL reconciliation', error);
    } finally {
      setReconciling(false);
    }
  };

  const handleSyncAllGl = async () => {
    if (obLock.isLocked) {
      toast.error('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. सिंक करता येणार नाही.');
      return;
    }
    try {
      setReconciling(true);
      const res = await api.post('/api/PigmyAccounts/SyncAllGlOpeningBalances');
      toast.success(res.data?.message || 'पिग्मी खतावणी यशस्वीरीत्या सिंक झाली!');
      if (showMigratedModal) {
        await Promise.all([fetchGlReconciliation(), fetchMigratedAccounts()]);
      } else {
        await fetchGlReconciliation();
      }
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'सिंक करताना त्रुटी आली.');
    } finally {
      setReconciling(false);
    }
  };

  const computeAsOfDateFromStartDate = (startDateStr: string): string => {
    if (!startDateStr) return '';
    try {
      const d = new Date(startDateStr);
      if (isNaN(d.getTime())) return '';
      d.setDate(d.getDate() - 1);
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    } catch {
      return '';
    }
  };

  const fetchMasters = async () => {
    try {
      const [branchesRes, schemesRes, agentsRes, yearsRes] = await Promise.all([
        api.get('/api/Branches'),
        api.get('/api/PigmySchemes', { params: isHOUser ? { includeAll: true } : { branchId: activeBranchId } }),
        api.get('/api/PigmyAgents'),
        api.get('/api/FinancialYears')
      ]);

      const branchList = safeArray(branchesRes.data).filter((b: any) => b.isActive !== false);
      setBranches(branchList);
      setSchemes(safeArray(schemesRes.data));
      setAgents(safeArray(agentsRes.data));
      const yearsList = safeArray(yearsRes.data);
      if (yearsList.length > 0) {
        const sortedYears = [...yearsList].sort((a: any, b: any) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
        setFinancialYears(sortedYears);

        // Find the earliest created year or active year
        const initialYear = sortedYears.find((y: any) => y.isActive) || sortedYears[0];
        const computedAsOfDate = computeAsOfDateFromStartDate(initialYear.startDate);

        setFormData(prev => ({
          ...prev,
          branchID: String(resolveWriteBranchId(user, globalBranchId)),
          financialYear: initialYear.yearCode || '2025-2026',
          asOfDate: computedAsOfDate || prev.asOfDate,
          openingDate: computedAsOfDate || prev.openingDate
        }));
      } else {
        setFormData(prev => ({
          ...prev,
          branchID: String(resolveWriteBranchId(user, globalBranchId))
        }));
      }

      setTimeout(async () => {
        try {
          const customersRes = await api.get('/api/Customers');
          setCustomers(safeArray(customersRes.data));
        } catch (bgErr) {
          console.error('Failed to fetch customers in background', bgErr);
        }
      }, 40);
    } catch (error) {
      console.error('Failed to fetch masters', error);
      toast.error('मास्टर डेटा लोड करताना त्रुटी आली.');
    }
  };

  const handleFinancialYearChange = (yearCode: string) => {
    const matchedYear = safeArray(financialYears).find(y => y.yearCode === yearCode);
    if (matchedYear) {
      const computedAsOfDate = computeAsOfDateFromStartDate(matchedYear.startDate);
      setFormData(prev => ({
        ...prev,
        financialYear: matchedYear.yearCode,
        asOfDate: computedAsOfDate || prev.asOfDate,
        openingDate: computedAsOfDate || prev.openingDate
      }));
    } else {
      setFormData(prev => ({ ...prev, financialYear: yearCode }));
    }
  };

  const fetchMigratedAccounts = async () => {
    try {
      const res = await api.get('/api/PigmyAccounts?migratedOnly=true');
      setMigratedAccounts(safeArray(res.data));
    } catch (error) {
      console.error('Failed to fetch migrated accounts', error);
    }
  };

  const resetForm = () => {
    setEditingAccountId(null);
    const yearsList = safeArray(financialYears);
    const initialYear = yearsList.length > 0 ? (yearsList.find((y: any) => y.isActive) || yearsList[0]) : null;
    const computedAsOfDate = initialYear ? computeAsOfDateFromStartDate(initialYear.startDate) : new Date().toISOString().split('T')[0];

    setFormData({
      customerID: '',
      branchID: String(resolveWriteBranchId(user, globalBranchId)),
      pigmySchemeID: '',
      pigmyAgentID: '',
      legacyAccountNumber: '',
      openingDate: computedAsOfDate,
      openingBalance: '',
      openingPayableInterest: '',
      financialYear: initialYear ? initialYear.yearCode : '2025-2026',
      asOfDate: computedAsOfDate
    });
  };

  const handleEdit = (acc: any) => {
    setEditingAccountId(acc.pigmyAccountID);
    setFormData({
      customerID: String(acc.customerID || ''),
      branchID: String(acc.branchID || activeBranchId),
      pigmySchemeID: String(acc.pigmySchemeID || ''),
      pigmyAgentID: String(acc.pigmyAgentID || ''),
      legacyAccountNumber: acc.legacyAccountNumber || '',
      openingDate: acc.openingDate ? acc.openingDate.split('T')[0] : new Date().toISOString().split('T')[0],
      openingBalance: String(acc.openingBalance ?? 0),
      openingPayableInterest: String(acc.openingPayableInterest ?? 0),
      financialYear: acc.financialYear || '2025-2026',
      asOfDate: acc.asOfDate ? acc.asOfDate.split('T')[0] : new Date().toISOString().split('T')[0]
    });
    setShowMigratedModal(false);

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    setTimeout(() => {
      balanceInputRef.current?.focus();
      balanceInputRef.current?.select();
    }, 150);
  };

  const handleDelete = async (id: number, accNo: string) => {
    if (obLock.isLocked) {
      toast.error('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. डिलीट करता येणार नाही.');
      return;
    }
    if (!window.confirm(`तुम्हाला खरोखर पिग्मी खाते '${accNo}' डिलीट करायचे आहे का?`)) {
      return;
    }

    try {
      setLoading(true);
      await api.delete(`/api/PigmyAccounts/${id}?force=true`);
      toast.success(`पिग्मी खाते '${accNo}' यशस्वीरीत्या डिलीट झाले.`);
      setMigratedAccounts(prev => prev.filter(a => a.pigmyAccountID !== id));
      if (editingAccountId === id) {
        resetForm();
      }
      Promise.all([fetchMigratedAccounts(), fetchGlReconciliation()]).catch(() => {});
    } catch (error: any) {
      console.error('Error deleting account', error);
      toast.error(error.response?.data?.message || 'खाते डिलीट करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const maxAllowedOpeningDate = React.useMemo(() => {
    if (formData.asOfDate) return formData.asOfDate;
    const matchedYear = safeArray(financialYears).find(y => y.yearCode === formData.financialYear);
    if (matchedYear && matchedYear.startDate) {
      return computeAsOfDateFromStartDate(matchedYear.startDate);
    }
    return '2026-03-31';
  }, [formData.asOfDate, formData.financialYear, financialYears]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (obLock.isLocked) {
      toast.error('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. बदल करता येणार नाही.');
      return;
    }
    if (!formData.customerID) return toast.error('कृपया खातेदार निवडा.');
    if (!formData.pigmySchemeID) return toast.error('कृपया पिग्मी योजना निवडा.');
    if (!formData.pigmyAgentID) return toast.error('कृपया एजंट निवडा.');
    if (!formData.openingDate) return toast.error('कृपया मूळ उघडल्याची तारीख निवडा.');

    if (maxAllowedOpeningDate && formData.openingDate > maxAllowedOpeningDate) {
      const formattedMax = maxAllowedOpeningDate.split('-').reverse().join('/');
      return toast.error(`मूळ उघडल्याची तारीख ${formattedMax} (आर्थिक वर्षाच्या आरंभा) नंतरची असू शकत नाही.`);
    }

    setLoading(true);
    try {
      const payload = {
        customerID: parseInt(formData.customerID),
        branchID: parseInt(formData.branchID),
        pigmySchemeID: parseInt(formData.pigmySchemeID),
        pigmyAgentID: parseInt(formData.pigmyAgentID),
        legacyAccountNumber: formData.legacyAccountNumber.trim() || null,
        openingDate: formData.openingDate || formData.asOfDate,
        openingBalance: parseFloat(formData.openingBalance || '0'),
        openingPayableInterest: parseFloat(formData.openingPayableInterest || '0') || 0,
        financialYear: formData.financialYear || null,
        asOfDate: formData.asOfDate || null
      };

      const customerObj = safeArray(customers).find(c => String(c.customerID || c.id) === String(formData.customerID));
      const schemeObj = safeArray(schemes).find(s => String(s.pigmySchemeID || s.id) === String(formData.pigmySchemeID));
      const agentObj = safeArray(agents).find(a => String(a.pigmyAgentID || a.id) === String(formData.pigmyAgentID));

      if (editingAccountId) {
        const putRes = await api.put(`/api/PigmyAccounts/${editingAccountId}`, {
          pigmyAccountID: editingAccountId,
          ...payload,
          regenerateAccountNoOnBranchChange: true
        });
        const updatedAccount = safeArray(migratedAccounts).find(a => a.pigmyAccountID === editingAccountId);
        const accNo = putRes.data?.accountNo || updatedAccount?.accountNo || `PG-${editingAccountId}`;
        const updatedBranchId = Number(putRes.data?.branchID || payload.branchID);
        const updatedBranchObj = safeArray(branches).find((b: any) => Number(b.branchID) === updatedBranchId) || null;
        const updatedLiveTotal = putRes.data?.totalDepositedAmount ?? updatedAccount?.totalDepositedAmount ?? parseFloat(formData.openingBalance || '0');
        setSuccessModalData({
          isEdit: true,
          accountNo: putRes.data?.formattedAccountNo || format14DigitDisplay(accNo),
          legacyAccountNumber: formData.legacyAccountNumber.trim() || '-',
          customerName: customerObj ? `${customerObj.firstName || ''} ${customerObj.middleName ? customerObj.middleName + ' ' : ''}${customerObj.lastName || ''}`.trim() : 'खातेदार',
          cifNo: customerObj?.cifNo || '-',
          mobileNo: customerObj?.mobileNo || '-',
          schemeName: schemeObj?.schemeName || 'पिग्मी योजना',
          interestRate: schemeObj?.interestRate || 0,
          agentName: agentObj?.agentName || 'एजंट',
          openingBalance: parseFloat(formData.openingBalance || '0'),
          openingPayableInterest: parseFloat(formData.openingPayableInterest || '0') || 0,
          financialYear: formData.financialYear,
          asOfDate: formData.asOfDate,
          openingDate: formData.openingDate
        });
        const updatedLeg = formData.legacyAccountNumber.trim() || null;
        setMigratedAccounts(prev => prev.map(a => a.pigmyAccountID === editingAccountId ? {
          ...a,
          accountNo: accNo,
          formattedAccountNo: putRes.data?.formattedAccountNo || format14DigitDisplay(accNo),
          previousAccountNo: putRes.data?.previousAccountNo ?? a.previousAccountNo,
          branchID: updatedBranchId,
          branch: updatedBranchObj || a.branch,
          branchName: updatedBranchObj?.branchName || a.branchName,
          legacyAccountNumber: updatedLeg,
          oldAccountNo: updatedLeg,
          pigmyAgentID: parseInt(formData.pigmyAgentID),
          pigmySchemeID: parseInt(formData.pigmySchemeID),
          openingDate: formData.openingDate || formData.asOfDate || a.openingDate,
          totalDepositedAmount: updatedLiveTotal,
          openingBalance: parseFloat(formData.openingBalance || '0'),
          openingPayableInterest: parseFloat(formData.openingPayableInterest || '0') || 0,
          financialYear: formData.financialYear || a.financialYear,
          asOfDate: formData.asOfDate || a.asOfDate,
          pigmyAgent: agentObj || a.pigmyAgent,
          pigmyScheme: schemeObj || a.pigmyScheme
        } : a));
        toast.success('पिग्मी खाते माहिती यशस्वीरीत्या अद्ययावत केली!');
      } else {
        const response = await api.post('/api/PigmyAccounts/Migrate', payload);
        const rawAccountNo = response.data?.accountNo || '';
        const displayAccNo = response.data?.formattedAccountNo || format14DigitDisplay(rawAccountNo) || rawAccountNo || 'नोंदणीकृत';
        setSuccessModalData({
          isEdit: false,
          accountNo: displayAccNo,
          legacyAccountNumber: formData.legacyAccountNumber.trim() || '-',
          customerName: customerObj ? `${customerObj.firstName || ''} ${customerObj.middleName ? customerObj.middleName + ' ' : ''}${customerObj.lastName || ''}`.trim() : 'खातेदार',
          cifNo: customerObj?.cifNo || '-',
          mobileNo: customerObj?.mobileNo || '-',
          schemeName: schemeObj?.schemeName || 'पिग्मी योजना',
          interestRate: schemeObj?.interestRate || 0,
          agentName: agentObj?.agentName || 'एजंट',
          openingBalance: parseFloat(formData.openingBalance || '0'),
          openingPayableInterest: parseFloat(formData.openingPayableInterest || '0') || 0,
          financialYear: formData.financialYear,
          asOfDate: formData.asOfDate,
          openingDate: formData.openingDate
        });
        toast.success(`पिग्मी खाते यशस्वीरीत्या स्थलांतरित झाले! खाते क्र.: ${displayAccNo}`);
        if (showMigratedModal) {
          fetchMigratedAccounts();
        }
      }

      resetForm();
      fetchGlReconciliation();
      if (!showMigratedModal) {
        setTimeout(() => customerSelectRef.current?.focus(), 80);
      }
    } catch (error: any) {
      console.error('Error migrating account', error);
      const errMsg = error.response?.data?.message || error.response?.data || 'खाते स्थलांतर करताना त्रुटी आली.';
      toast.error(errMsg);
    } finally {
      setLoading(false);
    }
  };

  const handleExportExcel = () => {
    if (filteredAccounts.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredAccounts.map((acc, i) => ({
      'अ.क्र.': i + 1,
      'शाखा': getBranchDisplayName(acc),
      'खाते क्र.': acc.accountNo,
      'जुना खाते क्र.': acc.legacyAccountNumber || '-',
      'खातेदार CIF': acc.customer?.cifNo || '-',
      'खातेदाराचे नाव': acc.customer ? `${acc.customer.firstName} ${acc.customer.lastName}` : '-',
      'पिग्मी योजना': acc.pigmyScheme?.schemeName || '-',
      'एजंटचे नाव': acc.pigmyAgent?.agentName || '-',
      'आरंभिक शिल्लक (₹)': Number(acc.openingBalance ?? 0),
      'देणे व्याज तरतूद (₹)': Number(acc.openingPayableInterest ?? 0),
      'सध्याची शिल्लक (₹)': Number(acc.totalDepositedAmount ?? 0),
      'उघडल्याचा दिनांक': acc.openingDate ? acc.openingDate.split('T')[0] : '-',
      'स्थिती': acc.status || 'Active'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'PigmyOpeningBalances');
    XLSX.writeFile(wb, `Pigmy_Opening_Balances_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const parseExcelImportDate = (val: any, fallback: string): string => {
    if (val === undefined || val === null || val === '') return fallback;
    if (val instanceof Date && !isNaN(val.getTime())) {
      const y = val.getFullYear();
      const m = String(val.getMonth() + 1).padStart(2, '0');
      const d = String(val.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    if (typeof val === 'number' && val > 20000) {
      const utcDays = Math.floor(val - 25569);
      const dt = new Date(utcDays * 86400 * 1000);
      if (!isNaN(dt.getTime())) {
        return dt.toISOString().split('T')[0];
      }
    }
    const str = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.substring(0, 10);
    const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
    if (dmy) {
      const d = String(parseInt(dmy[1], 10)).padStart(2, '0');
      const m = String(parseInt(dmy[2], 10)).padStart(2, '0');
      let y = parseInt(dmy[3], 10);
      if (y < 100) y += 2000;
      return `${y}-${m}-${d}`;
    }
    return fallback;
  };

  const handleDownloadImportTemplate = () => {
    const activeBranches = safeArray(branches).filter((b: any) => b.isActive !== false);
    const activeSchemes = safeArray(schemes).filter((s: any) => !s.status || s.status === 'Active');
    const activeAgents = safeArray(agents).filter((a: any) => !a.status || a.status === 'Active');
    const currentBranchLabel = getBranchLabel(formData.branchID || activeBranchId);
    const s1 = activeSchemes[0];
    const s2 = activeSchemes[1] || s1;
    const a1 = activeAgents[0];

    const sampleRows = [
      {
        'शाखा (Branch Name / Code)': currentBranchLabel,
        'खातेदार CIF (Customer CIF)': 'CIF000001',
        'पिग्मी योजना (Pigmy Scheme - अनिवार्य)': s1 ? (s1.schemeCode ? `${s1.schemeCode} - ${s1.schemeName}` : s1.schemeName) : 'पिग्मी ठेव 1',
        'पिग्मी एजंट (Agent Name / ID)': a1 ? a1.agentName : 'Agent 1',
        'जुना खाते क्र. (Legacy A/c No)': '101',
        'उघडल्याचा दिनांक (Opening Date)': formData.asOfDate || '2026-03-31',
        'आरंभिक शिल्लक (Opening Balance)': 5000,
        'आरंभीचे देणे व्याज तरतूद (Opening Payable Interest)': 0,
        'दैनिक रक्कम (Daily Deposit)': 100,
        'आर्थिक वर्ष (Financial Year)': formData.financialYear || '2025-2026',
        'शिल्लक दिनांक (As Of Date)': formData.asOfDate || '2026-03-31'
      },
      {
        'शाखा (Branch Name / Code)': currentBranchLabel,
        'खातेदार CIF (Customer CIF)': 'CIF000002',
        'पिग्मी योजना (Pigmy Scheme - अनिवार्य)': s2 ? (s2.schemeCode ? `${s2.schemeCode} - ${s2.schemeName}` : s2.schemeName) : 'पिग्मी ठेव 2',
        'पिग्मी एजंट (Agent Name / ID)': a1 ? a1.agentName : 'Agent 1',
        'जुना खाते क्र. (Legacy A/c No)': '101',
        'उघडल्याचा दिनांक (Opening Date)': formData.asOfDate || '2026-03-31',
        'आरंभिक शिल्लक (Opening Balance)': 8000,
        'आरंभीचे देणे व्याज तरतूद (Opening Payable Interest)': 0,
        'दैनिक रक्कम (Daily Deposit)': 200,
        'आर्थिक वर्ष (Financial Year)': formData.financialYear || '2025-2026',
        'शिल्लक दिनांक (As Of Date)': formData.asOfDate || '2026-03-31'
      }
    ];

    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.json_to_sheet(sampleRows);
    XLSX.utils.book_append_sheet(wb, ws1, 'Pigmy_Opening_Import');

    const masterInfo = [
      ...activeBranches.map((b: any) => ({
        'प्रकार': 'शाखा (Branch)',
        'ID': b.branchID,
        'कोड (Code)': b.branchCode || '-',
        'नाव (Name)': b.branchName,
        'व्याज पोस्टिंग पद्धत (Posting Method)': '-',
        'एक्सेलमध्ये लिहिण्याचे नाव': b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName
      })),
      ...activeSchemes.map((s: any) => ({
        'प्रकार': 'पिग्मी योजना (Scheme)',
        'ID': s.pigmySchemeID,
        'कोड (Code)': s.schemeCode || '-',
        'नाव (Name)': s.schemeName,
        'व्याज पोस्टिंग पद्धत (Posting Method)': s.interestPostingMethod === 'ProvisionToPayable' ? 'देणे व्याज तरतूद (Provision)' : 'मुद्दलात जमा (Capitalize)',
        'एक्सेलमध्ये लिहिण्याचे नाव': s.schemeCode ? `${s.schemeCode} - ${s.schemeName}` : s.schemeName
      })),
      ...activeAgents.map((a: any) => ({
        'प्रकार': 'पिग्मी एजंट (Agent)',
        'ID': a.pigmyAgentID,
        'कोड (Code)': a.username || `AGT-${a.pigmyAgentID}`,
        'नाव (Name)': a.agentName,
        'व्याज पोस्टिंग पद्धत (Posting Method)': '-',
        'एक्सेलमध्ये लिहिण्याचे नाव': a.agentName
      }))
    ];
    const ws2 = XLSX.utils.json_to_sheet(masterInfo);
    XLSX.utils.book_append_sheet(wb, ws2, 'Branches_Schemes_Agents');

    XLSX.writeFile(wb, `Pigmy_MultiScheme_Opening_Template.xlsx`);
    toast.success('मल्टी-ब्रांच व मल्टी-स्कीम पिग्मी एक्सेल टेम्पलेट डाउनलोड झाले!');
  };

  const buildImportPreview = (fileName: string, rawRows: any[], fallbackBranchId: number) => {
    const activeBranches = safeArray(branches).filter((b: any) => b.isActive !== false);
    const activeSchemes = safeArray(schemes).filter((s: any) => !s.status || s.status === 'Active');
    const activeAgents = safeArray(agents).filter((a: any) => !a.status || a.status === 'Active');
    const custList = safeArray(customers);
    const existingLegacySet = new Set<string>();
    safeArray(migratedAccounts).forEach((m: any) => {
      const bId = Number(m.branchID || 0);
      const sId = Number(m.pigmySchemeID || 0);
      const leg = String(m.legacyAccountNumber || m.oldAccountNo || '').trim().toUpperCase();
      if (bId > 0 && sId > 0 && leg) existingLegacySet.add(`${bId}|${sId}|${leg}`);
    });
    const fileLegacySet = new Set<string>();

    const parsedRows = rawRows.map((row, idx) => {
      const keys = Object.keys(row);
      const pick = (re: RegExp) => {
        const k = keys.find(key => re.test(key));
        return k ? row[k] : '';
      };

      const rawBranch = String(pick(/शाखा|branch/i) || '').trim();
      const rawCif = String(pick(/cif|member|खातेदार.*कोड|customer/i) || '').trim();
      const rawScheme = String(pick(/योजना|scheme/i) || '').trim();
      const rawAgent = String(pick(/एजंट|agent/i) || '').trim();
      const rawLegacy = String(pick(/जुना|legacy|old/i) || '').trim();
      const rawOpDate = pick(/उघड|opening\s*date/i);
      const rawPayable = parseFloat(String(pick(/देणे\s*व्याज|opening\s*payable|payable\s*interest|तरतूद|provision/i) || '0')) || 0;
      const rawBal = parseFloat(String(pick(/^(?!.*(देणे|payable|तरतूद|provision)).*(शिल्लक|balance|opening\s*balance)/i) || '0')) || 0;
      const rawDaily = parseFloat(String(pick(/दैनिक|daily/i) || '100')) || 100;
      const rawFy = String(pick(/वर्ष|financial|fy/i) || formData.financialYear || 'Legacy').trim();
      const rawAsOf = pick(/शिल्लक दिनांक|as\s*of/i);

      // Resolve Branch
      let matchedBranch: any = undefined;
      if (rawBranch) {
        const lowerBranch = rawBranch.toLowerCase();
        const prefixBranch = rawBranch.split(/[-–|:]/)[0].trim().toLowerCase();
        matchedBranch = activeBranches.find((b: any) =>
          (b.branchCode && String(b.branchCode).trim().toLowerCase() === lowerBranch) ||
          (b.branchName && String(b.branchName).trim().toLowerCase() === lowerBranch) ||
          String(b.branchID) === rawBranch ||
          `${b.branchCode || ''} - ${b.branchName || ''}`.trim().toLowerCase() === lowerBranch ||
          (b.branchCode && String(b.branchCode).trim().toLowerCase() === prefixBranch) ||
          (b.branchName && lowerBranch.includes(String(b.branchName).trim().toLowerCase()))
        );
      } else {
        matchedBranch = activeBranches.find((b: any) => Number(b.branchID) === Number(fallbackBranchId))
          || { branchID: Number(fallbackBranchId), branchName: getBranchLabel(fallbackBranchId) };
      }
      const effectiveRowBranchId = matchedBranch?.branchID;

      // Resolve Customer
      const lowerCif = rawCif.toLowerCase();
      const matchedCust = custList.find((c: any) =>
        (c.cifNo && String(c.cifNo).trim().toLowerCase() === lowerCif) ||
        (c.legacyCustomerNo && String(c.legacyCustomerNo).trim().toLowerCase() === lowerCif) ||
        String(c.customerID) === rawCif
      );

      // Resolve Scheme STRICTLY (Never default to Scheme 1)
      const lowerScheme = rawScheme.toLowerCase();
      const prefixScheme = rawScheme.split(/[-–|:]/)[0].trim().toLowerCase();
      const matchedScheme = rawScheme
        ? activeSchemes.find((s: any) =>
            (s.schemeCode && String(s.schemeCode).trim().toLowerCase() === lowerScheme) ||
            (s.schemeName && String(s.schemeName).trim().toLowerCase() === lowerScheme) ||
            String(s.pigmySchemeID) === rawScheme ||
            `${s.schemeCode || ''} - ${s.schemeName || ''}`.trim().toLowerCase() === lowerScheme ||
            (s.schemeCode && String(s.schemeCode).trim().toLowerCase() === prefixScheme) ||
            String(s.pigmySchemeID) === prefixScheme
          )
        : undefined;

      // Resolve Agent
      const lowerAgent = rawAgent.toLowerCase();
      const matchedAgent = rawAgent
        ? activeAgents.find((a: any) =>
            (a.agentName && String(a.agentName).trim().toLowerCase() === lowerAgent) ||
            (a.username && String(a.username).trim().toLowerCase() === lowerAgent) ||
            String(a.pigmyAgentID) === rawAgent ||
            `agt-${a.pigmyAgentID}` === lowerAgent
          )
        : undefined;

      const opDateStr = parseExcelImportDate(rawOpDate, formData.asOfDate || '2026-03-31');
      const asOfStr = parseExcelImportDate(rawAsOf, opDateStr);

      let err: string | undefined;
      if (rawBranch && !matchedBranch) err = `शाखा '${rawBranch}' सापडली नाही`;
      else if (!effectiveRowBranchId) err = 'शाखा निवडावी लागेल';
      else if (!isHOUser && lockedBranchId && Number(effectiveRowBranchId) !== Number(lockedBranchId)) {
        err = 'शाखा युजर फक्त आपल्याच शाखेचा डेटा आयात करू शकतो';
      }
      else if (!rawCif) err = 'खातेदार CIF रिकामा आहे';
      else if (custList.length > 0 && !matchedCust) err = `खातेदार '${rawCif}' सापडला नाही`;
      else if (!rawScheme) err = 'पिग्मी योजना अनिवार्य आहे (Default घेतली जाणार नाही)';
      else if (!matchedScheme) err = `योजना '${rawScheme}' सापडली नाही`;
      else if (matchedScheme.branchID && Number(matchedScheme.branchID) > 0 && Number(matchedScheme.branchID) !== Number(effectiveRowBranchId)) {
        err = `योजना '${matchedScheme.schemeName}' फक्त विशिष्ट शाखेसाठी (शाखा #${matchedScheme.branchID}) मर्यादित आहे`;
      }
      else if (!matchedScheme.pigmyLiabilityLedgerID) err = `योजना '${matchedScheme.schemeName}' ला देयता लेजर मॅप नाही`;
      else if (!rawAgent) err = 'पिग्मी एजंट रिकामा आहे';
      else if (!matchedAgent) err = `एजंट '${rawAgent}' सापडला नाही`;
      else if (rawBal < 0) err = 'शिल्लक 0 पेक्षा कमी असू शकत नाही';
      else if (rawPayable < 0) err = 'देणे व्याज तरतूद 0 पेक्षा कमी असू शकत नाही';
      else if ((rawPayable > 0 || matchedScheme.interestPostingMethod === 'ProvisionToPayable') && !matchedScheme.interestPayableLedgerID) {
        err = `योजना '${matchedScheme.schemeName}' ला देणे व्याज तरतूद लेजर (Interest Payable GL) मॅप नाही`;
      }
      else if (rawLegacy && matchedScheme && effectiveRowBranchId) {
        const legKey = `${effectiveRowBranchId}|${matchedScheme.pigmySchemeID}|${rawLegacy.toUpperCase()}`;
        if (existingLegacySet.has(legKey)) {
          err = `जुना क्र. '${rawLegacy}' या शाखेतील योजनेत आधीच अस्तित्वात आहे`;
        } else if (fileLegacySet.has(legKey)) {
          err = `जुना क्र. '${rawLegacy}' या एक्सेल फाईलमध्ये दोनदा आला आहे`;
        } else {
          fileLegacySet.add(legKey);
        }
      }

      return {
        rowNumber: idx + 2,
        branchCodeOrName: rawBranch,
        branchID: effectiveRowBranchId ? Number(effectiveRowBranchId) : undefined,
        branchName: matchedBranch?.branchName || rawBranch || '(शाखा नाही)',
        customerCif: rawCif,
        customerID: matchedCust?.customerID,
        customerName: matchedCust ? `${matchedCust.firstName || ''} ${matchedCust.lastName || ''}`.trim() : rawCif || '-',
        schemeCodeOrName: rawScheme,
        pigmySchemeID: matchedScheme?.pigmySchemeID,
        schemeName: matchedScheme?.schemeName || rawScheme || '(योजना नाही)',
        agentCodeOrName: rawAgent,
        pigmyAgentID: matchedAgent?.pigmyAgentID,
        agentName: matchedAgent?.agentName || rawAgent || '-',
        legacyAccountNumber: rawLegacy,
        openingDate: opDateStr,
        openingBalance: rawBal,
        openingPayableInterest: rawPayable,
        dailyDepositAmount: rawDaily,
        financialYear: rawFy,
        asOfDate: asOfStr,
        isValid: !err,
        error: err
      };
    });

    const branchMap = new Map<number, { branchId: number; branchName: string; count: number; totalBalance: number }>();
    const summaryMap = new Map<number, { schemeId: number; schemeName: string; count: number; totalBalance: number; totalPayable: number }>();
    parsedRows.filter(r => r.isValid).forEach(r => {
      if (r.branchID) {
        const bId = Number(r.branchID);
        const bCur = branchMap.get(bId) || { branchId: bId, branchName: r.branchName, count: 0, totalBalance: 0 };
        bCur.count += 1;
        bCur.totalBalance += Number(r.openingBalance || 0);
        branchMap.set(bId, bCur);
      }
      if (r.pigmySchemeID) {
        const sId = Number(r.pigmySchemeID);
        const cur = summaryMap.get(sId) || { schemeId: sId, schemeName: r.schemeName, count: 0, totalBalance: 0, totalPayable: 0 };
        cur.count += 1;
        cur.totalBalance += Number(r.openingBalance || 0);
        cur.totalPayable += Number(r.openingPayableInterest || 0);
        summaryMap.set(sId, cur);
      }
    });

    return {
      fileName,
      defaultBranchID: Number(fallbackBranchId),
      rows: parsedRows,
      branchSummary: Array.from(branchMap.values()).sort((a, b) => a.branchId - b.branchId),
      schemeSummary: Array.from(summaryMap.values()).sort((a, b) => a.schemeId - b.schemeId)
    };
  };

  const handleImportExcelFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary', cellDates: true });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rawRows: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });

        if (!rawRows || rawRows.length === 0) {
          toast.error('एक्सेल शीटमध्ये डेटा आढळला नाही.');
          return;
        }

        const defaultBId = Number(formData.branchID || activeBranchId);
        setRawExcelImportData({ fileName: file.name, rawRows });
        setExcelImportPreview(buildImportPreview(file.name, rawRows, defaultBId));
        setShowImportModal(true);
      } catch (err) {
        console.error('Pigmy opening Excel parse failed', err);
        toast.error('एक्सेल फाईल वाचताना त्रुटी आली.');
      } finally {
        if (importFileInputRef.current) importFileInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  const handleImportDefaultBranchChange = (nextBranchId: number) => {
    if (!rawExcelImportData) return;
    setExcelImportPreview(buildImportPreview(rawExcelImportData.fileName, rawExcelImportData.rawRows, nextBranchId));
  };

  const handleConfirmExcelImport = async () => {
    if (!excelImportPreview) return;
    const validRows = excelImportPreview.rows.filter(r => r.isValid);
    if (validRows.length === 0) {
      toast.error('आयात करण्यासाठी वैध नोंदी नाहीत.');
      return;
    }
    if (excelImportPreview.rows.some(r => !r.isValid)) {
      toast.error('कृपया प्रथम एक्सेलमधील सर्व त्रुटी दुरुस्त करून पुन्हा अपलोड करा.');
      return;
    }

    setImportingExcel(true);
    try {
      const targetDefaultBranch = Number(excelImportPreview.defaultBranchID || formData.branchID || activeBranchId);
      const payload = {
        branchID: targetDefaultBranch,
        financialYear: formData.financialYear,
        asOfDate: formData.asOfDate,
        rows: validRows.map(r => ({
          rowNumber: r.rowNumber,
          branchID: r.branchID || targetDefaultBranch,
          branchCodeOrName: r.branchCodeOrName || null,
          customerID: r.customerID || null,
          customerCif: r.customerCif,
          pigmySchemeID: r.pigmySchemeID || null,
          schemeCodeOrName: r.schemeCodeOrName,
          pigmyAgentID: r.pigmyAgentID || null,
          agentCodeOrName: r.agentCodeOrName,
          legacyAccountNumber: r.legacyAccountNumber,
          openingDate: r.openingDate,
          openingBalance: r.openingBalance,
          openingPayableInterest: r.openingPayableInterest || 0,
          dailyDepositAmount: r.dailyDepositAmount,
          financialYear: r.financialYear,
          asOfDate: r.asOfDate
        }))
      };

      const res = await api.post('/api/PigmyAccounts/Import', payload);
      toast.success(res.data?.message || 'पिग्मी खाती यशस्वीरीत्या आयात झाली!');
      setShowImportModal(false);
      setExcelImportPreview(null);
      setRawExcelImportData(null);
      if (showMigratedModal) {
        await Promise.all([fetchMigratedAccounts(), fetchGlReconciliation(targetDefaultBranch)]);
      } else {
        await fetchGlReconciliation(targetDefaultBranch);
      }
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || 'एक्सेल आयात करताना त्रुटी आली.';
      toast.error(msg, { duration: 6000 });
    } finally {
      setImportingExcel(false);
    }
  };

  const handleBulkReassignBranch = async () => {
    if (!isHOUser) {
      toast.error('केवळ मुख्य कार्यालय (Admin/HO) खात्यांची शाखा बदलू शकते.');
      return;
    }
    if (obLock.isLocked) {
      toast.error('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे.');
      return;
    }
    const targetBId = Number(bulkTargetBranchId || 0);
    if (targetBId <= 0) {
      toast.error('कृपया नवीन लक्ष्य शाखा निवडा.');
      return;
    }
    if (selectedAccountIds.length === 0) {
      toast.error('कृपया किमान एक पिग्मी खाते निवडा.');
      return;
    }
    const targetBranchName = getBranchLabel(targetBId);
    if (!window.confirm(`निवडलेली ${selectedAccountIds.length} पिग्मी खाती '${targetBranchName}' शाखेत हलवायची आहेत का?${bulkRegenerateAccNo ? '\n(नवीन शाखेनुसार 14-अंकी खाते क्रमांक अपडेट होईल आणि दोन्ही शाखांची खतावणी आपोआप सिंक होईल.)' : ''}`)) {
      return;
    }

    setBulkReassigning(true);
    try {
      const res = await api.post('/api/PigmyAccounts/BulkReassignBranch', {
        targetBranchID: targetBId,
        accountIds: selectedAccountIds,
        regenerateAccountNo: bulkRegenerateAccNo
      });
      toast.success(res.data?.message || 'शाखा हस्तांतरण यशस्वी झाले!');
      setSelectedAccountIds([]);
      await Promise.all([fetchMigratedAccounts(), fetchGlReconciliation(formData.branchID || activeBranchId)]);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'शाखा हस्तांतरण करताना त्रुटी आली.', { duration: 6000 });
    } finally {
      setBulkReassigning(false);
    }
  };

  const formatCustomerLabel = (c: any) => {
    const cifPart = c.cifNo ? `[CIF: ${c.cifNo}] ` : '';
    return `${cifPart}${c.firstName} ${c.middleName ? c.middleName + ' ' : ''}${c.lastName}`;
  };

  const format14DigitDisplay = (accNo: string) => {
    if (!accNo) return '';
    const d = accNo.replace(/\D/g, '');
    if (d.length === 14) {
      return `${d.substring(0, 3)}-${d.substring(3, 6)}-${d.substring(6, 13)}-${d.substring(13, 14)}`;
    }
    return accNo;
  };

  const formatDateDisplay = (raw?: string | null) => {
    if (!raw) return '-';
    const s = String(raw).trim().split('T')[0];
    const parts = s.split('-');
    if (parts.length === 3 && parts[0].length === 4) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return s || '-';
  };

  const filteredAccounts = migratedAccounts.filter(acc => {
    if (modalBranchFilter !== 'ALL' && String(acc.branchID || acc.branch?.branchID || '') !== modalBranchFilter) {
      return false;
    }
    if (modalSchemeFilter !== 'ALL' && String(acc.pigmySchemeID || acc.pigmyScheme?.pigmySchemeID || '') !== modalSchemeFilter) {
      return false;
    }
    if (modalAgentFilter !== 'ALL' && String(acc.pigmyAgentID || acc.pigmyAgent?.pigmyAgentID || '') !== modalAgentFilter) {
      return false;
    }
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    const custName = acc.customer ? `${acc.customer.firstName} ${acc.customer.lastName}`.toLowerCase() : '';
    const cifNo = acc.customer?.cifNo ? acc.customer.cifNo.toLowerCase() : '';
    const mob = acc.customer?.mobileNo ? String(acc.customer.mobileNo).toLowerCase() : '';
    const accNo = acc.accountNo ? acc.accountNo.toLowerCase() : '';
    const formattedAccNo = format14DigitDisplay(acc.accountNo || '').toLowerCase();
    const previousAccNo = acc.previousAccountNo ? acc.previousAccountNo.toLowerCase() : '';
    const legacyAccNo = acc.legacyAccountNumber ? acc.legacyAccountNumber.toLowerCase() : '';
    const oldAccNo = acc.oldAccountNo ? acc.oldAccountNo.toLowerCase() : '';
    const agentName = acc.pigmyAgent?.agentName ? acc.pigmyAgent.agentName.toLowerCase() : '';
    return accNo.includes(term) || formattedAccNo.includes(term) || previousAccNo.includes(term) || legacyAccNo.includes(term) || oldAccNo.includes(term) || custName.includes(term) || cifNo.includes(term) || mob.includes(term) || agentName.includes(term);
  });

  const filteredOpeningTotal = filteredAccounts.reduce((s, a) => s + Number(a.openingBalance ?? 0), 0);
  const filteredPayableTotal = filteredAccounts.reduce((s, a) => s + Number(a.openingPayableInterest ?? 0), 0);
  const filteredCurrentTotal = filteredAccounts.reduce((s, a) => s + Number(a.totalDepositedAmount ?? 0), 0);
  const selectedSchemeObj = safeArray(schemes).find((s: any) => String(s.pigmySchemeID) === String(formData.pigmySchemeID));
  const isSelectedSchemeProvision = selectedSchemeObj?.interestPostingMethod === 'ProvisionToPayable';

  const labelClass = 'block text-[11px] font-bold text-[#5A1A14] mb-0.5';
  const inputClass = 'w-full text-[11px] border border-amber-300/80 rounded-md px-2 py-1 focus:ring-2 focus:ring-[#B44814]/20 focus:border-[#B44814] focus:outline-none bg-white text-[#4A1410] font-medium transition duration-150 h-[28px]';

  return (
    <div className="p-2.5 sm:p-3.5 max-w-6xl mx-auto min-h-full flex flex-col cbs-page-canvas text-[11px] font-sans">
      <OpeningBalanceLockBanner lock={obLock} />
      
      {/* Top Sleek Pastel Maroon Gold Header Banner */}
      <div className="cbs-top-banner rounded-xl px-4 py-2.5 mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className="w-8 h-8 rounded-lg text-white flex items-center justify-center shadow-sm border border-amber-200/60 shrink-0"
            style={{ background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
          >
            <Coins size={17} className="stroke-[2.4]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-gray-900 tracking-tight flex items-center gap-2">
              <span>पिग्मी खाते सुरुवातीची शिल्लक स्थलांतर</span>
              <span className="text-[10px] font-semibold text-primary font-mono hidden sm:inline">(Pigmy Opening Balance Migration)</span>
              {editingAccountId && (
                <span className="bg-amber-100 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{editingAccountId})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-gray-500 font-medium">
              ३१ मार्च पूर्वीच्या जुन्या पिग्मी खात्यांचा डेटा, एजंट मॅपिंग व सुरुवातीची शिल्लक स्थलांतर व्यवस्थापन
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          {editingAccountId && (
            <button
              type="button"
              onClick={resetForm}
              className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-sm text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
              title="संपादन रद्द करा"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>संपादन रद्द करा</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadImportTemplate}
            className="px-2.5 py-1 bg-white hover:bg-amber-50 text-[#9A3412] border border-amber-300 rounded-sm text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="मल्टी-स्कीम पिग्मी ओपनिंग एक्सेल टेम्पलेट डाउनलोड करा"
          >
            <Download className="w-3.5 h-3.5" />
            <span>📥 एक्सेल सॅम्पल</span>
          </button>

          <button
            type="button"
            onClick={() => importFileInputRef.current?.click()}
            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-sm text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="एकापेक्षा जास्त पिग्मी योजनांची खाती एक्सेलमधून आयात करा"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>📤 मल्टी-स्कीम एक्सेल आयात</span>
          </button>
          <input
            type="file"
            ref={importFileInputRef}
            onChange={handleImportExcelFile}
            accept=".xlsx, .xls, .csv"
            className="hidden"
          />

          <button
            type="button"
            onClick={resetForm}
            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-sm text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>नवीन नोंद</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchMigratedAccounts();
              setShowMigratedModal(true);
            }}
            className="px-3.5 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="सर्व स्थलांतरित पिग्मी यादी पॉप-अप मध्ये पहा"
          >
            <Layers className="w-4 h-4" />
            <span>📋 नोंदवलेली खाती पहा</span>
          </button>
        </div>
      </div>

      {/* Real-time GL Reconciliation Banner */}
      <div className={`p-3 rounded-sm border shadow-xs mb-3 flex flex-wrap items-center justify-between gap-3 ${
        glRecon?.summary?.status === 'Reconciled' 
          ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950' 
          : 'bg-amber-50/80 border-amber-300 text-amber-950'
      }`}>
        <div className="flex items-center gap-3">
          <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-white shadow-xs ${
            glRecon?.summary?.status === 'Reconciled' ? 'bg-emerald-600' : 'bg-amber-600 animate-pulse'
          }`}>
            {glRecon?.summary?.status === 'Reconciled' ? '✓' : '!'}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-xs tracking-tight">
                🏛️ मुख्य खतावणी व ताळेबंद ताळमेळ (GL & Balance Sheet Reconciliation):
              </span>
              <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border shadow-2xs ${
                glRecon?.summary?.status === 'Reconciled'
                  ? 'bg-emerald-100 text-emerald-900 border-emerald-400'
                  : 'bg-amber-100 text-amber-900 border-amber-400'
              }`}>
                {glRecon?.summary?.status === 'Reconciled' ? 'पूर्णतः जुळले (Reconciled) ✅' : 'तफावत (Pending)'}
              </span>
            </div>
            <div className="text-[11px] font-medium opacity-90 mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>उप-खाती एकूण: <b>₹{Number(glRecon?.summary?.slTotalMigratedBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} Cr</b></span>
              <span>•</span>
              <span>मुख्य खतावणी (GL): <b>₹{Number(glRecon?.summary?.glLiabilityOpeningBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} Cr</b></span>
              <span>•</span>
              <span>तफावत: <b>₹{Number(glRecon?.summary?.difference || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b></span>
              <span>•</span>
              <span className="italic text-gray-600">{glRecon?.summary?.statusMessage || 'सर्व योजनांचा ताळमेळ सक्रिय आहे.'}</span>
            </div>
            {(Number(glRecon?.summary?.glPayableOpeningBalance || 0) > 0 || Number(glRecon?.summary?.slTotalOpeningPayableInterest || 0) > 0) && (
              <div className="text-[10.5px] font-semibold mt-1 pt-1 border-t border-black/10 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[#5A1A14]">
                <span>📌 देणे व्याज तरतूद (GL vs SL):</span>
                <span>उप-खाती: <b>₹{Number(glRecon?.summary?.slTotalOpeningPayableInterest || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} Cr</b></span>
                <span>•</span>
                <span>मुख्य खतावणी: <b>₹{Number(glRecon?.summary?.glPayableOpeningBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} Cr</b></span>
                <span>•</span>
                <span className={Math.abs(Number(glRecon?.summary?.payableDifference || 0)) < 0.01 ? 'text-emerald-800 font-bold' : 'text-amber-800 font-bold'}>
                  तफावत: ₹{Number(glRecon?.summary?.payableDifference || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleSyncAllGl}
          disabled={reconciling}
          className="px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-sm text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-50"
          title="सर्व पिग्मी योजनांची मुख्य खतावणी (GL) तेरीज व ताळेबंदशी पुन्हा ताडून सिंक करा"
        >
          <RotateCcw className={`w-3.5 h-3.5 ${reconciling ? 'animate-spin text-primary' : ''}`} />
          <span>{reconciling ? 'सिंक होत आहे...' : '🔄 खतावणी रि-सिंक करा'}</span>
        </button>
      </div>

      {/* MAIN SINGLE UNIFIED FORM */}
      <div 
        ref={formContainerRef}
        className={`bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border space-y-3 transition-all duration-300 ${
          editingAccountId ? 'border-primary ring-2 ring-primary/20 bg-amber-50/20' : 'border-gray-200'
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Member, Scheme & Agent */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <UserCheck className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">१. खाते, योजना व एजंट तपशील (Account, Scheme & Agent Details)</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-3 lg:col-span-3">
                <label className={labelClass}>
                  शाखा (Branch) <span className="text-red-500">*</span>
                </label>
                <select
                  required
                  disabled={!isHOUser}
                  className={`${inputClass} ${!isHOUser ? 'bg-slate-100 cursor-not-allowed text-slate-700' : ''}`}
                  value={formData.branchID}
                  onChange={(e) => {
                    const nextBId = e.target.value;
                    setFormData(prev => ({ ...prev, branchID: nextBId }));
                    fetchGlReconciliation(nextBId);
                  }}
                >
                  {safeArray(branches).length > 0 ? (
                    safeArray(branches).map((b: any) => (
                      <option key={b.branchID} value={String(b.branchID)}>
                        {b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName}
                      </option>
                    ))
                  ) : (
                    <option value={String(activeBranchId)}>
                      {user?.branchName || `शाखा #${activeBranchId}`}
                    </option>
                  )}
                </select>
              </div>

              <div className="md:col-span-4 lg:col-span-4">
                <label className={labelClass}>
                  खातेदार निवडा (Customer) <span className="text-red-500">*</span>
                </label>
                <CustomerSearchSelect
                  ref={customerSelectRef}
                  customers={customers}
                  value={formData.customerID ? Number(formData.customerID) : ''}
                  onChange={(val) => setFormData(prev => ({ ...prev, customerID: val ? String(val) : '' }))}
                  placeholder="-- खातेदार नाव, CIF किंवा मोबाईलने शोधा --"
                />
              </div>

              <div className="md:col-span-3 lg:col-span-3">
                <label className={labelClass}>
                  पिग्मी योजना (Pigmy Scheme) <span className="text-red-500">*</span>
                </label>
                <select
                  required
                  className={inputClass}
                  value={formData.pigmySchemeID}
                  onChange={(e) => setFormData({ ...formData, pigmySchemeID: e.target.value })}
                >
                  <option value="">-- योजना निवडा --</option>
                  {filterSchemesForBranch(schemes, formData.branchID).map(s => (
                    <option key={s.pigmySchemeID} value={s.pigmySchemeID}>
                      {s.schemeName} ({s.interestRate}% • {s.interestPostingMethod === 'ProvisionToPayable' ? 'देणे व्याज तरतूद' : 'मुद्दलात जमा'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2 lg:col-span-2">
                <label className={labelClass}>
                  पिग्मी एजंट (Select Agent) <span className="text-red-500">*</span>
                </label>
                <select
                  required
                  className={inputClass}
                  value={formData.pigmyAgentID}
                  onChange={(e) => setFormData({ ...formData, pigmyAgentID: e.target.value })}
                >
                  <option value="">-- एजंट निवडा --</option>
                  {agents.map(a => (
                    <option key={a.pigmyAgentID} value={a.pigmyAgentID}>{a.agentName}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Balance & Date Details */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <IndianRupee className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">२. शिल्लक व तारीख तपशील (Balance & Date Details)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
              <div>
                <label className={labelClass}>
                  जुना पिग्मी खाते क्र. <span className="text-gray-500 text-[10px] font-mono">(Old/Legacy A/c No)</span>
                </label>
                <input 
                  type="text" 
                  className={`${inputClass} font-mono font-bold text-gray-800`}
                  value={formData.legacyAccountNumber}
                  onChange={(e) => setFormData({ ...formData, legacyAccountNumber: e.target.value })}
                  placeholder="उदा. PG-45 किंवा 12"
                />
                <span className="text-[10px] text-slate-500 font-medium block mt-0.5">
                  (जुने पासबुक क्र. / जुना खाते क्र.)
                </span>
              </div>

              <div>
                <label className={labelClass}>
                  मूळ उघडल्याची तारीख (Opening Date) <span className="text-red-500">*</span>
                </label>
                <CbsDateInput 
                  required
                  max={maxAllowedOpeningDate}
                  className={inputClass}
                  value={formData.openingDate}
                  onChange={(e) => setFormData({ ...formData, openingDate: e.target.value })}
                />
                {maxAllowedOpeningDate && (
                  <span className="text-[10px] text-slate-500 font-medium block mt-0.5">
                    (जास्तीत जास्त: {maxAllowedOpeningDate.split('-').reverse().join('/')} पर्यंत)
                  </span>
                )}
              </div>

              <div>
                <label className={labelClass}>३१ मार्च ची शिल्लक रक्कम (Balance ₹) <span className="text-red-500">*</span></label>
                <input 
                  ref={balanceInputRef}
                  type="number" 
                  step="0.01"
                  required
                  className={`${inputClass} font-mono font-bold text-emerald-700`}
                  value={formData.openingBalance}
                  onChange={(e) => setFormData({ ...formData, openingBalance: e.target.value })}
                  onFocus={(e) => e.target.select()}
                  placeholder="0.00"
                />
              </div>

              <div>
                <label className={labelClass}>
                  ३१ मार्च देणे व्याज तरतूद <span className="text-gray-500 text-[10px] font-mono">(Payable ₹)</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className={`${inputClass} font-mono font-bold ${
                    isSelectedSchemeProvision
                      ? 'border-amber-500 bg-amber-50/60 text-amber-900'
                      : 'text-amber-800'
                  }`}
                  value={formData.openingPayableInterest}
                  onChange={(e) => setFormData({ ...formData, openingPayableInterest: e.target.value })}
                  onFocus={(e) => e.target.select()}
                  placeholder="0.00"
                />
                <span className="text-[9.5px] text-amber-800 font-medium block mt-0.5">
                  मुद्दल शिलकीत न मिसळता स्वतंत्र देणे व्याज तरतूद नोंद
                </span>
              </div>

              <div>
                <label className={labelClass}>
                  शिल्लक तारीख (As Of Date) <span className="text-red-500">*</span>
                </label>
                <CbsDateInput 
                  required
                  className={`${inputClass} font-mono font-bold text-primary`}
                  value={formData.asOfDate}
                  onChange={(e) => setFormData({ ...formData, asOfDate: e.target.value })}
                />
                <span className="text-[10px] text-gray-500 block mt-0.5">
                  * {formData.financialYear} चे ३१ मार्च अखेर
                </span>
              </div>
            </div>
          </div>

          {/* Form Action Buttons */}
          <div className="pt-2 flex justify-end gap-2 border-t border-gray-200">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{editingAccountId ? 'संपादन रद्द करा' : 'नवीन फॉर्म (Reset)'}</span>
            </button>

            <button
              type="submit"
              disabled={loading || obLock.isLocked}
              className={`px-6 py-2 ${
                editingAccountId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:opacity-90'
              } text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all`}
            >
              <Save className="w-4 h-4" />
              <span>{loading ? 'जतन होत आहे...' : editingAccountId ? 'बदल सेव्ह करा (Update)' : 'पिग्मी खाते स्थलांतर सेव्ह करा (Migrate Pigmy)'}</span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: MIGRATED PIGMY ACCOUNTS LIST                                */}
      {/* ========================================================================= */}
      {showMigratedModal && (
        <div className="fixed inset-0 bg-[#3B0F0B]/55 backdrop-blur-xs flex items-center justify-center z-50 p-1.5 sm:p-3 overflow-y-auto animate-in fade-in duration-150">
          <div className="cbs-list-modal-shell w-[98vw] max-w-[1560px] max-h-[94vh] flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div
              className="text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-amber-300/40"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="w-7 h-7 rounded-lg bg-white/15 border border-amber-200/40 flex items-center justify-center">
                  <Coins className="w-4 h-4 text-amber-100" />
                </div>
                <h2 className="text-sm font-extrabold tracking-tight">
                  स्थलांतरित पिग्मी खाती यादी (Migrated Pigmy Accounts)
                </h2>
                <span className="bg-amber-300/20 border border-amber-200/40 text-amber-50 text-[10.5px] px-2.5 py-0.5 rounded-full font-mono font-bold">
                  एकूण: {filteredAccounts.length} खाती
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowMigratedModal(false)}
                className="text-amber-100 hover:text-white hover:bg-white/15 p-1 rounded-lg transition-colors cursor-pointer"
                title="बंद करा (Close)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Filter Toolbar */}
            <div className="px-3 py-2 bg-[#FDF4EF] border-b border-amber-200/80 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-1.5 flex-1">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#9A3412]/70 absolute left-2.5 top-2" />
                  <input 
                    type="text" 
                    placeholder="खाते क्र., जुना क्र., CIF, नाव, मोबाईल, एजंट..." 
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-8 pr-6 py-1 border border-amber-300/90 rounded-md text-[11px] h-[28px] w-56 lg:w-64 focus:outline-none focus:border-[#B44814] bg-white text-[#4A1410] font-medium"
                  />
                  {searchTerm && (
                    <button 
                      type="button"
                      onClick={() => setSearchTerm('')} 
                      className="absolute right-2 top-1.5 text-[#8C5E4F] hover:text-[#4A1410] text-xs cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>

                <select
                  value={modalBranchFilter}
                  disabled={!isHOUser}
                  onChange={(e) => {
                    setModalBranchFilter(e.target.value);
                    setSelectedAccountIds([]);
                  }}
                  className={`text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-semibold focus:outline-none focus:border-[#B44814] ${!isHOUser ? 'opacity-80 cursor-not-allowed bg-slate-100' : ''}`}
                >
                  {isHOUser && <option value="ALL">सर्व शाखा (All Branches)</option>}
                  {safeArray(branches).map((b: any) => (
                    <option key={b.branchID} value={String(b.branchID)}>
                      {b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName}
                    </option>
                  ))}
                </select>

                <select
                  value={modalSchemeFilter}
                  onChange={(e) => setModalSchemeFilter(e.target.value)}
                  className="text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814]"
                >
                  <option value="ALL">सर्व पिग्मी योजना</option>
                  {safeArray(schemes).map((s: any) => (
                    <option key={s.pigmySchemeID} value={String(s.pigmySchemeID)}>
                      {s.schemeName}
                    </option>
                  ))}
                </select>

                <select
                  value={modalAgentFilter}
                  onChange={(e) => setModalAgentFilter(e.target.value)}
                  className="text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814]"
                >
                  <option value="ALL">सर्व एजंट</option>
                  {safeArray(agents).map((a: any) => (
                    <option key={a.pigmyAgentID} value={String(a.pigmyAgentID)}>
                      {a.agentName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="hidden lg:flex items-center gap-1.5 text-[10.5px]">
                  <div className="bg-white border border-amber-200 text-[#5A1A14] px-2 py-1 rounded-md font-bold font-mono">
                    आरंभिक: ₹{filteredOpeningTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  {filteredPayableTotal > 0 && (
                    <div className="bg-amber-50 border border-amber-300 text-amber-900 px-2 py-1 rounded-md font-bold font-mono">
                      तरतूद: ₹{filteredPayableTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </div>
                  )}
                  <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-2 py-1 rounded-md font-bold font-mono">
                    सध्याची: ₹{filteredCurrentTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={filteredAccounts.length === 0}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-2.5 py-1 rounded-md text-[11px] font-bold transition-all shadow-2xs flex items-center gap-1 cursor-pointer h-[28px]"
                  title="एक्सेल फाइल डाउनलोड करा"
                >
                  <FileSpreadsheet size={13} />
                  <span>एक्सेल</span>
                </button>
              </div>
            </div>

            {/* Bulk Branch Reassignment Toolbar (HO/Admin Only) */}
            {isHOUser && !obLock.isLocked && selectedAccountIds.length > 0 && (
              <div className="px-3 py-2 bg-amber-100/95 border-b border-amber-400 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[#4A1410]">
                  <span className="px-2 py-0.5 rounded-full bg-[#7C2418] text-white">
                    निवडलेली खाती: {selectedAccountIds.length}
                  </span>
                  <Building2 className="w-4 h-4 text-[#7C2418]" />
                  <span>नवीन शाखा:</span>
                  <select
                    value={bulkTargetBranchId}
                    onChange={(e) => setBulkTargetBranchId(e.target.value)}
                    className="h-[27px] px-2 rounded border border-amber-500 bg-white text-[#4A1410] font-bold text-[11px]"
                  >
                    <option value="">-- नवीन शाखा निवडा --</option>
                    {safeArray(branches).map((b: any) => (
                      <option key={`bulk-b-${b.branchID}`} value={String(b.branchID)}>
                        {b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1 cursor-pointer select-none font-semibold text-[#5A1A14]">
                    <input
                      type="checkbox"
                      checked={bulkRegenerateAccNo}
                      onChange={(e) => setBulkRegenerateAccNo(e.target.checked)}
                      className="accent-[#7C2418]"
                    />
                    <span>नवीन शाखेनुसार 14-अंकी खाते क्र. अपडेट करा</span>
                  </label>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedAccountIds([])}
                    className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded text-[11px] font-bold cursor-pointer"
                  >
                    निवड रद्द करा
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkReassignBranch}
                    disabled={bulkReassigning || !bulkTargetBranchId}
                    className="px-3.5 py-1 bg-[#7C2418] hover:bg-[#5A1A14] text-white rounded text-[11px] font-bold shadow-xs disabled:opacity-50 cursor-pointer flex items-center gap-1"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${bulkReassigning ? 'animate-spin' : ''}`} />
                    <span>{bulkReassigning ? 'हस्तांतरण सुरू...' : '🔄 निवडलेल्या खात्यांची शाखा बदला'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Modal Table Content (Ultra-Compact Single-Line .cbs-list-table) */}
            <div className="flex-1 overflow-auto p-2 bg-[#FFFBF7] slim-scrollbar">
              <div className="bg-white rounded-lg shadow-2xs border border-amber-200/90 overflow-x-auto slim-scrollbar">
                <table className="cbs-list-table min-w-[1840px]">
                  <thead>
                    <tr>
                      {isHOUser && !obLock.isLocked && (
                        <th className="text-center w-8 border-r border-amber-200/20">
                          <input
                            type="checkbox"
                            className="accent-amber-500 cursor-pointer"
                            title="सर्व खाती निवडा"
                            checked={
                              filteredAccounts.length > 0 &&
                              filteredAccounts.every(a => selectedAccountIds.includes(a.pigmyAccountID))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedAccountIds(Array.from(new Set([...selectedAccountIds, ...filteredAccounts.map(a => a.pigmyAccountID)])));
                              } else {
                                const visibleSet = new Set(filteredAccounts.map(a => a.pigmyAccountID));
                                setSelectedAccountIds(selectedAccountIds.filter(id => !visibleSet.has(id)));
                              }
                            }}
                          />
                        </th>
                      )}
                      <th className="text-center w-10 border-r border-amber-200/20">अ.क्र.</th>
                      <th className="text-center w-24 border-r border-amber-200/20 sticky left-0 bg-[#5A1A14] z-20">कृती</th>
                      <th className="text-left border-r border-amber-200/20">CBS खाते क्र.</th>
                      <th className="text-center border-r border-amber-200/20">जुना खाते क्र.</th>
                      <th className="text-center border-r border-amber-200/20">मागील खाते क्र.</th>
                      <th className="text-left border-r border-amber-200/20">शाखा</th>
                      <th className="text-center border-r border-amber-200/20">CIF क्र.</th>
                      <th className="text-left border-r border-amber-200/20">खातेदाराचे नाव</th>
                      <th className="text-center border-r border-amber-200/20">मोबाईल क्र.</th>
                      <th className="text-left border-r border-amber-200/20">पिग्मी योजना</th>
                      <th className="text-left border-r border-amber-200/20">एजंट नाव</th>
                      <th className="text-right border-r border-amber-200/20">दैनिक हप्ता (₹)</th>
                      <th className="text-right border-r border-amber-200/20">आरंभिक शिल्लक (₹)</th>
                      <th className="text-right border-r border-amber-200/20">देणे व्याज तरतूद (₹)</th>
                      <th className="text-right border-r border-amber-200/20">सध्याची शिल्लक (₹)</th>
                      <th className="text-center border-r border-amber-200/20">व्याजदर (%)</th>
                      <th className="text-center border-r border-amber-200/20">उघडल्याचा दिनांक</th>
                      <th className="text-center border-r border-amber-200/20">मुदतपूर्ती दिनांक</th>
                      <th className="text-center">स्थिती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAccounts.map((acc, idx) => {
                      const openBal = Number(acc.openingBalance ?? 0);
                      const curBal = Number(acc.totalDepositedAmount ?? 0);
                      const legNo = acc.oldAccountNo || acc.legacyAccountNumber || '';
                      return (
                        <tr key={acc.pigmyAccountID} className={`whitespace-nowrap ${selectedAccountIds.includes(acc.pigmyAccountID) ? 'bg-amber-50/90' : ''}`}>
                          {isHOUser && !obLock.isLocked && (
                            <td className="text-center border-r border-amber-100">
                              <input
                                type="checkbox"
                                className="accent-[#7C2418] cursor-pointer"
                                checked={selectedAccountIds.includes(acc.pigmyAccountID)}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedAccountIds(prev => (prev.includes(acc.pigmyAccountID) ? prev : [...prev, acc.pigmyAccountID]));
                                  } else {
                                    setSelectedAccountIds(prev => prev.filter(id => id !== acc.pigmyAccountID));
                                  }
                                }}
                              />
                            </td>
                          )}
                          <td className="text-center font-mono text-[#7A5243] font-bold border-r border-amber-100">{idx + 1}</td>
                          <td className="text-center border-r border-amber-100 sticky left-0 bg-inherit z-10">
                            <div className="inline-flex items-center gap-1">
                              <button 
                                type="button" 
                                onClick={() => handleEdit(acc)} 
                                className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 rounded text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <Edit2 className="w-2.5 h-2.5" />
                                <span>सुधारा</span>
                              </button>
                              <button 
                                type="button" 
                                onClick={() => handleDelete(acc.pigmyAccountID, acc.accountNo)} 
                                className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                                <span>बाद</span>
                              </button>
                            </div>
                          </td>
                          <td className="font-mono font-bold text-[#9A3412] border-r border-amber-100">
                            {acc.formattedAccountNo || format14DigitDisplay(acc.accountNo)}
                          </td>
                          <td className="text-center font-mono border-r border-amber-100">
                            {legNo ? (
                              <span className="px-1.5 py-0.2 rounded bg-amber-50 text-[#7C2418] border border-amber-200 font-bold text-[10px]">
                                {legNo}
                              </span>
                            ) : <span className="text-slate-400">-</span>}
                          </td>
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {acc.previousAccountNo || '-'}
                          </td>
                          <td className="text-[#5C3A2E] font-medium border-r border-amber-100">
                            {getBranchDisplayName(acc)}
                          </td>
                          <td className="text-center font-mono font-bold text-[#7C2418] border-r border-amber-100">
                            {acc.customer?.cifNo || acc.cifNo || '-'}
                          </td>
                          <td className="font-bold text-[#4A1410] border-r border-amber-100">
                            {acc.customer ? `${acc.customer.firstName || ''} ${acc.customer.middleName ? acc.customer.middleName + ' ' : ''}${acc.customer.lastName || ''}`.trim() : (acc.customerName || `खातेदार #${acc.customerID}`)}
                          </td>
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {acc.customer?.mobileNo || acc.mobileNo || '-'}
                          </td>
                          <td className="font-semibold text-[#4A1410] border-r border-amber-100">
                            {acc.pigmyScheme?.schemeName || acc.schemeName || '-'}
                          </td>
                          <td className="text-[#5C3A2E] border-r border-amber-100">
                            {acc.pigmyAgent?.agentName || acc.agentName || '-'}
                          </td>
                          <td className="text-right font-mono text-[#4A1410] border-r border-amber-100">
                            ₹{Number(acc.dailyDepositAmount || 0).toLocaleString('en-IN')}
                          </td>
                          <td className="text-right font-mono font-bold text-[#4A1410] border-r border-amber-100">
                            ₹{openBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="text-right font-mono font-bold text-amber-800 border-r border-amber-100">
                            {Number(acc.openingPayableInterest ?? 0) > 0
                              ? `₹${Number(acc.openingPayableInterest ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                              : '-'}
                          </td>
                          <td className="text-right font-mono font-bold text-emerald-700 border-r border-amber-100">
                            ₹{curBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="text-center font-mono font-bold text-[#9A3412] border-r border-amber-100">
                            {Number(acc.interestRate || 0).toFixed(2)}%
                          </td>
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {formatDateDisplay(acc.openingDate)}
                          </td>
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {formatDateDisplay(acc.maturityDate)}
                          </td>
                          <td className="text-center">
                            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold border ${
                              (acc.status || 'Active') === 'Active' ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-rose-50 text-rose-800 border-rose-300'
                            }`}>
                              {(acc.status || 'Active') === 'Active' ? 'सक्रिय' : 'बंद'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredAccounts.length === 0 && (
                      <tr>
                        <td colSpan={isHOUser && !obLock.isLocked ? 20 : 19} className="px-6 py-10 text-center text-[#8C5E4F] font-bold bg-[#FFFBF7]">
                          कोणतेही स्थलांतरित पिग्मी खाते सापडले नाही.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {filteredAccounts.length > 0 && (
                    <tfoot className="sticky bottom-0 bg-[#FDF4EF] border-t-2 border-amber-300 font-extrabold text-[#4A1410]">
                      <tr className="whitespace-nowrap">
                        <td colSpan={isHOUser && !obLock.isLocked ? 13 : 12} className="px-3 py-1.5 text-right border-r border-amber-200 text-[11px]">
                          एकूण ({filteredAccounts.length} खाती):
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] border-r border-amber-200">
                          ₹{filteredOpeningTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-amber-900 border-r border-amber-200">
                          ₹{filteredPayableTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-emerald-800 border-r border-amber-200">
                          ₹{filteredCurrentTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td colSpan={4}></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-3.5 py-2 bg-[#FDF4EF] border-t border-amber-200/80 flex justify-between items-center text-[11px] shrink-0">
              <span className="text-[#7A5243] font-medium">
                💡 टीप: 'सुधारा' वर क्लिक केल्यास खाते थेट मुख्य फॉर्ममध्ये संपादन करण्यासाठी लोड होईल.
              </span>
              <button
                type="button"
                onClick={() => setShowMigratedModal(false)}
                className="px-4 py-1 bg-white hover:bg-amber-50 text-[#5A1A14] border border-amber-300 rounded-md text-xs font-bold transition-all cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ATTRACTIVE SUCCESS CONFIRMATION MODAL (छान आणि आकर्षक संदेश पेटी) */}
      {successModalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden transform transition-all scale-100 animate-in zoom-in-95 duration-200">
            
            {/* Modal Header with Emerald Gradient */}
            <div className="p-5 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 text-white flex justify-between items-center relative overflow-hidden shadow-sm">
              <div className="absolute -right-6 -bottom-6 w-24 h-24 bg-white/10 rounded-full blur-xl pointer-events-none"></div>
              <div className="flex items-center gap-3 relative z-10">
                <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md border border-white/30 flex items-center justify-center text-white shadow-inner">
                  <CheckCircle2 className="w-7 h-7 stroke-[2.5]" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="font-extrabold text-base tracking-tight">
                      {successModalData.isEdit ? 'पिग्मी खाते अद्ययावत केले!' : '🎉 पिग्मी खाते स्थलांतर यशस्वी!'}
                    </h3>
                    <Sparkles className="w-4 h-4 text-amber-300 animate-pulse" />
                  </div>
                  <p className="text-[11px] text-emerald-100 font-medium">
                    {successModalData.isEdit ? 'Pigmy Account Updated Successfully' : 'Pigmy Opening Balance Migrated Successfully'}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setSuccessModalData(null)}
                className="p-1.5 rounded-full hover:bg-white/20 text-white/90 hover:text-white transition-colors relative z-10 cursor-pointer"
                title="बंद करा"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body with Rich Metadata */}
            <div className="p-5 space-y-4 bg-slate-50/80 text-xs">
              
              {/* Highlight Card: Account Number & Balance */}
              <div className="bg-gradient-to-br from-emerald-50 via-teal-50 to-emerald-100/60 p-4 rounded-2xl border border-emerald-200/80 text-center space-y-1 shadow-2xs">
                <span className="text-[10px] font-extrabold text-emerald-800 uppercase tracking-widest block">
                  स्थलांतरित पिग्मी खाते क्रमांक (Account No)
                </span>
                <div className="text-2xl font-black text-emerald-950 font-mono tracking-wider">
                  {successModalData.accountNo}
                </div>
                {successModalData.legacyAccountNumber && successModalData.legacyAccountNumber !== '-' && (
                  <div className="inline-block mt-1 px-2.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 font-mono font-bold text-xs rounded-full shadow-2xs">
                    जुना पिग्मी खाते क्र.: {successModalData.legacyAccountNumber}
                  </div>
                )}
                <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-white/90 rounded-full border border-emerald-300/80 shadow-2xs mt-1.5">
                  <span className="text-[11px] text-slate-500 font-semibold">आरंभिक शिल्लक (Opening Balance):</span>
                  <span className="text-sm font-black text-emerald-700 font-mono">
                    ₹ {successModalData.openingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                {Number(successModalData.openingPayableInterest || 0) > 0 && (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-50 rounded-full border border-amber-300 shadow-2xs mt-1 ml-1">
                    <span className="text-[11px] text-amber-800 font-semibold">देणे व्याज तरतूद:</span>
                    <span className="text-sm font-black text-amber-900 font-mono">
                      ₹ {Number(successModalData.openingPayableInterest).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
              </div>

              {/* 2-Column Information Grid */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-2.5">
                
                {/* Row 1: Customer Name */}
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500 font-semibold flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-primary" />
                    <span>खातेदाराचे नाव:</span>
                  </span>
                  <div className="text-right">
                    <span className="font-extrabold text-slate-900 text-xs">{successModalData.customerName}</span>
                    <span className="ml-1.5 px-1.5 py-0.5 bg-primary/10 text-primary font-mono text-[10px] font-bold rounded">
                      [CIF: {successModalData.cifNo}]
                    </span>
                  </div>
                </div>

                {/* Row 2: Scheme */}
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500 font-semibold flex items-center gap-1.5">
                    <Coins className="w-3.5 h-3.5 text-amber-600" />
                    <span>पिग्मी योजना:</span>
                  </span>
                  <div className="text-right">
                    <span className="font-bold text-slate-800">{successModalData.schemeName}</span>
                    <span className="ml-1.5 px-1.5 py-0.5 bg-amber-100 text-amber-900 font-bold text-[10px] rounded">
                      {successModalData.interestRate}% व्याज
                    </span>
                  </div>
                </div>

                {/* Row 3: Agent */}
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500 font-semibold flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-[#B44814]" />
                    <span>पिग्मी एजंट:</span>
                  </span>
                  <span className="font-bold text-slate-800">{successModalData.agentName}</span>
                </div>

                {/* Row 4: As Of Date & Financial Year */}
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-slate-500 font-semibold flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                    <span>शिल्लक तारीख (As Of Date):</span>
                  </span>
                  <div className="text-right font-mono font-bold text-slate-900">
                    {successModalData.asOfDate ? successModalData.asOfDate.split('-').reverse().join('/') : '-'}
                    <span className="ml-1 text-[10px] text-gray-500 font-sans font-normal">
                      ({successModalData.financialYear} अखेर)
                    </span>
                  </div>
                </div>

              </div>

              {/* Success Info Footer Note */}
              <div className="p-2.5 bg-emerald-50 rounded-xl border border-emerald-200/70 flex items-center gap-2 text-[11px] text-emerald-900 font-medium">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>सदर खात्याची सुरुवातीची शिल्लक रोजकीर्द व तेरीज पत्रकात स्वयंचलित जोडली गेली आहे.</span>
              </div>
            </div>

            {/* Modal Footer Actions Bar */}
            <div className="p-4 bg-white border-t border-slate-200 flex flex-wrap justify-between items-center gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-slate-300 shadow-2xs"
                >
                  <Printer className="w-3.5 h-3.5 text-slate-600" />
                  <span>प्रिंट पावती</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSuccessModalData(null);
                    fetchMigratedAccounts();
                    setShowMigratedModal(true);
                  }}
                  className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-slate-300 shadow-2xs"
                >
                  <Layers className="w-3.5 h-3.5 text-primary" />
                  <span>सर्व यादी पहा</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSuccessModalData(null);
                  setTimeout(() => {
                    balanceInputRef.current?.focus();
                  }, 100);
                }}
                className="px-5 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold rounded-xl text-xs shadow-md flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <span>➕ पुढील नवीन नोंद करा</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: MULTI-SCHEME PIGMY EXCEL IMPORT PREVIEW                            */}
      {/* ========================================================================= */}
      {showImportModal && excelImportPreview && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-[97vw] xl:max-w-[1460px] w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="bg-emerald-700 text-white px-4 py-2.5 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5" />
                <h2 className="text-sm font-bold">
                  मल्टी-स्कीम पिग्मी आरंभिक शिल्लक एक्सेल आयात ({excelImportPreview.fileName})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => { setShowImportModal(false); setExcelImportPreview(null); }}
                className="text-white/80 hover:text-white p-1 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 bg-white border border-amber-300 rounded px-2 py-0.5">
                  <Building2 className="w-3.5 h-3.5 text-[#7C2418]" />
                  <span className="font-bold text-[#5A1A14]">लक्ष्य शाखा (Default):</span>
                  <select
                    value={String(excelImportPreview.defaultBranchID)}
                    disabled={!isHOUser}
                    onChange={(e) => handleImportDefaultBranchChange(Number(e.target.value))}
                    className={`font-bold text-[#4A1410] bg-transparent focus:outline-none ${!isHOUser ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    {safeArray(branches).map((b: any) => (
                      <option key={`imp-def-b-${b.branchID}`} value={String(b.branchID)}>
                        {b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName}
                      </option>
                    ))}
                  </select>
                </div>
                <span className="px-2 py-0.5 rounded bg-white border border-gray-300 font-bold">
                  एकूण ओळी: {excelImportPreview.rows.length}
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold">
                  ✓ वैध: {excelImportPreview.rows.filter(r => r.isValid).length}
                </span>
                {excelImportPreview.rows.some(r => !r.isValid) && (
                  <span className="px-2 py-0.5 rounded bg-red-100 text-red-900 border border-red-300 font-bold">
                    ✕ अवैध: {excelImportPreview.rows.filter(r => !r.isValid).length}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {excelImportPreview.branchSummary.map(bs => (
                  <span key={`imp-bs-${bs.branchId}`} className="px-2 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-300 font-bold">
                    🏢 {bs.branchName}: {bs.count} खाती (₹{bs.totalBalance.toLocaleString('en-IN')})
                  </span>
                ))}
                {excelImportPreview.schemeSummary.map(ss => (
                  <span key={`imp-ss-${ss.schemeId}`} className="px-2 py-0.5 rounded bg-orange-50 text-[#5A1A14] border border-amber-200 font-bold">
                    {ss.schemeName}: {ss.count} खाती (₹{ss.totalBalance.toLocaleString('en-IN')}
                    {ss.totalPayable > 0 ? ` | तरतूद: ₹${ss.totalPayable.toLocaleString('en-IN')}` : ''})
                  </span>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-auto p-2 bg-slate-100">
              <table className="w-full text-left border-collapse text-[11px] bg-white border border-gray-200 leading-tight">
                <thead className="bg-[#5A1A14] sticky top-0 text-amber-50 font-bold border-b border-amber-400/30">
                  <tr>
                    <th className="p-1.5 border-r border-amber-400/25 text-center whitespace-nowrap">ओळ</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">शाखा</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">खातेदार (CIF)</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">पिग्मी योजना</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">एजंट</th>
                    <th className="p-1.5 border-r border-amber-400/25 whitespace-nowrap">जुना क्र.</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">शिल्लक (₹)</th>
                    <th className="p-1.5 border-r border-amber-400/25 text-right whitespace-nowrap">देणे व्याज तरतूद (₹)</th>
                    <th className="p-1.5 whitespace-nowrap">स्थिती / त्रुटी</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {excelImportPreview.rows.map((r) => (
                    <tr key={`imp-row-${r.rowNumber}`} className={r.isValid ? 'hover:bg-emerald-50/40' : 'bg-red-50'}>
                      <td className="p-1.5 border-r border-gray-200 text-center font-mono align-middle">{r.rowNumber}</td>
                      <td className="p-1.5 border-r border-gray-200 align-middle">
                        <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200 font-bold whitespace-nowrap">
                          {r.branchName}
                        </span>
                      </td>
                      <td className="p-1.5 border-r border-gray-200 align-middle">
                        <div className="font-bold text-gray-900">{r.customerName}</div>
                        <div className="text-[10px] font-mono text-gray-500">{r.customerCif}</div>
                      </td>
                      <td className="p-1.5 border-r border-gray-200 align-middle">
                        <span className="px-1.5 py-0.5 rounded bg-orange-50 text-[#7C2418] border border-amber-200 font-bold">
                          {r.schemeName}
                        </span>
                      </td>
                      <td className="p-1.5 border-r border-gray-200 align-middle">{r.agentName}</td>
                      <td className="p-1.5 border-r border-gray-200 font-mono align-middle">{r.legacyAccountNumber || '-'}</td>
                      <td className="p-1.5 border-r border-gray-200 text-right font-mono font-bold text-emerald-700 align-middle">
                        ₹{r.openingBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="p-1.5 border-r border-gray-200 text-right font-mono font-bold text-amber-800 align-middle">
                        {r.openingPayableInterest > 0
                          ? `₹${r.openingPayableInterest.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                          : '-'}
                      </td>
                      <td className="p-1.5 align-middle">
                        {r.isValid ? (
                          <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded font-bold">✓ वैध</span>
                        ) : (
                          <span className="text-red-700 font-bold">❌ {r.error}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-3 bg-white border-t border-gray-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => { setShowImportModal(false); setExcelImportPreview(null); }}
                className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded text-xs font-bold cursor-pointer"
              >
                रद्द करा
              </button>
              <button
                type="button"
                onClick={handleConfirmExcelImport}
                disabled={importingExcel || excelImportPreview.rows.some(r => !r.isValid) || excelImportPreview.rows.length === 0}
                className="px-5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {importingExcel ? 'आयात सुरू आहे...' : `सर्व ${excelImportPreview.rows.filter(r => r.isValid).length} खाती आयात करा`}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
