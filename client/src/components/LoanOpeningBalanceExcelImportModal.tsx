import React, { useState, useMemo, useRef, useEffect } from 'react';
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
  RefreshCw,
  FileSpreadsheet,
  CheckSquare,
  Building2
} from 'lucide-react';

export interface LoanImportCustomer extends CustomerOption {
  id?: number;
  customerId?: number;
  legacyCustomerNo?: string;
  fullName?: string;
  customerName?: string;
  branchID?: number;
}

export interface LoanImportRate {
  loanRateID: number;
  loanType: string;
  loanCode: string;
  shortName: string;
  interestRate?: number;
  durationMonths?: number;
  installmentCount?: number;
  installmentType?: string;
}

export interface ExistingLoanObItem {
  loanAccountID: number;
  branchID: number;
  loanRateID: number;
  loanAccountNo: string;
  legacyAccountNumber?: string;
}

export interface StagingLoanObRow {
  rowKey: string;
  branchID: number;
  rawBranchHint: string;
  hasExplicitBranch: boolean;
  loanRateID: number;
  customerID: number;
  rawCustomerHint: string;
  legacyAccountNumber: string;
  loanDisbursementDate: string; // YYYY-MM-DD
  openingDate: string; // YYYY-MM-DD
  firstInstallmentDate: string; // YYYY-MM-DD or ''
  lastInstallmentPaidDate: string; // YYYY-MM-DD or ''
  maturityDate: string; // YYYY-MM-DD or ''
  sanctionedAmount: number;
  disbursedAmount: number;
  purePrincipalBalance: number;
  capitalizedInterestAmount: number;
  interestBalance: number;
  overdueInterestBalance: number;
  interestProvisionBalance: number;
  interestRate: number;
  durationMonths: number;
  installmentAmount: number;
  installmentFrequency: string;
  initialNpaClassification: string;
  guarantor1CustomerID: number;
  guarantor2CustomerID: number;
  securityDetails: string;
  securityValue: number;
}

interface ValidatedLoanObRow extends StagingLoanObRow {
  principalBalance: number;
  errors: string[];
  isValid: boolean;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  defaultBranchId: number;
  defaultLoanRateId: number;
  cutoffDate: string; // YYYY-MM-DD
  branches: any[];
  loanRates: LoanImportRate[];
  customers: LoanImportCustomer[];
  existingAccounts: ExistingLoanObItem[];
  isLocked: boolean;
  isHOUser: boolean;
  onImportSuccess: (message: string) => void;
}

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

const round2 = (n: number): number => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

const roundRupee = (n: number): number => Math.round(Math.max(0, Number(n || 0)));

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);

export const parseExcelDateToYmd = (raw: any): string => {
  if (raw === null || raw === undefined || raw === '') return '';
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return `${raw.getFullYear()}-${pad2(raw.getMonth() + 1)}-${pad2(raw.getDate())}`;
  }
  if (typeof raw === 'number' && raw > 1000 && raw < 100000) {
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    }
  }

  const str = toAsciiDigits(raw).split('T')[0].trim();
  if (!str) return '';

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

const addMonthsToYmd = (ymd: string, months: number): string => {
  if (!ymd || !months || months <= 0 || months > 600) return '';
  const parts = ymd.split('-').map((p) => parseInt(p, 10));
  if (parts.length !== 3 || parts.some(isNaN)) return '';
  const [year, month, day] = parts;
  const totalMonths = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = new Date(targetYear, targetMonth, 0).getDate();
  return `${targetYear}-${pad2(targetMonth)}-${pad2(Math.min(day, maxDay))}`;
};

const normalizeFrequency = (raw: string): string => {
  const s = (raw || '').trim().toLowerCase();
  if (!s || s.includes('month') || s.includes('मासिक')) return 'मासिक';
  if (s.includes('quarter') || s.includes('त्रैमासिक')) return 'त्रैमासिक';
  if (s.includes('half') || s.includes('सहामाही')) return 'सहामाही';
  if (s.includes('year') || s.includes('वार्षिक')) return 'वार्षिक';
  if (s.includes('matur') || s.includes('मुदत')) return 'मुदतपूर्तीस';
  return 'मासिक';
};

const normalizeNpa = (raw: string): string => {
  const s = (raw || '').trim().toLowerCase();
  if (s.includes('sub') || s.includes('अवमानक')) return 'Sub-Standard';
  if (s.includes('doubt') || s.includes('संशयास्पद')) return 'Doubtful';
  if (s.includes('loss') || s.includes('बुडित')) return 'Loss';
  return 'Standard';
};

const formatYmdToDmy = (ymd: string): string => {
  if (!ymd) return '';
  const parts = ymd.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : ymd;
};

export const downloadLoanObSampleExcel = (
  loanRates: LoanImportRate[],
  branches: any[],
  customers: LoanImportCustomer[] = [],
  cutoffDateYmd: string = '2026-03-31',
  defaultBranchId?: number
) => {
  const safeBranches = Array.isArray(branches) ? branches.filter((b: any) => b && b.isActive !== false) : [];
  const matchedBranch =
    safeBranches.find((b: any) => Number(b.branchID || b.id) === Number(defaultBranchId || 0)) ||
    safeBranches[0];
  const sampleBranchLabel = matchedBranch
    ? matchedBranch.branchCode
      ? `${matchedBranch.branchCode} - ${matchedBranch.branchName}`
      : matchedBranch.branchName
    : '001 - मुख्य शाखा';

  const branchCustomers = matchedBranch
    ? (Array.isArray(customers) ? customers : []).filter(
        (c) => Number(c.branchID) === Number(matchedBranch.branchID || matchedBranch.id)
      )
    : [];
  const sampleCustPool = branchCustomers.length > 0 ? branchCustomers : (Array.isArray(customers) ? customers : []);

  const sampleRate = loanRates[0];
  const sampleSchemeName = sampleRate ? (sampleRate.shortName || sampleRate.loanType) : 'तारण कर्ज';
  const sampleInterestRate = sampleRate?.interestRate || 12;
  const sampleDuration = sampleRate?.durationMonths || 36;
  const sampleCutoffDmy = formatYmdToDmy(cutoffDateYmd || '2026-03-31');
  const sampleCust1 = sampleCustPool[0];
  const sampleCust2 = sampleCustPool[1];

  const templateRows = [
    {
      'शाखा (Branch Name / Code)': sampleBranchLabel,
      'जुना कर्ज क्र. (Old Loan No)': 'L-101',
      'खातेदार आयडी (Customer ID)': sampleCust1 ? getCustId(sampleCust1) : 101,
      'CIF क्र. (CIF No)': sampleCust1?.cifNo || 'CIF000101',
      'जुना खातेदार क्र. (Old Customer No)': sampleCust1?.legacyCustomerNo || '',
      'खातेदाराचे नाव (Customer Name)': sampleCust1
        ? `${sampleCust1.firstName || ''} ${sampleCust1.middleName || ''} ${sampleCust1.lastName || ''}`.replace(/\s+/g, ' ').trim()
        : 'रमेश महादेव पाटील',
      'मोबाईल क्र. (Mobile No)': sampleCust1?.mobileNo || '',
      'कर्ज योजना (Loan Scheme)': sampleSchemeName,
      'कर्ज वाटप दिनांक (Disbursement Date DD/MM/YYYY)': '15/06/2024',
      'बाकी दिनांक (Opening Date DD/MM/YYYY)': sampleCutoffDmy,
      'पहिला हप्ता दिनांक (First EMI Date DD/MM/YYYY)': '15/07/2024',
      'शेवटचा हप्ता दिनांक (Last Paid Date DD/MM/YYYY)': '15/03/2026',
      'अंतिम मुदत दिनांक (Maturity Date DD/MM/YYYY)': '15/06/2027',
      'मंजूर रक्कम (Sanctioned Amount)': 100000,
      'वाटप रक्कम (Disbursed Amount)': 100000,
      'शुद्ध मुद्दल बाकी (Pure Principal Balance)': 65000,
      'मुद्दलात समाविष्ट व्याज (Capitalized Interest)': 0,
      'चालू येणे व्याज (Interest Balance)': 1250,
      'थकीत व्याज (Overdue Interest)': 0,
      'व्याज तरतूद (Interest Provision)': 0,
      'व्याज दर % (Interest Rate)': sampleInterestRate,
      'कालावधी महिने (Duration Months)': sampleDuration,
      'हप्ता रक्कम (EMI Amount)': 3322,
      'हप्ता प्रकार (Monthly/Quarterly/HalfYearly/Yearly)': 'मासिक',
      'NPA वर्गीकरण (Standard/Sub-Standard/Doubtful/Loss)': 'Standard',
      'जामीनदार १ (Guarantor 1 CIF/Name)': '',
      'जामीनदार २ (Guarantor 2 CIF/Name)': '',
      'तारण तपशील (Security Details)': 'घर / जमीन गहाण',
      'तारण मूल्य (Security Value)': 150000
    },
    {
      'शाखा (Branch Name / Code)': sampleBranchLabel,
      'जुना कर्ज क्र. (Old Loan No)': 'L-102',
      'खातेदार आयडी (Customer ID)': sampleCust2 ? getCustId(sampleCust2) : 102,
      'CIF क्र. (CIF No)': sampleCust2?.cifNo || 'CIF000102',
      'जुना खातेदार क्र. (Old Customer No)': sampleCust2?.legacyCustomerNo || '',
      'खातेदाराचे नाव (Customer Name)': sampleCust2
        ? `${sampleCust2.firstName || ''} ${sampleCust2.middleName || ''} ${sampleCust2.lastName || ''}`.replace(/\s+/g, ' ').trim()
        : 'सुनीता प्रकाश जाधव',
      'मोबाईल क्र. (Mobile No)': sampleCust2?.mobileNo || '',
      'कर्ज योजना (Loan Scheme)': sampleSchemeName,
      'कर्ज वाटप दिनांक (Disbursement Date DD/MM/YYYY)': '10/01/2025',
      'बाकी दिनांक (Opening Date DD/MM/YYYY)': sampleCutoffDmy,
      'पहिला हप्ता दिनांक (First EMI Date DD/MM/YYYY)': '10/02/2025',
      'शेवटचा हप्ता दिनांक (Last Paid Date DD/MM/YYYY)': '10/03/2026',
      'अंतिम मुदत दिनांक (Maturity Date DD/MM/YYYY)': '10/01/2028',
      'मंजूर रक्कम (Sanctioned Amount)': 50000,
      'वाटप रक्कम (Disbursed Amount)': 50000,
      'शुद्ध मुद्दल बाकी (Pure Principal Balance)': 38000,
      'मुद्दलात समाविष्ट व्याज (Capitalized Interest)': 0,
      'चालू येणे व्याज (Interest Balance)': 640,
      'थकीत व्याज (Overdue Interest)': 200,
      'व्याज तरतूद (Interest Provision)': 0,
      'व्याज दर % (Interest Rate)': sampleInterestRate,
      'कालावधी महिने (Duration Months)': sampleDuration,
      'हप्ता रक्कम (EMI Amount)': 1661,
      'हप्ता प्रकार (Monthly/Quarterly/HalfYearly/Yearly)': 'मासिक',
      'NPA वर्गीकरण (Standard/Sub-Standard/Doubtful/Loss)': 'Standard',
      'जामीनदार १ (Guarantor 1 CIF/Name)': '',
      'जामीनदार २ (Guarantor 2 CIF/Name)': '',
      'तारण तपशील (Security Details)': 'वैयक्तिक जामीन',
      'तारण मूल्य (Security Value)': 0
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
    'शाखा क्र. (BranchID)': c.branchID || 1
  }));

  const schemeRefRows = (Array.isArray(loanRates) ? loanRates : []).map((r) => ({
    'योजना क्र. (LoanRateID)': r.loanRateID,
    'योजना कोड (Loan Code)': r.loanCode || '-',
    'योजना नाव (Scheme Name)': r.shortName || r.loanType,
    'व्याजदर % (Default Rate)': r.interestRate || 12,
    'कालावधी महिने (Duration Months)': r.durationMonths || 12,
    'हप्ता प्रकार (Frequency)': r.installmentType || 'मासिक'
  }));

  const branchRefRows = safeBranches.map((b: any) => ({
    'शाखा क्र. (BranchID)': b.branchID || b.id,
    'शाखा कोड (Branch Code)': b.branchCode || '-',
    'शाखा नाव (Branch Name)': b.branchName,
    'एक्सेलमध्ये लिहिण्याचे नाव': b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName
  }));

  const instructionsRows = [
    { 'क्र.': 1, 'सूचना (Instructions)': 'शीट १ (Loan_Opening_Import) मधील नमुना २ ओळी काढून आपला प्रत्यक्ष डेटा भरा.' },
    { 'क्र.': 2, 'सूचना (Instructions)': "पहिले कॉलम 'शाखा (Branch Name / Code)' साठी Branches_Ref शीटमधील नाव/कोड वापरा. HO युजर एकाच एक्सेलमध्ये अनेक शाखांचा डेटा अपलोड करू शकतो; शाखा युजर फक्त आपल्याच शाखेचा डेटा अपलोड करू शकतो. कॉलम रिकामा ठेवल्यास डीफॉल्ट/लॉगिन शाखा घेतली जाते." },
    { 'क्र.': 3, 'सूचना (Instructions)': 'खातेदार ओळखण्यासाठी Customer ID, CIF No, जुना खातेदार क्र., मोबाईल किंवा पूर्ण नाव यापैकी किमान एक अचूक भरा (Customers_Ref शीट पहा).' },
    { 'क्र.': 4, 'सूचना (Instructions)': 'तारखा DD/MM/YYYY (उदा. 31/03/2026), YYYY-MM-DD किंवा Excel Date कोणत्याही फॉरमॅटमध्ये चालतील; मराठी अंकही चालतात.' },
    { 'क्र.': 5, 'सूचना (Instructions)': `कर्ज वाटप दिनांक, बाकी दिनांक व शेवटचा हप्ता दिनांक कट-ऑफ दिनांकाच्या (${sampleCutoffDmy}) आधीचे किंवा त्या दिवशीचेच असावेत.` },
    { 'क्र.': 6, 'सूचना (Instructions)': 'वाटप रक्कम <= मंजूर रक्कम आणि शुद्ध मुद्दल बाकी <= वाटप रक्कम असणे बंधनकारक आहे. एकूण मुद्दल बाकी = शुद्ध मुद्दल बाकी + मुद्दलात समाविष्ट व्याज ही बेरीज स्क्रीनवर आपोआप होते.' },
    { 'क्र.': 7, 'सूचना (Instructions)': 'अंतिम मुदत दिनांक रिकामा ठेवल्यास सिस्टम कालावधीनुसार गणना करेल आणि हप्ता रक्कम आपोआप पूर्णांकात (Round Figure) घेतली जाते.' },
    { 'क्र.': 8, 'सूचना (Instructions)': 'सेव्ह केल्यावर प्रत्येक खात्याचा १४-अंकी CBS खाते क्र. (शाखा कोडानुसार), हप्ता वेळापत्रक व त्या-त्या शाखेची GL ताळेबंद शिल्लक आपोआप सिंक होईल.' }
  ];

  const wb = XLSX.utils.book_new();
  const wsMain = XLSX.utils.json_to_sheet(templateRows);
  wsMain['!cols'] = [
    { wch: 24 },
    { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 26 }, { wch: 14 },
    { wch: 24 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 18 },
    { wch: 16 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 14 }, { wch: 14 },
    { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 16 },
    { wch: 20 }, { wch: 20 }, { wch: 22 }, { wch: 16 }
  ];
  XLSX.utils.book_append_sheet(wb, wsMain, 'Loan_Opening_Import');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(customerRefRows.length > 0 ? customerRefRows : [{ 'माहिती': 'खातेदार उपलब्ध नाहीत' }]), 'Customers_Ref');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(schemeRefRows.length > 0 ? schemeRefRows : [{ 'माहिती': 'कर्ज योजना उपलब्ध नाहीत' }]), 'Loan_Schemes_Ref');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(branchRefRows.length > 0 ? branchRefRows : [{ 'माहिती': 'शाखा उपलब्ध नाहीत' }]), 'Branches_Ref');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(instructionsRows), 'Instructions');

  XLSX.writeFile(wb, `Loan_Opening_Balance_Import_Template_${cutoffDateYmd || '2026-03-31'}.xlsx`);
};

const pickCell = (row: Record<string, any>, aliases: string[]): any => {
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const normAlias = alias.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '');
    const exact = keys.find((k) => k.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '') === normAlias);
    if (exact !== undefined && row[exact] !== undefined && row[exact] !== null && String(row[exact]).trim() !== '') {
      return row[exact];
    }
  }
  for (const alias of aliases) {
    const normAlias = alias.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '');
    if (normAlias.length < 3) continue;
    const partial = keys.find((k) => k.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '').includes(normAlias));
    if (partial !== undefined && row[partial] !== undefined && row[partial] !== null && String(row[partial]).trim() !== '') {
      return row[partial];
    }
  }
  return '';
};

export default function LoanOpeningBalanceExcelImportModal({
  isOpen,
  onClose,
  defaultBranchId,
  defaultLoanRateId,
  cutoffDate,
  branches,
  loanRates,
  customers,
  existingAccounts,
  isLocked,
  isHOUser,
  onImportSuccess
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const effectiveCutoff = cutoffDate || '2026-03-31';

  const [selectedBranchId, setSelectedBranchId] = useState<number>(defaultBranchId || 1);
  const [selectedDefaultRateId, setSelectedDefaultRateId] = useState<number>(
    defaultLoanRateId || loanRates[0]?.loanRateID || 0
  );

  useEffect(() => {
    if (defaultBranchId && defaultBranchId > 0) {
      setSelectedBranchId(defaultBranchId);
    }
  }, [defaultBranchId, isOpen]);

  const activeBranches = useMemo(
    () => (Array.isArray(branches) ? branches.filter((b: any) => b && b.isActive !== false) : []),
    [branches]
  );

  const getBranchLabel = (bId: number): string => {
    const found = activeBranches.find((b: any) => Number(b.branchID || b.id) === Number(bId));
    if (!found) return bId > 0 ? `शाखा #${bId}` : '(शाखा नाही)';
    return found.branchCode ? `${found.branchCode} - ${found.branchName}` : found.branchName;
  };

  const matchBranch = (rawBranch: any): { branchID: number; matched: boolean; raw: string } => {
    const raw = String(rawBranch ?? '').trim();
    if (!raw) return { branchID: selectedBranchId || defaultBranchId || 1, matched: true, raw: '' };
    const low = raw.toLowerCase();
    const prefix = raw.split(/[-–|:]/)[0].trim().toLowerCase();
    const hit = activeBranches.find((b: any) => {
      const id = String(b.branchID || b.id || '');
      const code = String(b.branchCode || '').trim().toLowerCase();
      const name = String(b.branchName || '').trim().toLowerCase();
      return (
        id === raw ||
        (code && code === low) ||
        (name && name === low) ||
        (code && name && `${code} - ${name}` === low) ||
        (code && code === prefix) ||
        (name && low.includes(name))
      );
    });
    return hit
      ? { branchID: Number(hit.branchID || hit.id), matched: true, raw }
      : { branchID: 0, matched: false, raw };
  };
  const [rows, setRows] = useState<StagingLoanObRow[]>([]);
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(new Set());
  const [showOnlyErrors, setShowOnlyErrors] = useState<boolean>(false);
  const [expectedPrincipalStr, setExpectedPrincipalStr] = useState<string>('');
  const [isTallyConfirmed, setIsTallyConfirmed] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string>('');
  const [serverRowErrors, setServerRowErrors] = useState<Array<{ rowNumber: number; legacyAccountNumber: string; error: string }>>([]);
  const [uploadedFileName, setUploadedFileName] = useState<string>('');

  const customerLookup = useMemo(() => {
    const byId = new Map<number, LoanImportCustomer>();
    const byCif = new Map<string, LoanImportCustomer>();
    const byLegacy = new Map<string, LoanImportCustomer>();
    const byMobile = new Map<string, LoanImportCustomer>();
    const byName = new Map<string, LoanImportCustomer>();

    for (const c of customers) {
      const id = getCustId(c);
      if (id <= 0) continue;
      byId.set(id, c);
      if (c.cifNo) {
        const cleanCif = String(c.cifNo).trim().toUpperCase();
        byCif.set(cleanCif, c);
        const cifDigits = cleanCif.replace(/\D/g, '');
        if (cifDigits) byCif.set(String(parseInt(cifDigits, 10)), c);
      }
      if (c.legacyCustomerNo) {
        byLegacy.set(toAsciiDigits(c.legacyCustomerNo).toLowerCase(), c);
      }
      if (c.mobileNo) {
        const mob = toAsciiDigits(c.mobileNo).replace(/\D/g, '');
        if (mob.length >= 10) byMobile.set(mob.slice(-10), c);
      }
      const fullName = `${c.firstName || ''} ${c.middleName || ''} ${c.lastName || ''}`
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      if (fullName) byName.set(fullName, c);
      const shortName = `${c.firstName || ''} ${c.lastName || ''}`.replace(/\s+/g, ' ').trim().toLowerCase();
      if (shortName && !byName.has(shortName)) byName.set(shortName, c);
    }
    return { byId, byCif, byLegacy, byMobile, byName };
  }, [customers]);

  const matchCustomerId = (idRaw: any, cifRaw: any, legacyRaw: any, mobileRaw: any, nameRaw: any): number => {
    const numId = Math.floor(parseCleanNumber(idRaw));
    if (numId > 0 && customerLookup.byId.has(numId)) return numId;

    const cifStr = toAsciiDigits(cifRaw).trim().toUpperCase();
    if (cifStr) {
      const hit = customerLookup.byCif.get(cifStr) || customerLookup.byCif.get(String(parseInt(cifStr.replace(/\D/g, ''), 10)));
      if (hit) return getCustId(hit);
    }

    const legStr = toAsciiDigits(legacyRaw).trim().toLowerCase();
    if (legStr && customerLookup.byLegacy.has(legStr)) {
      return getCustId(customerLookup.byLegacy.get(legStr));
    }

    const mobDigits = toAsciiDigits(mobileRaw).replace(/\D/g, '');
    if (mobDigits.length >= 10 && customerLookup.byMobile.has(mobDigits.slice(-10))) {
      return getCustId(customerLookup.byMobile.get(mobDigits.slice(-10)));
    }

    const nameClean = String(nameRaw || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (nameClean) {
      if (customerLookup.byName.has(nameClean)) return getCustId(customerLookup.byName.get(nameClean));
      // Also allow CIF or numeric ID passed inside a single guarantor/customer column
      const cifInName = nameClean.toUpperCase();
      if (customerLookup.byCif.has(cifInName)) return getCustId(customerLookup.byCif.get(cifInName));
    }
    return 0;
  };

  const matchLoanRate = (rawScheme: any): LoanImportRate | undefined => {
    const s = String(rawScheme || '').trim();
    if (!s) return loanRates.find((r) => r.loanRateID === selectedDefaultRateId) || loanRates[0];
    const numId = Math.floor(parseCleanNumber(s));
    if (numId > 0) {
      const byId = loanRates.find((r) => r.loanRateID === numId);
      if (byId) return byId;
    }
    const low = s.toLowerCase();
    return (
      loanRates.find((r) => (r.loanCode || '').toLowerCase() === low) ||
      loanRates.find((r) => (r.shortName || '').toLowerCase() === low || (r.loanType || '').toLowerCase() === low) ||
      loanRates.find((r) => `${r.loanCode} - ${r.shortName || r.loanType}`.toLowerCase() === low) ||
      loanRates.find((r) => (r.shortName || '').toLowerCase().includes(low) || (r.loanType || '').toLowerCase().includes(low)) ||
      loanRates.find((r) => r.loanRateID === selectedDefaultRateId) ||
      loanRates[0]
    );
  };

  const existingLegacySet = useMemo(() => {
    const set = new Set<string>();
    for (const acc of existingAccounts) {
      const leg = (acc.legacyAccountNumber || '').trim().toLowerCase();
      if (leg) set.add(`${acc.branchID}|${acc.loanRateID}|${leg}`);
    }
    return set;
  }, [existingAccounts]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setModalError('');
    setServerRowErrors([]);
    setUploadedFileName(file.name);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target?.result as ArrayBuffer);
        const wb = XLSX.read(data, { type: 'array', cellDates: true });
        const targetSheetName =
          wb.SheetNames.find((n) => n.toLowerCase().includes('loan_opening') || n.toLowerCase().includes('import')) ||
          wb.SheetNames[0];
        const ws = wb.Sheets[targetSheetName];
        const jsonRows: Record<string, any>[] = XLSX.utils.sheet_to_json(ws, { defval: '' });

        if (!jsonRows || jsonRows.length === 0) {
          setModalError('अपलोड केलेल्या एक्सेल शीटमध्ये कोणतीही डेटा ओळ आढळली नाही.');
          return;
        }

        const parsed: StagingLoanObRow[] = [];
        const newKeys = new Set<string>();

        jsonRows.forEach((r, idx) => {
          const allEmpty = Object.values(r).every((v) => String(v ?? '').trim() === '');
          if (allEmpty) return;

          const branchRaw = pickCell(r, ['शाखा', 'branch', 'branch name', 'branch code', 'branchid', 'शाखा नाव', 'शाखा क्र']);
          const branchMatch = matchBranch(branchRaw);
          const hasExplicitBranch = String(branchRaw ?? '').trim() !== '';

          const oldLoanNo = toAsciiDigits(
            pickCell(r, ['जुना कर्ज क्र', 'old loan no', 'legacyaccountnumber', 'legacy account', 'loan no', 'खाते क्र'])
          ).trim();
          const custIdRaw = pickCell(r, ['खातेदार आयडी', 'customer id', 'customerid']);
          const cifRaw = pickCell(r, ['cif', 'cif no', 'cif क्र']);
          const oldCustRaw = pickCell(r, ['जुना खातेदार क्र', 'old customer no', 'legacycustomerno']);
          const nameRaw = pickCell(r, ['खातेदाराचे नाव', 'customer name', 'borrower', 'नाव', 'name']);
          const mobRaw = pickCell(r, ['मोबाईल', 'mobile', 'phone']);
          const schemeRaw = pickCell(r, ['कर्ज योजना', 'loan scheme', 'scheme', 'loanrateid', 'कर्ज प्रकार']);

          const matchedRate = matchLoanRate(schemeRaw);
          const matchedCustId = matchCustomerId(custIdRaw, cifRaw, oldCustRaw, mobRaw, nameRaw);

          const openingDateRaw = pickCell(r, ['बाकी दिनांक', 'opening date', 'openingdate', 'as of date']);
          const disbDateRaw = pickCell(r, ['कर्ज वाटप दिनांक', 'वाटप दिनांक', 'disbursement date', 'loandisbursementdate', 'disb date']);
          const firstEmiRaw = pickCell(r, ['पहिला हप्ता दिनांक', 'first emi', 'firstinstallmentdate']);
          const lastPaidRaw = pickCell(r, ['शेवटचा हप्ता दिनांक', 'last paid', 'lastinstallmentpaiddate']);
          const maturityRaw = pickCell(r, ['अंतिम मुदत दिनांक', 'मुदतपूर्ती दिनांक', 'maturity date', 'maturitydate']);

          const openingDateYmd = parseExcelDateToYmd(openingDateRaw) || effectiveCutoff;
          const disbDateYmd = parseExcelDateToYmd(disbDateRaw) || openingDateYmd;
          const firstEmiYmd = parseExcelDateToYmd(firstEmiRaw);
          const lastPaidYmd = parseExcelDateToYmd(lastPaidRaw);

          const sanctioned = round2(parseCleanNumber(pickCell(r, ['मंजूर रक्कम', 'sanctioned amount', 'sanctioned'])));
          const disbursedRaw = round2(parseCleanNumber(pickCell(r, ['वाटप रक्कम', 'disbursed amount', 'disbursed'])));
          const disbursed = disbursedRaw > 0 ? disbursedRaw : sanctioned;
          const purePrincipalRaw = round2(parseCleanNumber(
            pickCell(r, ['शुद्ध मुद्दल बाकी', 'pure principal', 'मुद्दल बाकी', 'principal balance', 'principal'])
          ));
          const capInt = round2(parseCleanNumber(pickCell(r, ['मुद्दलात समाविष्ट व्याज', 'capitalized interest', 'capitalized int', 'मुद्दलात व्याज', 'समाविष्ट व्याज'])));
          const intBal = round2(parseCleanNumber(pickCell(r, ['चालू येणे व्याज', 'interest balance', 'व्याज बाकी', 'येणे व्याज'])));
          const overdueInt = round2(parseCleanNumber(pickCell(r, ['थकीत व्याज', 'overdue interest'])));
          const provInt = round2(parseCleanNumber(pickCell(r, ['व्याज तरतूद', 'interest provision'])));

          const rateRaw = parseCleanNumber(pickCell(r, ['व्याज दर', 'interest rate', 'rate']));
          const durRaw = Math.floor(parseCleanNumber(pickCell(r, ['कालावधी', 'duration months', 'duration', 'months'])));
          const emiRaw = roundRupee(parseCleanNumber(pickCell(r, ['हप्ता रक्कम', 'emi amount', 'installment amount', 'emi'])));
          const freqRaw = String(pickCell(r, ['हप्ता प्रकार', 'installment frequency', 'frequency']) || '');
          const npaRaw = String(pickCell(r, ['npa', 'वर्गीकरण']) || '');

          const g1Raw = pickCell(r, ['जामीनदार १', 'guarantor 1', 'guarantor1']);
          const g2Raw = pickCell(r, ['जामीनदार २', 'guarantor 2', 'guarantor2']);
          const secDetails = String(pickCell(r, ['तारण तपशील', 'security details']) || '').trim();
          const secValue = round2(parseCleanNumber(pickCell(r, ['तारण मूल्य', 'security value'])));

          const effDuration = durRaw > 0 ? durRaw : (matchedRate?.durationMonths || 12);
          const effRate = rateRaw > 0 ? rateRaw : (matchedRate?.interestRate || 12);
          const maturityYmd = parseExcelDateToYmd(maturityRaw) || addMonthsToYmd(disbDateYmd, effDuration);

          const rowKey = `loan_ob_${Date.now()}_${idx}`;
          newKeys.add(rowKey);

          parsed.push({
            rowKey,
            branchID: hasExplicitBranch ? (branchMatch.matched ? branchMatch.branchID : 0) : (selectedBranchId || defaultBranchId || 1),
            rawBranchHint: branchMatch.raw,
            hasExplicitBranch,
            loanRateID: matchedRate?.loanRateID || selectedDefaultRateId || 0,
            customerID: matchedCustId,
            rawCustomerHint: [cifRaw, oldCustRaw, nameRaw].filter(Boolean).join(' • '),
            legacyAccountNumber: oldLoanNo,
            loanDisbursementDate: disbDateYmd,
            openingDate: openingDateYmd,
            firstInstallmentDate: firstEmiYmd,
            lastInstallmentPaidDate: lastPaidYmd,
            maturityDate: maturityYmd,
            sanctionedAmount: sanctioned,
            disbursedAmount: disbursed,
            purePrincipalBalance: purePrincipalRaw,
            capitalizedInterestAmount: capInt,
            interestBalance: intBal,
            overdueInterestBalance: overdueInt,
            interestProvisionBalance: provInt,
            interestRate: effRate,
            durationMonths: effDuration,
            installmentAmount: emiRaw,
            installmentFrequency: normalizeFrequency(freqRaw),
            initialNpaClassification: normalizeNpa(npaRaw),
            guarantor1CustomerID: g1Raw ? matchCustomerId(g1Raw, g1Raw, '', '', g1Raw) : 0,
            guarantor2CustomerID: g2Raw ? matchCustomerId(g2Raw, g2Raw, '', '', g2Raw) : 0,
            securityDetails: secDetails,
            securityValue: secValue
          });
        });

        setRows(parsed);
        setSelectedRowKeys(newKeys);
        setIsTallyConfirmed(false);
      } catch (err: any) {
        setModalError('एक्सेल फाईल वाचताना त्रुटी आली: ' + (err?.message || 'अवैध फाईल स्वरूप'));
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const validatedRows: ValidatedLoanObRow[] = useMemo(() => {
    const batchLegacyCounts = new Map<string, number>();
    for (const r of rows) {
      const leg = (r.legacyAccountNumber || '').trim().toLowerCase();
      if (leg) {
        const k = `${r.branchID}|${r.loanRateID}|${leg}`;
        batchLegacyCounts.set(k, (batchLegacyCounts.get(k) || 0) + 1);
      }
    }

    return rows.map((r) => {
      const errors: string[] = [];
      const principalBalance = Math.round((Number(r.purePrincipalBalance || 0) + Number(r.capitalizedInterestAmount || 0)) * 100) / 100;

      if (!r.branchID || r.branchID <= 0) {
        errors.push(r.rawBranchHint ? `शाखा '${r.rawBranchHint}' सापडली नाही` : 'शाखा निवडलेली नाही');
      } else if (!isHOUser && defaultBranchId > 0 && Number(r.branchID) !== Number(defaultBranchId)) {
        errors.push('शाखा युजर फक्त आपल्याच शाखेची नोंद इम्पोर्ट करू शकतो');
      }
      if (!r.customerID || r.customerID <= 0) errors.push('कर्जदार खातेदार निवडलेला नाही');
      if (!r.loanRateID || r.loanRateID <= 0) errors.push('कर्ज योजना निवडलेली नाही');
      if (!r.openingDate) errors.push('बाकी दिनांक आवश्यक');
      if (!r.loanDisbursementDate) errors.push('कर्ज वाटप दिनांक आवश्यक');
      if (r.openingDate && effectiveCutoff && r.openingDate > effectiveCutoff) {
        errors.push(`बाकी दिनांक कट-ऑफ (${formatYmdToDmy(effectiveCutoff)}) पेक्षा मोठी`);
      }
      if (r.loanDisbursementDate && effectiveCutoff && r.loanDisbursementDate > effectiveCutoff) {
        errors.push(`वाटप दिनांक कट-ऑफ (${formatYmdToDmy(effectiveCutoff)}) पेक्षा मोठी`);
      }
      if (r.loanDisbursementDate && r.openingDate && r.loanDisbursementDate > r.openingDate) {
        errors.push('वाटप दिनांक बाकी दिनांकापेक्षा मोठी');
      }
      if (r.lastInstallmentPaidDate && effectiveCutoff && r.lastInstallmentPaidDate > effectiveCutoff) {
        errors.push(`शेवटचा हप्ता दि. कट-ऑफ (${formatYmdToDmy(effectiveCutoff)}) पेक्षा मोठी`);
      }
      if (Number(r.sanctionedAmount) <= 0) errors.push('मंजूर रक्कम > 0 आवश्यक');
      if (Number(r.disbursedAmount) <= 0) errors.push('वाटप रक्कम > 0 आवश्यक');
      if (Number(r.disbursedAmount) > Number(r.sanctionedAmount)) errors.push('वाटप रक्कम > मंजूर रक्कम');
      if (Number(r.purePrincipalBalance) < 0 || Number(r.capitalizedInterestAmount) < 0) errors.push('मुद्दल बाकी उणे असू शकत नाही');
      if (Number(r.purePrincipalBalance) > Number(r.disbursedAmount)) errors.push('शुद्ध मुद्दल बाकी > वाटप रक्कम');
      if (Number(r.interestBalance) < 0 || Number(r.overdueInterestBalance) < 0 || Number(r.interestProvisionBalance) < 0) {
        errors.push('व्याज रक्कम उणे असू शकत नाही');
      }
      if (Number(r.interestRate) < 0 || Number(r.interestRate) > 100) errors.push('व्याजदर 0-100% दरम्यान असावा');
      if (Number(r.durationMonths) <= 0 || Number(r.durationMonths) > 600) errors.push('कालावधी (महिने) 1 ते 600 दरम्यान असावा');

      const leg = (r.legacyAccountNumber || '').trim().toLowerCase();
      if (leg) {
        const key = `${r.branchID}|${r.loanRateID}|${leg}`;
        if (existingLegacySet.has(key)) errors.push(`जुना क्र. '${r.legacyAccountNumber}' डेटाबेसमध्ये आधीच आहे`);
        if ((batchLegacyCounts.get(key) || 0) > 1) errors.push(`जुना क्र. '${r.legacyAccountNumber}' शीटमध्ये दुबार आहे`);
      }

      return { ...r, principalBalance, errors, isValid: errors.length === 0 };
    });
  }, [rows, effectiveCutoff, existingLegacySet]);

  const displayedRows = useMemo(
    () => (showOnlyErrors ? validatedRows.filter((r) => !r.isValid) : validatedRows),
    [validatedRows, showOnlyErrors]
  );

  const selectedValidatedRows = useMemo(
    () => validatedRows.filter((r) => selectedRowKeys.has(r.rowKey)),
    [validatedRows, selectedRowKeys]
  );

  const summary = useMemo(() => {
    const validCount = validatedRows.filter((r) => r.isValid).length;
    const errorCount = validatedRows.length - validCount;
    const totalSanctioned = selectedValidatedRows.reduce((s, r) => s + Number(r.sanctionedAmount || 0), 0);
    const totalPurePrincipal = selectedValidatedRows.reduce((s, r) => s + Number(r.purePrincipalBalance || 0), 0);
    const totalCapitalizedInterest = selectedValidatedRows.reduce((s, r) => s + Number(r.capitalizedInterestAmount || 0), 0);
    const totalPrincipal = selectedValidatedRows.reduce((s, r) => s + Number(r.principalBalance || 0), 0);
    const totalInterest = selectedValidatedRows.reduce((s, r) => s + Number(r.interestBalance || 0), 0);
    const totalOverdue = selectedValidatedRows.reduce((s, r) => s + Number(r.overdueInterestBalance || 0), 0);
    const selectedInvalid = selectedValidatedRows.filter((r) => !r.isValid).length;
    const branchMap = new Map<number, { branchId: number; branchName: string; count: number; totalPrincipal: number }>();
    selectedValidatedRows.forEach((r) => {
      if (r.branchID > 0) {
        const cur = branchMap.get(r.branchID) || {
          branchId: r.branchID,
          branchName: getBranchLabel(r.branchID),
          count: 0,
          totalPrincipal: 0
        };
        cur.count += 1;
        cur.totalPrincipal += Number(r.principalBalance || 0);
        branchMap.set(r.branchID, cur);
      }
    });
    const branchBreakdown = Array.from(branchMap.values()).sort((a, b) => a.branchId - b.branchId);
    return { validCount, errorCount, totalSanctioned, totalPurePrincipal, totalCapitalizedInterest, totalPrincipal, totalInterest, totalOverdue, selectedInvalid, branchBreakdown };
  }, [validatedRows, selectedValidatedRows, activeBranches]);

  const updateRow = (rowKey: string, patch: Partial<StagingLoanObRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowKey !== rowKey) return r;
        const next = { ...r, ...patch };
        if (patch.loanDisbursementDate !== undefined || patch.durationMonths !== undefined) {
          if (next.loanDisbursementDate && next.durationMonths > 0) {
            next.maturityDate = addMonthsToYmd(next.loanDisbursementDate, next.durationMonths);
          }
        }
        return next;
      })
    );
  };

  const handleAddEmptyRow = () => {
    const defRate = loanRates.find((r) => r.loanRateID === selectedDefaultRateId) || loanRates[0];
    const key = `loan_ob_manual_${Date.now()}`;
    const dur = defRate?.durationMonths || 12;
    setRows((prev) => [
      ...prev,
      {
        rowKey: key,
        branchID: selectedBranchId || defaultBranchId || 1,
        rawBranchHint: '',
        hasExplicitBranch: false,
        loanRateID: defRate?.loanRateID || 0,
        customerID: 0,
        rawCustomerHint: '',
        legacyAccountNumber: '',
        loanDisbursementDate: effectiveCutoff,
        openingDate: effectiveCutoff,
        firstInstallmentDate: '',
        lastInstallmentPaidDate: '',
        maturityDate: addMonthsToYmd(effectiveCutoff, dur),
        sanctionedAmount: 0,
        disbursedAmount: 0,
        purePrincipalBalance: 0,
        capitalizedInterestAmount: 0,
        interestBalance: 0,
        overdueInterestBalance: 0,
        interestProvisionBalance: 0,
        interestRate: defRate?.interestRate || 12,
        durationMonths: dur,
        installmentAmount: 0,
        installmentFrequency: 'मासिक',
        initialNpaClassification: 'Standard',
        guarantor1CustomerID: 0,
        guarantor2CustomerID: 0,
        securityDetails: '',
        securityValue: 0
      }
    ]);
    setSelectedRowKeys((prev) => new Set(prev).add(key));
  };

  const handleRemoveRow = (rowKey: string) => {
    setRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      next.delete(rowKey);
      return next;
    });
  };

  const handleBulkSave = async () => {
    if (isLocked) {
      setModalError('आरंभिक शिल्लक लॉक (Freeze) केलेली आहे. इम्पोर्ट करता येणार नाही.');
      return;
    }
    if (selectedValidatedRows.length === 0) {
      setModalError('कृपया सेव्ह करण्यासाठी किमान एक ओळ निवडा.');
      return;
    }
    if (summary.selectedInvalid > 0) {
      setModalError(`निवडलेल्या ओळींपैकी ${summary.selectedInvalid} ओळींमध्ये त्रुटी आहेत. कृपया त्या दुरुस्त करा किंवा अनचेक करा.`);
      return;
    }
    if (!isTallyConfirmed) {
      setModalError('कृपया खालील "ताळमेळ तपासला" चेकबॉक्सवर टिक करा.');
      return;
    }

    setSaving(true);
    setModalError('');
    setServerRowErrors([]);
    try {
      const payload = {
        branchID: selectedBranchId || defaultBranchId || 1,
        items: selectedValidatedRows.map((r) => ({
          loanOpeningBalanceID: 0,
          branchID: r.branchID || selectedBranchId || defaultBranchId || 1,
          branchCodeOrName: null,
          customerID: r.customerID,
          loanRateID: r.loanRateID,
          legacyAccountNumber: r.legacyAccountNumber || null,
          openingDate: r.openingDate,
          loanDisbursementDate: r.loanDisbursementDate || r.openingDate,
          firstInstallmentDate: r.firstInstallmentDate || null,
          lastInstallmentPaidDate: r.lastInstallmentPaidDate || null,
          maturityDate: r.maturityDate || null,
          sanctionedAmount: Number(r.sanctionedAmount),
          disbursedAmount: Number(r.disbursedAmount) > 0 ? Number(r.disbursedAmount) : Number(r.sanctionedAmount),
          purePrincipalBalance: Number(r.purePrincipalBalance),
          capitalizedInterestAmount: Number(r.capitalizedInterestAmount) || 0,
          principalBalance: r.principalBalance,
          interestBalance: Number(r.interestBalance) || 0,
          overdueInterestBalance: Number(r.overdueInterestBalance) || 0,
          interestProvisionBalance: Number(r.interestProvisionBalance) || 0,
          interestRate: Number(r.interestRate),
          durationMonths: Number(r.durationMonths),
          noOfInstallments: Number(r.durationMonths),
          installmentAmount: roundRupee(r.installmentAmount),
          installmentFrequency: r.installmentFrequency || 'मासिक',
          initialNpaClassification: r.initialNpaClassification || 'Standard',
          guarantor1CustomerID: r.guarantor1CustomerID > 0 ? r.guarantor1CustomerID : null,
          guarantor2CustomerID: r.guarantor2CustomerID > 0 ? r.guarantor2CustomerID : null,
          securityDetails: r.securityDetails || null,
          securityValue: Number(r.securityValue) || 0
        }))
      };

      const res = await axios.post('/api/LoanAccounts/OpeningBalance/BulkImport', payload);
      const msg =
        res.data?.message ||
        `✅ एकूण ${selectedValidatedRows.length} कर्ज आरंभिक शिल्लक खाती यशस्वीरित्या इम्पोर्ट व GL ताळेबंदाशी सिंक झाली!`;
      setRows([]);
      setSelectedRowKeys(new Set());
      setIsTallyConfirmed(false);
      onImportSuccess(msg);
      onClose();
    } catch (err: any) {
      const data = err?.response?.data;
      setModalError(data?.message || (typeof data === 'string' ? data : 'बल्क इम्पोर्ट सेव्ह करताना त्रुटी आली.'));
      if (Array.isArray(data?.rowErrors)) {
        setServerRowErrors(data.rowErrors);
      }
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const expectedNum = parseCleanNumber(expectedPrincipalStr);
  const hasExpected = expectedPrincipalStr.trim() !== '' && expectedNum > 0;
  const principalDiff = summary.totalPrincipal - expectedNum;
  const isTargetMatched = hasExpected && Math.abs(principalDiff) < 0.01;
  const allDisplayedSelected = displayedRows.length > 0 && displayedRows.every((r) => selectedRowKeys.has(r.rowKey));

  const fmtMoney = (n: number) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="fixed inset-0 bg-[#3B0F0B]/60 z-50 flex items-center justify-center p-2 backdrop-blur-xs">
      <div className="bg-[#FFFBF7] rounded-xl shadow-2xl max-w-[98vw] xl:max-w-[1560px] w-full h-[94vh] flex flex-col overflow-hidden border border-amber-300">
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
                कर्ज आरंभिक शिल्लक — एक्सेल बल्क इम्पोर्ट, तारीख रूपांतरण व GL ताळमेळ
              </h2>
              <p className="text-[10px] text-[#7A5243] font-medium">
                कट-ऑफ दिनांक: <strong className="font-mono text-[#7C2418]">{formatYmdToDmy(effectiveCutoff)}</strong> • DD/MM/YYYY, YYYY-MM-DD व Excel Date Serial सर्व फॉरमॅट सपोर्ट
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => downloadLoanObSampleExcel(loanRates, branches, customers, effectiveCutoff, selectedBranchId || defaultBranchId)}
              className="px-2.5 py-1 rounded bg-white hover:bg-amber-50 text-[#7C2418] border border-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer shadow-2xs"
            >
              <Download className="w-3.5 h-3.5" />
              <span>नमुना एक्सेल डाउनलोड</span>
            </button>
            <button
              type="button"
              disabled={isLocked}
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shadow-xs disabled:opacity-45"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>एक्सेल फाईल निवडा</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-amber-100 text-[#7C2418] cursor-pointer"
              title="बंद करा"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Defaults & Target GL Tally Bar */}
        <div className="px-3.5 py-2 bg-white border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-2 shrink-0 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            {isHOUser && activeBranches.length > 0 ? (
              <div className="flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5 text-[#7C2418]" />
                <span className="font-bold text-slate-600">डीफॉल्ट शाखा:</span>
                <select
                  value={selectedBranchId}
                  onChange={(e) => {
                    const nextBId = Number(e.target.value);
                    setSelectedBranchId(nextBId);
                    setRows((prev) => prev.map((r) => (r.hasExplicitBranch ? r : { ...r, branchID: nextBId })));
                  }}
                  className="h-7 border border-amber-300 rounded px-2 text-[11px] font-semibold bg-amber-50/40 text-slate-800"
                >
                  {activeBranches.map((b: any) => (
                    <option key={b.branchID} value={b.branchID}>
                      {b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 h-7 px-2 rounded bg-amber-50 border border-amber-300 text-[#5A1A14] font-bold">
                <Building2 className="w-3.5 h-3.5" />
                <span>शाखा: {getBranchLabel(selectedBranchId || defaultBranchId)}</span>
              </span>
            )}

            <div className="flex items-center gap-1">
              <span className="font-bold text-slate-600">डीफॉल्ट कर्ज योजना:</span>
              <select
                value={selectedDefaultRateId}
                onChange={(e) => setSelectedDefaultRateId(Number(e.target.value))}
                className="h-7 border border-amber-300 rounded px-2 text-[11px] font-semibold bg-amber-50/40 text-slate-800 max-w-[230px]"
              >
                {loanRates.map((r) => (
                  <option key={r.loanRateID} value={r.loanRateID}>
                    {r.loanCode} - {r.shortName || r.loanType} ({r.interestRate || 12}%)
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={isLocked}
              onClick={handleAddEmptyRow}
              className="h-7 px-2 rounded bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 font-bold flex items-center gap-1 cursor-pointer disabled:opacity-45"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>ओळ जोडा</span>
            </button>

            {uploadedFileName && (
              <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold text-[10.5px]">
                📄 {uploadedFileName}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-2 py-0.5">
              <span className="text-[10.5px] font-bold text-slate-600">ताळेबंद मुद्दल टार्गेट ₹:</span>
              <input
                type="text"
                value={expectedPrincipalStr}
                onChange={(e) => setExpectedPrincipalStr(e.target.value)}
                placeholder="ऐच्छिक Tally"
                className="w-24 text-right font-mono font-bold text-[11px] bg-white border border-slate-300 rounded px-1.5 py-0.5 focus:outline-none focus:border-primary"
              />
              {hasExpected && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold font-mono ${
                    isTargetMatched ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {isTargetMatched ? '✅ जुळले' : `फरक: ₹${fmtMoney(principalDiff)}`}
                </span>
              )}
            </div>

            {summary.errorCount > 0 && (
              <label className="flex items-center gap-1 px-2 py-1 rounded bg-rose-50 border border-rose-300 text-rose-800 font-bold cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showOnlyErrors}
                  onChange={(e) => setShowOnlyErrors(e.target.checked)}
                  className="accent-rose-600"
                />
                <span>फक्त त्रुटी ({summary.errorCount})</span>
              </label>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        {rows.length > 0 && (
          <div className="px-3.5 py-1.5 bg-amber-50/70 border-b border-amber-200 flex flex-wrap items-center gap-3 text-[11px] shrink-0">
            <span className="font-bold text-slate-700">
              एकूण ओळी: <b className="font-mono text-slate-950">{rows.length}</b>
            </span>
            <span className="font-bold text-emerald-700">
              वैध: <b className="font-mono">{summary.validCount}</b>
            </span>
            <span className={`font-bold ${summary.errorCount > 0 ? 'text-rose-700' : 'text-slate-500'}`}>
              त्रुटी: <b className="font-mono">{summary.errorCount}</b>
            </span>
            <span className="text-slate-300">|</span>
            <span className="font-bold text-slate-700">
              निवडलेले मंजूर: <b className="font-mono text-slate-900">₹ {fmtMoney(summary.totalSanctioned)}</b>
            </span>
            <span className="font-bold text-slate-700">
              शुद्ध मुद्दल: <b className="font-mono text-slate-900">₹ {fmtMoney(summary.totalPurePrincipal)}</b>
            </span>
            <span className="font-bold text-amber-800">
              मुद्दलात व्याज: <b className="font-mono">₹ {fmtMoney(summary.totalCapitalizedInterest)}</b>
            </span>
            <span className="font-bold text-[#7C2418]">
              एकूण मुद्दल बाकी (SL): <b className="font-mono">₹ {fmtMoney(summary.totalPrincipal)}</b>
            </span>
            <span className="font-bold text-amber-900">
              एकूण चालू व्याज: <b className="font-mono">₹ {fmtMoney(summary.totalInterest)}</b>
            </span>
            {summary.totalOverdue > 0 && (
              <span className="font-bold text-rose-800">
                थकीत व्याज: <b className="font-mono">₹ {fmtMoney(summary.totalOverdue)}</b>
              </span>
            )}
            {summary.branchBreakdown.length > 0 && (
              <>
                <span className="text-slate-300">|</span>
                <div className="flex flex-wrap items-center gap-1">
                  {summary.branchBreakdown.map((bb) => (
                    <span
                      key={`loan-imp-bb-${bb.branchId}`}
                      className="px-2 py-0.5 rounded bg-sky-50 border border-sky-300 text-sky-900 font-bold text-[10.5px]"
                    >
                      🏢 {bb.branchName}: {bb.count} खाती (₹{fmtMoney(bb.totalPrincipal)})
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Alerts */}
        {modalError && (
          <div className="mx-3.5 mt-2 p-2 rounded bg-rose-50 border border-rose-300 text-rose-900 text-xs shrink-0 space-y-1">
            <div className="flex items-center justify-between gap-2 font-bold">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{modalError}</span>
              </span>
              <button type="button" onClick={() => setModalError('')} className="cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {serverRowErrors.length > 0 && (
              <div className="max-h-24 overflow-y-auto pl-5 text-[11px] space-y-0.5">
                {serverRowErrors.slice(0, 15).map((re, i) => (
                  <div key={i}>
                    • ओळ #{re.rowNumber} {re.legacyAccountNumber ? `(${re.legacyAccountNumber})` : ''}: {re.error}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Main Editable Staging Grid */}
        <div className="flex-1 overflow-auto p-3 min-h-0">
          {rows.length === 0 ? (
            <div className="h-full border-2 border-dashed border-amber-300 rounded-xl bg-white/80 flex flex-col items-center justify-center text-center p-8 space-y-3">
              <FileSpreadsheet className="w-12 h-12 text-[#B44814] opacity-80" />
              <div className="space-y-1">
                <h3 className="text-sm font-extrabold text-[#4A1410]">
                  एक्सेल फाईल अपलोड करा किंवा नमुना एक्सेल डाउनलोड करा
                </h3>
                <p className="text-xs text-[#7A5243] max-w-xl">
                  १) &ldquo;नमुना एक्सेल डाउनलोड&rdquo; करून शीट १ मध्ये कर्ज खात्यांचा डेटा व तारखा (`DD/MM/YYYY`) भरा.
                  <br />
                  २) &ldquo;एक्सेल फाईल निवडा&rdquo; वर क्लिक करा — सर्व ओळी येथे तपासणी, दुरुस्ती व GL ताळमेळासाठी दिसतील.
                </p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => downloadLoanObSampleExcel(loanRates, branches, customers, effectiveCutoff, selectedBranchId || defaultBranchId)}
                  className="px-3.5 py-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>नमुना एक्सेल डाउनलोड करा</span>
                </button>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-45"
                >
                  <Upload className="w-4 h-4" />
                  <span>एक्सेल फाईल अपलोड करा</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="border border-amber-200 rounded-lg bg-white overflow-x-auto shadow-2xs">
              <table className="w-full text-[10.5px] text-left border-collapse whitespace-nowrap">
                <thead className="bg-[#5A1A14] text-amber-50 font-bold sticky top-0 z-20">
                  <tr>
                    <th className="py-1.5 px-2 text-center">
                      <input
                        type="checkbox"
                        checked={allDisplayedSelected}
                        onChange={(e) => {
                          const next = new Set(selectedRowKeys);
                          displayedRows.forEach((r) => {
                            if (e.target.checked) next.add(r.rowKey);
                            else next.delete(r.rowKey);
                          });
                          setSelectedRowKeys(next);
                        }}
                        className="accent-amber-400 cursor-pointer"
                      />
                    </th>
                    <th className="py-1.5 px-1.5 text-center">#</th>
                    <th className="py-1.5 px-2 text-center">स्थिती</th>
                    <th className="py-1.5 px-2 min-w-[155px]">शाखा *</th>
                    <th className="py-1.5 px-2">जुना कर्ज क्र.</th>
                    <th className="py-1.5 px-2 min-w-[230px]">कर्जदार खातेदार *</th>
                    <th className="py-1.5 px-2 min-w-[160px]">कर्ज योजना *</th>
                    <th className="py-1.5 px-2">वाटप दिनांक *</th>
                    <th className="py-1.5 px-2">बाकी दिनांक *</th>
                    <th className="py-1.5 px-2">पहिला हप्ता दि.</th>
                    <th className="py-1.5 px-2">अंतिम मुदत दि.</th>
                    <th className="py-1.5 px-2 text-right">मंजूर ₹ *</th>
                    <th className="py-1.5 px-2 text-right">वाटप ₹ *</th>
                    <th className="py-1.5 px-2 text-right">शुद्ध मुद्दल ₹ *</th>
                    <th className="py-1.5 px-2 text-right">मुद्दलात समाविष्ट व्याज ₹</th>
                    <th className="py-1.5 px-2 text-right">एकूण मुद्दल बाकी ₹</th>
                    <th className="py-1.5 px-2 text-right">चालू व्याज ₹</th>
                    <th className="py-1.5 px-2 text-right">थकीत व्याज ₹</th>
                    <th className="py-1.5 px-2 text-center">दर %</th>
                    <th className="py-1.5 px-2 text-center">महिने</th>
                    <th className="py-1.5 px-2 text-right">हप्ता ₹</th>
                    <th className="py-1.5 px-2">NPA</th>
                    <th className="py-1.5 px-1.5 text-center">काढा</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {displayedRows.map((row, idx) => (
                    <tr
                      key={row.rowKey}
                      className={!row.isValid ? 'bg-rose-50/70' : idx % 2 === 0 ? 'bg-white' : 'bg-[#FFFBF7]'}
                    >
                      <td className="py-1 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={selectedRowKeys.has(row.rowKey)}
                          onChange={(e) => {
                            const next = new Set(selectedRowKeys);
                            if (e.target.checked) next.add(row.rowKey);
                            else next.delete(row.rowKey);
                            setSelectedRowKeys(next);
                          }}
                          className="accent-[#7C2418] cursor-pointer"
                        />
                      </td>
                      <td className="py-1 px-1.5 text-center font-mono text-slate-500">{idx + 1}</td>
                      <td className="py-1 px-2 text-center">
                        {row.isValid ? (
                          <span className="inline-flex items-center gap-0.5 text-emerald-700 font-bold" title="वैध नोंद">
                            <CheckCircle className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-0.5 text-rose-700 font-bold cursor-help"
                            title={row.errors.join('\n')}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span className="text-[9.5px]">{row.errors.length}</span>
                          </span>
                        )}
                      </td>
                      <td className="py-1 px-1.5 min-w-[155px]">
                        {isHOUser ? (
                          <select
                            value={row.branchID || 0}
                            onChange={(e) =>
                              updateRow(row.rowKey, {
                                branchID: Number(e.target.value),
                                hasExplicitBranch: true,
                                rawBranchHint: ''
                              })
                            }
                            className={`h-6 w-full border rounded px-1 text-[10.5px] font-semibold ${
                              !row.branchID ? 'border-rose-400 bg-rose-50 text-rose-900' : 'border-slate-300 bg-white'
                            }`}
                          >
                            <option value={0}>-- शाखा निवडा --</option>
                            {activeBranches.map((b: any) => (
                              <option key={`row-b-${b.branchID}`} value={b.branchID}>
                                {b.branchCode ? `${b.branchCode} - ${b.branchName}` : b.branchName}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 font-semibold text-slate-800">
                            {row.branchID > 0 ? getBranchLabel(row.branchID) : (row.rawBranchHint || '-')}
                          </span>
                        )}
                        {!row.branchID && row.rawBranchHint && (
                          <div className="text-[9px] text-rose-700 truncate max-w-[150px]" title={row.rawBranchHint}>
                            Excel: {row.rawBranchHint}
                          </div>
                        )}
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="text"
                          value={row.legacyAccountNumber}
                          onChange={(e) => updateRow(row.rowKey, { legacyAccountNumber: e.target.value })}
                          className="w-24 h-6 px-1.5 border border-slate-300 rounded font-mono text-[10.5px]"
                        />
                      </td>
                      <td className="py-1 px-1.5 min-w-[230px]">
                        <CustomerSearchSelect
                          customers={customers}
                          value={row.customerID || ''}
                          onChange={(val) => updateRow(row.rowKey, { customerID: Number(val) || 0 })}
                          controlHeight={26}
                          placeholder={row.rawCustomerHint ? `शोधा: ${row.rawCustomerHint}` : 'खातेदार निवडा'}
                        />
                        {!row.customerID && row.rawCustomerHint && (
                          <div className="text-[9px] text-rose-700 truncate max-w-[220px]" title={row.rawCustomerHint}>
                            Excel: {row.rawCustomerHint}
                          </div>
                        )}
                      </td>
                      <td className="py-1 px-1.5">
                        <select
                          value={row.loanRateID}
                          onChange={(e) => updateRow(row.rowKey, { loanRateID: Number(e.target.value) })}
                          className="h-6 border border-slate-300 rounded px-1 text-[10.5px] max-w-[165px]"
                        >
                          <option value={0}>-- योजना निवडा --</option>
                          {loanRates.map((r) => (
                            <option key={r.loanRateID} value={r.loanRateID}>
                              {r.loanCode} - {r.shortName || r.loanType}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="date"
                          value={row.loanDisbursementDate}
                          onChange={(e) => updateRow(row.rowKey, { loanDisbursementDate: e.target.value })}
                          className="h-6 px-1 border border-slate-300 rounded font-mono text-[10.5px]"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="date"
                          value={row.openingDate}
                          onChange={(e) => updateRow(row.rowKey, { openingDate: e.target.value })}
                          className="h-6 px-1 border border-slate-300 rounded font-mono text-[10.5px]"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="date"
                          value={row.firstInstallmentDate}
                          onChange={(e) => updateRow(row.rowKey, { firstInstallmentDate: e.target.value })}
                          className="h-6 px-1 border border-slate-300 rounded font-mono text-[10.5px]"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="date"
                          value={row.maturityDate}
                          onChange={(e) => updateRow(row.rowKey, { maturityDate: e.target.value })}
                          className="h-6 px-1 border border-slate-300 rounded font-mono text-[10.5px]"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="number"
                          value={row.sanctionedAmount}
                          onChange={(e) => updateRow(row.rowKey, { sanctionedAmount: parseFloat(e.target.value) || 0 })}
                          className="w-24 h-6 px-1.5 border border-slate-300 rounded text-right font-mono"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="number"
                          value={row.disbursedAmount}
                          onChange={(e) => updateRow(row.rowKey, { disbursedAmount: parseFloat(e.target.value) || 0 })}
                          className="w-24 h-6 px-1.5 border border-slate-300 rounded text-right font-mono"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={row.purePrincipalBalance}
                          onChange={(e) => updateRow(row.rowKey, { purePrincipalBalance: parseFloat(e.target.value) || 0 })}
                          title={
                            Number(row.purePrincipalBalance) > Number(row.disbursedAmount)
                              ? "शुद्ध मुद्दल बाकी वाटप रकमेपेक्षा जास्त आहे — अतिरिक्त व्याज रक्कम 'मुद्दलात समाविष्ट व्याज' कॉलममध्ये टाका"
                              : undefined
                          }
                          className={`w-24 h-6 px-1.5 border rounded text-right font-mono font-bold ${
                            Number(row.purePrincipalBalance) > Number(row.disbursedAmount)
                              ? 'border-rose-400 bg-rose-50 text-rose-800'
                              : 'border-slate-300 text-[#7C2418]'
                          }`}
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={row.capitalizedInterestAmount}
                          onChange={(e) => updateRow(row.rowKey, { capitalizedInterestAmount: parseFloat(e.target.value) || 0 })}
                          className="w-24 h-6 px-1.5 border border-slate-300 rounded text-right font-mono text-amber-900"
                        />
                      </td>
                      <td className="py-1 px-2 text-right">
                        <span
                          className="inline-block min-w-[88px] px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 font-mono font-bold text-[#7C2418]"
                          title="शुद्ध मुद्दल + मुद्दलात समाविष्ट व्याज = एकूण मुद्दल बाकी"
                        >
                          {fmtMoney(row.principalBalance)}
                        </span>
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="number"
                          value={row.interestBalance}
                          onChange={(e) => updateRow(row.rowKey, { interestBalance: parseFloat(e.target.value) || 0 })}
                          className="w-20 h-6 px-1.5 border border-slate-300 rounded text-right font-mono"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="number"
                          value={row.overdueInterestBalance}
                          onChange={(e) => updateRow(row.rowKey, { overdueInterestBalance: parseFloat(e.target.value) || 0 })}
                          className="w-20 h-6 px-1.5 border border-slate-300 rounded text-right font-mono"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="number"
                          step="0.25"
                          value={row.interestRate}
                          onChange={(e) => updateRow(row.rowKey, { interestRate: parseFloat(e.target.value) || 0 })}
                          className="w-14 h-6 px-1 border border-slate-300 rounded text-center font-mono"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="number"
                          value={row.durationMonths}
                          onChange={(e) => updateRow(row.rowKey, { durationMonths: parseInt(e.target.value, 10) || 0 })}
                          className="w-14 h-6 px-1 border border-slate-300 rounded text-center font-mono"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={row.installmentAmount}
                          onChange={(e) => updateRow(row.rowKey, { installmentAmount: parseFloat(e.target.value) || 0 })}
                          onBlur={(e) => updateRow(row.rowKey, { installmentAmount: roundRupee(parseFloat(e.target.value) || 0) })}
                          className="w-20 h-6 px-1.5 border border-slate-300 rounded text-right font-mono"
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <select
                          value={row.initialNpaClassification}
                          onChange={(e) => updateRow(row.rowKey, { initialNpaClassification: e.target.value })}
                          className="h-6 border border-slate-300 rounded px-1 text-[10px]"
                        >
                          <option value="Standard">Standard</option>
                          <option value="Sub-Standard">Sub-Standard</option>
                          <option value="Doubtful">Doubtful</option>
                          <option value="Loss">Loss</option>
                        </select>
                      </td>
                      <td className="py-1 px-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(row.rowKey)}
                          className="p-1 text-rose-600 hover:bg-rose-100 rounded cursor-pointer"
                          title="ओळ काढा"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer Action Bar */}
        <div className="px-3.5 py-2.5 bg-white border-t border-amber-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <label className="flex items-center gap-2 text-xs font-bold text-[#4A1410] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isTallyConfirmed}
              onChange={(e) => setIsTallyConfirmed(e.target.checked)}
              disabled={rows.length === 0 || summary.selectedInvalid > 0}
              className="w-4 h-4 accent-[#7C2418] cursor-pointer"
            />
            <CheckSquare className="w-4 h-4 text-emerald-700" />
            <span>
              मी सर्व {selectedValidatedRows.length} निवडलेल्या कर्ज खात्यांच्या तारखा, रकमा व एकूण मुद्दल (₹ {fmtMoney(summary.totalPrincipal)}) ताळमेळ तपासला आहे.
            </span>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              रद्द करा
            </button>
            <button
              type="button"
              disabled={saving || isLocked || selectedValidatedRows.length === 0 || summary.selectedInvalid > 0 || !isTallyConfirmed}
              onClick={handleBulkSave}
              className="px-4 py-1.5 rounded-lg text-white text-xs font-bold flex items-center gap-1.5 shadow-sm hover:brightness-105 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              style={{ background: 'linear-gradient(135deg, #15803D 0%, #0F766E 100%)' }}
            >
              {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>
                {saving
                  ? 'बल्क इम्पोर्ट सेव्ह होत आहे...'
                  : `सर्व ${selectedValidatedRows.length} खाती सेव्ह व GL सिंक करा`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
