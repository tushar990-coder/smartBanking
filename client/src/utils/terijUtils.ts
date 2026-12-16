import * as XLSX from 'xlsx';
import { formatDisplayDate } from '../components/common/CbsReportLayout';

export interface ReportNode {
  id: number;
  name: string;
  code?: string;
  displayOrder?: number;
  groupDisplayOrder?: number;
  nature?: string;
  isGroup: boolean;
  openingBalance: number;
  openingType: string;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  closingType: string;
  children: ReportNode[];
}

export interface ExcludedOpeningLedger {
  ledgerID: number;
  ledgerCode: string;
  ledgerName: string;
  groupName: string;
  rootNature: string;
  openingBalance: number;
  openingBalanceType: string;
}

export interface TrialBalanceFullResponse {
  nodes: ReportNode[];
  financialYearCode?: string | null;
  isOpeningBalanceLocked: boolean;
  openingBalanceLockedOn?: string | null;
  pendingVouchersCount: number;
  pendingVouchersAmount: number;
  incomeExpenseOpeningLedgers: ExcludedOpeningLedger[];
  incomeExpenseOpeningNetDifference: number;
}

export interface NodeTotals {
  opDr: number;
  opCr: number;
  transDr: number;
  transCr: number;
  clDr: number;
  clCr: number;
}

export interface TerijSectionRow {
  id: number;
  code: string;
  name: string;
  nature: string;
  signedOpening: number;
  debit: number;
  credit: number;
  signedClosing: number;
  openingType: string;
  closingType: string;
}

export interface TerijGroupTotals {
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

export interface TerijFullTally {
  totalLedgerCount: number;
  sec1: TerijGroupTotals;
  sec2: TerijGroupTotals;
  grandDebit: number;
  grandCredit: number;
  openingDifference: number;
  transactionDifference: number;
  closingDifference: number;
  isOpeningBalanced: boolean;
  isTransactionBalanced: boolean;
  isClosingBalanced: boolean;
  isBalanced: boolean;
}

export interface TerijComputedResult {
  flatList: ReportNode[];
  liabilityRows: TerijSectionRow[];
  incomeRows: TerijSectionRow[];
  assetRows: TerijSectionRow[];
  expenseRows: TerijSectionRow[];
  section1Rows: TerijSectionRow[];
  section2Rows: TerijSectionRow[];
  liabilityTotals: TerijGroupTotals;
  incomeTotals: TerijGroupTotals;
  assetTotals: TerijGroupTotals;
  expenseTotals: TerijGroupTotals;
  sec1Totals: TerijGroupTotals;
  sec2Totals: TerijGroupTotals;
  visibleGrandDebit: number;
  visibleGrandCredit: number;
  grossTotals: {
    openingDr: number;
    openingCr: number;
    transDr: number;
    transCr: number;
    closingDr: number;
    closingCr: number;
  };
  fullTally: TerijFullTally;
  isSubsetFiltered: boolean;
}

export type CanonicalNature = 'Liabilities' | 'Assets' | 'Income' | 'Expenses' | '';
export type TerijFilterMode = 'active' | 'transactionsOnly' | 'all';

export const toMarathiDigits = (val: string | number | null | undefined): string => {
  if (val === null || val === undefined) return '';
  const str = String(val);
  const marathiDigits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
  return str.replace(/[0-9]/g, (d) => marathiDigits[parseInt(d, 10)]);
};

export const fmtCurrency = (n: number | null | undefined, isMarathi: boolean = false): string => {
  const num = Number(n ?? 0);
  const absFormatted = Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const signedStr = num < -0.004 ? `-${absFormatted}` : absFormatted;
  return isMarathi ? toMarathiDigits(signedStr) : signedStr;
};

export const fmtTerijAmount = (n: number | null | undefined, isMarathi: boolean = false): string => {
  return fmtCurrency(n, isMarathi);
};

export const clampBusinessDateToFy = (
  startIso: string,
  endIso: string,
  businessDateStr?: string | null
): string => {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const safeEndIso = endIso > todayIso ? todayIso : endIso;
  const candidate = (businessDateStr ? businessDateStr.split('T')[0] : todayIso) || safeEndIso;
  if (candidate < startIso) return startIso;
  if (candidate > safeEndIso) return safeEndIso;
  return candidate;
};

export const compareLedgerCode = (aCode: string, bCode: string, aName: string, bName: string): number => {
  const cmp = (aCode || '').localeCompare(bCode || '', undefined, {
    numeric: true,
    sensitivity: 'base'
  });
  if (cmp !== 0) return cmp;
  return (aName || '').localeCompare(bName || '', 'mr');
};

export const normalizeNatureStr = (raw?: string | null): CanonicalNature => {
  if (!raw) return '';
  const s = raw.trim().toLowerCase();
  if (!s) return '';
  if (s.startsWith('liab') || s.includes('देयता') || s.includes('भांडवल') || s.includes('देणी')) {
    return 'Liabilities';
  }
  if (
    s.startsWith('asset') ||
    s.includes('मालमत्ता') ||
    s.includes('येणी') ||
    s.includes('संपत्ती') ||
    s.includes('जिंदगी')
  ) {
    return 'Assets';
  }
  if (s.startsWith('inc') || s.includes('उत्पन्न') || s.includes('जमा')) {
    return 'Income';
  }
  if (s.startsWith('exp') || s.includes('खर्च') || s.includes('नावे')) {
    return 'Expenses';
  }
  return '';
};

export const inferNatureFromName = (name?: string | null): CanonicalNature => {
  if (!name) return '';
  const s = name.trim().toLowerCase();
  if (!s) return '';

  // 1. Specific disambiguated compound phrases FIRST (prevents 'कर्ज वसुली खर्च' or 'ठेव जाहिरात खर्च' misclassifying)
  if (s.includes('येणे व्याज') || s.includes('व्याज येणे') || s.includes('receivable')) return 'Assets';
  if (s.includes('देणे व्याज') || s.includes('व्याज देणे') || s.includes('payable')) return 'Liabilities';
  if (
    s.includes('दिलेले व्याज') ||
    s.includes('व्याज खर्च') ||
    s.includes('ठेव व्याज खर्च') ||
    s.includes('तरतूद खर्च') ||
    s.includes('कमिशन खर्च') ||
    s.includes('खर्च') ||
    s.includes('पगार') ||
    s.includes('भत्ते') ||
    s.includes('भाडे') ||
    s.includes('स्टेशनरी') ||
    s.includes('छपाई') ||
    s.includes('प्रवास') ||
    s.includes('ऑडीट') ||
    s.includes('घसारा') ||
    s.includes('झीज') ||
    s.includes('interest paid') ||
    s.includes('expens')
  ) {
    return 'Expenses';
  }
  if (
    s.includes('मिळालेले व्याज') ||
    s.includes('व्याज जमा') ||
    s.includes('दंड व्याज') ||
    s.includes('उत्पन्न') ||
    s.includes('प्रवेश फी') ||
    s.includes('अर्ज फी') ||
    s.includes('अर्ज विक्री') ||
    s.includes('नोटीस फी') ||
    s.includes('interest received') ||
    s.includes('income')
  ) {
    return 'Income';
  }
  if (s.includes('घेतलेली कर्जे') || s.includes('बँक ओव्हरड्राफ्ट') || s.includes('borrowing')) {
    return 'Liabilities';
  }

  // 2. Reserve / Fund / Capital / Deposit (Liabilities)
  if (
    s.includes('भागभांडवल') ||
    s.includes('भाग भांडवल') ||
    s.includes('सभासद भाग') ||
    s.includes('नाममात्र सभासद') ||
    s.includes('राखीव') ||
    s.includes('निधी') ||
    s.includes('फंड') ||
    s.includes('ठेवी') ||
    s.includes('ठेव') ||
    s.includes('पिग्मी') ||
    s.includes('दामदुप्पट') ||
    s.includes('देयता') ||
    s.includes('भांडवल') ||
    s.includes('इतर देणी') ||
    s.includes('देणी') ||
    s.includes('देणे') ||
    s.includes('तरतूद') ||
    s.includes('शाखा एडजस्टमेंट') ||
    s.includes('लाभांश') ||
    s.includes('share capital') ||
    s.includes('reserve') ||
    s.includes('deposit') ||
    s.includes('liabilit')
  ) {
    return 'Liabilities';
  }

  // 3. Cash / Bank / Investments / Loans / Fixed Assets / Receivables (Assets)
  if (
    s.includes('रोख शिल्लक') ||
    s.includes('हातावरील रोख') ||
    s.includes('हातातील रोख') ||
    s.includes('हाता रोख') ||
    s.includes('cash') ||
    s.includes('बँक शिल्लक') ||
    s.includes('बँक खाती') ||
    s.includes('बँक चालू') ||
    s.includes('बँक बचत') ||
    s.includes('गुंतवणुका') ||
    s.includes('गुंतवणूक') ||
    s.includes('investment') ||
    s.includes('सभासद कर्जे') ||
    s.includes('दिलेली कर्जे') ||
    s.includes('कर्ज येणे') ||
    s.includes('सोनेतारण') ||
    s.includes('तारण कर्ज') ||
    s.includes('विनातारण') ||
    s.includes('पगारदार कर्ज') ||
    s.includes('वाहन कर्ज') ||
    s.includes('कर्जे') ||
    s.includes('कर्ज') ||
    s.includes('जमीन') ||
    s.includes('इमारत') ||
    s.includes('डेडस्टॉक') ||
    s.includes('फर्निचर') ||
    s.includes('संगणक') ||
    s.includes('मालमत्ता') ||
    s.includes('संपत्ती') ||
    s.includes('जिंदगी') ||
    s.includes('अँडव्हांस') ||
    s.includes('अनामत येणे') ||
    s.includes('इतर येणी') ||
    s.includes('येणी') ||
    s.includes('येणे') ||
    s.includes('मुद्रांक') ||
    s.includes('asset')
  ) {
    return 'Assets';
  }

  if (s.includes('कमिशन') || s.includes('जमा')) {
    return 'Income';
  }

  return '';
};

export const resolveGroupNatureFromDb = (groupId: number, allGroups: any[]): CanonicalNature => {
  if (!allGroups || allGroups.length === 0) return '';
  let current = allGroups.find((g: any) => (g.groupID ?? g.GroupID) === groupId);
  let guard = 0;
  while (current && guard++ < 25) {
    const rawNat = current.natureOfGroup ?? current.NatureOfGroup ?? '';
    const norm = normalizeNatureStr(rawNat);
    if (norm) return norm;

    const parentId = current.parentGroupID ?? current.ParentGroupID;
    if (parentId) {
      current = allGroups.find((g: any) => (g.groupID ?? g.GroupID) === parentId);
    } else {
      const byName = inferNatureFromName(current.groupName ?? current.GroupName);
      if (byName) return byName;
      break;
    }
  }
  return '';
};

export const enrichTreeWithNature = (
  nodes: ReportNode[],
  allGroups: any[] = [],
  inheritedNature: CanonicalNature = ''
): ReportNode[] => {
  return (nodes || []).map((node) => {
    let resolved: CanonicalNature = normalizeNatureStr(node.nature);
    if (!resolved && node.isGroup && allGroups.length > 0) {
      resolved = resolveGroupNatureFromDb(node.id, allGroups);
    }
    if (!resolved && inheritedNature) {
      resolved = inheritedNature;
    }
    if (!resolved) {
      resolved = inferNatureFromName(node.name);
    }

    const enrichedChildren =
      node.children && node.children.length > 0
        ? enrichTreeWithNature(node.children, allGroups, resolved)
        : [];

    if (!resolved && enrichedChildren.length > 0) {
      const childWithNat = enrichedChildren.find((c) => Boolean(c.nature));
      if (childWithNat?.nature) {
        resolved = normalizeNatureStr(childWithNat.nature);
      }
    }

    return {
      ...node,
      nature: resolved,
      children: enrichedChildren
    };
  });
};

export const getNodeTotals = (node: ReportNode): NodeTotals => {
  if (!node.isGroup) {
    return {
      opDr: node.openingType === 'Dr' ? Number(node.openingBalance || 0) : 0,
      opCr: node.openingType === 'Cr' ? Number(node.openingBalance || 0) : 0,
      transDr: Number(node.totalDebit || 0),
      transCr: Number(node.totalCredit || 0),
      clDr: node.closingType === 'Dr' ? Number(node.closingBalance || 0) : 0,
      clCr: node.closingType === 'Cr' ? Number(node.closingBalance || 0) : 0
    };
  }

  const totals: NodeTotals = { opDr: 0, opCr: 0, transDr: 0, transCr: 0, clDr: 0, clCr: 0 };
  if (node.children && node.children.length > 0) {
    for (const child of node.children) {
      const childTotals = getNodeTotals(child);
      totals.opDr += childTotals.opDr;
      totals.opCr += childTotals.opCr;
      totals.transDr += childTotals.transDr;
      totals.transCr += childTotals.transCr;
      totals.clDr += childTotals.clDr;
      totals.clCr += childTotals.clCr;
    }
  }
  return totals;
};

const flattenAllLeafLedgers = (nodes: ReportNode[], inheritedNature: string = ''): ReportNode[] => {
  const result: ReportNode[] = [];
  for (const node of nodes) {
    const currentNature = node.nature || inheritedNature || '';
    if (!node.isGroup) {
      result.push({ ...node, nature: currentNature });
    }
    if (node.children && node.children.length > 0) {
      result.push(...flattenAllLeafLedgers(node.children, currentNature));
    }
  }
  return result;
};

const classifyLeaves = (leaves: ReportNode[]) => {
  const liabilityRows: TerijSectionRow[] = [];
  const incomeRows: TerijSectionRow[] = [];
  const assetRows: TerijSectionRow[] = [];
  const expenseRows: TerijSectionRow[] = [];

  for (const node of leaves) {
    const nat = (node.nature || '').trim();
    const opDr = node.openingType === 'Dr' ? Number(node.openingBalance || 0) : 0;
    const opCr = node.openingType === 'Cr' ? Number(node.openingBalance || 0) : 0;
    const dr = Number(node.totalDebit || 0);
    const cr = Number(node.totalCredit || 0);

    const isLiabilitySide =
      nat === 'Liabilities' ||
      nat === 'Income' ||
      (!nat && (node.closingType === 'Cr' || (node.closingBalance === 0 && node.openingType === 'Cr')));

    if (isLiabilitySide) {
      const signedOp = opCr - opDr;
      const signedCl = signedOp - dr + cr;
      const row: TerijSectionRow = {
        id: node.id,
        code: String(node.code || node.id),
        name: node.name,
        nature: nat || 'Liabilities',
        signedOpening: signedOp,
        debit: dr,
        credit: cr,
        signedClosing: signedCl,
        openingType: node.openingType || '',
        closingType: node.closingType || ''
      };
      if (nat === 'Income') incomeRows.push(row);
      else liabilityRows.push(row);
    } else {
      const signedOp = opDr - opCr;
      const signedCl = signedOp + dr - cr;
      const row: TerijSectionRow = {
        id: node.id,
        code: String(node.code || node.id),
        name: node.name,
        nature: nat || 'Assets',
        signedOpening: signedOp,
        debit: dr,
        credit: cr,
        signedClosing: signedCl,
        openingType: node.openingType || '',
        closingType: node.closingType || ''
      };
      if (nat === 'Expenses') expenseRows.push(row);
      else assetRows.push(row);
    }
  }

  liabilityRows.sort((a, b) => compareLedgerCode(a.code, b.code, a.name, b.name));
  incomeRows.sort((a, b) => compareLedgerCode(a.code, b.code, a.name, b.name));
  assetRows.sort((a, b) => {
    const aIsCash = a.name.includes('रोख शिल्लक') || a.name.toLowerCase().includes('cash in hand') ? 0 : 1;
    const bIsCash = b.name.includes('रोख शिल्लक') || b.name.toLowerCase().includes('cash in hand') ? 0 : 1;
    if (aIsCash !== bIsCash) return aIsCash - bIsCash;
    return compareLedgerCode(a.code, b.code, a.name, b.name);
  });
  expenseRows.sort((a, b) => compareLedgerCode(a.code, b.code, a.name, b.name));

  return { liabilityRows, incomeRows, assetRows, expenseRows };
};

const sumSectionRows = (rows: TerijSectionRow[]): TerijGroupTotals => ({
  opening: rows.reduce((s, r) => s + r.signedOpening, 0),
  debit: rows.reduce((s, r) => s + r.debit, 0),
  credit: rows.reduce((s, r) => s + r.credit, 0),
  closing: rows.reduce((s, r) => s + r.signedClosing, 0)
});

export const computeTerijBreakdown = (
  enrichedNodes: ReportNode[],
  filterMode: TerijFilterMode,
  searchTerm: string
): TerijComputedResult => {
  const allLeaves = flattenAllLeafLedgers(enrichedNodes);

  // 1. FULL UNFILTERED TALLY (Source of Truth for Account Tallied check — never corrupted by search or transactionsOnly!)
  const fullClassified = classifyLeaves(allLeaves);
  const fullSec1 = sumSectionRows([...fullClassified.liabilityRows, ...fullClassified.incomeRows]);
  const fullSec2 = sumSectionRows([...fullClassified.assetRows, ...fullClassified.expenseRows]);
  const fullGrandDebit = fullSec1.debit + fullSec2.debit;
  const fullGrandCredit = fullSec1.credit + fullSec2.credit;
  const openingDifference = Math.abs(fullSec1.opening - fullSec2.opening);
  const transactionDifference = Math.abs(fullGrandDebit - fullGrandCredit);
  const closingDifference = Math.abs(fullSec1.closing - fullSec2.closing);
  const isOpeningBalanced = openingDifference < 0.01;
  const isTransactionBalanced = transactionDifference < 0.01;
  const isClosingBalanced = closingDifference < 0.01;

  const fullTally: TerijFullTally = {
    totalLedgerCount: allLeaves.length,
    sec1: fullSec1,
    sec2: fullSec2,
    grandDebit: fullGrandDebit,
    grandCredit: fullGrandCredit,
    openingDifference,
    transactionDifference,
    closingDifference,
    isOpeningBalanced,
    isTransactionBalanced,
    isClosingBalanced,
    isBalanced: isOpeningBalanced && isTransactionBalanced && isClosingBalanced
  };

  // 2. VISIBLE FILTERED / SEARCHED LIST
  const trimmedSearch = searchTerm.trim().toLowerCase();
  const flatList = allLeaves.filter((node) => {
    const hasTransactions =
      Math.abs(Number(node.totalDebit || 0)) >= 0.01 || Math.abs(Number(node.totalCredit || 0)) >= 0.01;
    const hasBalance =
      Math.abs(Number(node.openingBalance || 0)) >= 0.01 || Math.abs(Number(node.closingBalance || 0)) >= 0.01;

    if (filterMode === 'transactionsOnly' && !hasTransactions) return false;
    if (filterMode === 'active' && !hasTransactions && !hasBalance) return false;

    if (trimmedSearch) {
      return (
        node.name.toLowerCase().includes(trimmedSearch) ||
        Boolean(node.code && node.code.toLowerCase().includes(trimmedSearch)) ||
        node.id.toString().includes(trimmedSearch)
      );
    }
    return true;
  });

  const visibleClassified = classifyLeaves(flatList);
  const liabilityTotals = sumSectionRows(visibleClassified.liabilityRows);
  const incomeTotals = sumSectionRows(visibleClassified.incomeRows);
  const assetTotals = sumSectionRows(visibleClassified.assetRows);
  const expenseTotals = sumSectionRows(visibleClassified.expenseRows);

  const section1Rows = [...visibleClassified.liabilityRows, ...visibleClassified.incomeRows];
  const section2Rows = [...visibleClassified.assetRows, ...visibleClassified.expenseRows];
  const sec1Totals = sumSectionRows(section1Rows);
  const sec2Totals = sumSectionRows(section2Rows);

  const grossTotals = {
    openingDr: 0,
    openingCr: 0,
    transDr: 0,
    transCr: 0,
    closingDr: 0,
    closingCr: 0
  };
  for (const item of flatList) {
    if (item.openingType === 'Dr') grossTotals.openingDr += Number(item.openingBalance || 0);
    if (item.openingType === 'Cr') grossTotals.openingCr += Number(item.openingBalance || 0);
    grossTotals.transDr += Number(item.totalDebit || 0);
    grossTotals.transCr += Number(item.totalCredit || 0);
    if (item.closingType === 'Dr') grossTotals.closingDr += Number(item.closingBalance || 0);
    if (item.closingType === 'Cr') grossTotals.closingCr += Number(item.closingBalance || 0);
  }

  return {
    flatList,
    liabilityRows: visibleClassified.liabilityRows,
    incomeRows: visibleClassified.incomeRows,
    assetRows: visibleClassified.assetRows,
    expenseRows: visibleClassified.expenseRows,
    section1Rows,
    section2Rows,
    liabilityTotals,
    incomeTotals,
    assetTotals,
    expenseTotals,
    sec1Totals,
    sec2Totals,
    visibleGrandDebit: sec1Totals.debit + sec2Totals.debit,
    visibleGrandCredit: sec1Totals.credit + sec2Totals.credit,
    grossTotals,
    fullTally,
    isSubsetFiltered: filterMode === 'transactionsOnly' || trimmedSearch.length > 0
  };
};

export const filterTreeNodes = (
  nodes: ReportNode[],
  filterMode: TerijFilterMode,
  searchTerm: string
): ReportNode[] => {
  const term = searchTerm.trim().toLowerCase();
  return nodes
    .map((node) => {
      if (!node.isGroup) {
        const hasTransactions =
          Math.abs(Number(node.totalDebit || 0)) >= 0.01 || Math.abs(Number(node.totalCredit || 0)) >= 0.01;
        const hasBalance =
          Math.abs(Number(node.openingBalance || 0)) >= 0.01 || Math.abs(Number(node.closingBalance || 0)) >= 0.01;
        let matchFilter = true;
        if (filterMode === 'transactionsOnly') matchFilter = hasTransactions;
        else if (filterMode === 'active') matchFilter = hasTransactions || hasBalance;

        let matchSearch = true;
        if (term) {
          matchSearch =
            node.name.toLowerCase().includes(term) ||
            Boolean(node.code && node.code.toLowerCase().includes(term)) ||
            node.id.toString().includes(term);
        }
        return matchFilter && matchSearch ? node : null;
      }

      const filteredChildren = filterTreeNodes(node.children || [], filterMode, searchTerm);
      if (filteredChildren.length > 0) {
        return { ...node, children: filteredChildren };
      }
      return null;
    })
    .filter((n): n is ReportNode => n !== null);
};

export const partitionTreeSections = (filteredTree: ReportNode[]) => {
  const sortTreeGroups = (a: ReportNode, b: ReportNode) => {
    const orderA = a.displayOrder && a.displayOrder > 0 ? a.displayOrder : 9999;
    const orderB = b.displayOrder && b.displayOrder > 0 ? b.displayOrder : 9999;
    if (orderA !== orderB) return orderA - orderB;
    return (a.id || 0) - (b.id || 0);
  };

  const liabilityTreeNodes = filteredTree
    .filter((n) => n.nature === 'Liabilities' || (!n.nature && getNodeTotals(n).clCr >= getNodeTotals(n).clDr))
    .sort(sortTreeGroups);
  const incomeTreeNodes = filteredTree.filter((n) => n.nature === 'Income').sort(sortTreeGroups);
  const assetTreeNodes = filteredTree
    .filter((n) => n.nature === 'Assets' || (!n.nature && getNodeTotals(n).clDr > getNodeTotals(n).clCr))
    .sort(sortTreeGroups);
  const expenseTreeNodes = filteredTree.filter((n) => n.nature === 'Expenses').sort(sortTreeGroups);

  return {
    section1TreeNodes: [...liabilityTreeNodes, ...incomeTreeNodes],
    section2TreeNodes: [...assetTreeNodes, ...expenseTreeNodes]
  };
};

export interface SansthaTerijHeaderInfo {
  sansthaName: string;
  regNoText: string;
  regDateText: string;
  addressLine: string;
  branchText: string;
}

export const buildSansthaTerijHeader = (
  sansthaDetail: any,
  selectedBranchName: string,
  isMarathiDigits: boolean
): SansthaTerijHeaderInfo => {
  const sansthaName = sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित';
  const regNoRaw = sansthaDetail?.registrationNo ? String(sansthaDetail.registrationNo) : '-';
  const regDateRaw = sansthaDetail?.registrationDate
    ? formatDisplayDate(sansthaDetail.registrationDate)
    : '-';

  const addrParts: string[] = [];
  if (sansthaDetail?.address) {
    addrParts.push(String(sansthaDetail.address).trim());
  }
  const addrLower = (sansthaDetail?.address || '').toLowerCase();
  if (sansthaDetail?.village && !addrLower.includes(String(sansthaDetail.village).toLowerCase())) {
    addrParts.push(`मु. ${sansthaDetail.village}`);
  }
  if (sansthaDetail?.taluka && !addrLower.includes(String(sansthaDetail.taluka).toLowerCase())) {
    addrParts.push(`ता. ${sansthaDetail.taluka}`);
  }
  if (sansthaDetail?.district && !addrLower.includes(String(sansthaDetail.district).toLowerCase())) {
    addrParts.push(`जि. ${sansthaDetail.district}`);
  }
  if (sansthaDetail?.pinCode && !addrLower.includes(String(sansthaDetail.pinCode))) {
    addrParts.push(`पिन: ${sansthaDetail.pinCode}`);
  }

  return {
    sansthaName,
    regNoText: isMarathiDigits && regNoRaw !== '-' ? toMarathiDigits(regNoRaw) : regNoRaw,
    regDateText: isMarathiDigits && regDateRaw !== '-' ? toMarathiDigits(regDateRaw) : regDateRaw,
    addressLine: addrParts.filter(Boolean).join(', '),
    branchText: selectedBranchName || 'सर्व शाखा (एकत्रित)'
  };
};

export const exportTerijPatrakExcel = (params: {
  sansthaDetail: any;
  branchName: string;
  fyCode: string;
  fromDate: string;
  toDate: string;
  computed: TerijComputedResult;
  filePrefix?: string;
  reportTitle?: string;
}) => {
  const {
    sansthaDetail,
    branchName,
    fyCode,
    fromDate,
    toDate,
    computed,
    filePrefix = 'Terij_Patrak_No_1',
    reportTitle = 'तेरीज पत्रक नं - १'
  } = params;

  const headerInfo = buildSansthaTerijHeader(sansthaDetail, branchName, false);
  const fromStr = formatDisplayDate(fromDate);
  const toStr = formatDisplayDate(toDate);

  const aoa: (string | number)[][] = [];
  aoa.push([headerInfo.sansthaName]);
  aoa.push([
    `नोंदणी क्र.: ${headerInfo.regNoText} | नोंदणी दि.: ${headerInfo.regDateText} | शाखा: ${headerInfo.branchText} | आर्थिक वर्ष: ${fyCode || '-'}`
  ]);
  aoa.push([`${reportTitle} | कालावधी: ${fromStr} ते ${toStr} अखेर`]);
  if (computed.isSubsetFiltered) {
    aoa.push(['सूचना: फिल्टर / शोध सक्रिय असल्याने खालील तक्त्यात निवडक खाती आहेत; ताळमेळ सारांश संपूर्ण तेरीजवर आधारित आहे.']);
  }
  aoa.push([]);

  // SECTION 1
  aoa.push(['विभाग १: भांडवल / देयता व उत्पन्न (Liabilities & Income)']);
  aoa.push(['खाते नाव', `आरंभीची शिल्लक (${fromStr})`, 'नावे (Dr ₹)', 'जमा (Cr ₹)', `अखेरची शिल्लक (${toStr})`]);

  if (computed.liabilityRows.length > 0) {
    aoa.push(['अ) भांडवल व देयता (Capital & Liabilities)']);
    computed.liabilityRows.forEach((r) => {
      aoa.push([`${r.code} - ${r.name}`, r.signedOpening, r.debit, r.credit, r.signedClosing]);
    });
    aoa.push([
      'उप-बेरीज: भांडवल व देयता',
      computed.liabilityTotals.opening,
      computed.liabilityTotals.debit,
      computed.liabilityTotals.credit,
      computed.liabilityTotals.closing
    ]);
  }
  if (computed.incomeRows.length > 0) {
    aoa.push(['ब) उत्पन्न खाती (Income)']);
    computed.incomeRows.forEach((r) => {
      aoa.push([`${r.code} - ${r.name}`, r.signedOpening, r.debit, r.credit, r.signedClosing]);
    });
    aoa.push([
      'उप-बेरीज: उत्पन्न खाती',
      computed.incomeTotals.opening,
      computed.incomeTotals.debit,
      computed.incomeTotals.credit,
      computed.incomeTotals.closing
    ]);
  }
  aoa.push([
    'एकूण विभाग १ (भांडवल / देयता व उत्पन्न)',
    computed.sec1Totals.opening,
    computed.sec1Totals.debit,
    computed.sec1Totals.credit,
    computed.sec1Totals.closing
  ]);
  aoa.push([]);

  // SECTION 2
  aoa.push(['विभाग २: संपत्ती / मालमत्ता व खर्च (Assets & Expenses)']);
  aoa.push(['खाते नाव', `आरंभीची शिल्लक (${fromStr})`, 'नावे (Dr ₹)', 'जमा (Cr ₹)', `अखेरची शिल्लक (${toStr})`]);

  if (computed.assetRows.length > 0) {
    aoa.push(['अ) संपत्ती व मालमत्ता (Assets & Property)']);
    computed.assetRows.forEach((r) => {
      aoa.push([`${r.code} - ${r.name}`, r.signedOpening, r.debit, r.credit, r.signedClosing]);
    });
    aoa.push([
      'उप-बेरीज: संपत्ती व मालमत्ता',
      computed.assetTotals.opening,
      computed.assetTotals.debit,
      computed.assetTotals.credit,
      computed.assetTotals.closing
    ]);
  }
  if (computed.expenseRows.length > 0) {
    aoa.push(['ब) खर्च खाती (Expenses)']);
    computed.expenseRows.forEach((r) => {
      aoa.push([`${r.code} - ${r.name}`, r.signedOpening, r.debit, r.credit, r.signedClosing]);
    });
    aoa.push([
      'उप-बेरीज: खर्च खाती',
      computed.expenseTotals.opening,
      computed.expenseTotals.debit,
      computed.expenseTotals.credit,
      computed.expenseTotals.closing
    ]);
  }
  aoa.push([
    'एकूण विभाग २ (संपत्ती / मालमत्ता व खर्च)',
    computed.sec2Totals.opening,
    computed.sec2Totals.debit,
    computed.sec2Totals.credit,
    computed.sec2Totals.closing
  ]);
  aoa.push([
    'एकूण तेरीज बेरीज (विभाग १ + विभाग २)',
    '',
    computed.visibleGrandDebit,
    computed.visibleGrandCredit,
    ''
  ]);
  aoa.push([]);

  // FULL UNFILTERED RECONCILIATION SUMMARY
  const ft = computed.fullTally;
  aoa.push(['संपूर्ण तेरीज ताळमेळ सारांश (Full Trial Balance Reconciliation)']);
  aoa.push(['विभाग', 'आरंभीची शिल्लक (₹)', 'एकूण नावे (Dr ₹)', 'एकूण जमा (Cr ₹)', 'अखेरची शिल्लक (₹)']);
  aoa.push(['भांडवल / देयता व उत्पन्न (विभाग १)', ft.sec1.opening, ft.sec1.debit, ft.sec1.credit, ft.sec1.closing]);
  aoa.push(['संपत्ती / मालमत्ता व खर्च (विभाग २)', ft.sec2.opening, ft.sec2.debit, ft.sec2.credit, ft.sec2.closing]);
  aoa.push([
    'तफावत / एकत्रित बेरीज',
    ft.openingDifference,
    ft.grandDebit,
    ft.grandCredit,
    ft.closingDifference
  ]);
  aoa.push([
    'ताळमेळ स्थिती',
    ft.isBalanced
      ? 'तेरीज जुळले (Account Tallied)'
      : `तेरीज जुळलेले नाही — आरंभीचा फरक: ₹${fmtCurrency(ft.openingDifference)}, व्यवहार फरक: ₹${fmtCurrency(
          ft.transactionDifference
        )}, अखेरचा फरक: ₹${fmtCurrency(ft.closingDifference)}`,
    '',
    '',
    ''
  ]);
  aoa.push([]);
  aoa.push(['लिपिक / तेरीज लेखक', 'लेखापाल', 'व्यवस्थापक / मानद सचिव', 'अध्यक्ष', 'प्रमाणित लेखापरीक्षक']);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 44 }, { wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 20 }];
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 4 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 4 } }
  ];

  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let r = 4; r <= range.e.r; r++) {
    for (let c = 1; c <= 4; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell && typeof cell.v === 'number') {
        cell.z = '#,##,##0.00';
      }
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'तेरीज पत्रक नं १');
  XLSX.writeFile(wb, `${filePrefix}_${toDate || new Date().toISOString().split('T')[0]}.xlsx`);
};
