import { buildCleanAddressLine, CbsPaperPreset, formatDateDmy, parsePaperPreset } from './cbsPdfReportUtils';
export { cbsToolbarSelectStyles } from './savingReportsPdfBuilder';

export const fmtPigmyAmt = (n: number | null | undefined): string =>
  Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export interface PigmyCollectionDetailsBuildParams {
  sansthaDetail: any;
  branchName: string;
  agentLabel: string;
  fromDate: string;
  toDate: string;
  rows: Array<{
    receiptNo?: string;
    collectionDate?: string;
    depositDate?: string | null;
    pigmyAccountNo?: string;
    legacyAccountNumber?: string;
    cifNo?: string;
    legacyCustomerNo?: string;
    customerName?: string;
    memberName?: string;
    agentName?: string;
    collectionAmount?: number;
    isVoucherGenerated?: boolean;
  }>;
  paperPreset: CbsPaperPreset;
}

export function buildPigmyCollectionDetailsTabularRequest(p: PigmyCollectionDetailsBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const periodText = `${formatDateDmy(p.fromDate)} ते ${formatDateDmy(p.toDate)}`;
  const hasOldAcc = p.rows.some((r) => Boolean(r.legacyAccountNumber));
  const hasCif = p.rows.some((r) => Boolean(r.legacyCustomerNo || r.cifNo));

  const remittedAmt = p.rows.reduce((s, r) => s + (r.isVoucherGenerated ? Number(r.collectionAmount || 0) : 0), 0);
  const pendingAmt = p.rows.reduce((s, r) => s + (!r.isVoucherGenerated ? Number(r.collectionAmount || 0) : 0), 0);
  const totalAmt = remittedAmt + pendingAmt;

  const columns: Array<{ header: string; widthWeight: number; align: string; isNumeric: boolean }> = [
    { header: '#', widthWeight: 0.45, align: 'center', isNumeric: true },
    { header: 'पावती क्र.', widthWeight: 1.05, align: 'center', isNumeric: true },
    { header: 'वसुली दि.', widthWeight: 0.95, align: 'center', isNumeric: true },
    { header: 'भरणा दि.', widthWeight: 0.95, align: 'center', isNumeric: true },
    { header: 'खाते क्र.', widthWeight: 1.25, align: 'center', isNumeric: true },
  ];
  if (hasOldAcc) columns.push({ header: 'जुना क्र.', widthWeight: 0.7, align: 'center', isNumeric: true });
  if (hasCif) columns.push({ header: 'CIF क्र.', widthWeight: 0.85, align: 'center', isNumeric: true });
  columns.push(
    { header: 'सभासदाचे नाव', widthWeight: 2.25, align: 'left', isNumeric: false },
    { header: 'एजंट', widthWeight: 1.45, align: 'left', isNumeric: false },
    { header: 'जमा रक्कम (₹)', widthWeight: 1.15, align: 'right', isNumeric: true },
    { header: 'स्थिती', widthWeight: 0.72, align: 'center', isNumeric: false }
  );

  const tableRows: Array<{ rowKind: string; cells: string[] }> = p.rows.map((c, idx) => {
    const cells: string[] = [
      String(idx + 1),
      c.receiptNo || '-',
      formatDateDmy(c.collectionDate),
      c.depositDate ? formatDateDmy(c.depositDate) : 'प्रलंबित',
      c.pigmyAccountNo || '-',
    ];
    if (hasOldAcc) cells.push(c.legacyAccountNumber || '-');
    if (hasCif) cells.push(c.legacyCustomerNo || c.cifNo || '-');
    cells.push(
      c.customerName || c.memberName || '-',
      c.agentName || '-',
      fmtPigmyAmt(c.collectionAmount ?? 0),
      c.isVoucherGenerated ? 'जमा' : 'एजंटकडे'
    );
    return { rowKind: 'data', cells };
  });

  if (tableRows.length > 0) {
    const totalCells = new Array(columns.length).fill('');
    totalCells[columns.length - 3] = `एकूण जमा (${p.rows.length} पावत्या) :`;
    totalCells[columns.length - 2] = `₹ ${fmtPigmyAmt(totalAmt)}`;
    tableRows.push({ rowKind: 'grand-total', cells: totalCells });
  }

  return {
    sansthaName: p.sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(p.sansthaDetail),
    regNo: p.sansthaDetail?.registrationNo || '-',
    regDate: formatDateDmy(p.sansthaDetail?.registrationDate),
    branchName: p.branchName || 'सर्व शाखा',
    reportTitle: 'पिग्मी दैनंदिन जमा नोंदवही (COLLECTION)',
    leftMetaLabel: 'एजंट',
    leftMetaValue: p.agentLabel || 'सर्व एजंट',
    rightMetaLabel: 'कालावधी',
    rightMetaValue: periodText,
    kpis: [
      { label: 'एकूण पावत्या', value: p.rows.length.toLocaleString('en-IN') },
      { label: 'भरणा झालेली जमा', value: `₹ ${fmtPigmyAmt(remittedAmt)}` },
      { label: 'एजंटकडे बाकी', value: `₹ ${fmtPigmyAmt(pendingAmt)}` },
      { label: 'एकूण जमा', value: `₹ ${fmtPigmyAmt(totalAmt)}` },
    ],
    columns,
    rows: tableRows,
    emptyMessage: 'निवडलेल्या कालावधीत कोणतीही पिग्मी जमा नोंद आढळली नाही.',
    closingBannerText: `एकूण पावत्या : ${p.rows.length}  |  भरणा जमा : ₹ ${fmtPigmyAmt(remittedAmt)}  |  एजंटकडे बाकी : ₹ ${fmtPigmyAmt(pendingAmt)}  |  एकूण जमा : ₹ ${fmtPigmyAmt(totalAmt)}`,
    showTally: false,
    singleLineRows: true,
    signatureMode: '3-tier',
    footerLeftText: `पिग्मी दैनंदिन जमा नोंदवही | ${periodText}`,
    filePrefix: 'PigmyCollectionRegister',
    format,
    orientation,
  };
}

export interface PigmyAccountRegisterBuildParams {
  sansthaDetail: any;
  branchName: string;
  agentLabel: string;
  statusLabel: string;
  asOfDate: string;
  rows: Array<{
    accountNo: string;
    oldAccountNo?: string;
    legacyAccountNumber?: string;
    customerName: string;
    agentName: string;
    schemeName?: string;
    openingDate?: string;
    balance: number;
    status?: string;
  }>;
  paperPreset: CbsPaperPreset;
}

export function buildPigmyAccountRegisterTabularRequest(p: PigmyAccountRegisterBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const asOfText = formatDateDmy(p.asOfDate);
  const hasOldNo = p.rows.some((r) => Boolean(r.oldAccountNo || r.legacyAccountNumber));
  const hasScheme = p.rows.some((r) => Boolean(r.schemeName));
  const totalBalance = p.rows.reduce((s, r) => s + Number(r.balance || 0), 0);

  const columns: Array<{ header: string; widthWeight: number; align: string; isNumeric: boolean }> = [
    { header: '#', widthWeight: 0.45, align: 'center', isNumeric: true },
    { header: 'खाते क्र.', widthWeight: 1.4, align: 'center', isNumeric: true },
  ];
  if (hasOldNo) columns.push({ header: 'जुना क्र.', widthWeight: 0.72, align: 'center', isNumeric: true });
  columns.push(
    { header: 'खातेदाराचे नाव', widthWeight: 2.35, align: 'left', isNumeric: false },
    { header: 'पिग्मी एजंट', widthWeight: 1.5, align: 'left', isNumeric: false }
  );
  if (hasScheme) columns.push({ header: 'योजना', widthWeight: 1.35, align: 'left', isNumeric: false });
  columns.push(
    { header: 'चालू दि.', widthWeight: 0.98, align: 'center', isNumeric: true },
    { header: 'शिल्लक (₹)', widthWeight: 1.25, align: 'right', isNumeric: true }
  );

  const tableRows: Array<{ rowKind: string; cells: string[] }> = p.rows.map((a, idx) => {
    const cells: string[] = [String(idx + 1), a.accountNo || '-'];
    if (hasOldNo) cells.push(a.oldAccountNo || a.legacyAccountNumber || '-');
    const nameLabel = a.status === 'Closed' ? `${a.customerName} (बंद)` : a.customerName;
    cells.push(nameLabel || '-', a.agentName || '-');
    if (hasScheme) cells.push(a.schemeName || '-');
    cells.push(formatDateDmy(a.openingDate), fmtPigmyAmt(a.balance));
    return { rowKind: 'data', cells };
  });

  if (tableRows.length > 0) {
    const totalCells = new Array(columns.length).fill('');
    totalCells[columns.length - 2] = 'एकूण बेरीज :';
    totalCells[columns.length - 1] = `₹ ${fmtPigmyAmt(totalBalance)}`;
    tableRows.push({ rowKind: 'grand-total', cells: totalCells });
  }

  return {
    sansthaName: p.sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(p.sansthaDetail),
    regNo: p.sansthaDetail?.registrationNo || '-',
    regDate: formatDateDmy(p.sansthaDetail?.registrationDate),
    branchName: p.branchName || 'सर्व शाखा',
    reportTitle: 'पिग्मी खाती नोंदवही (PIGMY ACCOUNTS)',
    leftMetaLabel: 'एजंट',
    leftMetaValue: p.agentLabel || 'सर्व एजंट',
    rightMetaLabel: 'दिनांक अखेर',
    rightMetaValue: asOfText,
    kpis: [
      { label: 'एकूण खाती', value: p.rows.length.toLocaleString('en-IN') },
      { label: 'एकूण ठेव शिल्लक', value: `₹ ${fmtPigmyAmt(totalBalance)}` },
      { label: 'स्थिती', value: p.statusLabel },
    ],
    columns,
    rows: tableRows,
    emptyMessage: `दिनांक ${asOfText} अखेर कोणतीही पिग्मी खाते नोंद आढळली नाही.`,
    closingBannerText: `एकूण खाती : ${p.rows.length}  |  एकूण पिग्मी ठेव शिल्लक (दि. ${asOfText} अखेर) : ₹ ${fmtPigmyAmt(totalBalance)}`,
    showTally: false,
    singleLineRows: true,
    signatureMode: '3-tier',
    footerLeftText: `पिग्मी खाती नोंदवही (${p.statusLabel}) | दि. ${asOfText} अखेर`,
    filePrefix: 'PigmyAccountRegister',
    format,
    orientation,
  };
}

export interface PigmyDayWiseSummaryBuildParams {
  sansthaDetail: any;
  branchName: string;
  agentLabel: string;
  fromDate: string;
  toDate: string;
  dayWiseCollections: Array<{
    dateKey: string;
    totalCount: number;
    remittedCount: number;
    remittedAmount: number;
    pendingCount: number;
    pendingAmount: number;
    totalAmount: number;
    depositBreakdown: Array<{
      depositDateKey: string;
      amount: number;
      count: number;
      modes: string[];
      voucherNos: string[];
    }>;
  }>;
  dayWiseTotals: {
    totalCount: number;
    remittedCount: number;
    remittedAmount: number;
    pendingCount: number;
    pendingAmount: number;
    totalAmount: number;
  };
  depositDateWiseSummary: Array<{
    depositDateKey: string;
    totalAmount: number;
    receiptCount: number;
    modes: string[];
    voucherNos: string[];
    collectionDates: string[];
  }>;
  depositDateWiseTotals: {
    receiptCount: number;
    totalAmount: number;
  };
  paperPreset: CbsPaperPreset;
}

export function buildPigmyDayWiseSummaryPdfRequest(p: PigmyDayWiseSummaryBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);

  const dayWiseRows = p.dayWiseCollections.map((d, i) => {
    const depText =
      d.depositBreakdown.length === 0
        ? 'प्रलंबित'
        : d.depositBreakdown
            .map((b) => {
              const dt = b.depositDateKey === 'NO_DATE' ? '-' : formatDateDmy(b.depositDateKey);
              const md = b.modes.length > 0 ? ` (${b.modes.join('/')})` : '';
              return `${dt}${md}`;
            })
            .join(', ');

    return {
      srNo: i + 1,
      collectionDateText: d.dateKey === 'UNKNOWN' ? '-' : formatDateDmy(d.dateKey),
      totalCount: d.totalCount,
      depositDateAndModeText: depText,
      remittedText: `${fmtPigmyAmt(d.remittedAmount)} (${d.remittedCount})`,
      pendingText: `${fmtPigmyAmt(d.pendingAmount)} (${d.pendingCount})`,
      totalAmount: d.totalAmount,
    };
  });

  const depositDateRows = p.depositDateWiseSummary.map((dep, i) => ({
    srNo: i + 1,
    depositDateText: dep.depositDateKey === 'NO_DATE' ? '-' : formatDateDmy(dep.depositDateKey),
    collectionDatesText: dep.collectionDates.map((cd) => formatDateDmy(cd)).join(', '),
    modesText: dep.modes.join(', ') || '-',
    voucherNosText: dep.voucherNos.join(', ') || '-',
    receiptCount: dep.receiptCount,
    totalAmount: dep.totalAmount,
  }));

  return {
    sansthaName: p.sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(p.sansthaDetail),
    regNo: p.sansthaDetail?.registrationNo || '-',
    regDate: formatDateDmy(p.sansthaDetail?.registrationDate),
    branchName: p.branchName || 'सर्व शाखा',
    agentFilterLabel: p.agentLabel || 'सर्व एजंट',
    fromDate: p.fromDate,
    toDate: p.toDate,
    format,
    orientation,
    totalDays: p.dayWiseCollections.length,
    totalReceipts: p.dayWiseTotals.totalCount,
    totalRemittedAmount: p.dayWiseTotals.remittedAmount,
    totalPendingAmount: p.dayWiseTotals.pendingAmount,
    totalCollectionAmount: p.dayWiseTotals.totalAmount,
    dayWiseRows,
    depositDateRows,
    depositTotalReceipts: p.depositDateWiseTotals.receiptCount,
    depositTotalAmount: p.depositDateWiseTotals.totalAmount,
    closingBannerText: `एकूण दिवस : ${p.dayWiseCollections.length}  |  भरणा रक्कम : ₹ ${fmtPigmyAmt(p.dayWiseTotals.remittedAmount)}  |  बाकी रक्कम : ₹ ${fmtPigmyAmt(p.dayWiseTotals.pendingAmount)}  |  एकूण जमा : ₹ ${fmtPigmyAmt(p.dayWiseTotals.totalAmount)}`,
  };
}

export interface PigmyKhatavaniBuildParams {
  sansthaDetail: any;
  fromDate: string;
  toDate: string;
  reportData: any;
  paperPreset: CbsPaperPreset;
}

export function buildPigmyKhatavaniPdfRequest(p: PigmyKhatavaniBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const rd = p.reportData || {};
  const txs: any[] = Array.isArray(rd.transactions) ? rd.transactions : [];

  const totalDebit = txs.reduce((sum, t) => sum + Number(t.debit || 0), 0);
  const totalCredit = txs.reduce((sum, t) => sum + Number(t.credit || 0), 0);
  const closingBalance = Number(rd.closingBalance ?? (txs.length > 0 ? txs[txs.length - 1].balance : 0));

  const isProvisionMode =
    rd.interestPostingMethod === 'ProvisionToPayable' || Number(rd.totalProvisionedInterest || 0) > 0;
  const isPeriodProv =
    rd.interestPostingMethod === 'ProvisionToPayable' || Number(rd.periodProvisionedInterest || 0) > 0;

  const statusText =
    rd.status === 'Active' ? 'सुरू (Active)' : rd.status === 'Matured' ? 'मुदतपूर्ण (Matured)' : rd.status ? 'बंद (Closed)' : 'सुरू (Active)';

  const periodDeposits = Math.max(0, Number(rd.periodTotalCredit || totalCredit) - Number(rd.periodPostedInterest || 0));

  let seq = 0;
  return {
    sansthaName: p.sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(p.sansthaDetail),
    regNo: p.sansthaDetail?.registrationNo || '-',
    regDate: formatDateDmy(p.sansthaDetail?.registrationDate),
    branchName: rd.branchName || 'मुख्य शाखा',
    fromDate: p.fromDate,
    toDate: p.toDate,
    format,
    orientation,
    accountNo: rd.accountNo || '-',
    oldAccountNo: rd.oldAccountNo || '',
    customerName: rd.customerName || '-',
    cifNo: rd.cifNo || '',
    agentName: rd.agentName || '-',
    agentCode: rd.agentCode || '',
    dailyDepositAmount: Number(rd.dailyDepositAmount || 0),
    schemeName: rd.schemeName || 'पिग्मी ठेव',
    interestRate: Number(rd.interestRate || 0),
    interestPostingMethod: rd.interestPostingMethod || '',
    openingDateText: formatDateDmy(rd.openingDate),
    maturityDateText: rd.maturityDate ? formatDateDmy(rd.maturityDate) : '',
    statusText,
    totalInterestLabel: isProvisionMode ? 'एकूण देणे व्याज तरतूद' : 'एकूण जमा व्याज',
    totalInterestAmount: Number(isProvisionMode ? rd.totalProvisionedInterest || 0 : rd.totalPostedInterest || 0),
    periodInterestLabel: isPeriodProv ? 'कालावधीतील तरतूद' : 'कालावधीतील व्याज',
    periodInterestAmount: Number(isPeriodProv ? rd.periodProvisionedInterest || 0 : rd.periodPostedInterest || 0),
    periodCollectionDeposits: periodDeposits,
    periodTotalDebit: Number(rd.periodTotalDebit ?? totalDebit),
    closingBalance,
    transactions: txs.map((t) => {
      const isOpening = t.transactionType === 'OPENING_BALANCE' || t.transactionType === 'Opening';
      return {
        srNoText: isOpening ? '-' : String(++seq),
        transactionDateText: formatDateDmy(t.transactionDate || t.date),
        valueDateText: isOpening ? '-' : formatDateDmy(t.valueDate || t.date),
        referenceId: t.referenceId || '-',
        passingStatus: t.passingStatus || '',
        transactionType: t.transactionType || '',
        isInterest: Boolean(t.isInterest || t.transactionType === 'INTEREST'),
        particulars: t.particulars || '-',
        debit: Number(t.debit || 0),
        credit: Number(t.credit || 0),
        balance: Number(t.balance || 0),
      };
    }),
    totalDebit,
    totalCredit,
    closingBannerText: `प्रत्यक्ष संकलन : ₹ ${fmtPigmyAmt(periodDeposits)}  |  जमा व्याज : ₹ ${fmtPigmyAmt(rd.periodPostedInterest || 0)}  |  एकूण उचल : ₹ ${fmtPigmyAmt(totalDebit)}  |  अखेर शिल्लक : ₹ ${fmtPigmyAmt(closingBalance)}`,
  };
}
