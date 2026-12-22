import React, { useState, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import api from '../utils/api';
import CustomerSearchSelect, { CustomerOption } from './common/CustomerSearchSelect';
import {
  X,
  Upload,
  Download,
  Trash2,
  Plus,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Save,
  RefreshCw,
  FileSpreadsheet,
  CheckSquare,
  ChevronDown,
  ChevronUp
} from 'lucide-react';

interface Customer extends CustomerOption {
  id?: number;
  customerId?: number;
  legacyCustomerNo?: string;
  memberCode?: string;
  fullName?: string;
  customerName?: string;
  customerCode?: string;
  birthDate?: string;
  nomineeName?: string;
  nomineeRelation?: string;
}

interface FdSchemeSlab {
  fromDays: number;
  toDays: number;
  interestRate: number;
  seniorCitizenRate: number;
  isActive?: boolean;
}

interface FdSchemeItem {
  fdSchemeID: number;
  schemeCode?: string;
  schemeName: string;
  interestRate: number;
  seniorCitizenInterestRate?: number;
  durationMonths?: number;
  durationType?: string;
  schemeDurationModel?: string;
  minDurationDays?: number;
  interestType?: string;
  interestPostingMethod?: string;
  interestCompoundingFrequency?: string;
  slabs?: FdSchemeSlab[];
  branchID?: number | null;
}

interface ExistingMigratedAccount {
  fdAccountID: number;
  branchID: number;
  fdSchemeID: number;
  accountNo: string;
  legacyAccountNumber?: string;
  depositAmount: number;
  legacyAccruedInt: number;
  status: string;
}

export interface StagingFdRow {
  rowKey: string;
  branchID: number;
  fdSchemeID: number;
  customerID: number;
  rawCustomerHint: string;
  legacyAccountNumber: string;
  openingDate: string; // YYYY-MM-DD
  depositAmount: number;
  interestRate: number;
  durationValue: number;
  durationType: 'Months' | 'Years' | 'Days';
  maturityDate: string; // YYYY-MM-DD
  maturityAmount: number;
  legacyAccruedInt: number;
  lastInterestPostingDate: string; // YYYY-MM-DD or ''
  nomineeName: string;
  nomineeRelation: string;
  remarks: string;
}

interface ValidatedStagingFdRow extends StagingFdRow {
  errors: string[];
  isValid: boolean;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  defaultBranchId: number;
  defaultSchemeId: number;
  branches: any[];
  schemes: FdSchemeItem[];
  customers: Customer[];
  existingAccounts: ExistingMigratedAccount[];
  isLocked: boolean;
  isHOUser: boolean;
  onImportSuccess: (message: string) => void;
}

const getSchemeId = (s: any): number => Number(s?.fdSchemeID ?? s?.fdSchemeId ?? s?.FdSchemeID ?? 0);
const getCustId = (c: any): number => Number(c?.customerID ?? c?.id ?? c?.customerId ?? 0);

const toAsciiDigits = (input: any): string => {
  if (input === null || input === undefined) return '';
  const devanagari = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
  let s = String(input).trim();
  devanagari.forEach((d, idx) => {
    s = s.split(d).join(String(idx));
  });
  return s;
};

const parseCleanNumber = (val: any): number => {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const s = toAsciiDigits(val).replace(/[₹,\s]/g, '');
  if (!s) return 0;
  const num = parseFloat(s);
  return isNaN(num) ? 0 : num;
};

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);

const parseExcelDateToYmd = (raw: any): string => {
  if (raw === null || raw === undefined || raw === '') return '';
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return `${raw.getFullYear()}-${pad2(raw.getMonth() + 1)}-${pad2(raw.getDate())}`;
  }
  if (typeof raw === 'number' && raw > 1000 && raw < 100000) {
    // Excel 1900 date serial
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    }
  }

  const str = toAsciiDigits(raw).split('T')[0].trim();
  if (!str) return '';

  // Numeric serial passed as string
  if (/^\d{5}$/.test(str)) {
    const serial = parseInt(str, 10);
    if (serial > 15000 && serial < 70000) {
      const d = new Date(Math.floor(serial - 25569) * 86400 * 1000);
      if (!isNaN(d.getTime())) {
        return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
      }
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const ymdMatch = str.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/);
  if (ymdMatch) {
    const y = parseInt(ymdMatch[1], 10);
    const m = parseInt(ymdMatch[2], 10);
    const d = parseInt(ymdMatch[3], 10);
    if (y >= 1950 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyMatch = str.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    let y = parseInt(dmyMatch[3], 10);
    if (y < 100) y += y >= 50 ? 1900 : 2000;
    if (y >= 1950 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  return '';
};

const computeMaturityDate = (opDateStr: string, val: number, unit: 'Months' | 'Years' | 'Days'): string => {
  if (!opDateStr || !val || val <= 0) return '';
  const parts = opDateStr.split('-');
  if (parts.length !== 3) return '';
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return '';

  if (unit === 'Days') {
    const dt = new Date(year, month - 1, day);
    dt.setDate(dt.getDate() + val);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }
  if (unit === 'Years') {
    const targetYear = year + val;
    const maxDay = new Date(targetYear, month, 0).getDate();
    return `${targetYear}-${pad2(month)}-${pad2(Math.min(day, maxDay))}`;
  }
  const totalMonths = year * 12 + (month - 1) + val;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = new Date(targetYear, targetMonth, 0).getDate();
  return `${targetYear}-${pad2(targetMonth)}-${pad2(Math.min(day, maxDay))}`;
};

const computeMaturityAmount = (
  principal: number,
  rate: number,
  opDateStr: string,
  matDateStr: string,
  scheme?: FdSchemeItem
): number => {
  if (!principal || principal <= 0) return 0;
  if (!rate || rate <= 0) return Math.round(principal);

  let diffDays = 0;
  if (opDateStr && matDateStr) {
    const d1 = new Date(opDateStr);
    const d2 = new Date(matDateStr);
    if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 > d1) {
      diffDays = Math.round((d2.getTime() - d1.getTime()) / 86400000);
    }
  }
  if (diffDays <= 0) return Math.round(principal);

  const type = (scheme?.interestType || '').toLowerCase();
  const schemeNameLow = (scheme?.schemeName || '').toLowerCase();
  if (type.includes('mis') || type.includes('monthly')) {
    return Math.round(principal);
  }

  // Damduppat (Double) schemes: exact 2x maturity amount when left blank in Excel
  if (type.includes('damduppat') || schemeNameLow.includes('दामदुप्पट') || schemeNameLow.includes('damduppat')) {
    return Math.round(principal * 2);
  }

  const isCompound =
    type.includes('compound') ||
    type.includes('cumulative') ||
    type.includes('चक्रवाढ') ||
    schemeNameLow.includes('दाम') ||
    (scheme?.interestPostingMethod || '').toLowerCase() === 'on interest';

  if (!isCompound || scheme?.durationType === 'Days' || diffDays < 90) {
    return Math.round(principal * (1 + (rate * (diffDays / 365.0)) / 100));
  }

  let n = 4;
  const freq = (scheme?.interestCompoundingFrequency || '').toLowerCase();
  if (freq.includes('half') || freq.includes('2')) n = 2;
  else if (freq.includes('year') || freq.includes('1')) n = 1;
  else if (freq.includes('month') || freq.includes('12')) n = 12;

  const t = diffDays / 365.0;
  return Math.round(principal * Math.pow(1 + rate / (n * 100), n * t));
};

export const downloadFdObSampleExcel = (
  schemes: FdSchemeItem[],
  branches: any[],
  customers: Customer[] = []
) => {
  const sampleSchemeName = schemes[0]?.schemeName || 'दामदुप्पट ठेव योजना 8 वर्षे';
  const sampleRate = schemes[0]?.interestRate || 9.5;
  const sampleMonths = schemes[0]?.durationMonths || 96;
  const sampleCust1 = customers[0];
  const sampleCust2 = customers[1];

  const templateRows = [
    {
      'जुना पावती क्र. (Old Receipt No)': '12303',
      'खातेदार आयडी (Customer ID)': sampleCust1 ? getCustId(sampleCust1) : 1722,
      'CIF क्र. (CIF No)': sampleCust1?.cifNo || 'CIF001722',
      'जुना खातेदार क्र. (Old Customer No)': sampleCust1?.legacyCustomerNo || '',
      'खातेदाराचे नाव (Customer Name)': sampleCust1
        ? `${sampleCust1.firstName || ''} ${sampleCust1.middleName || ''} ${sampleCust1.lastName || ''}`.replace(/\s+/g, ' ').trim()
        : 'रामचंद्र संभाजी पाटील',
      'मोबाईल क्र. (Mobile No)': sampleCust1?.mobileNo || '',
      'योजना नाव (Scheme Name)': sampleSchemeName,
      'ठेव तारीख (Opening Date DD/MM/YYYY)': '30/05/2019',
      'ठेव मुद्दल (Deposit Amount)': 10000,
      'व्याजदर % (Interest Rate)': sampleRate,
      'कालावधी (Duration)': sampleMonths,
      'कालावधी प्रकार (Months/Years/Days)': 'Months',
      'मुदतपूर्ती तारीख (Maturity Date DD/MM/YYYY)': '30/05/2027',
      'मुदतपूर्ती रक्कम (Maturity Amount)': 20000,
      '३१/०३ पर्यंत जमा व्याज (Accrued Interest)': 7780,
      'शेवटची व्याज तारीख (Last Interest Date DD/MM/YYYY)': '31/03/2026',
      'वारसदार नाव (Nominee Name)': '',
      'नाते (Nominee Relation)': '',
      'शेरा (Remarks)': '३१/०३ पूर्वीची स्थलांतरित ठेव'
    },
    {
      'जुना पावती क्र. (Old Receipt No)': '12304',
      'खातेदार आयडी (Customer ID)': sampleCust2 ? getCustId(sampleCust2) : 804,
      'CIF क्र. (CIF No)': sampleCust2?.cifNo || 'CIF000804',
      'जुना खातेदार क्र. (Old Customer No)': sampleCust2?.legacyCustomerNo || '',
      'खातेदाराचे नाव (Customer Name)': sampleCust2
        ? `${sampleCust2.firstName || ''} ${sampleCust2.middleName || ''} ${sampleCust2.lastName || ''}`.replace(/\s+/g, ' ').trim()
        : 'भगवान दादू पाटील',
      'मोबाईल क्र. (Mobile No)': sampleCust2?.mobileNo || '',
      'योजना नाव (Scheme Name)': sampleSchemeName,
      'ठेव तारीख (Opening Date DD/MM/YYYY)': '31/03/2020',
      'ठेव मुद्दल (Deposit Amount)': 1000,
      'व्याजदर % (Interest Rate)': sampleRate,
      'कालावधी (Duration)': sampleMonths,
      'कालावधी प्रकार (Months/Years/Days)': 'Months',
      'मुदतपूर्ती तारीख (Maturity Date DD/MM/YYYY)': '31/03/2028',
      'मुदतपूर्ती रक्कम (Maturity Amount)': 2000,
      '३१/०३ पर्यंत जमा व्याज (Accrued Interest)': 772,
      'शेवटची व्याज तारीख (Last Interest Date DD/MM/YYYY)': '31/03/2026',
      'वारसदार नाव (Nominee Name)': '',
      'नाते (Nominee Relation)': '',
      'शेरा (Remarks)': '३१/०३ पूर्वीची स्थलांतरित ठेव'
    }
  ];

  const customerRefRows = (Array.isArray(customers) ? customers : []).map((c) => ({
    'खातेदार आयडी (Customer ID)': getCustId(c),
    'CIF क्र. (CIF No)': c.cifNo || '',
    'जुना खातेदार क्र. (Old Customer No)': c.legacyCustomerNo || '',
    'खातेदाराचे पूर्ण नाव (Customer Name)': `${c.firstName || ''} ${c.middleName || ''} ${c.lastName || ''}`
      .replace(/\s+/g, ' ')
      .trim(),
    'मोबाईल क्र. (Mobile No)': c.mobileNo || '',
    'शाखा क्र. (BranchID)': (c as any).branchID || 1
  }));

  const schemeRefRows = schemes.map((s) => ({
    'योजना क्र. (SchemeID)': getSchemeId(s),
    'योजना कोड (Scheme Code)': s.schemeCode || '-',
    'योजना अचूक नाव (Exact Scheme Name)': s.schemeName,
    'व्याजदर % (Rate)': s.interestRate,
    'मुदत महिने (Duration Months)': s.durationMonths || 12,
    'व्याज मोजणी पद्धत (Posting Method)': s.interestPostingMethod || 'On Principal'
  }));

  const branchRefRows = (Array.isArray(branches) ? branches : []).map((b: any) => ({
    'शाखा क्र. (BranchID)': b.branchID || b.id,
    'शाखा नाव (Branch Name)': b.branchName
  }));

  const wb = XLSX.utils.book_new();
  const wsMain = XLSX.utils.json_to_sheet(templateRows);
  XLSX.utils.book_append_sheet(wb, wsMain, 'FD_Opening_Balance');

  if (customerRefRows.length > 0) {
    const wsCustomers = XLSX.utils.json_to_sheet(customerRefRows);
    XLSX.utils.book_append_sheet(wb, wsCustomers, 'Customers_Master_Ref');
  }
  if (schemeRefRows.length > 0) {
    const wsSchemes = XLSX.utils.json_to_sheet(schemeRefRows);
    XLSX.utils.book_append_sheet(wb, wsSchemes, 'Schemes_Reference');
  }
  if (branchRefRows.length > 0) {
    const wsBranches = XLSX.utils.json_to_sheet(branchRefRows);
    XLSX.utils.book_append_sheet(wb, wsBranches, 'Branches_Reference');
  }

  XLSX.writeFile(wb, `FD_Opening_Balance_CustomerFirst_Format.xlsx`);
};

export const FdOpeningBalanceExcelImportModal: React.FC<Props> = ({
  isOpen,
  onClose,
  defaultBranchId,
  defaultSchemeId,
  branches,
  schemes,
  customers,
  existingAccounts,
  isLocked,
  isHOUser,
  onImportSuccess
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<number>(defaultBranchId || 1);
  const [fallbackSchemeId, setFallbackSchemeId] = useState<number>(
    defaultSchemeId > 0 ? defaultSchemeId : (schemes[0] ? getSchemeId(schemes[0]) : 0)
  );
  const [rows, setRows] = useState<StagingFdRow[]>([]);
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(new Set());
  const [filterMode, setFilterMode] = useState<'ALL' | 'VALID' | 'ERROR'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [isTallyConfirmed, setIsTallyConfirmed] = useState(false);
  const [expectedPrincipalStr, setExpectedPrincipalStr] = useState('');
  const [showSchemeBreakdown, setShowSchemeBreakdown] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState('');

  // Strict Customer-ID First Lookup Indexes (CustomerID -> CIF No -> LegacyCustomerNo -> Customer Name)
  const customerIndexes = useMemo(() => {
    const byId = new Map<number, Customer>();
    const byCif = new Map<string, Customer>();
    const byNumericCif = new Map<number, Customer>();
    const byBranchLegacyCust = new Map<string, Customer>();
    const byGlobalLegacyCust = new Map<string, Customer[]>();
    const byFullName = new Map<string, Customer[]>();

    const normalizeName = (s: string) =>
      s.replace(/\s+/g, ' ').trim().toLowerCase();

    for (const c of customers) {
      const id = getCustId(c);
      if (id <= 0) continue;
      byId.set(id, c);

      if (c.cifNo && c.cifNo.trim()) {
        const cifClean = c.cifNo.trim().toLowerCase();
        byCif.set(cifClean, c);
        const cifNum = parseInt(cifClean.replace(/\D/g, ''), 10);
        if (!isNaN(cifNum) && cifNum > 0 && !byNumericCif.has(cifNum)) {
          byNumericCif.set(cifNum, c);
        }
      }

      // Strictly Customer.LegacyCustomerNo (जुना खातेदार क्र. — never MemberCode)
      const legCust = String(c.legacyCustomerNo || '').trim().toLowerCase();
      if (legCust) {
        const bId = Number((c as any).branchID || 0);
        const bKey = `${bId}|${legCust}`;
        if (!byBranchLegacyCust.has(bKey)) {
          byBranchLegacyCust.set(bKey, c);
        }
        const gArr = byGlobalLegacyCust.get(legCust) || [];
        gArr.push(c);
        byGlobalLegacyCust.set(legCust, gArr);
      }

      const f = (c.firstName || '').trim();
      const m = (c.middleName || '').trim();
      const l = (c.lastName || '').trim();
      const variants = new Set<string>();
      if (c.fullName) variants.add(normalizeName(c.fullName));
      if (c.customerName) variants.add(normalizeName(c.customerName));
      if (f || l) {
        variants.add(normalizeName(`${f} ${m} ${l}`));
        variants.add(normalizeName(`${f} ${l}`));
      }
      variants.forEach((v) => {
        if (!v) return;
        const arr = byFullName.get(v) || [];
        arr.push(c);
        byFullName.set(v, arr);
      });
    }

    return {
      byId,
      byCif,
      byNumericCif,
      byBranchLegacyCust,
      byGlobalLegacyCust,
      byFullName,
      normalizeName
    };
  }, [customers]);

  const schemeMap = useMemo(() => {
    const m = new Map<number, FdSchemeItem>();
    schemes.forEach((s) => {
      const sid = getSchemeId(s);
      if (sid > 0) m.set(sid, s);
    });
    return m;
  }, [schemes]);

  const existingLegacySet = useMemo(() => {
    const set = new Set<string>();
    for (const acc of existingAccounts) {
      if (acc.legacyAccountNumber && acc.legacyAccountNumber.trim()) {
        set.add(`${acc.branchID}|${acc.fdSchemeID}|${acc.legacyAccountNumber.trim().toLowerCase()}`);
      }
    }
    return set;
  }, [existingAccounts]);

  const todayYmd = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }, []);

  // Validate all staging rows live
  const validatedRows: ValidatedStagingFdRow[] = useMemo(() => {
    const seenBatchKeys = new Map<string, number>();
    rows.forEach((r) => {
      if (r.legacyAccountNumber && r.legacyAccountNumber.trim() && r.fdSchemeID > 0) {
        const key = `${r.branchID}|${r.fdSchemeID}|${r.legacyAccountNumber.trim().toLowerCase()}`;
        seenBatchKeys.set(key, (seenBatchKeys.get(key) || 0) + 1);
      }
    });

    return rows.map((r) => {
      const errs: string[] = [];
      if (!r.customerID || !customerIndexes.byId.has(r.customerID)) {
        errs.push(r.rawCustomerHint ? `खातेदार सापडला नाही (${r.rawCustomerHint})` : 'खातेदार निवडा');
      }
      if (!r.fdSchemeID || !schemeMap.has(r.fdSchemeID)) {
        errs.push('ठेव योजना निवडा');
      } else {
        const matchedSch = schemeMap.get(r.fdSchemeID);
        if (matchedSch?.branchID && Number(matchedSch.branchID) > 0 && Number(matchedSch.branchID) !== Number(r.branchID)) {
          errs.push(`ही योजना फक्त शाखा #${matchedSch.branchID} साठीच मर्यादित आहे`);
        }
      }
      if (!r.openingDate) {
        errs.push('ठेव तारीख रिकामी आहे');
      } else if (r.openingDate > todayYmd) {
        errs.push(`ठेव तारीख भविष्यातील आहे (${r.openingDate})`);
      }
      if (!r.maturityDate) {
        errs.push('मुदतपूर्ती तारीख रिकामी आहे');
      } else if (r.openingDate && r.maturityDate <= r.openingDate) {
        errs.push('मुदतपूर्ती तारीख ठेव तारखेपेक्षा पुढील हवी');
      }
      if (!r.depositAmount || r.depositAmount <= 0) {
        errs.push('ठेव मुद्दल ० पेक्षा जास्त हवी');
      }
      const sch = schemeMap.get(r.fdSchemeID);
      const isMis = (sch?.interestType || '').toLowerCase().includes('mis');
      if (!isMis && r.maturityAmount > 0 && r.depositAmount > 0 && r.maturityAmount < r.depositAmount) {
        errs.push('मुदतपूर्ती रक्कम मुद्दलापेक्षा कमी आहे');
      }

      if (r.legacyAccountNumber && r.legacyAccountNumber.trim() && r.fdSchemeID > 0) {
        const cleanLeg = r.legacyAccountNumber.trim().toLowerCase();
        const key = `${r.branchID}|${r.fdSchemeID}|${cleanLeg}`;
        if (existingLegacySet.has(key)) {
          errs.push(`जुना पावती क्र. '${r.legacyAccountNumber.trim()}' आधीच डेटाबेसमध्ये आहे`);
        } else if ((seenBatchKeys.get(key) || 0) > 1) {
          errs.push(`जुना पावती क्र. '${r.legacyAccountNumber.trim()}' एक्सेलमध्ये दुबार आहे`);
        }
      }

      return {
        ...r,
        errors: errs,
        isValid: errs.length === 0
      };
    });
  }, [rows, customerIndexes, schemeMap, existingLegacySet, todayYmd]);

  // Tally Summary Computations
  const tallySummary = useMemo(() => {
    let validCount = 0;
    let errorCount = 0;
    let totalPrincipal = 0;
    let totalAccrued = 0;
    let totalMaturity = 0;

    const byScheme = new Map<
      number,
      {
        schemeId: number;
        schemeName: string;
        isCompound: boolean;
        importCount: number;
        importPrincipal: number;
        importAccrued: number;
        existingCount: number;
        existingPrincipal: number;
        existingAccrued: number;
      }
    >();

    // Seed existing DB totals for schemes that appear in existingAccounts or staging
    for (const ex of existingAccounts) {
      if (ex.status === 'Closed' || ex.status === 'Renewed') continue;
      const sch = schemeMap.get(ex.fdSchemeID);
      if (!sch) continue;
      const entry = byScheme.get(ex.fdSchemeID) || {
        schemeId: ex.fdSchemeID,
        schemeName: sch.schemeName,
        isCompound: (sch.interestPostingMethod || '').toLowerCase() === 'on interest',
        importCount: 0,
        importPrincipal: 0,
        importAccrued: 0,
        existingCount: 0,
        existingPrincipal: 0,
        existingAccrued: 0
      };
      entry.existingCount += 1;
      entry.existingPrincipal += Number(ex.depositAmount) || 0;
      entry.existingAccrued += Number(ex.legacyAccruedInt) || 0;
      byScheme.set(ex.fdSchemeID, entry);
    }

    for (const r of validatedRows) {
      if (r.isValid) validCount += 1;
      else errorCount += 1;

      totalPrincipal += Number(r.depositAmount) || 0;
      totalAccrued += Number(r.legacyAccruedInt) || 0;
      totalMaturity += Number(r.maturityAmount) || 0;

      if (r.fdSchemeID > 0) {
        const sch = schemeMap.get(r.fdSchemeID);
        const entry = byScheme.get(r.fdSchemeID) || {
          schemeId: r.fdSchemeID,
          schemeName: sch?.schemeName || `योजना #${r.fdSchemeID}`,
          isCompound: (sch?.interestPostingMethod || '').toLowerCase() === 'on interest',
          importCount: 0,
          importPrincipal: 0,
          importAccrued: 0,
          existingCount: 0,
          existingPrincipal: 0,
          existingAccrued: 0
        };
        entry.importCount += 1;
        entry.importPrincipal += Number(r.depositAmount) || 0;
        entry.importAccrued += Number(r.legacyAccruedInt) || 0;
        byScheme.set(r.fdSchemeID, entry);
      }
    }

    const schemeBreakdowns = Array.from(byScheme.values()).filter((s) => s.importCount > 0);

    return {
      totalRows: validatedRows.length,
      validCount,
      errorCount,
      totalPrincipal,
      totalAccrued,
      totalMaturity,
      schemeBreakdowns
    };
  }, [validatedRows, existingAccounts, schemeMap]);

  const resolveSchemeFromText = (rawScheme: string): FdSchemeItem | undefined => {
    const clean = (rawScheme || '').trim().toLowerCase();
    if (!clean) return schemeMap.get(fallbackSchemeId) || schemes[0];
    const exact = schemes.find(
      (s) =>
        s.schemeName.trim().toLowerCase() === clean ||
        (s.schemeCode && s.schemeCode.trim().toLowerCase() === clean)
    );
    if (exact) return exact;
    const partial = schemes.find(
      (s) =>
        s.schemeName.toLowerCase().includes(clean) ||
        clean.includes(s.schemeName.toLowerCase())
    );
    return partial || schemeMap.get(fallbackSchemeId) || schemes[0];
  };

  // Strict Customer-ID First Resolution:
  // 1. CustomerID -> 2. CIF No -> 3. LegacyCustomerNo (जुना खातेदार क्र.) -> 4. Unambiguous Customer Name
  const resolveCustomerFromExcel = (
    rawCustomerId: string,
    rawCif: string,
    rawOldCustNo: string,
    rawName: string,
    rawMobile: string,
    targetBranchId: number
  ): { customerId: number; hint: string } => {
    // 1. Direct CustomerID (खातेदार आयडी)
    const cidDigits = toAsciiDigits(rawCustomerId).trim();
    if (cidDigits && /^\d+$/.test(cidDigits)) {
      const parsedId = parseInt(cidDigits, 10);
      if (parsedId > 0 && customerIndexes.byId.has(parsedId)) {
        return { customerId: parsedId, hint: `CustomerID: ${parsedId}` };
      }
    }

    // 2. CIF No (CIF क्र.)
    const cifClean = toAsciiDigits(rawCif).trim().toLowerCase();
    if (cifClean) {
      const byExactCif = customerIndexes.byCif.get(cifClean);
      if (byExactCif) return { customerId: getCustId(byExactCif), hint: rawCif };
      const numCif = parseInt(cifClean.replace(/\D/g, ''), 10);
      if (!isNaN(numCif) && numCif > 0) {
        const byNum = customerIndexes.byNumericCif.get(numCif);
        if (byNum) return { customerId: getCustId(byNum), hint: rawCif };
      }
    }

    // 3. Old Customer No (जुना खातेदार क्र. — Customers.LegacyCustomerNo)
    const oldCustClean = toAsciiDigits(rawOldCustNo).trim().toLowerCase();
    if (oldCustClean) {
      const branchHit = customerIndexes.byBranchLegacyCust.get(`${targetBranchId}|${oldCustClean}`);
      if (branchHit) {
        return { customerId: getCustId(branchHit), hint: `जुना खातेदार क्र.: ${rawOldCustNo}` };
      }
      const globalHits = customerIndexes.byGlobalLegacyCust.get(oldCustClean) || [];
      if (globalHits.length === 1) {
        return { customerId: getCustId(globalHits[0]), hint: `जुना खातेदार क्र.: ${rawOldCustNo}` };
      }
      if (globalHits.length > 1) {
        return {
          customerId: 0,
          hint: `जुना खातेदार क्र. '${rawOldCustNo}' एकापेक्षा जास्त शाखांत आहे — ड्रॉपडाऊनमधून निवडा`
        };
      }
    }

    // 4. Customer Full Name (+ Mobile disambiguation)
    const normName = customerIndexes.normalizeName(rawName || '');
    if (normName) {
      const candidates = customerIndexes.byFullName.get(normName) || [];
      if (candidates.length === 1) {
        return { customerId: getCustId(candidates[0]), hint: rawName };
      }
      if (candidates.length > 1) {
        const mobDigits = toAsciiDigits(rawMobile).replace(/\D/g, '');
        if (mobDigits.length >= 10) {
          const mobMatched = candidates.filter((c) => (c.mobileNo || '').replace(/\D/g, '').endsWith(mobDigits.slice(-10)));
          if (mobMatched.length === 1) {
            return { customerId: getCustId(mobMatched[0]), hint: rawName };
          }
        }
        return { customerId: 0, hint: `${rawName} (एकाच नावाचे ${candidates.length} खातेदार)` };
      }
    }

    const hintLabel =
      (rawCustomerId ? `CustomerID:${rawCustomerId}` : '') ||
      rawCif ||
      (rawOldCustNo ? `जुना क्र.:${rawOldCustNo}` : '') ||
      rawName ||
      '';
    return { customerId: 0, hint: hintLabel };
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setModalError('');
    setIsTallyConfirmed(false);
    setUploadedFileName(file.name);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = evt.target?.result;
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        const rawJson: Record<string, any>[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

        if (!rawJson || rawJson.length === 0) {
          setModalError('निवडलेल्या एक्सेल फाईलमध्ये कोणतीही ओळ आढळली नाही.');
          return;
        }

        const getField = (obj: Record<string, any>, patterns: string[]): any => {
          const keys = Object.keys(obj);
          for (const pat of patterns) {
            const pLow = pat.toLowerCase();
            const foundKey = keys.find((k) => k.trim().toLowerCase().includes(pLow));
            if (foundKey !== undefined && obj[foundKey] !== '' && obj[foundKey] !== null && obj[foundKey] !== undefined) {
              return obj[foundKey];
            }
          }
          return '';
        };

        const parsedRows: StagingFdRow[] = [];

        rawJson.forEach((rawRow, idx) => {
          const rawLegacyNo = String(
            getField(rawRow, ['जुना पावती', 'पावती क्र', 'जुना ठेव', 'old receipt', 'receipt no', 'old fd'])
          ).trim();
          const rawCustomerId = String(
            getField(rawRow, ['खातेदार आयडी', 'customer id', 'customerid', 'cust id'])
          ).trim();
          const rawCif = String(getField(rawRow, ['cif', 'सीआयएफ'])).trim();
          const rawOldCustNo = String(
            getField(rawRow, ['जुना खातेदार क्र', 'जुना खातेदार', 'old customer', 'legacy customer', 'legacycustomerno'])
          ).trim();
          const rawCustName = String(
            getField(rawRow, ['खातेदाराचे नाव', 'खातेदाराचे पूर्ण नाव', 'customer name', 'नाव', 'name'])
          ).trim();
          const rawMobile = String(getField(rawRow, ['मोबाईल', 'mobile', 'phone'])).trim();
          const rawScheme = String(getField(rawRow, ['योजना', 'scheme'])).trim();
          const rawOpDate = getField(rawRow, ['ठेव तारीख', 'ठेव दिनांक', 'उघडण्याची तारीख', 'opening date', 'deposit date']);
          const rawDeposit = getField(rawRow, ['ठेव मुद्दल', 'मुद्दल', 'ठेव रक्कम', 'deposit amount', 'principal', 'deposit']);
          const rawRate = getField(rawRow, ['व्याजदर', 'व्याज दर', 'interest rate', 'rate']);
          const rawDurVal = getField(rawRow, ['कालावधी (', 'कालावधी', 'मुदत', 'duration', 'tenor']);
          const rawDurType = String(getField(rawRow, ['कालावधी प्रकार', 'duration type', 'unit'])).trim();
          const rawMatDate = getField(rawRow, ['मुदतपूर्ती तारीख', 'मुदतपूर्ती दिनांक', 'maturity date']);
          const rawMatAmt = getField(rawRow, ['मुदतपूर्ती रक्कम', 'maturity amount']);
          const rawAccrued = getField(rawRow, ['जमा व्याज', 'साचलेले व्याज', 'accrued interest', 'accrued']);
          const rawLastIntDate = getField(rawRow, ['शेवटची व्याज', 'last interest']);
          const rawNominee = String(getField(rawRow, ['वारसदार नाव', 'वारसदार', 'nominee name', 'nominee'])).trim();
          const rawRelation = String(getField(rawRow, ['नाते', 'relation'])).trim();
          const rawRemarks = String(getField(rawRow, ['शेरा', 'remarks'])).trim();

          const depAmt = parseCleanNumber(rawDeposit);
          // Skip completely blank trailing rows
          if (!rawLegacyNo && !rawCif && !rawCustName && depAmt <= 0) {
            return;
          }

          const matchedScheme = resolveSchemeFromText(rawScheme);
          const resolvedSchemeId = matchedScheme ? getSchemeId(matchedScheme) : fallbackSchemeId;
          const effectiveScheme = matchedScheme || schemeMap.get(resolvedSchemeId);
          const { customerId, hint } = resolveCustomerFromExcel(
            rawCustomerId,
            rawCif,
            rawOldCustNo,
            rawCustName,
            rawMobile,
            selectedBranchId || 1
          );

          let durType: 'Months' | 'Years' | 'Days' = 'Months';
          const dtLow = rawDurType.toLowerCase();
          if (dtLow.includes('year') || dtLow.includes('वर्ष')) durType = 'Years';
          else if (dtLow.includes('day') || dtLow.includes('दिवस') || dtLow.includes('दिन')) durType = 'Days';
          else if (matchedScheme?.durationType === 'Days') durType = 'Days';
          else if (matchedScheme?.durationType === 'Years') durType = 'Years';

          let durVal = Math.round(parseCleanNumber(rawDurVal));
          if (durVal <= 0) {
            durVal = Number(matchedScheme?.durationMonths) || 12;
          }

          const opYmd = parseExcelDateToYmd(rawOpDate);
          let matYmd = parseExcelDateToYmd(rawMatDate);
          if (!matYmd && opYmd && durVal > 0) {
            matYmd = computeMaturityDate(opYmd, durVal, durType);
          }

          let rate = parseCleanNumber(rawRate);
          if (rate <= 0 && matchedScheme) {
            rate = Number(matchedScheme.interestRate) || 0;
          }

          let matAmt = parseCleanNumber(rawMatAmt);
          if (matAmt <= 0 && depAmt > 0 && opYmd && matYmd) {
            matAmt = computeMaturityAmount(depAmt, rate, opYmd, matYmd, effectiveScheme);
          }

          const accruedAmt = Math.max(0, parseCleanNumber(rawAccrued));
          const lastIntYmd = parseExcelDateToYmd(rawLastIntDate) || (accruedAmt > 0 ? '2026-03-31' : '');

          parsedRows.push({
            rowKey: `IMP-${Date.now()}-${idx}`,
            branchID: selectedBranchId || 1,
            fdSchemeID: resolvedSchemeId,
            customerID: customerId,
            rawCustomerHint: hint,
            legacyAccountNumber: toAsciiDigits(rawLegacyNo),
            openingDate: opYmd,
            depositAmount: depAmt,
            interestRate: rate,
            durationValue: durVal,
            durationType: durType,
            maturityDate: matYmd,
            maturityAmount: matAmt,
            legacyAccruedInt: accruedAmt,
            lastInterestPostingDate: lastIntYmd,
            nomineeName: rawNominee,
            nomineeRelation: rawRelation,
            remarks: rawRemarks || 'एक्सेल मुदत ठेव आरंभिक शिल्लक स्थलांतर'
          });
        });

        if (parsedRows.length === 0) {
          setModalError('एक्सेल फाईलमध्ये वैध मुदत ठेव नोंदी सापडल्या नाहीत. कृपया नमुना एक्सेल फॉरमॅट तपासा.');
          return;
        }

        setRows(parsedRows);
        setSelectedRowKeys(new Set());
        setFilterMode('ALL');
      } catch (err: any) {
        setModalError('एक्सेल फाईल वाचताना त्रुटी आली: ' + (err?.message || 'अवैध फाईल'));
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const updateRow = (rowKey: string, patch: Partial<StagingFdRow>, recalcMaturity: boolean = false) => {
    setIsTallyConfirmed(false);
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowKey !== rowKey) return r;
        const next: StagingFdRow = { ...r, ...patch };
        if (recalcMaturity) {
          const sch = schemeMap.get(next.fdSchemeID);
          if (patch.fdSchemeID !== undefined && sch) {
            next.interestRate = Number(sch.interestRate) || next.interestRate;
            if (sch.durationMonths && sch.durationMonths > 0) {
              next.durationValue = sch.durationMonths;
              next.durationType = 'Months';
            }
          }
          if (next.openingDate && next.durationValue > 0 && (patch.openingDate !== undefined || patch.durationValue !== undefined || patch.durationType !== undefined || patch.fdSchemeID !== undefined)) {
            next.maturityDate = computeMaturityDate(next.openingDate, next.durationValue, next.durationType);
          }
          if (next.depositAmount > 0 && next.openingDate && next.maturityDate) {
            next.maturityAmount = computeMaturityAmount(next.depositAmount, next.interestRate, next.openingDate, next.maturityDate, sch);
          }
        }
        return next;
      })
    );
  };

  const handleAddBlankRow = () => {
    setIsTallyConfirmed(false);
    const sch = schemeMap.get(fallbackSchemeId) || schemes[0];
    const newRow: StagingFdRow = {
      rowKey: `MAN-${Date.now()}-${rows.length}`,
      branchID: selectedBranchId || 1,
      fdSchemeID: sch ? getSchemeId(sch) : 0,
      customerID: 0,
      rawCustomerHint: '',
      legacyAccountNumber: '',
      openingDate: '2025-03-31',
      depositAmount: 0,
      interestRate: Number(sch?.interestRate) || 0,
      durationValue: Number(sch?.durationMonths) || 12,
      durationType: 'Months',
      maturityDate: computeMaturityDate('2025-03-31', Number(sch?.durationMonths) || 12, 'Months'),
      maturityAmount: 0,
      legacyAccruedInt: 0,
      lastInterestPostingDate: '2026-03-31',
      nomineeName: '',
      nomineeRelation: '',
      remarks: 'एक्सेल मुदत ठेव आरंभिक शिल्लक स्थलांतर'
    };
    setRows((prev) => [...prev, newRow]);
  };

  const handleRemoveSingleRow = (rowKey: string) => {
    setIsTallyConfirmed(false);
    setRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      next.delete(rowKey);
      return next;
    });
  };

  const handleRemoveSelectedRows = () => {
    if (selectedRowKeys.size === 0) return;
    setIsTallyConfirmed(false);
    setRows((prev) => prev.filter((r) => !selectedRowKeys.has(r.rowKey)));
    setSelectedRowKeys(new Set());
  };

  const handleApplyDefaultSchemeToAll = () => {
    if (!fallbackSchemeId) return;
    const sch = schemeMap.get(fallbackSchemeId);
    if (!sch) return;
    setIsTallyConfirmed(false);
    setRows((prev) =>
      prev.map((r) => {
        const nextSchemeId = fallbackSchemeId;
        const rate = r.interestRate > 0 ? r.interestRate : (Number(sch.interestRate) || 0);
        const durVal = r.durationValue > 0 ? r.durationValue : (Number(sch.durationMonths) || 12);
        const matDate = r.maturityDate || (r.openingDate ? computeMaturityDate(r.openingDate, durVal, r.durationType) : '');
        const matAmt =
          r.maturityAmount > 0
            ? r.maturityAmount
            : computeMaturityAmount(r.depositAmount, rate, r.openingDate, matDate, sch);
        return {
          ...r,
          branchID: selectedBranchId || r.branchID,
          fdSchemeID: nextSchemeId,
          interestRate: rate,
          durationValue: durVal,
          maturityDate: matDate,
          maturityAmount: matAmt
        };
      })
    );
  };

  const displayedRows = useMemo(() => {
    return validatedRows.filter((r) => {
      if (filterMode === 'VALID' && !r.isValid) return false;
      if (filterMode === 'ERROR' && r.isValid) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.trim().toLowerCase();
      const cust = customerIndexes.byId.get(r.customerID);
      const custStr = cust
        ? `${cust.cifNo || ''} ${cust.firstName || ''} ${cust.middleName || ''} ${cust.lastName || ''} ${cust.mobileNo || ''}`.toLowerCase()
        : r.rawCustomerHint.toLowerCase();
      return (
        r.legacyAccountNumber.toLowerCase().includes(q) ||
        custStr.includes(q) ||
        String(r.depositAmount).includes(q)
      );
    });
  }, [validatedRows, filterMode, searchQuery, customerIndexes]);

  const handleCommitBulkSave = async () => {
    if (isLocked) {
      setModalError('३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे.');
      return;
    }
    if (validatedRows.length === 0 || tallySummary.errorCount > 0 || !isTallyConfirmed) {
      return;
    }

    setSaving(true);
    setModalError('');
    try {
      const payload = {
        items: validatedRows.map((r) => ({
          branchID: r.branchID,
          customerID: r.customerID,
          fdSchemeID: r.fdSchemeID,
          legacyAccountNumber: r.legacyAccountNumber ? r.legacyAccountNumber.trim() : null,
          openingDate: r.openingDate,
          depositAmount: Number(r.depositAmount),
          interestRate: Number(r.interestRate),
          durationType: r.durationType,
          durationValue: Number(r.durationValue) || 12,
          maturityDate: r.maturityDate,
          maturityAmount: Number(r.maturityAmount),
          legacyAccruedInt: Number(r.legacyAccruedInt) || 0,
          lastInterestPostingDate: r.lastInterestPostingDate ? r.lastInterestPostingDate : null,
          nomineeName: r.nomineeName || null,
          nomineeRelation: r.nomineeRelation || null,
          remarks: r.remarks || null
        }))
      };

      const res = await api.post('/FdAccounts/BulkMigrate', payload);
      const msg =
        res.data?.message ||
        `✅ एकूण ${validatedRows.length} मुदत ठेव खाती यशस्वीरित्या इम्पोर्ट व ताळेबंदाशी सिंक झाली!`;
      setRows([]);
      setSelectedRowKeys(new Set());
      setIsTallyConfirmed(false);
      onImportSuccess(msg);
      onClose();
    } catch (err: any) {
      setModalError(
        err?.response?.data?.message ||
          (typeof err?.response?.data === 'string' ? err.response.data : 'बल्क सेव्ह करताना त्रुटी आली.')
      );
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const allDisplayedSelected =
    displayedRows.length > 0 && displayedRows.every((r) => selectedRowKeys.has(r.rowKey));

  const expectedPrincipalNum = parseCleanNumber(expectedPrincipalStr);
  const hasExpectedPrincipal = expectedPrincipalStr.trim() !== '' && expectedPrincipalNum > 0;
  const principalDiff = tallySummary.totalPrincipal - expectedPrincipalNum;
  const isTargetMatched = hasExpectedPrincipal && Math.abs(principalDiff) < 0.01;
  const isTargetMismatch = hasExpectedPrincipal && !isTargetMatched;

  return (
    <div className="fixed inset-0 bg-[#3B0F0B]/60 z-50 flex items-center justify-center p-2 backdrop-blur-xs">
      <div className="bg-[#FFFBF7] rounded-xl shadow-2xl max-w-[98vw] xl:max-w-[1520px] w-full h-[94vh] flex flex-col overflow-hidden border border-amber-300">
        {/* Top Modal Header */}
        <div className="cbs-top-banner px-3.5 py-2 flex flex-wrap justify-between items-center gap-2 shrink-0 border-b border-amber-200">
          <div className="flex items-center gap-2">
            <div
              className="w-7 h-7 rounded-lg text-white flex items-center justify-center shadow-2xs shrink-0"
              style={{ background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
            >
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[13.5px] font-extrabold text-[#4A1410] leading-tight">
                मुदत ठेव सुरुवातीची शिल्लक — एक्सेल बल्क इम्पोर्ट, Tally व प्रिव्ह्यू संपादन
              </h2>
              <p className="text-[10px] text-[#7A5243] font-medium">
                १) एक्सेल अपलोड करा ➔ २) प्रिव्ह्यूमध्ये आवश्यक बदल / डिलीट करा ➔ ३) एकूण रक्कम Tally करूनच एकत्र सेव्ह करा
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadFdObSampleExcel(schemes, branches, customers)}
              className="px-3 py-1.5 bg-white hover:bg-amber-50 text-[#5A1A14] border border-amber-300 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <Download className="w-3.5 h-3.5 text-[#B44814]" />
              <span>📥 नमुना एक्सेल फॉरमॅट डाउनलोड करा</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-[#7C2418] hover:bg-amber-100 rounded-lg p-1.5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Upload & Default Mapping Toolbar */}
        <div className="px-3.5 py-2 bg-white border-b border-amber-200/80 flex flex-wrap items-end justify-between gap-2.5 shrink-0 text-[11px]">
          <div className="flex flex-wrap items-end gap-2.5">
            <div>
              <label className="block text-[10.5px] font-bold text-[#5A1A14] mb-0.5">शाखा (Branch)</label>
              <select
                value={selectedBranchId}
                disabled={!isHOUser}
                onChange={(e) => setSelectedBranchId(Number(e.target.value))}
                className="h-[30px] border border-amber-300 rounded-md px-2 text-[11px] font-bold text-[#4A1410] bg-white"
              >
                {branches.map((b: any) => (
                  <option key={b.branchID || b.id} value={b.branchID || b.id}>
                    {b.branchName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10.5px] font-bold text-[#5A1A14] mb-0.5">
                डिफॉल्ट ठेव योजना (एक्सेलमध्ये योजना नसल्यास)
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={fallbackSchemeId}
                  onChange={(e) => setFallbackSchemeId(Number(e.target.value))}
                  className="h-[30px] border border-amber-300 rounded-md px-2 text-[11px] font-bold text-[#4A1410] bg-white min-w-[220px]"
                >
                  <option value={0}>-- योजना निवडा --</option>
                  {schemes.map((s) => (
                    <option key={getSchemeId(s)} value={getSchemeId(s)}>
                      {s.schemeName} ({s.interestRate}%)
                    </option>
                  ))}
                </select>
                {rows.length > 0 && (
                  <button
                    type="button"
                    onClick={handleApplyDefaultSchemeToAll}
                    className="h-[30px] px-2.5 bg-amber-100 hover:bg-amber-200 text-[#5A1A14] border border-amber-300 rounded-md text-[10.5px] font-bold cursor-pointer whitespace-nowrap"
                    title="सर्व ओळींना ही डिफॉल्ट योजना व शाखा लागू करा"
                  >
                    सर्व ओळींना लागू करा
                  </button>
                )}
              </div>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-[30px] px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{rows.length > 0 ? 'दुसरी एक्सेल निवडा' : '📂 एक्सेल फाईल निवडा (.xlsx / .csv)'}</span>
              </button>
            </div>

            {uploadedFileName && (
              <span className="text-[10.5px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded">
                📄 {uploadedFileName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleAddBlankRow}
              className="h-[30px] px-2.5 bg-white hover:bg-amber-50 text-[#5A1A14] border border-amber-300 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#B44814]" />
              <span>ओळ जोडा</span>
            </button>
            {selectedRowKeys.size > 0 && (
              <button
                type="button"
                onClick={handleRemoveSelectedRows}
                className="h-[30px] px-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer shadow-2xs"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>निवडलेल्या {selectedRowKeys.size} ओळी काढा</span>
              </button>
            )}
            {rows.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('प्रिव्ह्यूमधील सर्व ओळी साफ करायच्या आहेत का?')) {
                    setRows([]);
                    setSelectedRowKeys(new Set());
                    setIsTallyConfirmed(false);
                    setUploadedFileName('');
                  }
                }}
                className="h-[30px] px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-md text-[11px] font-bold cursor-pointer"
              >
                सर्व साफ करा
              </button>
            )}
          </div>
        </div>

        {/* Error Alert */}
        {modalError && (
          <div className="mx-3.5 mt-2 p-2 bg-rose-50 border border-rose-300 text-rose-800 rounded-md flex items-center justify-between text-xs font-bold shrink-0">
            <div className="flex items-center gap-1.5">
              <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{modalError}</span>
            </div>
            <button type="button" onClick={() => setModalError('')} className="text-rose-500 hover:text-rose-800 px-1 cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {/* PRE-SAVE TALLY & RECONCILIATION PANEL (Compact, Clear Verdict) */}
        {rows.length > 0 && (
          <div className="mx-3 mt-1.5 bg-white border border-amber-300 rounded-lg shrink-0 shadow-2xs overflow-hidden">
            {/* Strip 1: Clear Tally Status Verdict + Totals + Target Comparison */}
            <div className="px-3 py-1.5 bg-gradient-to-r from-[#FDF4EF] via-white to-[#FEF6EC] border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-2">
              {/* Unmistakable Tally Verdict Badge */}
              <div className="flex items-center gap-2">
                {tallySummary.errorCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setFilterMode('ERROR')}
                    className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    title="फक्त त्रुटी असलेल्या ओळी पहा"
                  >
                    <XCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>TALLY अपूर्ण — {tallySummary.errorCount} ओळींमध्ये त्रुटी (दुरुस्त करा)</span>
                  </button>
                ) : isTargetMismatch ? (
                  <div className="px-2.5 py-1 rounded-md bg-amber-100 border border-amber-500 text-amber-950 text-[11px] font-extrabold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span>
                      TALLY जुळली नाही! फरक:{' '}
                      <span className="font-mono text-rose-700">
                        {principalDiff > 0 ? '+' : ''}₹{principalDiff.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </span>
                    </span>
                  </div>
                ) : isTargetMatched ? (
                  <div className="px-2.5 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-extrabold flex items-center gap-1.5 shadow-2xs">
                    <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>TALLY १००% जुळली! (फरक: ₹0.00)</span>
                  </div>
                ) : (
                  <div className="px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-400 text-emerald-900 text-[11px] font-extrabold flex items-center gap-1.5">
                    <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>सर्व {tallySummary.validCount} खाती वैध — ताळेबंदाशी जुळवून सेव्ह करा</span>
                  </div>
                )}
              </div>

              {/* Compact Totals + Target Register Amount Input */}
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <div className="flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-mono">
                  <span className="font-sans font-semibold text-emerald-800">मुद्दल:</span>
                  <span className="font-extrabold">₹{tallySummary.totalPrincipal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-950 font-mono">
                  <span className="font-sans font-semibold text-amber-800">३१/०३ व्याज:</span>
                  <span className="font-bold">₹{tallySummary.totalAccrued.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-[#7C2418] font-mono">
                  <span className="font-sans font-semibold text-slate-600">मुदतपूर्ती:</span>
                  <span className="font-bold">₹{tallySummary.totalMaturity.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                </div>

                {/* Optional Register / Balance Sheet Target Input for Instant Tally Check */}
                <div className="flex items-center gap-1 pl-1.5 border-l border-amber-200">
                  <label className="text-[10.5px] font-bold text-[#5A1A14] whitespace-nowrap">
                    ताळेबंद मुद्दल (₹):
                  </label>
                  <input
                    type="text"
                    value={expectedPrincipalStr}
                    onChange={(e) => setExpectedPrincipalStr(toAsciiDigits(e.target.value))}
                    placeholder="उदा. 500000"
                    title="तुमच्या रजिस्टर / ताळेबंदातील एकूण मुद्दल टाका — फरक आपोआप दिसेल"
                    className={`h-[24px] w-28 rounded px-1.5 text-right font-mono text-[11px] font-bold border outline-none ${
                      isTargetMatched
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                        : isTargetMismatch
                        ? 'border-rose-400 bg-rose-50 text-rose-900'
                        : 'border-amber-300 bg-white text-[#4A1410]'
                    }`}
                  />
                  {expectedPrincipalStr && (
                    <button
                      type="button"
                      onClick={() => setExpectedPrincipalStr('')}
                      className="text-slate-400 hover:text-slate-700 text-xs px-0.5 cursor-pointer"
                      title="ताळेबंद रक्कम साफ करा"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Strip 2: Compact Filter Pills + Search + Collapsible Scheme-wise Tally Toggle */}
            <div className="px-3 py-1 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFilterMode('ALL')}
                  className={`px-2 py-0.5 rounded border text-[10.5px] font-bold cursor-pointer ${
                    filterMode === 'ALL' ? 'bg-[#5A1A14] text-white border-[#5A1A14]' : 'bg-white text-[#4A1410] border-amber-300'
                  }`}
                >
                  सर्व ({tallySummary.totalRows})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('VALID')}
                  className={`px-2 py-0.5 rounded border text-[10.5px] font-bold cursor-pointer ${
                    filterMode === 'VALID' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  }`}
                >
                  ✓ वैध ({tallySummary.validCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('ERROR')}
                  className={`px-2 py-0.5 rounded border text-[10.5px] font-bold cursor-pointer ${
                    filterMode === 'ERROR'
                      ? 'bg-rose-700 text-white border-rose-700'
                      : tallySummary.errorCount > 0
                      ? 'bg-rose-100 text-rose-900 border-rose-400'
                      : 'bg-white text-slate-500 border-slate-300'
                  }`}
                >
                  ✕ त्रुटी ({tallySummary.errorCount})
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="पावती क्र. / नाव / मुद्दल शोधा..."
                  className="h-[24px] border border-amber-300 rounded px-2 text-[11px] bg-white w-48"
                />
                {tallySummary.schemeBreakdowns.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSchemeBreakdown((v) => !v)}
                    className="h-[24px] px-2.5 bg-amber-50 hover:bg-amber-100 text-[#5A1A14] border border-amber-300 rounded text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <span>📊 योजनानिहाय Tally ({tallySummary.schemeBreakdowns.length})</span>
                    {showSchemeBreakdown ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
            </div>

            {/* Collapsible Scheme-wise Pre-Save DB + Excel Tally Breakdown */}
            {showSchemeBreakdown && tallySummary.schemeBreakdowns.length > 0 && (
              <div className="border-t border-amber-200 max-h-36 overflow-y-auto slim-scrollbar">
                <table className="w-full text-[10.5px] border-collapse">
                  <thead className="sticky top-0 bg-amber-50 text-[#5A1A14]">
                    <tr className="border-b border-amber-200">
                      <th className="px-2.5 py-1 text-left font-bold">योजना नाव (Scheme)</th>
                      <th className="px-2 py-1 text-center font-bold">व्याज पद्धत</th>
                      <th className="px-2 py-1 text-right font-bold">आधीची DB शिल्लक (₹)</th>
                      <th className="px-2 py-1 text-right font-bold text-emerald-800">+ एक्सेल मुद्दल (₹)</th>
                      <th className="px-2 py-1 text-right font-bold text-amber-900">+ एक्सेल ३१/०३ व्याज (₹)</th>
                      <th className="px-2.5 py-1 text-right font-extrabold text-[#4A1410]">
                        = सेव्हनंतर एकूण दायित्व (₹)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {tallySummary.schemeBreakdowns.map((sb) => {
                      const existingLiability = sb.isCompound
                        ? sb.existingPrincipal + sb.existingAccrued
                        : sb.existingPrincipal;
                      const importLiability = sb.isCompound
                        ? sb.importPrincipal + sb.importAccrued
                        : sb.importPrincipal;
                      const projectedLiability = existingLiability + importLiability;
                      return (
                        <tr key={sb.schemeId} className="border-b border-amber-100 last:border-b-0 font-mono">
                          <td className="px-2.5 py-0.5 font-sans font-bold text-[#4A1410]">
                            {sb.schemeName} <span className="text-slate-500 font-normal">({sb.importCount} खाती)</span>
                          </td>
                          <td className="px-2 py-0.5 text-center font-sans">
                            <span className="px-1.5 rounded bg-amber-50 border border-amber-200 text-[9.5px] font-bold text-[#7C2418]">
                              {sb.isCompound ? 'चक्रवाढ' : 'साधी'}
                            </span>
                          </td>
                          <td className="px-2 py-0.5 text-right text-slate-700">
                            ₹{existingLiability.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-2 py-0.5 text-right font-bold text-emerald-800">
                            ₹{sb.importPrincipal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-2 py-0.5 text-right font-semibold text-amber-800">
                            ₹{sb.importAccrued.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-2.5 py-0.5 text-right font-black text-[#4A1410] bg-amber-50/40">
                            ₹{projectedLiability.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* INTERACTIVE EDITABLE STAGING GRID (Requirement 2) */}
        <div className="flex-1 overflow-auto px-3 py-1.5 slim-scrollbar">
          {rows.length === 0 ? (
            <div className="h-full min-h-[260px] bg-white border-2 border-dashed border-amber-300 rounded-xl flex flex-col items-center justify-center p-6 text-center space-y-3">
              <FileSpreadsheet className="w-10 h-10 text-[#B44814]" />
              <div>
                <h3 className="text-sm font-extrabold text-[#4A1410]">
                  मुदत ठेव सुरुवातीची शिल्लक एक्सेल फाईल अपलोड करा
                </h3>
                <p className="text-xs text-[#7A5243] mt-1 max-w-xl">
                  तुमच्याकडील एक्सेल फाईल निवडा (किंवा वरून नमुना फॉरमॅट डाउनलोड करा). डेटा लगेच सेव्ह होणार नाही — आधी खाली प्रिव्ह्यू टेबलमध्ये दिसेल, तिथे तुम्ही कोणतीही ओळ सुधारू (Edit) किंवा काढू (Delete) शकता आणि बेरीज Tally झाल्यावरच सेव्ह करू शकता.
                </p>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Upload className="w-4 h-4" />
                <span>📂 एक्सेल फाईल निवडा (.xlsx / .xls / .csv)</span>
              </button>
            </div>
          ) : (
            <div className="bg-white rounded-lg border border-amber-200 shadow-2xs overflow-x-auto slim-scrollbar">
              <table className="w-full min-w-[1440px] text-[11px] border-collapse">
                <thead className="sticky top-0 z-20 bg-[#5A1A14] text-white text-[10.5px]">
                  <tr className="whitespace-nowrap">
                    <th className="py-1 px-1 text-center w-7 border-r border-amber-200/20">
                      <input
                        type="checkbox"
                        checked={allDisplayedSelected}
                        onChange={(e) => {
                          if (e.target.checked) {
                            const next = new Set(selectedRowKeys);
                            displayedRows.forEach((r) => next.add(r.rowKey));
                            setSelectedRowKeys(next);
                          } else {
                            const next = new Set(selectedRowKeys);
                            displayedRows.forEach((r) => next.delete(r.rowKey));
                            setSelectedRowKeys(next);
                          }
                        }}
                        className="cursor-pointer align-middle"
                      />
                    </th>
                    <th className="py-1 px-1 text-center w-8 border-r border-amber-200/20">#</th>
                    <th className="py-1 px-1.5 text-left w-36 border-r border-amber-200/20">स्थिती</th>
                    <th className="py-1 px-1.5 text-left w-60 border-r border-amber-200/20">खातेदार (Customer ID / CIF / जुना क्र.) *</th>
                    <th className="py-1 px-1.5 text-left w-40 border-r border-amber-200/20">ठेव योजना *</th>
                    <th className="py-1 px-1 text-center w-22 border-r border-amber-200/20">पावती क्र.</th>
                    <th className="py-1 px-1 text-center w-28 border-r border-amber-200/20">ठेव तारीख *</th>
                    <th className="py-1 px-1.5 text-right w-26 border-r border-amber-200/20">ठेव मुद्दल (₹) *</th>
                    <th className="py-1 px-1 text-center w-16 border-r border-amber-200/20">दर %</th>
                    <th className="py-1 px-1 text-center w-28 border-r border-amber-200/20">कालावधी</th>
                    <th className="py-1 px-1 text-center w-28 border-r border-amber-200/20">मुदतपूर्ती दि. *</th>
                    <th className="py-1 px-1.5 text-right w-28 border-r border-amber-200/20">मुदतपूर्ती (₹)</th>
                    <th className="py-1 px-1.5 text-right w-24 border-r border-amber-200/20">३१/०३ व्याज</th>
                    <th className="py-1 px-1.5 text-left w-28 border-r border-amber-200/20">वारसदार</th>
                    <th className="py-1 px-1 text-center w-9">✕</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedRows.map((row, idx) => {
                    const isChecked = selectedRowKeys.has(row.rowKey);
                    const matchedCust = row.customerID > 0 ? customerIndexes.byId.get(row.customerID) : undefined;
                    const custTooltip = matchedCust
                      ? `CustomerID: #${row.customerID} | CIF: ${matchedCust.cifNo || '-'}${matchedCust.legacyCustomerNo ? ` | जुना क्र.: ${matchedCust.legacyCustomerNo}` : ''}`
                      : row.rawCustomerHint || 'खातेदार निवडा';
                    return (
                      <tr
                        key={row.rowKey}
                        className={`border-b border-amber-100/90 h-[28px] ${
                          !row.isValid ? 'bg-rose-50/75' : isChecked ? 'bg-amber-50/70' : idx % 2 === 1 ? 'bg-[#FFFDF9] hover:bg-amber-50/40' : 'bg-white hover:bg-amber-50/40'
                        }`}
                      >
                        <td className="py-0.5 px-1 text-center border-r border-amber-100">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              const next = new Set(selectedRowKeys);
                              if (e.target.checked) next.add(row.rowKey);
                              else next.delete(row.rowKey);
                              setSelectedRowKeys(next);
                            }}
                            className="cursor-pointer align-middle"
                          />
                        </td>

                        <td className="py-0.5 px-1 text-center font-mono text-[10.5px] font-bold text-[#7A5243] border-r border-amber-100">
                          {idx + 1}
                        </td>

                        <td
                          className="py-0.5 px-1 border-r border-amber-100 max-w-[148px]"
                          title={row.isValid ? 'ओळ वैध आहे' : row.errors.join('\n')}
                        >
                          {row.isValid ? (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-bold whitespace-nowrap">
                              <CheckCircle className="w-2.5 h-2.5 text-emerald-700" /> वैध
                            </span>
                          ) : (
                            <div className="flex items-center gap-1 text-[10px] text-rose-800 font-bold whitespace-nowrap overflow-hidden">
                              <span className="px-1 py-0 rounded bg-rose-600 text-white text-[9.5px] shrink-0">
                                ✕ {row.errors.length}
                              </span>
                              <span className="truncate">{row.errors[0]}</span>
                            </div>
                          )}
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100 min-w-[225px]" title={custTooltip}>
                          <CustomerSearchSelect
                            customers={customers}
                            value={row.customerID || ''}
                            onChange={(cid) => updateRow(row.rowKey, { customerID: Number(cid) || 0 })}
                            placeholder={row.rawCustomerHint ? `शोधा: ${row.rawCustomerHint}` : '-- खातेदार निवडा --'}
                            controlHeight={22}
                          />
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <select
                            value={row.fdSchemeID}
                            onChange={(e) =>
                              updateRow(row.rowKey, { fdSchemeID: Number(e.target.value) }, true)
                            }
                            className="w-full h-[22px] border border-amber-300/90 rounded px-1 text-[10.5px] bg-white font-semibold text-[#4A1410]"
                          >
                            <option value={0}>-- योजना --</option>
                            {schemes
                              .filter((s) => !s.branchID || Number(s.branchID) === Number(row.branchID))
                              .map((s) => (
                              <option key={getSchemeId(s)} value={getSchemeId(s)}>
                                {s.schemeName}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <input
                            type="text"
                            value={row.legacyAccountNumber}
                            onChange={(e) =>
                              updateRow(row.rowKey, { legacyAccountNumber: toAsciiDigits(e.target.value) })
                            }
                            placeholder="12303"
                            className="w-full h-[22px] border border-amber-300/90 rounded px-1 text-center font-mono text-[10.5px] font-bold bg-white"
                          />
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <input
                            type="date"
                            value={row.openingDate}
                            max={todayYmd}
                            onChange={(e) =>
                              updateRow(row.rowKey, { openingDate: e.target.value }, true)
                            }
                            className="w-full h-[22px] border border-amber-300/90 rounded px-1 font-mono text-[10px] bg-white"
                          />
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <input
                            type="number"
                            min="0"
                            value={row.depositAmount || ''}
                            onChange={(e) =>
                              updateRow(row.rowKey, { depositAmount: parseFloat(e.target.value) || 0 }, true)
                            }
                            className="w-full h-[22px] border border-amber-300/90 rounded px-1 text-right font-mono text-[11px] font-bold text-emerald-800 bg-white"
                          />
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <input
                            type="number"
                            step="0.01"
                            value={row.interestRate || ''}
                            onChange={(e) =>
                              updateRow(row.rowKey, { interestRate: parseFloat(e.target.value) || 0 }, true)
                            }
                            className="w-full h-[22px] border border-amber-300/90 rounded px-1 text-center font-mono text-[10.5px] font-bold text-[#9A3412] bg-white"
                          />
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <div className="flex items-center gap-0.5">
                            <input
                              type="number"
                              min="1"
                              value={row.durationValue || ''}
                              onChange={(e) =>
                                updateRow(row.rowKey, { durationValue: parseInt(e.target.value, 10) || 0 }, true)
                              }
                              className="w-11 h-[22px] border border-amber-300/90 rounded px-1 text-center font-mono text-[10.5px] bg-white"
                            />
                            <select
                              value={row.durationType}
                              onChange={(e) =>
                                updateRow(
                                  row.rowKey,
                                  { durationType: e.target.value as 'Months' | 'Years' | 'Days' },
                                  true
                                )
                              }
                              className="h-[22px] border border-amber-300/90 rounded px-0.5 text-[10px] bg-white"
                            >
                              <option value="Months">महिने</option>
                              <option value="Years">वर्षे</option>
                              <option value="Days">दिवस</option>
                            </select>
                          </div>
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <input
                            type="date"
                            value={row.maturityDate}
                            onChange={(e) =>
                              updateRow(row.rowKey, { maturityDate: e.target.value })
                            }
                            className="w-full h-[22px] border border-amber-300/90 rounded px-1 font-mono text-[10px] bg-white"
                          />
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <div className="flex items-center gap-0.5">
                            <input
                              type="number"
                              min="0"
                              value={row.maturityAmount || ''}
                              onChange={(e) =>
                                updateRow(row.rowKey, { maturityAmount: parseFloat(e.target.value) || 0 })
                              }
                              className="w-full h-[22px] border border-amber-300/90 rounded px-1 text-right font-mono text-[10.5px] font-bold text-[#7C2418] bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => updateRow(row.rowKey, {}, true)}
                              title="योजनेनुसार मुदतपूर्ती पुन्हा मोजा"
                              className="p-0.5 text-amber-700 hover:bg-amber-100 rounded cursor-pointer shrink-0"
                            >
                              <RefreshCw className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <input
                            type="number"
                            min="0"
                            value={row.legacyAccruedInt || ''}
                            onChange={(e) =>
                              updateRow(row.rowKey, {
                                legacyAccruedInt: Math.max(0, parseFloat(e.target.value) || 0),
                                lastInterestPostingDate:
                                  parseFloat(e.target.value) > 0
                                    ? row.lastInterestPostingDate || '2026-03-31'
                                    : row.lastInterestPostingDate
                              })
                            }
                            placeholder="0"
                            className="w-full h-[22px] border border-amber-300/90 rounded px-1 text-right font-mono text-[10.5px] font-semibold text-amber-900 bg-white"
                          />
                        </td>

                        <td className="py-0.5 px-1 border-r border-amber-100">
                          <input
                            type="text"
                            value={row.nomineeName}
                            onChange={(e) => updateRow(row.rowKey, { nomineeName: e.target.value })}
                            placeholder="वारसदार"
                            className="w-full h-[22px] border border-amber-300/90 rounded px-1 text-[10.5px] bg-white"
                          />
                        </td>

                        <td className="py-0.5 px-1 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveSingleRow(row.rowKey)}
                            className="p-0.5 text-rose-600 hover:bg-rose-100 rounded cursor-pointer"
                            title="ही ओळ काढा"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="sticky bottom-0 z-10 bg-amber-50 border-t-2 border-amber-300 font-mono text-[11px] font-extrabold text-[#4A1410]">
                  <tr>
                    <td colSpan={7} className="py-1 px-2 text-right font-sans">
                      एकूण ({displayedRows.length} दर्शविलेल्या ओळी):
                    </td>
                    <td className="py-1 px-1.5 text-right text-emerald-900">
                      ₹{displayedRows.reduce((s, r) => s + (Number(r.depositAmount) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </td>
                    <td colSpan={3} />
                    <td className="py-1 px-1.5 text-right text-[#7C2418]">
                      ₹{displayedRows.reduce((s, r) => s + (Number(r.maturityAmount) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-1 px-1.5 text-right text-amber-950">
                      ₹{displayedRows.reduce((s, r) => s + (Number(r.legacyAccruedInt) || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        {/* Bottom Tally Confirmation Gate & Save Bar */}
        <div className="px-3.5 py-2 bg-[#FDF4EF] border-t border-amber-300 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          {rows.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <label
                className={`flex items-center gap-2 text-[11.5px] font-bold select-none ${
                  tallySummary.errorCount > 0 ? 'text-slate-400 cursor-not-allowed' : 'text-[#4A1410] cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={tallySummary.errorCount > 0 || saving}
                  checked={isTallyConfirmed}
                  onChange={(e) => setIsTallyConfirmed(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700 cursor-pointer"
                />
                <span>
                  एकूण <b>{tallySummary.validCount}</b> खाती | मुद्दल{' '}
                  <b className="text-emerald-800 font-mono">
                    ₹{tallySummary.totalPrincipal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </b>{' '}
                  | ३१/०३ व्याज{' '}
                  <b className="text-amber-900 font-mono">
                    ₹{tallySummary.totalAccrued.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </b>{' '}
                  — ताळेबंदाशी Tally करून खात्री केली आहे.
                </span>
              </label>
              {isTargetMismatch && (
                <span className="px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 text-[10.5px] font-extrabold font-mono">
                  ⚠️ ताळेबंद फरक: {principalDiff > 0 ? '+' : ''}₹{principalDiff.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              )}
            </div>
          ) : (
            <span className="text-xs text-[#7A5243] font-medium">
              💡 प्रथम नमुना फॉरमॅटनुसार एक्सेल फाईल निवडा.
            </span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-1.5 bg-white hover:bg-amber-50 text-[#5A1A14] border border-amber-300 rounded-lg text-xs font-bold cursor-pointer"
            >
              बंद करा
            </button>
            <button
              type="button"
              onClick={handleCommitBulkSave}
              disabled={
                isLocked ||
                saving ||
                rows.length === 0 ||
                tallySummary.errorCount > 0 ||
                !isTallyConfirmed
              }
              className="px-5 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed text-white rounded-lg text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer transition-all"
              title={
                tallySummary.errorCount > 0
                  ? 'प्रथम सर्व लाल त्रुटी दुरुस्त करा किंवा त्या ओळी काढा'
                  : !isTallyConfirmed
                  ? 'प्रथम वरील Tally खात्री चेकबॉक्स टिक करा'
                  : 'सर्व खाती जतन करा'
              }
            >
              {saving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>सेव्ह व ताळेबंद सिंक होत आहे...</span>
                </>
              ) : (
                <>
                  <CheckSquare className="w-4 h-4" />
                  <span>💾 सर्व डेटा सेव्ह करा ({tallySummary.validCount} खाती)</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
