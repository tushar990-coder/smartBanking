import { buildCleanAddressLine, CbsPaperPreset, formatDateDmy, parsePaperPreset } from './cbsPdfReportUtils';
export { cbsToolbarSelectStyles } from './savingReportsPdfBuilder';

export const fmtRdAmt = (n: number | null | undefined): string =>
  Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const RD_REPORT_TITLES: Record<string, string> = {
  register: 'आवर्ती ठेव नोंदवही (RD REGISTER)',
  outstanding: 'आवर्ती ठेव बाकी (RD OUTSTANDING)',
  defaulters: 'थकीत आरडी खातेदार (RD DEFAULTERS)',
  maturity: 'मुदतपूर्ती देय आवर्ती ठेवी (MATURITY DUE)',
  closed: 'बंद आरडी खाती (CLOSED RD ACCOUNTS)',
};

export interface RdReportBuildParams {
  sansthaDetail: any;
  branchName: string;
  selectedSchemeId: string;
  selectedSchemeName: string;
  reportType: string;
  fromDate: string;
  toDate: string;
  rows: Array<{
    accountNo: string;
    memberName: string;
    schemeName?: string;
    openingDate?: string;
    installmentAmount?: number;
    interestRate?: number;
    maturityDate?: string;
    maturityAmount?: number;
    totalDepositedAmount?: number;
  }>;
  totalDepositSum: number;
  totalMaturitySum: number;
  paperPreset: CbsPaperPreset;
}

export function buildRdReportTabularRequest(p: RdReportBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const isRange = p.reportType === 'register' || p.reportType === 'closed';
  const periodText = isRange
    ? `${formatDateDmy(p.fromDate)} ते ${formatDateDmy(p.toDate)}`
    : `${formatDateDmy(p.toDate)} पर्यंत`;
  const reportTitle = RD_REPORT_TITLES[p.reportType] || 'आवर्ती ठेव अहवाल (RD REPORT)';

  const tableRows: Array<{ rowKind: string; cells: string[] }> = p.rows.map((a, idx) => {
    const showSchemeSuffix = p.selectedSchemeId === 'all' && a.schemeName;
    const memberCell = showSchemeSuffix ? `${a.memberName || '-'} (${a.schemeName})` : a.memberName || '-';
    return {
      rowKind: 'data',
      cells: [
        String(idx + 1),
        a.accountNo || '-',
        memberCell,
        formatDateDmy(a.openingDate),
        fmtRdAmt(a.installmentAmount ?? 0),
        `${Number(a.interestRate ?? 0)}%`,
        formatDateDmy(a.maturityDate),
        fmtRdAmt(a.totalDepositedAmount ?? 0),
      ],
    };
  });

  if (tableRows.length > 0) {
    tableRows.push({
      rowKind: 'grand-total',
      cells: [
        '',
        '',
        'एकूण आवर्ती ठेव बाकी बेरीज :',
        '',
        '',
        '',
        '',
        `₹ ${fmtRdAmt(p.totalDepositSum)}`,
      ],
    });
  }

  return {
    sansthaName: p.sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(p.sansthaDetail),
    regNo: p.sansthaDetail?.registrationNo || '-',
    regDate: formatDateDmy(p.sansthaDetail?.registrationDate),
    branchName: p.branchName || 'सर्व शाखा',
    reportTitle,
    leftMetaLabel: 'योजना',
    leftMetaValue: p.selectedSchemeName || 'सर्व योजना',
    rightMetaLabel: isRange ? 'कालावधी' : 'अखेर दिनांक',
    rightMetaValue: periodText,
    kpis: [
      { label: 'एकूण खाती', value: p.rows.length.toLocaleString('en-IN') },
      { label: 'एकूण ठेव जमा', value: `₹ ${fmtRdAmt(p.totalDepositSum)}` },
      { label: 'एकूण मुदतपूर्ती रक्कम', value: `₹ ${fmtRdAmt(p.totalMaturitySum)}` },
    ],
    columns: [
      { header: '#', widthWeight: 0.5, align: 'center', isNumeric: true },
      { header: 'खाते क्र.', widthWeight: 1.5, align: 'center', isNumeric: true },
      { header: 'खातेदाराचे नाव', widthWeight: 2.65, align: 'left', isNumeric: false },
      { header: 'चालू दि.', widthWeight: 1.05, align: 'center', isNumeric: true },
      { header: 'मासिक हप्ता', widthWeight: 1.05, align: 'right', isNumeric: true },
      { header: 'व्याज %', widthWeight: 0.65, align: 'center', isNumeric: true },
      { header: 'मुदतपूर्ती दि.', widthWeight: 1.05, align: 'center', isNumeric: true },
      { header: 'एकूण ठेव बाकी (₹)', widthWeight: 1.55, align: 'right', isNumeric: true },
    ],
    rows: tableRows,
    emptyMessage: 'कोणतीही आवर्ती ठेव नोंद आढळली नाही.',
    closingBannerText: `एकूण खाती : ${p.rows.length.toLocaleString('en-IN')}  |  एकूण ठेव जमा : ₹ ${fmtRdAmt(p.totalDepositSum)}  |  एकूण मुदतपूर्ती रक्कम : ₹ ${fmtRdAmt(p.totalMaturitySum)}`,
    showTally: false,
    signatureMode: '3-tier',
    footerLeftText: `${reportTitle} | ${periodText}`,
    filePrefix: `RdReport_${p.reportType}`,
    format,
    orientation,
  };
}

export interface RdKhatavaniBuildParams {
  sansthaDetail: any;
  branchName?: string;
  fromDate: string;
  toDate: string;
  reportView: 'ledger' | 'schedule';
  reportData: any;
  paperPreset: CbsPaperPreset;
}

export function buildRdKhatavaniPdfRequest(p: RdKhatavaniBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const rd = p.reportData || {};
  const txs: any[] = Array.isArray(rd.transactions) ? rd.transactions : [];
  const scheds: any[] = Array.isArray(rd.schedules) ? rd.schedules : [];

  const totalDebit = txs.reduce((sum, t) => sum + Number(t.debit || 0), 0);
  const totalCredit = txs.reduce((sum, t) => sum + Number(t.credit || 0), 0);
  const closingBalance = Number(
    rd.closingBalance ?? (txs.length > 0 ? txs[txs.length - 1].balance : 0)
  );

  const totalExpected = scheds.reduce((sum, s) => sum + Number(s.expectedAmount || 0), 0);
  const totalPaid = scheds.reduce((sum, s) => sum + Number(s.paidAmount || 0), 0);
  const totalPenalty = scheds.reduce((sum, s) => sum + Number(s.penaltyCharged || 0), 0);

  const statusText =
    rd.status === 'Active' ? 'सुरू' : rd.status === 'Matured' ? 'मुदतपूर्ण' : rd.status ? 'बंद' : 'सुरू';

  const closingBannerText =
    p.reportView === 'schedule'
      ? `एकूण अपेक्षित : ₹ ${fmtRdAmt(totalExpected)}  |  एकूण जमा : ₹ ${fmtRdAmt(totalPaid)}  |  एकूण दंड : ₹ ${fmtRdAmt(totalPenalty)}`
      : `एकूण नावे : ₹ ${fmtRdAmt(totalDebit)}  |  एकूण जमा : ₹ ${fmtRdAmt(totalCredit)}  |  अखेर शिल्लक : ₹ ${fmtRdAmt(closingBalance)}`;

  return {
    sansthaName: p.sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(p.sansthaDetail),
    regNo: p.sansthaDetail?.registrationNo || '-',
    regDate: formatDateDmy(p.sansthaDetail?.registrationDate),
    branchName: p.branchName || rd.branchName || 'मुख्य शाखा',
    fromDate: p.fromDate,
    toDate: p.toDate,
    reportView: p.reportView,
    format,
    orientation,
    accountNo: rd.accountNo || '-',
    oldAccountNo: rd.oldAccountNo || '',
    customerName: rd.customerName || '-',
    cifNo: rd.cifNo || '',
    schemeName: rd.schemeName || 'आवर्ती ठेव',
    interestRate: Number(rd.interestRate || 0),
    interestMethod: rd.interestMethod || 'Flat',
    interestPostingMethod: rd.interestPostingMethod || '',
    installmentAmount: Number(rd.installmentAmount || 0),
    durationMonths: Number(rd.durationMonths || 0),
    maturityDateText: formatDateDmy(rd.maturityDate),
    maturityAmount: Number(rd.maturityAmount || 0),
    totalPaidInstallments: Number(rd.totalPaidInstallments || 0),
    statusText,
    totalProvisionedInterest: Number(rd.totalProvisionedInterest || 0),
    totalCapitalizedInterest: Number(rd.totalCapitalizedInterest || 0),
    closingBalance,
    transactions: txs.map((t, idx) => ({
      srNoText: t.transactionType === 'Opening' ? '-' : String(idx + 1),
      dateText: formatDateDmy(t.date),
      voucherNo: t.voucherNo || '-',
      passingStatus: t.passingStatus || '',
      installmentNoText: t.installmentNo ? `हप्ता ${t.installmentNo}` : '-',
      transactionType: t.transactionType || '',
      particulars: t.particulars || '-',
      debit: Number(t.debit || 0),
      credit: Number(t.credit || 0),
      balance: Number(t.balance || 0),
    })),
    totalDebit,
    totalCredit,
    schedules: scheds.map((s) => ({
      installmentNo: Number(s.installmentNo || 0),
      dueDateText: formatDateDmy(s.dueDate),
      expectedAmount: Number(s.expectedAmount || 0),
      paidDateText: s.paidDate ? formatDateDmy(s.paidDate) : '-',
      paidAmount: Number(s.paidAmount || 0),
      overdueDays: Number(s.overdueDays || 0),
      penaltyCharged: Number(s.penaltyCharged || 0),
      voucherNo: s.voucherNo || '-',
      passingStatus: s.passingStatus || '',
      status: s.status || 'Pending',
    })),
    totalExpected,
    totalPaid,
    totalPenalty,
    closingBannerText,
  };
}
