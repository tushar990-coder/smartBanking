import React, { useState, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import axios from 'axios';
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
  FileSpreadsheet
} from 'lucide-react';

interface CustomerItem extends CustomerOption {
  id?: number;
  customerId?: number;
  branchID?: number;
  legacyCustomerNo?: string;
  fullName?: string;
  customerName?: string;
  [key: string]: any;
}

interface BranchItem {
  branchID: number;
  branchCode?: string;
  branchName: string;
}

interface SavingSchemeItem {
  settingID: number;
  schemeName: string;
  schemeCode?: string;
  interestRate?: number;
  minimumBalance?: number;
  savingLiabilityLedgerID?: number;
  liabilityLedgerID?: number;
  ledgerID?: number;
}

interface ExistingSavingAccount {
  savingAccountID?: number;
  branchID?: number;
  oldAccountNo?: string;
  legacyAccountNumber?: string;
}

export interface StagingSavingRow {
  rowKey: string;
  branchID: number;
  invalidBranchCode?: string;
  customerID: number;
  rawCustomerHint: string;
  settingID: number;
  ledgerID: number;
  oldAccountNo: string;
  accountType: 'Personal' | 'Joint' | 'Minor' | 'Organization';
  openingDate: string; // YYYY-MM-DD
  openingBalance: number;
  interestRate: number;
  minimumBalance: number;
  lastInterestPostingDate: string;
  status: 'Active' | 'Dormant';
  nomineeName: string;
  nomineeRelation: string;
  nomineeAddress: string;
}

interface ValidatedSavingRow extends StagingSavingRow {
  errors: string[];
  isValid: boolean;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  defaultBranchId: number;
  defaultLedgerId: number;
  defaultSchemeId: number;
  defaultOpeningDate: string;
  isHOUser: boolean;
  lockedBranchId: number | null;
  branches: BranchItem[];
  customers: CustomerItem[];
  schemes: SavingSchemeItem[];
  existingAccounts: ExistingSavingAccount[];
  onImportSuccess: (summaryMessage: string) => void;
}

const getCustId = (c: CustomerItem): number =>
  Number(c.customerID || c.customerId || c.id || 0);

const getCustFullName = (c: CustomerItem): string =>
  (c.fullName || c.customerName || [c.firstName, c.middleName, c.lastName].filter(Boolean).join(' ')).trim();

const normalizeText = (s: any): string =>
  String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const parseExcelDateToIso = (raw: any, fallback: string): string => {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof raw === 'number' && raw > 10000 && raw < 80000) {
    const utc = new Date(Date.UTC(1899, 11, 30) + Math.round(raw) * 86400000);
    if (!isNaN(utc.getTime())) {
      return utc.toISOString().split('T')[0];
    }
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  return fallback;
};

const getExcelCell = (row: Record<string, any>, exactKeys: string[], tokens: string[]): any => {
  for (const k of exactKeys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') return row[k];
  }
  const keys = Object.keys(row);
  for (const k of keys) {
    const norm = k.toLowerCase();
    if (tokens.some((t) => norm.includes(t.toLowerCase()))) {
      if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') return row[k];
    }
  }
  return '';
};

const normalizeAccountType = (raw: any): 'Personal' | 'Joint' | 'Minor' | 'Organization' => {
  const v = normalizeText(raw);
  if (v.includes('joint') || v.includes('संयुक्त')) return 'Joint';
  if (v.includes('minor') || v.includes('अल्प')) return 'Minor';
  if (v.includes('org') || v.includes('संस्था') || v.includes('firm')) return 'Organization';
  return 'Personal';
};

const normalizeStatus = (raw: any): 'Active' | 'Dormant' => {
  const v = normalizeText(raw);
  if (v.includes('dormant') || v.includes('निष्क्रिय') || v.includes('inactive')) return 'Dormant';
  return 'Active';
};

const SavingOpeningBalanceExcelImportModal: React.FC<Props> = ({
  isOpen,
  onClose,
  defaultBranchId,
  defaultLedgerId,
  defaultSchemeId,
  defaultOpeningDate,
  isHOUser,
  lockedBranchId,
  branches,
  customers,
  schemes,
  existingAccounts,
  onImportSuccess
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<StagingSavingRow[]>([]);
  const [filterMode, setFilterMode] = useState<'ALL' | 'VALID' | 'INVALID'>('ALL');
  const [importing, setImporting] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorBanner, setErrorBanner] = useState('');

  const effectiveDefaultBranchId = lockedBranchId || defaultBranchId || (branches[0]?.branchID ?? 1);

  const existingOldKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const acc of existingAccounts || []) {
      const bId = Number(acc.branchID || 1);
      const oldNo = (acc.oldAccountNo || acc.legacyAccountNumber || '').trim().toUpperCase();
      if (oldNo) set.add(`${bId}::${oldNo}`);
    }
    return set;
  }, [existingAccounts]);

  // Match customer prioritizing same branch for legacyCustomerNo / name, with global CIF fallback
  const matchCustomer = (hint: string, rowBranchId: number): number => {
    const q = hint.trim();
    if (!q) return 0;
    const qLower = q.toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    const qInt = qDigits ? parseInt(qDigits, 10) : NaN;

    const branchCusts = customers.filter((c) => Number(c.branchID || 0) === rowBranchId);
    const searchPools = branchCusts.length > 0 ? [branchCusts, customers] : [customers];

    // 1. Exact CIF match (global unique)
    for (const c of customers) {
      const cif = (c.cifNo || '').trim().toLowerCase();
      if (cif && cif === qLower) return getCustId(c);
      if (/^cif\d+$/i.test(qLower) && !isNaN(qInt)) {
        const cDigits = cif.replace(/\D/g, '');
        if (cDigits && parseInt(cDigits, 10) === qInt) return getCustId(c);
      }
    }

    // 2. Branch-prioritized LegacyCustomerNo or Mobile or Exact Full Name
    for (const pool of searchPools) {
      for (const c of pool) {
        const leg = (c.legacyCustomerNo || '').trim().toLowerCase();
        if (leg && leg === qLower) return getCustId(c);
        if (/^\d+$/.test(q) && leg && !isNaN(qInt) && parseInt(leg.replace(/\D/g, ''), 10) === qInt) {
          return getCustId(c);
        }
      }
      for (const c of pool) {
        const mob = (c.mobileNo || '').replace(/\D/g, '');
        if (qDigits.length === 10 && mob === qDigits) return getCustId(c);
      }
      for (const c of pool) {
        const full = normalizeText(getCustFullName(c));
        if (full && full === normalizeText(q)) return getCustId(c);
      }
    }

    // 3. Pure numeric CIF fallback (e.g. "105" -> "CIF000105")
    if (/^\d+$/.test(q) && !isNaN(qInt)) {
      for (const c of customers) {
        const cDigits = (c.cifNo || '').replace(/\D/g, '');
        if (cDigits && parseInt(cDigits, 10) === qInt) return getCustId(c);
      }
    }

    return 0;
  };

  const resolveScheme = (rawScheme: string): SavingSchemeItem | undefined => {
    const q = normalizeText(rawScheme);
    if (q) {
      const found = schemes.find(
        (s) =>
          normalizeText(s.schemeName) === q ||
          normalizeText(s.schemeCode) === q ||
          String(s.settingID) === q ||
          normalizeText(s.schemeName).includes(q)
      );
      if (found) return found;
    }
    return schemes.find((s) => s.settingID === defaultSchemeId) || schemes[0];
  };

  const handleDownloadTemplate = () => {
    const activeBranch = branches.find((b) => b.branchID === effectiveDefaultBranchId);
    const activeScheme = schemes.find((s) => s.settingID === defaultSchemeId) || schemes[0];
    const sampleData = [
      {
        'शाखा कोड (BranchCode)': activeBranch?.branchCode || '001',
        'खातेदार शोध (CIF / जुना क्र. / नाव) *': 'CIF000001',
        'बचत योजना (Scheme)': activeScheme?.schemeName || '',
        'जुने बचत खाते क्र. (OldAccountNo)': 'SB-101',
        'खाते प्रकार (Personal / Joint / Minor / Organization)': 'Personal',
        'खाते उघडल्याचा दिनांक (YYYY-MM-DD)': defaultOpeningDate || '2026-03-31',
        'सुरुवातीची शिल्लक (OpeningBalance ₹) *': 5000,
        'व्याज दर (InterestRate %)': activeScheme?.interestRate ?? 4,
        'किमान शिल्लक (MinimumBalance ₹)': activeScheme?.minimumBalance ?? 500,
        'शेवटचे व्याज पोस्टिंग दिनांक (YYYY-MM-DD)': '',
        'स्थिती (Active / Dormant)': 'Active',
        'वारसदार नाव (NomineeName)': '',
        'वारसदार नाते (NomineeRelation)': '',
        'वारसदार पत्ता (NomineeAddress)': ''
      }
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Saving_Opening_Template');
    XLSX.writeFile(wb, 'Saving_Opening_Balance_MultiBranch_Template.xlsx');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorBanner('');

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buf = evt.target?.result;
        if (!(buf instanceof ArrayBuffer)) {
          setErrorBanner('फाइल वाचता आली नाही.');
          return;
        }
        const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true, codepage: 65001 });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rawJson: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });
        if (!rawJson.length) {
          setErrorBanner('एक्सेल फाइलमध्ये एकही ओळ आढळली नाही.');
          return;
        }

        const parsed: StagingSavingRow[] = rawJson
          .map((row, idx): StagingSavingRow | null => {
            const rawBranch = String(
              getExcelCell(row, ['शाखा कोड (BranchCode)', 'BranchCode', 'Branch', 'शाखा कोड', 'शाखा'], ['branchcode', 'शाखा कोड', 'branchid'])
            ).trim();
            const rawCust = String(
              getExcelCell(
                row,
                ['खातेदार शोध (CIF / जुना क्र. / नाव) *', 'खातेदार (Customer / CIF)', 'CIFNo', 'CIF', 'CustomerName', 'खातेदार'],
                ['खातेदार', 'cif', 'customer']
              )
            ).trim();
            const rawOldAcc = String(
              getExcelCell(row, ['जुने बचत खाते क्र. (OldAccountNo)', 'OldAccountNo', 'LegacyAccountNo', 'जुने खाते क्र'], ['oldaccount', 'जुने बचत', 'जुने खाते'])
            ).trim();
            const rawBal = getExcelCell(
              row,
              ['सुरुवातीची शिल्लक (OpeningBalance ₹) *', 'OpeningBalance', 'Balance', 'शिल्लक'],
              ['openingbalance', 'शिल्लक', 'balance']
            );

            // Skip completely blank rows
            if (!rawCust && !rawOldAcc && (rawBal === '' || rawBal === undefined)) return null;

            let rowBranchId = effectiveDefaultBranchId;
            let invalidBranchCode: string | undefined = undefined;
            if (rawBranch) {
              const norm = rawBranch.toLowerCase();
              const matched = branches.find(
                (b) =>
                  (b.branchCode || '').trim().toLowerCase() === norm ||
                  b.branchName.trim().toLowerCase() === norm ||
                  String(b.branchID) === norm ||
                  (b.branchCode || '').replace(/^0+/, '') === norm.replace(/^0+/, '')
              );
              if (matched) {
                if (!isHOUser && lockedBranchId && matched.branchID !== lockedBranchId) {
                  invalidBranchCode = `${rawBranch} (दुसऱ्या शाखेची परवानगी नाही)`;
                } else {
                  rowBranchId = matched.branchID;
                }
              } else {
                invalidBranchCode = rawBranch;
              }
            }

            const matchedCustId = matchCustomer(rawCust, rowBranchId);
            const rawScheme = String(
              getExcelCell(row, ['बचत योजना (Scheme)', 'Scheme', 'SchemeName', 'योजना'], ['scheme', 'योजना'])
            ).trim();
            const schemeObj = resolveScheme(rawScheme);

            const parsedBal = parseFloat(String(rawBal).replace(/,/g, '').trim());
            const rawRate = getExcelCell(row, ['व्याज दर (InterestRate %)', 'InterestRate', 'व्याज दर'], ['interestrate', 'व्याज दर']);
            const parsedRate = parseFloat(String(rawRate).replace(/%/g, '').trim());
            const rawMinBal = getExcelCell(row, ['किमान शिल्लक (MinimumBalance ₹)', 'MinimumBalance', 'किमान शिल्लक'], ['minimumbalance', 'किमान']);
            const parsedMinBal = parseFloat(String(rawMinBal).replace(/,/g, '').trim());

            const openDate = parseExcelDateToIso(
              getExcelCell(row, ['खाते उघडल्याचा दिनांक (YYYY-MM-DD)', 'OpeningDate', 'खाते दिनांक'], ['openingdate', 'उघडल्याचा']),
              defaultOpeningDate || new Date().toISOString().split('T')[0]
            );
            const lastIntDate = parseExcelDateToIso(
              getExcelCell(row, ['शेवटचे व्याज पोस्टिंग दिनांक (YYYY-MM-DD)', 'LastInterestPostingDate'], ['lastinterest', 'व्याज पोस्टिंग']),
              ''
            );

            return {
              rowKey: `sav-imp-${Date.now()}-${idx}`,
              branchID: rowBranchId,
              invalidBranchCode,
              customerID: matchedCustId,
              rawCustomerHint: rawCust,
              settingID: schemeObj?.settingID || defaultSchemeId || 0,
              ledgerID: schemeObj?.savingLiabilityLedgerID || schemeObj?.liabilityLedgerID || schemeObj?.ledgerID || defaultLedgerId || 0,
              oldAccountNo: rawOldAcc,
              accountType: normalizeAccountType(
                getExcelCell(row, ['खाते प्रकार (Personal / Joint / Minor / Organization)', 'AccountType', 'खाते प्रकार'], ['accounttype', 'प्रकार'])
              ),
              openingDate: openDate,
              openingBalance: Number.isFinite(parsedBal) ? parsedBal : 0,
              interestRate: Number.isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : (schemeObj?.interestRate ?? 0),
              minimumBalance: Number.isFinite(parsedMinBal) && parsedMinBal >= 0 ? parsedMinBal : (schemeObj?.minimumBalance ?? 0),
              lastInterestPostingDate: lastIntDate,
              status: normalizeStatus(getExcelCell(row, ['स्थिती (Active / Dormant)', 'Status', 'स्थिती'], ['status', 'स्थिती'])),
              nomineeName: String(getExcelCell(row, ['वारसदार नाव (NomineeName)', 'NomineeName', 'वारसदार नाव'], ['nomineename', 'वारसदार नाव'])).trim(),
              nomineeRelation: String(getExcelCell(row, ['वारसदार नाते (NomineeRelation)', 'NomineeRelation', 'नाते'], ['nomineerelation', 'नाते'])).trim(),
              nomineeAddress: String(getExcelCell(row, ['वारसदार पत्ता (NomineeAddress)', 'NomineeAddress', 'वारसदार पत्ता'], ['nomineeaddress', 'वारसदार पत्ता'])).trim()
            };
          })
          .filter((x): x is StagingSavingRow => x !== null);

        if (parsed.length === 0) {
          setErrorBanner('एक्सेलमध्ये वैध डेटा असलेली एकही ओळ सापडली नाही.');
          return;
        }
        setRows(parsed);
      } catch (err) {
        console.error('Saving Excel parse error:', err);
        setErrorBanner('एक्सेल फाइल वाचताना त्रुटी आली. कृपया नमुना टेम्प्लेट फॉरमॅट तपासा.');
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const validatedRows: ValidatedSavingRow[] = useMemo(() => {
    const batchOldFreq: Record<string, number> = {};
    for (const r of rows) {
      const old = r.oldAccountNo.trim().toUpperCase();
      if (old) {
        const key = `${r.branchID}::${old}`;
        batchOldFreq[key] = (batchOldFreq[key] || 0) + 1;
      }
    }

    return rows.map((r) => {
      const errors: string[] = [];
      if (r.invalidBranchCode) {
        errors.push(`अवैध शाखा कोड '${r.invalidBranchCode}'`);
      }
      if (!r.branchID || r.branchID <= 0) {
        errors.push('शाखा निवडलेली नाही');
      }
      if (!r.customerID || r.customerID <= 0) {
        errors.push(r.rawCustomerHint ? `खातेदार सापडला नाही (${r.rawCustomerHint})` : 'खातेदार निवडा');
      }
      if (r.openingBalance < 0 || Number.isNaN(r.openingBalance)) {
        errors.push('सुरुवातीची शिल्लक वैध असावी');
      }
      const old = r.oldAccountNo.trim().toUpperCase();
      if (old) {
        const key = `${r.branchID}::${old}`;
        if (existingOldKeySet.has(key)) {
          errors.push(`जुने खाते क्र. '${r.oldAccountNo}' या शाखेत आधीच आहे`);
        } else if (batchOldFreq[key] > 1) {
          errors.push(`जुने खाते क्र. '${r.oldAccountNo}' या फाइलमध्ये पुनरावृत्ती झाले आहे`);
        }
      }
      return { ...r, errors, isValid: errors.length === 0 };
    });
  }, [rows, existingOldKeySet]);

  const validRows = useMemo(() => validatedRows.filter((r) => r.isValid), [validatedRows]);
  const invalidRows = useMemo(() => validatedRows.filter((r) => !r.isValid), [validatedRows]);

  const branchSummaryList = useMemo(() => {
    const map = new Map<number, { count: number; total: number }>();
    for (const r of validRows) {
      const cur = map.get(r.branchID) || { count: 0, total: 0 };
      map.set(r.branchID, { count: cur.count + 1, total: cur.total + (r.openingBalance || 0) });
    }
    return Array.from(map.entries()).map(([bId, stat]) => {
      const b = branches.find((x) => x.branchID === bId);
      return {
        branchID: bId,
        label: b ? `${b.branchName} (${b.branchCode || b.branchID})` : `शाखा #${bId}`,
        count: stat.count,
        total: stat.total
      };
    });
  }, [validRows, branches]);

  const visibleRows = useMemo(() => {
    if (filterMode === 'VALID') return validRows;
    if (filterMode === 'INVALID') return invalidRows;
    return validatedRows;
  }, [filterMode, validatedRows, validRows, invalidRows]);

  const updateRow = (rowKey: string, patch: Partial<StagingSavingRow>) => {
    setRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, ...patch } : r)));
  };

  const removeRow = (rowKey: string) => {
    setRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
  };

  const addBlankRow = () => {
    const schemeObj = schemes.find((s) => s.settingID === defaultSchemeId) || schemes[0];
    setRows((prev) => [
      ...prev,
      {
        rowKey: `sav-man-${Date.now()}`,
        branchID: effectiveDefaultBranchId,
        customerID: 0,
        rawCustomerHint: '',
        settingID: schemeObj?.settingID || defaultSchemeId || 0,
        ledgerID: schemeObj?.savingLiabilityLedgerID || schemeObj?.liabilityLedgerID || schemeObj?.ledgerID || defaultLedgerId || 0,
        oldAccountNo: '',
        accountType: 'Personal',
        openingDate: defaultOpeningDate || new Date().toISOString().split('T')[0],
        openingBalance: 0,
        interestRate: schemeObj?.interestRate ?? 4,
        minimumBalance: schemeObj?.minimumBalance ?? 500,
        lastInterestPostingDate: '',
        status: 'Active',
        nomineeName: '',
        nomineeRelation: '',
        nomineeAddress: ''
      }
    ]);
  };

  const handleDownloadErrors = () => {
    if (invalidRows.length === 0) return;
    const errExport = invalidRows.map((r, i) => ({
      'अ.क्र.': i + 1,
      'शाखा कोड': branches.find((b) => b.branchID === r.branchID)?.branchCode || r.invalidBranchCode || '',
      'खातेदार शोध': r.rawCustomerHint,
      'जुने बचत खाते क्र.': r.oldAccountNo,
      'सुरुवातीची शिल्लक': r.openingBalance,
      'त्रुटी (Errors)': r.errors.join(' | ')
    }));
    const ws = XLSX.utils.json_to_sheet(errExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Error_Rows');
    XLSX.writeFile(wb, 'Saving_Opening_Import_Errors.xlsx');
  };

  const handleSaveValid = async () => {
    if (validRows.length === 0) {
      setErrorBanner('जतन करण्यासाठी एकही वैध ओळ उपलब्ध नाही.');
      return;
    }

    const summaryText = branchSummaryList
      .map((b) => `${b.label}: ${b.count} खाती (₹${b.total.toLocaleString('en-IN')})`)
      .join('\n');
    const confirmMsg =
      `एकूण ${validRows.length} वैध बचत खाती स्थलांतरित करायची आहेत का?\n\n` +
      `शाखानिहाय सारांश:\n${summaryText}` +
      (invalidRows.length > 0 ? `\n\n(${invalidRows.length} त्रुटीयुक्त ओळी वगळल्या जातील)` : '');

    if (!window.confirm(confirmMsg)) return;

    setImporting(true);
    setErrorBanner('');

    try {
      const CHUNK_SIZE = 200;
      const totalChunks = Math.ceil(validRows.length / CHUNK_SIZE);
      let totalImported = 0;
      let totalBalance = 0;
      const savedKeys = new Set<string>();

      for (let c = 0; c < totalChunks; c++) {
        const chunk = validRows.slice(c * CHUNK_SIZE, (c + 1) * CHUNK_SIZE);
        setProgressText(
          totalChunks > 1
            ? `बॅच ${c + 1}/${totalChunks} सेव्ह होत आहे (${Math.min((c + 1) * CHUNK_SIZE, validRows.length)}/${validRows.length})...`
            : `${validRows.length} बचत खाती सेव्ह होत आहेत...`
        );

        const payload = {
          defaultBranchID: effectiveDefaultBranchId,
          saveValidOnly: true,
          items: chunk.map((r, idx) => ({
            rowIndex: c * CHUNK_SIZE + idx + 1,
            branchID: r.branchID,
            customerID: r.customerID,
            savingSchemeID: r.settingID > 0 ? r.settingID : null,
            settingID: r.settingID > 0 ? r.settingID : null,
            ledgerID: r.ledgerID > 0 ? r.ledgerID : defaultLedgerId,
            oldAccountNo: r.oldAccountNo.trim() || null,
            accountType: r.accountType,
            openingDate: r.openingDate,
            openingBalance: r.openingBalance,
            interestRate: r.interestRate,
            minimumBalance: r.minimumBalance,
            lastInterestPostingDate: r.lastInterestPostingDate || null,
            status: r.status,
            nomineeName: r.nomineeName || null,
            nomineeRelation: r.nomineeRelation || null,
            nomineeAddress: r.nomineeAddress || null
          }))
        };

        const res = await axios.post('/api/SavingAccounts/BulkMigrate', payload);
        if (res.data?.success) {
          totalImported += Number(res.data.importedCount || 0);
          totalBalance += Number(res.data.totalOpeningBalance || 0);
          chunk.forEach((r) => savedKeys.add(r.rowKey));
        }
      }

      const finalMsg = `बचत खाते एक्सेल इम्पोर्ट यशस्वी! एकूण ${totalImported} खाती (₹${totalBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) स्थलांतरित झाली.`;
      setRows((prev) => prev.filter((r) => !savedKeys.has(r.rowKey)));
      onImportSuccess(finalMsg);
      if (invalidRows.length === 0) {
        onClose();
      }
    } catch (err: any) {
      console.error('Bulk saving import error:', err);
      setErrorBanner(err?.response?.data?.message || 'बल्क इम्पोर्ट करताना तांत्रिक त्रुटी आली.');
    } finally {
      setImporting(false);
      setProgressText('');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-3">
      <div className="bg-white w-full max-w-[96vw] h-[90vh] rounded-md shadow-2xl border border-amber-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-2.5 bg-gradient-to-r from-[#5A1A14] to-[#7C2418] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-amber-300" />
            <div>
              <h2 className="text-sm font-extrabold leading-tight">
                बचत खाते सुरुवातीची शिल्लक — मल्टी-ब्रांच एक्सेल इम्पोर्ट
              </h2>
              <p className="text-[10.5px] text-amber-100/90">
                एकाच एक्सेलमधून एक किंवा अनेक शाखांची बचत खाती (BranchCode नुसार) प्रिव्ह्यू व पडताळणी करून थेट स्थलांतरित करा
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="p-1 rounded hover:bg-white/15 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="px-4 py-2 bg-amber-50/70 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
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
              disabled={importing}
              className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>एक्सेल फाइल निवडा (.xlsx / .csv)</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="px-3 py-1.5 bg-white hover:bg-amber-100 text-[#5A1A14] border border-amber-300 rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>नमुना टेम्प्लेट डाउनलोड</span>
            </button>
            <button
              type="button"
              onClick={addBlankRow}
              disabled={importing}
              className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>ओळ जोडा</span>
            </button>
            {invalidRows.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadErrors}
                className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 rounded text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>त्रुटी एक्सेल ({invalidRows.length})</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setFilterMode('ALL')}
              className={`px-2 py-1 rounded font-bold border cursor-pointer ${
                filterMode === 'ALL' ? 'bg-[#5A1A14] text-white border-[#5A1A14]' : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              सर्व ({validatedRows.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('VALID')}
              className={`px-2 py-1 rounded font-bold border cursor-pointer ${
                filterMode === 'VALID' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-emerald-800 border-emerald-300'
              }`}
            >
              वैध ({validRows.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('INVALID')}
              className={`px-2 py-1 rounded font-bold border cursor-pointer ${
                filterMode === 'INVALID' ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-rose-700 border-rose-300'
              }`}
            >
              त्रुटी ({invalidRows.length})
            </button>
          </div>
        </div>

        {/* Branch-wise Summary & Error Banner */}
        {branchSummaryList.length > 0 && (
          <div className="px-4 py-1.5 bg-emerald-50/70 border-b border-emerald-200 flex flex-wrap items-center gap-2 text-[11px] shrink-0">
            <span className="font-extrabold text-emerald-900">शाखानिहाय वैध सारांश:</span>
            {branchSummaryList.map((b) => (
              <span
                key={b.branchID}
                className="px-2 py-0.5 bg-white border border-emerald-300 rounded font-bold text-emerald-900 font-mono"
              >
                {b.label}: {b.count} खाती (₹{b.total.toLocaleString('en-IN')})
              </span>
            ))}
          </div>
        )}

        {errorBanner && (
          <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2 shrink-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorBanner}</span>
          </div>
        )}

        {/* Staging Table */}
        <div className="flex-1 min-h-0 overflow-auto">
          {rows.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-500 p-8 text-center">
              <FileSpreadsheet className="w-12 h-12 text-amber-400 mb-2" />
              <p className="text-sm font-bold text-slate-700">एक्सेल फाइल अपलोड करण्यासाठी वरील बटणावर क्लिक करा</p>
              <p className="text-xs text-slate-500 mt-1">
                मल्टी-ब्रांच डेटासाठी एक्सेलमध्ये <b>शाखा कोड (BranchCode)</b> कॉलम भरा किंवा एका शाखेसाठी रिकामा ठेवा.
              </p>
            </div>
          ) : (
            <table className="w-full border-collapse text-[11px]">
              <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 z-10 font-bold">
                <tr>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 text-center w-8">#</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 text-center w-14">स्थिती</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[130px]">शाखा (Branch)</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[240px]">खातेदार (Customer / CIF) *</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[130px]">बचत योजना</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[100px]">जुने खाते क्र.</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[95px]">खाते प्रकार</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[110px]">उघडल्याचा दि.</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[110px] text-right">शिल्लक (₹) *</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[70px] text-right">व्याज %</th>
                  <th className="px-2 py-1.5 border-r border-amber-400/20 min-w-[85px]">खाते स्थिती</th>
                  <th className="px-2 py-1.5 text-center w-10">हटवा</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleRows.map((row, idx) => (
                  <tr key={row.rowKey} className={row.isValid ? 'bg-white hover:bg-amber-50/40' : 'bg-rose-50/60 hover:bg-rose-50'}>
                    <td className="px-2 py-1 text-center font-mono text-slate-500 border-r border-slate-200">{idx + 1}</td>
                    <td className="px-1.5 py-1 text-center border-r border-slate-200">
                      {row.isValid ? (
                        <CheckCircle className="w-4 h-4 text-emerald-600 mx-auto" />
                      ) : (
                        <div className="group relative inline-block cursor-help">
                          <XCircle className="w-4 h-4 text-rose-600 mx-auto" />
                          <div className="hidden group-hover:block absolute left-6 top-0 z-50 w-60 p-2 bg-slate-900 text-white text-[10px] rounded shadow-lg text-left">
                            {row.errors.map((er, i) => (
                              <div key={i}>• {er}</div>
                            ))}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-200">
                      <select
                        value={row.branchID}
                        disabled={!isHOUser}
                        onChange={(e) => updateRow(row.rowKey, { branchID: Number(e.target.value), invalidBranchCode: undefined })}
                        className="w-full h-7 px-1 border border-slate-300 rounded text-[11px] bg-white font-semibold disabled:bg-slate-100"
                      >
                        {branches.map((b) => (
                          <option key={b.branchID} value={b.branchID}>
                            {b.branchCode ? `${b.branchCode} - ` : ''}{b.branchName}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-200">
                      <CustomerSearchSelect
                        customers={customers}
                        value={row.customerID || ''}
                        onChange={(val) => updateRow(row.rowKey, { customerID: val ? Number(val) : 0 })}
                        placeholder={row.rawCustomerHint ? `शोधा: ${row.rawCustomerHint}` : 'खातेदार निवडा...'}
                        controlHeight={28}
                      />
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-200">
                      <select
                        value={row.settingID}
                        onChange={(e) => {
                          const sId = Number(e.target.value);
                          const sc = schemes.find((x) => x.settingID === sId);
                          updateRow(row.rowKey, {
                            settingID: sId,
                            ledgerID: sc?.savingLiabilityLedgerID || sc?.liabilityLedgerID || sc?.ledgerID || defaultLedgerId,
                            interestRate: sc?.interestRate ?? row.interestRate,
                            minimumBalance: sc?.minimumBalance ?? row.minimumBalance
                          });
                        }}
                        className="w-full h-7 px-1 border border-slate-300 rounded text-[11px] bg-white"
                      >
                        {schemes.map((s) => (
                          <option key={s.settingID} value={s.settingID}>
                            {s.schemeName}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-200">
                      <input
                        type="text"
                        value={row.oldAccountNo}
                        onChange={(e) => updateRow(row.rowKey, { oldAccountNo: e.target.value })}
                        className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono text-[11px]"
                      />
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-200">
                      <select
                        value={row.accountType}
                        onChange={(e) => updateRow(row.rowKey, { accountType: e.target.value as any })}
                        className="w-full h-7 px-1 border border-slate-300 rounded text-[11px] bg-white"
                      >
                        <option value="Personal">वैयक्तिक</option>
                        <option value="Joint">संयुक्त</option>
                        <option value="Minor">अल्पवयीन</option>
                        <option value="Organization">संस्था</option>
                      </select>
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-200">
                      <input
                        type="date"
                        value={row.openingDate}
                        onChange={(e) => updateRow(row.rowKey, { openingDate: e.target.value })}
                        className="w-full h-7 px-1 border border-slate-300 rounded font-mono text-[11px]"
                      />
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={row.openingBalance}
                        onChange={(e) => updateRow(row.rowKey, { openingBalance: parseFloat(e.target.value) || 0 })}
                        className="w-full h-7 px-1.5 border border-slate-300 rounded font-mono font-bold text-right text-[11px]"
                      />
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-200">
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={row.interestRate}
                        onChange={(e) => updateRow(row.rowKey, { interestRate: parseFloat(e.target.value) || 0 })}
                        className="w-full h-7 px-1 border border-slate-300 rounded font-mono text-right text-[11px]"
                      />
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-200">
                      <select
                        value={row.status}
                        onChange={(e) => updateRow(row.rowKey, { status: e.target.value as any })}
                        className="w-full h-7 px-1 border border-slate-300 rounded text-[11px] bg-white"
                      >
                        <option value="Active">सक्रिय</option>
                        <option value="Dormant">निष्क्रिय</option>
                      </select>
                    </td>
                    <td className="px-1 py-1 text-center">
                      <button
                        type="button"
                        onClick={() => removeRow(row.rowKey)}
                        className="p-1 text-rose-600 hover:bg-rose-100 rounded cursor-pointer"
                        title="ओळ हटवा"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-xs font-bold text-slate-700">
            {progressText || (
              <>
                वैध नोंदी: <span className="text-emerald-700">{validRows.length}</span> | एकूण शिल्लक:{' '}
                <span className="font-mono text-[#5A1A14]">
                  ₹{validRows.reduce((s, r) => s + (r.openingBalance || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={importing}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded text-xs font-bold cursor-pointer"
            >
              बंद करा
            </button>
            <button
              type="button"
              onClick={handleSaveValid}
              disabled={importing || validRows.length === 0}
              className="px-4 py-1.5 bg-[#5A1A14] hover:bg-[#7C2418] text-white rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{importing ? 'जतन होत आहे...' : `केवळ वैध नोंदी जतन करा (${validRows.length})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SavingOpeningBalanceExcelImportModal;
