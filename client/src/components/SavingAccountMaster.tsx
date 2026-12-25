import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import SearchableSelect from './SearchableSelect';
import CustomerSearchSelect, { CustomerOption } from './common/CustomerSearchSelect';
import BankLedgerSelect from './common/BankLedgerSelect';
import { useAuth } from '../context/AuthContext';
import { getCachedMasterData, invalidateApiCache, filterSchemesForBranch } from '../utils/apiCache';
import { isHeadOfficeUser, resolveBranchIdOrFallback, resolveWriteBranchId } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';
import CbsFormCloseButton from './common/CbsFormCloseButton';

interface Customer extends Partial<CustomerOption> {
  customerID?: number;
  cifNo?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  mobileNo?: string;
  aadhaarNo?: string;
  status?: string;
  [key: string]: any;
}

interface Ledger {
  ledgerID: number;
  ledgerName: string;
  groupID: number;
  accountType?: string;
  reportType?: string;
}

const formatDateDisplay = (dateVal: any) => {
  if (!dateVal) return '-';
  try {
    const dt = new Date(dateVal);
    if (isNaN(dt.getTime())) return String(dateVal);
    return dt.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return String(dateVal);
  }
};

export const format14DigitDisplay = (num?: string) => {
  if (!num) return '-';
  const clean = num.replace(/\D/g, '');
  if (clean.length === 14) {
    return `${clean.substring(0, 3)}-${clean.substring(3, 3)}-${clean.substring(6, 7)}-${clean.substring(13, 1)}`;
  }
  return num;
};

interface JointHolder {
  customerID: number;
  customerName?: string;
}

interface SavingAccount {
  savingAccountID: number;
  accountNo: string;
  formattedAccountNo?: string;
  previousAccountNo?: string;
  oldAccountNo?: string;
  legacyAccountNumber?: string;
  savingSchemeID?: number;
  schemeName?: string;
  customerID: number;
  customerName?: string;
  cifNo?: string;
  accountType: string;
  openingDate: string;
  openingBalance: number;
  currentBalance: number;
  interestRate: number;
  minimumBalance: number;
  lienAmount?: number;
  lienReason?: string;
  status: string;
  nomineeName?: string;
  nomineeRelation?: string;
  nomineeAddress?: string;
  jointHolders?: JointHolder[];
}

const buildSavingSchemeLedgers = (iSettings: any[], allLedgersList: Ledger[] = []): Ledger[] => {
  const uniqueLedgerMap = new Map<number, Ledger>();
  (Array.isArray(iSettings) ? iSettings : []).forEach((s: any) => {
    const targetId = s.savingLiabilityLedgerID || s.ledgerID || s.interestExpenseLedgerID;
    if (targetId && targetId > 0) {
      const ledgerObj =
        s.savingLiabilityLedger ||
        s.ledger ||
        s.interestExpenseLedger ||
        allLedgersList.find((l: Ledger) => l.ledgerID === targetId) ||
        { ledgerID: targetId, ledgerName: s.schemeName || 'बचत ठेव (Saving)', groupID: 0 };
      const minInfo = s.minimumBalance !== undefined && s.minimumBalance !== null ? ` | किमान ₹${Number(s.minimumBalance)}` : '';
      const displayName = s.schemeName
        ? `${s.schemeName}${s.interestRate !== undefined ? ` (${s.interestRate}%${minInfo})` : ''}`
        : `${ledgerObj.ledgerName}${s.interestRate !== undefined ? ` (${s.interestRate}%${minInfo})` : ''}`;
      uniqueLedgerMap.set(targetId, { ...ledgerObj, ledgerID: targetId, ledgerName: displayName });
    }
  });
  return Array.from(uniqueLedgerMap.values());
};

const SavingAccountMaster: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
  const { user, globalBranchId } = useAuth();
  const [accounts, setAccounts] = useState<SavingAccount[]>(() => getCachedMasterData<SavingAccount[]>('/api/SavingAccounts') || []);
  const [customers, setCustomers] = useState<Customer[]>(() => getCachedMasterData<Customer[]>('/api/Customers?lightweight=true') || []);
  const [allGlLedgers, setAllGlLedgers] = useState<Ledger[]>(() => getCachedMasterData<Ledger[]>('/api/Ledgers') || []);
  const [interestSettings, setInterestSettings] = useState<any[]>(() => getCachedMasterData<any[]>('/api/SavingSettings/Interest') || []);
  const [ledgers, setLedgers] = useState<Ledger[]>(() =>
    buildSavingSchemeLedgers(
      getCachedMasterData<any[]>('/api/SavingSettings/Interest') || [],
      getCachedMasterData<Ledger[]>('/api/Ledgers') || []
    )
  );
  const [branches, setBranches] = useState<any[]>(() => getCachedMasterData<any[]>('/api/Branches') || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isEditMode, setIsEditMode] = useState(false);
  const [editAccountId, setEditAccountId] = useState<number | null>(null);
  const [showAccountsModal, setShowAccountsModal] = useState(false);
  const [showDuplicateConfirmModal, setShowDuplicateConfirmModal] = useState(false);
  const [confirmedCustomerID, setConfirmedCustomerID] = useState<number | null>(null);

  const getTodayDate = () => {
    if (user?.businessDate && user.businessDate.trim()) {
      return user.businessDate.split('T')[0];
    }
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const API_URL = '/api';

  const [formData, setFormData] = useState(() => {
    const cachedSettings = getCachedMasterData<any[]>('/api/SavingSettings/Interest') || [];
    const defScheme = cachedSettings[0];
    const defLedgerId = defScheme
      ? (defScheme.savingLiabilityLedgerID || defScheme.ledgerID || defScheme.interestExpenseLedgerID || 0)
      : 0;
    const defSchemeId = defScheme?.settingID || 1;
    return {
      branchID: resolveWriteBranchId(user, globalBranchId),
      customerID: 0,
      ledgerID: defLedgerId, // Default to Saving Deposit control ledger
      savingSchemeID: defSchemeId,
      displayAccountNo: '',
      accountType: 'Personal',
      isLegacyAccount: false,
      accountNo: '',
      legacyAccountNumber: '',
      openingDate: getTodayDate(),
      openingBalance: 0,
      initialPaymentMode: 'Cash',
      bankLedgerID: 0,
      interestRate: defScheme?.interestRate !== undefined ? Number(defScheme.interestRate) : 4.0,
      minimumBalance: defScheme?.minimumBalance !== undefined && defScheme?.minimumBalance !== null ? Number(defScheme.minimumBalance) : 0,
      lienAmount: 0,
      lienReason: '',
      status: 'Active',
      nomineeName: '',
      nomineeRelation: '',
      nomineeAddress: '',
    };
  });

  // Joint holders state
  const [jointHolderCustomerIDs, setJointHolderCustomerIDs] = useState<number[]>([]);
  const [selectedJointCustomerID, setSelectedJointCustomerID] = useState<number>(0);
  const [autoAccountNo, setAutoAccountNo] = useState<string>('');
  const [legacyHint, setLegacyHint] = useState<{ last: string; next: string }>({ last: '0', next: '1' });
  const [isCustomAccountNo, setIsCustomAccountNo] = useState<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  const isAbortError = (err: any) =>
    axios.isCancel(err) || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED';

  useEffect(() => {
    isMountedRef.current = true;
    const controller = new AbortController();
    // 1. Prioritize immediate lightweight form dropdowns & auto account number
    fetchBranches(controller.signal);
    fetchLedgers(undefined, undefined, undefined, undefined, controller.signal);
    fetchNextAccountNo(undefined, undefined, controller.signal);

    // 2. Defer heavier background datasets slightly so form controls never wait
    const bgTimer = setTimeout(() => {
      if (!isMountedRef.current || controller.signal.aborted) return;
      fetchCustomers(controller.signal);
      fetchAccounts(controller.signal);
    }, 40);

    return () => {
      isMountedRef.current = false;
      clearTimeout(bgTimer);
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    let customerIdStr = params.get('customerId') || params.get('memberId');
    if (!customerIdStr) {
      try {
        const rawBridge = sessionStorage.getItem('cbs_active_customer_transfer');
        if (rawBridge) {
          sessionStorage.removeItem('cbs_active_customer_transfer');
          const bridgeData = JSON.parse(rawBridge);
          if (bridgeData) {
            customerIdStr = bridgeData.customerId ? String(bridgeData.customerId) : (bridgeData.memberId ? String(bridgeData.memberId) : null);
          }
        }
      } catch (e) {}
    }
    if (customerIdStr && customers.length > 0) {
      const cId = parseInt(customerIdStr, 10);
      const matchedCustomer = customers.find(c => (c.customerID === cId || c.customerId === cId));
      if (matchedCustomer) {
        setFormData(prev => ({
          ...prev,
          customerID: cId
        }));
      }
    }
  }, [customers]);

  const fetchBranches = async (signal?: AbortSignal) => {
    try {
      const response = await axios.get(`${API_URL}/Branches`, { signal });
      if (!isMountedRef.current || signal?.aborted) return;
      setBranches(response.data);
    } catch (err) {
      if (isAbortError(err)) return;
      console.error('Error fetching branches', err);
    }
  };

  const fetchNextAccountNo = async (bId?: number, sId?: number, signal?: AbortSignal) => {
    try {
      const selectedBranchId = resolveBranchIdOrFallback(user, bId || formData.branchID, globalBranchId);
      const selectedSchemeId = sId || formData.savingSchemeID || 1;
      const response = await axios.get(`${API_URL}/SavingAccounts/next-account-no?branchId=${selectedBranchId}&schemeId=${selectedSchemeId}`, { signal });
      if (!isMountedRef.current || signal?.aborted) return;
      if (response.data) {
        const nextNo = typeof response.data === 'string'
          ? response.data
          : (response.data.accountNo || response.data.nextAccountNo || '');
        const formattedNo = response.data.formattedAccountNo || response.data.displayAccountNo || format14DigitDisplay(nextNo);
        const nextLegacy = response.data.nextLegacyAccountNo ? String(response.data.nextLegacyAccountNo) : '1';
        const lastLegacy = response.data.lastLegacyAccountNo
          ? String(response.data.lastLegacyAccountNo)
          : (parseInt(nextLegacy, 10) > 1 ? String(parseInt(nextLegacy, 10) - 1) : '0');
        setAutoAccountNo(nextNo);
        setLegacyHint({ last: lastLegacy, next: nextLegacy });
        if (nextNo && !isCustomAccountNo) {
          setFormData(prev => ({
            ...prev,
            accountNo: nextNo,
            displayAccountNo: formattedNo,
            savingSchemeID: selectedSchemeId,
            legacyAccountNumber: !isEditMode ? nextLegacy : prev.legacyAccountNumber
          }));
        } else if (!isEditMode) {
          setFormData(prev => ({
            ...prev,
            savingSchemeID: selectedSchemeId,
            legacyAccountNumber: nextLegacy
          }));
        }
      }
    } catch (err) {
      if (isAbortError(err)) return;
      console.error('Error fetching next account no', err);
    }
  };

  const handleResetAccountNo = () => {
    setIsCustomAccountNo(false);
    if (autoAccountNo) {
      setFormData(prev => ({
        ...prev,
        accountNo: autoAccountNo,
        displayAccountNo: format14DigitDisplay(autoAccountNo)
      }));
    } else {
      fetchNextAccountNo(formData.branchID, formData.savingSchemeID);
    }
  };

  const handleAccountNoChange = (val: string) => {
    setIsCustomAccountNo(true);
    setFormData(prev => ({
      ...prev,
      accountNo: val,
      displayAccountNo: val
    }));
  };

  const fetchAccounts = async (signal?: AbortSignal) => {
    try {
      const response = await axios.get(`${API_URL}/SavingAccounts`, { signal });
      if (!isMountedRef.current || signal?.aborted) return;
      setAccounts(response.data);
    } catch (err) {
      if (isAbortError(err)) return;
      console.error('Error fetching accounts', err);
    }
  };

  const fetchCustomers = async (signal?: AbortSignal) => {
    try {
      const response = await axios.get(`${API_URL}/Customers?lightweight=true`, { signal });
      if (!isMountedRef.current || signal?.aborted) return;
      setCustomers(response.data);
    } catch (err) {
      if (isAbortError(err)) return;
      console.error('Error fetching customers', err);
    }
  };

  const fetchLedgers = async (
    autoSelectLedgerId?: number,
    autoSelectRate?: number,
    autoSelectMinBal?: number,
    autoSelectSchemeId?: number,
    signal?: AbortSignal
  ) => {
    try {
      // Load SavingSettings/Interest immediately without waiting for all GL ledgers
      const interestPromise = axios.get(`${API_URL}/SavingSettings/Interest`, { params: { branchId: resolveBranchIdOrFallback(user, formData.branchID, globalBranchId) }, signal }).catch((err) => {
        if (isAbortError(err)) throw err;
        return { data: [] };
      });

      // Fetch GL ledgers in background for BankLedgerSelect
      axios
        .get(`${API_URL}/Ledgers`, { signal })
        .then((ledgersRes) => {
          if (!isMountedRef.current || signal?.aborted) return;
          const allLedgersList: Ledger[] = Array.isArray(ledgersRes.data) ? ledgersRes.data : [];
          setAllGlLedgers(allLedgersList);
        })
        .catch((err) => {
          if (!isAbortError(err)) console.error('Error fetching GL ledgers', err);
        });

      const interestRes = await interestPromise;
      if (!isMountedRef.current || signal?.aborted) return;

      const iSettings: any[] = Array.isArray(interestRes.data) ? interestRes.data : [];
      setInterestSettings(iSettings);

      const cachedLedgers = getCachedMasterData<Ledger[]>('/api/Ledgers') || allGlLedgers;
      const finalLedgers = buildSavingSchemeLedgers(iSettings, cachedLedgers);
      setLedgers(finalLedgers);

      const uniqueLedgerIds = new Set(finalLedgers.map((l) => l.ledgerID));

      if (autoSelectLedgerId) {
        setFormData(prev => ({
          ...prev,
          ledgerID: autoSelectLedgerId,
          savingSchemeID: autoSelectSchemeId || prev.savingSchemeID,
          interestRate: autoSelectRate !== undefined ? autoSelectRate : prev.interestRate,
          minimumBalance: autoSelectMinBal !== undefined ? autoSelectMinBal : prev.minimumBalance
        }));
      } else if (finalLedgers.length > 0) {
        const firstLedgerId = finalLedgers[0].ledgerID;
        setFormData(prev => {
          const effectiveLedgerId = prev.ledgerID && uniqueLedgerIds.has(prev.ledgerID) ? prev.ledgerID : firstLedgerId;
          const matchedScheme = iSettings.find((s: any) =>
            s.savingLiabilityLedgerID === effectiveLedgerId ||
            s.interestExpenseLedgerID === effectiveLedgerId ||
            s.ledgerID === effectiveLedgerId
          );
          return {
            ...prev,
            ledgerID: effectiveLedgerId,
            savingSchemeID: matchedScheme?.settingID || prev.savingSchemeID,
            interestRate: matchedScheme?.interestRate !== undefined ? Number(matchedScheme.interestRate) : prev.interestRate,
            minimumBalance: matchedScheme?.minimumBalance !== undefined && matchedScheme?.minimumBalance !== null
              ? Number(matchedScheme.minimumBalance)
              : prev.minimumBalance
          };
        });
      } else {
        // Zero schemes available
        setFormData(prev => ({
          ...prev,
          ledgerID: 0
        }));
      }
    } catch (err) {
      if (isAbortError(err)) return;
      console.error('Error fetching ledgers', err);
    }
  };

  const handleInputChange = (e: any) => {
    const { name, value, type, checked } = e.target;
    if (name === 'branchID') {
      const newBranchId = parseInt(value, 10) || 1;
      fetchNextAccountNo(newBranchId);
    }
    
    // Auto-update interest rate & minimum balance from scheme when changing deposit ledger
    if (name === 'ledgerID') {
      const selectedLedgerId = parseInt(value, 10) || 0;
      const matchedScheme = interestSettings.find((s: any) =>
        s.savingLiabilityLedgerID === selectedLedgerId ||
        s.interestExpenseLedgerID === selectedLedgerId ||
        s.ledgerID === selectedLedgerId
      );

      setFormData((prev) => ({
        ...prev,
        ledgerID: selectedLedgerId,
        savingSchemeID: matchedScheme?.settingID || prev.savingSchemeID,
        interestRate: matchedScheme && matchedScheme.interestRate !== undefined ? Number(matchedScheme.interestRate) : prev.interestRate,
        minimumBalance: matchedScheme && matchedScheme.minimumBalance !== undefined && matchedScheme.minimumBalance !== null
          ? Number(matchedScheme.minimumBalance)
          : prev.minimumBalance
      }));
      if (matchedScheme?.settingID && !isEditMode) {
        fetchNextAccountNo(formData.branchID, matchedScheme.settingID);
      }
      return;
    }

    setFormData((prev) => {
      let val: any = value;
      if (type === 'checkbox') {
        val = checked;
      } else if (name === 'customerID' || name === 'ledgerID' || name === 'branchID') {
        val = parseInt(value, 10) || 0;
      } else if (name === 'openingBalance' || name === 'minimumBalance' || name === 'lienAmount' || name === 'interestRate') {
        val = value === '' ? '' : value;
      }
      return {
        ...prev,
        [name]: val,
        ...(name === 'initialPaymentMode' && val !== 'Bank' ? { bankLedgerID: 0 } : {}),
      };
    });
  };

  const addJointHolder = () => {
    if (!selectedJointCustomerID || selectedJointCustomerID === 0) return;
    // Don't add primary customer as joint holder
    if (selectedJointCustomerID === formData.customerID) {
      setError('मुख्य खातेदार सह-खातेदार म्हणून जोडता येत नाही.');
      return;
    }
    // Don't add duplicate
    if (jointHolderCustomerIDs.includes(selectedJointCustomerID)) {
      setError('हा खातेदार आधीच जोडलेला आहे.');
      return;
    }
    setJointHolderCustomerIDs(prev => [...prev, selectedJointCustomerID]);
    setSelectedJointCustomerID(0);
    setError('');
  };

  const removeJointHolder = (customerId: number) => {
    setJointHolderCustomerIDs(prev => prev.filter(id => id !== customerId));
  };

  // Helper function to build formatted customer label with CIF & Mobile
  const formatCustomerLabel = (c: Customer) => {
    const fullName = `${c.firstName || ''} ${c.middleName ? c.middleName + ' ' : ''}${c.lastName || ''}`.trim();
    const cifStr = c.cifNo ? `CIF: ${c.cifNo}` : '';
    const mobStr = c.mobileNo ? `मो.: ${c.mobileNo}` : '';

    const details = [cifStr, mobStr].filter(Boolean).join(' | ');
    return details ? `${fullName} (${details})` : fullName;
  };

  const getCustomerLabel = (customerId: number) => {
    const c = customers.find(c => (c.customerID || c.customerId) === customerId);
    return c ? formatCustomerLabel(c) : '';
  };

  const resetForm = () => {
    const defScheme = interestSettings[0];
    const defLedgerId = defScheme ? (defScheme.savingLiabilityLedgerID || defScheme.ledgerID || defScheme.interestExpenseLedgerID || 0) : 0;
    const defSchemeId = defScheme?.settingID || 1;
    setFormData({
      branchID: resolveWriteBranchId(user, globalBranchId),
      customerID: 0,
      ledgerID: defLedgerId,
      savingSchemeID: defSchemeId,
      displayAccountNo: '',
      accountType: 'Personal',
      isLegacyAccount: false,
      accountNo: '',
      legacyAccountNumber: '',
      openingDate: getTodayDate(),
      openingBalance: 0,
      initialPaymentMode: 'Cash',
      bankLedgerID: 0,
      interestRate: defScheme?.interestRate !== undefined ? Number(defScheme.interestRate) : 4.0,
      minimumBalance: defScheme?.minimumBalance !== undefined && defScheme?.minimumBalance !== null ? Number(defScheme.minimumBalance) : 0,
      lienAmount: 0,
      lienReason: '',
      status: 'Active',
      nomineeName: '',
      nomineeRelation: '',
      nomineeAddress: '',
    });
    setJointHolderCustomerIDs([]);
    setSelectedJointCustomerID(0);
    setIsCustomAccountNo(false);
    setAutoAccountNo('');
    setIsEditMode(false);
    setEditAccountId(null);
    fetchNextAccountNo(resolveWriteBranchId(user, globalBranchId), defSchemeId);
  };

  const handleEdit = (acc: any) => {
    setIsEditMode(true);
    setEditAccountId(acc.savingAccountID);
    setIsCustomAccountNo(true);
    const dateStr = acc.openingDate 
      ? (acc.openingDate.includes('T') ? acc.openingDate.split('T')[0] : acc.openingDate) 
      : getTodayDate();

    setFormData({
      branchID: resolveBranchIdOrFallback(user, acc.branchID, globalBranchId),
      customerID: acc.customerID || 0,
      ledgerID: acc.ledgerID || (ledgers[0]?.ledgerID ?? 0),
      savingSchemeID: acc.savingSchemeID || 1,
      accountType: acc.accountType || 'Personal',
      isLegacyAccount: acc.isLegacyAccount || false,
      accountNo: acc.accountNo || '',
      legacyAccountNumber: acc.legacyAccountNumber || acc.oldAccountNo || acc.previousAccountNo || '',
      displayAccountNo: acc.formattedAccountNo || format14DigitDisplay(acc.accountNo) || acc.accountNo || '',
      openingDate: dateStr,
      openingBalance: acc.openingBalance ?? 0,
      initialPaymentMode: 'Cash',
      bankLedgerID: 0,
      interestRate: acc.interestRate ?? 0,
      minimumBalance: acc.minimumBalance ?? 0,
      lienAmount: acc.lienAmount ?? 0,
      lienReason: acc.lienReason || '',
      status: acc.status || 'Active',
      nomineeName: acc.nomineeName || '',
      nomineeRelation: acc.nomineeRelation || '',
      nomineeAddress: acc.nomineeAddress || '',
    });
    // Set joint holders if any
    if (acc.jointHolders && Array.isArray(acc.jointHolders)) {
      setJointHolderCustomerIDs(acc.jointHolders.map((jh: any) => jh.customerID));
    } else {
      setJointHolderCustomerIDs([]);
    }
    
    setError('');
    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('तुम्हाला खात्री आहे का की हे खाते डिलीट करायचे आहे? (Are you sure you want to delete this account?)')) {
      return;
    }
    
    setLoading(true);
    setError('');
    setSuccess('');
    try {
      const response = await axios.delete(`${API_URL}/SavingAccounts/${id}`);
      const successMsg = response.data?.message || 'खाते यशस्वीरित्या डिलीट केले!';
      setSuccess('');
      await fetchAccounts();
      if (isEditMode && editAccountId === id) {
        resetForm();
      } else {
        await fetchNextAccountNo(formData.branchID);
      }
      setSaveSuccessModal({
        title: 'बचत खाते डिलीट केले!',
        subtitle: successMsg,
      });
    } catch (err: any) {
      console.error('Delete error', err);
      let errMsg = 'खाते डिलीट करताना त्रुटी आली. (Error deleting account)';
      if (err.response?.data) {
        if (typeof err.response.data === 'string') {
          errMsg = err.response.data;
        } else if (err.response.data.message) {
          errMsg = err.response.data.message;
        } else if (err.response.data.title) {
          errMsg = err.response.data.title;
        }
      }
      setError(errMsg);
      alert(`❌ खाते डिलीट करता आले नाही!\n\nकारण: ${errMsg}`);
    } finally {
      setLoading(false);
    }
  };

  const executeSave = async () => {
    setLoading(true);
    setError('');
    
    try {
      const selectedObj = customers.find(c => (c.customerID === Number(formData.customerID) || c.customerId === Number(formData.customerID)));
      const resolvedCustId = selectedObj?.customerID || selectedObj?.customerId || Number(formData.customerID);

      const openBalNum = (formData.openingBalance as any) === '' ? 0 : parseFloat(formData.openingBalance as any) || 0;
      const isInitialDepositActive = !isEditMode && !formData.isLegacyAccount && openBalNum > 0;

      const payload = {
        savingAccountID: isEditMode ? editAccountId : 0,
        ...formData,
        customerID: resolvedCustId,
        openingBalance: openBalNum,
        initialPaymentMode: isInitialDepositActive ? formData.initialPaymentMode : 'Cash',
        bankLedgerID: isInitialDepositActive && formData.initialPaymentMode === 'Bank' ? Number(formData.bankLedgerID) : null,
        minimumBalance: (formData.minimumBalance as any) === '' ? 0 : parseFloat(formData.minimumBalance as any) || 0,
        lienAmount: (formData.lienAmount as any) === '' ? 0 : parseFloat(formData.lienAmount as any) || 0,
        interestRate: (formData.interestRate as any) === '' ? 0 : parseFloat(formData.interestRate as any) || 0,
        accountNo: formData.accountNo || 'AUTO',
        jointHolderCustomerIDs: formData.accountType === 'Joint' ? jointHolderCustomerIDs : [],
      };
      
      const custFullName = selectedObj
        ? [selectedObj.firstName, selectedObj.middleName, selectedObj.lastName].filter(Boolean).join(' ').trim()
        : '';

      if (isEditMode) {
        await axios.put(`${API_URL}/SavingAccounts/${editAccountId}`, payload);
        setSaveSuccessModal({
          title: 'बचत खाते यशस्वीरित्या अपडेट केले!',
          details: [
            ...(custFullName ? [{ label: 'खातेदार', value: custFullName }] : []),
            ...(formData.accountNo ? [{ label: 'खाते क्र.', value: String(formData.accountNo), mono: true }] : []),
          ],
        });
      } else {
        const res = await axios.post(`${API_URL}/SavingAccounts`, payload);
        const createdNo = res.data?.accountNo || res.data?.AccountNo || formData.accountNo || '';
        setSaveSuccessModal({
          title: 'बचत खाते यशस्वीरित्या उघडले!',
          details: [
            ...(custFullName ? [{ label: 'खातेदार', value: custFullName }] : []),
            ...(createdNo ? [{ label: 'खाते क्र.', value: String(createdNo), mono: true }] : []),
          ],
          amountLabel: openBalNum > 0 ? 'प्रारंभिक रक्कम' : undefined,
          amountValue: openBalNum > 0 ? `₹${openBalNum.toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : undefined,
        });
      }
      
      fetchAccounts();
      resetForm();
    } catch (err: any) {
      console.error('Save error:', err);
      const errMsg = err.response?.data?.title || err.response?.data || 'खाते जतन करताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.';
      setError(typeof errMsg === 'string' ? errMsg : JSON.stringify(errMsg));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.customerID) {
      setError('कृपया खातेदार निवडा (Please select a customer)');
      return;
    }

    if (formData.accountType === 'Joint' && jointHolderCustomerIDs.length === 0) {
      setError('संयुक्त खात्यासाठी किमान एक सह-खातेदार जोडा.');
      return;
    }

    if (
      !isEditMode &&
      !formData.isLegacyAccount &&
      Number(formData.openingBalance) > 0 &&
      formData.initialPaymentMode === 'Bank' &&
      (!formData.bankLedgerID || Number(formData.bankLedgerID) <= 0)
    ) {
      setError('आरंभिक बँक ठेवीसाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
      return;
    }
    
    if (duplicateLegacyAccount) {
      const dupMsg = `⚠️ जुना बचत खाते क्र. '${formData.legacyAccountNumber?.trim()}' या बचत योजनेत आधीच खाते क्र. ${duplicateLegacyAccount.accountNo} साठी नोंदवलेला आहे! कृपया वेगळा क्रमांक टाका.`;
      setError(dupMsg);
      alert(dupMsg);
      return;
    }

    if (!isEditMode) {
      const selectedObj = customers.find(c => (c.customerID === Number(formData.customerID) || c.customerId === Number(formData.customerID)));
      const targetCustId = selectedObj?.customerID || selectedObj?.customerId || Number(formData.customerID);
      const existingCustAccounts = accounts.filter(a => targetCustId && a.customerID === targetCustId);
      if (existingCustAccounts.length > 0 && confirmedCustomerID !== Number(formData.customerID)) {
        setShowDuplicateConfirmModal(true);
        return;
      }
    }

    await executeSave();
  };

  // Convert customers list to CustomerSearchSelect options format
  const customerOptions = customers.map((c) => ({
    value: c.customerID || c.customerId || 0,
    label: formatCustomerLabel(c)
  }));

  // Joint holder customer options - exclude primary customer and already added customers
  const jointCustomerOptions = customers
    .filter(c => (c.customerID || c.customerId) !== formData.customerID && !jointHolderCustomerIDs.includes(c.customerID || c.customerId || 0))
    .map((c) => ({
      value: c.customerID || c.customerId || 0,
      label: formatCustomerLabel(c)
    }));

  // Filter accounts by search query safely with 14-digit, 9-digit, and CIF support
  const filteredAccounts = (accounts || []).filter((acc: any) => {
    if (!acc) return false;
    const query = (searchQuery || '').toLowerCase().trim();
    if (!query) return true;
    const cleanDigits = query.replace(/\D/g, '');
    const accNoStr = (acc.accountNo || '').toLowerCase();
    const fmtAccNoStr = (acc.formattedAccountNo || format14DigitDisplay(acc.accountNo) || '').toLowerCase();
    const prevAccNoStr = (acc.previousAccountNo || '').toLowerCase();
    const oldAccNoStr = (acc.oldAccountNo || '').toLowerCase();
    const legacyAccNoStr = (acc.legacyAccountNumber || '').toLowerCase();
    const nameStr = (acc.customerName || '').toLowerCase();
    const cifStr = (acc.cifNo || '').toLowerCase();
    const mobStr = (acc.mobileNo || '').toLowerCase();

    return accNoStr.includes(query) ||
      (cleanDigits.length >= 3 && accNoStr.includes(cleanDigits)) ||
      fmtAccNoStr.includes(query) ||
      prevAccNoStr.includes(query) ||
      oldAccNoStr.includes(query) ||
      legacyAccNoStr.includes(query) ||
      nameStr.includes(query) ||
      cifStr.includes(query) ||
      mobStr.includes(query);
  }).sort((a: any, b: any) => (a.accountNo || '').localeCompare(b.accountNo || '', undefined, { numeric: true, sensitivity: 'base' }));

  // Nominee relation options
  const relationOptions = ['स्वतः', 'पती', 'पत्नी', 'मुलगा', 'मुलगी', 'भाऊ', 'बहीण', 'आई', 'वडील', 'इतर'];

  const selectedCustomer = customers.find(c => (c.customerID === Number(formData.customerID) || c.customerId === Number(formData.customerID)));
  const targetCustId = selectedCustomer?.customerID || selectedCustomer?.customerId || Number(formData.customerID);
  const existingCustomerAccounts = accounts.filter(a => 
    targetCustId && a.customerID === targetCustId && 
    a.savingAccountID !== editAccountId
  );

  const duplicateLegacyAccount = useMemo(() => {
    if (!formData.legacyAccountNumber || !formData.legacyAccountNumber.trim()) return null;
    const clean = formData.legacyAccountNumber.trim().toLowerCase();
    return accounts.find(a => 
      (!isEditMode || a.savingAccountID !== editAccountId) &&
      (a.branchID === formData.branchID || !a.branchID) &&
      (!formData.savingSchemeID || !a.savingSchemeID || Number(a.savingSchemeID) === Number(formData.savingSchemeID)) &&
      ((a.legacyAccountNumber && a.legacyAccountNumber.trim().toLowerCase() === clean) ||
       (a.oldAccountNo && a.oldAccountNo.trim().toLowerCase() === clean))
    );
  }, [formData.legacyAccountNumber, formData.branchID, formData.savingSchemeID, accounts, isEditMode, editAccountId]);

  return (
    <div className="p-3 max-w-7xl mx-auto space-y-3 font-sans text-xs">
      {/* Standard ERP Header Banner */}
      <div className="bg-primary px-3 py-2 text-white flex items-center justify-between shadow-xs rounded-sm">
        <div className="flex items-center gap-2">
          <span className="text-base">👤</span>
          <div>
            <h1 className="text-sm font-bold tracking-wide">बचत खाते मास्टर (Saving Account Master)</h1>
            <p className="text-[10px] text-amber-100 font-normal">नवीन बचत खाते उघडणे, संयुक्त खातेदार (Joint Holders), नॉमिनी व ऑटो-अकाउंट नं जनरेशन</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAccountsModal(true)}
            className="px-2.5 py-0.5 bg-[#7C2418]/60 hover:bg-[#7C2418] text-white font-semibold rounded-sm border border-amber-400/40 flex items-center gap-1 text-xs cursor-pointer"
          >
            <span>📂 उघडलेली खाती ({accounts.length})</span>
          </button>
          {onClose && <CbsFormCloseButton onClose={onClose} variant="dark" />}
        </div>
      </div>

      {/* Form Container */}
      <div className="bg-white p-1.5 rounded-sm shadow-sm border border-gray-200 mb-3">
        <div className="flex justify-between items-center mb-1 border-b pb-0.5">
          <h2 className="text-sm font-bold text-primary">
            {isEditMode ? 'खाते माहिती अपडेट करा (Update Account)' : 'नवीन खाते उघडा (Open New Account)'}
          </h2>
          <div className="flex items-center gap-4">
            {isEditMode && (
              <button 
                type="button" 
                onClick={resetForm}
                className="text-xs bg-gray-200 hover:bg-gray-300 px-2 py-0.5 rounded text-gray-700"
              >
                रद्द करा (Cancel)
              </button>
            )}
          </div>
        </div>
        
        {error && (
          <div className="mb-2 bg-red-50 text-red-600 px-2 py-1 rounded-sm text-xs border border-red-100">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-2">
          {/* Main Account Fields Form Grid (Balanced 12-Column Grid) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-12 gap-x-3 gap-y-2 items-end bg-slate-50/60 p-2.5 rounded-sm border border-slate-200">
            
            {/* Branch Dropdown - 3 cols */}
            <div className="lg:col-span-3">
              <label className="block text-xs font-semibold text-gray-700 mb-0.5">शाखा (Branch) *</label>
              {isHeadOfficeUser(user) ? (
                <select
                  name="branchID"
                  value={formData.branchID}
                  onChange={handleInputChange}
                  disabled={isEditMode}
                  className="w-full border border-gray-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs bg-white disabled:bg-gray-100 disabled:text-gray-500 font-bold h-7"
                  required
                >
                  {branches.map(b => (
                    <option key={b.branchID} value={b.branchID}>{b.branchName}</option>
                  ))}
                </select>
              ) : (
                <div className="w-full border border-gray-300 px-2.5 py-1 rounded-sm text-xs bg-gray-100 font-bold text-gray-800 flex items-center gap-1 h-7">
                  <span>🔒</span>
                  <span>{branches.find(b => b.branchID === formData.branchID)?.branchName || user?.branchName || 'Bambavade Branch'}</span>
                </div>
              )}
            </div>

            {/* Searchable Customer Dropdown - 4 cols */}
            <div className="lg:col-span-4">
              <label className="block text-xs font-semibold text-gray-700 mb-0.5">खातेदार निवडा (Select Customer / CIF) *</label>
              <div className={isEditMode ? 'opacity-70 pointer-events-none' : ''}>
                <CustomerSearchSelect
                  customers={customers}
                  value={formData.customerID ? Number(formData.customerID) : ''}
                  onChange={(val) => handleInputChange({ target: { name: 'customerID', value: val ? String(val) : '' } })}
                  placeholder="-- खातेदार (CIF / नाव / मोबाईलने शोधा) --"
                />
              </div>

              {/* Live Duplicate Warning Notification Badge */}
              {existingCustomerAccounts.length > 0 && !isEditMode && (
                <div className="mt-1.5 p-1 bg-amber-50 border border-amber-300 rounded-sm text-[10.5px] text-amber-900 font-semibold flex items-start gap-1 shadow-2xs">
                  <span className="text-amber-600 font-bold shrink-0">⚠️</span>
                  <span>या खातेदाराचे <b>{existingCustomerAccounts.length} बचत खाते</b> आधीच सुरू आहे ({existingCustomerAccounts.map(a => a.accountNo).join(', ')}).</span>
                </div>
              )}
            </div>

            {/* Old / Legacy Account No - 2 cols */}
            <div className="lg:col-span-2">
              <div className="flex items-center justify-between mb-0.5 gap-1 flex-wrap">
                <label className="block text-xs font-semibold text-gray-700">
                  जुना खाते क्र. (Old A/c No)
                </label>
                <span className="text-[9.5px] bg-amber-100 text-amber-900 border border-amber-300 px-1 rounded font-bold font-mono" title="मागील सर्वोच्च जुन्या खाते क्रमांकावरून पुढील क्रमांक स्वयंचलित सुचवला आहे. आवश्यक असल्यास बदलू शकता.">
                  शेवटचा: {legacyHint.last} | पुढील: {legacyHint.next}
                </span>
              </div>
              <input
                type="text"
                name="legacyAccountNumber"
                value={formData.legacyAccountNumber || ''}
                onChange={handleInputChange}
                placeholder="उदा. 101 / SB-45"
                className={`w-full border px-2 py-1 rounded-sm text-xs font-semibold h-7 transition-colors ${
                  duplicateLegacyAccount 
                    ? 'border-red-500 bg-red-50 text-red-900 focus:ring-red-400' 
                    : 'border-amber-300 bg-amber-50/40 text-gray-900 focus:border-[#B44814] focus:ring-[#B44814]'
                }`}
              />
              {duplicateLegacyAccount && (
                <span className="text-[10px] text-red-600 font-bold block mt-0.5 leading-tight">
                  ⚠️ हा नंबर {duplicateLegacyAccount.accountNo} ला आहे!
                </span>
              )}
            </div>

            {/* Saving Account No - 3 cols */}
            <div className="lg:col-span-3">
              <div className="flex items-center justify-between mb-0.5">
                <label className="block text-xs font-bold text-[#5A1A14]">
                  बचत खाते क्र. (CBS A/c No) *
                </label>
                <div className="flex items-center gap-1">
                  <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${
                    isCustomAccountNo
                      ? 'bg-amber-100 text-amber-800 border-amber-300'
                      : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                  }`}>
                    {isCustomAccountNo ? 'कस्टम' : 'ऑटो'}
                  </span>
                  {isCustomAccountNo && (
                    <button
                      type="button"
                      onClick={handleResetAccountNo}
                      title="ऑटो नंबरवर रिसेट करा"
                      className="text-[10px] text-[#9A3412] hover:text-[#5A1A14] font-bold underline cursor-pointer"
                    >
                      ↺ रीसेट
                    </button>
                  )}
                </div>
              </div>
              <input
                type="text"
                name="accountNo"
                value={formData.displayAccountNo || formData.accountNo}
                onChange={(e) => handleAccountNoChange(e.target.value)}
                placeholder="उदा. 001-101-0000001-4"
                className={`w-full border px-2.5 py-1 rounded-sm text-xs font-mono font-bold shadow-xs h-7 transition-colors ${
                  isCustomAccountNo 
                    ? 'border-amber-400 bg-amber-50/50 text-amber-900 focus:ring-amber-400' 
                    : 'border-amber-400 bg-amber-50/80 text-[#5A1A14] focus:ring-[#B44814]'
                }`}
              />
            </div>

            {/* Ledger Dropdown - 4 cols */}
            <div className="lg:col-span-4">
              <div className="flex items-center justify-between mb-0.5">
                <label className="block text-xs font-semibold text-gray-700">
                  बचत ठेव प्रकार (Saving Deposit Ledger) *
                </label>
              </div>
              <select
                name="ledgerID"
                value={formData.ledgerID || ''}
                onChange={handleInputChange}
                disabled={isEditMode}
                className={`w-full border px-2.5 py-1 rounded-sm focus:outline-none focus:ring-1 transition-colors text-xs disabled:bg-gray-100 disabled:text-gray-500 h-7 ${
                  ledgers.length === 0
                    ? 'border-amber-400 bg-amber-50/50 text-amber-900 focus:border-amber-500 focus:ring-amber-500 font-semibold'
                    : 'border-gray-300 focus:border-[#B44814] focus:ring-[#B44814]'
                }`}
                required
              >
                {ledgers.length === 0 ? (
                  <option value="">-- कोणतीही बचत योजना उपलब्ध नाही --</option>
                ) : (
                  <>
                    <option value="">-- प्रकार निवडा --</option>
                    {ledgers.map(l => {
                      const matchedScheme = interestSettings.find(s => 
                        s.savingLiabilityLedgerID === l.ledgerID || 
                        s.interestExpenseLedgerID === l.ledgerID || 
                        s.ledgerID === l.ledgerID
                      );
                      const displayName = (matchedScheme && matchedScheme.schemeName) 
                        ? matchedScheme.schemeName 
                        : l.ledgerName;
                      const rateText = matchedScheme && matchedScheme.interestRate 
                        ? ` (${matchedScheme.interestRate}% p.a. • ${matchedScheme.calculationMethod === 'MonthlyMinimum' ? '10 ते महिनाअखेर किमान' : 'दैनिक प्रॉडक्ट'})` 
                        : '';
                      return (
                        <option key={l.ledgerID} value={l.ledgerID}>
                          {displayName}{rateText}
                        </option>
                      );
                    })}
                  </>
                )}
              </select>

              {ledgers.length === 0 && (
                <div className="mt-1 flex items-start gap-1.5 p-1.5 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-800">
                  <span className="text-amber-600 font-bold shrink-0">⚠️</span>
                  <div>
                    <span>कोणतीही बचत ठेव योजना उपलब्ध नाही. कृपया 'बचत व्याजदर सेटिंग' मधून योजना तयार करा.</span>
                  </div>
                </div>
              )}
            </div>

            {/* Account Type - 3 cols */}
            <div className="lg:col-span-3">
              <label className="block text-xs font-semibold text-gray-700 mb-0.5">खाते प्रकार (Account Type) *</label>
              <select
                name="accountType"
                value={formData.accountType}
                onChange={handleInputChange}
                disabled={isEditMode}
                className="w-full border border-gray-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs disabled:bg-gray-100 disabled:text-gray-500 h-7"
              >
                <option value="Personal">वैयक्तिक (Personal)</option>
                <option value="Joint">संयुक्त (Joint)</option>
              </select>
            </div>

            {/* Opening Date - 3 cols */}
            <div className="lg:col-span-3">
              <label className="block text-xs font-semibold text-gray-700 mb-0.5">तारीख (Opening Date) *</label>
              <CbsDateInput
                name="openingDate"
                value={formData.openingDate}
                onChange={handleInputChange}
                className="w-full border border-gray-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs font-semibold text-gray-800 bg-white h-7"
                required
              />
            </div>

            {/* Interest Rate - 2 cols */}
            <div className="lg:col-span-2">
              <label className="block text-xs font-semibold text-gray-700 mb-0.5">व्याज दर (%)</label>
              <input
                type="number"
                step="0.01"
                name="interestRate"
                value={formData.interestRate}
                onChange={handleInputChange}
                onWheel={(e) => e.currentTarget.blur()}
                onFocus={(e) => e.target.select()}
                className="w-full border border-gray-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs h-7"
                required
              />
            </div>

            {/* Minimum Balance - 3 cols */}
            <div className="lg:col-span-3">
              <label className="block text-xs font-semibold text-gray-700 mb-0.5">किमान शिल्लक (₹)</label>
              <input
                type="number"
                name="minimumBalance"
                value={formData.minimumBalance}
                onChange={handleInputChange}
                onWheel={(e) => e.currentTarget.blur()}
                onFocus={(e) => e.target.select()}
                className="w-full border border-gray-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs font-semibold text-gray-800 h-7"
                required
              />
            </div>

            {/* Status Select - 3 cols */}
            <div className="lg:col-span-3">
              <label className="block text-xs font-semibold text-gray-700 mb-0.5">खाते स्थिती (Status) *</label>
              <select
                name="status"
                value={formData.status}
                onChange={handleInputChange}
                className="w-full border border-gray-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs bg-white font-bold h-7"
              >
                <option value="Active">● सक्रिय (Active)</option>
                <option value="Frozen">🔒 फ्रीझ (Frozen)</option>
                <option value="Dormant">⚠️ सुप्त (Dormant)</option>
              </select>
            </div>

            {/* Lien Hold Amount - 3 cols */}
            <div className="lg:col-span-3">
              <label className="block text-xs font-semibold text-amber-800 mb-0.5 flex items-center gap-1">
                <span>🔒</span> तारण होल्ड (Lien ₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                name="lienAmount"
                value={formData.lienAmount}
                onChange={handleInputChange}
                onWheel={(e) => e.currentTarget.blur()}
                onFocus={(e) => e.target.select()}
                placeholder="0.00"
                className="w-full border border-amber-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 transition-colors text-xs font-bold text-amber-900 bg-amber-50/40 h-7"
              />
            </div>

            {/* Lien Reason - 3 cols */}
            <div className="lg:col-span-3">
              <label className="block text-xs font-semibold text-amber-800 mb-0.5 truncate" title="होल्डचे तपशीलवार कारण (Lien Reason & Remarks)">होल्डचे कारण (Lien Remarks)</label>
              <input
                type="text"
                name="lienReason"
                value={formData.lienReason}
                onChange={handleInputChange}
                placeholder="उदा. कर्ज खाते L-102 साठी तारण"
                className="w-full border border-amber-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 transition-colors text-xs bg-amber-50/40 font-medium h-7"
              />
            </div>

            {/* Initial Deposit / Opening Balance & Payment Mode (New Non-Legacy Account) */}
            {!isEditMode && !formData.isLegacyAccount && (
              <>
                <div className="lg:col-span-3">
                  <label className="block text-xs font-semibold text-emerald-800 mb-0.5">
                    आरंभिक ठेव रक्कम (Initial Deposit ₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    name="openingBalance"
                    value={formData.openingBalance}
                    onChange={handleInputChange}
                    onWheel={(e) => e.currentTarget.blur()}
                    onFocus={(e) => e.target.select()}
                    placeholder="0.00"
                    className="w-full border border-emerald-400 px-2.5 py-1 rounded-sm focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500 transition-colors text-xs font-bold text-emerald-900 bg-emerald-50/40 h-7"
                  />
                </div>

                {Number(formData.openingBalance) > 0 && (
                  <>
                    <div className="lg:col-span-3">
                      <label className="block text-xs font-semibold text-[#5A1A14] mb-0.5">
                        आरंभिक ठेव पेमेंट पद्धत (Payment Mode) *
                      </label>
                      <select
                        name="initialPaymentMode"
                        value={formData.initialPaymentMode}
                        onChange={handleInputChange}
                        className="w-full border border-amber-400 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#9A3412] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs bg-white font-bold text-[#4A1410] h-7"
                      >
                        <option value="Cash">💵 रोख (Cash)</option>
                        <option value="Bank">🏦 बँक ट्रान्सफर (Bank)</option>
                      </select>
                    </div>

                    {formData.initialPaymentMode === 'Bank' && (
                      <div className="lg:col-span-6">
                        <BankLedgerSelect
                          ledgers={allGlLedgers}
                          value={formData.bankLedgerID}
                          onChange={(id) => setFormData((prev) => ({ ...prev, bankLedgerID: id }))}
                          showCountBadge
                        />
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>

          {/* Row 2: Joint Holders - Only shown when Account Type is Joint */}
          {formData.accountType === 'Joint' && (
            <div className="border border-amber-200 rounded-sm p-2 bg-amber-50/50">
              <h3 className="text-xs font-bold text-[#9A3412] mb-1.5 flex items-center gap-1">
                <span>👥</span> सह-खातेदार (Joint Holders)
              </h3>
              <div className="flex items-center gap-2 mb-1.5">
                <div className="flex-1">
                  <CustomerSearchSelect
                    customers={customers.filter(c => (c.customerID || c.customerId) !== formData.customerID && !jointHolderCustomerIDs.includes(c.customerID || c.customerId || 0))}
                    value={selectedJointCustomerID ? Number(selectedJointCustomerID) : ''}
                    onChange={(val) => setSelectedJointCustomerID(val ? Number(val) : 0)}
                    placeholder="-- सह-खातेदार शोधा व निवडा --"
                  />
                </div>
                <button
                  type="button"
                  onClick={addJointHolder}
                  className="bg-[#B44814] hover:bg-[#9A3412] text-white px-3 py-[5px] rounded-sm text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                >
                  + जोडा
                </button>
              </div>

              {/* Added Joint Holders List */}
              {jointHolderCustomerIDs.length > 0 && (
                <div className="space-y-0.5">
                  {jointHolderCustomerIDs.map((id, idx) => (
                    <div key={id} className="flex items-center justify-between bg-white border border-amber-200 rounded-sm px-2 py-0.5 text-xs">
                      <span className="text-gray-800 font-medium">
                        {idx + 1}. {getCustomerLabel(id)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeJointHolder(id)}
                        className="text-red-500 hover:text-red-700 font-bold text-sm px-1 cursor-pointer"
                        title="काढा"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {jointHolderCustomerIDs.length === 0 && (
                <p className="text-[10px] text-[#D97706] italic">किमान एक सह-खातेदार जोडा.</p>
              )}
            </div>
          )}

          {/* Row 3: Nominee Details */}
          <div className="border border-amber-200/90 rounded-sm p-2.5 bg-amber-50/20 space-y-1">
            <h3 className="text-xs font-bold text-amber-900 flex items-center gap-1">
              <span>🛡️</span> वारसदार माहिती (Nominee Details)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-0.5">वारसदाराचे नाव (Nominee Name)</label>
                <input
                  type="text"
                  name="nomineeName"
                  value={formData.nomineeName}
                  onChange={handleInputChange}
                  placeholder="नाव टाका..."
                  className="w-full border border-gray-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs h-7"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-0.5">नाते (Relation)</label>
                <select
                  name="nomineeRelation"
                  value={formData.nomineeRelation}
                  onChange={handleInputChange}
                  className="w-full border border-gray-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs bg-white h-7"
                >
                  <option value="">-- नाते निवडा --</option>
                  {relationOptions.map(rel => (
                    <option key={rel} value={rel}>{rel}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-0.5">वारसदाराचा पत्ता (Nominee Address)</label>
                <input
                  type="text"
                  name="nomineeAddress"
                  value={formData.nomineeAddress}
                  onChange={handleInputChange}
                  placeholder="पत्ता टाका..."
                  className="w-full border border-gray-300 px-2.5 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] transition-colors text-xs h-7"
                />
              </div>
            </div>
          </div>
          
          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={loading}
              className="bg-primary hover:bg-[#7C2418] text-white px-6 py-1.5 rounded-sm font-semibold shadow-xs transition-colors text-xs disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'जतन करत आहे...' : (isEditMode ? 'अपडेट करा (Update)' : 'खाते उघडा (Create Account)')}
            </button>
          </div>
        </form>
      </div>

      {/* Account List Summary & Modal Trigger Bar */}
      <div className="mt-3 bg-white p-3 rounded-sm shadow-xs border border-gray-200 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center space-x-2">
          <span className="text-base">📂</span>
          <h2 className="text-sm font-bold text-gray-800">उघडलेली बचत खाती (Saving Accounts Directory)</h2>
          <span className="bg-amber-100 text-[#7C2418] text-xs font-bold px-2 py-0.5 rounded-full">{filteredAccounts.length} खाती</span>
        </div>
        
        <div className="flex items-center space-x-2">
          <input
            type="text"
            placeholder="नाव किंवा खाते क्र. शोधा..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="border border-gray-300 px-3 py-1 rounded-sm focus:outline-none focus:border-[#B44814] text-xs w-52 bg-white"
          />
          <button
            type="button"
            onClick={() => setShowAccountsModal(true)}
            className="bg-[#9A3412] hover:bg-[#7C2418] text-white text-xs px-4 py-1.5 rounded-sm shadow-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
          >
            <span>🔍</span> सर्व खाती पॉपअप मध्ये पहा (Full Grid View)
          </button>
        </div>
      </div>

      {/* Full Screen Modal Popup Window */}
      {showAccountsModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-md shadow-2xl border border-gray-200 w-full max-w-7xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in duration-150">
            
            {/* Modal Header */}
            <div className="bg-primary text-white px-4 py-2.5 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-lg">📂</span>
                <h2 className="text-sm sm:text-base font-bold">उघडलेली बचत खाती (Opened Saving Accounts Directory)</h2>
                <span className="bg-white/20 text-white text-xs px-2 py-0.5 rounded-full font-bold">
                  {filteredAccounts.length} खाती
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowAccountsModal(false)}
                className="text-white/80 hover:text-white hover:bg-white/10 w-7 h-7 rounded-full flex items-center justify-center text-lg font-bold transition-colors cursor-pointer"
                title="बंद करा (Close)"
              >
                ✕
              </button>
            </div>

            {/* Modal Header Error & Success Banners */}
            {error && (
              <div className="bg-red-600 text-white px-4 py-2 text-xs font-bold flex justify-between items-center shrink-0">
                <span>⚠️ {error}</span>
                <button onClick={() => setError('')} className="text-white hover:text-gray-200 font-bold ml-2">✕</button>
              </div>
            )}
            {success && (
              <div className="bg-green-600 text-white px-4 py-2 text-xs font-bold flex justify-between items-center shrink-0">
                <span>✅ {success}</span>
                <button onClick={() => setSuccess('')} className="text-white hover:text-gray-200 font-bold ml-2">✕</button>
              </div>
            )}

            {/* Modal Search Bar & Instruction */}
            <div className="p-3 bg-gray-50 border-b border-gray-200 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div className="flex items-center space-x-2 w-full sm:w-auto">
                <label className="text-xs font-bold text-gray-700 whitespace-nowrap">शोधा (Search):</label>
                <input
                  type="text"
                  placeholder="नाव, खाते क्र. किंवा शाखा शोधा..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="border border-gray-300 px-3 py-1 rounded-sm focus:outline-none focus:border-[#B44814] focus:ring-1 focus:ring-[#B44814] text-xs w-full sm:w-80 bg-white font-medium"
                  autoFocus
                />
              </div>
              <div className="text-xs text-gray-600 font-medium">
                * खात्यात बदल करण्यासाठी <span className="font-bold text-[#9A3412]">✏️ बदल करा (Edit)</span> किंवा <span className="font-bold text-red-600">🗑️ डिलीट</span> बटण वापरा.
              </div>
            </div>

            {/* Modal Body - Complete 16+ Columns Table */}
            <div className="overflow-auto flex-1 p-2">
              <table className="min-w-full divide-y divide-gray-200 text-[11px] text-center border border-gray-200 leading-tight border-collapse">
                <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 z-10 shadow-xs">
                  <tr>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-center whitespace-nowrap">अ. क्र.</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-left whitespace-nowrap">शाखा (Branch)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-left whitespace-nowrap">खाते क्र. (A/c No)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-left whitespace-nowrap">खातेदार व सह-खातेदार (Customer Name)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-center whitespace-nowrap">प्रकार (Type)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-left whitespace-nowrap">ठेव प्रकार (Ledger)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-center whitespace-nowrap">तारीख (Opening Date)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-right whitespace-nowrap">आरंभी शिल्लक (OB ₹)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-right whitespace-nowrap">चालू शिल्लक (Balance ₹)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-center whitespace-nowrap">व्याज (%)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-right whitespace-nowrap">किमान शिल्लक (Min Bal ₹)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-left whitespace-nowrap">तारण होल्ड (Lien Hold)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-left whitespace-nowrap">वारसदार नाव (Nominee Name)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-center whitespace-nowrap">नाते (Relation)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-left whitespace-nowrap">वारसदार पत्ता (Address)</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 font-bold text-center whitespace-nowrap">स्थिती (Status)</th>
                    <th className="px-2 py-1.5 font-bold text-center w-28 sticky right-0 bg-[#5A1A14] shadow-xs whitespace-nowrap">कृती (Actions)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100 bg-white">
                  {filteredAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={17} className="px-4 py-8 text-center text-gray-500 font-medium">
                        कोणतेही बचत खाते आढळले नाही.
                      </td>
                    </tr>
                  ) : (
                    filteredAccounts.map((acc: any, index: number) => (
                      <tr key={acc.savingAccountID} className="hover:bg-amber-50/50 transition-colors">
                        <td className="px-2 py-1 border-r border-gray-200 text-center font-semibold text-gray-500 align-middle">
                          {index + 1}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-left text-gray-700 font-semibold whitespace-nowrap align-middle">
                          {acc.branchName || '-'}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-left font-bold text-primary whitespace-nowrap font-mono align-middle">
                          <div>{acc.formattedAccountNo || format14DigitDisplay(acc.accountNo)}</div>
                          {(acc.oldAccountNo || acc.previousAccountNo) && (acc.oldAccountNo || acc.previousAccountNo) !== acc.accountNo && (
                            <div className="text-[10px] text-gray-500 font-sans font-normal">
                              जुना: {acc.oldAccountNo || acc.previousAccountNo}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-left font-semibold text-gray-900 min-w-[180px] align-middle">
                          <div>{acc.customerName}</div>
                          {acc.jointHolders && acc.jointHolders.length > 0 && (
                            <div className="text-[10px] text-[#B44814] mt-0.5">
                              🤝 सह-खातेदार: {acc.jointHolders.map((jh: any) => jh.customerName).join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-center whitespace-nowrap align-middle">
                          <span className={`px-1.5 py-0.5 inline-flex text-[10px] leading-3 font-bold rounded-sm ${
                            acc.accountType === 'Joint' ? 'bg-amber-100 text-[#7C2418]' : 'bg-gray-100 text-gray-700'
                          }`}>
                            {acc.accountType === 'Joint' ? 'संयुक्त' : 'वैयक्तिक'}
                          </span>
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-left text-gray-600 font-medium whitespace-nowrap align-middle">
                          {ledgers.find(l => l.ledgerID === acc.ledgerID)?.ledgerName || 'बचत ठेव (Saving)'}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-center whitespace-nowrap text-gray-700 align-middle">
                          {formatDateDisplay(acc.openingDate)}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-right font-medium text-gray-700 whitespace-nowrap align-middle">
                          ₹{(acc.openingBalance || 0).toFixed(2)}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-right font-bold text-emerald-600 whitespace-nowrap align-middle">
                          ₹{(acc.currentBalance || 0).toFixed(2)}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-center font-semibold text-gray-700 whitespace-nowrap align-middle">
                          {acc.interestRate}%
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-right font-semibold text-gray-800 whitespace-nowrap align-middle">
                          ₹{(acc.minimumBalance || 0).toFixed(2)}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-left whitespace-nowrap align-middle">
                          {(acc.lienAmount || 0) > 0 ? (
                            <span className="text-amber-800 font-bold text-[11px]" title={acc.lienReason || ''}>
                              🔒 ₹{(acc.lienAmount || 0).toFixed(2)} {acc.lienReason ? `(${acc.lienReason})` : ''}
                            </span>
                          ) : (
                            <span className="text-gray-400">-</span>
                          )}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-left text-gray-800 font-medium whitespace-nowrap align-middle">
                          {acc.nomineeName || '-'}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-center text-gray-700 whitespace-nowrap align-middle">
                          {acc.nomineeRelation || '-'}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-left text-gray-600 max-w-[150px] truncate align-middle" title={acc.nomineeAddress || ''}>
                          {acc.nomineeAddress || '-'}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-center whitespace-nowrap align-middle">
                          <span className={`px-2 py-0.5 inline-flex text-[10px] leading-3 font-bold rounded-sm ${
                            acc.status === 'Active' ? 'bg-green-100 text-green-800' :
                            acc.status === 'Frozen' ? 'bg-red-100 text-red-800 border border-red-300' :
                            acc.status === 'Dormant' ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                            'bg-gray-100 text-gray-700'
                          }`}>
                            {acc.status === 'Active' ? 'सक्रिय' :
                             acc.status === 'Frozen' ? '🔒 फ्रीझ' :
                             acc.status === 'Dormant' ? '⚠️ सुप्त' : 'निष्क्रिय'}
                          </span>
                        </td>
                        <td className="px-2 py-1 text-center sticky right-0 bg-white shadow-xs align-middle">
                          <div className="flex justify-center space-x-1">
                            <button
                              type="button"
                              onClick={() => {
                                handleEdit(acc);
                                setShowAccountsModal(false);
                              }}
                              className="bg-amber-50 hover:bg-amber-100 text-[#9A3412] px-2 py-1 rounded-sm text-[11px] font-bold border border-amber-200 transition-colors flex items-center gap-1 cursor-pointer"
                              title="बदल करा (Edit)"
                            >
                              <span>✏️</span> बदल
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(acc.savingAccountID)}
                              className="bg-red-50 hover:bg-red-100 text-red-700 px-2 py-1 rounded-sm text-[11px] font-bold border border-red-200 transition-colors flex items-center gap-1 cursor-pointer"
                              title="डिलीट करा (Delete)"
                            >
                              <span>🗑️</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Modal Footer */}
            <div className="px-4 py-2 bg-gray-100 border-t border-gray-200 flex justify-between items-center text-xs shrink-0">
              <span className="text-gray-600 font-medium">एकूण खाती: <b>{filteredAccounts.length}</b></span>
              <button
                type="button"
                onClick={() => setShowAccountsModal(false)}
                className="bg-gray-700 hover:bg-gray-800 text-white px-4 py-1.5 rounded-sm font-semibold transition-colors cursor-pointer"
              >
                पॉपअप बंद करा (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Marathi Duplicate Saving Account Confirmation Modal */}
      {showDuplicateConfirmModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 print:hidden">
          <div className="bg-white rounded-md shadow-2xl border border-amber-300 max-w-md w-full overflow-hidden">
            <div className="bg-amber-600 text-white px-4 py-3 font-bold text-sm flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span>⚠️</span>
                <span>बचत खाते आधीच उघडलेले आहे!</span>
              </div>
              <button type="button" onClick={() => setShowDuplicateConfirmModal(false)} className="text-white hover:text-amber-100 cursor-pointer">
                ✕
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs text-slate-700">
              {(() => {
                const selCust = customers.find(c => (c.customerID === Number(formData.customerID) || c.customerId === Number(formData.customerID)));
                const existAccs = accounts.filter(a => selCust && a.customerID === (selCust.customerID || selCust.customerId));
                return (
                  <>
                    <p className="font-semibold text-slate-800 leading-relaxed">
                      या खातेदाराचे (<b>{selCust?.firstName || ''} {selCust?.lastName || ''}</b>{selCust?.cifNo ? `, CIF: ${selCust.cifNo}` : ''}) बचत खाते (Saving Account) आधीच उघडलेले आहे.
                    </p>

                    {existAccs.length > 0 && (
                      <div className="bg-amber-50 border border-amber-200 rounded p-2.5 space-y-1">
                        <div className="font-bold text-amber-900 text-[11px] flex items-center gap-1">
                          <span>🏦</span>
                          <span>सध्या चालू असलेली बचत खाती ({existAccs.length}):</span>
                        </div>
                        <div className="text-[11px] text-amber-800 font-mono font-semibold">
                          {existAccs.map((a: any) => a.accountNo || `Acc#${a.savingAccountID}`).join(', ')}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-[#4A1410] font-bold text-xs">
                तुम्हाला या खातेदाराचे आणखी १ नवीन बचत खाते (Multiple Saving Account) उघडायचे आहे का?
              </div>
            </div>

            <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDuplicateConfirmModal(false)}
                className="px-3.5 py-1.5 bg-gray-200 hover:bg-gray-300 text-slate-800 rounded-sm text-xs font-bold transition-all cursor-pointer"
              >
                रद्द करा (Cancel)
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmedCustomerID(Number(formData.customerID));
                  setShowDuplicateConfirmModal(false);
                  executeSave();
                }}
                className="px-4 py-1.5 bg-primary hover:bg-[#7C2418] text-white rounded-sm text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <span>✓</span>
                <span>होय, नवीन खाते तयार करा</span>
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
};

export default SavingAccountMaster;

