import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import {
  Building2,
  Calendar,
  Save,
  RotateCcw,
  Search,
  Filter,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Layers,
  ArrowRightLeft,
  ChevronDown,
  Sparkles,
  Info,
  Scale,
  RefreshCw,
  ExternalLink,
  HelpCircle,
  Eye,
  Check,
  X,
  Lock,
  Unlock
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { safeArray } from '../utils/apiCache';
import { useAuth } from '../context/AuthContext';
import { getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';

interface Branch {
  branchID: number;
  branchCode: string;
  branchName: string;
  branchType: string;
  defaultCashLedgerID?: number;
  defaultCashLedger?: {
    ledgerID: number;
    ledgerName: string;
  };
  isActive: boolean;
}

interface FinancialYear {
  financialYearID: number;
  yearCode?: string;
  yearName?: string;
  startDate: string;
  endDate: string;
  isActive?: boolean;
  isCurrent?: boolean;
}

interface LedgerRow {
  ledgerID: number;
  ledgerCode: string;
  ledgerName: string;
  ledgerNameEnglish?: string;
  groupID: number;
  groupName: string;
  accountNature?: string;
  natureOfGroup?: string;
  reportType?: string;
  accountType?: string;
  masterOpeningBalance: number;
  masterOpeningBalanceType: string;
  branchOpeningBalanceID?: number;
  openingBalance: number;
  openingBalanceType: string;
  remarks?: string;
  isModified?: boolean;
}

interface BranchSplitSummary {
  ledgerID: number;
  ledgerCode: string;
  ledgerName: string;
  groupName: string;
  masterOpeningBalance: number;
  masterOpeningBalanceType: string;
  branchBalances: Record<number, { amount: number; balanceType: string }>;
  totalAllocatedAmount: number;
  balanceDifference: number;
  status: 'Balanced' | 'Partial' | 'OverAllocated' | 'Unallocated';
}

interface BranchLedgerOpeningMasterProps {
  initialBranchId?: number;
}

export default function BranchLedgerOpeningMaster({ initialBranchId }: BranchLedgerOpeningMasterProps) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  // Master states
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<number | ''>(!isHOUser && lockedBranchId ? lockedBranchId : (initialBranchId || ''));
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>([]);
  const [selectedFyId, setSelectedFyId] = useState<number | ''>('');
  
  // Data rows
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);
  const [initialRowsMap, setInitialRowsMap] = useState<Record<number, { openingBalance: number; openingBalanceType: string; remarks?: string }>>({});
  
  // Filter & Search states
  const [searchTerm, setSearchTerm] = useState('');
  const [natureFilter, setNatureFilter] = useState<string>('BalanceSheet');
  const [balanceFilter, setBalanceFilter] = useState<'All' | 'WithBalance' | 'ZeroBalance' | 'Modified'>('All');
  const [showLegacyColumn, setShowLegacyColumn] = useState<boolean>(false);

  // Smooth decimal typing state & keyboard cell refs
  const [rawInputs, setRawInputs] = useState<Record<string, string>>({});
  const cellInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  
  // UI states
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  
  // Split Summary Modal states
  const [showSplitModal, setShowSplitModal] = useState(false);
  const [splitSummaryData, setSplitSummaryData] = useState<BranchSplitSummary[]>([]);
  const [loadingSplitSummary, setLoadingSplitSummary] = useState(false);
  const [splitSearchTerm, setSplitSearchTerm] = useState('');

  // HO Legacy Migration & Strict Tally states
  const [requireBalancedSave, setRequireBalancedSave] = useState(false);
  const [legacyMigrationStatus, setLegacyMigrationStatus] = useState<{
    hoBranchId: number;
    unmigratedCount: number;
    legacyTotalDr: number;
    legacyTotalCr: number;
  } | null>(null);
  const [migratingLegacy, setMigratingLegacy] = useState(false);

  // Opening Balance Freeze Lock state
  const [lockStatus, setLockStatus] = useState<{
    isOpeningBalanceLocked: boolean;
    openingBalanceLockedOn?: string | null;
    lockedByName?: string | null;
    totalDr?: number;
    totalCr?: number;
    difference?: number;
    isBalanced?: boolean;
  } | null>(null);
  const [togglingLock, setTogglingLock] = useState(false);
  const isOpeningLocked = Boolean(lockStatus?.isOpeningBalanceLocked);

  // 1. Initial Load: Fetch Branches & Financial Years
  useEffect(() => {
    fetchInitialData();
  }, []);

  const fetchInitialData = async () => {
    try {
      const [branchRes, fyRes] = await Promise.all([
        axios.get('/api/Branches'),
        axios.get('/api/FinancialYears')
      ]);

      const branchList: Branch[] = safeArray<Branch>(branchRes.data);
      setBranches(branchList);

      const fyList: FinancialYear[] = safeArray<FinancialYear>(fyRes.data);
      setFinancialYears(fyList);

      // Default active branch: Locked branch for non-HO users; else globalBranchId / initialBranchId / Head Office
      if (!isHOUser && lockedBranchId) {
        setSelectedBranchId(lockedBranchId);
      } else if (!selectedBranchId && branchList.length > 0) {
        const numericGlobal = typeof globalBranchId === 'number'
          ? globalBranchId
          : (globalBranchId && globalBranchId !== 'all' ? Number(globalBranchId) : 0);
        const preferred = numericGlobal > 0 ? branchList.find(b => b.branchID === numericGlobal) : undefined;
        const ho = preferred || branchList.find(b => (b.branchType || '').toLowerCase() === 'headoffice') || branchList[0];
        setSelectedBranchId(ho.branchID);
      }

      // Default active FY: active/current FY or first
      if (!selectedFyId && fyList.length > 0) {
        const currentFy = fyList.find(f => f.isActive || f.isCurrent) || fyList[0];
        setSelectedFyId(currentFy.financialYearID);
      }
    } catch (err: any) {
      console.error("Error loading branches or financial years", err);
      setErrorMsg("शाखा किंवा आर्थिक वर्ष लोड करताना त्रुटी आली.");
    }
  };

  // 2. Fetch Ledger Rows whenever selectedBranchId or selectedFyId changes
  useEffect(() => {
    if (selectedBranchId && selectedFyId) {
      fetchLedgerRows();
    }
  }, [selectedBranchId, selectedFyId]);

  const fetchLedgerRows = async () => {
    if (!selectedBranchId || !selectedFyId) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await axios.get('/api/BranchLedgerOpeningBalances/ledger-rows', {
        params: {
          branchId: !isHOUser && lockedBranchId ? lockedBranchId : selectedBranchId,
          financialYearId: selectedFyId
        }
      });

      if (isHOUser) {
        try {
          const migRes = await axios.get('/api/BranchLedgerOpeningBalances/legacy-migration-status', {
            params: { financialYearId: selectedFyId }
          });
          setLegacyMigrationStatus(migRes.data || null);
        } catch {
          setLegacyMigrationStatus(null);
        }
      }

      try {
        const lockRes = await axios.get('/api/BranchLedgerOpeningBalances/lock-status', {
          params: { financialYearId: selectedFyId }
        });
        setLockStatus(lockRes.data || null);
      } catch {
        setLockStatus(null);
      }

      const data: LedgerRow[] = (Array.isArray(res.data) ? res.data : []).map((r: any) => ({
        ...r,
        accountNature: r.accountNature || r.natureOfGroup || r.NatureOfGroup || 'Asset',
        masterOpeningBalance: r.masterOpeningBalance ?? r.legacyMasterBalance ?? 0,
        masterOpeningBalanceType: r.masterOpeningBalanceType ?? r.legacyMasterBalanceType ?? 'Dr',
      }));
      setRows(data);
      setRawInputs({});

      // Save initial state to detect modified rows
      const initMap: Record<number, { openingBalance: number; openingBalanceType: string; remarks?: string }> = {};
      data.forEach(r => {
        initMap[r.ledgerID] = {
          openingBalance: r.openingBalance || 0,
          openingBalanceType: r.openingBalanceType || 'Dr',
          remarks: r.remarks || ''
        };
      });
      setInitialRowsMap(initMap);
    } catch (err: any) {
      console.error("Error fetching branch ledger rows", err);
      setErrorMsg("लेजर शिल्लक डेटा लोड करताना त्रुटी आली.");
    } finally {
      setLoading(false);
    }
  };

  // 3. Row Change Handlers (Independent Dr / Cr Columns + Smooth Decimal Typing)
  const sanitizeDecimalText = (val: string): string => {
    const cleaned = val.replace(/[^0-9.]/g, '');
    const firstDot = cleaned.indexOf('.');
    if (firstDot === -1) return cleaned;
    return cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
  };

  const handleDrCrInputChange = (ledgerId: number, side: 'Dr' | 'Cr', rawVal: string) => {
    const sanitized = sanitizeDecimalText(rawVal);
    const otherSide: 'Dr' | 'Cr' = side === 'Dr' ? 'Cr' : 'Dr';
    setRawInputs(prev => ({
      ...prev,
      [`${ledgerId}_${side}`]: sanitized,
      [`${ledgerId}_${otherSide}`]: ''
    }));

    const num = sanitized === '' || sanitized === '.' ? 0 : (parseFloat(sanitized) || 0);
    setRows(prev => prev.map(r => {
      if (r.ledgerID !== ledgerId) return r;
      const nextType = num > 0 ? side : r.openingBalanceType;
      const initial = initialRowsMap[ledgerId];
      const isModified = initial
        ? (initial.openingBalance !== num || (num > 0 && initial.openingBalanceType !== nextType) || (initial.remarks || '') !== (r.remarks || ''))
        : num > 0;
      return {
        ...r,
        openingBalance: num,
        openingBalanceType: nextType,
        isModified
      };
    }));
  };

  const handleDrCrInputBlur = (ledgerId: number, side: 'Dr' | 'Cr') => {
    setRawInputs(prev => {
      const next = { ...prev };
      delete next[`${ledgerId}_${side}`];
      return next;
    });
  };

  const handleRemarksChange = (ledgerId: number, remarks: string) => {
    setRows(prev => prev.map(r => {
      if (r.ledgerID !== ledgerId) return r;
      const initial = initialRowsMap[ledgerId];
      const isModified = initial ? (initial.openingBalance !== r.openingBalance || initial.openingBalanceType !== r.openingBalanceType || (initial.remarks || '') !== remarks) : true;
      return {
        ...r,
        remarks,
        isModified
      };
    }));
  };

  // Quick Action: Copy master balance to branch row
  const handleCopyMaster = (ledgerId: number) => {
    setRawInputs(prev => {
      const next = { ...prev };
      delete next[`${ledgerId}_Dr`];
      delete next[`${ledgerId}_Cr`];
      return next;
    });
    setRows(prev => prev.map(r => {
      if (r.ledgerID !== ledgerId) return r;
      return {
        ...r,
        openingBalance: r.masterOpeningBalance,
        openingBalanceType: r.masterOpeningBalanceType || 'Dr',
        isModified: true
      };
    }));
  };

  // Quick Action: Reset single row
  const handleResetRow = (ledgerId: number) => {
    const init = initialRowsMap[ledgerId];
    if (!init) return;
    setRawInputs(prev => {
      const next = { ...prev };
      delete next[`${ledgerId}_Dr`];
      delete next[`${ledgerId}_Cr`];
      return next;
    });
    setRows(prev => prev.map(r => {
      if (r.ledgerID !== ledgerId) return r;
      return {
        ...r,
        openingBalance: init.openingBalance,
        openingBalanceType: init.openingBalanceType,
        remarks: init.remarks,
        isModified: false
      };
    }));
  };

  const handleBranchSwitch = (nextBranchId: number) => {
    if (nextBranchId === selectedBranchId) return;
    if (metrics.modifiedCount > 0) {
      const ok = window.confirm(`सध्या ${metrics.modifiedCount} खात्यांचे बदल सेव्ह केलेले नाहीत. शाखा बदलल्यास ते बदल पुसले जातील. पुढे जायचे का?`);
      if (!ok) return;
    }
    setSelectedBranchId(nextBranchId);
  };

  const handleFySwitch = (nextFyId: number) => {
    if (nextFyId === selectedFyId) return;
    if (metrics.modifiedCount > 0) {
      const ok = window.confirm(`सध्या ${metrics.modifiedCount} खात्यांचे बदल सेव्ह केलेले नाहीत. आर्थिक वर्ष बदलल्यास ते बदल पुसले जातील. पुढे जायचे का?`);
      if (!ok) return;
    }
    setSelectedFyId(nextFyId);
  };

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, rowIndex: number, side: 'Dr' | 'Cr') => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      const nextRow = filteredRows[rowIndex + 1];
      if (nextRow) {
        const nextEl = cellInputRefs.current[`${nextRow.ledgerID}_${side}`];
        if (nextEl) {
          nextEl.focus();
          nextEl.select();
        }
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevRow = filteredRows[rowIndex - 1];
      if (prevRow) {
        const prevEl = cellInputRefs.current[`${prevRow.ledgerID}_${side}`];
        if (prevEl) {
          prevEl.focus();
          prevEl.select();
        }
      }
    }
  };

  // 4. Save Bulk Modified Rows
  const handleToggleLock = async () => {
    if (!selectedFyId || !isHOUser || togglingLock) return;
    const targetLock = !isOpeningLocked;
    const activeFyObj = financialYears.find(f => Number(f.financialYearID) === Number(selectedFyId));
    const fyLabel = activeFyObj?.yearCode || activeFyObj?.yearName || `FY #${selectedFyId}`;
    const diffWarning = targetLock && !metrics.isBalanced
      ? `\n\n⚠️ चेतावणी: सध्या ताळेबंदामध्ये ${fmtCurrency(metrics.diff)} (${metrics.diffType} जास्त) तफावत आहे!`
      : '';
    const confirmMsg = targetLock
      ? `आर्थिक वर्ष ${fyLabel} ची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) करायची का? लॉक केल्यावर GL सोबतच सर्व सब-लेजर (शेअर्स, FD, RD, पिग्मी, कर्ज, बचत, गुंतवणूक, डेडस्टॉक) आरंभिक शिल्लक बदलासाठी पूर्णपणे बंद होतील.${diffWarning}`
      : `आर्थिक वर्ष ${fyLabel} ची आरंभिक शिल्लक अनलॉक (Unfreeze) करायची का?`;
    if (!window.confirm(confirmMsg)) return;

    setTogglingLock(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await axios.post('/api/BranchLedgerOpeningBalances/toggle-lock', {
        financialYearID: Number(selectedFyId),
        lock: targetLock,
        forceLock: false
      });
      setSuccessMsg(res.data?.message || (targetLock ? 'आरंभिक शिल्लक लॉक केली गेली.' : 'आरंभिक शिल्लक अनलॉक केली गेली.'));
      window.dispatchEvent(new Event('cbsOpeningBalanceLockChanged'));
      await fetchLedgerRows();
      setTimeout(() => setSuccessMsg(''), 6000);
    } catch (err: any) {
      const respData = err.response?.data;
      if (targetLock && respData?.requiresConfirmation) {
        if (window.confirm(respData.message)) {
          try {
            const forceRes = await axios.post('/api/BranchLedgerOpeningBalances/toggle-lock', {
              financialYearID: Number(selectedFyId),
              lock: true,
              forceLock: true
            });
            setSuccessMsg(forceRes.data?.message || 'आरंभिक शिल्लक लॉक केली गेली.');
            window.dispatchEvent(new Event('cbsOpeningBalanceLockChanged'));
            await fetchLedgerRows();
            setTimeout(() => setSuccessMsg(''), 6000);
          } catch (forceErr: any) {
            setErrorMsg(forceErr.response?.data?.message || 'लॉक करताना त्रुटी आली.');
          }
        }
      } else {
        setErrorMsg(respData?.message || (typeof respData === 'string' ? respData : 'लॉक स्थिती बदलताना त्रुटी आली.'));
      }
    } finally {
      setTogglingLock(false);
    }
  };

  const handleBulkSave = async () => {
    if (isOpeningLocked) {
      setErrorMsg('या आर्थिक वर्षाची आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. बदल करण्यासाठी आधी ॲडमिनकडून अनलॉक करा.');
      return;
    }
    if (!selectedBranchId || !selectedFyId) {
      setErrorMsg("कृपया शाखा आणि आर्थिक वर्ष निवडा.");
      return;
    }

    const modifiedRows = rows.filter(r => r.isModified);
    if (modifiedRows.length === 0) {
      setSuccessMsg("कोणतेही बदल झालेले नाहीत.");
      setTimeout(() => setSuccessMsg(''), 3000);
      return;
    }

    setSaving(true);
    setErrorMsg('');
    setSuccessMsg('');

    const mappedItems = modifiedRows.map(r => ({
      ledgerID: r.ledgerID,
      openingBalance: Number(r.openingBalance) || 0,
      openingBalanceType: r.openingBalanceType || 'Dr',
      remarks: r.remarks || null
    }));

    const payload = {
      branchID: Number(!isHOUser && lockedBranchId ? lockedBranchId : selectedBranchId),
      financialYearID: Number(selectedFyId),
      requireBalanced: requireBalancedSave,
      items: mappedItems,
      entries: mappedItems
    };

    try {
      const res = await axios.post('/api/BranchLedgerOpeningBalances/bulk', payload);
      const savedCount = modifiedRows.length;
      const savedBranchName =
        safeArray(branches).find((b) => Number(b.branchID) === Number(payload.branchID))?.branchName || '';
      setSuccessMsg('');
      setSaveSuccessModal({
        title: 'शाखानिहाय लेजर शिल्लक जतन झाली!',
        subtitle: res.data?.message || `${savedCount} खात्यांची सुरुवातीची शिल्लक जतन केली गेली.`,
        details: [
          { label: 'शाखा', value: savedBranchName },
          { label: 'अद्ययावत खाती', value: `${savedCount} लेजर`, mono: true },
        ],
      });
      fetchLedgerRows();
    } catch (err: any) {
      console.error("Error saving branch opening balances", err);
      const msg = err.response?.data?.message || err.response?.data || "सुरुवातीची शिल्लक जतन करताना त्रुटी आली.";
      setErrorMsg(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } finally {
      setSaving(false);
    }
  };

  const handleMigrateHoLegacy = async () => {
    if (!isHOUser || migratingLegacy) return;
    setMigratingLegacy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await axios.post('/api/BranchLedgerOpeningBalances/migrate-ho-legacy', {
        financialYearID: selectedFyId ? Number(selectedFyId) : null,
        overwriteExisting: false,
        clearLegacyMasterBalances: true,
        allowUnbalancedClear: false
      });
      setSuccessMsg(res.data?.message || 'HO जुनी ओपनिंग शिल्लक यशस्वीरित्या स्थलांतरित झाली.');
      await fetchLedgerRows();
      setTimeout(() => setSuccessMsg(''), 7000);
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || 'HO जुनी शिल्लक स्थलांतरित करताना त्रुटी आली.';
      setErrorMsg(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } finally {
      setMigratingLegacy(false);
    }
  };

  // 5. Fetch Split Summary for Modal
  const fetchSplitSummary = async () => {
    if (!selectedFyId) return;
    setLoadingSplitSummary(true);
    try {
      const res = await axios.get('/api/BranchLedgerOpeningBalances/split-summary', {
        params: { financialYearId: selectedFyId }
      });
      setSplitSummaryData(Array.isArray(res.data) ? res.data : []);
      setShowSplitModal(true);
    } catch (err) {
      console.error("Error fetching split summary", err);
      alert("शाखा विभागणी विहंगावलोकन लोड करता आले नाही.");
    } finally {
      setLoadingSplitSummary(false);
    }
  };

  // 6. Excel Export
  const handleExportExcel = () => {
    if (filteredRows.length === 0) {
      alert("एक्सपोर्ट करण्यासाठी कोणताही डेटा नाही.");
      return;
    }

    const branch = safeArray(branches).find(b => b.branchID === selectedBranchId);
    const fy = safeArray(financialYears).find(f => f.financialYearID === selectedFyId);

    const exportData = filteredRows.map((r, i) => ({
      'अ.क्र.': i + 1,
      'खाते कोड': r.ledgerCode || r.ledgerID,
      'खात्याचे नाव': r.ledgerName,
      'इंग्रजी नाव': r.ledgerNameEnglish || '',
      'खाते गट': r.groupName,
      'गट स्वरूप': r.accountNature || (r as any).natureOfGroup || '',
      'HO शिल्लक': r.masterOpeningBalance || 0,
      'HO प्रकार': r.masterOpeningBalanceType || 'Dr',
      'शाखा सुरुवातीची शिल्लक': r.openingBalance || 0,
      'शाखा प्रकार': r.openingBalanceType || 'Dr',
      'शेरा / टिप्पणी': r.remarks || ''
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BranchOpeningBalance');
    const filename = `Branch_Opening_Balance_${branch?.branchCode || 'BR'}_${fy?.yearName || 'FY'}.xlsx`;
    XLSX.writeFile(wb, filename);
  };

  // 7. Computed Metrics & Filters
  const selectedBranch = useMemo(() => {
    return safeArray(branches).find(b => b.branchID === selectedBranchId);
  }, [branches, selectedBranchId]);

  const filteredRows = useMemo(() => {
    return rows.filter(r => {
      // Search
      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        const matches = 
          (r.ledgerName && r.ledgerName.toLowerCase().includes(q)) ||
          (r.ledgerCode && r.ledgerCode.toLowerCase().includes(q)) ||
          (r.groupName && r.groupName.toLowerCase().includes(q)) ||
          (r.ledgerNameEnglish && r.ledgerNameEnglish.toLowerCase().includes(q));
        if (!matches) return false;
      }

      // Nature Filter
      if (natureFilter !== 'All') {
        const nature = (r.accountNature || (r as any).natureOfGroup || '').toLowerCase();
        const isAsset = nature.includes('asset') || nature.includes('मालमत्ता');
        const isLiability = nature.includes('liabilit') || nature.includes('देयता') || nature.includes('जवाबदारी');
        if (natureFilter === 'BalanceSheet' && !isAsset && !isLiability) return false;
        if (natureFilter === 'Asset' && !isAsset) return false;
        if (natureFilter === 'Liability' && !isLiability) return false;
        if (natureFilter === 'Income' && !nature.includes('income') && !nature.includes('उत्पन्न')) return false;
        if (natureFilter === 'Expense' && !nature.includes('expens') && !nature.includes('खर्च')) return false;
      }

      // Balance Filter
      if (balanceFilter === 'WithBalance' && (!r.openingBalance || r.openingBalance === 0)) return false;
      if (balanceFilter === 'ZeroBalance' && (r.openingBalance && r.openingBalance > 0)) return false;
      if (balanceFilter === 'Modified' && !r.isModified) return false;

      return true;
    });
  }, [rows, searchTerm, natureFilter, balanceFilter]);

  const metrics = useMemo(() => {
    let totalDr = 0;
    let totalCr = 0;
    let nonZeroCount = 0;
    let modifiedCount = 0;

    rows.forEach(r => {
      const amt = Number(r.openingBalance) || 0;
      if (amt > 0) {
        nonZeroCount++;
        if (r.openingBalanceType === 'Dr') {
          totalDr += amt;
        } else {
          totalCr += amt;
        }
      }
      if (r.isModified) {
        modifiedCount++;
      }
    });

    const diff = Math.abs(totalDr - totalCr);
    const isBalanced = diff < 0.01;

    return {
      totalDr,
      totalCr,
      diff,
      isBalanced,
      diffType: totalDr > totalCr ? 'Dr' : 'Cr',
      nonZeroCount,
      modifiedCount,
      totalCount: rows.length
    };
  }, [rows]);

  const hasAnyMasterBalance = useMemo(() => {
    return rows.some(r => (r.masterOpeningBalance || 0) > 0);
  }, [rows]);

  const effectiveShowLegacy = showLegacyColumn || Boolean(legacyMigrationStatus && legacyMigrationStatus.unmigratedCount > 0);

  // Ctrl+S keyboard shortcut to save modified balances
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving && !isOpeningLocked && metrics.modifiedCount > 0) {
          handleBulkSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saving, isOpeningLocked, metrics.modifiedCount, rows, selectedBranchId, selectedFyId, requireBalancedSave]);

  const fmtCurrency = (val: number) => {
    return '₹ ' + (val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 max-w-7xl mx-auto min-h-screen flex flex-col text-[11px] font-sans pb-10">
      
      {/* 🌟 1. COMPACT CBS HEADER WITH INLINE BRANCH & FY SELECTORS */}
      <div className="cbs-top-banner px-3 py-2 mb-2 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-8 h-8 rounded-lg bg-[#FDF4EF] border border-amber-300/80 flex items-center justify-center text-[#7C2418] shrink-0">
            <Scale size={17} className="stroke-[2.4]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-[#4A1410] tracking-tight flex items-center gap-2">
              <span>शाखानिहाय लेजर सुरुवातीची शिल्लक</span>
              {selectedBranch && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-[#5A1A14] border border-amber-300">
                  {(selectedBranch.branchType || '').toLowerCase() === 'headoffice' ? 'मुख्य कार्यालय (HO)' : selectedBranch.branchName}
                </span>
              )}
            </h1>
            <p className="text-[10.5px] text-[#7A5045] font-medium">
              रोख, बँक, निधी व थेट GL खात्यांची शाखानिहाय शिल्लक — नावे (Dr) व जमा (Cr) रकान्यात थेट रक्कम भरा (Enter ने पुढच्या ओळीवर जा)
            </p>
          </div>
        </div>

        {/* Inline Branch + FY + Secondary Controls */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <select
            value={selectedBranchId}
            onChange={(e) => handleBranchSwitch(Number(e.target.value))}
            disabled={!isHOUser && !!lockedBranchId}
            title="शाखा निवडा"
            className={`text-[11px] font-bold border border-amber-300 rounded-sm px-2 py-1 text-[#4A1410] focus:ring-1 focus:ring-primary h-[28px] ${
              !isHOUser && !!lockedBranchId ? 'bg-slate-100 cursor-not-allowed' : 'bg-white'
            }`}
          >
            {(!isHOUser && lockedBranchId
              ? branches.filter(b => Number(b.branchID) === Number(lockedBranchId))
              : branches
            ).map(b => (
              <option key={b.branchID} value={b.branchID}>
                {b.branchCode} - {b.branchName} {(b.branchType || '').toLowerCase() === 'headoffice' ? '(HO)' : ''}
              </option>
            ))}
          </select>

          <select
            value={selectedFyId}
            onChange={(e) => handleFySwitch(Number(e.target.value))}
            title="आर्थिक वर्ष निवडा"
            className="text-[11px] font-bold border border-amber-300 rounded-sm px-2 py-1 bg-white text-[#4A1410] focus:ring-1 focus:ring-primary h-[28px]"
          >
            {financialYears.map(f => (
              <option key={f.financialYearID} value={f.financialYearID}>
                {f.yearCode || f.yearName || `FY #${f.financialYearID}`} {(f.isActive || f.isCurrent) ? '★' : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={fetchSplitSummary}
            disabled={loadingSplitSummary}
            className="px-2 py-1 bg-white hover:bg-amber-50 text-[#7C2418] border border-amber-300 rounded-sm text-[11px] font-bold flex items-center gap-1 cursor-pointer h-[28px]"
            title="सर्व शाखा विभागणी ताळेबंद पहा"
          >
            <Eye className="w-3.5 h-3.5" />
            <span className="hidden md:inline">शाखा विभागणी</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-sm text-[11px] font-bold flex items-center gap-1 cursor-pointer h-[28px]"
            title="एक्सेलमध्ये एक्सपोर्ट करा"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span className="hidden sm:inline">एक्सेल</span>
          </button>

          {isHOUser && (
            <button
              type="button"
              onClick={handleToggleLock}
              disabled={togglingLock || !selectedFyId}
              className={`px-2 py-1 text-[11px] font-bold rounded-sm border flex items-center gap-1 cursor-pointer h-[28px] disabled:opacity-50 ${
                isOpeningLocked
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700'
                  : 'bg-amber-50 hover:bg-amber-100 text-[#7C2418] border-amber-300'
              }`}
              title={isOpeningLocked ? 'आरंभिक शिल्लक अनलॉक करा' : 'आरंभिक शिल्लक लॉक (Freeze) करा'}
            >
              {isOpeningLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              <span>{togglingLock ? '...' : isOpeningLocked ? 'अनलॉक' : 'लॉक'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={fetchLedgerRows}
            disabled={loading}
            className="p-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-sm cursor-pointer h-[28px] w-[28px] flex items-center justify-center disabled:opacity-50"
            title="रिफ्रेश करा"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 📊 2. STICKY LIVE TALLY BAR (Always visible while scrolling!) */}
      <div className="sticky top-0 z-20 mb-2 bg-[#FFFBF7]/95 backdrop-blur-xs border border-amber-300/90 rounded-sm px-3 py-2 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 sm:gap-5 flex-wrap">
          <div>
            <div className="text-[9.5px] font-bold text-[#7A5045] uppercase">एकूण नावे (Total Dr)</div>
            <div className="text-xs sm:text-sm font-black font-mono text-[#7C2418]">{fmtCurrency(metrics.totalDr)}</div>
          </div>

          <div className="h-6 w-px bg-amber-200 hidden sm:block" />

          <div>
            <div className="text-[9.5px] font-bold text-[#7A5045] uppercase">एकूण जमा (Total Cr)</div>
            <div className="text-xs sm:text-sm font-black font-mono text-emerald-800">{fmtCurrency(metrics.totalCr)}</div>
          </div>

          <div className="h-6 w-px bg-amber-200 hidden sm:block" />

          <div>
            <div className="text-[9.5px] font-bold text-[#7A5045] uppercase">ताळमेळ स्थिती</div>
            {metrics.isBalanced ? (
              <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" /> ताळेबंद तंतोतंत जुळले (₹ 0.00)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-black text-rose-700 font-mono">
                <AlertTriangle className="w-3.5 h-3.5" /> तफावत: {fmtCurrency(metrics.diff)} ({metrics.diffType} जास्त)
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <label className="flex items-center gap-1 text-[10.5px] font-bold text-slate-700 bg-white border border-slate-300 px-2 py-1 rounded-sm cursor-pointer" title="संतुलित (Dr = Cr) असल्यासच सेव्ह होऊ द्या">
            <input
              type="checkbox"
              checked={requireBalancedSave}
              onChange={(e) => setRequireBalancedSave(e.target.checked)}
              className="accent-primary"
            />
            <span>Dr=Cr सक्ती</span>
          </label>

          <button
            type="button"
            onClick={handleBulkSave}
            disabled={saving || isOpeningLocked || metrics.modifiedCount === 0}
            title="बदल सेव्ह करा (Ctrl + S)"
            className={`px-3.5 py-1.5 text-xs font-bold rounded-sm shadow-xs flex items-center gap-1.5 transition-all cursor-pointer ${
              !isOpeningLocked && metrics.modifiedCount > 0
                ? 'bg-primary hover:bg-primary/95 text-white'
                : 'bg-gray-200 text-gray-400 cursor-not-allowed'
            }`}
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {saving
                ? 'जतन करत आहे...'
                : isOpeningLocked
                ? 'लॉक (Read-Only)'
                : metrics.modifiedCount > 0
                ? `बदल सेव्ह करा (${metrics.modifiedCount})`
                : 'सेव्ह करा'}
            </span>
          </button>
        </div>
      </div>

      {isOpeningLocked && (
        <div className="mb-2 px-3 py-1.5 rounded-sm bg-emerald-50 border border-emerald-300 text-emerald-900 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 font-bold">
            <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>
              या आर्थिक वर्षाची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे — बदल करण्यासाठी आधी अनलॉक करा.
              {lockStatus?.lockedByName ? ` (लॉक करणारे: ${lockStatus.lockedByName})` : ''}
            </span>
          </div>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-800">
            READ-ONLY
          </span>
        </div>
      )}

      <div className="mb-2 px-3 py-1.5 rounded-sm bg-amber-50/70 border border-amber-200/80 text-[#5A1A14] flex items-center gap-2 text-[11px]">
        <Info className="w-3.5 h-3.5 text-[#9A3412] shrink-0" />
        <span>
          <strong>टीप:</strong> Loan, FD, RD, Saving, Pigmy, Share व Investment खाती त्यांच्या-त्यांच्या ओपनिंग फॉर्ममधून आपोआप (Auto-Sync) येथे येतात; येथे प्रामुख्याने <strong>रोख (Cash), बँक, निधी (Funds), नफा-तोटा व इतर थेट GL खात्यांची</strong> शिल्लक भरा.
        </span>
      </div>

      {/* Notifications */}
      {successMsg && (
        <div className="mb-2 p-2 bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-sm text-xs font-bold flex justify-between items-center">
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg('')} className="text-emerald-700 font-bold cursor-pointer">✕</button>
        </div>
      )}

      {errorMsg && (
        <div className="mb-2 p-2 bg-red-50 text-red-800 border border-red-300 rounded-sm text-xs font-bold flex justify-between items-center">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-red-600" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg('')} className="text-red-700 font-bold cursor-pointer">✕</button>
        </div>
      )}

      {/* HO Legacy Cutover Migration Banner */}
      {isHOUser && legacyMigrationStatus && legacyMigrationStatus.unmigratedCount > 0 && (
        <div className="mb-2 p-2.5 bg-amber-50 border border-amber-300 rounded-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-amber-950">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-extrabold">
                जुनी मास्टर ओपनिंग शिल्लक आढळली: {legacyMigrationStatus.unmigratedCount} खाती
              </div>
              <div className="text-[11px] text-amber-900 mt-0.5">
                एकूण Dr: <strong>{fmtCurrency(legacyMigrationStatus.legacyTotalDr)}</strong> | एकूण Cr: <strong>{fmtCurrency(legacyMigrationStatus.legacyTotalCr)}</strong> — ही शिल्लक <strong>BranchLedgerOpeningBalances (HO)</strong> मध्ये स्थलांतरित करा.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleMigrateHoLegacy}
            disabled={migratingLegacy}
            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded-sm text-[11px] font-bold shrink-0 cursor-pointer"
          >
            {migratingLegacy ? 'स्थलांतरित होत आहे...' : 'HO शाखेत स्थलांतरित करा'}
          </button>
        </div>
      )}

      {/* 🔍 3. CLEAN QUICK FILTERS & SEARCH */}
      <div className="bg-white p-2 rounded-sm border border-gray-200 shadow-2xs mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="खात्याचे नाव, कोड किंवा गट शोधा..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-8 pr-6 py-1 text-[11px] border border-slate-300 rounded-sm bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary h-[28px] w-56 sm:w-64"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          <div className="flex items-center bg-slate-100 p-0.5 rounded-sm border border-slate-200 flex-wrap">
            {[
              { id: 'BalanceSheet', label: 'ताळेबंद खाती' },
              { id: 'Asset', label: 'मालमत्ता' },
              { id: 'Liability', label: 'देयता' },
              { id: 'All', label: 'सर्व (उत्पन्न/खर्च सह)' }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setNatureFilter(tab.id)}
                className={`px-2 py-0.5 text-[10.5px] font-bold rounded-xs transition-all cursor-pointer ${
                  natureFilter === tab.id
                    ? 'bg-white text-primary shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={balanceFilter}
            onChange={(e) => setBalanceFilter(e.target.value as any)}
            className="text-[11px] font-semibold border border-slate-300 rounded-sm px-2 py-1 bg-white text-gray-800 h-[28px]"
          >
            <option value="All">सर्व खाती ({rows.length})</option>
            <option value="WithBalance">फक्त शिल्लक असलेली ({metrics.nonZeroCount})</option>
            <option value="ZeroBalance">फक्त 0 शिल्लक</option>
            <option value="Modified">फक्त बदललेली ({metrics.modifiedCount})</option>
          </select>

          {hasAnyMasterBalance && (
            <label className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-purple-800 bg-purple-50 border border-purple-200 px-2 py-1 rounded-sm cursor-pointer">
              <input
                type="checkbox"
                checked={effectiveShowLegacy}
                onChange={(e) => setShowLegacyColumn(e.target.checked)}
                className="accent-purple-700"
              />
              <span>जुनी शिल्लक दाखवा</span>
            </label>
          )}
        </div>

        <div className="text-[10.5px] text-gray-500 font-bold">
          दाखवत आहे: <span className="text-gray-900">{filteredRows.length}</span> / {rows.length} खाती
        </div>
      </div>

      {/* 📜 4. CLEAN 6-COLUMN EXCEL-FAST DATA TABLE (NO HORIZONTAL SCROLL) */}
      <div className="cbs-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="cbs-list-table w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#5A1A14] text-amber-50 font-bold border-b border-amber-400/30">
                <th className="px-2 py-2 border-r border-amber-400/25 w-10 text-center">क्र.</th>
                <th className="px-2.5 py-2 border-r border-amber-400/25">खात्याचे नाव व गट (Ledger & Group)</th>
                <th className="px-2 py-2 border-r border-amber-400/25 w-20 text-center">प्रकार</th>
                {effectiveShowLegacy && (
                  <th className="px-2 py-2 border-r border-amber-400/25 w-32 text-right bg-purple-900/40 text-purple-100">
                    जुनी शिल्लक
                  </th>
                )}
                <th className="px-2.5 py-2 border-r border-amber-400/25 w-40 text-right bg-[#7C2418] text-amber-100">
                  नावे शिल्लक (Dr ₹)
                </th>
                <th className="px-2.5 py-2 border-r border-amber-400/25 w-40 text-right bg-emerald-900/80 text-emerald-100">
                  जमा शिल्लक (Cr ₹)
                </th>
                <th className="px-2 py-2 w-44">शेरा / कृती</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-amber-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={effectiveShowLegacy ? 7 : 6} className="p-8 text-center text-gray-500">
                    <div className="flex items-center justify-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-primary" />
                      <span>शाखानिहाय लेजर डेटा लोड होत आहे...</span>
                    </div>
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={effectiveShowLegacy ? 7 : 6} className="p-8 text-center text-gray-400 italic">
                    कोणतेही खाते सापडले नाही. शोध किंवा फिल्टर बदलून पहा.
                  </td>
                </tr>
              ) : (
                filteredRows.map((r, index) => {
                  const isModified = r.isModified;
                  const hasBranchBalance = r.openingBalance > 0;
                  const hasMasterBalance = r.masterOpeningBalance > 0;

                  const drRawKey = `${r.ledgerID}_Dr`;
                  const crRawKey = `${r.ledgerID}_Cr`;
                  const drDisplayVal =
                    drRawKey in rawInputs
                      ? rawInputs[drRawKey]
                      : (r.openingBalance > 0 && r.openingBalanceType === 'Dr' ? String(r.openingBalance) : '');
                  const crDisplayVal =
                    crRawKey in rawInputs
                      ? rawInputs[crRawKey]
                      : (r.openingBalance > 0 && r.openingBalanceType === 'Cr' ? String(r.openingBalance) : '');

                  const nature = (r.accountNature || (r as any).natureOfGroup || '').toLowerCase();
                  const isAsset = nature.includes('asset') || nature.includes('मालमत्ता');
                  const isLiability = nature.includes('liabilit') || nature.includes('देयता') || nature.includes('जवाबदारी');
                  const isIncome = nature.includes('income') || nature.includes('उत्पन्न');
                  const natureLabel = isAsset ? 'मालमत्ता' : isLiability ? 'देयता' : isIncome ? 'उत्पन्न' : 'खर्च';
                  const badgeColor = isAsset
                    ? 'bg-amber-50 text-[#7C2418] border-amber-200'
                    : isLiability
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : isIncome
                    ? 'bg-sky-50 text-sky-800 border-sky-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200';

                  return (
                    <tr
                      key={r.ledgerID}
                      className={`transition-colors ${
                        isModified ? 'bg-amber-50/80' : hasBranchBalance ? 'bg-amber-50/20' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="px-2 py-1.5 text-center border-r border-gray-200 text-gray-500 font-mono align-middle">
                        {index + 1}
                      </td>

                      <td className="px-2.5 py-1.5 border-r border-gray-200 align-middle">
                        <div className="font-bold text-gray-900 text-[12px] leading-snug">{r.ledgerName}</div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-semibold text-slate-600">{r.ledgerCode || `#${r.ledgerID}`}</span>
                          <span>•</span>
                          <span>{r.groupName}</span>
                        </div>
                      </td>

                      <td className="px-2 py-1.5 border-r border-gray-200 text-center align-middle">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeColor}`}>
                          {natureLabel}
                        </span>
                      </td>

                      {effectiveShowLegacy && (
                        <td className="px-2 py-1.5 border-r border-gray-200 text-right bg-purple-50/30 font-mono text-[11px] text-purple-900 align-middle whitespace-nowrap">
                          {hasMasterBalance ? (
                            <div className="inline-flex items-center gap-1">
                              <span>
                                {r.masterOpeningBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })} ({r.masterOpeningBalanceType})
                              </span>
                              {!isOpeningLocked && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyMaster(r.ledgerID)}
                                  title="जुनी शिल्लक येथे कॉपी करा"
                                  className="p-0.5 text-purple-700 hover:bg-purple-100 rounded cursor-pointer"
                                >
                                  <ArrowRightLeft className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-gray-300">-</span>
                          )}
                        </td>
                      )}

                      {/* नावे शिल्लक (Dr ₹) */}
                      <td className="px-1.5 py-1 border-r border-gray-200 bg-amber-50/20 align-middle">
                        <input
                          ref={(el) => { cellInputRefs.current[drRawKey] = el; }}
                          type="text"
                          inputMode="decimal"
                          disabled={isOpeningLocked}
                          value={drDisplayVal}
                          placeholder="0.00"
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => handleDrCrInputChange(r.ledgerID, 'Dr', e.target.value)}
                          onBlur={() => handleDrCrInputBlur(r.ledgerID, 'Dr')}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 'Dr')}
                          className={`w-full text-right font-mono font-bold text-xs px-2 py-1 border rounded-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-[#9A3412] h-[28px] disabled:bg-slate-100 disabled:text-slate-600 disabled:cursor-not-allowed ${
                            drDisplayVal
                              ? isModified
                                ? 'bg-amber-100/80 border-amber-500 text-[#4A1410]'
                                : 'bg-white border-amber-300 text-[#7C2418]'
                              : 'bg-white border-gray-200 text-gray-400'
                          }`}
                        />
                      </td>

                      {/* जमा शिल्लक (Cr ₹) */}
                      <td className="px-1.5 py-1 border-r border-gray-200 bg-emerald-50/20 align-middle">
                        <input
                          ref={(el) => { cellInputRefs.current[crRawKey] = el; }}
                          type="text"
                          inputMode="decimal"
                          disabled={isOpeningLocked}
                          value={crDisplayVal}
                          placeholder="0.00"
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => handleDrCrInputChange(r.ledgerID, 'Cr', e.target.value)}
                          onBlur={() => handleDrCrInputBlur(r.ledgerID, 'Cr')}
                          onKeyDown={(e) => handleGridKeyDown(e, index, 'Cr')}
                          className={`w-full text-right font-mono font-bold text-xs px-2 py-1 border rounded-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-600 h-[28px] disabled:bg-slate-100 disabled:text-slate-600 disabled:cursor-not-allowed ${
                            crDisplayVal
                              ? isModified
                                ? 'bg-emerald-100/80 border-emerald-500 text-emerald-950'
                                : 'bg-white border-emerald-300 text-emerald-800'
                              : 'bg-white border-gray-200 text-gray-400'
                          }`}
                        />
                      </td>

                      {/* शेरा / Reset */}
                      <td className="px-1.5 py-1 align-middle">
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            disabled={isOpeningLocked}
                            value={r.remarks || ''}
                            placeholder="शेरा..."
                            onChange={(e) => handleRemarksChange(r.ledgerID, e.target.value)}
                            className="w-full text-[11px] px-2 py-1 border border-gray-200 rounded-sm focus:outline-none focus:border-primary h-[28px] bg-white text-gray-800 disabled:bg-slate-100 disabled:cursor-not-allowed"
                          />
                          {isModified && !isOpeningLocked && (
                            <button
                              type="button"
                              onClick={() => handleResetRow(r.ledgerID)}
                              title="बदल पूर्ववत करा (Reset)"
                              className="p-1.5 text-slate-600 hover:bg-slate-200 rounded cursor-pointer border border-slate-300 shrink-0"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {/* Clean Table Footer Summary */}
            {filteredRows.length > 0 && (
              <tfoot>
                <tr className="bg-[#FDF4EF] font-bold border-t-2 border-amber-300 text-[#4A1410]">
                  <td colSpan={effectiveShowLegacy ? 4 : 3} className="px-3 py-2 text-right border-r border-amber-200">
                    एकूण शाखा शिल्लक बेरीज:
                  </td>
                  <td className="px-2.5 py-2 text-right border-r border-amber-200 text-[#7C2418] font-mono text-xs font-black">
                    {fmtCurrency(metrics.totalDr)}
                  </td>
                  <td className="px-2.5 py-2 text-right border-r border-amber-200 text-emerald-800 font-mono text-xs font-black">
                    {fmtCurrency(metrics.totalCr)}
                  </td>
                  <td className="px-2.5 py-2 text-left">
                    <span className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full border ${
                      metrics.isBalanced
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-rose-50 text-rose-800 border-rose-300'
                    }`}>
                      {metrics.isBalanced ? '✓ ताळेबंद जुळले' : `तफावत: ${fmtCurrency(metrics.diff)}`}
                    </span>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* 📊 5. MULTI-BRANCH ALLOCATION SPLIT SUMMARY MODAL */}
      {showSplitModal && (
        <div className="fixed inset-0 z-50 bg-[#3B100C]/60 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="cbs-list-modal-shell w-full max-w-[98vw] xl:max-w-[1540px] max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95">
            
            {/* Modal Header */}
            <div
              className="text-white px-4 py-2.5 flex items-center justify-between border-b border-amber-400/30"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="flex items-center gap-2">
                <Scale className="w-5 h-5 text-amber-200" />
                <div>
                  <h3 className="text-sm font-bold tracking-tight">
                    सर्व शाखा शिल्लक विभागणी विहंगावलोकन (Multi-Branch Allocation Split Summary)
                  </h3>
                  <p className="text-[10px] text-amber-100/90">
                    संस्थेच्या मुख्य लेजर बॅलन्सची प्रत्येक शाखेत कशी विभागणी झाली आहे याचा संपूर्ण ताळेबंद
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowSplitModal(false)}
                className="text-amber-100 hover:text-white hover:bg-white/15 p-1 rounded-md text-base font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Search & Filter */}
            <div className="p-2.5 bg-[#FDF4EF] border-b border-amber-200/80 flex items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-3.5 h-3.5 text-[#9A3412] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="लेजर किंवा खाते शोधा..."
                  value={splitSearchTerm}
                  onChange={(e) => setSplitSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1 text-[11px] border border-amber-300/80 rounded-md bg-white text-[#4A1410] focus:outline-none focus:border-[#9A3412] h-[28px]"
                />
              </div>

              <div className="flex items-center gap-2 text-[10px] font-bold">
                <span className="flex items-center gap-1 text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  <span className="w-2 h-2 rounded-full bg-emerald-500"></span> पूर्ण विभागणी (Balanced)
                </span>
                <span className="flex items-center gap-1 text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                  <span className="w-2 h-2 rounded-full bg-amber-500"></span> अपूर्ण विभागणी (Partial)
                </span>
                <span className="flex items-center gap-1 text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                  <span className="w-2 h-2 rounded-full bg-rose-500"></span> अतिरिक्त (Over Allocated)
                </span>
              </div>
            </div>

            {/* Modal Table */}
            <div className="flex-1 overflow-auto p-2.5 bg-[#FFFBF7]">
              <div className="bg-white rounded-md border border-amber-200/80 overflow-x-auto">
                <table className="cbs-list-table w-full text-left border-collapse whitespace-nowrap">
                <thead>
                  <tr className="bg-[#5A1A14] text-amber-50 font-bold border-b border-amber-400/30">
                    <th className="px-2 py-1.5 border-r border-amber-400/25 w-12 text-center whitespace-nowrap">अ.क्र.</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 whitespace-nowrap">खात्याचे नाव</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 whitespace-nowrap">खाते गट</th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-right bg-purple-50 text-purple-900 whitespace-nowrap">
                      संस्था मुख्य शिल्लक (HO Total)
                    </th>
                    {/* Render column for each branch */}
                    {branches.map(b => (
                      <th key={b.branchID} className="px-2 py-1.5 border-r border-amber-400/25 text-right bg-amber-50/70 text-[#4A1410] whitespace-nowrap">
                        {b.branchName}
                      </th>
                    ))}
                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-right bg-[#5A1A14] font-black whitespace-nowrap">
                      एकूण विभागलेले (Allocated)
                    </th>
                    <th className="px-2 py-1.5 border-r border-amber-400/25 text-right font-black whitespace-nowrap">
                      तफावत (Difference)
                    </th>
                    <th className="px-2 py-1.5 text-center w-24 whitespace-nowrap">स्थिती</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100 bg-white">
                  {splitSummaryData
                    .filter(s => {
                      if (!splitSearchTerm) return true;
                      const q = splitSearchTerm.toLowerCase();
                      return s.ledgerName.toLowerCase().includes(q) || s.ledgerCode.toLowerCase().includes(q) || s.groupName.toLowerCase().includes(q);
                    })
                    .map((s, idx) => {
                      const isBalanced = s.status === 'Balanced';
                      const isOver = s.status === 'OverAllocated';

                      return (
                        <tr key={s.ledgerID} className="hover:bg-slate-50 transition-colors">
                          <td className="p-1.5 text-center border-r border-gray-200 text-gray-500 align-middle">
                            {idx + 1}
                          </td>
                          <td className="p-1.5 border-r border-gray-200 font-bold text-gray-900 align-middle">
                            {s.ledgerName}
                          </td>
                          <td className="p-1.5 border-r border-gray-200 text-gray-600 align-middle">
                            {s.groupName}
                          </td>
                          <td className="p-1.5 border-r border-gray-200 text-right bg-purple-50/30 font-mono font-bold text-purple-950 align-middle">
                            {fmtCurrency(s.masterOpeningBalance)}
                            <span className="text-[9px] text-purple-700 ml-1">({s.masterOpeningBalanceType})</span>
                          </td>
                          {/* Each branch balance */}
                          {branches.map(b => {
                            const bData = s.branchBalances[b.branchID];
                            const amt = bData ? bData.amount : 0;
                            return (
                              <td key={b.branchID} className="p-1.5 border-r border-gray-200 text-right font-mono align-middle">
                                {amt > 0 ? (
                                  <span className="font-bold text-[#5A1A14]">
                                    {fmtCurrency(amt)}
                                    <span className="text-[9px] text-[#9A3412] ml-0.5">({bData.balanceType})</span>
                                  </span>
                                ) : (
                                  <span className="text-gray-300">0.00</span>
                                )}
                              </td>
                            );
                          })}
                          <td className="p-1.5 border-r border-gray-200 text-right bg-slate-50 font-mono font-black text-gray-900 align-middle">
                            {fmtCurrency(s.totalAllocatedAmount)}
                          </td>
                          <td className={`p-1.5 border-r border-gray-200 text-right font-mono font-black ${
                            isBalanced ? 'text-emerald-700' : isOver ? 'text-rose-700' : 'text-amber-700'
                          }`}>
                            {s.balanceDifference !== 0 ? fmtCurrency(s.balanceDifference) : '0.00'}
                          </td>
                          <td className="p-1.5 text-center align-middle">
                            <span className={`px-2 py-0.5 rounded text-[9px] font-bold ${
                              isBalanced 
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' 
                                : isOver 
                                ? 'bg-rose-100 text-rose-800 border border-rose-300' 
                                : 'bg-amber-100 text-amber-800 border border-amber-300'
                            }`}>
                              {isBalanced ? '✓ पूर्ण' : isOver ? '⚠️ जादा' : '⏳ अपूर्ण'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-[#FDF4EF] px-4 py-2.5 border-t border-amber-200/80 flex items-center justify-between">
              <span className="text-[11px] text-[#7A5045]">
                एकूण खाती: <strong className="text-[#4A1410]">{splitSummaryData.length}</strong>
              </span>
              <button
                type="button"
                onClick={() => setShowSplitModal(false)}
                className="px-4 py-1.5 bg-[#FFFBF7] hover:bg-amber-100 text-[#5A1A14] border border-amber-300 rounded-md text-xs font-bold cursor-pointer"
              >
                बंद करा (Close)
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
