import { buildCleanAddressLine, CbsPaperPreset, formatDateDmy, parsePaperPreset } from './cbsPdfReportUtils';

export type SavingPaperPreset = CbsPaperPreset | 'a5-portrait';

export const parseSavingPaperPreset = (
  preset: SavingPaperPreset
): { format: 'A5' | 'A4' | 'Legal'; orientation: 'portrait' | 'landscape' } => {
  if (preset === 'a5-portrait') {
    return { format: 'A5', orientation: 'portrait' };
  }
  return parsePaperPreset(preset);
};

export const fmtSavingAmt = (n: number | null | undefined): string =>
  Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/**
 * Shared dark-text react-select styles for CbsQuestPdfReportViewer's themed white-text toolbar.
 * Always pair with `menuPortalTarget={document.body}` so the dropdown escapes overflow-x-auto.
 */
export const cbsToolbarSelectStyles = {
  control: (base: any) => ({
    ...base,
    minHeight: '24px',
    height: '24px',
    fontSize: '11px',
    backgroundColor: '#FFFFFF',
    borderColor: 'rgba(255,255,255,0.65)',
    boxShadow: 'none',
    color: '#0F172A',
  }),
  valueContainer: (base: any) => ({
    ...base,
    padding: '0 5px',
    height: '22px',
  }),
  singleValue: (base: any) => ({
    ...base,
    color: '#0F172A',
    fontWeight: 600,
    fontSize: '11px',
  }),
  placeholder: (base: any) => ({
    ...base,
    color: '#64748B',
    fontSize: '11px',
  }),
  input: (base: any) => ({
    ...base,
    margin: 0,
    padding: 0,
    color: '#0F172A',
    fontSize: '11px',
  }),
  indicatorsContainer: (base: any) => ({
    ...base,
    height: '22px',
  }),
  dropdownIndicator: (base: any) => ({
    ...base,
    padding: '1px 3px',
    color: '#475569',
  }),
  clearIndicator: (base: any) => ({
    ...base,
    padding: '1px 2px',
    color: '#64748B',
  }),
  menuPortal: (base: any) => ({
    ...base,
    zIndex: 9999,
  }),
  menu: (base: any) => ({
    ...base,
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
    zIndex: 9999,
    minWidth: '280px',
  }),
  option: (base: any, state: any) => ({
    ...base,
    fontSize: '11px',
    padding: '4px 8px',
    color: '#0F172A',
    backgroundColor: state.isSelected ? '#E0F2FE' : state.isFocused ? '#F1F5F9' : '#FFFFFF',
    fontWeight: state.isSelected ? 700 : 500,
    cursor: 'pointer',
  }),
};

export interface SavingAccountListBuildParams {
  sansthaDetail: any;
  branchName: string;
  asOfDate: string;
  statusFilter: string;
  statusLabel: string;
  rows: Array<{
    accountNo: string;
    oldAccountNo?: string;
    legacyAccountNumber?: string;
    cifNo: string;
    customerName: string;
    openingDate?: string;
    minimumBalance?: number;
    currentBalance?: number;
  }>;
  totalBalance: number;
  paperPreset: CbsPaperPreset;
}

export function buildSavingAccountListTabularRequest(p: SavingAccountListBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const asOfText = formatDateDmy(p.asOfDate);

  const tableRows: Array<{ rowKind: string; cells: string[] }> = p.rows.map((a, idx) => [
    String(idx + 1),
    a.accountNo || '-',
    a.oldAccountNo || a.legacyAccountNumber || '-',
    a.cifNo || '-',
    a.customerName || '-',
    formatDateDmy(a.openingDate),
    fmtSavingAmt(a.minimumBalance ?? 0),
    fmtSavingAmt(a.currentBalance ?? 0),
  ]).map((cells) => ({ rowKind: 'data', cells }));

  if (tableRows.length > 0) {
    tableRows.push({
      rowKind: 'grand-total',
      cells: [
        '',
        '',
        '',
        '',
        'एकूण बचत शिल्लक बेरीज :',
        '',
        '',
        `₹ ${fmtSavingAmt(p.totalBalance)}`,
      ],
    });
  }

  return {
    sansthaName: p.sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(p.sansthaDetail),
    regNo: p.sansthaDetail?.registrationNo || '-',
    regDate: formatDateDmy(p.sansthaDetail?.registrationDate),
    branchName: p.branchName || 'सर्व शाखा',
    reportTitle: 'बचत खाते यादी (SAVING ACCOUNT LIST)',
    leftMetaLabel: 'स्थिती',
    leftMetaValue: p.statusLabel,
    rightMetaLabel: 'दिनांक अखेर',
    rightMetaValue: asOfText,
    kpis: [
      { label: 'एकूण खाती', value: `${p.rows.length.toLocaleString('en-IN')}` },
      { label: 'एकूण बचत शिल्लक', value: `₹ ${fmtSavingAmt(p.totalBalance)}` },
      { label: 'स्थिती', value: p.statusLabel },
    ],
    columns: [
      { header: 'अ.क्र.', widthWeight: 0.55, align: 'center', isNumeric: true },
      { header: 'बचत खाते नं.', widthWeight: 1.65, align: 'center', isNumeric: true },
      { header: 'जुना क्र.', widthWeight: 0.75, align: 'center', isNumeric: true },
      { header: 'CIF क्र.', widthWeight: 1.05, align: 'center', isNumeric: true },
      { header: 'खातेदाराचे नाव', widthWeight: 2.6, align: 'left', isNumeric: false },
      { header: 'उघडल्याचा दि.', widthWeight: 1.05, align: 'center', isNumeric: true },
      { header: 'किमान शिल्लक', widthWeight: 1.05, align: 'right', isNumeric: true },
      { header: 'शिल्लक रक्कम (₹)', widthWeight: 1.3, align: 'right', isNumeric: true },
    ],
    rows: tableRows,
    emptyMessage: 'कोणतीही बचत खाते नोंद आढळली नाही.',
    closingBannerText: `एकूण खाती : ${p.rows.length.toLocaleString('en-IN')}  |  एकूण बचत शिल्लक : ₹ ${fmtSavingAmt(p.totalBalance)}`,
    showTally: false,
    signatureMode: '3-tier',
    footerLeftText: `बचत खाते यादी (${p.statusLabel}) | दि. ${asOfText} अखेर`,
    filePrefix: `SavingAccountList_${p.statusFilter}`,
    format,
    orientation,
  };
}

export interface SavingKhatavaniBuildParams {
  sansthaDetail: any;
  branchName?: string;
  fromDate: string;
  toDate: string;
  reportData: any;
  paperPreset: CbsPaperPreset;
}

export function buildSavingKhatavaniPdfRequest(p: SavingKhatavaniBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const rd = p.reportData || {};
  const txList: any[] = Array.isArray(rd.transactions) ? rd.transactions : [];

  const totalDebit = txList.reduce((sum, t) => sum + Number(t.debit || 0), 0);
  const totalCredit = txList.reduce((sum, t) => sum + Number(t.credit || 0), 0);
  const closingBalance =
    txList.length > 0 ? Number(txList[txList.length - 1].balance || 0) : Number(rd.closingBalance ?? rd.currentBalance ?? 0);
  const minBal = Number(rd.minimumBalance ?? 0);
  const lienAmt = Number(rd.lienAmount ?? 0);
  const availableBalance = Math.max(0, closingBalance - lienAmt - minBal);

  return {
    sansthaName: p.sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(p.sansthaDetail),
    regNo: p.sansthaDetail?.registrationNo || '-',
    regDate: formatDateDmy(p.sansthaDetail?.registrationDate),
    branchName: p.branchName || rd.branchName || 'मुख्य शाखा',
    fromDate: p.fromDate,
    toDate: p.toDate,
    accountNo: rd.accountNo || '-',
    oldAccountNo: rd.oldAccountNo || rd.legacyAccountNumber || '',
    customerName: rd.customerName || '-',
    cifNo: rd.cifNo || '',
    schemeName: rd.schemeName || rd.ledgerName || 'बचत ठेव',
    interestRate: Number(rd.interestRate || 0),
    minimumBalance: minBal,
    lienAmount: lienAmt,
    currentBalance: closingBalance,
    availableBalance,
    totalDebit,
    totalCredit,
    closingBalance,
    transactions: txList.map((t) => {
      const part = String(t.particulars || '-');
      const isOpening =
        part.toLowerCase().includes('opening balance') ||
        part.includes('आरंभीची शिल्लक') ||
        part.includes('सुरुवातीची शिल्लक');
      return {
        dateText: formatDateDmy(t.date),
        particulars: part,
        passingStatus: t.passingStatus || '',
        isOpeningRow: isOpening,
        debit: Number(t.debit || 0),
        credit: Number(t.credit || 0),
        balance: Number(t.balance || 0),
      };
    }),
    closingBannerText: `एकूण नावे : ₹ ${fmtSavingAmt(totalDebit)}  |  एकूण जमा : ₹ ${fmtSavingAmt(totalCredit)}  |  अखेर शिल्लक : ₹ ${fmtSavingAmt(closingBalance)}`,
    format,
    orientation,
  };
}

export interface SavingPassbookBuildParams {
  sansthaDetail: any;
  accountDetails: any;
  printMode: 'cover' | 'statement';
  statementPrintType: 'standard-cbs' | 'passbook-booklet';
  filterLabel: string;
  startingLine: number;
  transactions: any[];
  totalDebit: number;
  totalCredit: number;
  latestBalance: number;
  paperPreset: SavingPaperPreset;
}

export function buildSavingPassbookPdfRequest(p: SavingPassbookBuildParams) {
  const { format, orientation } = parseSavingPaperPreset(p.paperPreset);
  const acc = p.accountDetails || {};
  const nomineeDisplay = acc.nomineeName
    ? `${acc.nomineeName}${acc.nomineeRelation ? ` (नाते: ${acc.nomineeRelation})` : ''}`
    : '';
  const jointHoldersDisplay =
    Array.isArray(acc.jointHolders) && acc.jointHolders.length > 0
      ? acc.jointHolders
          .map((jh: any) => `${jh.customerName || '-'}${jh.cifNo ? ` [CIF: ${jh.cifNo}]` : ''}`)
          .join(', ')
      : '';

  const mappedTx = (p.transactions || []).map((t: any, idx: number) => {
    const typeStr = String(t.transactionType || '');
    const amt = Number(t.amount || 0);
    const isWithdrawal = typeStr === 'Withdrawal' || typeStr === 'Charges';
    const isDeposit = typeStr === 'Deposit' || typeStr === 'Interest' || (!isWithdrawal && amt > 0);
    return {
      srNo: idx + 1,
      dateText: formatDateDmy(t.transactionDate),
      particulars: t.narration || typeStr || '-',
      voucherOrCheque: t.voucherNo || t.chequeNo || '-',
      debit: isWithdrawal ? amt : 0,
      credit: isDeposit ? amt : 0,
      balance: Number(t.balanceAfterTxn || 0),
    };
  });

  const todayDmy = new Date().toLocaleDateString('en-GB');

  return {
    sansthaName: p.sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(p.sansthaDetail),
    regNo: p.sansthaDetail?.registrationNo || '-',
    regDate: formatDateDmy(p.sansthaDetail?.registrationDate),
    contactNo: p.sansthaDetail?.contactNo || '',
    branchName: acc.branchName || 'मुख्य शाखा',
    printMode: p.printMode,
    statementPrintType: p.statementPrintType,
    format,
    orientation,
    filterLabel: p.filterLabel,
    startingLine: Math.max(1, Math.min(25, Number(p.startingLine || 1))),
    issueDateText: todayDmy,
    accountNo: acc.accountNo || '-',
    oldAccountNo: acc.oldAccountNo || acc.legacyAccountNumber || '',
    cifNo: acc.cifNo || '',
    customerName: acc.customerName || '-',
    customerNameEng: acc.customerNameEng || '',
    address: acc.address || '',
    mobileNo: acc.mobileNo || '',
    aadhaarNo: acc.aadhaarNo || '',
    panNo: acc.panNo || '',
    openingDateText: formatDateDmy(acc.openingDate),
    schemeName: acc.schemeName || 'सर्वसाधारण बचत ठेव',
    interestRate: Number(acc.interestRate || 0),
    minimumBalance: Number(acc.minimumBalance ?? 0),
    nomineeDisplay,
    jointHoldersDisplay,
    currentBalance: Number(acc.currentBalance ?? p.latestBalance ?? 0),
    transactions: mappedTx,
    totalDebit: Number(p.totalDebit || 0),
    totalCredit: Number(p.totalCredit || 0),
    closingBalance: Number(p.latestBalance || 0),
  };
}
