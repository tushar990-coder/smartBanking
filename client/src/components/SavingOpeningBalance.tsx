import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import SearchableSelect from './SearchableSelect';
import CustomerSearchSelect, { CustomerOption, CustomerSearchSelectHandle } from './common/CustomerSearchSelect';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser, resolveBranchIdOrFallback, resolveWriteBranchId } from '../utils/branchAccess';
import { getCachedMasterArray, safeArray, filterSchemesForBranch } from '../utils/apiCache';
import {
  Wallet,
  CheckCircle2,
  AlertCircle,
  Calendar,
  Building2,
  UserCheck,
  Search,
  BookOpen,
  ShieldCheck,
  RotateCcw,
  X,
  List,
  Percent,
  Edit2,
  Trash2,
  ArrowLeft,
  FileSpreadsheet,
  Plus,
  Layers,
  CheckCircle,
  XCircle,
  Save
} from 'lucide-react';
import * as XLSX from 'xlsx';
import CbsDateInput from './common/CbsDateInput';
import { useOpeningBalanceLock } from '../hooks/useOpeningBalanceLock';
import OpeningBalanceLockBanner from './OpeningBalanceLockBanner';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';
const SavingOpeningBalanceExcelImportModal = React.lazy(() => import('./SavingOpeningBalanceExcelImportModal'));

interface CustomerItem extends CustomerOption {
  id?: number;
  legacyCustomerNo?: string;
  [key: string]: any;
}

const SavingOpeningBalance: React.FC = () => {
  const obLock = useOpeningBalanceLock();
  const { user, globalBranchId } = useAuth();
  const [customers, setCustomers] = useState<CustomerItem[]>(
    () => getCachedMasterArray<CustomerItem>('/api/Customers?lightweight=true')
  );
  const [branches, setBranches] = useState<any[]>(
    () => getCachedMasterArray<any>('/api/Branches')
  );
  const [ledgers, setLedgers] = useState<any[]>(
    () => getCachedMasterArray<any>('/api/Ledgers')
  );
  const [schemes, setSchemes] = useState<any[]>(
    () => getCachedMasterArray<any>('/api/SavingSettings/Interest')
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showMigratedModal, setShowMigratedModal] = useState(false);
  const [showExcelImportModal, setShowExcelImportModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [migratedAccounts, setMigratedAccounts] = useState<any[]>([]);
  const [customerSavingAccounts, setCustomerSavingAccounts] = useState<any[]>([]);
  const [editAccountNo, setEditAccountNo] = useState<string>('');
  const migratedAccountsLoadedRef = useRef<boolean>(false);
  const [showDuplicateConfirmModal, setShowDuplicateConfirmModal] = useState(false);
  const [confirmedCustomerID, setConfirmedCustomerID] = useState<number | null>(null);
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const [modalAccountTypeFilter, setModalAccountTypeFilter] = useState('ALL');
  const [modalSchemeFilter, setModalSchemeFilter] = useState('ALL');
  const [modalStatusFilter, setModalStatusFilter] = useState('ALL');
  const [modalBranchFilter, setModalBranchFilter] = useState<string>(() => {
    const eff = getEffectiveBranchId(user, localStorage.getItem('globalBranchId'));
    return !eff || eff === 'all' ? 'ALL' : String(eff);
  });

  const [isEditMode, setIsEditMode] = useState(false);
  const [editAccountId, setEditAccountId] = useState<number | null>(null);
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [jointHolderCustomerIDs, setJointHolderCustomerIDs] = useState<number[]>([]);
  const [selectedJointCustomerID, setSelectedJointCustomerID] = useState<number | null>(null);
  const [nextAccountNoPreview, setNextAccountNoPreview] = useState<string>('');
  const formContainerRef = useRef<HTMLDivElement>(null);
  const customerSelectRef = useRef<CustomerSearchSelectHandle>(null);
  const openingBalanceInputRef = useRef<HTMLInputElement>(null);

  const API_URL = '/api';

  const labelClass = "block text-[11px] font-bold text-[#5A1A14] mb-0.5";
  const inputClass = "w-full text-[11px] border border-amber-300/80 rounded-md px-2 py-1 focus:ring-2 focus:ring-[#B44814]/20 focus:border-[#B44814] focus:outline-none bg-white text-[#4A1410] font-medium transition duration-150 h-[28px]";

  const formatDateDisplay = (raw?: string | null) => {
    if (!raw) return '-';
    const s = String(raw).trim().split('T')[0];
    const parts = s.split('-');
    if (parts.length === 3 && parts[0].length === 4) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return s || '-';
  };

  const defaultCachedScheme = schemes.length > 0 ? schemes[0] : null;
  const initialFormState = {
    branchID: resolveWriteBranchId(user, localStorage.getItem('globalBranchId')),
    customerID: 0,
    oldAccountNo: '',
    settingID: defaultCachedScheme ? defaultCachedScheme.settingID : 0,
    accountType: 'Personal',
    openingDate: '',
    ledgerID: defaultCachedScheme
      ? defaultCachedScheme.savingLiabilityLedgerID || defaultCachedScheme.ledgerID || defaultCachedScheme.interestExpenseLedgerID || 0
      : 0,
    openingBalance: 0,
    interestRate: defaultCachedScheme ? (defaultCachedScheme.interestRate ?? 4.0) : 4.0,
    minimumBalance: defaultCachedScheme ? Number(defaultCachedScheme.minimumBalance ?? 0) : 500,
    status: 'Active',
    nomineeName: '',
    nomineeRelation: '',
    nomineeAddress: '',
    lastInterestPostingDate: ''
  };

  const [formData, setFormData] = useState(initialFormState);

  const handleJointCustomerSelect = (cId: number | '') => {
    if (!cId) {
      setSelectedJointCustomerID(null);
      return;
    }
    const numId = Number(cId);
    if (numId === Number(formData.customerID)) {
      setError('मुख्य खातेदाराला सह-खातेदार म्हणून जोडता येत नाही.');
      return;
    }
    if (!jointHolderCustomerIDs.includes(numId)) {
      setJointHolderCustomerIDs(prev => [...prev, numId]);
      setError('');
    }
    setSelectedJointCustomerID(null);
  };

  const addJointHolder = () => {
    if (!selectedJointCustomerID) return;
    handleJointCustomerSelect(selectedJointCustomerID);
  };

  const removeJointHolder = (id: number) => {
    setJointHolderCustomerIDs(prev => prev.filter(cId => cId !== id));
  };

  const getCustomerDisplayName = (cId: number) => {
    const cust = safeArray(customers).find(m => (m.customerID || m.id) === cId);
    if (!cust) return `खातेदार #${cId}`;
    const cif = cust.cifNo ? `[CIF: ${cust.cifNo}] ` : '';
    const name = `${cust.firstName || ''} ${cust.middleName ? cust.middleName + ' ' : ''}${cust.lastName || ''}`.trim();
    return `${cif}${name}`;
  };

  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    fetchBranches();
    fetchSchemes();
    fetchLedgers();
    fetchNextAccountNo(resolveBranchIdOrFallback(user, formData.branchID, globalBranchId));
    const timer = setTimeout(() => {
      if (!isMountedRef.current) return;
      fetchCustomers();
    }, 40);
    return () => {
      isMountedRef.current = false;
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const cid = Number(formData.customerID || 0);
    if (!cid || cid <= 0) {
      setCustomerSavingAccounts([]);
      return;
    }
    let cancelled = false;
    axios.get(`${API_URL}/SavingAccounts?customerId=${cid}`)
      .then((res) => {
        if (!cancelled && isMountedRef.current) {
          setCustomerSavingAccounts(safeArray(res.data));
        }
      })
      .catch(() => {
        if (!cancelled && isMountedRef.current) {
          setCustomerSavingAccounts([]);
        }
      });
    return () => { cancelled = true; };
  }, [formData.customerID]);

  useEffect(() => {
    if (formData.branchID) {
      fetchNextAccountNo(Number(formData.branchID));
    }
  }, [formData.branchID]);

  const fetchNextAccountNo = async (branchId: number) => {
    try {
      const response = await axios.get(`${API_URL}/SavingAccounts/next-account-no?branchId=${branchId}`);
      if (isMountedRef.current && response.data?.nextAccountNo) {
        setNextAccountNoPreview(response.data.nextAccountNo);
      }
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching next account number preview', err);
      }
    }
  };

  const fetchSchemes = async () => {
    try {
      const activeBranch = resolveBranchIdOrFallback(user, formData.branchID, globalBranchId);
      const response = await axios.get(`${API_URL}/SavingSettings/Interest`, { params: { branchId: activeBranch } });
      if (!isMountedRef.current) return;
      const list = filterSchemesForBranch(safeArray(response.data), activeBranch);
      if (list.length > 0) {
        setSchemes(list);
        const defaultScheme = list[0];
        const mappedLedgerId = defaultScheme.savingLiabilityLedgerID || defaultScheme.ledgerID || defaultScheme.interestExpenseLedgerID || 0;
        setFormData(prev => ({
          ...prev,
          settingID: defaultScheme.settingID,
          interestRate: defaultScheme.interestRate ?? 4.0,
          minimumBalance: Number(defaultScheme.minimumBalance ?? 0),
          ledgerID: mappedLedgerId
        }));
      } else {
        setFormData(prev => ({
          ...prev,
          settingID: -1,
          interestRate: 4.0,
          minimumBalance: 0,
          ledgerID: 0
        }));
      }
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching saving schemes', err);
      }
    }
  };

  const fetchMigratedAccounts = async () => {
    try {
      const response = await axios.get(`${API_URL}/SavingAccounts`);
      if (!isMountedRef.current) return;
      const list = safeArray(response.data);
      const legacyOnly = list.filter((a: any) => a.isLegacyAccount);
      setMigratedAccounts(legacyOnly);
      migratedAccountsLoadedRef.current = true;
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching migrated accounts', err);
      }
    }
  };

  const fetchLedgers = async () => {
    try {
      const response = await axios.get(`${API_URL}/Ledgers`);
      if (isMountedRef.current) {
        setLedgers(safeArray(response.data));
      }
    } catch (error) {
      if (isMountedRef.current) {
        console.error('Failed to fetch ledgers', error);
      }
    }
  };

  const fetchBranches = async () => {
    try {
      const response = await axios.get(`${API_URL}/Branches`);
      if (isMountedRef.current) {
        setBranches(safeArray(response.data));
      }
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching branches', err);
      }
    }
  };

  const fetchCustomers = async () => {
    try {
      const response = await axios.get(`${API_URL}/Customers?lightweight=true`);
      if (isMountedRef.current) {
        setCustomers(safeArray(response.data));
      }
    } catch (err) {
      if (isMountedRef.current) {
        console.error('Error fetching customers', err);
      }
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: value
    }));
  };

  const handleSchemeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const sId = parseInt(e.target.value, 10);
    if (sId === -1) {
      setFormData(prev => ({
        ...prev,
        settingID: -1,
        interestRate: 4.0,
        ledgerID: 0
      }));
      return;
    }

    const selectedScheme = safeArray(schemes).find(s => s.settingID === sId);
    if (selectedScheme) {
      const mappedLedgerId = selectedScheme.savingLiabilityLedgerID || selectedScheme.ledgerID || selectedScheme.interestExpenseLedgerID || 0;
      setFormData(prev => ({
        ...prev,
        settingID: sId,
        interestRate: selectedScheme.interestRate ?? 4.0,
        minimumBalance: Number(selectedScheme.minimumBalance ?? 0),
        ledgerID: mappedLedgerId
      }));
    }
  };

  const handleStartEdit = (account: any) => {
    setIsEditMode(true);
    setEditAccountId(account.savingAccountID);
    setEditAccountNo(account.accountNo || '');
    setConfirmedCustomerID(account.customerID);

    const jointIds = (account.jointHolders || []).map((jh: any) => jh.customerID || jh.customerId).filter(Boolean);
    setJointHolderCustomerIDs(jointIds);
    setSelectedJointCustomerID(null);

    setFormData({
      branchID: resolveBranchIdOrFallback(user, account.branchID, globalBranchId),
      customerID: account.customerID || 0,
      oldAccountNo: account.oldAccountNo || account.legacyAccountNumber || '',
      settingID: account.savingSchemeID || account.settingID || 0,
      accountType: account.accountType || 'Personal',
      openingDate: account.openingDate ? account.openingDate.split('T')[0] : '',
      ledgerID: account.ledgerID || 0,
      openingBalance: Number(account.openingBalance ?? 0),
      interestRate: Number(account.interestRate ?? 4.0),
      minimumBalance: Number(account.minimumBalance ?? 0),
      status: account.status || 'Active',
      nomineeName: account.nomineeName || '',
      nomineeRelation: account.nomineeRelation || '',
      nomineeAddress: account.nomineeAddress || '',
      lastInterestPostingDate: account.lastInterestPostingDate ? account.lastInterestPostingDate.split('T')[0] : ''
    });

    setError('');
    setSuccess('');
    setShowMigratedModal(false);

    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    setTimeout(() => {
      openingBalanceInputRef.current?.focus();
      openingBalanceInputRef.current?.select();
    }, 150);
  };

  const handleDelete = async (id: number, accNo: string) => {
    if (obLock.isLocked) {
      setError('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. डिलीट करता येणार नाही.');
      return;
    }
    if (!window.confirm(`तुम्हाला खरोखर बचत खाते '${accNo}' हटवायचे आहे का?`)) {
      return;
    }

    try {
      setLoading(true);
      await axios.delete(`${API_URL}/SavingAccounts/${id}`);
      setSuccess(`बचत खाते '${accNo}' यशस्वीरीत्या हटवले.`);
      migratedAccountsLoadedRef.current = false;
      if (showMigratedModal) {
        await fetchMigratedAccounts();
      }
      fetchNextAccountNo(formData.branchID);
      if (editAccountId === id) {
        resetForm();
      }
    } catch (err: any) {
      console.error('Error deleting saving account', err);
      setError(err?.response?.data?.message || 'खाते हटवताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setIsEditMode(false);
    setEditAccountId(null);
    setEditAccountNo('');
    setConfirmedCustomerID(null);
    setJointHolderCustomerIDs([]);
    setSelectedJointCustomerID(null);
    const targetBranchId = resolveBranchIdOrFallback(user, formData.branchID, globalBranchId);
    setFormData({
      ...initialFormState,
      branchID: targetBranchId,
      settingID: schemes.length > 0 ? schemes[0].settingID : -1,
      interestRate: schemes.length > 0 ? (schemes[0].interestRate ?? 4.0) : 4.0,
      minimumBalance: schemes.length > 0 ? Number(schemes[0].minimumBalance ?? 0) : 0,
      ledgerID: schemes.length > 0 ? (schemes[0].savingLiabilityLedgerID || schemes[0].ledgerID || 0) : 0
    });
    fetchNextAccountNo(targetBranchId);
    setError('');
    setSuccess('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (obLock.isLocked) {
      setError('या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. बदल करता येणार नाही.');
      return;
    }
    setError('');
    setSuccess('');

    const selected = safeArray(customers).find(m => m.customerID === Number(formData.customerID) || m.id === Number(formData.customerID));
    const resolvedCustomerId = selected?.customerID || (selected?.id ? Number(selected.id) : Number(formData.customerID));

    if (!resolvedCustomerId) {
      setError('कृपया खातेदार (CIF) निवडा.');
      return;
    }

    if (!formData.openingDate) {
      setError('कृपया मूळ उघडल्याची तारीख (Opening Date) टाका.');
      return;
    }

    if (formData.openingBalance < 0) {
      setError('सुरुवातीची शिल्लक ऋण (Negative) असू शकत नाही.');
      return;
    }

    let finalJointHolders = [...jointHolderCustomerIDs];
    if (selectedJointCustomerID && !finalJointHolders.includes(selectedJointCustomerID)) {
      finalJointHolders.push(selectedJointCustomerID);
      setJointHolderCustomerIDs(finalJointHolders);
    }

    if (formData.accountType === 'Joint' && finalJointHolders.length === 0) {
      setError('संयुक्त खात्यासाठी किमान एक सह-खातेदार जोडा.');
      return;
    }

    // Check duplicate account
    if (!isEditMode && confirmedCustomerID !== Number(formData.customerID)) {
      const existing = safeArray(customerSavingAccounts).filter((a: any) => 
        resolvedCustomerId > 0 && a.customerID === resolvedCustomerId
      );
      if (existing.length > 0) {
        setShowDuplicateConfirmModal(true);
        return;
      }
    }

    await executeSave(finalJointHolders, resolvedCustomerId);
  };

  const executeSave = async (finalJointHolders?: number[], customCustomerId?: number) => {
    setLoading(true);
    try {
      const selected = safeArray(customers).find(m => m.customerID === Number(formData.customerID) || m.id === Number(formData.customerID));
      const resolvedCustomerId = customCustomerId !== undefined ? customCustomerId : (selected?.customerID || (selected?.id ? Number(selected.id) : Number(formData.customerID)));

      const jointIds = finalJointHolders !== undefined ? finalJointHolders : (formData.accountType === 'Joint' ? jointHolderCustomerIDs : []);
      const payload = {
        savingAccountID: isEditMode && editAccountId ? editAccountId : 0,
        branchID: Number(formData.branchID),
        customerID: resolvedCustomerId > 0 ? resolvedCustomerId : null,
        oldAccountNo: formData.oldAccountNo ? formData.oldAccountNo.trim() : null,
        settingID: Number(formData.settingID) === -1 ? null : Number(formData.settingID),
        accountType: formData.accountType,
        openingDate: formData.openingDate,
        ledgerID: Number(formData.ledgerID),
        openingBalance: parseFloat(formData.openingBalance.toString()) || 0,
        interestRate: parseFloat(formData.interestRate.toString()) || 0,
        minimumBalance: (formData.minimumBalance as any) === '' ? 0 : (Number.isNaN(Number(formData.minimumBalance)) ? 0 : Number(formData.minimumBalance)),
        status: formData.status,
        nomineeName: formData.nomineeName,
        nomineeRelation: formData.nomineeRelation,
        nomineeAddress: formData.nomineeAddress,
        lastInterestPostingDate: formData.lastInterestPostingDate ? formData.lastInterestPostingDate : null,
        jointHolderCustomerIDs: formData.accountType === 'Joint' ? jointIds : [],
        isLegacyAccount: true
      };

      const wasEdit = Boolean(isEditMode && editAccountId);
      const savedCustomerName = selected
        ? (selected as any).fullName ||
          [selected.firstName, selected.middleName, selected.lastName].filter(Boolean).join(' ')
        : '';
      const savedLedgerName =
        safeArray(ledgers).find((l: any) => Number(l.ledgerID) === Number(formData.ledgerID))?.ledgerName || '';
      let savedAccountNo = (formData as any).accountNo || (wasEdit ? String(editAccountId) : '-');

      if (wasEdit && editAccountId) {
        await axios.put(`${API_URL}/SavingAccounts/${editAccountId}`, payload);
      } else {
        const res = await axios.post(`${API_URL}/SavingAccounts/Migrate`, payload);
        savedAccountNo = res.data?.accountNo || savedAccountNo;
      }

      setSuccess('');
      setSaveSuccessModal({
        title: wasEdit
          ? 'बचत खाते माहिती अद्ययावत झाली!'
          : 'बचत खाते नोंद यशस्वीरित्या जतन झाली!',
        details: [
          { label: 'खातेदार', value: savedCustomerName },
          { label: 'लेजर खाते', value: savedLedgerName },
        ],
        badges: [
          { label: 'खाते क्र.', value: String(savedAccountNo || '-'), tone: 'emerald' },
          ...(payload.oldAccountNo
            ? [{ label: 'जुना क्र.', value: String(payload.oldAccountNo), tone: 'amber' as const }]
            : []),
        ],
        amountLabel: 'आरंभिक शिल्लक',
        amountValue: `₹${Number(payload.openingBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
      });

      resetForm();
      migratedAccountsLoadedRef.current = false;
      if (showMigratedModal) {
        await fetchMigratedAccounts();
      }
      fetchNextAccountNo(formData.branchID);
    } catch (err: any) {
      console.error('Error saving saving opening balance', err);
      setError(err?.response?.data?.message || 'माहिती सेव्ह करताना त्रुटी आली.');
    } finally {
      setLoading(false);
      setShowDuplicateConfirmModal(false);
    }
  };

  const handleExportExcel = () => {
    if (filteredMigrated.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredMigrated.map((acc, i) => {
      const jointNames = (acc.jointHolders || []).map((jh: any) => jh.customerName || `${jh.customer?.firstName || ''} ${jh.customer?.lastName || ''}`.trim()).filter(Boolean).join(', ');
      const ledgerObj = safeArray(ledgers).find(l => l.ledgerID === acc.ledgerID);
      const schemeId = acc.savingSchemeID ?? acc.settingID;
      const schemeObj = safeArray(schemes).find(s => s.settingID === schemeId);
      return {
        'अ.क्र.': i + 1,
        'बचत खाते क्र. (CBS)': acc.accountNo,
        'जुने बचत खाते क्र.': acc.oldAccountNo || acc.legacyAccountNumber || '-',
        'शाखा': acc.branchName || acc.branch?.branchName || '-',
        'CIF क्र.': acc.cifNo || acc.customer?.cifNo || '-',
        'खातेदाराचे नाव': acc.customerName || `${acc.customer?.firstName || ''} ${acc.customer?.lastName || ''}`.trim(),
        'मोबाईल क्र.': acc.mobileNo || acc.customer?.mobileNo || '-',
        'खाते प्रकार': acc.accountType === 'Joint' ? 'संयुक्त (Joint)' : acc.accountType === 'Minor' ? 'अल्पवयीन (Minor)' : acc.accountType === 'Organization' ? 'संस्था (Organization)' : 'वैयक्तिक (Personal)',
        'सह-खातेदार (Joint Holders)': jointNames || '-',
        'बचत योजना': acc.schemeName || schemeObj?.schemeName || (schemeId ? `योजना #${schemeId}` : 'डिफॉल्ट दर'),
        'लेजर खातावणी': ledgerObj ? `${ledgerObj.ledgerID} - ${ledgerObj.ledgerName}` : (acc.ledgerName ? `${acc.ledgerID || ''} - ${acc.ledgerName}` : 'बचत ठेव'),
        'खाते उघडल्याचा दिनांक': formatDateDisplay(acc.openingDate),
        'सुरुवातीची शिल्लक (₹)': Number(acc.openingBalance ?? 0),
        'सध्याची शिल्लक (₹)': Number(acc.currentBalance ?? acc.openingBalance ?? 0),
        'व्याजदर (%)': `${acc.interestRate ?? 4}%`,
        'किमान शिल्लक (₹)': Number(acc.minimumBalance ?? 0),
        'मागील व्याज जमा दिनांक': formatDateDisplay(acc.lastInterestPostingDate),
        'वारसदाराचे नाव': acc.nomineeName || '-',
        'वारसदाराशी नाते': acc.nomineeRelation || '-',
        'वारसदाराचा पत्ता': acc.nomineeAddress || '-',
        'स्थिती': acc.status === 'Active' ? 'सक्रिय (Active)' : 'बंद (Closed)'
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'SavingOpeningBalances');
    XLSX.writeFile(wb, `Saving_Opening_Balances_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const nomineeRelationOptions = [
    'पत्नी (Wife)',
    'पती (Husband)',
    'मुलगा (Son)',
    'मुलगी (Daughter)',
    'आई (Mother)',
    'वडील (Father)',
    'भाऊ (Brother)',
    'बहीण (Sister)',
    'नातू (Grandson)',
    'नात (Granddaughter)',
    'सून (Daughter-in-law)',
    'जावई (Son-in-law)',
    'काका (Uncle)',
    'काकू (Aunt)',
    'भाचा / पुतण्या (Nephew)',
    'भाची / पुतणी (Niece)',
    'मित्र / भागीदार (Friend / Partner)',
    'इतर (Other)'
  ];

  const formatCustomerLabel = (m: any) => {
    const fullName = `${m.firstName || ''} ${m.middleName ? m.middleName + ' ' : ''}${m.lastName || ''}`.trim();
    const cifPart = m.cifNo ? `[CIF: ${m.cifNo}] ` : '';
    const oldCode = m.legacyCustomerNo;
    const oldCodePart = oldCode ? ` (जुना CIF: ${oldCode})` : '';
    const mob = m.mobileNo ? ` (${m.mobileNo})` : '';
    return `${cifPart}${fullName}${oldCodePart}${mob}`;
  };

  const selectedCustomer = React.useMemo(() => {
    if (Number(formData.customerID) > 0) {
      const matchCust = safeArray(customers).find(m => m.customerID === Number(formData.customerID) || m.id === Number(formData.customerID));
      if (matchCust) return matchCust;
    }
    return null;
  }, [formData.customerID, customers]);

  const existingCustomerAccounts = safeArray(customerSavingAccounts).filter((a: any) => {
    if (a.savingAccountID === editAccountId) return false;
    if (formData.customerID && a.customerID === Number(formData.customerID)) return true;
    return false;
  });

  const filteredMigrated = safeArray(migratedAccounts).filter(acc => {
    const q = searchQuery.toLowerCase().trim();
    const jointNames = (acc.jointHolders || []).map((jh: any) => jh.customerName || `${jh.customer?.firstName || ''} ${jh.customer?.lastName || ''}`.trim()).join(' ').toLowerCase();
    const accSchemeId = String(acc.savingSchemeID ?? acc.settingID ?? '');

    const matchSearch = !q || (
      (acc.accountNo && acc.accountNo.toLowerCase().includes(q)) ||
      (acc.oldAccountNo && acc.oldAccountNo.toLowerCase().includes(q)) ||
      (acc.legacyAccountNumber && acc.legacyAccountNumber.toLowerCase().includes(q)) ||
      (acc.customerName && acc.customerName.toLowerCase().includes(q)) ||
      (acc.cifNo && acc.cifNo.toLowerCase().includes(q)) ||
      (acc.mobileNo && String(acc.mobileNo).toLowerCase().includes(q)) ||
      (acc.branchName && acc.branchName.toLowerCase().includes(q)) ||
      (acc.schemeName && acc.schemeName.toLowerCase().includes(q)) ||
      (acc.nomineeName && acc.nomineeName.toLowerCase().includes(q)) ||
      (acc.nomineeRelation && acc.nomineeRelation.toLowerCase().includes(q)) ||
      (acc.nomineeAddress && acc.nomineeAddress.toLowerCase().includes(q)) ||
      jointNames.includes(q)
    );
    const matchType = modalAccountTypeFilter === 'ALL' || acc.accountType === modalAccountTypeFilter;
    const matchScheme = modalSchemeFilter === 'ALL' || accSchemeId === modalSchemeFilter;
    const matchStatus = modalStatusFilter === 'ALL' || (acc.status || 'Active') === modalStatusFilter;
    const matchBranch = modalBranchFilter === 'ALL' || (acc.branchID || acc.branchId)?.toString() === modalBranchFilter;
    return matchSearch && matchType && matchScheme && matchStatus && matchBranch;
  });

  const filteredOpeningTotal = filteredMigrated.reduce((s, a) => s + Number(a.openingBalance || 0), 0);
  const filteredCurrentTotal = filteredMigrated.reduce((s, a) => s + Number(a.currentBalance ?? a.openingBalance ?? 0), 0);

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
            <Wallet size={17} className="stroke-[2.4]" />
          </div>
          <div>
            <h1 className="text-sm font-extrabold text-[#4A1410] tracking-tight flex items-center gap-2 flex-wrap">
              <span>बचत खाते सुरुवातीची शिल्लक स्थलांतर</span>
              <span className="text-[10px] font-semibold text-[#9A3412] font-mono hidden sm:inline">(Opening Balance Saving Migration)</span>
              {isEditMode && (
                <span className="bg-amber-100 text-[#7C2418] text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{editAccountId})
                </span>
              )}
            </h1>
            <p className="text-[11px] text-[#7A5243] font-medium">
              ३१ मार्च पूर्वीपासून सुरू असलेल्या जुन्या बचत खात्यांचा डेटा स्थलांतर करणे व सुरुवातीची शिल्लक नोंदवणे
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {isEditMode && (
            <button
              type="button"
              onClick={resetForm}
              className="px-2.5 py-1.5 bg-amber-100/80 hover:bg-amber-200/80 text-[#5A1A14] border border-amber-300 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
              title="संपादन रद्द करा"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>संपादन रद्द करा</span>
            </button>
          )}

          <button
            type="button"
            onClick={resetForm}
            className="px-2.5 py-1.5 bg-white/90 hover:bg-amber-50 text-[#5A1A14] border border-amber-300/90 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5 text-[#B44814]" />
            <span>नवीन नोंद</span>
          </button>

          <button
            type="button"
            disabled={obLock.isLocked}
            onClick={() => {
              if (!migratedAccountsLoadedRef.current) {
                fetchMigratedAccounts();
              }
              setShowExcelImportModal(true);
            }}
            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
            title="एक्सेल फाइलमधून (मल्टी-ब्रांच सपोर्टसह) बचत खाती बल्क इम्पोर्ट करा"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>एक्सेल इम्पोर्ट</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchMigratedAccounts();
              setShowMigratedModal(true);
            }}
            className="cbs-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            title="सर्व स्थलांतरित बचत खाती यादी पॉप-अप मध्ये पहा"
          >
            <Layers className="w-4 h-4" />
            <span>📋 नोंदवलेली खाती पहा</span>
          </button>
        </div>
      </div>

      {/* Alert Messages */}
      {error && (
        <div className="mb-3 p-2.5 bg-rose-50 border border-rose-300 text-rose-800 rounded-lg flex items-center gap-2 text-xs font-bold shadow-2xs">
          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="font-bold text-rose-400 hover:text-rose-700 text-sm cursor-pointer">×</button>
        </div>
      )}

      {success && (
        <div className="mb-3 p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-lg flex items-center gap-2 text-xs font-bold shadow-2xs">
          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="flex-1">{success}</span>
          <button onClick={() => setSuccess('')} className="font-bold text-emerald-500 hover:text-emerald-700 text-sm cursor-pointer">×</button>
        </div>
      )}

      {/* MAIN SINGLE UNIFIED FORM */}
      <div 
        ref={formContainerRef}
        className={`cbs-card p-3.5 sm:p-4 space-y-3 transition-all duration-300 ${
          isEditMode ? '!border-[#B44814] ring-2 ring-[#B44814]/20 !bg-[#FFFBF7]' : ''
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Customer & Account Details */}
          <div className="bg-[#FFFBF7]/75 rounded-xl border border-amber-200/80 overflow-hidden shadow-2xs">
            <div className="cbs-card-header px-3.5 py-2 flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-[#9A3412]" />
              <h2 className="text-xs font-extrabold text-[#4A1410]">१. खाते व खातेदार माहिती (Account & Customer Details)</h2>
            </div>

            <div className="p-3.5 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className={labelClass}>शाखा (Branch)</label>
                  <select
                    name="branchID"
                    value={formData.branchID}
                    onChange={handleChange}
                    disabled={!isHOUser}
                    className={`${inputClass} ${!isHOUser ? 'bg-amber-50/60 cursor-not-allowed' : ''}`}
                  >
                    {(lockedBranchId ? safeArray(branches).filter((b) => b.branchID === lockedBranchId) : safeArray(branches)).map((b) => (
                      <option key={b.branchID} value={b.branchID}>
                        {b.branchName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={labelClass}>
                    नवीन बचत खाते क्र. <span className="text-[#9A3412] text-[10px] font-mono">(New CBS A/c No)</span>
                  </label>
                  <div className="flex items-center h-[28px] px-2 bg-amber-50/70 border border-amber-200 rounded-md font-mono font-bold text-xs text-[#7C2418] shadow-2xs">
                    {isEditMode
                      ? (editAccountNo || 'नोंद झालेले')
                      : (nextAccountNoPreview || 'HO10100001')}
                    <span className="ml-auto text-[9px] text-[#8C5E4F] font-sans font-normal">
                      {isEditMode ? '(अद्ययावत)' : '(ऑटो जनरेट)'}
                    </span>
                  </div>
                </div>

                <div>
                  <label className={labelClass}>
                    जुने बचत खाते क्र. <span className="text-[#8C5E4F] text-[10px] font-mono">(Old/Legacy A/c No)</span>
                  </label>
                  <input
                    type="text"
                    name="oldAccountNo"
                    value={formData.oldAccountNo}
                    onChange={handleChange}
                    placeholder="उदा. SB-101 किंवा 45"
                    className={`${inputClass} font-mono font-bold text-[#4A1410]`}
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-amber-200/60">
                <label className={labelClass}>
                  खातेदार निवडा (Select Customer / CIF) <span className="text-red-500">*</span>
                </label>
                <div className={isEditMode ? 'opacity-70 pointer-events-none' : ''}>
                  <CustomerSearchSelect
                    ref={customerSelectRef}
                    customers={customers}
                    value={formData.customerID || ''}
                    onChange={(val) => {
                      setFormData((prev) => ({
                        ...prev,
                        customerID: val ? Number(val) : 0
                      }));
                    }}
                    placeholder="-- खातेदार (CIF / नाव / मोबाईलने शोधा) --"
                  />
                </div>
                {selectedCustomer && (
                  <div className="mt-1.5 p-2 bg-amber-50/70 border border-amber-200/90 rounded-lg text-[11px] space-y-1 text-[#4A1410] font-medium">
                    <div className="flex justify-between items-center">
                      <span><b>CIF No:</b> <span className="font-mono text-[#9A3412]">{selectedCustomer.cifNo || '-'}</span></span>
                      <span>
                        {selectedCustomer.legacyCustomerNo ? (
                          <span className="text-emerald-800 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                            जुना CIF: {selectedCustomer.legacyCustomerNo}
                          </span>
                        ) : (
                          <span className="text-[#7C2418] font-bold bg-amber-100/70 px-1.5 py-0.5 rounded border border-amber-200">
                            खातेदार (Customer)
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="pt-0.5">
                      <b>खातेदार नाव:</b> {selectedCustomer.firstName} {selectedCustomer.middleName ? selectedCustomer.middleName + ' ' : ''}{selectedCustomer.lastName}
                      {selectedCustomer.mobileNo && <span className="text-[#7A5243] ml-2 font-mono">({selectedCustomer.mobileNo})</span>}
                    </div>
                  </div>
                )}
                {existingCustomerAccounts.length > 0 && !isEditMode && (
                  <div className="mt-1.5 p-1.5 bg-amber-50 border border-amber-300 rounded-md text-[10px] text-amber-900 font-semibold flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>या खातेदाराचे आधीच {existingCustomerAccounts.length} बचत खाते सुरू आहे ({existingCustomerAccounts.map(a => a.accountNo || `Acc#${a.savingAccountID}`).join(', ')}).</span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-amber-200/60">
                <div>
                  <label className={labelClass}>
                    मूळ उघडल्याची तारीख (Opening Date) <span className="text-red-500">*</span>
                  </label>
                  <CbsDateInput
                    name="openingDate"
                    value={formData.openingDate}
                    onChange={handleChange}
                    className={inputClass}
                    required
                  />
                </div>

                <div>
                  <label className={labelClass}>
                    सुरुवातीची शिल्लक (Opening Balance ₹) <span className="text-red-500">*</span>
                  </label>
                  <input
                    ref={openingBalanceInputRef}
                    type="number"
                    name="openingBalance"
                    value={formData.openingBalance}
                    onChange={handleChange}
                    onWheel={(e) => e.currentTarget.blur()}
                    onFocus={(e) => e.target.select()}
                    className={`${inputClass} font-bold text-emerald-700 font-mono`}
                    step="0.01"
                    min="0"
                    required
                  />
                </div>

                <div>
                  <label className={labelClass}>खाते प्रकार (Account Type)</label>
                  <select name="accountType" value={formData.accountType} onChange={handleChange} className={inputClass}>
                    <option value="Personal">वैयक्तिक (Personal)</option>
                    <option value="Joint">संयुक्त (Joint)</option>
                    <option value="Minor">अल्पवयीन (Minor)</option>
                    <option value="Organization">संस्था (Organization)</option>
                  </select>
                </div>
              </div>

              {/* Dynamic Joint Holders Selection: Rendered when Account Type is Joint */}
              {formData.accountType === 'Joint' && (
                <div className="pt-2 border-t border-amber-200 animate-in fade-in duration-200">
                  <div className="border border-amber-300 rounded-lg p-2.5 bg-amber-50/70 space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-1">
                      <h3 className="text-xs font-bold text-[#5A1A14] flex items-center gap-1.5">
                        <span className="text-sm">👥</span>
                        <span>सह-खातेदार (Joint Account Holders)</span>
                        <span className="bg-amber-200 text-[#5A1A14] text-[10px] px-2 py-0.5 rounded-full font-bold">
                          {jointHolderCustomerIDs.length} जोडले
                        </span>
                      </h3>
                      <span className="text-[10px] text-[#9A3412] italic font-medium">
                        * संयुक्त खात्यासाठी किमान एक सह-खातेदार निवडा
                      </span>
                    </div>

                    {/* Search & Add Joint Customer */}
                    <div className="flex items-center gap-2">
                      <div className="flex-1">
                        <CustomerSearchSelect
                          customers={safeArray(customers).filter(m => (m.customerID || m.id) !== Number(formData.customerID) && !jointHolderCustomerIDs.includes(m.customerID || m.id || 0))}
                          value={selectedJointCustomerID || ''}
                          onChange={handleJointCustomerSelect}
                          placeholder="-- सह-खातेदार शोधा व निवडा --"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={addJointHolder}
                        disabled={!selectedJointCustomerID}
                        className="cbs-btn-primary disabled:opacity-50 px-3.5 py-1 rounded-md text-xs font-bold transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1 h-[28px]"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>जोडा (Add)</span>
                      </button>
                    </div>

                    {/* List of Added Joint Holders */}
                    {jointHolderCustomerIDs.length > 0 ? (
                      <div className="space-y-1 pt-1">
                        {jointHolderCustomerIDs.map((id, idx) => (
                          <div key={id} className="flex items-center justify-between bg-white border border-amber-200 rounded-md px-2.5 py-1 text-xs shadow-2xs hover:border-amber-300 transition-colors">
                            <div className="flex items-center gap-2">
                              <span className="bg-amber-100 text-[#7C2418] font-bold text-[10px] px-1.5 py-0.5 rounded-full">
                                #{idx + 1}
                              </span>
                              <span className="text-[#4A1410] font-bold text-[11px]">
                                {getCustomerDisplayName(id)}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeJointHolder(id)}
                              className="text-rose-600 hover:text-rose-800 hover:bg-rose-50 px-1.5 py-0.5 rounded text-xs font-bold transition-colors cursor-pointer flex items-center gap-0.5"
                              title="सह-खातेदार काढा"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>काढा</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-md flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>कृपया वरील ड्रॉपडाउनमधून संयुक्त खातेदार शोधा आणि '+ जोडा' बटणावर क्लिक करा.</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Section 2: Scheme & Interest Rules */}
          <div className="bg-[#FFFBF7]/75 rounded-xl border border-amber-200/80 overflow-hidden shadow-2xs">
            <div className="cbs-card-header px-3.5 py-2 flex items-center gap-1.5">
              <Percent className="w-4 h-4 text-[#9A3412]" />
              <h2 className="text-xs font-extrabold text-[#4A1410]">२. व्याजदर व योजना नियम (Scheme & Rates)</h2>
            </div>

            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label className={labelClass}>बचत ठेव योजना (Scheme)</label>
                <select name="settingID" value={formData.settingID} onChange={handleSchemeChange} className={inputClass}>
                  {safeArray(schemes).length === 0 ? (
                    <option value="-1">-- कोणतीही योजना उपलब्ध नाही (डिफॉल्ट दर वापरा) --</option>
                  ) : (
                    safeArray(schemes).map((s) => (
                      <option key={s.settingID} value={s.settingID}>
                        {s.schemeName || `व्याजदर सेटिंग #${s.settingID}`} ({s.interestRate}% | किमान: ₹{Number(s.minimumBalance ?? 0)})
                      </option>
                    ))
                  )}
                  {safeArray(schemes).length > 0 && <option value="-1">-- इतर / सानुकूल डिफॉल्ट दर वापरा --</option>}
                </select>
                <div className="text-[9.5px] text-emerald-800 font-medium mt-1 leading-tight flex items-center gap-1 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                  <span className="font-bold">देयता लेजर:</span>
                  <span className="font-mono truncate">
                    {(() => {
                      const mappedL = safeArray(ledgers).find(l => l.ledgerID === formData.ledgerID);
                      return mappedL ? `${mappedL.ledgerID} - ${mappedL.ledgerName}` : `बचत ठेव (${formData.ledgerID || 7})`;
                    })()}
                  </span>
                </div>
              </div>

              <div>
                <label className={labelClass}>व्याजदर (% p.a.)</label>
                <input
                  type="number"
                  step="0.01"
                  name="interestRate"
                  value={formData.interestRate}
                  onChange={handleChange}
                  onWheel={(e) => e.currentTarget.blur()}
                  className={`${inputClass} font-mono font-bold text-emerald-700`}
                />
              </div>

              <div>
                <label className={labelClass}>किमान शिल्लक (Min Balance ₹)</label>
                <input
                  type="number"
                  name="minimumBalance"
                  value={formData.minimumBalance}
                  onChange={handleChange}
                  onWheel={(e) => e.currentTarget.blur()}
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div>
                <label className={labelClass}>
                  मागील व्याज जमा दिनांक <span className="text-[#9A3412] text-[10px] font-mono">(Last Int. Date)</span>
                </label>
                <CbsDateInput
                  name="lastInterestPostingDate"
                  value={formData.lastInterestPostingDate}
                  onChange={handleChange}
                  className={`${inputClass} font-mono`}
                />
                <div className="text-[9.5px] text-[#8C5E4F] font-medium mt-1 leading-tight">
                  💡 पुढील व्याज या तारखेपासून पुढे मोजले जाईल.
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Nominee Details */}
          <div className="bg-[#FFFBF7]/75 rounded-xl border border-amber-200/80 overflow-hidden shadow-2xs">
            <div className="cbs-card-header px-3.5 py-2 flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-[#9A3412]" />
              <h2 className="text-xs font-extrabold text-[#4A1410]">३. वारसदार माहिती (Nominee Details)</h2>
            </div>

            <div className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className={labelClass}>वारसदाराचे नाव (Nominee Name)</label>
                <input
                  type="text"
                  name="nomineeName"
                  value={formData.nomineeName}
                  onChange={handleChange}
                  className={inputClass}
                  placeholder="उदा. राहुल तानाजी पाटील"
                />
              </div>

              <div>
                <label className={labelClass}>वारसदाराशी नाते (Relation)</label>
                <select
                  name="nomineeRelation"
                  value={formData.nomineeRelation}
                  onChange={handleChange}
                  className={inputClass}
                >
                  <option value="">-- नाते निवडा (Select Relation) --</option>
                  {nomineeRelationOptions.map((rel) => (
                    <option key={rel} value={rel}>
                      {rel}
                    </option>
                  ))}
                  {formData.nomineeRelation && !nomineeRelationOptions.includes(formData.nomineeRelation) && (
                    <option value={formData.nomineeRelation}>
                      {formData.nomineeRelation}
                    </option>
                  )}
                </select>
              </div>

              <div>
                <label className={labelClass}>वारसदाराचा पत्ता (Nominee Address)</label>
                <input
                  type="text"
                  name="nomineeAddress"
                  value={formData.nomineeAddress}
                  onChange={handleChange}
                  className={inputClass}
                  placeholder="उदा. मु. पो. सांगली"
                />
              </div>
            </div>
          </div>

          {/* Form Action Buttons */}
          <div className="pt-2.5 flex justify-end gap-2 border-t border-amber-200/70">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 bg-white hover:bg-amber-50 text-[#5A1A14] font-bold rounded-lg text-xs border border-amber-300 cursor-pointer shadow-2xs flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isEditMode ? 'संपादन रद्द करा' : 'नवीन फॉर्म (Reset)'}</span>
            </button>

            <button
              type="submit"
              disabled={loading || obLock.isLocked}
              className="cbs-btn-primary px-6 py-2 font-bold rounded-lg text-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all"
            >
              <Save className="w-4 h-4" />
              <span>{loading ? 'जतन होत आहे...' : isEditMode ? 'बदल सेव्ह करा (Update)' : 'खाते स्थलांतर सेव्ह करा (Migrate Account)'}</span>
            </button>
          </div>

        </form>
      </div>

      {/* ========================================================================= */}
      {/* POP-UP MODAL: MIGRATED SAVING ACCOUNTS LIST (COMPACT SINGLE-LINE ERP)     */}
      {/* ========================================================================= */}
      {showMigratedModal && (
        <div className="fixed inset-0 bg-[#3B0F0B]/55 backdrop-blur-xs flex items-center justify-center z-50 p-1.5 sm:p-3 overflow-y-auto animate-in fade-in duration-150">
          <div className="cbs-list-modal-shell w-[98vw] max-w-[1560px] max-h-[94vh] flex flex-col overflow-hidden">
            
            {/* Modal Header (Pastel Maroon Gold Brand Gradient) */}
            <div
              className="text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-amber-300/40"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="w-7 h-7 rounded-lg bg-white/15 border border-amber-200/40 flex items-center justify-center">
                  <Wallet className="w-4 h-4 text-amber-100" />
                </div>
                <h2 className="text-sm font-extrabold tracking-tight">
                  स्थलांतरित बचत खाती यादी (Migrated Saving Accounts)
                </h2>
                <span className="bg-amber-300/20 border border-amber-200/40 text-amber-50 text-[10.5px] px-2.5 py-0.5 rounded-full font-mono font-bold">
                  एकूण: {filteredMigrated.length} खाती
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

            {/* Modal Filter Toolbar & KPI Summary */}
            <div className="px-3 py-2 bg-[#FDF4EF] border-b border-amber-200/80 flex flex-wrap justify-between items-center gap-2 shrink-0">
              {/* Left: Filters */}
              <div className="flex items-center gap-1.5 flex-wrap flex-1">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#9A3412]/70 absolute left-2.5 top-2" />
                  <input 
                    type="text" 
                    placeholder="खाते क्र., जुने क्र., नाव, CIF, मोबाईल, वारसदार..." 
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-8 pr-6 py-1 border border-amber-300/90 rounded-md text-[11px] h-[28px] w-56 sm:w-64 focus:outline-none focus:border-[#B44814] focus:ring-2 focus:ring-[#B44814]/15 bg-white text-[#4A1410] font-medium"
                  />
                  {searchQuery && (
                    <button 
                      type="button"
                      onClick={() => setSearchQuery('')} 
                      className="absolute right-2 top-1.5 text-[#8C5E4F] hover:text-[#4A1410] text-xs cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Branch Filter */}
                <select
                  value={modalBranchFilter}
                  onChange={(e) => setModalBranchFilter(e.target.value)}
                  disabled={!isHeadOfficeUser(user)}
                  className={`text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814] ${!isHeadOfficeUser(user) ? 'bg-amber-50/70 cursor-not-allowed' : 'bg-white'}`}
                >
                  {isHeadOfficeUser(user) && <option value="ALL">सर्व शाखा</option>}
                  {(getLockedBranchId(user) ? safeArray(branches).filter(b => b.branchID === getLockedBranchId(user)) : safeArray(branches)).map(b => (
                    <option key={b.branchID} value={b.branchID?.toString()}>
                      {b.branchName}
                    </option>
                  ))}
                </select>

                {/* Scheme Filter */}
                <select
                  value={modalSchemeFilter}
                  onChange={(e) => setModalSchemeFilter(e.target.value)}
                  className="text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814]"
                >
                  <option value="ALL">सर्व योजना</option>
                  {safeArray(schemes).map(s => (
                    <option key={s.settingID} value={String(s.settingID)}>
                      {s.schemeName || `योजना #${s.settingID}`}
                    </option>
                  ))}
                </select>

                {/* Account Type Filter */}
                <select
                  value={modalAccountTypeFilter}
                  onChange={(e) => setModalAccountTypeFilter(e.target.value)}
                  className="text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814]"
                >
                  <option value="ALL">सर्व प्रकार</option>
                  <option value="Personal">वैयक्तिक</option>
                  <option value="Joint">संयुक्त</option>
                  <option value="Minor">अल्पवयीन</option>
                  <option value="Organization">संस्था</option>
                </select>

                {/* Status Filter */}
                <select
                  value={modalStatusFilter}
                  onChange={(e) => setModalStatusFilter(e.target.value)}
                  className="text-[11px] border border-amber-300/90 rounded-md px-2 py-0.5 h-[28px] bg-white text-[#4A1410] font-medium focus:outline-none focus:border-[#B44814]"
                >
                  <option value="ALL">सर्व स्थिती</option>
                  <option value="Active">सक्रिय</option>
                  <option value="Closed">बंद</option>
                </select>
              </div>

              {/* Right: Quick KPI badges & Excel Export */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <div className="hidden xl:flex items-center gap-1.5 text-[10.5px]">
                  <div className="bg-white border border-amber-200 text-[#5A1A14] px-2 py-1 rounded-md font-bold font-mono">
                    सुरुवातीची: ₹{filteredOpeningTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                  <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-2 py-1 rounded-md font-bold font-mono">
                    सध्याची: ₹{filteredCurrentTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={filteredMigrated.length === 0}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-2.5 py-1 rounded-md text-[11px] font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer h-[28px]"
                  title="सर्व २२ कॉलम्ससह एक्सेल डाउनलोड करा"
                >
                  <FileSpreadsheet size={13} />
                  <span>एक्सेल</span>
                </button>
              </div>
            </div>

            {/* Modal Table Content (Ultra-Compact Single-Line .cbs-list-table) */}
            <div className="flex-1 overflow-auto p-2 bg-[#FFFBF7] slim-scrollbar">
              <div className="bg-white rounded-lg shadow-2xs border border-amber-200/90 overflow-x-auto slim-scrollbar">
                <table className="cbs-list-table min-w-[2050px]">
                  <thead>
                    <tr>
                      <th className="text-center w-10 border-r border-amber-200/20">अ.क्र.</th>
                      <th className="text-center w-24 border-r border-amber-200/20">कृती</th>
                      <th className="text-left border-r border-amber-200/20">CBS खाते क्र.</th>
                      <th className="text-center border-r border-amber-200/20">जुने खाते क्र.</th>
                      <th className="text-left border-r border-amber-200/20">शाखा</th>
                      <th className="text-center border-r border-amber-200/20">CIF क्र.</th>
                      <th className="text-left border-r border-amber-200/20">खातेदाराचे नाव</th>
                      <th className="text-center border-r border-amber-200/20">मोबाईल क्र.</th>
                      <th className="text-center border-r border-amber-200/20">खाते प्रकार</th>
                      <th className="text-left border-r border-amber-200/20">सह-खातेदार</th>
                      <th className="text-left border-r border-amber-200/20">बचत योजना</th>
                      <th className="text-left border-r border-amber-200/20">लेजर (GL)</th>
                      <th className="text-center border-r border-amber-200/20">उघडल्याचा दिनांक</th>
                      <th className="text-right border-r border-amber-200/20">सुरुवातीची शिल्लक (₹)</th>
                      <th className="text-right border-r border-amber-200/20">सध्याची शिल्लक (₹)</th>
                      <th className="text-center border-r border-amber-200/20">व्याजदर (%)</th>
                      <th className="text-right border-r border-amber-200/20">किमान शिल्लक (₹)</th>
                      <th className="text-center border-r border-amber-200/20">मागील व्याज दिनांक</th>
                      <th className="text-left border-r border-amber-200/20">वारसदाराचे नाव</th>
                      <th className="text-left border-r border-amber-200/20">नाते</th>
                      <th className="text-left border-r border-amber-200/20">वारसदार पत्ता</th>
                      <th className="text-center">स्थिती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMigrated.map((acc, idx) => {
                      const schemeId = acc.savingSchemeID ?? acc.settingID;
                      const schemeObj = safeArray(schemes).find(s => s.settingID === schemeId);
                      const ledgerObj = safeArray(ledgers).find(l => l.ledgerID === acc.ledgerID);
                      const oldAccNo = acc.oldAccountNo || acc.legacyAccountNumber || '';
                      const jointNamesList = (acc.jointHolders || [])
                        .map((jh: any) => jh.customerName || `${jh.customer?.firstName || ''} ${jh.customer?.lastName || ''}`.trim())
                        .filter(Boolean);
                      const jointNamesText = jointNamesList.join(', ');
                      const schemeLabel = acc.schemeName || schemeObj?.schemeName || (schemeId ? `योजना #${schemeId}` : 'डिफॉल्ट दर');
                      const ledgerLabel = ledgerObj
                        ? `${ledgerObj.ledgerID} - ${ledgerObj.ledgerName}`
                        : (acc.ledgerName ? `${acc.ledgerID ? acc.ledgerID + ' - ' : ''}${acc.ledgerName}` : '-');
                      const currentBal = Number(acc.currentBalance ?? acc.openingBalance ?? 0);

                      return (
                        <tr key={acc.savingAccountID} className="whitespace-nowrap">
                          {/* 1. Sr No */}
                          <td className="text-center font-mono text-[#7A5243] font-bold border-r border-amber-100">
                            {idx + 1}
                          </td>

                          {/* 2. Actions */}
                          <td className="text-center border-r border-amber-100">
                            <div className="inline-flex items-center gap-1">
                              <button 
                                type="button" 
                                onClick={() => handleStartEdit(acc)} 
                                className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 rounded text-[10px] font-bold inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                                title="खाते फॉर्ममध्ये लोड करा"
                              >
                                <Edit2 className="w-2.5 h-2.5" />
                                <span>सुधारा</span>
                              </button>
                              <button 
                                type="button" 
                                onClick={() => handleDelete(acc.savingAccountID, acc.accountNo)} 
                                className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded text-[10px] font-bold inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                                title="खाते डिलीट करा"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                                <span>बाद</span>
                              </button>
                            </div>
                          </td>

                          {/* 3. CBS Account No */}
                          <td className="font-mono font-bold text-[#9A3412] border-r border-amber-100">
                            {acc.accountNo}
                          </td>

                          {/* 4. Old / Legacy Account No */}
                          <td className="text-center font-mono border-r border-amber-100">
                            {oldAccNo ? (
                              <span className="px-1.5 py-0.2 rounded bg-amber-50 text-[#7C2418] border border-amber-200 font-bold text-[10px]">
                                {oldAccNo}
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>

                          {/* 5. Branch */}
                          <td className="text-[#5C3A2E] font-medium border-r border-amber-100">
                            {acc.branchName || acc.branch?.branchName || 'मुख्य शाखा'}
                          </td>

                          {/* 6. CIF No */}
                          <td className="text-center font-mono font-bold text-[#7C2418] border-r border-amber-100">
                            {acc.cifNo || acc.customer?.cifNo || '-'}
                          </td>

                          {/* 7. Customer Name */}
                          <td className="font-bold text-[#4A1410] border-r border-amber-100">
                            {acc.customerName || '-'}
                          </td>

                          {/* 8. Mobile No */}
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {acc.mobileNo || acc.customer?.mobileNo || '-'}
                          </td>

                          {/* 9. Account Type */}
                          <td className="text-center border-r border-amber-100">
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold border ${
                              acc.accountType === 'Joint'
                                ? 'bg-amber-100 text-[#7C2418] border-amber-300'
                                : acc.accountType === 'Minor'
                                ? 'bg-orange-50 text-[#9A3412] border-orange-200'
                                : acc.accountType === 'Organization'
                                ? 'bg-purple-50 text-purple-800 border-purple-200'
                                : 'bg-slate-50 text-slate-700 border-slate-200'
                            }`}>
                              {acc.accountType === 'Joint' ? 'संयुक्त' : acc.accountType === 'Minor' ? 'अल्पवयीन' : acc.accountType === 'Organization' ? 'संस्था' : 'वैयक्तिक'}
                            </span>
                          </td>

                          {/* 10. Joint Holders (single line with tooltip) */}
                          <td
                            className="text-[#5C3A2E] border-r border-amber-100 max-w-[180px] truncate"
                            title={jointNamesText || undefined}
                          >
                            {jointNamesText || <span className="text-slate-400">-</span>}
                          </td>

                          {/* 11. Saving Scheme */}
                          <td className="font-semibold text-[#4A1410] border-r border-amber-100">
                            {schemeLabel}
                          </td>

                          {/* 12. Ledger (GL) */}
                          <td className="font-mono text-[10.5px] text-[#6E493C] border-r border-amber-100">
                            {ledgerLabel}
                          </td>

                          {/* 13. Opening Date */}
                          <td className="text-center font-mono text-[#5C3A2E] border-r border-amber-100">
                            {formatDateDisplay(acc.openingDate)}
                          </td>

                          {/* 14. Opening Balance */}
                          <td className="text-right font-mono font-bold text-[#4A1410] border-r border-amber-100">
                            ₹{Number(acc.openingBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>

                          {/* 15. Current Balance */}
                          <td className="text-right font-mono font-bold text-emerald-700 border-r border-amber-100">
                            ₹{currentBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>

                          {/* 16. Interest Rate */}
                          <td className="text-center font-mono font-bold text-[#9A3412] border-r border-amber-100">
                            {Number(acc.interestRate ?? 4).toFixed(2)}%
                          </td>

                          {/* 17. Minimum Balance */}
                          <td className="text-right font-mono text-[#5C3A2E] border-r border-amber-100">
                            ₹{Number(acc.minimumBalance ?? 0).toLocaleString('en-IN')}
                          </td>

                          {/* 18. Last Interest Posting Date */}
                          <td className="text-center font-mono text-[#7C2418] border-r border-amber-100">
                            {formatDateDisplay(acc.lastInterestPostingDate)}
                          </td>

                          {/* 19. Nominee Name */}
                          <td className="font-semibold text-[#4A1410] border-r border-amber-100">
                            {acc.nomineeName || <span className="text-slate-400">-</span>}
                          </td>

                          {/* 20. Nominee Relation */}
                          <td className="text-[#5C3A2E] border-r border-amber-100">
                            {acc.nomineeRelation || <span className="text-slate-400">-</span>}
                          </td>

                          {/* 21. Nominee Address (single line with tooltip) */}
                          <td
                            className="text-[#6E493C] border-r border-amber-100 max-w-[160px] truncate"
                            title={acc.nomineeAddress || undefined}
                          >
                            {acc.nomineeAddress || <span className="text-slate-400">-</span>}
                          </td>

                          {/* 22. Status */}
                          <td className="text-center">
                            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold border ${
                              acc.status === 'Active'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : 'bg-rose-50 text-rose-800 border-rose-300'
                            }`}>
                              {acc.status === 'Active' ? 'सक्रिय' : 'बंद'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}

                    {filteredMigrated.length === 0 && (
                      <tr>
                        <td colSpan={22} className="px-6 py-10 text-center text-[#8C5E4F] font-bold bg-[#FFFBF7]">
                          <Wallet className="w-7 h-7 text-amber-300 mx-auto mb-1.5" />
                          <span>कोणतेही स्थलांतरित बचत खाते सापडले नाही.</span>
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {filteredMigrated.length > 0 && (
                    <tfoot className="sticky bottom-0 bg-[#FDF4EF] border-t-2 border-amber-300 font-extrabold text-[#4A1410]">
                      <tr className="whitespace-nowrap">
                        <td colSpan={13} className="px-3 py-1.5 text-right text-[11px] border-r border-amber-200">
                          एकूण ({filteredMigrated.length} खाती):
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-[#4A1410] border-r border-amber-200">
                          ₹{filteredOpeningTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-[11px] text-emerald-800 border-r border-amber-200">
                          ₹{filteredCurrentTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td colSpan={7} className="px-2 py-1.5"></td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-3.5 py-2 bg-[#FDF4EF] border-t border-amber-200/80 flex flex-wrap justify-between items-center gap-2 text-[11px] shrink-0">
              <span className="text-[#7A5243] font-medium">
                💡 टीप: 'सुधारा' वर क्लिक केल्यास खात्याची सर्व माहिती (योजना व सह-खातेदारांसह) थेट मुख्य फॉर्ममध्ये लोड होईल.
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

      {/* Duplicate Account Confirm Modal */}
      {showDuplicateConfirmModal && (
        <div className="fixed inset-0 bg-[#3B0F0B]/55 backdrop-blur-xs flex items-center justify-center z-50 p-3">
          <div className="cbs-list-modal-shell max-w-md w-full overflow-hidden">
            <div className="cbs-card-header px-4 py-2.5 flex items-center gap-2 text-[#7C2418] font-extrabold text-sm">
              <AlertCircle size={18} className="text-[#B44814]" />
              <span>खाते आधीच अस्तित्वात आहे (Duplicate Account Warning)</span>
            </div>
            <div className="p-4 space-y-3 bg-white">
              <p className="text-xs text-[#5C3A2E] leading-relaxed font-medium">
                या खातेदाराचे आधीच बचत खाते अस्तित्वात आहे. तुम्हाला या खातेदारासाठी दुसरे अतिरिक्त बचत खाते स्थलांतरित करायचे आहे का?
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-amber-100">
                <button
                  type="button"
                  onClick={() => setShowDuplicateConfirmModal(false)}
                  className="px-3 py-1.5 bg-white hover:bg-amber-50 text-[#5A1A14] border border-amber-300 font-bold rounded-lg text-xs cursor-pointer"
                >
                  रद्द करा (Cancel)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmedCustomerID(Number(formData.customerID));
                    executeSave();
                  }}
                  className="cbs-btn-primary px-4 py-1.5 font-bold rounded-lg text-xs cursor-pointer"
                >
                  होय, पुढे चला (Proceed)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showExcelImportModal && (
        <React.Suspense fallback={null}>
          <SavingOpeningBalanceExcelImportModal
            isOpen={showExcelImportModal}
            onClose={() => setShowExcelImportModal(false)}
            defaultBranchId={Number(formData.branchID) || 1}
            defaultLedgerId={Number(formData.ledgerID) || 0}
            defaultSchemeId={Number(formData.settingID) > 0 ? Number(formData.settingID) : 0}
            defaultOpeningDate={formData.openingDate || new Date().toISOString().split('T')[0]}
            isHOUser={isHOUser}
            lockedBranchId={lockedBranchId}
            branches={safeArray(branches)}
            customers={safeArray(customers)}
            schemes={safeArray(schemes)}
            existingAccounts={safeArray(migratedAccounts)}
            onImportSuccess={(summaryMsg) => {
              setSuccess(summaryMsg);
              migratedAccountsLoadedRef.current = false;
              fetchNextAccountNo(formData.branchID);
              if (showMigratedModal) {
                fetchMigratedAccounts();
              }
            }}
          />
        </React.Suspense>
      )}

      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={() => {
          setSaveSuccessModal(null);
          if (!showMigratedModal) {
            setTimeout(() => customerSelectRef.current?.focus(), 60);
          }
        }}
      />

    </div>
  );
};

export default SavingOpeningBalance;
