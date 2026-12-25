import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Home,
  User,
  Landmark,
  Save,
  Search,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Plus,
  X,
  FileSpreadsheet,
  Building2,
  Upload,
  Download,
  Pencil,
  AlertTriangle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import CbsDateInput from './common/CbsDateInput';

interface EmployeeBankDetail {
  employeeBankDetailID?: number;
  customerID: number;
  cifNo: string;
  legacyCustomerNo?: string;
  employerName?: string;
  customerName: string;
  employeeID: string;
  departmentID?: number;
  joiningDate?: string;
  employeeStatus: string;
  mobileNumber?: string;
  bankName: string;
  ifscCode: string;
  accountNumber: string;
  accountType: string;
  branchID?: number;
  customerBranchID?: number;
}

interface DropdownItem {
  id: number;
  name: string;
}

interface BankItem {
  bankID: number;
  bankName: string;
}

interface SocietyBranch {
  branchID: number;
  branchName: string;
}

interface EmployeeBankDetailsProps {
  onNavigate?: (tab: string, params?: any) => void;
  onClose?: () => void;
}

type GridViewMode = 'ALL_COLUMNS' | 'BANK_COMPACT';
type CompletionStatus = 'complete' | 'partial' | 'pending';

interface ParsedExcelRow {
  rowNumber: number;
  matchedCustomerID?: number;
  matchedCustomerName?: string;
  cifNo: string;
  legacyCustomerNo: string;
  customerName: string;
  mobileNumber: string;
  employeeID: string;
  departmentName: string;
  joiningDate?: string;
  employeeStatus: string;
  bankName: string;
  ifscCode: string;
  accountNumber: string;
  accountType: string;
  branchName: string;
  status: 'ready' | 'partial' | 'error';
  message: string;
}

const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_NO_REGEX = /^[A-Za-z0-9]{6,24}$/;
const HO_ROLES = new Set([
  'admin',
  'superadmin',
  'super admin',
  'headoffice',
  'ho_manager',
  'ho manager',
  'auditor',
  'generalmanager',
  'ceo',
  'systemadmin',
  'chairman',
]);

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const body = await res.json();
      if (typeof body === 'string' && body.trim()) return body;
      if (body?.message) return body.message;
      if (body?.title) return body.title;
      if (body?.error) return body.error;
    } else {
      const text = await res.text();
      if (text && text.length < 300) return text;
    }
  } catch {
    // ignore parse failure
  }
  return fallback;
}

function getRowCompletionStatus(row: EmployeeBankDetail): CompletionStatus {
  const hasBank = Boolean(row.bankName?.trim());
  const hasIfsc = Boolean(row.ifscCode?.trim());
  const hasAcc = Boolean(row.accountNumber?.trim());
  if (hasBank && hasIfsc && hasAcc) return 'complete';

  const hasAny =
    hasBank ||
    hasIfsc ||
    hasAcc ||
    Boolean(row.employeeID?.trim()) ||
    Boolean(row.departmentID) ||
    Boolean(row.branchID) ||
    Boolean(row.joiningDate);
  return hasAny ? 'partial' : 'pending';
}

function cleanExcelCell(val: any): string {
  if (val === null || val === undefined) return '';
  let s = String(val).trim();
  if (s === '-' || s === '—' || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') return '';
  // Remove trailing .0 added by Excel numeric formatting
  if (/^\d+\.0+$/.test(s)) {
    s = s.replace(/\.0+$/, '');
  }
  return s;
}

function normalizeExcelDate(val: any): string | undefined {
  const s = cleanExcelCell(val);
  if (!s) return undefined;
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  // Excel serial date number
  if (/^\d{5}$/.test(s)) {
    const serial = Number(s);
    if (serial > 20000 && serial < 80000) {
      const epoch = new Date(Date.UTC(1899, 11, 30));
      epoch.setUTCDate(epoch.getUTCDate() + serial);
      return epoch.toISOString().slice(0, 10);
    }
  }
  const dt = new Date(s);
  if (!isNaN(dt.getTime())) {
    return dt.toISOString().slice(0, 10);
  }
  return undefined;
}

function validateRowsForSave(
  allRows: EmployeeBankDetail[],
  dirtyIds: Set<number>
): { errorsByCustomer: Record<number, string>; summaryMessage: string } {
  const errorsByCustomer: Record<number, string> = {};

  const empIdOwner = new Map<string, EmployeeBankDetail>();
  for (const row of allRows) {
    const empId = (row.employeeID || '').trim().toUpperCase();
    if (!empId) continue;
    const prev = empIdOwner.get(empId);
    if (prev && prev.customerID !== row.customerID) {
      const msg = `कर्मचारी आयडी '${row.employeeID.trim()}' आधीच ${prev.customerName} (${prev.cifNo}) साठी वापरलेला आहे.`;
      if (dirtyIds.has(row.customerID)) errorsByCustomer[row.customerID] = msg;
      if (dirtyIds.has(prev.customerID)) errorsByCustomer[prev.customerID] = msg;
    } else {
      empIdOwner.set(empId, row);
    }
  }

  const bankAccOwner = new Map<string, EmployeeBankDetail>();
  for (const row of allRows) {
    const bankName = (row.bankName || '').trim().toUpperCase();
    const accNo = (row.accountNumber || '').trim().replace(/\s+/g, '').toUpperCase();
    if (!bankName || !accNo) continue;
    const key = `${bankName}::${accNo}`;
    const prev = bankAccOwner.get(key);
    if (prev && prev.customerID !== row.customerID) {
      const msg = `बँक '${row.bankName}' चा खाते क्र. '${row.accountNumber.trim()}' आधीच ${prev.customerName} साठी नोंदवलेला आहे.`;
      if (dirtyIds.has(row.customerID)) errorsByCustomer[row.customerID] = msg;
      if (dirtyIds.has(prev.customerID)) errorsByCustomer[prev.customerID] = msg;
    } else {
      bankAccOwner.set(key, row);
    }
  }

  // Partial bank entry is fully permitted — validate format ONLY for non-empty fields!
  for (const row of allRows) {
    if (!dirtyIds.has(row.customerID)) continue;
    if (errorsByCustomer[row.customerID]) continue;

    const ifsc = (row.ifscCode || '').trim().toUpperCase();
    const acc = (row.accountNumber || '').trim().replace(/\s+/g, '');
    const emp = (row.employeeID || '').trim();
    const mobile = (row.mobileNumber || '').trim();

    if (emp.length > 50) {
      errorsByCustomer[row.customerID] = 'कर्मचारी आयडी कमाल ५० अक्षरांपर्यंत असावा.';
      continue;
    }
    if (mobile.length > 15) {
      errorsByCustomer[row.customerID] = 'मोबाईल क्रमांक कमाल १५ अंकांपर्यंत असावा.';
      continue;
    }
    if (ifsc && !IFSC_REGEX.test(ifsc)) {
      errorsByCustomer[row.customerID] = `IFSC कोड '${ifsc}' अवैध आहे (मानक ११-अक्षरी उदा. SBIN0001234 किंवा रिकामा ठेवा).`;
      continue;
    }
    if (acc && !ACCOUNT_NO_REGEX.test(acc)) {
      errorsByCustomer[row.customerID] = 'खाते क्रमांक ६ ते २४ अंक/अक्षरांचा असावा (स्पेस किंवा चिन्हे नको).';
      continue;
    }
  }

  const firstError = Object.values(errorsByCustomer)[0] || '';
  return { errorsByCustomer, summaryMessage: firstError };
}

const EmployeeBankDetails: React.FC<EmployeeBankDetailsProps> = ({ onNavigate, onClose }) => {
  const { user, globalBranchId } = useAuth();
  const isHoAdmin = useMemo(() => {
    const role = (user?.role || user?.roleName || '').trim().toLowerCase();
    return HO_ROLES.has(role);
  }, [user]);

  const initialBranch = useMemo(() => {
    const stored = globalBranchId || localStorage.getItem('globalBranchId') || (user?.branchID ? String(user.branchID) : '');
    if (isHoAdmin) {
      return stored && stored !== 'all' ? stored : 'all';
    }
    return user?.branchID ? String(user.branchID) : (stored || 'all');
  }, [globalBranchId, isHoAdmin, user]);

  const [selectedSocietyBranchId, setSelectedSocietyBranchId] = useState<string>(initialBranch);
  const [societyBranches, setSocietyBranches] = useState<SocietyBranch[]>([]);

  const [data, setData] = useState<EmployeeBankDetail[]>([]);
  const [departments, setDepartments] = useState<DropdownItem[]>([]);
  const [branches, setBranches] = useState<DropdownItem[]>([]);
  const [banks, setBanks] = useState<BankItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Default to ALL_COLUMNS so every field is visible immediately (with sticky left/right columns)
  const [viewMode, setViewMode] = useState<GridViewMode>('ALL_COLUMNS');
  const [showMasterMenu, setShowMasterMenu] = useState(false);
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);
  const masterMenuRef = useRef<HTMLDivElement | null>(null);
  const templateMenuRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Single-Row Detail Edit Modal
  const [editingRow, setEditingRow] = useState<EmployeeBankDetail | null>(null);
  const [savingSingleRow, setSavingSingleRow] = useState(false);

  // Excel Import Modal State
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [parsedImportRows, setParsedImportRows] = useState<ParsedExcelRow[]>([]);
  const [mergeOnlyNonEmpty, setMergeOnlyNonEmpty] = useState(true);
  const [autoCreateMasters, setAutoCreateMasters] = useState(true);
  const [importingExcel, setImportingExcel] = useState(false);
  const [importResult, setImportResult] = useState<{
    message: string;
    insertedCount: number;
    updatedCount: number;
    skippedCount: number;
    createdMasters?: { banks: string[]; departments: string[]; branches: string[] };
    rowErrors?: Array<{ rowNumber: number; cifNo?: string; customerName?: string; error: string }>;
  } | null>(null);

  // Dirty tracking & row validation errors
  const [dirtyCustomerIds, setDirtyCustomerIds] = useState<Set<number>>(new Set());
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});

  // Search, Filters & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');
  const [completionFilter, setCompletionFilter] = useState<'all' | 'complete' | 'partial' | 'pending'>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Quick Add Bank Modal state
  const [showAddBankModal, setShowAddBankModal] = useState(false);
  const [newBankName, setNewBankName] = useState('');
  const [addingBank, setAddingBank] = useState(false);
  const [addBankError, setAddBankError] = useState('');
  const [addBankSuccess, setAddBankSuccess] = useState('');
  const [activeCustomerIdForBank, setActiveCustomerIdForBank] = useState<number | null>(null);

  // Quick Add Department Modal state
  const [showAddDeptModal, setShowAddDeptModal] = useState(false);
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptCode, setNewDeptCode] = useState('');
  const [addingDept, setAddingDept] = useState(false);
  const [addDeptError, setAddDeptError] = useState('');
  const [addDeptSuccess, setAddDeptSuccess] = useState('');
  const [activeCustomerIdForDept, setActiveCustomerIdForDept] = useState<number | null>(null);

  // Quick Add Branch Modal state
  const [showAddBranchModal, setShowAddBranchModal] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchCode, setNewBranchCode] = useState('');
  const [addingBranch, setAddingBranch] = useState(false);
  const [addBranchError, setAddBranchError] = useState('');
  const [addBranchSuccess, setAddBranchSuccess] = useState('');
  const [activeCustomerIdForBranch, setActiveCustomerIdForBranch] = useState<number | null>(null);

  // URL Context
  const [source, setSource] = useState('');
  const [contextCustomerId, setContextCustomerId] = useState('');

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (masterMenuRef.current && !masterMenuRef.current.contains(e.target as Node)) {
        setShowMasterMenu(false);
      }
      if (templateMenuRef.current && !templateMenuRef.current.contains(e.target as Node)) {
        setShowTemplateMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyCustomerIds.size > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirtyCustomerIds.size]);

  const fetchData = useCallback(async (branchOverride?: string) => {
    setLoading(true);
    setError('');
    try {
      const targetBranch = branchOverride ?? selectedSocietyBranchId;
      const empUrl =
        targetBranch && targetBranch !== 'all'
          ? `/api/EmployeeBankDetails?branchId=${encodeURIComponent(targetBranch)}`
          : '/api/EmployeeBankDetails';

      const [empRes, deptRes, branchRes, bankRes, socBranchRes] = await Promise.all([
        fetch(empUrl),
        fetch('/api/DepartmentMaster'),
        fetch('/api/BranchMaster'),
        fetch('/api/BankMasters'),
        fetch('/api/Branches'),
      ]);

      if (!empRes.ok) {
        const msg = await readErrorMessage(empRes, 'खातेदार बँक माहिती लोड करताना सर्व्हर त्रुटी आली.');
        throw new Error(msg);
      }

      const empData = await empRes.json();
      const deptData = deptRes.ok ? await deptRes.json() : [];
      const branchData = branchRes.ok ? await branchRes.json() : [];
      const bankData = bankRes.ok ? await bankRes.json() : [];
      const socBranchData = socBranchRes.ok ? await socBranchRes.json() : [];

      setSocietyBranches(
        Array.isArray(socBranchData)
          ? socBranchData.map((b: any) => ({
              branchID: b.branchID ?? b.BranchID ?? 0,
              branchName: b.branchName ?? b.BranchName ?? '',
            }))
          : []
      );

      const params = new URLSearchParams(window.location.search);
      const urlCustomerId = params.get('customerId');

      const normalizedEmpData: EmployeeBankDetail[] = (Array.isArray(empData) ? empData : []).map((item: any) => ({
        employeeBankDetailID: item.employeeBankDetailID ?? item.employeeBankDetailId ?? item.EmployeeBankDetailID,
        customerID: item.customerID ?? item.customerId ?? item.CustomerID ?? 0,
        cifNo: item.cifNo ?? item.CIFNo ?? '',
        legacyCustomerNo: item.legacyCustomerNo ?? item.LegacyCustomerNo ?? '',
        employerName: item.employerName ?? item.EmployerName ?? '',
        customerName: item.customerName ?? item.CustomerName ?? '',
        employeeID: item.employeeID ?? item.EmployeeID ?? '',
        departmentID: item.departmentID ?? item.departmentId ?? item.DepartmentID ?? undefined,
        joiningDate: item.joiningDate ?? item.JoiningDate ?? undefined,
        employeeStatus: item.employeeStatus ?? item.EmployeeStatus ?? 'Active',
        mobileNumber: item.mobileNumber ?? item.MobileNumber ?? '',
        bankName: item.bankName ?? item.BankName ?? '',
        ifscCode: item.ifscCode ?? item.IFSCCode ?? '',
        accountNumber: item.accountNumber ?? item.AccountNumber ?? '',
        accountType: item.accountType ?? item.AccountType ?? 'Savings',
        branchID: item.branchID ?? item.branchId ?? item.BranchID ?? undefined,
        customerBranchID: item.customerBranchID ?? item.CustomerBranchID ?? undefined,
      }));

      if (urlCustomerId && params.get('source') === '360dashboard') {
        setData(normalizedEmpData.filter((d) => d.customerID.toString() === urlCustomerId));
      } else {
        setData(normalizedEmpData);
      }

      setDirtyCustomerIds(new Set());
      setRowErrors({});

      setDepartments(
        (Array.isArray(deptData) ? deptData : []).map((d: any) => ({
          id: d.departmentID ?? d.departmentId ?? d.DepartmentID ?? d.id,
          name: d.departmentName ?? d.DepartmentName ?? d.name,
        }))
      );
      setBranches(
        (Array.isArray(branchData) ? branchData : []).map((b: any) => ({
          id: b.branchID ?? b.branchId ?? b.BranchID ?? b.id,
          name: b.branchName ?? b.BranchName ?? b.name,
        }))
      );

      const masterBanks: BankItem[] = (Array.isArray(bankData) ? bankData : []).map((b: any) => ({
        bankID: b.bankID ?? b.bankId ?? b.BankID ?? 0,
        bankName: (b.bankName ?? b.BankName ?? '').trim(),
      }));

      const existingBankNames = new Set(masterBanks.map((b) => b.bankName.toLowerCase()));
      normalizedEmpData.forEach((item) => {
        const name = (item.bankName || '').trim();
        if (name && !existingBankNames.has(name.toLowerCase())) {
          existingBankNames.add(name.toLowerCase());
          masterBanks.push({ bankID: -Math.floor(Math.random() * 100000), bankName: name });
        }
      });

      masterBanks.sort((a, b) => a.bankName.localeCompare(b.bankName));
      setBanks(masterBanks);
    } catch (err: any) {
      const msg = err?.message || 'डेटा लोड करताना त्रुटी आली. कृपया रीफ्रेश करा.';
      setError(msg);
      toast.error(msg);
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [selectedSocietyBranchId]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setSource(params.get('source') || '');
    setContextCustomerId(params.get('customerId') || '');
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, deptFilter, completionFilter, pageSize]);

  const openQuickAddBank = (customerId: number | null) => {
    setActiveCustomerIdForBank(customerId);
    setNewBankName('');
    setAddBankError('');
    setAddBankSuccess('');
    setShowAddBankModal(true);
  };

  const openQuickAddDept = (customerId: number | null) => {
    setActiveCustomerIdForDept(customerId);
    setNewDeptName('');
    setNewDeptCode('');
    setAddDeptError('');
    setAddDeptSuccess('');
    setShowAddDeptModal(true);
  };

  const openQuickAddBranch = (customerId: number | null) => {
    setActiveCustomerIdForBranch(customerId);
    setNewBranchName('');
    setNewBranchCode('');
    setAddBranchError('');
    setAddBranchSuccess('');
    setShowAddBranchModal(true);
  };

  const handleInputChange = (customerID: number, field: keyof EmployeeBankDetail, value: any) => {
    setData((prev) =>
      prev.map((item) => {
        if (item.customerID === customerID) {
          return { ...item, [field]: value };
        }
        return item;
      })
    );
    setDirtyCustomerIds((prev) => {
      const next = new Set(prev);
      next.add(customerID);
      return next;
    });
    setRowErrors((prev) => {
      if (!prev[customerID]) return prev;
      const next = { ...prev };
      delete next[customerID];
      return next;
    });
  };

  const handleAddBank = async () => {
    const trimmedName = newBankName.trim();
    if (!trimmedName) {
      setAddBankError('कृपया बँकेचे नाव प्रविष्ट करा.');
      return;
    }

    setAddingBank(true);
    setAddBankError('');
    setAddBankSuccess('');

    try {
      const response = await fetch('/api/BankMasters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bankName: trimmedName }),
      });

      if (!response.ok) {
        const msg = await readErrorMessage(response, 'बँक सेव्ह करताना त्रुटी आली.');
        setAddBankError(msg);
        toast.error(msg);
        return;
      }

      const savedBank = await response.json();
      const bankNameAdded = (savedBank.bankName ?? savedBank.BankName ?? trimmedName).trim();
      const newBankId = Number(savedBank.bankID ?? savedBank.bankId ?? savedBank.BankID ?? 0);

      if (newBankId <= 0) {
        setAddBankError('सर्व्हरकडून वैध बँक आयडी प्राप्त झाला नाही.');
        return;
      }

      setBanks((prev) => {
        if (prev.some((b) => b.bankName.toLowerCase() === bankNameAdded.toLowerCase())) {
          return prev;
        }
        return [...prev, { bankID: newBankId, bankName: bankNameAdded }].sort((a, b) =>
          a.bankName.localeCompare(b.bankName)
        );
      });

      if (activeCustomerIdForBank !== null) {
        handleInputChange(activeCustomerIdForBank, 'bankName', bankNameAdded);
        if (editingRow && editingRow.customerID === activeCustomerIdForBank) {
          setEditingRow((prev) => (prev ? { ...prev, bankName: bankNameAdded } : null));
        }
      }

      const successMsg = `'${bankNameAdded}' बँक यशस्वीरीत्या जोडली गेली!`;
      setAddBankSuccess(successMsg);
      toast.success(successMsg);
      setNewBankName('');
    } catch (err) {
      console.error('API call error when saving bank:', err);
      const msg = 'सर्व्हरशी संपर्क होऊ शकला नाही. कृपया नेटवर्क तपासा.';
      setAddBankError(msg);
      toast.error(msg);
    } finally {
      setAddingBank(false);
    }
  };

  const handleAddDept = async () => {
    const trimmedName = newDeptName.trim();
    if (!trimmedName) {
      setAddDeptError('कृपया विभागाचे नाव प्रविष्ट करा.');
      return;
    }

    setAddingDept(true);
    setAddDeptError('');
    setAddDeptSuccess('');

    try {
      const response = await fetch('/api/DepartmentMaster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          departmentName: trimmedName,
          departmentCode: newDeptCode.trim().toUpperCase(),
        }),
      });

      if (!response.ok) {
        const msg = await readErrorMessage(response, 'विभाग सेव्ह करताना त्रुटी आली.');
        setAddDeptError(msg);
        toast.error(msg);
        return;
      }

      const savedDept = await response.json();
      const deptNameAdded = (savedDept.departmentName ?? savedDept.DepartmentName ?? trimmedName).trim();
      const newDeptId = Number(savedDept.departmentID ?? savedDept.departmentId ?? savedDept.DepartmentID ?? 0);

      if (newDeptId <= 0) {
        setAddDeptError('सर्व्हरकडून वैध विभाग आयडी प्राप्त झाला नाही.');
        return;
      }

      setDepartments((prev) => {
        if (prev.some((d) => d.id === newDeptId || d.name.toLowerCase() === deptNameAdded.toLowerCase())) {
          return prev;
        }
        return [...prev, { id: newDeptId, name: deptNameAdded }].sort((a, b) => a.name.localeCompare(b.name));
      });

      if (activeCustomerIdForDept !== null) {
        handleInputChange(activeCustomerIdForDept, 'departmentID', newDeptId);
        if (editingRow && editingRow.customerID === activeCustomerIdForDept) {
          setEditingRow((prev) => (prev ? { ...prev, departmentID: newDeptId } : null));
        }
      }

      const successMsg = `'${deptNameAdded}' विभाग यशस्वीरीत्या जोडला गेला!`;
      setAddDeptSuccess(successMsg);
      toast.success(successMsg);
      setNewDeptName('');
      setNewDeptCode('');
    } catch (err) {
      console.error('API call error when saving department:', err);
      const msg = 'सर्व्हरशी संपर्क होऊ शकला नाही. कृपया नेटवर्क तपासा.';
      setAddDeptError(msg);
      toast.error(msg);
    } finally {
      setAddingDept(false);
    }
  };

  const handleAddBranch = async () => {
    const trimmedName = newBranchName.trim();
    if (!trimmedName) {
      setAddBranchError('कृपया कंपनी शाखेचे नाव प्रविष्ट करा.');
      return;
    }

    setAddingBranch(true);
    setAddBranchError('');
    setAddBranchSuccess('');

    const autoCode = newBranchCode.trim().toUpperCase() || `BR${Date.now().toString().slice(-4)}`;

    try {
      const response = await fetch('/api/BranchMaster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branchName: trimmedName,
          branchCode: autoCode,
          branchType: 'Branch',
          status: true,
        }),
      });

      if (!response.ok) {
        const msg = await readErrorMessage(response, 'कंपनी शाखा सेव्ह करताना त्रुटी आली.');
        setAddBranchError(msg);
        toast.error(msg);
        return;
      }

      const savedBranch = await response.json();
      const branchNameAdded = (savedBranch.branchName ?? savedBranch.BranchName ?? trimmedName).trim();
      const newBranchId = Number(savedBranch.branchID ?? savedBranch.branchId ?? savedBranch.BranchID ?? 0);

      if (newBranchId <= 0) {
        setAddBranchError('सर्व्हरकडून वैध शाखा आयडी प्राप्त झाला नाही.');
        return;
      }

      setBranches((prev) => {
        if (prev.some((b) => b.id === newBranchId || b.name.toLowerCase() === branchNameAdded.toLowerCase())) {
          return prev;
        }
        return [...prev, { id: newBranchId, name: branchNameAdded }].sort((a, b) => a.name.localeCompare(b.name));
      });

      if (activeCustomerIdForBranch !== null) {
        handleInputChange(activeCustomerIdForBranch, 'branchID', newBranchId);
        if (editingRow && editingRow.customerID === activeCustomerIdForBranch) {
          setEditingRow((prev) => (prev ? { ...prev, branchID: newBranchId } : null));
        }
      }

      const successMsg = `'${branchNameAdded}' शाखा यशस्वीरीत्या जोडली गेली!`;
      setAddBranchSuccess(successMsg);
      toast.success(successMsg);
      setNewBranchName('');
      setNewBranchCode('');
    } catch (err) {
      console.error('API call error when saving branch:', err);
      const msg = 'सर्व्हरशी संपर्क होऊ शकला नाही. कृपया नेटवर्क तपासा.';
      setAddBranchError(msg);
      toast.error(msg);
    } finally {
      setAddingBranch(false);
    }
  };

  const filteredData = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.filter((item) => {
      if (statusFilter !== 'all' && item.employeeStatus !== statusFilter) {
        return false;
      }
      if (deptFilter !== 'all' && String(item.departmentID ?? '') !== deptFilter) {
        return false;
      }
      if (completionFilter !== 'all' && getRowCompletionStatus(item) !== completionFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (item.customerName && item.customerName.toLowerCase().includes(q)) ||
        (item.cifNo && item.cifNo.toLowerCase().includes(q)) ||
        (item.legacyCustomerNo && item.legacyCustomerNo.toLowerCase().includes(q)) ||
        (item.employeeID && item.employeeID.toLowerCase().includes(q)) ||
        (item.bankName && item.bankName.toLowerCase().includes(q)) ||
        (item.ifscCode && item.ifscCode.toLowerCase().includes(q)) ||
        (item.accountNumber && item.accountNumber.toLowerCase().includes(q)) ||
        (item.mobileNumber && item.mobileNumber.toLowerCase().includes(q))
      );
    });
  }, [data, searchQuery, statusFilter, deptFilter, completionFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredData.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedData = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredData.slice(start, start + pageSize);
  }, [filteredData, safePage, pageSize]);

  const handleSaveAll = async () => {
    setError('');
    if (dirtyCustomerIds.size === 0) {
      toast('सेव्ह करण्यासाठी कोणत्याही नोंदीत बदल केलेला नाही.');
      return;
    }

    const { errorsByCustomer, summaryMessage } = validateRowsForSave(data, dirtyCustomerIds);
    if (Object.keys(errorsByCustomer).length > 0) {
      setRowErrors(errorsByCustomer);
      setError(summaryMessage);
      toast.error(summaryMessage);

      const firstInvalidCustId = Number(Object.keys(errorsByCustomer)[0]);
      const idx = filteredData.findIndex((r) => r.customerID === firstInvalidCustId);
      if (idx >= 0) {
        setCurrentPage(Math.floor(idx / pageSize) + 1);
      }
      return;
    }

    const dirtyRows = data.filter((row) => dirtyCustomerIds.has(row.customerID));

    setSaving(true);
    try {
      const response = await fetch('/api/EmployeeBankDetails/bulk-upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dirtyRows),
      });

      if (!response.ok) {
        const errMsg = await readErrorMessage(response, 'माहिती सेव्ह करताना त्रुटी आली.');
        setError(errMsg);
        toast.error(errMsg);
        return;
      }

      const resJson = await response.json().catch(() => null);
      const okMsg = resJson?.message || 'खातेदार व कर्मचारी बँक माहिती यशस्वीरित्या सेव्ह झाली!';
      toast.success(okMsg);
      setDirtyCustomerIds(new Set());
      setRowErrors({});
      await fetchData();
    } catch (err) {
      console.error(err);
      const msg = 'माहिती सेव्ह करताना त्रुटी आली. कृपया सर्व्हर कनेक्शन तपासा.';
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  // Single-Customer Detail Modal Save (supports partial entry + clean server sync)
  const handleSaveSingleModalRow = async () => {
    if (!editingRow) return;
    const simulatedAll = data.map((r) => (r.customerID === editingRow.customerID ? editingRow : r));
    const singleDirty = new Set<number>([editingRow.customerID]);
    const { errorsByCustomer, summaryMessage } = validateRowsForSave(simulatedAll, singleDirty);
    if (Object.keys(errorsByCustomer).length > 0) {
      toast.error(summaryMessage);
      return;
    }

    setSavingSingleRow(true);
    try {
      const response = await fetch('/api/EmployeeBankDetails/bulk-upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([editingRow]),
      });

      if (!response.ok) {
        const errMsg = await readErrorMessage(response, 'माहिती सेव्ह करताना त्रुटी आली.');
        toast.error(errMsg);
        return;
      }

      toast.success(`${editingRow.customerName} यांची बँक व कर्मचारी माहिती सेव्ह झाली!`);
      setEditingRow(null);
      await fetchData();
    } catch {
      toast.error('माहिती सेव्ह करताना त्रुटी आली.');
    } finally {
      setSavingSingleRow(false);
    }
  };

  const buildExcelRowsFromData = (rowsList: EmployeeBankDetail[]) => {
    const deptMap = new Map(departments.map((d) => [d.id, d.name]));
    const branchMap = new Map(branches.map((b) => [b.id, b.name]));
    return rowsList.map((r, i) => ({
      'अ.क्र.': i + 1,
      'CIF क्र.': r.cifNo || `CIF${String(r.customerID).padStart(6, '0')}`,
      'जुना क्र.': r.legacyCustomerNo || '',
      'खातेदाराचे नाव': r.customerName,
      'मोबाईल क्र.': r.mobileNumber || '',
      'कर्मचारी आयडी': r.employeeID || '',
      'विभाग': r.departmentID ? deptMap.get(r.departmentID) || '' : '',
      'रुजू तारीख': r.joiningDate ? r.joiningDate.split('T')[0] : '',
      'पद स्थिती': r.employeeStatus || 'Active',
      'बँकेचे नाव': r.bankName || '',
      'IFSC कोड': r.ifscCode || '',
      'खाते क्रमांक': r.accountNumber || '',
      'खात्याचा प्रकार': r.accountType || 'Savings',
      'कंपनी शाखा': r.branchID ? branchMap.get(r.branchID) || '' : '',
    }));
  };

  const handleExportExcel = () => {
    if (filteredData.length === 0) {
      toast.error('निर्यात (Export) करण्यासाठी डेटा उपलब्ध नाही.');
      return;
    }
    const rows = buildExcelRowsFromData(filteredData);
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'EmployeeBankDetails');
    XLSX.writeFile(wb, `Khatedar_Bank_Details_${new Date().toISOString().slice(0, 10)}.xlsx`);
    toast.success('Excel फाईल डाउनलोड झाली!');
  };

  const handleDownloadTemplate = (mode: 'blank' | 'prefilled') => {
    setShowTemplateMenu(false);
    const rows =
      mode === 'prefilled' && filteredData.length > 0
        ? buildExcelRowsFromData(filteredData)
        : [
            {
              'अ.क्र.': 1,
              'CIF क्र.': 'CIF000001',
              'जुना क्र.': '101',
              'खातेदाराचे नाव': 'उदा. रमेश पाटील',
              'मोबाईल क्र.': '9876543210',
              'कर्मचारी आयडी': 'EMP001',
              'विभाग': 'कायम',
              'रुजू तारीख': '2024-04-01',
              'पद स्थिती': 'Active',
              'बँकेचे नाव': 'स्टेट बँक ऑफ इंडिया',
              'IFSC कोड': 'SBIN0001234',
              'खाते क्रमांक': '123456789012',
              'खात्याचा प्रकार': 'Savings',
              'कंपनी शाखा': 'मुख्य कार्यालय',
            },
          ];

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 7 },
      { wch: 14 },
      { wch: 10 },
      { wch: 26 },
      { wch: 14 },
      { wch: 14 },
      { wch: 16 },
      { wch: 13 },
      { wch: 11 },
      { wch: 24 },
      { wch: 14 },
      { wch: 20 },
      { wch: 12 },
      { wch: 18 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BankImportTemplate');
    const fileLabel = mode === 'prefilled' ? 'PreFilled_Template' : 'Blank_Template';
    XLSX.writeFile(wb, `Khatedar_Bank_${fileLabel}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    toast.success(
      mode === 'prefilled'
        ? `${rows.length} खातेदारांची Pre-Filled नमुना Excel डाउनलोड झाली!`
        : 'कोरा नमुना Excel डाउनलोड झाला!'
    );
  };

  // Match header helper (supports Marathi + English column variations)
  const pickCell = (obj: Record<string, any>, aliases: string[]): any => {
    const keys = Object.keys(obj);
    for (const alias of aliases) {
      const normAlias = alias.toLowerCase().replace(/[\s._\-\(\)]/g, '');
      const foundKey = keys.find((k) => k.toLowerCase().replace(/[\s._\-\(\)]/g, '') === normAlias);
      if (foundKey !== undefined && obj[foundKey] !== undefined && obj[foundKey] !== null && String(obj[foundKey]).trim() !== '') {
        return obj[foundKey];
      }
    }
    return '';
  };

  const handleExcelFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    setImportResult(null);

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', raw: false });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        toast.error('Excel फाईलमध्ये कोणतीही शीट आढळली नाही.');
        return;
      }
      const ws = wb.Sheets[firstSheet];
      const jsonRows: Record<string, any>[] = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });

      if (jsonRows.length === 0) {
        toast.error('Excel शीटमध्ये कोणताही डेटा आढळला नाही.');
        return;
      }

      // Build fast client-side lookup maps against loaded customers
      const byCif = new Map<string, EmployeeBankDetail>();
      const byLegacy = new Map<string, EmployeeBankDetail>();
      const byMobile = new Map<string, EmployeeBankDetail[]>();
      const byName = new Map<string, EmployeeBankDetail[]>();
      data.forEach((c) => {
        if (c.cifNo) byCif.set(c.cifNo.trim().toLowerCase(), c);
        if (c.legacyCustomerNo) byLegacy.set(c.legacyCustomerNo.trim().toLowerCase(), c);
        if (c.mobileNumber) {
          const m = c.mobileNumber.trim();
          byMobile.set(m, [...(byMobile.get(m) || []), c]);
        }
        if (c.customerName) {
          const nm = c.customerName.trim().toLowerCase();
          byName.set(nm, [...(byName.get(nm) || []), c]);
        }
      });

      const parsed: ParsedExcelRow[] = jsonRows.map((raw, idx) => {
        const rowNumber = idx + 2; // Excel row number (header = 1)
        const cifNo = cleanExcelCell(pickCell(raw, ['CIF क्र.', 'CIF क्र', 'CIFNo', 'CIF', 'CIF Number', 'सीआयएफ']));
        const legacyCustomerNo = cleanExcelCell(pickCell(raw, ['जुना क्र.', 'जुना क्र', 'LegacyCustomerNo', 'LegacyNo', 'OldNo']));
        const customerName = cleanExcelCell(pickCell(raw, ['खातेदाराचे नाव', 'खातेदार नाव', 'CustomerName', 'Name', 'नाव']));
        const mobileNumber = cleanExcelCell(pickCell(raw, ['मोबाईल क्र.', 'मोबाईल क्र', 'मोबाईल', 'MobileNumber', 'MobileNo', 'Mobile'])).replace(/\s+/g, '');
        const employeeID = cleanExcelCell(pickCell(raw, ['कर्मचारी आयडी', 'Emp ID', 'EmpCode', 'EmployeeID', 'EmployeeCode']));
        const departmentName = cleanExcelCell(pickCell(raw, ['विभाग', 'Department', 'DepartmentName']));
        const joiningDate = normalizeExcelDate(pickCell(raw, ['रुजू तारीख', 'रुजू दि.', 'JoiningDate', 'JoinDate']));
        const employeeStatus = cleanExcelCell(pickCell(raw, ['पद स्थिती', 'EmployeeStatus', 'Status']));
        const bankName = cleanExcelCell(pickCell(raw, ['बँकेचे नाव', 'वैयक्तिक बँकेचे नाव', 'बँक नाव', 'BankName', 'Bank']));
        const ifscCode = cleanExcelCell(pickCell(raw, ['IFSC कोड', 'IFSCCode', 'IFSC'])).toUpperCase().replace(/\s+/g, '');
        const accountNumber = cleanExcelCell(pickCell(raw, ['खाते क्रमांक', 'बँक खाते क्रमांक', 'AccountNumber', 'AccountNo', 'AccNo'])).replace(/\s+/g, '');
        const accountType = cleanExcelCell(pickCell(raw, ['खात्याचा प्रकार', 'खाते प्रकार', 'AccountType']));
        const branchName = cleanExcelCell(pickCell(raw, ['कंपनी शाखा', 'शाखा', 'BranchName', 'Branch']));

        let matched: EmployeeBankDetail | undefined;
        if (cifNo) matched = byCif.get(cifNo.toLowerCase());
        if (!matched && legacyCustomerNo) matched = byLegacy.get(legacyCustomerNo.toLowerCase());
        if (!matched && mobileNumber) {
          const list = byMobile.get(mobileNumber);
          if (list && list.length === 1) matched = list[0];
        }
        if (!matched && customerName) {
          const list = byName.get(customerName.toLowerCase());
          if (list && list.length === 1) matched = list[0];
        }

        let status: 'ready' | 'partial' | 'error' = 'ready';
        let message = 'इम्पोर्टसाठी तयार';

        if (!matched) {
          status = 'error';
          message = 'खातेदार सापडला नाही (वैध CIF क्र. किंवा युनिक मोबाईल/नाव तपासा)';
        } else if (ifscCode && !IFSC_REGEX.test(ifscCode)) {
          status = 'error';
          message = `अवैध IFSC कोड '${ifscCode}' (मानक ११ अक्षरे उदा. SBIN0001234)`;
        } else if (accountNumber && !ACCOUNT_NO_REGEX.test(accountNumber)) {
          status = 'error';
          message = `अवैध खाते क्रमांक '${accountNumber}' (६ ते २४ अंक/अक्षरे असावीत)`;
        } else if (!bankName && !ifscCode && !accountNumber && !employeeID && !departmentName && !branchName && !joiningDate && !mobileNumber) {
          status = 'error';
          message = 'कोणतीही नवीन माहिती भरलेली नाही';
        } else if (!(bankName && ifscCode && accountNumber)) {
          status = 'partial';
          message = 'आंशिक माहिती — फक्त भरलेले कॉलम्स सेव्ह होतील';
        }

        return {
          rowNumber,
          matchedCustomerID: matched?.customerID,
          matchedCustomerName: matched?.customerName,
          cifNo: cifNo || matched?.cifNo || '',
          legacyCustomerNo,
          customerName: customerName || matched?.customerName || '',
          mobileNumber,
          employeeID,
          departmentName,
          joiningDate,
          employeeStatus,
          bankName,
          ifscCode,
          accountNumber,
          accountType,
          branchName,
          status,
          message,
        };
      });

      setParsedImportRows(parsed);
      setShowImportModal(true);
    } catch (err) {
      console.error('Excel parse error', err);
      toast.error('Excel फाईल वाचताना त्रुटी आली. कृपया वैध .xlsx / .xls / .csv फाईल निवडा.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmExcelImport = async () => {
    const validRows = parsedImportRows.filter((r) => r.status !== 'error');
    if (validRows.length === 0) {
      toast.error('इम्पोर्ट करण्यासाठी एकही वैध नोंद नाही.');
      return;
    }

    setImportingExcel(true);
    try {
      const payload = {
        mergeOnlyNonEmpty,
        autoCreateMasters,
        rows: validRows.map((r) => ({
          rowNumber: r.rowNumber,
          customerID: r.matchedCustomerID ?? null,
          cifNo: r.cifNo || null,
          legacyCustomerNo: r.legacyCustomerNo || null,
          customerName: r.customerName || null,
          mobileNumber: r.mobileNumber || null,
          employeeID: r.employeeID || null,
          departmentName: r.departmentName || null,
          joiningDate: r.joiningDate || null,
          employeeStatus: r.employeeStatus || null,
          bankName: r.bankName || null,
          ifscCode: r.ifscCode || null,
          accountNumber: r.accountNumber || null,
          accountType: r.accountType || null,
          branchName: r.branchName || null,
        })),
      };

      const res = await fetch('/api/EmployeeBankDetails/excel-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Excel इम्पोर्ट करताना सर्व्हर त्रुटी आली.');
        toast.error(msg);
        return;
      }

      const result = await res.json();
      setImportResult(result);
      toast.success(result.message || 'Excel इम्पोर्ट यशस्वी!');
      await fetchData();
    } catch (err) {
      console.error('Excel import error', err);
      toast.error('सर्व्हरशी संपर्क होऊ शकला नाही.');
    } finally {
      setImportingExcel(false);
    }
  };

  const handleDownloadErrorRows = () => {
    const clientErrors = parsedImportRows
      .filter((r) => r.status === 'error')
      .map((r) => ({
        'ओळ क्र.': r.rowNumber,
        'CIF क्र.': r.cifNo,
        'खातेदाराचे नाव': r.customerName,
        'मोबाईल क्र.': r.mobileNumber,
        'बँकेचे नाव': r.bankName,
        'IFSC कोड': r.ifscCode,
        'खाते क्रमांक': r.accountNumber,
        'त्रुटी कारण': r.message,
      }));
    const serverErrors = (importResult?.rowErrors || []).map((r) => ({
      'ओळ क्र.': r.rowNumber,
      'CIF क्र.': r.cifNo || '',
      'खातेदाराचे नाव': r.customerName || '',
      'मोबाईल क्र.': '',
      'बँकेचे नाव': '',
      'IFSC कोड': '',
      'खाते क्रमांक': '',
      'त्रुटी कारण': r.error,
    }));
    const combined = [...clientErrors, ...serverErrors];
    if (combined.length === 0) return;

    const ws = XLSX.utils.json_to_sheet(combined);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'ImportErrors');
    XLSX.writeFile(wb, `Bank_Import_Errors_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleSocietyBranchChange = (newBranchId: string) => {
    if (dirtyCustomerIds.size > 0) {
      const proceed = window.confirm('काही नोंदींमध्ये न सेव्ह केलेले बदल आहेत. शाखा बदलल्यास ते बदल रद्द होतील. पुढे जायचे का?');
      if (!proceed) return;
    }
    setSelectedSocietyBranchId(newBranchId);
    fetchData(newBranchId);
  };

  const navigateBack = () => {
    if (dirtyCustomerIds.size > 0) {
      const proceed = window.confirm('काही नोंदींमध्ये न सेव्ह केलेले बदल आहेत. सेव्ह न करता बाहेर पडायचे का?');
      if (!proceed) return;
    }
    if (onNavigate) {
      onNavigate('customer-360', { customerId: contextCustomerId });
    }
  };

  const statusCounts = useMemo(() => {
    let complete = 0;
    let partial = 0;
    let pending = 0;
    for (const r of data) {
      const st = getRowCompletionStatus(r);
      if (st === 'complete') complete++;
      else if (st === 'partial') partial++;
      else pending++;
    }
    return { complete, partial, pending };
  }, [data]);

  const deptNameMap = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
  const totalCols = viewMode === 'BANK_COMPACT' ? 9 : 14;

  const importSummary = useMemo(() => {
    let ready = 0;
    let partial = 0;
    let errorCount = 0;
    for (const r of parsedImportRows) {
      if (r.status === 'ready') ready++;
      else if (r.status === 'partial') partial++;
      else errorCount++;
    }
    return { total: parsedImportRows.length, ready, partial, errorCount };
  }, [parsedImportRows]);

  // Crisp single-line 22px inputs inside 28px table rows
  const cellInputBase =
    'h-[22px] px-1 rounded text-[11px] leading-none bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-amber-300 focus:border-[#B44814] focus:outline-none transition-colors';
  const cellSelectBase =
    'h-[22px] px-0.5 rounded text-[11px] leading-none bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-amber-300 focus:border-[#B44814] focus:outline-none transition-colors cursor-pointer';

  return (
    <div className="h-[calc(100vh-3.15rem)] flex flex-col gap-1.5 p-1.5 cbs-page-canvas overflow-hidden font-sans">
      {/* Hidden File Input for Excel Import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        onChange={handleExcelFileSelected}
        className="hidden"
      />

      {/* TOP COMPACT 2-STRIP PASTEL HEADER & FILTER BAR */}
      <div className="shrink-0 cbs-top-banner rounded-xl px-2.5 py-1.5 space-y-1.5">
        {/* Strip 1: Title + Counts + Master Quick-Add + Excel Template/Import/Export + Save */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-amber-200/70 pb-1">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {source === '360dashboard' && (
              <button
                type="button"
                onClick={navigateBack}
                className="h-6 px-2 rounded border border-amber-300 bg-white/80 hover:bg-amber-50 text-[#7C2418] text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                title="360 डॅशबोर्डवर परत जा"
              >
                <Home size={11} />
                <ChevronLeft size={12} />
                <span>360 डॅशबोर्ड</span>
              </button>
            )}

            <div className="w-6 h-6 rounded-md cbs-btn-primary text-amber-50 flex items-center justify-center shrink-0">
              <Landmark size={13} />
            </div>

            <h1 className="text-xs sm:text-sm font-black text-[#4A1410] leading-tight truncate">
              खातेदार व कर्मचारी बँक तपशील
            </h1>

            <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800">
              पूर्ण: {statusCounts.complete}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-[10px] font-bold text-amber-800">
              आंशिक: {statusCounts.partial}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-white/90 border border-amber-200 text-[10px] font-bold text-[#6E493C]">
              बाकी: {statusCounts.pending}
            </span>

            {dirtyCustomerIds.size > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-orange-100 border border-orange-300 text-[10px] font-extrabold text-[#9A3412]">
                ● {dirtyCustomerIds.size} बदल बाकी
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            {/* + मास्टर जोडा Dropdown */}
            <div className="relative" ref={masterMenuRef}>
              <button
                type="button"
                onClick={() => setShowMasterMenu((v) => !v)}
                className="h-7 px-2 rounded-md border border-amber-300 bg-white hover:bg-amber-50 text-[#4A1410] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus size={12} className="text-[#9A3412]" />
                <span>मास्टर जोडा</span>
                <ChevronDown size={11} className="text-[#9A6852]" />
              </button>

              {showMasterMenu && (
                <div className="absolute right-0 mt-1 w-48 bg-white rounded-lg shadow-xl border border-amber-200 py-1 z-30 text-xs font-semibold text-[#4A1410]">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMasterMenu(false);
                      openQuickAddBank(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-amber-50 hover:text-[#9A3412] flex items-center gap-2 cursor-pointer"
                  >
                    <Plus size={13} className="text-[#9A3412]" />
                    <span>नवीन बँक जोडा</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMasterMenu(false);
                      openQuickAddDept(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-amber-50 hover:text-[#9A3412] flex items-center gap-2 cursor-pointer"
                  >
                    <Plus size={13} className="text-[#9A3412]" />
                    <span>नवीन विभाग जोडा</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMasterMenu(false);
                      openQuickAddBranch(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-amber-50 hover:text-[#9A3412] flex items-center gap-2 cursor-pointer"
                  >
                    <Plus size={13} className="text-[#9A3412]" />
                    <span>नवीन कंपनी शाखा जोडा</span>
                  </button>
                </div>
              )}
            </div>

            {/* Excel Template Dropdown */}
            <div className="relative" ref={templateMenuRef}>
              <button
                type="button"
                onClick={() => setShowTemplateMenu((v) => !v)}
                className="h-7 px-2 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[#7C2418] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                title="Excel इम्पोर्टसाठी नमुना डाउनलोड करा"
              >
                <Download size={12} />
                <span>नमुना Excel</span>
                <ChevronDown size={11} />
              </button>

              {showTemplateMenu && (
                <div className="absolute right-0 mt-1 w-60 bg-white rounded-lg shadow-xl border border-amber-200 py-1 z-30 text-xs font-semibold text-[#4A1410]">
                  <button
                    type="button"
                    onClick={() => handleDownloadTemplate('prefilled')}
                    className="w-full px-3 py-2 text-left hover:bg-amber-50 flex flex-col gap-0.5 cursor-pointer border-b border-amber-100"
                  >
                    <span className="font-bold text-[#7C2418] flex items-center gap-1.5">
                      <FileSpreadsheet size={13} /> विद्यमान खातेदारांसह नमुना
                    </span>
                    <span className="text-[10px] text-[#7C4A3A]">सर्व CIF व नावे भरलेली — फक्त बँक माहिती भरून अपलोड करा</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadTemplate('blank')}
                    className="w-full px-3 py-2 text-left hover:bg-amber-50 flex flex-col gap-0.5 cursor-pointer"
                  >
                    <span className="font-bold text-[#4A1410] flex items-center gap-1.5">
                      <Download size={13} /> कोरा नमुना (Blank Template)
                    </span>
                    <span className="text-[10px] text-[#7C4A3A]">फक्त हेडर्स व १ उदाहरण नोंदीसह</span>
                  </button>
                </div>
              )}
            </div>

            {/* Excel Import Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={loading}
              className="h-7 px-2.5 rounded-md border border-orange-300 bg-orange-50 hover:bg-orange-100 text-[#9A3412] text-[11px] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="Excel (.xlsx / .xls / .csv) मधून बँक व कर्मचारी माहिती इम्पोर्ट करा"
            >
              <Upload size={12} />
              <span>Excel Import</span>
            </button>

            {/* Excel Export Button */}
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={loading || filteredData.length === 0}
              className="h-7 px-2 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="सध्याची यादी Excel मध्ये डाउनलोड करा"
            >
              <FileSpreadsheet size={12} />
              <span>Export</span>
            </button>

            <button
              type="button"
              onClick={() => fetchData()}
              disabled={loading}
              title="ताजे करा (Refresh)"
              className="h-7 px-2 rounded-md border border-amber-300 bg-white hover:bg-amber-50 text-[#7C2418] text-[11px] font-bold flex items-center cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            </button>

            {onClose && <CbsFormCloseButton onClose={onClose} variant="light" className="w-7 h-7 rounded-md" />}

            <button
              type="button"
              onClick={handleSaveAll}
              disabled={saving || loading || dirtyCustomerIds.size === 0}
              className="h-7 px-3 rounded-md cbs-btn-primary text-white text-[11px] font-extrabold flex items-center gap-1 disabled:opacity-50 cursor-pointer"
            >
              {saving ? (
                <>
                  <RefreshCw size={12} className="animate-spin" />
                  <span>सेव्ह...</span>
                </>
              ) : (
                <>
                  <Save size={12} />
                  <span>सेव्ह करा {dirtyCustomerIds.size > 0 ? `(${dirtyCustomerIds.size})` : ''}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Strip 2: Search + View Toggle + Filters */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
            <div className="relative w-56 sm:w-64">
              <Search size={12} className="text-[#9A6852] absolute left-2 top-2 pointer-events-none" />
              <input
                type="text"
                placeholder="शोधा: नाव, CIF, जुना क्र., मोबाईल, बँक..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-7 w-full border border-amber-300 pl-7 pr-6 rounded-md bg-white focus:outline-none focus:border-[#B44814] text-[11px] font-semibold text-[#4A1410]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-1.5 top-1.5 text-[#9A6852] hover:text-[#4A1410] cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {/* View Toggle */}
            <div className="flex items-center bg-white/80 p-0.5 rounded-md border border-amber-200 h-7">
              <button
                type="button"
                onClick={() => setViewMode('ALL_COLUMNS')}
                className={`h-6 px-2 rounded text-[10.5px] font-extrabold cursor-pointer transition-colors ${
                  viewMode === 'ALL_COLUMNS'
                    ? 'cbs-btn-primary text-white shadow-2xs'
                    : 'text-[#6E493C] hover:bg-amber-50'
                }`}
              >
                सर्व रकाने (१४)
              </button>
              <button
                type="button"
                onClick={() => setViewMode('BANK_COMPACT')}
                className={`h-6 px-2 rounded text-[10.5px] font-extrabold cursor-pointer transition-colors ${
                  viewMode === 'BANK_COMPACT'
                    ? 'cbs-btn-primary text-white shadow-2xs'
                    : 'text-[#6E493C] hover:bg-amber-50'
                }`}
              >
                फक्त बँक (९)
              </button>
            </div>

            {/* Society Branch Filter (HO) */}
            {isHoAdmin && societyBranches.length > 0 && (
              <div className="flex items-center gap-1 bg-white border border-amber-300 rounded-md px-1.5 h-7">
                <Building2 size={12} className="text-[#9A3412] shrink-0" />
                <select
                  value={selectedSocietyBranchId}
                  onChange={(e) => handleSocietyBranchChange(e.target.value)}
                  className="bg-transparent text-[11px] font-bold text-[#4A1410] focus:outline-none"
                  title="पतसंस्था शाखा निवडा"
                >
                  <option value="all">सर्व शाखा</option>
                  {societyBranches.map((sb) => (
                    <option key={sb.branchID} value={String(sb.branchID)}>
                      {sb.branchName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* 3-State Bank Completion Filter */}
            <select
              value={completionFilter}
              onChange={(e) => setCompletionFilter(e.target.value as 'all' | 'complete' | 'partial' | 'pending')}
              className="h-7 border border-amber-300 rounded-md px-2 text-[11px] bg-white focus:outline-none focus:border-[#B44814] font-semibold text-[#4A1410]"
            >
              <option value="all">सर्व स्थिती ({data.length})</option>
              <option value="complete">✓ पूर्ण ({statusCounts.complete})</option>
              <option value="partial">◐ आंशिक ({statusCounts.partial})</option>
              <option value="pending">○ बाकी ({statusCounts.pending})</option>
            </select>

            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="h-7 border border-amber-300 rounded-md px-2 text-[11px] bg-white focus:outline-none focus:border-[#B44814] font-semibold text-[#4A1410]"
            >
              <option value="all">सर्व विभाग</option>
              {departments.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-7 border border-amber-300 rounded-md px-2 text-[11px] bg-white focus:outline-none focus:border-[#B44814] font-semibold text-[#4A1410]"
            >
              <option value="all">सर्व पद स्थिती</option>
              <option value="Active">सक्रिय</option>
              <option value="Retired">निवृत्त</option>
              <option value="Resigned">राजीनामा</option>
              <option value="Transferred">बदली</option>
              <option value="Suspended">निलंबित</option>
            </select>
          </div>

          <div className="text-[10.5px] text-[#6E493C] font-semibold whitespace-nowrap hidden xl:block">
            टीप: जेवढी माहिती उपलब्ध तेवढीच भरून सेव्ह करता येते • कोणत्याही ओळीवर डबल-क्लिक करून पूर्ण फॉर्म उघडा
          </div>
        </div>

        {error && (
          <div className="bg-rose-50 border border-rose-300 text-rose-800 px-2.5 py-1 rounded text-[11px] font-bold flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 truncate">
              <AlertCircle size={13} className="text-rose-600 shrink-0" />
              <span className="truncate">{error}</span>
            </div>
            <button type="button" onClick={() => setError('')} className="text-rose-500 hover:text-rose-700 cursor-pointer">
              <X size={13} />
            </button>
          </div>
        )}
      </div>

      {/* CENTER FULL-HEIGHT ULTRA-COMPACT 28px SINGLE-LINE STICKY GRID */}
      <div className="flex-1 min-h-0 bg-white border border-amber-200/90 rounded-xl shadow-xs flex flex-col overflow-hidden">
        {loading ? (
          <div className="flex-1 flex items-center justify-center gap-2 text-[#7C4A3A] text-xs font-bold">
            <RefreshCw size={16} className="animate-spin text-[#9A3412]" />
            <span>खातेदार बँक माहिती लोड होत आहे...</span>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-auto custom-scrollbar">
              <table className="w-full border-collapse text-left text-[11px] leading-tight">
                <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 z-20 text-[10.5px] font-bold select-none">
                  <tr className="h-[28px]">
                    <th className="sticky left-0 z-30 bg-[#5A1A14] w-[36px] min-w-[36px] px-1.5 text-center border-r border-amber-400/25 whitespace-nowrap">
                      अ.क्र.
                    </th>
                    <th className="sticky left-[36px] z-30 bg-[#5A1A14] w-[86px] min-w-[86px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                      CIF क्र.
                    </th>
                    <th className="sticky left-[122px] z-30 bg-[#5A1A14] w-[170px] min-w-[170px] px-2 border-r border-amber-300/40 whitespace-nowrap shadow-[2px_0_4px_-2px_rgba(0,0,0,0.3)]">
                      खातेदाराचे नाव
                    </th>
                    <th className="w-[96px] min-w-[96px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                      मोबाईल क्र.
                    </th>

                    {viewMode === 'ALL_COLUMNS' && (
                      <>
                        <th className="w-[82px] min-w-[82px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                          Emp ID
                        </th>
                        <th className="w-[105px] min-w-[105px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                          विभाग
                        </th>
                      </>
                    )}

                    <th className="w-[150px] min-w-[150px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                      बँकेचे नाव
                    </th>
                    <th className="w-[100px] min-w-[100px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                      IFSC कोड
                    </th>
                    <th className="w-[126px] min-w-[126px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                      खाते क्रमांक
                    </th>
                    <th className="w-[74px] min-w-[74px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                      प्रकार
                    </th>

                    {viewMode === 'ALL_COLUMNS' && (
                      <>
                        <th className="w-[105px] min-w-[105px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                          कंपनी शाखा
                        </th>
                        <th className="w-[104px] min-w-[104px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                          रुजू दि.
                        </th>
                        <th className="w-[78px] min-w-[78px] px-1.5 border-r border-amber-400/25 whitespace-nowrap">
                          पद स्थिती
                        </th>
                      </>
                    )}

                    <th className="sticky right-0 z-30 bg-[#5A1A14] w-[108px] min-w-[108px] px-1.5 text-center border-l border-amber-300/40 whitespace-nowrap shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.3)]">
                      स्थिती / एडिट
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {paginatedData.length === 0 ? (
                    <tr>
                      <td colSpan={totalCols} className="py-12 text-center text-[#9A6852] font-semibold">
                        कोणतीही खातेदार / कर्मचारी नोंद सापडली नाही.
                      </td>
                    </tr>
                  ) : (
                    paginatedData.map((row, idx) => {
                      const serialNo = (safePage - 1) * pageSize + idx + 1;
                      const isDirty = dirtyCustomerIds.has(row.customerID);
                      const rowError = rowErrors[row.customerID];
                      const compStatus = getRowCompletionStatus(row);
                      const deptTitle = row.departmentID ? deptNameMap.get(row.departmentID) : '';

                      const rowBg = rowError
                        ? 'bg-rose-50'
                        : isDirty
                        ? 'bg-amber-50'
                        : idx % 2 === 0
                        ? 'bg-white'
                        : 'bg-[#FFFBF7]';

                      return (
                        <tr
                          key={row.customerID || row.cifNo}
                          onDoubleClick={() => setEditingRow({ ...row })}
                          title={rowError ? `त्रुटी: ${rowError}` : 'पूर्ण फॉर्म उघडण्यासाठी डबल-क्लिक करा'}
                          className={`h-[28px] transition-colors whitespace-nowrap group ${rowBg} hover:bg-amber-50/90`}
                        >
                          {/* Sticky Left 1: Sr No */}
                          <td
                            className={`sticky left-0 z-10 ${rowBg} group-hover:bg-amber-50/95 px-1.5 py-0.5 text-center font-mono text-[10px] text-[#7C4A3A] font-semibold border-r border-amber-100 align-middle`}
                          >
                            {serialNo}
                          </td>

                          {/* Sticky Left 2: CIF No */}
                          <td
                            className={`sticky left-[36px] z-10 ${rowBg} group-hover:bg-amber-50/95 px-1.5 py-0.5 font-mono text-[10.5px] font-extrabold text-[#7C2418] border-r border-amber-100 align-middle`}
                          >
                            <div className="inline-flex items-center gap-1">
                              <span>{row.cifNo || 'CIF' + String(row.customerID).padStart(6, '0')}</span>
                              {isDirty && (
                                <span className="w-1.5 h-1.5 rounded-full bg-orange-500 shrink-0" title="न सेव्ह केलेला बदल" />
                              )}
                            </div>
                          </td>

                          {/* Sticky Left 3: Customer Name */}
                          <td
                            className={`sticky left-[122px] z-10 ${rowBg} group-hover:bg-amber-50/95 px-2 py-0.5 font-bold text-[#4A1410] border-r border-amber-200/80 max-w-[170px] truncate align-middle shadow-[2px_0_4px_-2px_rgba(124,36,24,0.08)]`}
                            title={`${row.customerName}${row.legacyCustomerNo ? ` | जुना क्र.: ${row.legacyCustomerNo}` : ''}${deptTitle ? ` | विभाग: ${deptTitle}` : ''}${row.employerName ? ` | नियोक्ता: ${row.employerName}` : ''}`}
                          >
                            <span>{row.customerName}</span>
                          </td>

                          {/* Editable Mobile Number */}
                          <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                            <input
                              type="text"
                              maxLength={15}
                              value={row.mobileNumber || ''}
                              onChange={(e) =>
                                handleInputChange(row.customerID, 'mobileNumber', e.target.value.replace(/\s+/g, ''))
                              }
                              placeholder="मोबाईल"
                              className={`${cellInputBase} w-[88px] font-mono text-[#5A1A14]`}
                            />
                          </td>

                          {viewMode === 'ALL_COLUMNS' && (
                            <>
                              {/* Employee ID */}
                              <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                                <input
                                  type="text"
                                  maxLength={50}
                                  value={row.employeeID || ''}
                                  onChange={(e) => handleInputChange(row.customerID, 'employeeID', e.target.value)}
                                  placeholder="Emp ID"
                                  className={`${cellInputBase} w-[74px] font-mono font-semibold text-[#4A1410]`}
                                />
                              </td>

                              {/* Department */}
                              <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                                <select
                                  value={row.departmentID !== undefined && row.departmentID !== null ? row.departmentID : ''}
                                  onChange={(e) => {
                                    if (e.target.value === '__ADD_NEW_DEPT__') {
                                      openQuickAddDept(row.customerID);
                                    } else {
                                      handleInputChange(
                                        row.customerID,
                                        'departmentID',
                                        e.target.value ? Number(e.target.value) : undefined
                                      );
                                    }
                                  }}
                                  className={`${cellSelectBase} w-[98px] font-medium text-[#4A1410]`}
                                >
                                  <option value="">- विभाग -</option>
                                  {departments.map((d) => (
                                    <option key={d.id} value={d.id}>
                                      {d.name}
                                    </option>
                                  ))}
                                  <option value="__ADD_NEW_DEPT__">+ नवीन विभाग</option>
                                </select>
                              </td>
                            </>
                          )}

                          {/* Bank Name */}
                          <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                            <select
                              value={row.bankName || ''}
                              onChange={(e) => {
                                if (e.target.value === '__ADD_NEW__') {
                                  openQuickAddBank(row.customerID);
                                } else {
                                  handleInputChange(row.customerID, 'bankName', e.target.value);
                                }
                              }}
                              className={`${cellSelectBase} w-[142px] font-semibold ${
                                row.bankName ? 'text-[#4A1410]' : 'text-[#A07A68]'
                              }`}
                            >
                              <option value="">-- बँक निवडा --</option>
                              {banks.map((b) => (
                                <option key={b.bankID + '-' + b.bankName} value={b.bankName} className="text-[#4A1410]">
                                  {b.bankName}
                                </option>
                              ))}
                              <option value="__ADD_NEW__" className="font-bold text-[#9A3412]">
                                + नवीन बँक जोडा
                              </option>
                            </select>
                          </td>

                          {/* IFSC */}
                          <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                            <input
                              type="text"
                              maxLength={11}
                              value={row.ifscCode || ''}
                              onChange={(e) =>
                                handleInputChange(row.customerID, 'ifscCode', e.target.value.toUpperCase().trim())
                              }
                              placeholder="IFSC"
                              className={`${cellInputBase} w-[92px] uppercase font-mono font-semibold text-[#4A1410]`}
                            />
                          </td>

                          {/* Account Number */}
                          <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                            <input
                              type="text"
                              maxLength={24}
                              value={row.accountNumber || ''}
                              onChange={(e) =>
                                handleInputChange(row.customerID, 'accountNumber', e.target.value.replace(/\s+/g, ''))
                              }
                              placeholder="खाते क्रमांक"
                              className={`${cellInputBase} w-[118px] font-mono font-bold text-[#4A1410]`}
                            />
                          </td>

                          {/* Account Type */}
                          <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                            <select
                              value={row.accountType}
                              onChange={(e) => handleInputChange(row.customerID, 'accountType', e.target.value)}
                              className={`${cellSelectBase} w-[66px] font-semibold text-[#5A1A14]`}
                            >
                              <option value="Savings">बचत</option>
                              <option value="Current">चालू</option>
                              <option value="Salary">पगार</option>
                            </select>
                          </td>

                          {viewMode === 'ALL_COLUMNS' && (
                            <>
                              {/* Company Branch */}
                              <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                                <select
                                  value={row.branchID !== undefined && row.branchID !== null ? row.branchID : ''}
                                  onChange={(e) => {
                                    if (e.target.value === '__ADD_NEW_BRANCH__') {
                                      openQuickAddBranch(row.customerID);
                                    } else {
                                      handleInputChange(
                                        row.customerID,
                                        'branchID',
                                        e.target.value ? Number(e.target.value) : undefined
                                      );
                                    }
                                  }}
                                  className={`${cellSelectBase} w-[98px] text-[#5A1A14]`}
                                >
                                  <option value="">- शाखा -</option>
                                  {branches.map((b) => (
                                    <option key={b.id} value={b.id}>
                                      {b.name}
                                    </option>
                                  ))}
                                  <option value="__ADD_NEW_BRANCH__">+ नवीन शाखा</option>
                                </select>
                              </td>

                              {/* Joining Date */}
                              <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                                <CbsDateInput
                                  value={row.joiningDate ? row.joiningDate.split('T')[0] : ''}
                                  onChange={(e) =>
                                    handleInputChange(
                                      row.customerID,
                                      'joiningDate',
                                      e.target.value ? e.target.value : undefined
                                    )
                                  }
                                  className={`${cellInputBase} w-[96px] text-[10px] py-0 text-[#5A1A14]`}
                                />
                              </td>

                              {/* Employee Status */}
                              <td className="px-1 py-0.5 border-r border-amber-100 align-middle">
                                <select
                                  value={row.employeeStatus}
                                  onChange={(e) => handleInputChange(row.customerID, 'employeeStatus', e.target.value)}
                                  className={`${cellSelectBase} w-[70px] font-semibold text-[#5A1A14]`}
                                >
                                  <option value="Active">सक्रिय</option>
                                  <option value="Retired">निवृत्त</option>
                                  <option value="Resigned">राजीनामा</option>
                                  <option value="Transferred">बदली</option>
                                  <option value="Suspended">निलंबित</option>
                                </select>
                              </td>
                            </>
                          )}

                          {/* Sticky Right: Status Badge + Edit Button */}
                          <td
                            className={`sticky right-0 z-10 ${rowBg} group-hover:bg-amber-50/95 px-1.5 py-0.5 text-center border-l border-amber-200/80 align-middle shadow-[-2px_0_4px_-2px_rgba(124,36,24,0.08)]`}
                          >
                            <div className="inline-flex items-center justify-center gap-1">
                              <span
                                className={`px-1.5 py-0 rounded text-[9.5px] font-extrabold border whitespace-nowrap ${
                                  compStatus === 'complete'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : compStatus === 'partial'
                                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                                    : 'bg-slate-100 text-slate-500 border-slate-200'
                                }`}
                              >
                                {compStatus === 'complete' ? 'पूर्ण' : compStatus === 'partial' ? 'आंशिक' : 'बाकी'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setEditingRow({ ...row })}
                                title="संपूर्ण माहिती एडिट करा"
                                className="h-[20px] px-1.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[#7C2418] text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <Pencil size={9} />
                                <span>एडिट</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* SLIM COMPACT PAGINATION FOOTER */}
            <div className="shrink-0 h-8 px-2.5 bg-[#FCEAE4]/50 border-t border-amber-200/80 flex items-center justify-between gap-2 text-[11px] text-[#6E493C]">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold">प्रति पान:</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="h-6 border border-amber-300 rounded px-1 bg-white text-[11px] font-bold text-[#4A1410]"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
                <span>
                  ({filteredData.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–
                  {Math.min(safePage * pageSize, filteredData.length)} / एकूण {filteredData.length})
                </span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={safePage <= 1}
                  className="h-6 px-2 border border-amber-300 rounded bg-white hover:bg-amber-50 text-[#4A1410] disabled:opacity-40 flex items-center gap-0.5 font-bold cursor-pointer"
                >
                  <ChevronLeft size={12} /> मागील
                </button>
                <span className="px-2 font-extrabold text-[#4A1410]">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage >= totalPages}
                  className="h-6 px-2 border border-amber-300 rounded bg-white hover:bg-amber-50 text-[#4A1410] disabled:opacity-40 flex items-center gap-0.5 font-bold cursor-pointer"
                >
                  पुढील <ChevronRight size={12} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* SINGLE-CUSTOMER CLEAN QUICK-EDIT MODAL (बँक + कर्मचारी संपूर्ण फॉर्म) */}
      {editingRow && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#3B0F0B]/55 backdrop-blur-2xs p-3">
          <div className="bg-[#FFFBF7] rounded-xl shadow-2xl border border-amber-300/80 w-full max-w-xl overflow-hidden">
            <div className="cbs-top-banner px-4 py-2.5 flex items-center justify-between border-b border-amber-200/80">
              <div className="min-w-0">
                <h3 className="text-sm font-black text-[#4A1410] truncate">{editingRow.customerName}</h3>
                <p className="text-[10.5px] text-[#7C4A3A] font-mono">
                  {editingRow.cifNo || `CIF${String(editingRow.customerID).padStart(6, '0')}`}
                  {editingRow.legacyCustomerNo ? ` • जुना क्र. ${editingRow.legacyCustomerNo}` : ''}
                  {editingRow.employerName ? ` • ${editingRow.employerName}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="text-[#7C2418] hover:text-[#4A1410] hover:bg-amber-100 rounded p-1 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[#6E493C] text-[11px] font-medium">
                टीप: सध्या उपलब्ध असलेली कोणतीही माहिती (उदा. फक्त बँक + खाते क्र. किंवा फक्त कर्मचारी आयडी) भरून सेव्ह करता येते; उरलेली माहिती नंतर कधीही एडिट करता येईल.
              </div>

              {/* Section 1: Bank Details */}
              <div className="p-3 rounded-lg bg-white border border-amber-200/80 space-y-2.5">
                <div className="font-extrabold text-[#7C2418] text-[11.5px] border-b border-amber-100 pb-1">
                  १. वैयक्तिक बँक खाते तपशील (पर्यायी — उपलब्ध तेवढे भरा)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">बँकेचे नाव</label>
                    <select
                      value={editingRow.bankName || ''}
                      onChange={(e) => {
                        if (e.target.value === '__ADD_NEW__') {
                          openQuickAddBank(editingRow.customerID);
                        } else {
                          setEditingRow({ ...editingRow, bankName: e.target.value });
                        }
                      }}
                      className="h-8 w-full rounded border border-amber-300 bg-white px-2 font-semibold text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    >
                      <option value="">-- बँक निवडा --</option>
                      {banks.map((b) => (
                        <option key={b.bankID + '-' + b.bankName} value={b.bankName}>
                          {b.bankName}
                        </option>
                      ))}
                      <option value="__ADD_NEW__">+ नवीन बँक जोडा</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">IFSC कोड (११ अक्षरी — पर्यायी)</label>
                    <input
                      type="text"
                      maxLength={11}
                      value={editingRow.ifscCode || ''}
                      onChange={(e) =>
                        setEditingRow({ ...editingRow, ifscCode: e.target.value.toUpperCase().trim() })
                      }
                      placeholder="उदा. SBIN0001234"
                      className="h-8 w-full rounded border border-amber-300 bg-white px-2 uppercase font-mono font-bold text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">बँक खाते क्रमांक (६–२४ अक्षरे)</label>
                    <input
                      type="text"
                      maxLength={24}
                      value={editingRow.accountNumber || ''}
                      onChange={(e) =>
                        setEditingRow({ ...editingRow, accountNumber: e.target.value.replace(/\s+/g, '') })
                      }
                      placeholder="खाते क्रमांक"
                      className="h-8 w-full rounded border border-amber-300 bg-white px-2 font-mono font-bold text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">खात्याचा प्रकार</label>
                    <select
                      value={editingRow.accountType}
                      onChange={(e) => setEditingRow({ ...editingRow, accountType: e.target.value })}
                      className="h-8 w-full rounded border border-amber-300 bg-white px-2 font-semibold text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    >
                      <option value="Savings">बचत (Savings)</option>
                      <option value="Current">चालू (Current)</option>
                      <option value="Salary">पगार (Salary)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Section 2: Employee / Company Details */}
              <div className="p-3 rounded-lg bg-white border border-amber-200/80 space-y-2.5">
                <div className="font-extrabold text-[#7C2418] text-[11.5px] border-b border-amber-100 pb-1">
                  २. कर्मचारी, मोबाईल व विभाग तपशील
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">मोबाईल क्रमांक</label>
                    <input
                      type="text"
                      maxLength={15}
                      value={editingRow.mobileNumber || ''}
                      onChange={(e) =>
                        setEditingRow({ ...editingRow, mobileNumber: e.target.value.replace(/\s+/g, '') })
                      }
                      placeholder="उदा. 9876543210"
                      className="h-8 w-full rounded border border-amber-300 bg-white px-2 font-mono font-semibold text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">कर्मचारी आयडी (Emp ID)</label>
                    <input
                      type="text"
                      maxLength={50}
                      value={editingRow.employeeID || ''}
                      onChange={(e) => setEditingRow({ ...editingRow, employeeID: e.target.value })}
                      placeholder="उदा. EMP001"
                      className="h-8 w-full rounded border border-amber-300 bg-white px-2 font-semibold text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">विभाग (Department)</label>
                    <select
                      value={editingRow.departmentID ?? ''}
                      onChange={(e) => {
                        if (e.target.value === '__ADD_NEW_DEPT__') {
                          openQuickAddDept(editingRow.customerID);
                        } else {
                          setEditingRow({
                            ...editingRow,
                            departmentID: e.target.value ? Number(e.target.value) : undefined,
                          });
                        }
                      }}
                      className="h-8 w-full rounded border border-amber-300 bg-white px-2 font-semibold text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    >
                      <option value="">-- विभाग निवडा --</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                      <option value="__ADD_NEW_DEPT__">+ नवीन विभाग जोडा</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">कंपनी शाखा</label>
                    <select
                      value={editingRow.branchID ?? ''}
                      onChange={(e) => {
                        if (e.target.value === '__ADD_NEW_BRANCH__') {
                          openQuickAddBranch(editingRow.customerID);
                        } else {
                          setEditingRow({
                            ...editingRow,
                            branchID: e.target.value ? Number(e.target.value) : undefined,
                          });
                        }
                      }}
                      className="h-8 w-full rounded border border-amber-300 bg-white px-2 font-semibold text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    >
                      <option value="">-- शाखा निवडा --</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                      <option value="__ADD_NEW_BRANCH__">+ नवीन शाखा जोडा</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">रुजू तारीख</label>
                    <CbsDateInput
                      value={editingRow.joiningDate ? editingRow.joiningDate.split('T')[0] : ''}
                      onChange={(e) =>
                        setEditingRow({
                          ...editingRow,
                          joiningDate: e.target.value ? e.target.value : undefined,
                        })
                      }
                      className="h-8 w-full rounded border border-amber-300 bg-white px-1.5 text-[11px] text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-[#4A1410] mb-1">पद स्थिती</label>
                    <select
                      value={editingRow.employeeStatus}
                      onChange={(e) => setEditingRow({ ...editingRow, employeeStatus: e.target.value })}
                      className="h-8 w-full rounded border border-amber-300 bg-white px-1.5 font-semibold text-[#4A1410] focus:border-[#B44814] focus:outline-none"
                    >
                      <option value="Active">सक्रिय</option>
                      <option value="Retired">निवृत्त</option>
                      <option value="Resigned">राजीनामा</option>
                      <option value="Transferred">बदली</option>
                      <option value="Suspended">निलंबित</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-4 py-2.5 bg-[#FCEAE4]/50 border-t border-amber-200/80 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="h-8 px-3 rounded-md border border-amber-300 bg-white hover:bg-amber-50 text-xs font-bold text-[#4A1410] cursor-pointer"
              >
                रद्द करा
              </button>
              <button
                type="button"
                onClick={handleSaveSingleModalRow}
                disabled={savingSingleRow}
                className="h-8 px-4 rounded-md cbs-btn-primary text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save size={13} />
                <span>{savingSingleRow ? 'सेव्ह होत आहे...' : 'जतन करा'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXCEL IMPORT LIVE PREVIEW MODAL */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-[#3B0F0B]/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-3">
          <div className="bg-[#FFFBF7] rounded-xl shadow-2xl border border-amber-300/85 max-w-[96vw] xl:max-w-[1380px] w-full h-[90vh] flex flex-col overflow-hidden">
            {/* Header */}
            <div className="cbs-top-banner px-4 py-2.5 flex items-center justify-between border-b border-amber-200/80 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg cbs-btn-primary flex items-center justify-center text-amber-50 shrink-0">
                  <Upload size={16} />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-[#4A1410]">
                    Excel इम्पोर्ट प्रिव्ह्यू — {importFileName}
                  </h3>
                  <p className="text-[10.5px] text-[#7C4A3A]">
                    वैध व आंशिक नोंदी एका क्लिकवर इम्पोर्ट करा; त्रुटी असलेल्या ओळी आपोआप वगळल्या जातील
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowImportModal(false);
                  setImportResult(null);
                }}
                className="p-1.5 rounded-lg text-[#7C2418] hover:bg-amber-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Summary KPI + Import Options Bar */}
            <div className="px-3.5 py-2 bg-amber-50/70 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-2 shrink-0 text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-md bg-white border border-amber-200 font-bold text-[#4A1410]">
                  एकूण ओळी: {importSummary.total}
                </span>
                <span className="px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 font-bold text-emerald-800">
                  🟢 पूर्ण वैध: {importSummary.ready}
                </span>
                <span className="px-2.5 py-1 rounded-md bg-amber-100 border border-amber-300 font-bold text-amber-900">
                  🟡 आंशिक (Partial): {importSummary.partial}
                </span>
                <span className="px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200 font-bold text-rose-800">
                  🔴 त्रुटी (वगळणार): {importSummary.errorCount}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 font-bold text-[#4A1410] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mergeOnlyNonEmpty}
                    onChange={(e) => setMergeOnlyNonEmpty(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#9A3412]"
                  />
                  <span>फक्त भरलेली फील्ड्स अपडेट करा (Safe Merge)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 font-bold text-[#4A1410] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateMasters}
                    onChange={(e) => setAutoCreateMasters(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#9A3412]"
                  />
                  <span>नवीन बँक/विभाग/शाखा आपोआप तयार करा</span>
                </label>
              </div>
            </div>

            {/* Post-Import Result Banner */}
            {importResult && (
              <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200 text-emerald-900 text-xs font-bold flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                  <span>{importResult.message}</span>
                </div>
                {importResult.createdMasters &&
                  (importResult.createdMasters.banks.length > 0 ||
                    importResult.createdMasters.departments.length > 0 ||
                    importResult.createdMasters.branches.length > 0) && (
                    <span className="text-[10.5px] font-semibold text-emerald-800">
                      नवीन मास्टर्स: बँका ({importResult.createdMasters.banks.length}), विभाग (
                      {importResult.createdMasters.departments.length}), शाखा (
                      {importResult.createdMasters.branches.length})
                    </span>
                  )}
              </div>
            )}

            {/* Preview Table */}
            <div className="flex-1 overflow-auto bg-white custom-scrollbar">
              <table className="w-full border-collapse text-left text-[11px] leading-tight">
                <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 z-10 text-[10.5px] font-bold">
                  <tr>
                    <th className="px-2 py-1.5 text-center whitespace-nowrap">ओळ</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">स्थिती</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">CIF क्र.</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">खातेदाराचे नाव</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">मोबाईल</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">Emp ID</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">विभाग</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">बँकेचे नाव</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">IFSC</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">खाते क्रमांक</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">प्रकार</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">कंपनी शाखा</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">तपासणी संदेश</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {parsedImportRows.map((r) => (
                    <tr
                      key={r.rowNumber}
                      className={
                        r.status === 'error'
                          ? 'bg-rose-50/80'
                          : r.status === 'partial'
                          ? 'bg-amber-50/50'
                          : 'odd:bg-white even:bg-[#FFFBF7]'
                      }
                    >
                      <td className="px-2 py-1 text-center font-mono text-[10px] text-[#7C4A3A] whitespace-nowrap">
                        {r.rowNumber}
                      </td>
                      <td className="px-2 py-1 whitespace-nowrap">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9.5px] font-extrabold border ${
                            r.status === 'ready'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : r.status === 'partial'
                              ? 'bg-amber-100 text-amber-900 border-amber-300'
                              : 'bg-rose-100 text-rose-800 border-rose-300'
                          }`}
                        >
                          {r.status === 'ready' ? 'वैध' : r.status === 'partial' ? 'आंशिक' : 'त्रुटी'}
                        </span>
                      </td>
                      <td className="px-2 py-1 font-mono font-bold text-[#7C2418] whitespace-nowrap">{r.cifNo || '-'}</td>
                      <td className="px-2 py-1 font-bold text-[#4A1410] max-w-[180px] truncate" title={r.matchedCustomerName || r.customerName}>
                        {r.matchedCustomerName || r.customerName || '-'}
                      </td>
                      <td className="px-2 py-1 font-mono whitespace-nowrap">{r.mobileNumber || '-'}</td>
                      <td className="px-2 py-1 font-mono whitespace-nowrap">{r.employeeID || '-'}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{r.departmentName || '-'}</td>
                      <td className="px-2 py-1 max-w-[150px] truncate" title={r.bankName}>{r.bankName || '-'}</td>
                      <td className="px-2 py-1 font-mono whitespace-nowrap">{r.ifscCode || '-'}</td>
                      <td className="px-2 py-1 font-mono font-bold whitespace-nowrap">{r.accountNumber || '-'}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{r.accountType || '-'}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{r.branchName || '-'}</td>
                      <td className={`px-2 py-1 text-[10.5px] font-semibold ${r.status === 'error' ? 'text-rose-700' : 'text-[#6E493C]'}`}>
                        {r.message}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Footer Actions */}
            <div className="px-4 py-2.5 bg-[#FCEAE4]/55 border-t border-amber-200/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                {(importSummary.errorCount > 0 || (importResult?.rowErrors?.length ?? 0) > 0) && (
                  <button
                    type="button"
                    onClick={handleDownloadErrorRows}
                    className="h-8 px-3 rounded-md border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <AlertTriangle size={13} />
                    <span>त्रुटी यादी Excel डाउनलोड करा</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowImportModal(false);
                    setImportResult(null);
                  }}
                  className="h-8 px-3 rounded-md border border-amber-300 bg-white hover:bg-amber-50 text-xs font-bold text-[#4A1410] cursor-pointer"
                >
                  बंद करा
                </button>
                {!importResult && (
                  <button
                    type="button"
                    onClick={handleConfirmExcelImport}
                    disabled={importingExcel || importSummary.ready + importSummary.partial === 0}
                    className="h-8 px-4 rounded-md cbs-btn-primary text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {importingExcel ? (
                      <>
                        <RefreshCw size={13} className="animate-spin" />
                        <span>इम्पोर्ट सुरू आहे...</span>
                      </>
                    ) : (
                      <>
                        <Upload size={13} />
                        <span>वैध नोंदी इम्पोर्ट करा ({importSummary.ready + importSummary.partial})</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Bank Modal */}
      {showAddBankModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B0F0B]/55 backdrop-blur-xs p-4">
          <div className="bg-[#FFFBF7] rounded-xl shadow-xl border border-amber-300 w-full max-w-md overflow-hidden">
            <div className="cbs-top-banner px-4 py-2.5 flex justify-between items-center border-b border-amber-200">
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-[#7C2418]" />
                <h3 className="font-extrabold text-sm text-[#4A1410]">नवीन बँक जोडा</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddBankModal(false);
                  setAddBankError('');
                  setAddBankSuccess('');
                  setNewBankName('');
                  setActiveCustomerIdForBank(null);
                }}
                className="text-[#7C2418] hover:text-[#4A1410] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {addBankSuccess && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 px-3 py-2 rounded text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{addBankSuccess}</span>
                </div>
              )}

              {addBankError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-xs font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  <span>{addBankError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#4A1410] mb-1">
                  बँकेचे नाव <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={newBankName}
                  onChange={(e) => {
                    setNewBankName(e.target.value);
                    if (addBankSuccess) setAddBankSuccess('');
                    if (addBankError) setAddBankError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddBank();
                  }}
                  placeholder="उदा. स्टेट बँक ऑफ इंडिया / KDCC बँक"
                  className="w-full border border-amber-300 rounded px-3 py-2 text-xs focus:outline-none focus:border-[#B44814] bg-white"
                  autoFocus
                />
              </div>
            </div>

            <div className="bg-[#FCEAE4]/50 px-4 py-2.5 border-t border-amber-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAddBankModal(false);
                  setAddBankError('');
                  setAddBankSuccess('');
                  setNewBankName('');
                  setActiveCustomerIdForBank(null);
                }}
                className="px-3 py-1.5 border border-amber-300 text-[#4A1410] bg-white rounded text-xs font-bold hover:bg-amber-50 cursor-pointer"
              >
                {addBankSuccess ? 'बंद करा' : 'रद्द करा'}
              </button>
              <button
                type="button"
                onClick={handleAddBank}
                disabled={addingBank || !newBankName.trim()}
                className="flex items-center gap-1.5 cbs-btn-primary text-white px-4 py-1.5 rounded font-bold text-xs disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{addingBank ? 'सेव्ह होत आहे...' : 'बँक सेव्ह करा'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Department Modal */}
      {showAddDeptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B0F0B]/55 backdrop-blur-xs p-4">
          <div className="bg-[#FFFBF7] rounded-xl shadow-xl border border-amber-300 w-full max-w-md overflow-hidden">
            <div className="cbs-top-banner px-4 py-2.5 flex justify-between items-center border-b border-amber-200">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-[#7C2418]" />
                <h3 className="font-extrabold text-sm text-[#4A1410]">नवीन विभाग जोडा</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddDeptModal(false);
                  setAddDeptError('');
                  setAddDeptSuccess('');
                  setNewDeptName('');
                  setNewDeptCode('');
                  setActiveCustomerIdForDept(null);
                }}
                className="text-[#7C2418] hover:text-[#4A1410] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {addDeptSuccess && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 px-3 py-2 rounded text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{addDeptSuccess}</span>
                </div>
              )}

              {addDeptError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-xs font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  <span>{addDeptError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#4A1410] mb-1">
                  विभागाचे नाव <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={newDeptName}
                  onChange={(e) => {
                    setNewDeptName(e.target.value);
                    if (addDeptSuccess) setAddDeptSuccess('');
                    if (addDeptError) setAddDeptError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddDept();
                  }}
                  placeholder="उदा. महसूल विभाग / वित्त विभाग / प्रशासन"
                  className="w-full border border-amber-300 rounded px-3 py-2 text-xs focus:outline-none focus:border-[#B44814] bg-white"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A1410] mb-1">विभाग कोड (पर्यायी)</label>
                <input
                  type="text"
                  maxLength={20}
                  value={newDeptCode}
                  onChange={(e) => setNewDeptCode(e.target.value)}
                  placeholder="उदा. DEPT01"
                  className="w-full border border-amber-300 rounded px-3 py-2 text-xs focus:outline-none focus:border-[#B44814] bg-white uppercase"
                />
              </div>
            </div>

            <div className="bg-[#FCEAE4]/50 px-4 py-2.5 border-t border-amber-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAddDeptModal(false);
                  setAddDeptError('');
                  setAddDeptSuccess('');
                  setNewDeptName('');
                  setNewDeptCode('');
                  setActiveCustomerIdForDept(null);
                }}
                className="px-3 py-1.5 border border-amber-300 text-[#4A1410] bg-white rounded text-xs font-bold hover:bg-amber-50 cursor-pointer"
              >
                {addDeptSuccess ? 'बंद करा' : 'रद्द करा'}
              </button>
              <button
                type="button"
                onClick={handleAddDept}
                disabled={addingDept || !newDeptName.trim()}
                className="flex items-center gap-1.5 cbs-btn-primary text-white px-4 py-1.5 rounded font-bold text-xs disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{addingDept ? 'सेव्ह होत आहे...' : 'विभाग सेव्ह करा'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Company Branch Modal */}
      {showAddBranchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B0F0B]/55 backdrop-blur-xs p-4">
          <div className="bg-[#FFFBF7] rounded-xl shadow-xl border border-amber-300 w-full max-w-md overflow-hidden">
            <div className="cbs-top-banner px-4 py-2.5 flex justify-between items-center border-b border-amber-200">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#7C2418]" />
                <h3 className="font-extrabold text-sm text-[#4A1410]">नवीन कंपनी शाखा जोडा</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddBranchModal(false);
                  setAddBranchError('');
                  setAddBranchSuccess('');
                  setNewBranchName('');
                  setNewBranchCode('');
                  setActiveCustomerIdForBranch(null);
                }}
                className="text-[#7C2418] hover:text-[#4A1410] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {addBranchSuccess && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 px-3 py-2 rounded text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{addBranchSuccess}</span>
                </div>
              )}

              {addBranchError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded text-xs font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  <span>{addBranchError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#4A1410] mb-1">
                  कंपनी शाखेचे नाव <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={newBranchName}
                  onChange={(e) => {
                    setNewBranchName(e.target.value);
                    if (addBranchSuccess) setAddBranchSuccess('');
                    if (addBranchError) setAddBranchError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddBranch();
                  }}
                  placeholder="उदा. मुख्य कार्यालय / पुणे शाखा / कोल्हापूर शाखा"
                  className="w-full border border-amber-300 rounded px-3 py-2 text-xs focus:outline-none focus:border-[#B44814] bg-white"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A1410] mb-1">शाखा कोड (पर्यायी)</label>
                <input
                  type="text"
                  maxLength={20}
                  value={newBranchCode}
                  onChange={(e) => setNewBranchCode(e.target.value)}
                  placeholder="उदा. BR01"
                  className="w-full border border-amber-300 rounded px-3 py-2 text-xs focus:outline-none focus:border-[#B44814] bg-white uppercase"
                />
              </div>
            </div>

            <div className="bg-[#FCEAE4]/50 px-4 py-2.5 border-t border-amber-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAddBranchModal(false);
                  setAddBranchError('');
                  setAddBranchSuccess('');
                  setNewBranchName('');
                  setNewBranchCode('');
                  setActiveCustomerIdForBranch(null);
                }}
                className="px-3 py-1.5 border border-amber-300 text-[#4A1410] bg-white rounded text-xs font-bold hover:bg-amber-50 cursor-pointer"
              >
                {addBranchSuccess ? 'बंद करा' : 'रद्द करा'}
              </button>
              <button
                type="button"
                onClick={handleAddBranch}
                disabled={addingBranch || !newBranchName.trim()}
                className="flex items-center gap-1.5 cbs-btn-primary text-white px-4 py-1.5 rounded font-bold text-xs disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{addingBranch ? 'सेव्ह होत आहे...' : 'शाखा सेव्ह करा'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EmployeeBankDetails;
