import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Users,
  Plus,
  Trash2,
  Save,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Download,
  Upload,
  RefreshCw,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Search,
  ShieldCheck,
  X,
  Clock,
  Sparkles,
  Info,
  ChevronDown,
  Building2,
  FolderDown,
  Calendar,
  MapPin,
} from 'lucide-react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { transliterateMarathi } from '../utils/transliterateMarathi';
import { isValidAadhaar, isValidPAN } from '../utils/kycValidation';
import { invalidateApiCache } from '../utils/apiCache';
import CbsDateInput from './common/CbsDateInput';
import CbsFormCloseButton from './common/CbsFormCloseButton';

export interface BulkCustomerRow {
  id: string; // unique client id
  customerID?: number; // 0 or undefined for new customer, > 0 for existing customer
  branchID?: number; // preserves true branch for HO multi-branch bulk edits & multi-branch Excel imports
  invalidBranchCode?: string; // flags unrecognized BranchCode from uploaded Excel
  cifNo?: string; // CIF number if existing
  isExisting?: boolean; // visual flag
  isDirty?: boolean; // true once edited (or newly added with data)
  registrationDate: string; // YYYY-MM-DD (defaults to 31/03 Opening Cutoff for opening customers)
  firstName: string;
  middleName: string;
  lastName: string;
  firstNameEng: string;
  middleNameEng: string;
  lastNameEng: string;
  mobileNo: string;
  aadhaarNo: string;
  panNo: string;
  gender: string;
  birthDate: string;
  address: string;
  village: string;
  taluka: string;
  district: string;
  occupation: string;
  customerType: string;
  kycStatus: string;
  ckycNo: string;
  riskCategory: string;
  email: string;
  nomineeName: string;
  nomineeRelation: string;
  legacyCustomerNo: string;
}

export interface RowValidation {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

export interface SansthaDefaults {
  address?: string;
  village?: string;
  taluka?: string;
  district?: string;
  state?: string;
  pinCode?: string;
}

interface BranchOption {
  branchID: number;
  branchCode: string;
  branchName: string;
  address?: string;
  branchType?: string;
}

interface CustomerBulkEntryProps {
  onBack?: () => void;
  onNavigateToCustomers?: () => void;
  onClose?: () => void;
}

const STORAGE_DRAFT_KEY = 'BHISI_CUSTOMER_BULK_ENTRY_DRAFT_V2';
const DEFAULT_BIRTH_DATE = '1990-01-01';
const MOBILE_REGEX = /^[6-9]\d{9}$/;
const PAN_REGEX = /^[A-Z]{5}\d{4}[A-Z]$/;
const CKYC_REGEX = /^\d{14}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CUSTOMER_TYPES = ['Individual', 'Joint', 'Proprietorship', 'Firm', 'Partnership', 'PvtLtd', 'PublicLtd', 'Trust', 'Society', 'SHG', 'HUF'] as const;
const KYC_STATUSES = ['Verified', 'Pending', 'ReKYCDue', 'Simplified', 'Exempted'] as const;
const RISK_CATEGORIES = ['Low', 'Medium', 'High'] as const;

function getLocalIsoDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getFallbackOpeningDate(): string {
  const now = new Date();
  const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${fyStartYear}-03-31`;
}

function isValidCalendarIsoDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function formatDisplayDateShort(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '-';
  const [y, m, d] = iso.substring(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

const createEmptyRow = (
  customDefaults?: Partial<BulkCustomerRow>,
  sanstha?: SansthaDefaults | null,
  defaultRegDate?: string
): BulkCustomerRow => ({
  id: 'row_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now(),
  customerID: 0,
  cifNo: '',
  isExisting: false,
  isDirty: false,
  registrationDate: customDefaults?.registrationDate ?? defaultRegDate ?? getFallbackOpeningDate(),
  firstName: '',
  middleName: '',
  lastName: '',
  firstNameEng: '',
  middleNameEng: '',
  lastNameEng: '',
  mobileNo: '',
  aadhaarNo: '',
  panNo: '',
  gender: 'Male',
  birthDate: DEFAULT_BIRTH_DATE,
  address: sanstha?.address || '',
  village: sanstha?.village || '',
  taluka: sanstha?.taluka || '',
  district: sanstha?.district || '',
  occupation: customDefaults?.occupation ?? 'शेती',
  customerType: 'Individual',
  kycStatus: 'Verified',
  ckycNo: '',
  riskCategory: 'Low',
  email: '',
  nomineeName: '',
  nomineeRelation: '',
  legacyCustomerNo: '',
  ...customDefaults,
});

function parseExcelDate(val: any, fallback: string, keepInvalidRaw = false): string {
  if (val === undefined || val === null || val === '') return fallback;

  if (val instanceof Date && !isNaN(val.getTime())) {
    const iso = getLocalIsoDate(val);
    return isValidCalendarIsoDate(iso) ? iso : fallback;
  }

  if (typeof val === 'number' && val > 1 && val < 100000) {
    // Excel date serial (days since 1899-12-30 UTC)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(val) * 86400000;
    const dObj = new Date(utcMs);
    if (!isNaN(dObj.getTime())) {
      const y = dObj.getUTCFullYear();
      const m = String(dObj.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dObj.getUTCDate()).padStart(2, '0');
      const iso = `${y}-${m}-${d}`;
      return isValidCalendarIsoDate(iso) ? iso : (keepInvalidRaw ? String(val) : fallback);
    }
  }

  const s = String(val).trim();
  if (!s) return fallback;

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return isValidCalendarIsoDate(s) ? s : (keepInvalidRaw ? s : fallback);
  }

  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    return isValidCalendarIsoDate(iso) ? iso : (keepInvalidRaw ? s : fallback);
  }

  return keepInvalidRaw ? s : fallback;
}

function normalizeCustomerType(raw: string): string {
  const v = raw.trim();
  if (!v) return 'Individual';
  const low = v.toLowerCase();
  if (low.includes('संयुक्त') || low === 'joint') return 'Joint';
  if (low.includes('फर्म') || low === 'firm') return 'Firm';
  if (low.includes('बचत') || low === 'shg') return 'SHG';
  if (low.includes('भागीदारी') || low === 'partnership') return 'Partnership';
  if (low.includes('एकल') || low === 'proprietorship') return 'Proprietorship';
  if (low.includes('pvt')) return 'PvtLtd';
  if (low.includes('public')) return 'PublicLtd';
  if (low.includes('विश्वस्त') || low === 'trust') return 'Trust';
  if (low.includes('सहकारी') || low === 'society') return 'Society';
  if (low === 'huf') return 'HUF';
  const exact = CUSTOMER_TYPES.find((t) => t.toLowerCase() === low);
  return exact || v;
}

function normalizeKycStatus(raw: string): string {
  const v = raw.trim();
  if (!v) return 'Verified';
  const exact = KYC_STATUSES.find((k) => k.toLowerCase() === v.toLowerCase());
  return exact || v;
}

function normalizeRiskCategory(raw: string): string {
  const v = raw.trim();
  if (!v) return 'Low';
  const exact = RISK_CATEGORIES.find((r) => r.toLowerCase() === v.toLowerCase());
  return exact || v;
}

function isRowContentPresent(r: BulkCustomerRow): boolean {
  return Boolean(
    r.firstName.trim() ||
      r.middleName.trim() ||
      r.lastName.trim() ||
      r.mobileNo.trim() ||
      r.aadhaarNo.trim() ||
      r.panNo.trim() ||
      r.ckycNo.trim() ||
      r.legacyCustomerNo.trim() ||
      r.email.trim() ||
      r.nomineeName.trim()
  );
}

function checkMaxLen(val: string, maxLen: number, label: string, errors: string[]) {
  if (val && val.trim().length > maxLen) {
    errors.push(`${label} कमाल ${maxLen} अक्षरांपर्यंत असावा (सध्या ${val.trim().length}).`);
  }
}

function getExactExcelCell(row: Record<string, any>, exactKeys: string[], fallbackTokens: string[]): any {
  const rowEntries = Object.entries(row);

  // Pass 1: exact (case-insensitive, normalized punctuation) match on known header names
  for (const target of exactKeys) {
    const cleanTarget = target.trim().toLowerCase();
    const normTarget = cleanTarget.replace(/[\s*()_\-\/]/g, '');
    for (const [hdr, val] of rowEntries) {
      const cleanHdr = hdr.trim().toLowerCase();
      const normHdr = cleanHdr.replace(/[\s*()_\-\/]/g, '');
      if (cleanHdr === cleanTarget || normHdr === normTarget) {
        return val;
      }
    }
  }

  // Pass 2: safe full-token / prefix match avoiding ambiguous 1-word collisions
  for (const token of fallbackTokens) {
    const lowTok = token.toLowerCase();
    for (const [hdr, val] of rowEntries) {
      const lowHdr = hdr.trim().toLowerCase();
      if (lowHdr.includes(lowTok)) {
        return val;
      }
    }
  }

  return '';
}

export default function CustomerBulkEntry({ onBack, onNavigateToCustomers, onClose }: CustomerBulkEntryProps) {
  const [sansthaDefaults, setSansthaDefaults] = useState<SansthaDefaults | null>(null);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [isHoAdmin, setIsHoAdmin] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [defaultOpeningRegDate, setDefaultOpeningRegDate] = useState<string>(() => getFallbackOpeningDate());
  const [batchRegistrationDate, setBatchRegistrationDate] = useState<string>(() => getFallbackOpeningDate());
  const [draftLimitWarning, setDraftLimitWarning] = useState<boolean>(false);

  const [rows, setRows] = useState<BulkCustomerRow[]>(() => {
    const fallbackReg = getFallbackOpeningDate();
    try {
      const saved = localStorage.getItem(STORAGE_DRAFT_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((r: any) => ({
            ...r,
            registrationDate: r.registrationDate || fallbackReg,
          }));
        }
      }
    } catch {
      // ignore corrupted draft
    }
    return Array.from({ length: 10 }, () => createEmptyRow(undefined, null, fallbackReg));
  });

  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [filterMode, setFilterMode] = useState<'all' | 'valid' | 'invalid'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [nextCifPreview, setNextCifPreview] = useState('CIF000001');
  const [lastDraftSavedTime, setLastDraftSavedTime] = useState<string | null>(null);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Live Server Duplicates Cache (keyed strictly by clientRowId = row.id)
  const [serverErrorsMap, setServerErrorsMap] = useState<Record<string, string[]>>({});
  const [isValidatingServer, setIsValidatingServer] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Saving States
  const [isSaving, setIsSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<string>('');
  const [saveResultModal, setSaveResultModal] = useState<{
    isOpen: boolean;
    success: boolean;
    batchNumber: string;
    importedCount: number;
    updatedCount: number;
    skippedCount: number;
    startCif: string;
    endCif: string;
    message: string;
  } | null>(null);

  // Quick-fill popover state
  const [quickFillAddress, setQuickFillAddress] = useState('');
  const [quickFillVillage, setQuickFillVillage] = useState('');
  const [quickFillTaluka, setQuickFillTaluka] = useState('');
  const [quickFillDistrict, setQuickFillDistrict] = useState('');
  const [quickFillMode, setQuickFillMode] = useState<'OnlyBlank' | 'OverwriteAll'>('OnlyBlank');
  const [showQuickFill, setShowQuickFill] = useState(false);

  // 1-Click Server-Side Bulk Address Update Modal (ALL DB Customers)
  const [showDbAddressModal, setShowDbAddressModal] = useState(false);
  const [dbAddrBranchId, setDbAddrBranchId] = useState<string>('all');
  const [dbAddrAddress, setDbAddrAddress] = useState('');
  const [dbAddrVillage, setDbAddrVillage] = useState('');
  const [dbAddrTaluka, setDbAddrTaluka] = useState('');
  const [dbAddrDistrict, setDbAddrDistrict] = useState('');
  const [dbAddrMode, setDbAddrMode] = useState<'OnlyBlank' | 'OverwriteAll'>('OnlyBlank');
  const [dbAddrPreview, setDbAddrPreview] = useState<{
    totalMatchingCustomers: number;
    willUpdateCount: number;
    unchangedCount: number;
    updateMode: string;
    sampleCustomers: any[];
  } | null>(null);
  const [isLoadingDbAddrPreview, setIsLoadingDbAddrPreview] = useState(false);
  const [isApplyingDbAddr, setIsApplyingDbAddr] = useState(false);

  // Existing Customers Load Modal State
  const [showExistingModal, setShowExistingModal] = useState(false);
  const [existingSearch, setExistingSearch] = useState('');
  const [existingOnlyIncomplete, setExistingOnlyIncomplete] = useState(false);
  const [existingOnlyNonOpeningDate, setExistingOnlyNonOpeningDate] = useState(false);
  const [existingPage, setExistingPage] = useState(1);
  const [existingTotalMatching, setExistingTotalMatching] = useState(0);
  const [existingLimit, setExistingLimit] = useState(50);
  const [existingBranchFilter, setExistingBranchFilter] = useState<string>('all');
  const [existingCustomersList, setExistingCustomersList] = useState<any[]>([]);
  const [selectedExistingIds, setSelectedExistingIds] = useState<Set<number>>(new Set());
  const [isLoadingExisting, setIsLoadingExisting] = useState(false);
  const [isLoadingAllExisting, setIsLoadingAllExisting] = useState(false);

  const loadMetadata = useCallback(async (applyFreshDefaults = false) => {
    try {
      const res = await axios.get('/api/CustomerBulk/meta');
      if (res.data?.nextCif) {
        setNextCifPreview(res.data.nextCif);
      }
      if (Array.isArray(res.data?.branches)) {
        setBranches(res.data.branches);
      }
      setIsHoAdmin(Boolean(res.data?.isHoAdmin));
      const opBranch = res.data?.operatingBranchId ? String(res.data.operatingBranchId) : '';
      setSelectedBranchId((prev) => prev || opBranch);

      const resolvedOpeningDate: string =
        res.data?.defaultOpeningRegistrationDate && isValidCalendarIsoDate(res.data.defaultOpeningRegistrationDate)
          ? res.data.defaultOpeningRegistrationDate
          : getFallbackOpeningDate();
      setDefaultOpeningRegDate(resolvedOpeningDate);
      if (applyFreshDefaults) {
        setBatchRegistrationDate(resolvedOpeningDate);
      }

      const s = res.data?.sansthaDefaults;
      if (s) {
        setSansthaDefaults(s);
        setQuickFillAddress((prev) => prev || s.address || '');
        setQuickFillVillage((prev) => prev || s.village || '');
        setQuickFillTaluka((prev) => prev || s.taluka || '');
        setQuickFillDistrict((prev) => prev || s.district || '');
      }

      if (applyFreshDefaults) {
        setRows((prevRows) => {
          const isFresh = prevRows.every(
            (r) => !r.isExisting && !r.firstName && !r.lastName && !r.mobileNo && !r.aadhaarNo
          );
          if (!isFresh) {
            return prevRows.map((r) => ({
              ...r,
              registrationDate: r.registrationDate || resolvedOpeningDate,
            }));
          }
          return prevRows.map((r) => ({
            ...r,
            registrationDate: resolvedOpeningDate,
            occupation: r.occupation || 'शेती',
            birthDate: r.birthDate || DEFAULT_BIRTH_DATE,
            address: r.address || s?.address || '',
            village: r.village || s?.village || '',
            taluka: r.taluka || s?.taluka || '',
            district: r.district || s?.district || '',
          }));
        });
      }
    } catch {
      // silent metadata error handled elsewhere
    }
  }, []);

  useEffect(() => {
    loadMetadata(true);
  }, [loadMetadata]);

  // Warn before tab unload if unsaved changes exist
  const hasUnsavedChanges = useMemo(
    () => rows.some((r) => (r.isExisting ? r.isDirty : isRowContentPresent(r))),
    [rows]
  );

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  // AUTO-SAVE DRAFT ONLY FOR NEW (NON-EXISTING) ROWS (Debounced + Ghost Draft Cleanup)
  useEffect(() => {
    const timer = setTimeout(() => {
      const draftNewRows = rows.filter((r) => !r.isExisting && isRowContentPresent(r));
      if (draftNewRows.length === 0) {
        localStorage.removeItem(STORAGE_DRAFT_KEY);
        setLastDraftSavedTime(null);
        setDraftLimitWarning(false);
      } else if (draftNewRows.length <= 250) {
        try {
          localStorage.setItem(STORAGE_DRAFT_KEY, JSON.stringify(draftNewRows));
          const now = new Date();
          setLastDraftSavedTime(
            now.toLocaleTimeString('mr-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          );
          setDraftLimitWarning(false);
        } catch (e) {
          console.error('Draft save failed', e);
        }
      } else {
        setDraftLimitWarning(true);
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [rows]);

  // Reset pagination when filter or search changes
  useEffect(() => {
    setCurrentPage(1);
  }, [filterMode, searchQuery, pageSize]);

  // Original index lookup map (prevents filtered-index mismatch bugs!)
  const rowIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((r, i) => map.set(r.id, i));
    return map;
  }, [rows]);

  // REAL-TIME CLIENT-SIDE VALIDATION (Decoupled from serverErrorsMap to prevent stale save closures!)
  const clientValidations = useMemo(() => {
    const valMap = new Map<string, RowValidation>();

    const mobileFreq: Record<string, number> = {};
    const aadhaarFreq: Record<string, number> = {};
    const panFreq: Record<string, number> = {};
    const ckycFreq: Record<string, number> = {};
    const legacyFreq: Record<string, number> = {};
    const existingIdFreq: Record<number, number> = {};

    const resolveClientBranchKey = (r: BulkCustomerRow) =>
      r.branchID && r.branchID > 0 ? String(r.branchID) : (selectedBranchId || '0');

    rows.forEach((r) => {
      const mob = r.mobileNo.trim();
      const aadh = r.aadhaarNo.trim();
      const pan = r.panNo.trim().toUpperCase();
      const ckyc = r.ckycNo.trim();
      const leg = r.legacyCustomerNo.trim().toUpperCase();

      if (r.customerID && r.customerID > 0) {
        existingIdFreq[r.customerID] = (existingIdFreq[r.customerID] || 0) + 1;
      }
      if (mob) mobileFreq[mob] = (mobileFreq[mob] || 0) + 1;
      if (aadh) aadhaarFreq[aadh] = (aadhaarFreq[aadh] || 0) + 1;
      if (pan) panFreq[pan] = (panFreq[pan] || 0) + 1;
      if (ckyc) ckycFreq[ckyc] = (ckycFreq[ckyc] || 0) + 1;
      if (leg) {
        const legKey = `${resolveClientBranchKey(r)}::${leg}`;
        legacyFreq[legKey] = (legacyFreq[legKey] || 0) + 1;
      }
    });

    const todayStr = getLocalIsoDate();
    const eighteenYearsAgo = new Date();
    eighteenYearsAgo.setFullYear(eighteenYearsAgo.getFullYear() - 18);

    rows.forEach((r) => {
      const errors: string[] = [];
      const warnings: string[] = [];

      const isBlankNewRow = !r.isExisting && !isRowContentPresent(r);
      if (isBlankNewRow) {
        errors.push('पहिले नाव आणि आडनाव आवश्यक आहे.');
      } else {
        if (r.customerID && r.customerID > 0 && existingIdFreq[r.customerID] > 1) {
          errors.push('हा विद्यमान खातेदार ग्रिडमध्ये एकापेक्षा जास्त वेळा आला आहे.');
        }

        if (!r.firstName.trim()) errors.push('पहिले नाव आवश्यक आहे (First name is required).');
        if (!r.lastName.trim()) errors.push('आडनाव आवश्यक आहे (Last name is required).');

        checkMaxLen(r.firstName, 50, 'पहिले नाव', errors);
        checkMaxLen(r.middleName, 50, 'मधले नाव', errors);
        checkMaxLen(r.lastName, 50, 'आडनाव', errors);
        checkMaxLen(r.firstNameEng, 50, 'First Name (Eng)', errors);
        checkMaxLen(r.middleNameEng, 50, 'Middle Name (Eng)', errors);
        checkMaxLen(r.lastNameEng, 50, 'Last Name (Eng)', errors);
        checkMaxLen(r.legacyCustomerNo, 50, 'जुना खातेदार क्र.', errors);
        checkMaxLen(r.village, 100, 'गाव / शहर', errors);
        checkMaxLen(r.taluka, 100, 'तालुका', errors);
        checkMaxLen(r.district, 100, 'जिल्हा', errors);
        checkMaxLen(r.address, 500, 'पत्ता', errors);
        checkMaxLen(r.occupation, 100, 'व्यवसाय', errors);
        checkMaxLen(r.nomineeName, 150, 'वारसदार नाव', errors);
        checkMaxLen(r.nomineeRelation, 50, 'वारसदार नाते', errors);
        checkMaxLen(r.email, 150, 'ईमेल', errors);

        if (r.invalidBranchCode) {
          errors.push(`अवैध शाखा कोड '${r.invalidBranchCode}' (कृपया वैध शाखा निवडा).`);
        }

        const mob = r.mobileNo.trim();
        if (mob) {
          if (!MOBILE_REGEX.test(mob)) {
            errors.push('मोबाईल नंबर १० अंकी वैध असावा (६-९ ने सुरू).');
          } else if (mobileFreq[mob] > 1) {
            warnings.push(`मोबाईल नंबर '${mob}' ग्रिडमध्ये एकापेक्षा जास्त खातेदारांकडे आहे (कुटुंबातील सदस्य असल्यास पुढे जतन करता येईल).`);
          }
        }

        const aadh = r.aadhaarNo.trim();
        if (aadh) {
          const aCheck = isValidAadhaar(aadh);
          if (!aCheck.isValid) {
            errors.push(aCheck.error || 'आधार क्रमांक १२ अंकी वैध असावा.');
          } else if (aadhaarFreq[aadh] > 1) {
            errors.push(`आधार क्रमांक '${aadh}' ग्रिडमध्ये पुनरावृत्ती (Duplicate) झाला आहे.`);
          }
        }

        const pan = r.panNo.trim().toUpperCase();
        if (pan) {
          const pCheck = isValidPAN(pan);
          if (!pCheck.isValid) {
            errors.push(pCheck.error || 'पॅन नंबर १० अक्षरी वैध फॉरमॅटमध्ये असावा (उदा. ABCDE1234F).');
          } else if (panFreq[pan] > 1) {
            errors.push(`पॅन नंबर '${pan}' ग्रिडमध्ये पुनरावृत्ती (Duplicate) झाला आहे.`);
          }
        }

        const ckyc = r.ckycNo.trim();
        if (ckyc) {
          if (!CKYC_REGEX.test(ckyc)) {
            errors.push('सी-केवायसी क्रमांक १४ अंकी असावा.');
          } else if (ckycFreq[ckyc] > 1) {
            errors.push(`CKYC क्रमांक '${ckyc}' ग्रिडमध्ये पुनरावृत्ती झाला आहे.`);
          }
        }

        const leg = r.legacyCustomerNo.trim().toUpperCase();
        if (leg) {
          const legKey = `${resolveClientBranchKey(r)}::${leg}`;
          if (legacyFreq[legKey] > 1) {
            errors.push(`जुना खातेदार क्र. '${r.legacyCustomerNo.trim()}' या शाखेतील ग्रिडमध्ये पुनरावृत्ती झाला आहे.`);
          }
        }

        const email = r.email.trim();
        if (email && !EMAIL_REGEX.test(email)) {
          errors.push('ईमेल फॉरमॅट अवैध आहे.');
        }

        if (!CUSTOMER_TYPES.includes(r.customerType as any)) {
          errors.push(`खातेदार प्रकार '${r.customerType}' अवैध आहे.`);
        }
        if (!KYC_STATUSES.includes(r.kycStatus as any)) {
          errors.push(`केवायसी स्थिती '${r.kycStatus}' अवैध आहे.`);
        }
        if (!RISK_CATEGORIES.includes(r.riskCategory as any)) {
          errors.push(`जोखीम वर्ग '${r.riskCategory}' अवैध आहे.`);
        }

        if (r.registrationDate) {
          if (!isValidCalendarIsoDate(r.registrationDate)) {
            errors.push('नोंदणी दिनांक अवैध स्वरूपात आहे (वैध तारीख असावी).');
          } else if (r.registrationDate > todayStr) {
            errors.push('नोंदणी दिनांक भविष्यातील असू शकत नाही.');
          }
        }

        if (r.birthDate) {
          if (!isValidCalendarIsoDate(r.birthDate)) {
            errors.push('जन्मतारीख अवैध स्वरूपात आहे (वैध तारीख असावी).');
          } else if (r.birthDate > todayStr) {
            errors.push('जन्मतारीख भविष्यातील असू शकत नाही.');
          } else if (new Date(r.birthDate) > eighteenYearsAgo) {
            warnings.push('खातेदार अल्पवयीन (वय १८ पेक्षा कमी - Minor) आहे.');
          }
        }

        if (r.nomineeName?.trim() && !r.nomineeRelation?.trim()) {
          warnings.push('वारसदाराचे नाव भरले आहे, नाते (Relation) भरणे उचित ठरेल.');
        }
      }

      valMap.set(r.id, {
        isValid: errors.length === 0,
        errors,
        warnings,
      });
    });

    return valMap;
  }, [rows, selectedBranchId]);

  const validations = useMemo(() => {
    const merged = new Map<string, RowValidation>();
    clientValidations.forEach((cv, id) => {
      const serverErrs = serverErrorsMap[id];
      if (serverErrs && serverErrs.length > 0) {
        const combined = [...cv.errors];
        serverErrs.forEach((serr) => {
          if (!combined.includes(serr)) combined.push(serr);
        });
        merged.set(id, { isValid: false, errors: combined, warnings: cv.warnings });
      } else {
        merged.set(id, cv);
      }
    });
    return merged;
  }, [clientValidations, serverErrorsMap]);

  // KPI Counts & Actionable Saveable Count
  const { totalRows, validRows, invalidRows, saveableValidCount } = useMemo(() => {
    let valid = 0;
    let invalid = 0;
    let saveable = 0;
    rows.forEach((r) => {
      const v = validations.get(r.id);
      if (v?.isValid) {
        valid++;
        if (!r.customerID || r.customerID <= 0 || r.isDirty) {
          saveable++;
        }
      } else {
        invalid++;
      }
    });
    return {
      totalRows: rows.length,
      validRows: valid,
      invalidRows: invalid,
      saveableValidCount: saveable,
    };
  }, [rows, validations]);

  const newRowCifMap = useMemo(() => {
    const map = new Map<string, string>();
    let baseNum = 1;
    let prefix = 'CIF';
    let padLen = 6;

    if (nextCifPreview) {
      const letters = nextCifPreview.match(/^[A-Za-z]+/)?.[0] || 'CIF';
      const digits = nextCifPreview.replace(/\D/g, '');
      prefix = letters;
      if (digits) {
        baseNum = parseInt(digits, 10);
        padLen = digits.length;
      }
    }

    let maxExistingCifNum = 0;
    rows.forEach((r) => {
      if (r.cifNo && r.cifNo.startsWith(prefix)) {
        const num = parseInt(r.cifNo.substring(prefix.length), 10);
        if (!isNaN(num) && num > maxExistingCifNum) {
          maxExistingCifNum = num;
        }
      }
    });

    let currentNewNum = Math.max(baseNum, maxExistingCifNum + 1);
    rows.forEach((r) => {
      if (!r.customerID || r.customerID <= 0) {
        map.set(r.id, `${prefix}${String(currentNewNum).padStart(padLen, '0')}`);
        currentNewNum++;
      }
    });
    return map;
  }, [rows, nextCifPreview]);

  // DEBOUNCED SERVER DUPLICATE & FIELD VALIDATION (Full field parity + branch-scoped)
  const validateWithServer = useCallback(async (sourceRows: BulkCustomerRow[]) => {
    const parsedBranchId = selectedBranchId && Number(selectedBranchId) > 0 ? Number(selectedBranchId) : undefined;
    const candidateRows = sourceRows
      .map((r, i) => ({
        rowIndex: i + 1,
        clientRowId: r.id,
        customerID: r.customerID || 0,
        branchID: r.branchID && r.branchID > 0 ? r.branchID : (r.customerID ? undefined : parsedBranchId),
        registrationDate: r.registrationDate && isValidCalendarIsoDate(r.registrationDate) ? r.registrationDate : null,
        firstName: r.firstName,
        middleName: r.middleName,
        lastName: r.lastName,
        firstNameEng: r.firstNameEng,
        middleNameEng: r.middleNameEng,
        lastNameEng: r.lastNameEng,
        mobileNo: r.mobileNo,
        aadhaarNo: r.aadhaarNo,
        panNo: r.panNo,
        ckycNo: r.ckycNo,
        legacyCustomerNo: r.legacyCustomerNo,
        email: r.email,
        gender: r.gender,
        birthDate: r.birthDate && isValidCalendarIsoDate(r.birthDate) ? r.birthDate : null,
        address: r.address,
        village: r.village,
        taluka: r.taluka,
        district: r.district,
        occupation: r.occupation,
        nomineeName: r.nomineeName,
        nomineeRelation: r.nomineeRelation,
        customerType: r.customerType,
        kycStatus: r.kycStatus,
        riskCategory: r.riskCategory,
      }))
      .filter(
        (r, idx) =>
          (!sourceRows[idx]?.isExisting || Boolean(sourceRows[idx]?.isDirty)) &&
          Boolean(r.firstName || r.lastName || r.mobileNo || r.aadhaarNo || r.panNo || r.ckycNo || r.legacyCustomerNo)
      );

    if (candidateRows.length === 0) {
      setServerErrorsMap({});
      return {};
    }

    try {
      setIsValidatingServer(true);
      const errMap: Record<string, string[]> = {};
      const chunkSize = 500;
      for (let i = 0; i < candidateRows.length; i += chunkSize) {
        const chunk = candidateRows.slice(i, i + chunkSize);
        const res = await axios.post('/api/CustomerBulk/validate-live', chunk, {
          params: parsedBranchId ? { branchId: parsedBranchId } : undefined
        });
        if (res.data?.results) {
          res.data.results.forEach((item: any) => {
            if (!item.isValid && item.errors?.length > 0 && item.clientRowId) {
              errMap[item.clientRowId] = item.errors;
            }
          });
        }
      }
      setServerErrorsMap(errMap);
      return errMap;
    } catch (e) {
      console.error('Server validation error', e);
      return {};
    } finally {
      setIsValidatingServer(false);
    }
  }, [selectedBranchId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      validateWithServer(rows);
    }, 900);
    return () => clearTimeout(timer);
  }, [rows, validateWithServer]);

  // ROW MANIPULATION ACTIONS
  const handleAddRows = (count: number) => {
    const targetRegDate = batchRegistrationDate || defaultOpeningRegDate;
    const newRows = Array.from({ length: count }, () => createEmptyRow(undefined, sansthaDefaults, targetRegDate));
    setRows((prev) => [...prev, ...newRows]);
  };

  const handleBatchRegDateChange = (nextDate: string) => {
    const prevBatchDate = batchRegistrationDate;
    setBatchRegistrationDate(nextDate);
    if (!nextDate || !isValidCalendarIsoDate(nextDate)) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.isExisting) return r;
        if (!r.registrationDate || r.registrationDate === prevBatchDate || !isRowContentPresent(r)) {
          return { ...r, registrationDate: nextDate };
        }
        return r;
      })
    );
  };

  const applyRegistrationDateToAll = (targetDate: string, label?: string) => {
    if (!targetDate || !isValidCalendarIsoDate(targetDate)) {
      toast.error('कृपया वैध नोंदणी दिनांक निवडा.');
      return;
    }
    setBatchRegistrationDate(targetDate);
    setRows((prev) =>
      prev.map((r) => {
        if (selectedRowIds.size > 0 && !selectedRowIds.has(r.id)) return r;
        const changed = r.registrationDate !== targetDate;
        return {
          ...r,
          registrationDate: targetDate,
          isDirty: r.isDirty || changed,
        };
      })
    );
    if (showQuickFill) setShowQuickFill(false);
    toast.success(
      `${label || formatDisplayDateShort(targetDate)} हा नोंदणी दिनांक ${
        selectedRowIds.size > 0 ? `${selectedRowIds.size} निवडलेल्या` : 'सर्व'
      } ओळींना लागू केला!`
    );
  };

  const handleDeleteRow = (id: string) => {
    const targetRegDate = batchRegistrationDate || defaultOpeningRegDate;
    if (rows.length <= 1) {
      setRows([createEmptyRow(undefined, sansthaDefaults, targetRegDate)]);
      setServerErrorsMap({});
      return;
    }
    setRows((prev) => prev.filter((r) => r.id !== id));
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setServerErrorsMap((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleDeleteSelected = () => {
    const visibleSelectedIds = new Set(
      filteredRows.filter((r) => selectedRowIds.has(r.id)).map((r) => r.id)
    );
    if (visibleSelectedIds.size === 0) return;
    if (!window.confirm(`तुम्हाला निवडलेल्या ${visibleSelectedIds.size} ओळी हटवायच्या आहेत का?`)) return;

    const targetRegDate = batchRegistrationDate || defaultOpeningRegDate;
    setRows((prev) => {
      const remaining = prev.filter((r) => !visibleSelectedIds.has(r.id));
      return remaining.length > 0 ? remaining : [createEmptyRow(undefined, sansthaDefaults, targetRegDate)];
    });
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      visibleSelectedIds.forEach((id) => next.delete(id));
      return next;
    });
  };

  const handleClearAll = () => {
    if (!window.confirm('तुम्हाला सर्व डेटा साफ करायचा आहे का? जतन न केलेला डेटा नष्ट होईल.')) return;
    const targetRegDate = batchRegistrationDate || defaultOpeningRegDate;
    localStorage.removeItem(STORAGE_DRAFT_KEY);
    setRows(Array.from({ length: 10 }, () => createEmptyRow(undefined, sansthaDefaults, targetRegDate)));
    setSelectedRowIds(new Set());
    setServerErrorsMap({});
    setLastDraftSavedTime(null);
    setDraftLimitWarning(false);
  };

  const handleCellChange = (id: string, field: keyof BulkCustomerRow, value: any) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const updated: BulkCustomerRow = { ...r, [field]: value, isDirty: true };

        if (field === 'panNo' && typeof value === 'string') {
          updated.panNo = value.toUpperCase();
        }

        // Auto-transliterate ONLY if English field is empty or still matches the prior auto-transliteration
        if (field === 'firstName' && typeof value === 'string') {
          if (!r.firstNameEng.trim() || r.firstNameEng === transliterateMarathi(r.firstName)) {
            updated.firstNameEng = transliterateMarathi(value);
          }
        }
        if (field === 'middleName' && typeof value === 'string') {
          if (!r.middleNameEng.trim() || r.middleNameEng === transliterateMarathi(r.middleName)) {
            updated.middleNameEng = transliterateMarathi(value);
          }
        }
        if (field === 'lastName' && typeof value === 'string') {
          if (!r.lastNameEng.trim() || r.lastNameEng === transliterateMarathi(r.lastName)) {
            updated.lastNameEng = transliterateMarathi(value);
          }
        }

        return updated;
      })
    );

    // Clear stale server error immediately upon edit
    setServerErrorsMap((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleAutoFillEnglishNames = () => {
    setRows((prev) =>
      prev.map((r) => {
        if (selectedRowIds.size > 0 && !selectedRowIds.has(r.id)) return r;
        if (!r.firstName && !r.middleName && !r.lastName) return r;

        const newFirstEng = r.firstName ? transliterateMarathi(r.firstName) : r.firstNameEng;
        const newMidEng = r.middleName ? transliterateMarathi(r.middleName) : r.middleNameEng;
        const newLastEng = r.lastName ? transliterateMarathi(r.lastName) : r.lastNameEng;
        const changed = newFirstEng !== r.firstNameEng || newMidEng !== r.middleNameEng || newLastEng !== r.lastNameEng;

        return {
          ...r,
          firstNameEng: newFirstEng,
          middleNameEng: newMidEng,
          lastNameEng: newLastEng,
          isDirty: r.isDirty || changed,
        };
      })
    );

    toast.success(
      `मराठी नावांवरून इंग्रजी स्पेलिंग तयार केले! (${selectedRowIds.size > 0 ? selectedRowIds.size + ' निवडलेल्या' : 'सर्व'} ओळी तपासल्या)`
    );
    if (showQuickFill) setShowQuickFill(false);
  };

  const applyAddressValuesToGrid = (
    addrVal: string,
    villVal: string,
    talVal: string,
    distVal: string,
    mode: 'OnlyBlank' | 'OverwriteAll',
    successPrefix: string
  ) => {
    const cleanAddr = addrVal.trim();
    const cleanVill = villVal.trim();
    const cleanTal = talVal.trim();
    const cleanDist = distVal.trim();

    if (!cleanAddr && !cleanVill && !cleanTal && !cleanDist) {
      toast.error('कृपया पत्ता, गाव, तालुका किंवा जिल्हा यापैकी किमान एक फील्ड भरा.');
      return;
    }

    const overwriteAll = mode === 'OverwriteAll';
    const hasSelection = selectedRowIds.size > 0;
    let touchedCount = 0;

    setRows((prev) =>
      prev.map((r) => {
        if (hasSelection && !selectedRowIds.has(r.id)) return r;
        let changed = false;
        let nextAddress = r.address;
        let nextVillage = r.village;
        let nextTaluka = r.taluka;
        let nextDistrict = r.district;

        if (cleanAddr && (overwriteAll || !r.address?.trim()) && r.address?.trim() !== cleanAddr) {
          nextAddress = cleanAddr;
          changed = true;
        }
        if (cleanVill && (overwriteAll || !r.village?.trim()) && r.village?.trim() !== cleanVill) {
          nextVillage = cleanVill;
          changed = true;
        }
        if (cleanTal && (overwriteAll || !r.taluka?.trim()) && r.taluka?.trim() !== cleanTal) {
          nextTaluka = cleanTal;
          changed = true;
        }
        if (cleanDist && (overwriteAll || !r.district?.trim()) && r.district?.trim() !== cleanDist) {
          nextDistrict = cleanDist;
          changed = true;
        }

        if (!changed) return r;
        touchedCount++;
        return {
          ...r,
          address: nextAddress,
          village: nextVillage,
          taluka: nextTaluka,
          district: nextDistrict,
          isDirty: true,
        };
      })
    );

    setShowQuickFill(false);
    if (touchedCount > 0) {
      toast.success(
        `${successPrefix} (${touchedCount} ओळी अपडेट झाल्या — सेव्ह करण्यासाठी 'जतन करा' वर क्लिक करा).`
      );
    } else {
      toast('निवडलेल्या मोडनुसार कोणत्याही ओळीत बदल आवश्यक नव्हता (सर्व ओळी आधीच भरलेल्या आहेत).');
    }
  };

  const applyQuickFill = () => {
    applyAddressValuesToGrid(
      quickFillAddress,
      quickFillVillage,
      quickFillTaluka,
      quickFillDistrict,
      quickFillMode,
      quickFillMode === 'OnlyBlank'
        ? 'कस्टम पत्ता माहिती फक्त रिकाम्या ओळींना लागू केली'
        : 'कस्टम पत्ता माहिती सर्व ओळींना लागू केली'
    );
  };

  const applySansthaAddressToAll = () => {
    if (!sansthaDefaults) return;
    applyAddressValuesToGrid(
      sansthaDefaults.address || '',
      sansthaDefaults.village || '',
      sansthaDefaults.taluka || '',
      sansthaDefaults.district || '',
      quickFillMode,
      quickFillMode === 'OnlyBlank'
        ? 'संस्थेचा पत्ता फक्त रिकाम्या ओळींना लागू केला'
        : 'संस्थेचा पत्ता सर्व ओळींना लागू केला'
    );
  };

  // 1-CLICK SERVER-SIDE BULK ADDRESS UPDATE HANDLERS (ALL DB CUSTOMERS)
  const openDbAddressModal = () => {
    setShowQuickFill(false);
    setDbAddrAddress((prev) => prev || sansthaDefaults?.address || '');
    setDbAddrVillage((prev) => prev || sansthaDefaults?.village || '');
    setDbAddrTaluka((prev) => prev || sansthaDefaults?.taluka || '');
    setDbAddrDistrict((prev) => prev || sansthaDefaults?.district || '');
    setDbAddrBranchId(isHoAdmin ? 'all' : (selectedBranchId || 'all'));
    setDbAddrPreview(null);
    setShowDbAddressModal(true);
  };

  const buildDbAddressPayload = () => ({
    branchID: isHoAdmin && dbAddrBranchId !== 'all' ? Number(dbAddrBranchId) : undefined,
    address: dbAddrAddress.trim() || null,
    village: dbAddrVillage.trim() || null,
    taluka: dbAddrTaluka.trim() || null,
    district: dbAddrDistrict.trim() || null,
    updateMode: dbAddrMode,
  });

  const handlePreviewDbAddress = async () => {
    if (!dbAddrAddress.trim() && !dbAddrVillage.trim() && !dbAddrTaluka.trim() && !dbAddrDistrict.trim()) {
      toast.error('कृपया पत्ता, गाव, तालुका किंवा जिल्हा यापैकी किमान एक फील्ड भरा.');
      return;
    }
    setIsLoadingDbAddrPreview(true);
    try {
      const res = await axios.post('/api/CustomerBulk/bulk-update-address/preview', buildDbAddressPayload());
      setDbAddrPreview(res.data);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'प्रिव्ह्यू तपासताना त्रुटी आली.');
    } finally {
      setIsLoadingDbAddrPreview(false);
    }
  };

  const handleApplyDbAddress = async () => {
    if (!dbAddrAddress.trim() && !dbAddrVillage.trim() && !dbAddrTaluka.trim() && !dbAddrDistrict.trim()) {
      toast.error('कृपया पत्ता, गाव, तालुका किंवा जिल्हा यापैकी किमान एक फील्ड भरा.');
      return;
    }

    const modeDesc = dbAddrMode === 'OverwriteAll'
      ? 'सर्व खातेदारांचा पत्ता ओव्हरराईट (Overwrite All)'
      : 'फक्त रिकामा पत्ता असलेले खातेदार (Only Blank)';
    const previewNote = dbAddrPreview
      ? `\nअपडेट होणारे खातेदार: ${dbAddrPreview.willUpdateCount} / ${dbAddrPreview.totalMatchingCustomers}`
      : '';
    if (!window.confirm(`डेटाबेसमधील सर्व जुळणाऱ्या खातेदारांचा पत्ता एकाच वेळी अपडेट करायचा का?\nमोड: ${modeDesc}${previewNote}`)) {
      return;
    }

    setIsApplyingDbAddr(true);
    try {
      const payload = buildDbAddressPayload();
      const res = await axios.post('/api/CustomerBulk/bulk-update-address', payload);
      if (res.data?.success) {
        invalidateApiCache('/api/customers');
        toast.success(res.data.message || 'सर्व खातेदारांचा पत्ता यशस्वीरित्या अद्ययावत झाला!');

        // Sync any already-loaded existing rows in the grid (keeping isDirty untouched since DB is now saved)
        const targetBranchNum = isHoAdmin && dbAddrBranchId !== 'all' ? Number(dbAddrBranchId) : null;
        const overwriteAll = dbAddrMode === 'OverwriteAll';
        setRows((prev) =>
          prev.map((r) => {
            if (!r.isExisting) return r;
            if (targetBranchNum && r.branchID && r.branchID !== targetBranchNum) return r;
            return {
              ...r,
              address: payload.address && (overwriteAll || !r.address?.trim()) ? payload.address : r.address,
              village: payload.village && (overwriteAll || !r.village?.trim()) ? payload.village : r.village,
              taluka: payload.taluka && (overwriteAll || !r.taluka?.trim()) ? payload.taluka : r.taluka,
              district: payload.district && (overwriteAll || !r.district?.trim()) ? payload.district : r.district,
            };
          })
        );

        setShowDbAddressModal(false);
        setDbAddrPreview(null);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'सर्व खातेदारांचा पत्ता अपडेट करताना त्रुटी आली.');
    } finally {
      setIsApplyingDbAddr(false);
    }
  };

  // EXISTING CUSTOMERS LOAD / BULK EDIT HANDLERS
  const mapExistingCustomerListToGridRows = (chosen: any[]): BulkCustomerRow[] => {
    const sorted = [...chosen].sort((a, b) => {
      if (a.cifNo && b.cifNo) {
        return a.cifNo.localeCompare(b.cifNo, undefined, { numeric: true });
      }
      return (a.customerID || 0) - (b.customerID || 0);
    });

    const ts = Date.now();
    return sorted.map((c, idx) => ({
      id: `row_${c.customerID}_${idx}_${ts}`,
      customerID: c.customerID,
      branchID: c.branchID || undefined,
      cifNo: c.cifNo || '',
      isExisting: true,
      isDirty: false,
      registrationDate: c.registrationDate ? String(c.registrationDate).substring(0, 10) : defaultOpeningRegDate,
      firstName: c.firstName || '',
      middleName: c.middleName || '',
      lastName: c.lastName || '',
      firstNameEng: c.firstNameEng || '',
      middleNameEng: c.middleNameEng || '',
      lastNameEng: c.lastNameEng || '',
      mobileNo: c.mobileNo || '',
      aadhaarNo: c.aadhaarNo || '',
      panNo: c.panNo || '',
      gender: c.gender || 'Male',
      birthDate: c.birthDate ? String(c.birthDate).substring(0, 10) : '',
      address: c.address || '',
      village: c.village || '',
      taluka: c.taluka || '',
      district: c.district || '',
      occupation: c.occupation || '',
      customerType: normalizeCustomerType(c.customerType || 'Individual'),
      kycStatus: normalizeKycStatus(c.kycStatus || 'Verified'),
      ckycNo: c.ckycNo || '',
      riskCategory: normalizeRiskCategory(c.riskCategory || 'Low'),
      email: c.email || '',
      nomineeName: c.nomineeName || '',
      nomineeRelation: c.nomineeRelation || '',
      legacyCustomerNo: c.legacyCustomerNo || '',
    }));
  };

  const fetchExistingCustomers = async (targetPage = 1, overrideLimit?: number) => {
    setIsLoadingExisting(true);
    try {
      const effectiveLimit = overrideLimit !== undefined ? overrideLimit : existingLimit;
      const isLoadAll = effectiveLimit === 0;
      const targetBranch = isHoAdmin && existingBranchFilter !== 'all' ? existingBranchFilter : undefined;
      const res = await axios.get('/api/CustomerBulk/existing-customers', {
        params: {
          search: existingSearch,
          onlyIncomplete: existingOnlyIncomplete,
          onlyNonOpeningDate: existingOnlyNonOpeningDate,
          page: isLoadAll ? 1 : targetPage,
          limit: effectiveLimit,
          loadAll: isLoadAll,
          branchId: targetBranch,
        },
      });
      const list = res.data?.customers || [];
      setExistingCustomersList(list);
      setExistingPage(res.data?.page || targetPage);
      setExistingTotalMatching(res.data?.totalMatching ?? list.length);
      setSelectedExistingIds(new Set(list.map((c: any) => c.customerID)));
    } catch (err) {
      console.error('Fetch existing customers failed', err);
      toast.error('विद्यमान खातेदार यादी आणताना त्रुटी आली.');
    } finally {
      setIsLoadingExisting(false);
    }
  };

  const handleLoadAllMatchingIntoGrid = async (mode: 'replace' | 'append') => {
    setIsLoadingAllExisting(true);
    try {
      const targetBranch = isHoAdmin && existingBranchFilter !== 'all' ? existingBranchFilter : undefined;
      const res = await axios.get('/api/CustomerBulk/existing-customers', {
        params: {
          search: existingSearch,
          onlyIncomplete: existingOnlyIncomplete,
          onlyNonOpeningDate: existingOnlyNonOpeningDate,
          page: 1,
          limit: 0,
          loadAll: true,
          branchId: targetBranch,
        },
      });
      const allList: any[] = res.data?.customers || [];
      if (allList.length === 0) {
        toast.error('लोड करण्यासाठी एकही जुळणारा खातेदार सापडला नाही.');
        return;
      }

      const existingIdsInGrid = mode === 'append' ? new Set(rows.map((r) => r.customerID).filter(Boolean)) : new Set<number>();
      const filteredAll = allList.filter((c) => !existingIdsInGrid.has(c.customerID));

      if (mode === 'append' && filteredAll.length === 0) {
        toast('सर्व जुळणारे खातेदार आधीच ग्रिडमध्ये लोड केलेले आहेत.');
        setShowExistingModal(false);
        return;
      }

      const mappedRows = mapExistingCustomerListToGridRows(filteredAll);
      if (mode === 'replace') {
        setRows(mappedRows);
        setSelectedRowIds(new Set());
        setCurrentPage(1);
      } else {
        setRows((prev) => {
          const activeRows = prev.filter((r) => r.isExisting || isRowContentPresent(r));
          return [...activeRows, ...mappedRows];
        });
      }

      setShowExistingModal(false);
      toast.success(
        `सर्व ${mappedRows.length} खातेदार एकाच वेळी ग्रिडमध्ये लोड झाले! आता तुम्ही पत्ता किंवा कोणतीही माहिती एडिट करून सेव्ह करू शकता.`
      );
    } catch (err) {
      console.error('Load all existing customers failed', err);
      toast.error('सर्व खातेदार लोड करताना त्रुटी आली.');
    } finally {
      setIsLoadingAllExisting(false);
    }
  };

  const handleLoadExistingIntoGrid = (mode: 'replace' | 'append') => {
    const chosen = existingCustomersList.filter((c) => selectedExistingIds.has(c.customerID));
    if (chosen.length === 0) {
      toast.error('कृपया ग्रिडमध्ये लोड करण्यासाठी किमान एक खातेदार निवडा.');
      return;
    }

    const existingIdsInGrid = mode === 'append' ? new Set(rows.map((r) => r.customerID).filter(Boolean)) : new Set<number>();
    const filteredChosen = chosen.filter((c) => !existingIdsInGrid.has(c.customerID));

    if (mode === 'append' && filteredChosen.length === 0) {
      toast('निवडलेले सर्व खातेदार आधीच ग्रिडमध्ये लोड केलेले आहेत.');
      setShowExistingModal(false);
      return;
    }

    const mappedRows = mapExistingCustomerListToGridRows(filteredChosen);

    if (mode === 'replace') {
      setRows(mappedRows);
      setSelectedRowIds(new Set());
      setCurrentPage(1);
    } else {
      setRows((prev) => {
        const activeRows = prev.filter((r) => r.isExisting || isRowContentPresent(r));
        return [...activeRows, ...mappedRows];
      });
    }

    setShowExistingModal(false);
    toast.success(`${mappedRows.length} विद्यमान खातेदार ग्रिडमध्ये लोड झाले. फक्त बदल केलेल्या नोंदीच अपडेट होतील.`);
  };

  // EXCEL COPY-PASTE SUPPORT (Preserves leading empty tabs, clears stale server errors & maps to original row index)
  const handlePaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    origStartRowIdx: number,
    startField: keyof BulkCustomerRow
  ) => {
    const pasteData = e.clipboardData.getData('text');
    if (!pasteData || (!pasteData.includes('\t') && !pasteData.includes('\n'))) {
      return;
    }

    e.preventDefault();
    const cleanText = pasteData.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const lines = cleanText.split(/\r?\n/);
    if (lines.length === 0) return;

    const fieldOrder: (keyof BulkCustomerRow)[] = [
      'legacyCustomerNo',
      'registrationDate',
      'firstName',
      'middleName',
      'lastName',
      'firstNameEng',
      'middleNameEng',
      'lastNameEng',
      'mobileNo',
      'aadhaarNo',
      'panNo',
      'gender',
      'nomineeName',
      'nomineeRelation',
      'occupation',
      'birthDate',
      'village',
      'taluka',
      'district',
      'address',
      'email',
      'customerType',
      'kycStatus',
      'ckycNo',
      'riskCategory',
    ];

    const startFieldIdx = fieldOrder.indexOf(startField);
    if (startFieldIdx === -1) return;

    const targetRegDate = batchRegistrationDate || defaultOpeningRegDate;
    const touchedIds: string[] = [];

    setRows((prev) => {
      const next = [...prev];
      while (origStartRowIdx + lines.length > next.length) {
        next.push(createEmptyRow(undefined, sansthaDefaults, targetRegDate));
      }

      lines.forEach((line, rOffset) => {
        const targetRowIdx = origStartRowIdx + rOffset;
        if (targetRowIdx >= next.length) return;

        const cells = line.split('\t');
        const currentRow = { ...next[targetRowIdx], isDirty: true };
        touchedIds.push(currentRow.id);

        cells.forEach((cellVal, cOffset) => {
          const targetFieldIdx = startFieldIdx + cOffset;
          if (targetFieldIdx < fieldOrder.length) {
            const fName = fieldOrder[targetFieldIdx];
            let cleanVal = cellVal.trim();
            if (fName === 'panNo') {
              cleanVal = cleanVal.toUpperCase().replace(/[^A-Z0-9]/g, '');
            } else if (fName === 'mobileNo') {
              cleanVal = cleanVal.replace(/\D/g, '');
              if (cleanVal.length === 12 && cleanVal.startsWith('91')) cleanVal = cleanVal.substring(2);
            } else if (fName === 'aadhaarNo' || fName === 'ckycNo') {
              cleanVal = cleanVal.replace(/\D/g, '');
            } else if (fName === 'birthDate') {
              cleanVal = parseExcelDate(cleanVal, currentRow.birthDate, true);
            } else if (fName === 'registrationDate') {
              cleanVal = parseExcelDate(cleanVal, currentRow.registrationDate || targetRegDate, true);
            } else if (fName === 'customerType') {
              cleanVal = normalizeCustomerType(cleanVal);
            } else if (fName === 'kycStatus') {
              cleanVal = normalizeKycStatus(cleanVal);
            } else if (fName === 'riskCategory') {
              cleanVal = normalizeRiskCategory(cleanVal);
            }
            (currentRow as any)[fName] = cleanVal;
          }
        });

        if (currentRow.firstName && !currentRow.firstNameEng) {
          currentRow.firstNameEng = transliterateMarathi(currentRow.firstName);
        }
        if (currentRow.middleName && !currentRow.middleNameEng) {
          currentRow.middleNameEng = transliterateMarathi(currentRow.middleName);
        }
        if (currentRow.lastName && !currentRow.lastNameEng) {
          currentRow.lastNameEng = transliterateMarathi(currentRow.lastName);
        }

        next[targetRowIdx] = currentRow;
      });

      return next;
    });

    if (touchedIds.length > 0) {
      setServerErrorsMap((prev) => {
        const next = { ...prev };
        let changed = false;
        touchedIds.forEach((id) => {
          if (next[id]) {
            delete next[id];
            changed = true;
          }
        });
        return changed ? next : prev;
      });
    }
  };

  // Download Sample Excel Template (with optional BranchCode for Multi-Branch, 31/03 Opening Date & Verhoeff-valid Aadhaar!)
  const handleDownloadSampleTemplate = () => {
    const activeBranch = branches.find((b) => String(b.branchID) === selectedBranchId);
    const sampleData = [
      {
        'शाखा कोड (BranchCode)': activeBranch?.branchCode || '',
        'जुना खातेदार क्र (LegacyCustomerNo)': 'OLD-101',
        'नोंदणी दिनांक (RegistrationDate YYYY-MM-DD)': batchRegistrationDate || defaultOpeningRegDate,
        'पहिले नाव (FirstName) *': 'रमेश',
        'मधले नाव (MiddleName)': 'आनंदराव',
        'आडनाव (LastName) *': 'पाटील',
        'First Name (Eng)': 'Ramesh',
        'Middle Name (Eng)': 'Anandrao',
        'Last Name (Eng)': 'Patil',
        'मोबाईल क्र (MobileNo)': '9822012345',
        'आधार क्र (AadhaarNo)': '234567890124',
        'पॅन क्र (PANNo)': 'ABCDE1234F',
        'लिंग (Gender)': 'Male',
        'वारसदार (NomineeName)': 'सुनिता पाटील',
        'नाते (NomineeRelation)': 'पत्नी',
        'व्यवसाय (Occupation)': 'शेती',
        'जन्मतारीख (BirthDate YYYY-MM-DD)': '1990-01-01',
        'गाव / शहर (Village)': sansthaDefaults?.village || 'सांगली',
        'तालुका (Taluka)': sansthaDefaults?.taluka || 'मिरज',
        'जिल्हा (District)': sansthaDefaults?.district || 'सांगली',
        'पत्ता (Address)': sansthaDefaults?.address || 'मु. पो. सांगली',
        'ईमेल (Email)': 'ramesh.patil@example.com',
        'खातेदार प्रकार (CustomerType)': 'Individual',
        'केवायसी (KYCStatus)': 'Verified',
        'CKYC क्र (CKYCNo)': '',
        'जोखीम (RiskCategory)': 'Low',
      },
    ];

    const ws = XLSX.utils.json_to_sheet(sampleData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Customer_Template');
    XLSX.writeFile(wb, 'Customer_Bulk_Sample_Template.xlsx');
  };

  // Direct Excel/CSV File Upload Parser (UTF-8 Marathi CSV safe via ArrayBuffer, filters blank rows, defaults RegDate to 31/03)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const targetRegDate = batchRegistrationDate || defaultOpeningRegDate;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buf = evt.target?.result;
        if (!(buf instanceof ArrayBuffer)) {
          toast.error('फाइल वाचता आली नाही.');
          return;
        }
        const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true, codepage: 65001 });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const rawJson: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });

        if (!rawJson || rawJson.length === 0) {
          toast.error('निवडलेल्या एक्सेल फाइलमध्ये कोणताही डेटा आढळला नाही.');
          return;
        }

        const importedRows: BulkCustomerRow[] = rawJson
          .map((row: any) => {
            const strVal = (exact: string[], tokens: string[]) => {
              const v = getExactExcelCell(row, exact, tokens);
              return v !== undefined && v !== null ? String(v).trim() : '';
            };

            const fName = strVal(['पहिले नाव (FirstName) *', 'पहिले नाव (FirstName)', 'पहिले नाव', 'FirstName', 'First_Name'], ['पहिले नाव', 'firstname']);
            const mName = strVal(['मधले नाव (MiddleName)', 'मधले नाव', 'MiddleName', 'Middle_Name'], ['मधले नाव', 'middlename']);
            const lName = strVal(['आडनाव (LastName) *', 'आडनाव (LastName)', 'आडनाव', 'LastName', 'Last_Name'], ['आडनाव', 'lastname']);
            const fNameEng = strVal(['First Name (Eng)', 'FirstNameEng', 'नाव इंग्रजीत (FirstNameEng)'], ['firstnameeng', 'first name (eng)']);
            const mNameEng = strVal(
              ['Middle Name (Eng)', 'MiddleNameEng', 'Father / Middle (Eng)', 'वडिलांचे नाव इंग्रजीत (MiddleNameEng)'],
              ['middlenameeng', 'middle name (eng)', 'fathernameeng']
            );
            const lNameEng = strVal(['Last Name (Eng)', 'LastNameEng', 'आडनाव इंग्रजीत (LastNameEng)'], ['lastnameeng', 'last name (eng)']);

            let mob = strVal(['मोबाईल क्र (MobileNo)', 'मोबाईल (MobileNo)', 'MobileNo', 'मोबाईल'], ['मोबाईल', 'mobileno']);
            mob = mob.replace(/\D/g, '');
            if (mob.length === 12 && mob.startsWith('91')) mob = mob.substring(2);

            let aadh = strVal(['आधार क्र (AadhaarNo)', 'AadhaarNo', 'आधार क्रमांक'], ['आधार', 'aadhaar']);
            aadh = aadh.replace(/\D/g, '');

            let pan = strVal(['पॅन क्र (PANNo)', 'PANNo', 'पॅन नंबर', 'PAN'], ['पॅन', 'panno']);
            pan = pan.toUpperCase().replace(/[^A-Z0-9]/g, '');

            const rawGender = strVal(['लिंग (Gender)', 'Gender', 'लिंग'], ['लिंग', 'gender']);
            let gender = 'Male';
            if (rawGender.toLowerCase().startsWith('f') || rawGender.includes('स्त्री')) gender = 'Female';
            else if (rawGender.toLowerCase().startsWith('o') || rawGender.includes('इतर')) gender = 'Other';

            const rawRegVal = getExactExcelCell(
              row,
              ['नोंदणी दिनांक (RegistrationDate YYYY-MM-DD)', 'नोंदणी दिनांक (RegistrationDate)', 'RegistrationDate', 'नोंदणी दिनांक', 'खाते सुरू दिनांक'],
              ['नोंदणी दिनांक', 'registrationdate', 'खाते सुरू दिनांक']
            );
            const regDate = parseExcelDate(rawRegVal, targetRegDate, true);

            const rawBirthVal = getExactExcelCell(
              row,
              ['जन्मतारीख (BirthDate YYYY-MM-DD)', 'जन्मतारीख (BirthDate)', 'BirthDate', 'DOB', 'जन्मतारीख'],
              ['जन्मतारीख', 'birthdate', 'dob']
            );
            const bDate = parseExcelDate(rawBirthVal, DEFAULT_BIRTH_DATE, true);

            const rawBranchCell = strVal(
              ['शाखा कोड (BranchCode)', 'शाखा (Branch)', 'BranchCode', 'Branch', 'BranchID', 'शाखा कोड', 'शाखा'],
              ['branchcode', 'शाखा कोड', 'branchid']
            );
            let resolvedBranchObj: BranchOption | undefined = branches.find((b) => String(b.branchID) === selectedBranchId);
            let rowBranchId: number | undefined = selectedBranchId && Number(selectedBranchId) > 0 ? Number(selectedBranchId) : undefined;
            let invalidBranchCode: string | undefined = undefined;
            if (isHoAdmin && rawBranchCell) {
              const normBranch = rawBranchCell.trim().toLowerCase();
              const matchedBranch = branches.find(
                (b) =>
                  b.branchCode.trim().toLowerCase() === normBranch ||
                  b.branchName.trim().toLowerCase() === normBranch ||
                  String(b.branchID) === normBranch ||
                  b.branchCode.replace(/^0+/, '') === normBranch.replace(/^0+/, '')
              );
              if (matchedBranch) {
                resolvedBranchObj = matchedBranch;
                rowBranchId = matchedBranch.branchID;
              } else {
                invalidBranchCode = rawBranchCell.trim();
              }
            }
            const isHoRowBranch =
              !resolvedBranchObj ||
              resolvedBranchObj.branchType === 'HeadOffice' ||
              resolvedBranchObj.branchID === 1;

            const vill =
              strVal(['गाव / शहर (Village)', 'गाव (Village)', 'Village'], ['गाव', 'village']) ||
              (isHoRowBranch ? sansthaDefaults?.village || '' : '');
            const tal = strVal(['तालुका (Taluka)', 'Taluka', 'तालुका'], ['तालुका', 'taluka']) || sansthaDefaults?.taluka || '';
            const dist = strVal(['जिल्हा (District)', 'District', 'जिल्हा'], ['जिल्हा', 'district']) || sansthaDefaults?.district || '';
            const addr =
              strVal(['पत्ता (Address)', 'Address', 'पत्ता'], ['पत्ता', 'address']) ||
              (isHoRowBranch ? sansthaDefaults?.address || '' : resolvedBranchObj?.address || '');
            const occ = strVal(['व्यवसाय (Occupation)', 'Occupation', 'व्यवसाय'], ['व्यवसाय', 'occupation']) || 'शेती';
            const cType = normalizeCustomerType(strVal(['खातेदार प्रकार (CustomerType)', 'CustomerType'], ['खातेदार प्रकार', 'customertype']));
            const kyc = normalizeKycStatus(strVal(['केवायसी (KYCStatus)', 'केवायसी स्थिती (KYCStatus)', 'KYCStatus'], ['केवायसी', 'kycstatus']));
            const ckyc = strVal(['CKYC क्र (CKYCNo)', 'CKYCNo', 'CKYC'], ['ckyc']).replace(/\D/g, '');
            const risk = normalizeRiskCategory(strVal(['जोखीम (RiskCategory)', 'जोखीम वर्ग (RiskCategory)', 'RiskCategory'], ['जोखीम', 'riskcategory']));
            const email = strVal(['ईमेल (Email)', 'Email', 'ईमेल'], ['ईमेल', 'email']);
            const nomName = strVal(['वारसदार (NomineeName)', 'वारसदार नाव (NomineeName)', 'NomineeName', 'वारसदार नाव'], ['वारसदार', 'nomineename']);
            const nomRel = strVal(['नाते (NomineeRelation)', 'वारसदार नाते (NomineeRelation)', 'NomineeRelation'], ['nomineerelation', 'नाते']);
            const legNo = strVal(['जुना खातेदार क्र (LegacyCustomerNo)', 'LegacyCustomerNo', 'जुना खातेदार क्र'], ['जुना खातेदार', 'legacy']);

            return createEmptyRow(
              {
                isDirty: true,
                branchID: rowBranchId,
                invalidBranchCode,
                registrationDate: regDate,
                firstName: fName,
                middleName: mName,
                lastName: lName,
                firstNameEng: fNameEng || (fName ? transliterateMarathi(fName) : ''),
                middleNameEng: mNameEng || (mName ? transliterateMarathi(mName) : ''),
                lastNameEng: lNameEng || (lName ? transliterateMarathi(lName) : ''),
                mobileNo: mob,
                aadhaarNo: aadh,
                panNo: pan,
                gender,
                birthDate: bDate,
                village: vill,
                taluka: tal,
                district: dist,
                address: addr,
                occupation: occ,
                customerType: cType,
                kycStatus: kyc,
                ckycNo: ckyc,
                riskCategory: risk,
                email,
                nomineeName: nomName,
                nomineeRelation: nomRel,
                legacyCustomerNo: legNo,
              },
              sansthaDefaults,
              targetRegDate
            );
          })
          .filter((r) => isRowContentPresent(r));

        if (importedRows.length === 0) {
          toast.error('फाइलमध्ये वैध खातेदार डेटा असलेली एकही ओळ आढळली नाही (रिकाम्या ओळी वगळल्या).');
          return;
        }

        const hasData = rows.some((r) => isRowContentPresent(r) || r.isExisting);
        if (hasData) {
          const append = window.confirm(
            `एक्सेल फाइलमधून ${importedRows.length} खातेदार सापडले.\n\n[OK] = सध्याच्या ग्रिडमध्ये जोडा (Append)\n[Cancel] = सध्याचा ग्रिड साफ करून हेच खातेदार ठेवा (Replace)`
          );
          if (append) {
            setRows((prev) => [...prev, ...importedRows]);
          } else {
            setRows(importedRows);
            setCurrentPage(1);
          }
        } else {
          setRows(importedRows);
          setCurrentPage(1);
        }

        toast.success(`एक्सेल फाइलमधून ${importedRows.length} खातेदार यशस्वीरित्या आयात केले!`);
      } catch (err) {
        console.error('Excel parse error', err);
        toast.error('एक्सेल फाइल वाचताना त्रुटी आली. कृपया फाइल फॉरमॅट तपासा.');
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // Filtered rows view + Pagination
  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      const v = validations.get(r.id);
      if (filterMode === 'valid' && !v?.isValid) return false;
      if (filterMode === 'invalid' && v?.isValid) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const fullName = `${r.firstName} ${r.middleName} ${r.lastName} ${r.firstNameEng} ${r.middleNameEng} ${r.lastNameEng}`.toLowerCase();
        const contact = `${r.mobileNo} ${r.aadhaarNo} ${r.panNo} ${r.ckycNo} ${r.legacyCustomerNo} ${r.cifNo || ''} ${r.email} ${r.village}`.toLowerCase();
        if (!fullName.includes(q) && !contact.includes(q)) return false;
      }
      return true;
    });
  }, [rows, validations, filterMode, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  // Enter navigates visually across visible paginated rows
  const handleKeyDownNavigate = (e: React.KeyboardEvent<HTMLInputElement>, visibleIdx: number, fieldName: string) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const nextInput = document.querySelector(
        `input[data-visible-idx="${visibleIdx + 1}"][data-field="${fieldName}"]`
      ) as HTMLInputElement;
      if (nextInput) {
        nextInput.focus();
        nextInput.select();
      }
    }
  };

  const handleDownloadErrorExcel = () => {
    const errorRowsData: any[] = [];
    rows.forEach((r, idx) => {
      const v = validations.get(r.id);
      if (v && !v.isValid) {
        errorRowsData.push({
          'अनुक्रमांक (Row)': idx + 1,
          'नोंदणी प्रकार': r.customerID && r.customerID > 0 ? `संपादित (CIF: ${r.cifNo || ''})` : `नवीन (CIF: ${newRowCifMap.get(r.id) || ''})`,
          'त्रुटीचे कारण (Error Reason)': v.errors.join(' | '),
          'जुना खातेदार क्र (LegacyCustomerNo)': r.legacyCustomerNo,
          'नोंदणी दिनांक (RegistrationDate)': r.registrationDate,
          'पहिले नाव (FirstName)': r.firstName,
          'मधले नाव (MiddleName)': r.middleName,
          'आडनाव (LastName)': r.lastName,
          'First Name (Eng)': r.firstNameEng,
          'Middle Name (Eng)': r.middleNameEng,
          'Last Name (Eng)': r.lastNameEng,
          'मोबाईल (MobileNo)': r.mobileNo,
          'आधार क्र (AadhaarNo)': r.aadhaarNo ? `'${r.aadhaarNo}` : '',
          'पॅन क्र (PANNo)': r.panNo,
          'लिंग (Gender)': r.gender,
          'वारसदार नाव (NomineeName)': r.nomineeName,
          'वारसदार नाते (NomineeRelation)': r.nomineeRelation,
          'व्यवसाय (Occupation)': r.occupation,
          'जन्मतारीख (BirthDate)': r.birthDate,
          'गाव (Village)': r.village,
          'तालुका (Taluka)': r.taluka,
          'जिल्हा (District)': r.district,
          'पत्ता (Address)': r.address,
          'ईमेल (Email)': r.email,
          'खातेदार प्रकार (CustomerType)': r.customerType,
          'केवायसी स्थिती (KYCStatus)': r.kycStatus,
          'CKYC क्र (CKYCNo)': r.ckycNo ? `'${r.ckycNo}` : '',
          'जोखीम वर्ग (RiskCategory)': r.riskCategory,
        });
      }
    });

    if (errorRowsData.length === 0) {
      toast('सध्या कोणतीही त्रुटी असलेली ओळ नाही.');
      return;
    }

    const ws = XLSX.utils.json_to_sheet(errorRowsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Invalid_Customers');
    XLSX.writeFile(wb, `Customer_Bulk_Errors_${getLocalIsoDate()}.xlsx`);
  };

  // ATOMIC BULK SAVE (Decoupled from stale serverErrorsMap closure + uses backend savedClientRowIds to prevent skipped-row data loss!)
  const handleBulkSave = async (saveValidOnly = true) => {
    if (saveableValidCount === 0) {
      if (validRows > 0) {
        toast('विद्यमान खातेदारांच्या माहितीत कोणताही बदल केलेला नाही.');
      } else {
        toast.error('जतन करण्यासाठी एकही वैध खातेदार सापडला नाही. कृपया आवश्यक फील्ड्स (पहिले नाव, आडनाव) भरा.');
      }
      return;
    }

    if (!saveValidOnly && invalidRows > 0) {
      toast.error(`ग्रिडमध्ये ${invalidRows} ओळींमध्ये त्रुटी आहेत. कृपया त्रुटी दुरुस्त करा.`);
      return;
    }

    // Force immediate live validation before save & combine directly with clientValidations (zero stale closure!)
    const latestServerErrs = await validateWithServer(rows);

    const candidateList = rows
      .map((r, i) => ({ row: r, origIdx: i + 1 }))
      .filter(({ row }) => {
        const cv = clientValidations.get(row.id);
        const hasFreshErr = Boolean(latestServerErrs[row.id]?.length);
        if (!cv?.isValid || hasFreshErr) return false;
        const isExisting = Boolean(row.customerID && row.customerID > 0);
        return !isExisting || Boolean(row.isDirty);
      });

    if (candidateList.length === 0) {
      toast.error('सर्व्हर पडताळणीनंतर जतन करण्यासाठी एकही वैध नोंद उरलेली नाही. कृपया लाल त्रुटी तपासा.');
      return;
    }

    const newCount = candidateList.filter(({ row }) => !row.customerID || row.customerID === 0).length;
    const editCount = candidateList.filter(({ row }) => row.customerID && row.customerID > 0).length;
    const effectiveDefaultReg = batchRegistrationDate || defaultOpeningRegDate;

    // Build branch-wise summary for safe confirmation so HO operators never save into the wrong branch
    const branchBreakdownMap = new Map<string, number>();
    candidateList.forEach(({ row }) => {
      const effBId = row.branchID && row.branchID > 0 ? row.branchID : (selectedBranchId ? Number(selectedBranchId) : 0);
      const bObj = branches.find((b) => b.branchID === effBId);
      const label = bObj ? `${bObj.branchName} (${bObj.branchCode})` : (effBId > 0 ? `शाखा #${effBId}` : 'सध्याची शाखा');
      branchBreakdownMap.set(label, (branchBreakdownMap.get(label) || 0) + 1);
    });
    const branchSummaryLine = Array.from(branchBreakdownMap.entries())
      .map(([lbl, cnt]) => `${lbl}: ${cnt}`)
      .join(' | ');

    const confirmMsg =
      `एकूण ${candidateList.length} वैध नोंदी सेव्ह करायच्या आहेत का?\n` +
      `लक्ष्य शाखा: ${branchSummaryLine}\n` +
      `नवीन खातेदार: ${newCount}${newCount > 0 && nextCifPreview ? ` (पुढील CIF: ${nextCifPreview} पासून)` : ''}, अपडेट: ${editCount}\n` +
      `डीफॉल्ट नोंदणी दिनांक: ${formatDisplayDateShort(effectiveDefaultReg)}`;
    if (!window.confirm(confirmMsg)) return;

    setIsSaving(true);
    setSaveProgress('डेटाबेस ट्रान्झॅक्शन सुरू करत आहे व सलग CIF वाटप / अपडेट करत आहे...');

    try {
      const payloadRows = candidateList.map(({ row, origIdx }) => ({
        rowIndex: origIdx,
        clientRowId: row.id,
        customerID: row.customerID || 0,
        branchID: row.branchID && row.branchID > 0 ? row.branchID : undefined,
        cifNo: row.cifNo || '',
        registrationDate: row.registrationDate && isValidCalendarIsoDate(row.registrationDate) ? row.registrationDate : effectiveDefaultReg,
        firstName: row.firstName,
        middleName: row.middleName,
        lastName: row.lastName,
        firstNameEng: row.firstNameEng,
        middleNameEng: row.middleNameEng,
        lastNameEng: row.lastNameEng,
        mobileNo: row.mobileNo,
        aadhaarNo: row.aadhaarNo,
        panNo: row.panNo,
        gender: row.gender,
        birthDate: row.birthDate && isValidCalendarIsoDate(row.birthDate) ? row.birthDate : null,
        address: row.address,
        village: row.village,
        taluka: row.taluka,
        district: row.district,
        occupation: row.occupation,
        customerType: row.customerType,
        kycStatus: row.kycStatus,
        ckycNo: row.ckycNo,
        riskCategory: row.riskCategory,
        email: row.email,
        nomineeName: row.nomineeName,
        nomineeRelation: row.nomineeRelation,
        legacyCustomerNo: row.legacyCustomerNo,
      }));

      const CHUNK_SIZE = 400;
      const totalChunks = Math.ceil(payloadRows.length / CHUNK_SIZE);
      const confirmedSavedIds = new Set<string>();
      const skipErrMap: Record<string, string[]> = {};
      let totalInserted = 0;
      let totalUpdated = 0;
      let totalSkipped = 0;
      let firstStartCif = '';
      let lastEndCif = '';
      let lastBatchNumber = '';
      let lastMessage = '';

      for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
        const chunk = payloadRows.slice(chunkIdx * CHUNK_SIZE, (chunkIdx + 1) * CHUNK_SIZE);
        const processedSoFar = Math.min((chunkIdx + 1) * CHUNK_SIZE, payloadRows.length);
        setSaveProgress(
          totalChunks > 1
            ? `बॅच ${chunkIdx + 1}/${totalChunks} जतन होत आहे (${processedSoFar} / ${payloadRows.length} खातेदार)...`
            : 'डेटाबेस ट्रान्झॅक्शन सुरू करत आहे व सलग CIF वाटप / अपडेट करत आहे...'
        );

        const res = await axios.post('/api/CustomerBulk/save', {
          batchName: totalChunks > 1
            ? `DirectGrid_${getLocalIsoDate()}_P${chunkIdx + 1}`
            : `DirectGrid_${getLocalIsoDate()}`,
          branchID: selectedBranchId ? Number(selectedBranchId) : undefined,
          defaultRegistrationDate: effectiveDefaultReg,
          saveValidOnly: true,
          customers: chunk,
        });

        if (res.data?.success) {
          const chunkSavedIds: string[] = Array.isArray(res.data.savedClientRowIds)
            ? res.data.savedClientRowIds
            : chunk.map((p) => p.clientRowId);
          chunkSavedIds.forEach((id) => confirmedSavedIds.add(id));

          totalInserted += res.data.insertedCount ?? 0;
          totalUpdated += res.data.updatedCount ?? 0;
          totalSkipped += res.data.skippedCount ?? 0;
          if (!firstStartCif && res.data.startCif) firstStartCif = res.data.startCif;
          if (res.data.endCif) lastEndCif = res.data.endCif;
          lastBatchNumber = res.data.batchNumber || lastBatchNumber;
          lastMessage = res.data.message || lastMessage;

          if (Array.isArray(res.data.validationErrors) && res.data.validationErrors.length > 0) {
            res.data.validationErrors.forEach((v: any) => {
              if (v.clientRowId && v.errors?.length) {
                skipErrMap[v.clientRowId] = v.errors;
              }
            });
          }
        }
      }

      if (Object.keys(skipErrMap).length > 0) {
        setServerErrorsMap((prev) => ({ ...prev, ...skipErrMap }));
      }

      localStorage.removeItem(STORAGE_DRAFT_KEY);
      invalidateApiCache('/api/customers');

      const summaryMsg =
        totalChunks > 1
          ? `${totalInserted} नवीन खातेदार नोंदवले व ${totalUpdated} खातेदार अद्ययावत झाले (${totalChunks} बॅचेस).`
          : lastMessage || 'सर्व बदल यशस्वीरित्या जतन झाले!';

      toast.success(summaryMsg);

      setRows((prev) => {
        const remaining = prev.filter((r) => !confirmedSavedIds.has(r.id) && (isRowContentPresent(r) || r.isExisting));
        if (remaining.length > 0) {
          return remaining;
        }
        return Array.from({ length: 10 }, () => createEmptyRow(undefined, sansthaDefaults, effectiveDefaultReg));
      });

      // Refresh metadata so nextCifPreview reflects newly allocated CIFs!
      loadMetadata(false);

      setSaveResultModal({
        isOpen: true,
        success: true,
        batchNumber: lastBatchNumber || `CUST-BLK-${getLocalIsoDate()}`,
        importedCount: totalInserted,
        updatedCount: totalUpdated,
        skippedCount: totalSkipped,
        startCif: firstStartCif || '-',
        endCif: lastEndCif || '-',
        message: summaryMsg,
      });
    } catch (err: any) {
      console.error(err);
      const data = err.response?.data;
      if (Array.isArray(data?.validationErrors)) {
        const errMap: Record<string, string[]> = {};
        data.validationErrors.forEach((v: any) => {
          if (v.clientRowId && v.errors?.length) {
            errMap[v.clientRowId] = v.errors;
          }
        });
        setServerErrorsMap((prev) => ({ ...prev, ...errMap }));
      }
      const errMsg = data?.message || err.message || 'खातेदार जतन करताना त्रुटी आली.';
      toast.error('त्रुटी: ' + errMsg);
    } finally {
      setIsSaving(false);
      setSaveProgress('');
    }
  };

  const allFilteredSelected = useMemo(
    () => filteredRows.length > 0 && filteredRows.every((r) => selectedRowIds.has(r.id)),
    [filteredRows, selectedRowIds]
  );

  const visibleSelectedCount = useMemo(
    () => filteredRows.filter((r) => selectedRowIds.has(r.id)).length,
    [filteredRows, selectedRowIds]
  );

  const toggleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedRowIds((prev) => {
        const next = new Set(prev);
        filteredRows.forEach((r) => next.add(r.id));
        return next;
      });
    } else {
      setSelectedRowIds((prev) => {
        const next = new Set(prev);
        filteredRows.forEach((r) => next.delete(r.id));
        return next;
      });
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const cellInputBase =
    'w-full h-[22px] px-1.5 py-0 text-[11px] leading-tight rounded-none focus:outline-none';
  const cellSelectBase =
    'w-full h-[22px] px-1 py-0 text-[11px] leading-tight bg-transparent border border-transparent focus:bg-white focus:border-primary focus:outline-none cursor-pointer';

  return (
    <div className="p-1.5 sm:p-2 bg-slate-50/70 h-[calc(100vh-3.15rem)] flex flex-col gap-1.5 overflow-hidden font-sans text-slate-800">
      {/* Top ERP Header Bar */}
      <div className="bg-white border border-slate-300 border-t-2 border-t-primary rounded-sm px-2.5 py-1.5 shadow-xs flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              onClick={onBack}
              className="h-6 px-2 bg-white hover:bg-primary/10 hover:text-primary hover:border-primary text-slate-700 border border-slate-300 rounded-sm transition cursor-pointer flex items-center gap-1 text-[11px] font-bold"
              title="मागे जा"
            >
              <ArrowLeft className="w-3 h-3" />
              <span className="hidden sm:inline">मागे</span>
            </button>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="w-5 h-5 bg-primary/10 text-primary rounded-sm border border-primary/20 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-3.5 h-3.5" />
            </div>
            <h1 className="text-xs sm:text-sm font-extrabold text-primary tracking-tight whitespace-nowrap">
              खातेदार बल्क नोंदणी व संपादन (Customer Bulk Entry &amp; Edit)
            </h1>
            <span className="hidden xl:inline-block bg-primary/10 text-primary text-[9px] font-bold px-1.5 py-0.5 rounded-sm border border-primary/20">
              Excel Grid
            </span>
          </div>
        </div>

        {/* Action Controls in Header */}
        <div className="flex items-center flex-wrap gap-1.5">
          {/* Opening / Batch Registration Date Control (Defaults to 31/03 Opening Cutoff!) */}
          <div
            className="flex items-center gap-1 bg-amber-50 border border-amber-300 rounded-sm px-1.5 h-6 text-[11px]"
            title="ओपनिंग खातेदारांसाठी डीफॉल्ट नोंदणी दिनांक (आर्थिक वर्ष कटऑफ: 31/03)"
          >
            <Calendar className="w-3 h-3 text-[#7C2418] shrink-0" />
            <span className="font-bold text-[#7C2418] whitespace-nowrap">नोंदणी दि.:</span>
            <div className="w-[96px]">
              <CbsDateInput
                max={getLocalIsoDate()}
                value={batchRegistrationDate}
                onChange={(e) => handleBatchRegDateChange(e.target.value)}
                className="w-full h-5 px-1 py-0 text-[11px] font-mono font-bold text-[#7C2418] bg-white border border-amber-300 rounded-xs focus:outline-none focus:border-primary"
              />
            </div>
            {batchRegistrationDate !== defaultOpeningRegDate && (
              <button
                type="button"
                onClick={() => handleBatchRegDateChange(defaultOpeningRegDate)}
                className="px-1 h-4 bg-[#7C2418] text-white text-[9px] font-bold rounded-xs cursor-pointer hover:opacity-90"
                title={`डीफॉल्ट ओपनिंग तारीख (${formatDisplayDateShort(defaultOpeningRegDate)}) परत सेट करा`}
              >
                31/03
              </button>
            )}
          </div>

          {isHoAdmin && branches.length > 0 && (
            <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-sm px-1.5 h-6 text-[11px]">
              <Building2 className="w-3 h-3 text-primary shrink-0" />
              <select
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
                className="bg-transparent font-bold text-slate-800 focus:outline-none text-[11px] cursor-pointer"
                title="नवीन नोंदणीसाठी डीफॉल्ट लक्ष्य शाखा"
              >
                {branches.map((b) => (
                  <option key={b.branchID} value={String(b.branchID)}>
                    {b.branchName} ({b.branchCode})
                  </option>
                ))}
              </select>
            </div>
          )}

          {nextCifPreview && (
            <div
              className="flex items-center gap-1 bg-emerald-50 border border-emerald-300 rounded-sm px-2 h-6 text-[10.5px] font-bold text-emerald-900 whitespace-nowrap"
              title="नवीन खातेदारांसाठी पुढील केंद्रीय CIF क्रमांक (सर्व शाखांसाठी सलग)"
            >
              <span>पुढील CIF:</span>
              <span className="font-mono text-emerald-800">{nextCifPreview}</span>
            </div>
          )}

          {draftLimitWarning ? (
            <div
              className="hidden md:flex items-center gap-1 text-[10px] text-amber-800 bg-amber-50 px-2 h-6 rounded-sm border border-amber-300 font-bold"
              title="२५० पेक्षा जास्त नवीन ओळी असल्याने ब्राउझर ऑटो-ड्राफ्ट तात्पुरते थांबवले आहे. कृपया लवकर सेव्ह करा."
            >
              <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
              <span>&gt;250 ओळी (लवकर सेव्ह करा)</span>
            </div>
          ) : lastDraftSavedTime && (
            <div className="hidden md:flex items-center gap-1 text-[10px] text-slate-600 bg-primary/5 px-2 h-6 rounded-sm border border-primary/20">
              <Clock className="w-3 h-3 text-primary shrink-0" />
              <span>
                ड्राफ्ट: <strong className="text-primary">{lastDraftSavedTime}</strong>
              </span>
            </div>
          )}

          <input
            type="file"
            ref={fileInputRef}
            accept=".xlsx, .xls, .csv"
            onChange={handleFileUpload}
            className="hidden"
          />

          <button
            onClick={() => fileInputRef.current?.click()}
            className="h-6 px-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold rounded-sm border border-emerald-300 flex items-center gap-1 cursor-pointer transition"
            title="एक्सेल फाइल (.xlsx / .csv) निवडून थेट ग्रिडमध्ये डेटा आयात करा"
          >
            <Upload className="w-3 h-3 text-emerald-700" />
            <span>एक्सेल अपलोड</span>
          </button>

          <button
            onClick={handleDownloadSampleTemplate}
            className="h-6 px-2 bg-white hover:bg-primary/10 hover:text-primary hover:border-primary text-slate-700 text-[11px] font-bold rounded-sm border border-slate-300 flex items-center gap-1 cursor-pointer transition"
            title="खातेदारांच्या डेटा एन्ट्रीसाठी नमुना एक्सेल टेम्प्लेट डाऊनलोड करा"
          >
            <Download className="w-3 h-3 text-primary" />
            <span>नमुना टेम्प्लेट</span>
          </button>

          <button
            onClick={() => {
              setShowExistingModal(true);
              if (existingCustomersList.length === 0) {
                fetchExistingCustomers(1);
              }
            }}
            className="h-6 px-2 bg-primary/10 hover:bg-primary/20 text-primary text-[11px] font-bold rounded-sm border border-primary/30 flex items-center gap-1 cursor-pointer transition"
            title="डेटाबेसमधील आधी भरलेले खातेदार ग्रिडमध्ये आणून बल्क एडिट करा"
          >
            <FolderDown className="w-3 h-3 text-primary" />
            <span>विद्यमान खातेदार लोड करा</span>
          </button>

          <button
            onClick={openDbAddressModal}
            className="h-6 px-2 bg-amber-50 hover:bg-amber-100 text-[#7C2418] text-[11px] font-bold rounded-sm border border-amber-300 flex items-center gap-1 cursor-pointer transition"
            title="डेटाबेसमधील सर्व खातेदारांना एकाच क्लिकमध्ये पत्ता, गाव, तालुका व जिल्हा सेट करा"
          >
            <MapPin className="w-3 h-3 text-[#7C2418]" />
            <span>सर्व खातेदार पत्ता सेट करा</span>
          </button>

          {/* Quick-Fill Popover Toggle */}
          <div className="relative">
            <button
              onClick={() => setShowQuickFill(!showQuickFill)}
              className="h-6 px-2 bg-white hover:bg-primary/10 hover:text-primary hover:border-primary text-slate-700 text-[11px] font-bold rounded-sm border border-slate-300 flex items-center gap-1 cursor-pointer transition"
              title="ग्रिडमधील ओळींमध्ये समान पत्ता/गाव/तालुका/जिल्हा भरणे"
            >
              <Sparkles className="w-3 h-3 text-primary" />
              <span>ऑटो-फिल</span>
              <ChevronDown className="w-3 h-3" />
            </button>

            {showQuickFill && (
              <div className="absolute right-0 mt-1 w-80 bg-white border border-slate-300 border-t-2 border-t-primary rounded-sm shadow-lg p-3 z-50">
                <div className="text-xs font-bold text-primary mb-2 flex items-center justify-between">
                  <span>
                    {selectedRowIds.size > 0
                      ? `निवडलेल्या ${selectedRowIds.size} ओळींना लागू करा:`
                      : `ग्रिडमधील सर्व ${rows.length} ओळींना लागू करा:`}
                  </span>
                  <button onClick={() => setShowQuickFill(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Fill Mode Toggle: OnlyBlank vs OverwriteAll */}
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-sm p-1 mb-2.5 text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => setQuickFillMode('OnlyBlank')}
                    className={`flex-1 py-1 px-1.5 rounded-xs font-bold cursor-pointer transition ${
                      quickFillMode === 'OnlyBlank'
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-200/70'
                    }`}
                  >
                    फक्त रिकामे भरा
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickFillMode('OverwriteAll')}
                    className={`flex-1 py-1 px-1.5 rounded-xs font-bold cursor-pointer transition ${
                      quickFillMode === 'OverwriteAll'
                        ? 'bg-[#7C2418] text-white shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-200/70'
                    }`}
                  >
                    सर्व ओव्हरराईट करा
                  </button>
                </div>

                {sansthaDefaults && (
                  <div className="p-2 bg-primary/5 rounded-sm border border-primary/20 mb-2.5">
                    <div className="text-[11px] font-bold text-primary flex items-center gap-1 mb-1">
                      <Building2 className="w-3.5 h-3.5 text-primary" />
                      <span>संस्थेचा पत्ता (Sanstha Master):</span>
                    </div>
                    <div className="text-[10px] text-slate-600 mb-1.5 font-medium leading-tight">
                      {sansthaDefaults.village}, {sansthaDefaults.taluka}, {sansthaDefaults.district} - {sansthaDefaults.address}
                    </div>
                    <button
                      type="button"
                      onClick={applySansthaAddressToAll}
                      className="w-full py-1 bg-primary hover:opacity-90 text-white text-[11px] font-bold rounded-sm cursor-pointer transition"
                    >
                      {quickFillMode === 'OnlyBlank' ? 'रिकाम्या ओळींना संस्थेचा पत्ता लावा' : 'सर्व ओळींना संस्थेचा पत्ता लावा'}
                    </button>
                  </div>
                )}

                <div className="space-y-1.5 text-xs">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">पत्ता (Address)</label>
                    <input
                      type="text"
                      maxLength={500}
                      value={quickFillAddress}
                      onChange={(e) => setQuickFillAddress(e.target.value)}
                      placeholder="उदा. मु.पो. पडवळवाडी, ता. पन्हाळा..."
                      className="w-full px-2 py-1 border border-slate-300 rounded-sm text-xs focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">गाव / शहर</label>
                    <input
                      type="text"
                      maxLength={100}
                      value={quickFillVillage}
                      onChange={(e) => setQuickFillVillage(e.target.value)}
                      placeholder="उदा. मुंबई / सांगली"
                      className="w-full px-2 py-1 border border-slate-300 rounded-sm text-xs focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-0.5">तालुका</label>
                      <input
                        type="text"
                        maxLength={100}
                        value={quickFillTaluka}
                        onChange={(e) => setQuickFillTaluka(e.target.value)}
                        placeholder="उदा. कडेगाव"
                        className="w-full px-2 py-1 border border-slate-300 rounded-sm text-xs focus:outline-none focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-0.5">जिल्हा</label>
                      <input
                        type="text"
                        maxLength={100}
                        value={quickFillDistrict}
                        onChange={(e) => setQuickFillDistrict(e.target.value)}
                        placeholder="उदा. सांगली"
                        className="w-full px-2 py-1 border border-slate-300 rounded-sm text-xs focus:outline-none focus:border-primary"
                      />
                    </div>
                  </div>
                  <button
                    onClick={applyQuickFill}
                    className="w-full mt-1 py-1 bg-primary text-white text-xs font-bold rounded-sm hover:opacity-90 cursor-pointer"
                  >
                    ग्रिडमध्ये लागू करा (Apply to Grid)
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-200 mt-2 space-y-1.5">
                  <button
                    type="button"
                    onClick={openDbAddressModal}
                    className="w-full py-1.5 bg-[#7C2418] hover:opacity-90 text-white text-[11px] font-bold rounded-sm flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>डेटाबेसमधील सर्व खातेदारांना लावा (१-क्लिक)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRegistrationDateToAll(defaultOpeningRegDate, `ओपनिंग दिनांक ${formatDisplayDateShort(defaultOpeningRegDate)}`)}
                    className="w-full py-1.5 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 text-[11px] font-bold rounded-sm flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <Calendar className="w-3.5 h-3.5 text-[#7C2418]" />
                    <span>सर्व ओळींना {formatDisplayDateShort(defaultOpeningRegDate)} (31/03) लावा</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAutoFillEnglishNames}
                    className="w-full py-1.5 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 text-[11px] font-bold rounded-sm flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-primary" />
                    <span>मराठीवरून इंग्रजी नावे भरा</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {invalidRows > 0 && (
            <button
              onClick={handleDownloadErrorExcel}
              className="h-6 px-2 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold rounded-sm border border-rose-200 flex items-center gap-1 cursor-pointer transition"
              title="केवळ त्रुटी असलेल्या ओळी एक्सेलमध्ये डाऊनलोड करा"
            >
              <Download className="w-3 h-3 text-rose-600" />
              <span>त्रुटी Excel ({invalidRows})</span>
            </button>
          )}

          <button
            onClick={handleClearAll}
            className="h-6 px-2 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 text-slate-700 text-[11px] font-bold rounded-sm border border-slate-300 flex items-center gap-1 cursor-pointer transition"
            title="सर्व नोंदी साफ करा"
          >
            <RefreshCw className="w-3 h-3" />
            <span>साफ करा</span>
          </button>

          <button
            onClick={() => handleBulkSave(true)}
            disabled={isSaving || saveableValidCount === 0}
            className={`h-6 px-3 rounded-sm text-[11px] font-extrabold flex items-center gap-1 shadow-2xs transition cursor-pointer ${
              saveableValidCount > 0 && !isSaving
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed'
            }`}
            title="नवीन व बदललेल्या वैध नोंदी जतन करा"
          >
            {isSaving ? (
              <>
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span>जतन होत आहे...</span>
              </>
            ) : (
              <>
                <Save className="w-3 h-3" />
                <span>जतन करा ({saveableValidCount})</span>
              </>
            )}
          </button>

          {onClose && (
            <CbsFormCloseButton onClose={onClose} variant="light" className="w-6 h-6 rounded-sm" />
          )}
        </div>
      </div>

      {/* Single-Line Combined KPI Filter Pills + Add Rows + Search Toolbar */}
      <div className="bg-white border border-slate-300 rounded-sm px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 shadow-2xs shrink-0">
        {/* Left: Filter Pills + Add Row Buttons */}
        <div className="flex items-center flex-wrap gap-1.5">
          {/* Compact KPI Filter Pills */}
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`h-6 px-2 rounded-sm border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition ${
              filterMode === 'all'
                ? 'bg-primary text-white border-primary'
                : 'bg-white text-slate-700 border-slate-300 hover:border-primary'
            }`}
          >
            <Users className="w-3 h-3" />
            <span>एकूण: {totalRows}</span>
          </button>

          <button
            type="button"
            onClick={() => setFilterMode('valid')}
            className={`h-6 px-2 rounded-sm border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition ${
              filterMode === 'valid'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-emerald-50/70 text-emerald-800 border-emerald-300 hover:border-emerald-600'
            }`}
          >
            <CheckCircle2 className="w-3 h-3" />
            <span>वैध: {validRows}</span>
          </button>

          <button
            type="button"
            onClick={() => setFilterMode('invalid')}
            className={`h-6 px-2 rounded-sm border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition ${
              filterMode === 'invalid'
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-rose-50/70 text-rose-800 border-rose-300 hover:border-rose-600'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            <span>त्रुटी: {invalidRows}</span>
          </button>

          <span className="h-6 px-2 rounded-sm bg-primary/5 border border-primary/20 text-[11px] font-bold text-slate-700 inline-flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-primary" />
            <span>पुढील CIF:</span>
            <strong className="text-primary font-mono">{nextCifPreview}</strong>
            {isValidatingServer && <RefreshCw className="w-3 h-3 animate-spin text-primary ml-0.5" />}
          </span>

          <div className="h-4 w-px bg-slate-300 mx-0.5 hidden sm:block" />

          {/* Add Rows Buttons */}
          <span className="text-[11px] font-extrabold text-primary">ओळी जोडा:</span>
          <button
            onClick={() => handleAddRows(1)}
            className="h-6 px-1.5 bg-white hover:bg-primary/10 hover:text-primary hover:border-primary text-slate-700 text-[11px] font-bold rounded-sm border border-slate-300 flex items-center gap-0.5 cursor-pointer transition"
          >
            <Plus className="w-3 h-3" /> +१
          </button>
          <button
            onClick={() => handleAddRows(5)}
            className="h-6 px-1.5 bg-white hover:bg-primary/10 hover:text-primary hover:border-primary text-slate-700 text-[11px] font-bold rounded-sm border border-slate-300 cursor-pointer transition"
          >
            +५
          </button>
          <button
            onClick={() => handleAddRows(10)}
            className="h-6 px-2 bg-primary/10 hover:bg-primary/20 text-primary text-[11px] font-bold rounded-sm border border-primary/30 cursor-pointer transition"
          >
            +१०
          </button>
          <button
            onClick={() => handleAddRows(50)}
            className="h-6 px-2 bg-primary/10 hover:bg-primary/20 text-primary text-[11px] font-bold rounded-sm border border-primary/30 cursor-pointer transition"
          >
            +५०
          </button>
          <button
            onClick={() => handleAddRows(100)}
            className="h-6 px-2 bg-primary hover:opacity-90 text-white text-[11px] font-extrabold rounded-sm shadow-2xs cursor-pointer transition"
          >
            ⚡ +१००
          </button>

          <button
            onClick={handleAutoFillEnglishNames}
            className="h-6 px-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold rounded-sm flex items-center gap-1 cursor-pointer transition"
            title="मराठी नावांवरून इंग्रजी स्पेलिंग स्वयंचलित तयार करा"
          >
            <Sparkles className="w-3 h-3 text-amber-600" />
            <span>इंग्रजी स्पेलिंग</span>
          </button>

          {visibleSelectedCount > 0 && (
            <button
              onClick={handleDeleteSelected}
              className="h-6 px-2 bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold rounded-sm flex items-center gap-1 cursor-pointer transition shadow-2xs"
            >
              <Trash2 className="w-3 h-3" />
              <span>हटवा ({visibleSelectedCount})</span>
            </button>
          )}
        </div>

        {/* Right: Search */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3 h-3 absolute left-2 top-1.5 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="नाव / मोबाईल / CIF शोधा..."
              className="h-6 pl-6 pr-5 text-[11px] border border-slate-300 rounded-sm w-48 focus:outline-none focus:border-primary bg-white text-slate-900"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 top-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <div className="text-[11px] text-slate-600 font-medium whitespace-nowrap">
            <strong className="text-primary">{filteredRows.length}</strong>/{rows.length}
          </div>
        </div>
      </div>

      {/* EXCEL-STYLE ULTRA-COMPACT SINGLE-LINE SPREADSHEET GRID */}
      <div className="flex-1 min-h-0 flex flex-col bg-white border border-slate-300 border-t-2 border-t-primary rounded-sm shadow-xs overflow-hidden">
        <div className="flex-1 min-h-0 overflow-auto custom-scrollbar">
          <table className="w-full text-left border-collapse text-[11px] leading-tight">
            <thead className="bg-[#5A1A14] text-amber-50 font-bold border-b-2 border-primary/30 sticky top-0 z-20 shadow-2xs select-none whitespace-nowrap">
              <tr className="h-6">
                <th className="px-1 py-0.5 w-8 text-center border-r border-amber-400/25 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={(e) => toggleSelectAll(e.target.checked)}
                    className="w-3.5 h-3.5 rounded-sm border-slate-300 accent-primary cursor-pointer align-middle"
                  />
                </th>
                <th className="px-1.5 py-0.5 w-9 text-center border-r border-amber-400/25 whitespace-nowrap">#</th>
                <th className="px-1.5 py-0.5 min-w-[115px] text-center border-r border-amber-400/25 whitespace-nowrap">प्रकार / CIF</th>
                <th className="px-1.5 py-0.5 min-w-[54px] text-center border-r border-amber-400/25 whitespace-nowrap">स्थिती</th>
                {isHoAdmin && branches.length > 1 && (
                  <th className="px-1.5 py-0.5 min-w-[115px] border-r border-amber-400/25 text-amber-200 font-bold bg-primary/10 whitespace-nowrap">
                    शाखा (Branch)
                  </th>
                )}
                <th className="px-1.5 py-0.5 min-w-[95px] border-r border-amber-400/25 text-amber-200 font-bold bg-primary/10 whitespace-nowrap">
                  जुना क्र.
                </th>
                <th className="px-1.5 py-0.5 min-w-[112px] border-r border-amber-400/25 text-amber-200 font-bold bg-primary/10 whitespace-nowrap">
                  नोंदणी दिनांक
                </th>
                <th className="px-1.5 py-0.5 min-w-[115px] border-r border-amber-400/25 text-amber-50 whitespace-nowrap">
                  पहिले नाव <span className="text-rose-600 font-black">*</span>
                </th>
                <th className="px-1.5 py-0.5 min-w-[105px] border-r border-amber-400/25 whitespace-nowrap">मधले नाव</th>
                <th className="px-1.5 py-0.5 min-w-[115px] border-r border-amber-400/25 text-amber-50 whitespace-nowrap">
                  आडनाव <span className="text-rose-600 font-black">*</span>
                </th>
                <th className="px-1.5 py-0.5 min-w-[105px] border-r border-amber-400/25 whitespace-nowrap">First Name (Eng)</th>
                <th className="px-1.5 py-0.5 min-w-[115px] border-r border-amber-400/25 whitespace-nowrap">Middle (Eng)</th>
                <th className="px-1.5 py-0.5 min-w-[105px] border-r border-amber-400/25 whitespace-nowrap">Last Name (Eng)</th>
                <th className="px-1.5 py-0.5 min-w-[105px] border-r border-amber-400/25 whitespace-nowrap">मोबाईल (10 अंक)</th>
                <th className="px-1.5 py-0.5 min-w-[115px] border-r border-amber-400/25 whitespace-nowrap">आधार (12 अंक)</th>
                <th className="px-1.5 py-0.5 min-w-[102px] border-r border-amber-400/25 whitespace-nowrap">पॅन (PAN)</th>
                <th className="px-1.5 py-0.5 min-w-[72px] border-r border-amber-400/25 whitespace-nowrap">लिंग</th>
                <th className="px-1.5 py-0.5 min-w-[110px] border-r border-amber-400/25 whitespace-nowrap">वारसदार नाव</th>
                <th className="px-1.5 py-0.5 min-w-[80px] border-r border-amber-400/25 whitespace-nowrap">नाते</th>
                <th className="px-1.5 py-0.5 min-w-[90px] border-r border-amber-400/25 whitespace-nowrap">व्यवसाय</th>
                <th className="px-1.5 py-0.5 min-w-[112px] border-r border-amber-400/25 whitespace-nowrap">जन्मतारीख</th>
                <th className="px-1.5 py-0.5 min-w-[105px] border-r border-amber-400/25 whitespace-nowrap">गाव / शहर</th>
                <th className="px-1.5 py-0.5 min-w-[95px] border-r border-amber-400/25 whitespace-nowrap">तालुका</th>
                <th className="px-1.5 py-0.5 min-w-[95px] border-r border-amber-400/25 whitespace-nowrap">जिल्हा</th>
                <th className="px-1.5 py-0.5 min-w-[135px] border-r border-amber-400/25 whitespace-nowrap">पत्ता</th>
                <th className="px-1.5 py-0.5 min-w-[130px] border-r border-amber-400/25 whitespace-nowrap">ईमेल (Email)</th>
                <th className="px-1.5 py-0.5 min-w-[105px] border-r border-amber-400/25 whitespace-nowrap">खातेदार प्रकार</th>
                <th className="px-1.5 py-0.5 min-w-[92px] border-r border-amber-400/25 whitespace-nowrap">केवायसी</th>
                <th className="px-1.5 py-0.5 min-w-[115px] border-r border-amber-400/25 whitespace-nowrap">CKYC क्र.</th>
                <th className="px-1.5 py-0.5 min-w-[74px] border-r border-amber-400/25 whitespace-nowrap">जोखीम</th>
                <th className="px-1 py-0.5 w-8 text-center whitespace-nowrap">कृती</th>
              </tr>
            </thead>

            <tbody>
              {paginatedRows.map((row, visibleIdx) => {
                const origIdx = rowIndexMap.get(row.id) ?? 0;
                const validation = validations.get(row.id) || { isValid: true, errors: [], warnings: [] };
                const isInvalid = !validation.isValid;
                const isSelected = selectedRowIds.has(row.id);
                const isExisting = Boolean(row.customerID && row.customerID > 0);

                return (
                  <tr
                    key={row.id}
                    className={`h-[23px] border-b border-slate-200 transition-colors ${
                      isInvalid
                        ? 'bg-rose-50/50 hover:bg-rose-50'
                        : isExisting && row.isDirty
                        ? 'bg-amber-50/50 hover:bg-amber-50'
                        : isSelected
                        ? 'bg-primary/10'
                        : 'bg-white hover:bg-primary/10'
                    }`}
                  >
                    <td className="px-1 py-0 text-center border-r border-slate-200 align-middle">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectRow(row.id)}
                        className="w-3.5 h-3.5 rounded-sm border-slate-300 accent-primary cursor-pointer align-middle"
                      />
                    </td>

                    <td className="px-1 py-0 text-center border-r border-slate-200 text-slate-500 font-mono text-[10px] align-middle">
                      {origIdx + 1}
                    </td>

                    <td className="px-1.5 py-0 text-center border-r border-slate-200 bg-slate-50/60 whitespace-nowrap align-middle">
                      {isExisting ? (
                        <div className="inline-flex items-center gap-1" title={`CustomerID: ${row.customerID}`}>
                          <span
                            className={`font-bold text-[9px] leading-none px-1 py-0.5 rounded-xs border ${
                              row.isDirty
                                ? 'bg-amber-100 text-amber-800 border-amber-300'
                                : 'bg-primary/10 text-primary border-primary/20'
                            }`}
                          >
                            {row.isDirty ? 'बदल' : 'जुना'}
                          </span>
                          <span className="text-[10px] font-mono text-primary font-bold">
                            {row.cifNo || `ID:${row.customerID}`}
                          </span>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <span className="bg-emerald-50 text-emerald-700 font-bold text-[9px] leading-none px-1 py-0.5 rounded-xs border border-emerald-200">
                            नवीन
                          </span>
                          <span className="text-[10px] font-mono text-emerald-700 font-bold">
                            {newRowCifMap.get(row.id) || nextCifPreview}
                          </span>
                        </div>
                      )}
                    </td>

                    <td className="px-1 py-0 text-center border-r border-slate-200 whitespace-nowrap align-middle">
                      {isInvalid ? (
                        <div className="group relative inline-block cursor-help">
                          <span className="bg-rose-600 text-white font-bold text-[9px] leading-none px-1 py-0.5 rounded-xs">
                            त्रुटी
                          </span>
                          <div className="hidden group-hover:block absolute left-7 top-0 z-50 w-64 p-2 bg-slate-900 text-white text-[10px] rounded-sm shadow-lg text-left whitespace-normal">
                            <div className="font-bold text-rose-300 mb-1">दुरुस्ती आवश्यक:</div>
                            <ul className="list-disc pl-3 space-y-0.5">
                              {validation.errors.map((err, eIdx) => (
                                <li key={eIdx}>{err}</li>
                              ))}
                            </ul>
                            {validation.warnings.length > 0 && (
                              <>
                                <div className="font-bold text-amber-300 mt-1.5 mb-0.5">सूचना (Warnings):</div>
                                <ul className="list-disc pl-3 space-y-0.5 text-amber-200">
                                  {validation.warnings.map((warn, wIdx) => (
                                    <li key={wIdx}>{warn}</li>
                                  ))}
                                </ul>
                              </>
                            )}
                          </div>
                        </div>
                      ) : validation.warnings.length > 0 ? (
                        <div className="group relative inline-block cursor-help">
                          <span className="bg-amber-500 text-white font-bold text-[9px] leading-none px-1 py-0.5 rounded-xs">
                            सूचना
                          </span>
                          <div className="hidden group-hover:block absolute left-7 top-0 z-50 w-64 p-2 bg-slate-900 text-white text-[10px] rounded-sm shadow-lg text-left whitespace-normal">
                            <div className="font-bold text-amber-300 mb-1">सूचना (Warnings):</div>
                            <ul className="list-disc pl-3 space-y-0.5 text-amber-200">
                              {validation.warnings.map((warn, wIdx) => (
                                <li key={wIdx}>{warn}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      ) : (
                        <span className="bg-emerald-100 text-emerald-800 font-bold text-[9px] leading-none px-1 py-0.5 rounded-xs">
                          वैध
                        </span>
                      )}
                    </td>

                    {isHoAdmin && branches.length > 1 && (
                      <td className="p-0 border-r border-slate-200 bg-slate-50/50 align-middle">
                        {isExisting ? (
                          <span className="block px-1.5 text-[10px] font-semibold text-slate-600 truncate max-w-[125px]">
                            {branches.find((b) => b.branchID === row.branchID)?.branchName || `शाखा #${row.branchID || '-'}`}
                          </span>
                        ) : (
                          <select
                            value={row.branchID && row.branchID > 0 ? String(row.branchID) : selectedBranchId}
                            onChange={(e) => {
                              const nextBId = Number(e.target.value) || undefined;
                              setRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id
                                    ? { ...r, branchID: nextBId, invalidBranchCode: undefined, isDirty: true }
                                    : r
                                )
                              );
                            }}
                            className={`w-full h-[22px] px-1 text-[10.5px] font-semibold bg-transparent focus:bg-white focus:outline-none cursor-pointer ${
                              row.invalidBranchCode ? 'text-rose-700 bg-rose-50' : 'text-slate-800'
                            }`}
                          >
                            {branches.map((b) => (
                              <option key={b.branchID} value={String(b.branchID)}>
                                {b.branchCode} - {b.branchName}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    )}

                    <td className="p-0 border-r border-slate-200 bg-primary/5 align-middle">
                      <input
                        type="text"
                        maxLength={50}
                        data-visible-idx={visibleIdx}
                        data-field="legacyCustomerNo"
                        value={row.legacyCustomerNo}
                        onChange={(e) => handleCellChange(row.id, 'legacyCustomerNo', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'legacyCustomerNo')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'legacyCustomerNo')}
                        placeholder="जुना क्र."
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary font-semibold text-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 bg-amber-50/40 align-middle">
                      <CbsDateInput
                        max={getLocalIsoDate()}
                        value={row.registrationDate}
                        onChange={(e) => handleCellChange(row.id, 'registrationDate', e.target.value)}
                        className={`w-full h-[22px] px-1 py-0 text-[11px] font-mono font-semibold text-[#7C2418] rounded-none focus:outline-none border ${
                          validation.errors.some((x) => x.includes('नोंदणी दिनांक'))
                            ? 'border-rose-500 bg-rose-50'
                            : 'border-transparent bg-transparent focus:bg-white focus:border-primary'
                        }`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={50}
                        data-visible-idx={visibleIdx}
                        data-field="firstName"
                        value={row.firstName}
                        onChange={(e) => handleCellChange(row.id, 'firstName', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'firstName')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'firstName')}
                        placeholder="पहिले नाव"
                        className={`${cellInputBase} border ${
                          !row.firstName.trim()
                            ? 'border-rose-300 bg-rose-50/40 text-slate-900 focus:bg-white focus:border-rose-500'
                            : 'border-transparent bg-transparent focus:bg-white focus:border-primary'
                        }`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={50}
                        data-visible-idx={visibleIdx}
                        data-field="middleName"
                        value={row.middleName}
                        onChange={(e) => handleCellChange(row.id, 'middleName', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'middleName')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'middleName')}
                        placeholder="मधले नाव"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={50}
                        data-visible-idx={visibleIdx}
                        data-field="lastName"
                        value={row.lastName}
                        onChange={(e) => handleCellChange(row.id, 'lastName', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'lastName')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'lastName')}
                        placeholder="आडनाव"
                        className={`${cellInputBase} border ${
                          !row.lastName.trim()
                            ? 'border-rose-300 bg-rose-50/40 text-slate-900 focus:bg-white focus:border-rose-500'
                            : 'border-transparent bg-transparent focus:bg-white focus:border-primary'
                        }`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={50}
                        data-visible-idx={visibleIdx}
                        data-field="firstNameEng"
                        value={row.firstNameEng}
                        onChange={(e) => handleCellChange(row.id, 'firstNameEng', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'firstNameEng')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'firstNameEng')}
                        placeholder="First Name"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={50}
                        data-visible-idx={visibleIdx}
                        data-field="middleNameEng"
                        value={row.middleNameEng}
                        onChange={(e) => handleCellChange(row.id, 'middleNameEng', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'middleNameEng')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'middleNameEng')}
                        placeholder="Middle / Father"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={50}
                        data-visible-idx={visibleIdx}
                        data-field="lastNameEng"
                        value={row.lastNameEng}
                        onChange={(e) => handleCellChange(row.id, 'lastNameEng', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'lastNameEng')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'lastNameEng')}
                        placeholder="Last Name"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={10}
                        data-visible-idx={visibleIdx}
                        data-field="mobileNo"
                        value={row.mobileNo}
                        onChange={(e) => handleCellChange(row.id, 'mobileNo', e.target.value.replace(/\D/g, ''))}
                        onPaste={(e) => handlePaste(e, origIdx, 'mobileNo')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'mobileNo')}
                        placeholder="98XXXXXXXX"
                        className={`${cellInputBase} font-mono border ${
                          row.mobileNo && (!MOBILE_REGEX.test(row.mobileNo) || validation.errors.some((x) => x.includes('मोबाईल')))
                            ? 'border-rose-500 bg-rose-50 text-rose-900'
                            : 'border-transparent bg-transparent focus:bg-white focus:border-primary'
                        }`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={12}
                        data-visible-idx={visibleIdx}
                        data-field="aadhaarNo"
                        value={row.aadhaarNo}
                        onChange={(e) => handleCellChange(row.id, 'aadhaarNo', e.target.value.replace(/\D/g, ''))}
                        onPaste={(e) => handlePaste(e, origIdx, 'aadhaarNo')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'aadhaarNo')}
                        placeholder="12 अंकी आधार"
                        className={`${cellInputBase} font-mono border ${
                          row.aadhaarNo && (!isValidAadhaar(row.aadhaarNo).isValid || validation.errors.some((x) => x.includes('आधार')))
                            ? 'border-rose-500 bg-rose-50 text-rose-900'
                            : 'border-transparent bg-transparent focus:bg-white focus:border-primary'
                        }`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={10}
                        data-visible-idx={visibleIdx}
                        data-field="panNo"
                        value={row.panNo}
                        onChange={(e) => handleCellChange(row.id, 'panNo', e.target.value.toUpperCase())}
                        onPaste={(e) => handlePaste(e, origIdx, 'panNo')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'panNo')}
                        placeholder="ABCDE1234F"
                        className={`${cellInputBase} font-mono uppercase border ${
                          row.panNo && (!PAN_REGEX.test(row.panNo) || validation.errors.some((x) => x.includes('पॅन')))
                            ? 'border-rose-500 bg-rose-50 text-rose-900'
                            : 'border-transparent bg-transparent focus:bg-white focus:border-primary'
                        }`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <select
                        value={row.gender}
                        onChange={(e) => handleCellChange(row.id, 'gender', e.target.value)}
                        className={cellSelectBase}
                      >
                        <option value="Male">पुरुष</option>
                        <option value="Female">स्त्री</option>
                        <option value="Other">इतर</option>
                      </select>
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={150}
                        data-visible-idx={visibleIdx}
                        data-field="nomineeName"
                        value={row.nomineeName}
                        onChange={(e) => handleCellChange(row.id, 'nomineeName', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'nomineeName')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'nomineeName')}
                        placeholder="वारसदार नाव"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={50}
                        data-visible-idx={visibleIdx}
                        data-field="nomineeRelation"
                        value={row.nomineeRelation}
                        onChange={(e) => handleCellChange(row.id, 'nomineeRelation', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'nomineeRelation')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'nomineeRelation')}
                        placeholder="नाते"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={100}
                        data-visible-idx={visibleIdx}
                        data-field="occupation"
                        value={row.occupation}
                        onChange={(e) => handleCellChange(row.id, 'occupation', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'occupation')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'occupation')}
                        placeholder="व्यवसाय"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <CbsDateInput
                        max={getLocalIsoDate()}
                        value={row.birthDate}
                        onChange={(e) => handleCellChange(row.id, 'birthDate', e.target.value)}
                        className={`w-full h-[22px] px-1 py-0 text-[11px] font-mono rounded-none focus:outline-none border ${
                          validation.errors.some((x) => x.includes('जन्मतारीख'))
                            ? 'border-rose-500 bg-rose-50'
                            : 'border-transparent bg-transparent focus:bg-white focus:border-primary'
                        }`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={100}
                        data-visible-idx={visibleIdx}
                        data-field="village"
                        value={row.village}
                        onChange={(e) => handleCellChange(row.id, 'village', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'village')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'village')}
                        placeholder="गाव/शहर"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={100}
                        data-visible-idx={visibleIdx}
                        data-field="taluka"
                        value={row.taluka}
                        onChange={(e) => handleCellChange(row.id, 'taluka', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'taluka')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'taluka')}
                        placeholder="तालुका"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={100}
                        data-visible-idx={visibleIdx}
                        data-field="district"
                        value={row.district}
                        onChange={(e) => handleCellChange(row.id, 'district', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'district')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'district')}
                        placeholder="जिल्हा"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={500}
                        data-visible-idx={visibleIdx}
                        data-field="address"
                        value={row.address}
                        onChange={(e) => handleCellChange(row.id, 'address', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'address')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'address')}
                        placeholder="पत्ता"
                        className={`${cellInputBase} bg-transparent border border-transparent focus:bg-white focus:border-primary`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="email"
                        maxLength={150}
                        data-visible-idx={visibleIdx}
                        data-field="email"
                        value={row.email}
                        onChange={(e) => handleCellChange(row.id, 'email', e.target.value)}
                        onPaste={(e) => handlePaste(e, origIdx, 'email')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'email')}
                        placeholder="email@example.com"
                        className={`${cellInputBase} border ${
                          row.email && !EMAIL_REGEX.test(row.email.trim())
                            ? 'border-rose-500 bg-rose-50 text-rose-900'
                            : 'border-transparent bg-transparent focus:bg-white focus:border-primary'
                        }`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <select
                        value={row.customerType}
                        onChange={(e) => handleCellChange(row.id, 'customerType', e.target.value)}
                        className={cellSelectBase}
                      >
                        <option value="Individual">व्यक्ती (Individual)</option>
                        <option value="Joint">संयुक्त (Joint)</option>
                        <option value="Proprietorship">एकल व्यापारी</option>
                        <option value="Firm">फर्म / भागीदारी (Firm)</option>
                        <option value="Partnership">भागीदारी संस्था</option>
                        <option value="PvtLtd">Pvt Ltd कंपनी</option>
                        <option value="PublicLtd">Public Ltd कंपनी</option>
                        <option value="Society">सहकारी संस्था</option>
                        <option value="Trust">विश्वस्त संस्था</option>
                        <option value="SHG">बचत गट</option>
                        <option value="HUF">HUF</option>
                      </select>
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <select
                        value={row.kycStatus}
                        onChange={(e) => handleCellChange(row.id, 'kycStatus', e.target.value)}
                        className={cellSelectBase}
                      >
                        <option value="Verified">Verified</option>
                        <option value="Pending">Pending</option>
                        <option value="ReKYCDue">ReKYCDue</option>
                        <option value="Simplified">Simplified</option>
                        <option value="Exempted">Exempted</option>
                      </select>
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <input
                        type="text"
                        maxLength={14}
                        data-visible-idx={visibleIdx}
                        data-field="ckycNo"
                        value={row.ckycNo}
                        onChange={(e) => handleCellChange(row.id, 'ckycNo', e.target.value.replace(/\D/g, ''))}
                        onPaste={(e) => handlePaste(e, origIdx, 'ckycNo')}
                        onKeyDown={(e) => handleKeyDownNavigate(e, visibleIdx, 'ckycNo')}
                        placeholder="14 अंकी CKYC"
                        className={`${cellInputBase} font-mono border ${
                          row.ckycNo && (!CKYC_REGEX.test(row.ckycNo) || validation.errors.some((x) => x.includes('CKYC')))
                            ? 'border-rose-500 bg-rose-50 text-rose-900'
                            : 'border-transparent bg-transparent focus:bg-white focus:border-primary'
                        }`}
                      />
                    </td>

                    <td className="p-0 border-r border-slate-200 align-middle">
                      <select
                        value={row.riskCategory}
                        onChange={(e) => handleCellChange(row.id, 'riskCategory', e.target.value)}
                        className={cellSelectBase}
                      >
                        <option value="Low">Low</option>
                        <option value="Medium">Medium</option>
                        <option value="High">High</option>
                      </select>
                    </td>

                    <td className="px-1 py-0 text-center align-middle">
                      <button
                        onClick={() => handleDeleteRow(row.id)}
                        className="p-0.5 text-slate-400 hover:text-rose-600 rounded-xs transition cursor-pointer"
                        title="ही ओळ हटवा"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Grid Pagination Footer */}
        <div className="px-2.5 py-1 bg-slate-50 border-t border-slate-200 flex flex-wrap justify-between items-center gap-2 text-[11px] text-slate-600 shrink-0">
          <div className="flex items-center gap-1.5">
            <span>प्रति पान ओळी:</span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="h-5 border border-slate-300 rounded-sm px-1 bg-white text-[11px] font-bold focus:outline-none focus:border-primary"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
            <span>
              (एकूण {filteredRows.length} पैकी {filteredRows.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–
              {Math.min(safePage * pageSize, filteredRows.length)})
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              className="h-5 px-2 border border-slate-300 rounded-sm bg-white hover:bg-primary/10 hover:text-primary hover:border-primary disabled:opacity-40 flex items-center gap-0.5 cursor-pointer transition"
            >
              <ChevronLeft className="w-3 h-3" /> मागील
            </button>
            <span className="h-5 px-2 rounded-sm bg-primary/10 text-primary border border-primary/20 font-bold inline-flex items-center">
              पान {safePage} / {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
              className="h-5 px-2 border border-slate-300 rounded-sm bg-white hover:bg-primary/10 hover:text-primary hover:border-primary disabled:opacity-40 flex items-center gap-0.5 cursor-pointer transition"
            >
              पुढील <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Compact Bottom Action Summary Bar */}
      <div className="bg-white border border-slate-300 border-l-4 border-l-primary rounded-sm px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 shadow-xs shrink-0">
        <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
          <Info className="w-3.5 h-3.5 text-primary shrink-0" />
          <span>
            <strong className="text-primary">टीप:</strong> केवळ नवीन वैध आणि बदललेल्या विद्यमान (
            <strong className="text-primary">{saveableValidCount}</strong>) नोंदीच जतन केल्या जातील.
          </span>
        </div>

        <div className="flex items-center gap-2">
          {onNavigateToCustomers && (
            <button
              onClick={onNavigateToCustomers}
              className="h-7 px-2.5 bg-primary/10 hover:bg-primary/20 text-primary text-[11px] font-bold rounded-sm border border-primary/30 cursor-pointer transition"
            >
              📋 खातेदार यादी पहा
            </button>
          )}

          <button
            onClick={() => handleBulkSave(true)}
            disabled={isSaving || saveableValidCount === 0}
            className={`h-7 px-3.5 rounded-sm text-[11px] font-extrabold flex items-center gap-1.5 shadow-2xs transition cursor-pointer ${
              saveableValidCount > 0 && !isSaving
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed'
            }`}
          >
            {isSaving ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>{saveProgress || 'जतन होत आहे...'}</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" />
                <span>सर्व वैध खातेदार जतन करा ({saveableValidCount})</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* MODAL: LOAD EXISTING CUSTOMERS FOR BULK EDIT */}
      {showExistingModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-sm shadow-xl max-w-[97vw] xl:max-w-[1460px] w-full p-4 border border-slate-300 border-t-4 border-t-primary max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5 mb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-primary/10 text-primary border border-primary/20 rounded-sm">
                  <FolderDown className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-primary">
                    विद्यमान खातेदार डेटा लोड करा (Bulk Edit Customers)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    डेटाबेसमधून खातेदार निवडून ग्रिडमध्ये आणा आणि त्यांचे नाव, पत्ता किंवा संपर्क माहिती एकाच वेळी अपडेट करा.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowExistingModal(false)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-primary/5 border border-primary/20 rounded-sm p-2.5 mb-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
                  <input
                    type="text"
                    value={existingSearch}
                    onChange={(e) => setExistingSearch(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && fetchExistingCustomers(1)}
                    placeholder="नाव, मधले नाव, जुना क्र., मोबाईल, आधार, पॅन किंवा CIF..."
                    className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-sm text-xs bg-white focus:outline-none focus:border-primary"
                  />
                </div>
                <button
                  onClick={() => fetchExistingCustomers(1)}
                  disabled={isLoadingExisting}
                  className="px-3 py-1.5 bg-primary text-white font-bold rounded-sm cursor-pointer hover:opacity-90 flex items-center gap-1"
                >
                  {isLoadingExisting ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}
                  <span>शोधा</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {isHoAdmin && branches.length > 0 && (
                  <select
                    value={existingBranchFilter}
                    onChange={(e) => setExistingBranchFilter(e.target.value)}
                    className="border border-slate-300 rounded-sm px-2 py-1 bg-white font-medium focus:outline-none focus:border-primary"
                  >
                    <option value="all">सर्व शाखा</option>
                    {branches.map((b) => (
                      <option key={b.branchID} value={String(b.branchID)}>
                        {b.branchName}
                      </option>
                    ))}
                  </select>
                )}

                <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 font-medium select-none">
                  <input
                    type="checkbox"
                    checked={existingOnlyIncomplete}
                    onChange={(e) => setExistingOnlyIncomplete(e.target.checked)}
                    className="rounded-sm accent-primary cursor-pointer"
                  />
                  <span>केवळ अपूर्ण माहिती</span>
                </label>

                <label className="flex items-center gap-1.5 cursor-pointer text-[#7C2418] font-bold select-none">
                  <input
                    type="checkbox"
                    checked={existingOnlyNonOpeningDate}
                    onChange={(e) => setExistingOnlyNonOpeningDate(e.target.checked)}
                    className="rounded-sm accent-primary cursor-pointer"
                  />
                  <span>केवळ {formatDisplayDateShort(defaultOpeningRegDate)} नसलेले</span>
                </label>

                <div className="flex items-center gap-1 text-slate-600">
                  <span>मर्यादा:</span>
                  <select
                    value={existingLimit}
                    onChange={(e) => {
                      const nextLim = Number(e.target.value);
                      setExistingLimit(nextLim);
                      fetchExistingCustomers(1, nextLim);
                    }}
                    className="border border-slate-300 rounded-sm px-1.5 py-1 bg-white font-semibold focus:outline-none focus:border-primary"
                  >
                    <option value={25}>२५</option>
                    <option value={50}>५०</option>
                    <option value={100}>१००</option>
                    <option value={200}>२००</option>
                    <option value={500}>५००</option>
                    <option value={0}>सर्व (All)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto border border-slate-300 rounded-sm mb-2.5 max-h-[52vh] custom-scrollbar">
              <table className="w-full text-left border-collapse text-[11px] leading-tight whitespace-nowrap">
                <thead className="bg-[#5A1A14] text-amber-50 font-bold sticky top-0 border-b-2 border-primary/30">
                  <tr className="h-6">
                    <th className="py-1 px-2 w-9 text-center border-r border-amber-400/25 whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={existingCustomersList.length > 0 && selectedExistingIds.size === existingCustomersList.length}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedExistingIds(new Set(existingCustomersList.map((c) => c.customerID)));
                          } else {
                            setSelectedExistingIds(new Set());
                          }
                        }}
                        className="w-3.5 h-3.5 rounded-sm accent-primary cursor-pointer align-middle"
                      />
                    </th>
                    <th className="py-1 px-2 w-24 border-r border-amber-400/25 whitespace-nowrap">CIF क्रमांक</th>
                    <th className="py-1 px-2 w-24 border-r border-amber-400/25 whitespace-nowrap">जुना क्र.</th>
                    <th className="py-1 px-2 w-24 border-r border-amber-400/25 whitespace-nowrap">नोंदणी दि.</th>
                    <th className="py-1 px-2 border-r border-amber-400/25 whitespace-nowrap">खातेदाराचे पूर्ण नाव</th>
                    <th className="py-1 px-2 w-28 border-r border-amber-400/25 whitespace-nowrap">मोबाईल नंबर</th>
                    <th className="py-1 px-2 w-32 border-r border-amber-400/25 whitespace-nowrap">आधार क्रमांक</th>
                    <th className="py-1 px-2 w-24 border-r border-amber-400/25 whitespace-nowrap">पॅन क्रमांक</th>
                    <th className="py-1 px-2 w-28 whitespace-nowrap">गाव / शहर</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100/80">
                  {isLoadingExisting ? (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-slate-500">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-primary" />
                        <span>खातेदार यादी लोड होत आहे...</span>
                      </td>
                    </tr>
                  ) : existingCustomersList.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-slate-500">
                        कोणतेही खातेदार सापडले नाहीत. कृपया शोध निकष तपासा.
                      </td>
                    </tr>
                  ) : (
                    existingCustomersList.map((c) => {
                      const isChecked = selectedExistingIds.has(c.customerID);
                      return (
                        <tr
                          key={c.customerID}
                          className={`h-6 hover:bg-primary/10 cursor-pointer transition-colors ${isChecked ? 'bg-primary/5' : ''}`}
                          onClick={() => {
                            setSelectedExistingIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(c.customerID)) next.delete(c.customerID);
                              else next.add(c.customerID);
                              return next;
                            });
                          }}
                        >
                          <td className="py-0.5 px-2 text-center border-r border-slate-200/70 align-middle" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {
                                setSelectedExistingIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(c.customerID)) next.delete(c.customerID);
                                  else next.add(c.customerID);
                                  return next;
                                });
                              }}
                              className="w-3.5 h-3.5 rounded-sm accent-primary cursor-pointer align-middle"
                            />
                          </td>
                          <td className="py-0.5 px-2 font-mono font-bold text-primary border-r border-slate-200/70 align-middle">{c.cifNo || '-'}</td>
                          <td className="py-0.5 px-2 font-mono font-bold text-[#7C2418] border-r border-slate-200/70 align-middle">{c.legacyCustomerNo || '-'}</td>
                          <td className="py-0.5 px-2 font-mono border-r border-slate-200/70 align-middle">{formatDisplayDateShort(c.registrationDate)}</td>
                          <td className="py-0.5 px-2 font-semibold text-slate-900 border-r border-slate-200/70 align-middle">
                            {c.firstName} {c.middleName || ''} {c.lastName}
                          </td>
                          <td className="py-0.5 px-2 font-mono border-r border-slate-200/70 align-middle">{c.mobileNo || <span className="text-slate-400 italic">रिकामे</span>}</td>
                          <td className="py-0.5 px-2 font-mono border-r border-slate-200/70 align-middle">{c.aadhaarNo || <span className="text-slate-400 italic">रिकामे</span>}</td>
                          <td className="py-0.5 px-2 font-mono border-r border-slate-200/70 align-middle">{c.panNo || <span className="text-slate-400 italic">रिकामे</span>}</td>
                          <td className="py-0.5 px-2 align-middle">{c.village || <span className="text-slate-400 italic">रिकामे</span>}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
              <div className="flex items-center gap-3 text-slate-600 font-medium">
                <span>
                  निवडलेले: <strong className="text-primary font-black">{selectedExistingIds.size}</strong> / {existingCustomersList.length} (एकूण जुळणारे: <strong>{existingTotalMatching}</strong>)
                </span>
                {existingLimit > 0 && existingTotalMatching > existingLimit && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={existingPage <= 1 || isLoadingExisting}
                      onClick={() => fetchExistingCustomers(Math.max(1, existingPage - 1))}
                      className="px-2 py-0.5 border border-slate-300 rounded-sm bg-white hover:bg-primary/10 disabled:opacity-40 cursor-pointer"
                    >
                      मागील
                    </button>
                    <span className="px-1.5 font-bold text-primary">
                      पान {existingPage} / {Math.max(1, Math.ceil(existingTotalMatching / existingLimit))}
                    </span>
                    <button
                      type="button"
                      disabled={existingPage >= Math.ceil(existingTotalMatching / existingLimit) || isLoadingExisting}
                      onClick={() => fetchExistingCustomers(existingPage + 1)}
                      className="px-2 py-0.5 border border-slate-300 rounded-sm bg-white hover:bg-primary/10 disabled:opacity-40 cursor-pointer"
                    >
                      पुढील
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setShowExistingModal(false)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-sm cursor-pointer transition"
                >
                  रद्द करा
                </button>
                {existingTotalMatching > 0 && existingTotalMatching > existingCustomersList.length && (
                  <button
                    type="button"
                    onClick={() => handleLoadAllMatchingIntoGrid('replace')}
                    disabled={isLoadingAllExisting || isLoadingExisting}
                    className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-sm cursor-pointer transition shadow-xs flex items-center gap-1.5 disabled:opacity-50"
                    title="फिल्टरनुसार जुळणारे सर्व खातेदार एकाच क्लिकमध्ये ग्रिडमध्ये लोड करा"
                  >
                    {isLoadingAllExisting ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FolderDown className="w-3.5 h-3.5" />
                    )}
                    <span>सर्व जुळणारे लोड करा ({existingTotalMatching})</span>
                  </button>
                )}
                <button
                  onClick={() => handleLoadExistingIntoGrid('append')}
                  disabled={selectedExistingIds.size === 0 || isLoadingAllExisting}
                  className={`px-3 py-1.5 rounded-sm font-bold transition cursor-pointer ${
                    selectedExistingIds.size > 0 && !isLoadingAllExisting
                      ? 'bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  ग्रिडमध्ये जोडा (+ Append)
                </button>
                <button
                  onClick={() => handleLoadExistingIntoGrid('replace')}
                  disabled={selectedExistingIds.size === 0 || isLoadingAllExisting}
                  className={`px-3.5 py-1.5 rounded-sm font-bold transition cursor-pointer ${
                    selectedExistingIds.size > 0 && !isLoadingAllExisting
                      ? 'bg-primary hover:opacity-90 text-white shadow-xs'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  ग्रिड बदला (Replace Grid)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 1-CLICK SERVER-SIDE BULK ADDRESS UPDATE MODAL (ALL DB CUSTOMERS) */}
      {showDbAddressModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-sm shadow-xl max-w-xl w-full p-5 border border-slate-300 border-t-4 border-t-[#7C2418]">
            <div className="flex items-start justify-between gap-3 pb-3 mb-3 border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-sm bg-amber-100 text-[#7C2418] flex items-center justify-center shrink-0">
                  <MapPin className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-[#4A1410]">
                    सर्व खातेदारांचा पत्ता सेट करा (१-क्लिक बल्क अपडेट)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    ग्रिडमध्ये लोड न करता थेट डेटाबेसमधील सर्व खातेदारांचा पत्ता, गाव, तालुका व जिल्हा एकाच वेळी अपडेट करा.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDbAddressModal(false)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {sansthaDefaults && (
              <div className="mb-3 p-2.5 bg-amber-50/70 border border-amber-200 rounded-sm flex items-center justify-between gap-2 text-xs">
                <div className="text-[#4A1410] leading-snug">
                  <strong className="text-[#7C2418]">संस्थेचा पत्ता:</strong>{' '}
                  {[sansthaDefaults.address, sansthaDefaults.village, sansthaDefaults.taluka, sansthaDefaults.district].filter(Boolean).join(', ') || '-'}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDbAddrAddress(sansthaDefaults.address || '');
                    setDbAddrVillage(sansthaDefaults.village || '');
                    setDbAddrTaluka(sansthaDefaults.taluka || '');
                    setDbAddrDistrict(sansthaDefaults.district || '');
                    setDbAddrPreview(null);
                  }}
                  className="px-2.5 py-1 bg-[#7C2418] hover:opacity-90 text-white text-[11px] font-bold rounded-sm shrink-0 cursor-pointer"
                >
                  संस्थेचा पत्ता भरा
                </button>
              </div>
            )}

            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {isHoAdmin && branches.length > 0 && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">लक्ष्य शाखा (Branch)</label>
                    <select
                      value={dbAddrBranchId}
                      onChange={(e) => {
                        setDbAddrBranchId(e.target.value);
                        setDbAddrPreview(null);
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-sm bg-white font-semibold focus:outline-none focus:border-primary"
                    >
                      <option value="all">सर्व शाखा (All Branches)</option>
                      {branches.map((b) => (
                        <option key={b.branchID} value={String(b.branchID)}>
                          {b.branchName} ({b.branchCode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className={isHoAdmin && branches.length > 0 ? '' : 'sm:col-span-2'}>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">अपडेट मोड (Update Mode)</label>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDbAddrMode('OnlyBlank');
                        setDbAddrPreview(null);
                      }}
                      className={`flex-1 py-1.5 px-2 rounded-sm font-bold text-[11px] border cursor-pointer transition ${
                        dbAddrMode === 'OnlyBlank'
                          ? 'bg-emerald-600 text-white border-emerald-700'
                          : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      फक्त रिकामे भरा (सुरक्षित)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDbAddrMode('OverwriteAll');
                        setDbAddrPreview(null);
                      }}
                      className={`flex-1 py-1.5 px-2 rounded-sm font-bold text-[11px] border cursor-pointer transition ${
                        dbAddrMode === 'OverwriteAll'
                          ? 'bg-[#7C2418] text-white border-[#5A1A14]'
                          : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      सर्व ओव्हरराईट करा
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  पत्ता (Address) <span className="text-slate-400 font-normal">(रिकामे ठेवल्यास पत्ता बदलणार नाही)</span>
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={dbAddrAddress}
                  onChange={(e) => {
                    setDbAddrAddress(e.target.value);
                    setDbAddrPreview(null);
                  }}
                  placeholder="उदा. मु.पो. पडवळवाडी, ता. पन्हाळा, जि. कोल्हापूर"
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-sm focus:outline-none focus:border-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">गाव / शहर</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={dbAddrVillage}
                    onChange={(e) => {
                      setDbAddrVillage(e.target.value);
                      setDbAddrPreview(null);
                    }}
                    placeholder="उदा. पडवळवाडी"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-sm focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">तालुका</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={dbAddrTaluka}
                    onChange={(e) => {
                      setDbAddrTaluka(e.target.value);
                      setDbAddrPreview(null);
                    }}
                    placeholder="उदा. पन्हाळा"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-sm focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">जिल्हा</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={dbAddrDistrict}
                    onChange={(e) => {
                      setDbAddrDistrict(e.target.value);
                      setDbAddrPreview(null);
                    }}
                    placeholder="उदा. कोल्हापूर"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-sm focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              {dbAddrPreview && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-sm text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-emerald-900">
                    <span>एकूण जुळणारे खातेदार: <strong>{dbAddrPreview.totalMatchingCustomers}</strong></span>
                    <span className="text-[#7C2418]">अपडेट होणारे: <strong>{dbAddrPreview.willUpdateCount}</strong></span>
                    <span className="text-slate-600">अबाधित: <strong>{dbAddrPreview.unchangedCount}</strong></span>
                  </div>
                  {dbAddrPreview.sampleCustomers?.length > 0 && (
                    <div className="text-[10.5px] text-slate-700 pt-1 border-t border-emerald-200/70 space-y-0.5">
                      <div className="font-bold text-slate-600">नमुना बदल (पहिले {dbAddrPreview.sampleCustomers.length}):</div>
                      {dbAddrPreview.sampleCustomers.map((s: any) => (
                        <div key={s.customerID} className="truncate">
                          • <span className="font-mono font-bold text-primary">{s.cifNo}</span> {s.fullName}:{' '}
                          <span className="text-slate-500">{s.currentAddress || s.currentVillage || 'रिकामे'}</span> →{' '}
                          <strong className="text-emerald-800">{[s.newAddress, s.newVillage, s.newTaluka, s.newDistrict].filter(Boolean).join(', ')}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-4 border-t border-slate-200 text-xs">
              <button
                type="button"
                onClick={handlePreviewDbAddress}
                disabled={isLoadingDbAddrPreview || isApplyingDbAddr}
                className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 font-bold rounded-sm cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                {isLoadingDbAddrPreview ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                <span>प्रिव्ह्यू पहा (Preview Count)</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowDbAddressModal(false)}
                  disabled={isApplyingDbAddr}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-sm cursor-pointer"
                >
                  रद्द करा
                </button>
                <button
                  type="button"
                  onClick={handleApplyDbAddress}
                  disabled={isApplyingDbAddr || isLoadingDbAddrPreview}
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-sm cursor-pointer shadow-xs flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isApplyingDbAddr ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>
                    {isApplyingDbAddr
                      ? 'अपडेट होत आहे...'
                      : dbAddrPreview
                        ? `सर्व ${dbAddrPreview.willUpdateCount} खातेदार अपडेट करा`
                        : 'सर्व खातेदार अपडेट करा'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUCCESS / BATCH RESULT MODAL */}
      {saveResultModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-sm shadow-xl max-w-md w-full p-5 border border-slate-300 border-t-4 border-t-primary text-center">
            <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-3">
              <CheckCircle2 className="w-7 h-7" />
            </div>

            <h3 className="text-base font-black text-primary mb-1">खातेदार बल्क व्यवहार यशस्वी!</h3>
            <p className="text-xs text-slate-500 mb-4">{saveResultModal.message}</p>

            <div className="bg-primary/5 border border-primary/20 rounded-sm p-3 mb-4 text-xs text-left space-y-1.5 font-medium">
              <div className="flex justify-between">
                <span className="text-slate-600">बॅच क्रमांक:</span>
                <span className="font-bold text-slate-900 font-mono">{saveResultModal.batchNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">नवीन नोंदलेले खातेदार (Inserted):</span>
                <span className="font-black text-emerald-700">{saveResultModal.importedCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">अद्ययावत केलेले खातेदार (Updated):</span>
                <span className="font-black text-primary">{saveResultModal.updatedCount}</span>
              </div>
              {saveResultModal.importedCount > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-600">नवीन CIF क्रमांक श्रेणी:</span>
                  <span className="font-bold text-primary font-mono">
                    {saveResultModal.startCif} ते {saveResultModal.endCif}
                  </span>
                </div>
              )}
              {saveResultModal.skippedCount > 0 && (
                <div className="flex justify-between text-rose-600">
                  <span>वगळलेल्या (त्रुटी) ओळी:</span>
                  <span className="font-bold">{saveResultModal.skippedCount}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-center gap-2">
              <button
                onClick={() => setSaveResultModal(null)}
                className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-sm cursor-pointer transition"
              >
                पुढील नोंदणी करा
              </button>
              {onNavigateToCustomers && (
                <button
                  onClick={() => {
                    setSaveResultModal(null);
                    onNavigateToCustomers();
                  }}
                  className="px-4 py-1.5 bg-primary hover:opacity-90 text-white text-xs font-bold rounded-sm cursor-pointer transition shadow-xs"
                >
                  📋 खातेदार यादी पहा
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
