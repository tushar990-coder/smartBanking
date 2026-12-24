import {
  CbsPaperPreset,
  buildCleanAddressLine,
  formatDateDmy,
  parsePaperPreset,
} from './cbsPdfReportUtils';

export const PHASE2_FD_PDF_REPORT_TYPES = new Set([
  'Register',
  'Outstanding',
  'MaturityDue',
  'MigratedFD',
  'RenewedFD',
  'VoucherPassing',
  'DeletedEntries',
  'CustomerSummary',
  'MemberLedger',
]);

export interface BuildFdLedgerPdfArgs {
  sansthaDetail: any;
  branchName: string;
  paperPreset: CbsPaperPreset;
  signatureTier: '3-tier' | '4-tier';
  customerLedger: any;
  ledgerViewData: any;
  ledgerViewMode: 'single' | 'consolidated';
  fromDate: string;
  toDate: string;
  classifyTx: (tx: any) => { principalDr: number; principalCr: number; interestPosted: number; interestPaid: number };
  resolveOpening: (ob?: number, op?: number, oi?: number) => { ob: number; op: number; oi: number; hasSplit: boolean };
  formatNarration: (narration?: string, txType?: string, voucherNo?: string, accNo?: string, legacyNo?: string) => string;
}

export function buildFdLedgerPdfRequest(args: BuildFdLedgerPdfArgs): {
  endpoint: string;
  payload: any;
  filename: string;
} {
  const {
    sansthaDetail,
    branchName,
    paperPreset,
    signatureTier,
    customerLedger,
    ledgerViewData,
    ledgerViewMode,
    fromDate,
    toDate,
    classifyTx,
    resolveOpening,
    formatNarration,
  } = args;

  const { format, orientation } = parsePaperPreset(paperPreset);
  const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';

  const periodLabel = customerLedger?.fromDate
    ? `${formatDateDmy(customerLedger.fromDate)} ते ${formatDateDmy(customerLedger.toDate || toDate)}`
    : `ठेव तारखेपासून ते ${formatDateDmy(customerLedger?.toDate || toDate)}`;

  const customerHeaderText = customerLedger?.isAllCustomers
    ? (customerLedger.customerName || 'सर्व खाती')
    : `${customerLedger?.customerName || '-'}${customerLedger?.cifNo ? ` (${customerLedger.cifNo})` : ''}`;

  const schemeGroups = (ledgerViewData?.visibleGroups || []).map((grp: any) => {
    const accounts = (grp.visibleAccounts || grp.accounts || []).map((acc: any) => {
      const bf = resolveOpening(acc.openingBalance, acc.openingPrincipalBalance, acc.openingInterestBalance);
      let pDr = 0, pCr = 0, iPost = 0, iPaid = 0;
      const txs = (acc.transactions || []).map((tx: any, i: number) => {
        const c = classifyTx(tx);
        pDr += c.principalDr;
        pCr += c.principalCr;
        iPost += c.interestPosted;
        iPaid += c.interestPaid;
        return {
          srNoText: String(i + 1),
          dateText: formatDateDmy(tx.transactionDate),
          voucherNo: tx.voucherNo || '-',
          isPending: tx.passingStatus === 'Pending',
          narration: formatNarration(tx.narration, tx.transactionType, tx.voucherNo, acc.accountNo, acc.legacyAccountNumber),
          principalDr: c.principalDr,
          principalCr: c.principalCr,
          interestPosted: c.interestPosted,
          interestPaid: c.interestPaid,
          balance: Number(tx.balance) || 0,
        };
      });

      const durText = acc.durationValue
        ? `${acc.durationValue} ${acc.durationType === 'Days' ? 'दिवस' : 'महिने'}`
        : (acc.durationMonths ? `${acc.durationMonths} महिने` : '-');

      return {
        accountNo: acc.accountNo || '-',
        legacyAccountNumber: acc.legacyAccountNumber || '',
        schemeName: acc.schemeName || grp.schemeName || '-',
        statusText: acc.status === 'Active' ? 'चालू (Active)' : acc.status === 'Matured' ? 'मुदत भरली (Matured)' : (acc.status || '-'),
        customerName: acc.customerName || customerLedger?.customerName || '',
        cifNo: acc.cifNo || customerLedger?.cifNo || '',
        openingDate: acc.openingDate || '',
        maturityDate: acc.maturityDate || '',
        durationDisplay: durText,
        interestRate: Number(acc.interestRate) || 0,
        depositAmount: Number(acc.depositAmount) || 0,
        maturityAmount: Number(acc.maturityAmount) || 0,
        nomineeDisplay: acc.nomineeName ? `${acc.nomineeName}${acc.nomineeRelation ? ` (${acc.nomineeRelation})` : ''}` : '-',
        renewalCount: Number(acc.renewalCount) || 0,
        originalOpeningDate: acc.originalOpeningDate || '',
        isLienMarked: Boolean(acc.isLienMarked),
        lienLoanAccountNo: acc.lienLoanAccountNo || '',
        lienAmount: Number(acc.lienAmount) || 0,
        openingBalance: bf.ob,
        openingPrincipalBalance: bf.op,
        openingInterestBalance: bf.oi,
        showOpeningRow: bf.ob > 0 || Boolean(customerLedger?.fromDate),
        openingDateText: customerLedger?.fromDate ? formatDateDmy(customerLedger.fromDate) : formatDateDmy(acc.openingDate),
        totalPrincipalDr: pDr,
        totalPrincipalCr: pCr,
        totalInterestPosted: iPost,
        totalInterestPaid: iPaid,
        closingBalance: Number(acc.closingBalance ?? acc.depositAmount ?? 0),
        transactions: txs,
      };
    });

    const consBf = resolveOpening(
      grp.consolidated?.openingBalance,
      grp.consolidated?.openingPrincipalBalance,
      grp.consolidated?.openingInterestBalance
    );
    let cDr = 0, cCr = 0, cIPost = 0, cIPaid = 0;
    const consTxs = (grp.consolidated?.transactions || []).map((tx: any, i: number) => {
      const c = classifyTx(tx);
      cDr += c.principalDr;
      cCr += c.principalCr;
      cIPost += c.interestPosted;
      cIPaid += c.interestPaid;
      const accLbl = tx.legacyAccountNumber
        ? `${format14(tx.accountNo)} (${tx.legacyAccountNumber})`
        : format14(tx.accountNo);
      return {
        srNoText: String(i + 1),
        dateText: formatDateDmy(tx.transactionDate),
        accountLabel: accLbl,
        voucherNo: tx.voucherNo || '-',
        isPending: tx.passingStatus === 'Pending',
        narration: formatNarration(tx.narration, tx.transactionType, tx.voucherNo, tx.accountNo, tx.legacyAccountNumber),
        principalDr: c.principalDr,
        principalCr: c.principalCr,
        interestPosted: c.interestPosted,
        interestPaid: c.interestPaid,
        balance: Number(tx.balance) || 0,
      };
    });

    return {
      schemeName: grp.schemeName || '-',
      schemeCode: grp.schemeCode || '',
      accountsCount: Number(grp.displayCount ?? grp.accountsCount ?? accounts.length),
      totalDepositAmount: Number(grp.displayDeposit ?? grp.totalDepositAmount ?? 0),
      totalMaturityAmount: Number(grp.consolidated?.totalMaturityAmount ?? grp.totalMaturityAmount ?? 0),
      periodTotalDebit: Number(grp.displayDebit ?? grp.periodTotalDebit ?? 0),
      periodTotalCredit: Number(grp.displayCredit ?? grp.periodTotalCredit ?? 0),
      closingBalance: Number(grp.displayClosing ?? grp.closingBalance ?? 0),
      accounts,
      consOpeningBalance: consBf.ob,
      consOpeningPrincipal: consBf.op,
      consOpeningInterest: consBf.oi,
      consShowOpeningRow: consBf.ob > 0 || Boolean(customerLedger?.fromDate),
      consOpeningDateText: customerLedger?.fromDate ? formatDateDmy(customerLedger.fromDate) : formatDateDmy(fromDate),
      consTotalPrincipalDr: cDr,
      consTotalPrincipalCr: cCr,
      consTotalInterestPosted: cIPost,
      consTotalInterestPaid: cIPaid,
      consTransactions: consTxs,
    };
  });

  const sum = ledgerViewData?.summary || {};
  const modeTag = ledgerViewMode === 'consolidated' ? 'Consolidated' : 'Single';

  return {
    endpoint: '/api/ReportPdf/FdLedger',
    filename: `FdLedger_${modeTag}_${format}_${orientTag}_${toDate}.pdf`,
    payload: {
      sansthaName: sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
      addressLine: buildCleanAddressLine(sansthaDetail),
      regNo: sansthaDetail?.registrationNo || '-',
      regDate: sansthaDetail?.registrationDate ? formatDateDmy(sansthaDetail.registrationDate) : '-',
      branchName: branchName || customerLedger?.branchName || 'मुख्य शाखा',
      periodText: periodLabel,
      customerHeaderText,
      customerCifNo: customerLedger?.cifNo || '',
      customerMobile: customerLedger?.mobileNo || '',
      customerAddress: customerLedger?.address || '',
      isAllCustomers: Boolean(customerLedger?.isAllCustomers),
      ledgerViewMode,
      signatureMode: signatureTier,
      format,
      orientation,
      totalAccountsCount: Number(sum.accountsCount || 0),
      totalPrincipal: Number(sum.totalPrincipal || 0),
      totalOpening: Number(sum.totalOpening || 0),
      totalDebit: Number(sum.totalDebit || 0),
      totalCredit: Number(sum.totalCredit || 0),
      totalClosing: Number(sum.totalClosing || 0),
      schemeGroups,
      closingBannerText: `एकूण खाती : ${sum.accountsCount || 0}  |  एकूण मुद्दल : ₹ ${fmtCur(sum.totalPrincipal)}  |  अखेर शिल्लक : ₹ ${fmtCur(sum.totalClosing)}`,
    },
  };
}

const fmtCur = (n: number | null | undefined): string =>
  (n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const format14 = (num?: string): string => {
  if (!num) return '-';
  const clean = num.replace(/\D/g, '');
  if (clean.length === 14) {
    return `${clean.slice(0, 3)}-${clean.slice(3, 6)}-${clean.slice(6, 13)}-${clean.slice(13)}`;
  }
  return num;
};

export interface BuildFdReportPdfArgs {
  reportType: string;
  sansthaDetail: any;
  branchName: string;
  periodText: string;
  fromDate: string;
  toDate: string;
  asOfDate: string;
  paperPreset: CbsPaperPreset;
  signatureTier: '3-tier' | '4-tier';
  selectedSchemeName: string;
  filteredData: any[];
  filteredVoucherPassing: any[];
  filteredDeletedEntries: any[];
  filteredRenewedData: any[];
  filteredCustomerSummary: any[];
  summaryViewMode: 'DualColumn' | 'Detailed';
}

export function buildFdReportPdfRequest(args: BuildFdReportPdfArgs): {
  endpoint: string;
  payload: any;
  filename: string;
} {
  const {
    reportType,
    sansthaDetail,
    branchName,
    periodText,
    fromDate,
    toDate,
    asOfDate,
    paperPreset,
    signatureTier,
    selectedSchemeName,
    filteredData,
    filteredVoucherPassing,
    filteredDeletedEntries,
    filteredRenewedData,
    filteredCustomerSummary,
    summaryViewMode,
  } = args;

  const { format, orientation } = parsePaperPreset(paperPreset);
  const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
  const baseMeta = {
    sansthaName: sansthaDetail?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
    addressLine: buildCleanAddressLine(sansthaDetail),
    regNo: sansthaDetail?.registrationNo || '-',
    regDate: sansthaDetail?.registrationDate ? formatDateDmy(sansthaDetail.registrationDate) : '-',
    branchName: branchName || 'सर्व शाखा',
    signatureMode: signatureTier,
    format,
    orientation,
  };

  // 1. CustomerSummary -> dedicated DualColumn / Detailed endpoint
  if (reportType === 'CustomerSummary') {
    const totalDep = filteredCustomerSummary.reduce((s, r) => s + (Number(r.depositAmount) || 0), 0);
    const totalMat = filteredCustomerSummary.reduce((s, r) => s + (Number(r.maturityAmount) || 0), 0);
    const totalCnt = filteredCustomerSummary.reduce((s, r) => s + (Number(r.fdCount) || 0), 0);
    return {
      endpoint: '/api/ReportPdf/FdCustomerSummary',
      filename: `FdCustomerSummary_${summaryViewMode}_${format}_${orientTag}_${asOfDate}.pdf`,
      payload: {
        ...baseMeta,
        asOfDate,
        viewMode: summaryViewMode,
        rowsPerColumn: 30,
        includeReceiptBreakdown: true,
        totalCustomers: filteredCustomerSummary.length,
        totalFdCount: totalCnt,
        totalDepositAmount: totalDep,
        totalMaturityAmount: totalMat,
        rows: filteredCustomerSummary.map((r, idx) => ({
          srNo: idx + 1,
          accountOrCifNo: r.cifNo || r.accountNo || '-',
          customerName: r.customerName || '-',
          mobileNo: r.mobileNo || '',
          fdCount: Number(r.fdCount) || 0,
          depositAmount: Number(r.depositAmount) || 0,
          maturityAmount: Number(r.maturityAmount) || 0,
          accounts: (r.accounts || []).map((acc: any) => ({
            accountNo: acc.accountNo || '-',
            legacyAccountNumber: acc.legacyAccountNumber || '',
            schemeName: acc.schemeName || '-',
            openingDate: acc.openingDate || '',
            maturityDate: acc.maturityDate || '',
            interestRate: Number(acc.interestRate) || 0,
            depositAmount: Number(acc.depositAmount) || 0,
            maturityAmount: Number(acc.maturityAmount) || 0,
          })),
        })),
      },
    };
  }

  // 2. VoucherPassing
  if (reportType === 'VoucherPassing') {
    const totalAmt = filteredVoucherPassing.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0);
    const approvedCnt = filteredVoucherPassing.filter((v) => v.status === 'Approved').length;
    const pendingCnt = filteredVoucherPassing.filter((v) => v.status === 'Pending').length;
    const rows: any[] = filteredVoucherPassing.map((v, idx) => ({
      rowKind: 'data',
      cells: [
        String(idx + 1),
        v.voucherNo || '-',
        formatDateDmy(v.voucherDate),
        v.transactionType || '-',
        v.accountNo || '-',
        v.customerName || '-',
        fmtCur(v.totalAmount),
        v.scrollNo ? String(v.scrollNo) : '-',
        v.status === 'Approved' ? 'मंजूर' : v.status === 'Pending' ? 'प्रलंबित' : (v.status || '-'),
      ],
    }));
    if (filteredVoucherPassing.length > 0) {
      rows.push({
        rowKind: 'grand-total',
        cells: ['', '', '', '', '', 'एकूण बेरीज :', fmtCur(totalAmt), '', ''],
      });
    }
    return {
      endpoint: '/api/ReportPdf/TabularReport',
      filename: `FdVoucherPassing_${format}_${orientTag}_${fromDate}_to_${toDate}.pdf`,
      payload: {
        ...baseMeta,
        reportTitle: 'मुदत ठेव व्हाउचर पासिंग अहवाल (FD VOUCHER PASSING)',
        leftMetaLabel: 'एकूण व्हाउचर',
        leftMetaValue: String(filteredVoucherPassing.length),
        rightMetaLabel: 'कालावधी',
        rightMetaValue: `${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
        filePrefix: 'FdVoucherPassing',
        kpis: [
          { label: 'एकूण व्हाउचर', value: String(filteredVoucherPassing.length) },
          { label: 'मंजूर', value: String(approvedCnt) },
          { label: 'प्रलंबित', value: String(pendingCnt) },
          { label: 'एकूण व्हाउचर रक्कम', value: `₹ ${fmtCur(totalAmt)}` },
        ],
        columns: [
          { header: '#', widthWeight: 0.45, align: 'center', isNumeric: true },
          { header: 'व्हाउचर क्र.', widthWeight: 1.4, align: 'center', isNumeric: true },
          { header: 'तारीख', widthWeight: 0.9, align: 'center', isNumeric: true },
          { header: 'व्यवहार प्रकार', widthWeight: 1.5, align: 'left', isNumeric: false },
          { header: 'FD पावती क्र.', widthWeight: 1.25, align: 'center', isNumeric: true },
          { header: 'खातेदाराचे नाव', widthWeight: 1.8, align: 'left', isNumeric: false },
          { header: 'रक्कम ₹', widthWeight: 1.15, align: 'right', isNumeric: true },
          { header: 'स्क्रॉल', widthWeight: 0.55, align: 'center', isNumeric: true },
          { header: 'स्थिती', widthWeight: 0.85, align: 'center', isNumeric: false },
        ],
        rows,
        emptyMessage: 'निवडलेल्या कालावधीत FD व्हाउचर नोंदी आढळल्या नाहीत.',
        closingBannerText: `एकूण व्हाउचर : ${filteredVoucherPassing.length}  |  मंजूर : ${approvedCnt}  |  प्रलंबित : ${pendingCnt}  |  एकूण : ₹ ${fmtCur(totalAmt)}`,
        footerLeftText: `मुदत ठेव व्हाउचर पासिंग | ${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
      },
    };
  }

  // 3. DeletedEntries
  if (reportType === 'DeletedEntries') {
    const totalDel = filteredDeletedEntries.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const rows: any[] = filteredDeletedEntries.map((d, idx) => ({
      rowKind: 'data',
      cells: [
        String(idx + 1),
        d.deletedDate || '-',
        d.deleteType || '-',
        d.accountNo || '-',
        d.voucherNo || '-',
        fmtCur(d.amount),
        d.deletedBy || '-',
        d.rollbackInfo || '-',
        d.reasonOrDetails || '-',
      ],
    }));
    if (filteredDeletedEntries.length > 0) {
      rows.push({
        rowKind: 'grand-total',
        cells: ['', '', '', '', 'एकूण रद्द रक्कम :', fmtCur(totalDel), '', '', ''],
      });
    }
    return {
      endpoint: '/api/ReportPdf/TabularReport',
      filename: `FdDeletedEntries_${format}_${orientTag}_${fromDate}_to_${toDate}.pdf`,
      payload: {
        ...baseMeta,
        reportTitle: 'मुदत ठेव रद्द नोंदी व रोलबॅक अहवाल (DELETED FD AUDIT)',
        leftMetaLabel: 'एकूण रद्द नोंदी',
        leftMetaValue: String(filteredDeletedEntries.length),
        rightMetaLabel: 'कालावधी',
        rightMetaValue: `${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
        filePrefix: 'FdDeletedEntries',
        kpis: [
          { label: 'एकूण रद्द नोंदी', value: String(filteredDeletedEntries.length) },
          { label: 'एकूण रद्द रक्कम', value: `₹ ${fmtCur(totalDel)}` },
        ],
        columns: [
          { header: '#', widthWeight: 0.4, align: 'center', isNumeric: true },
          { header: 'रद्द दिनांक', widthWeight: 1.15, align: 'center', isNumeric: true },
          { header: 'रद्द नोंद प्रकार', widthWeight: 1.3, align: 'left', isNumeric: false },
          { header: 'FD पावती क्र.', widthWeight: 1.2, align: 'center', isNumeric: true },
          { header: 'व्हाउचर क्र.', widthWeight: 1.2, align: 'center', isNumeric: true },
          { header: 'रक्कम ₹', widthWeight: 1.0, align: 'right', isNumeric: true },
          { header: 'रद्दकर्ता', widthWeight: 0.85, align: 'center', isNumeric: false },
          { header: 'रोलबॅक', widthWeight: 0.9, align: 'center', isNumeric: false },
          { header: 'तपशील / शेरा', widthWeight: 1.65, align: 'left', isNumeric: false },
        ],
        rows,
        emptyMessage: 'निवडलेल्या कालावधीत रद्द FD नोंदी आढळल्या नाहीत.',
        closingBannerText: `एकूण रद्द नोंदी : ${filteredDeletedEntries.length}  |  एकूण रद्द रक्कम : ₹ ${fmtCur(totalDel)}`,
        footerLeftText: `मुदत ठेव रद्द नोंदी अहवाल | ${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
      },
    };
  }

  // 4. RenewedFD
  if (reportType === 'RenewedFD') {
    const oldSum = filteredRenewedData.reduce((s, r) => s + (Number(r.oldDepositAmount) || 0), 0);
    const reinvSum = filteredRenewedData.reduce((s, r) => s + (Number(r.reinvestedInterest) || 0), 0);
    const paidSum = filteredRenewedData.reduce((s, r) => s + (Number(r.interestPaidOut) || 0), 0);
    const newSum = filteredRenewedData.reduce((s, r) => s + (Number(r.newDepositAmount) || 0), 0);
    const newMatSum = filteredRenewedData.reduce((s, r) => s + (Number(r.newMaturityAmount) || 0), 0);
    const rows: any[] = filteredRenewedData.map((r, idx) => ({
      rowKind: 'data',
      cells: [
        String(idx + 1),
        formatDateDmy(r.renewalDate),
        r.customerName || '-',
        r.oldReceiptNo || r.oldLegacyAccountNumber || format14(r.oldAccountNo),
        fmtCur(r.oldDepositAmount),
        r.renewalOption || (r.isAutoRenewal ? 'ऑटो' : 'नियमित'),
        fmtCur(r.reinvestedInterest),
        fmtCur(r.interestPaidOut),
        r.newReceiptNo || r.newLegacyAccountNumber || format14(r.newAccountNo),
        r.newSchemeName || '-',
        fmtCur(r.newDepositAmount),
        fmtCur(r.newMaturityAmount),
      ],
    }));
    if (filteredRenewedData.length > 0) {
      rows.push({
        rowKind: 'grand-total',
        cells: [
          '', '', 'एकूण बेरीज :', '',
          fmtCur(oldSum), '', fmtCur(reinvSum), fmtCur(paidSum),
          '', '', fmtCur(newSum), fmtCur(newMatSum),
        ],
      });
    }
    return {
      endpoint: '/api/ReportPdf/TabularReport',
      filename: `FdRenewed_${format}_${orientTag}_${toDate}.pdf`,
      payload: {
        ...baseMeta,
        reportTitle: 'मुदत ठेव नूतनीकरण अहवाल (FD RENEWAL REPORT)',
        leftMetaLabel: 'एकूण नूतनीकरण',
        leftMetaValue: String(filteredRenewedData.length),
        rightMetaLabel: 'अहवाल',
        rightMetaValue: periodText.slice(0, 32),
        filePrefix: 'FdRenewed',
        kpis: [
          { label: 'एकूण नूतनीकरण पावत्या', value: String(filteredRenewedData.length) },
          { label: 'जुनी मुद्दल', value: `₹ ${fmtCur(oldSum)}` },
          { label: 'जमा / अदा व्याज', value: `₹ ${fmtCur(reinvSum)} / ₹ ${fmtCur(paidSum)}` },
          { label: 'नवीन मुद्दल / मुदतपूर्ती', value: `₹ ${fmtCur(newSum)} / ₹ ${fmtCur(newMatSum)}` },
        ],
        columns: [
          { header: '#', widthWeight: 0.38, align: 'center', isNumeric: true },
          { header: 'नूतनी. दि.', widthWeight: 0.85, align: 'center', isNumeric: true },
          { header: 'खातेदाराचे नाव', widthWeight: 1.55, align: 'left', isNumeric: false },
          { header: 'जुनी पावती', widthWeight: 0.95, align: 'center', isNumeric: true },
          { header: 'जुनी मुद्दल ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
          { header: 'प्रकार', widthWeight: 0.75, align: 'center', isNumeric: false },
          { header: 'जमा व्याज ₹', widthWeight: 0.85, align: 'right', isNumeric: true },
          { header: 'अदा व्याज ₹', widthWeight: 0.85, align: 'right', isNumeric: true },
          { header: 'नवीन पावती', widthWeight: 0.95, align: 'center', isNumeric: true },
          { header: 'नवीन योजना', widthWeight: 1.15, align: 'left', isNumeric: false },
          { header: 'नवीन मुद्दल ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
          { header: 'मुदतपूर्ती ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
        ],
        rows,
        emptyMessage: 'निवडलेल्या कालावधीत नूतनीकरण पावत्या आढळल्या नाहीत.',
        closingBannerText: `एकूण नूतनीकरण : ${filteredRenewedData.length}  |  जुनी मुद्दल : ₹ ${fmtCur(oldSum)}  |  नवीन मुद्दल : ₹ ${fmtCur(newSum)}`,
        footerLeftText: `मुदत ठेव नूतनीकरण अहवाल | ${branchName}`,
      },
    };
  }

  // 5. MigratedFD
  if (reportType === 'MigratedFD') {
    const depSum = filteredData.reduce((s, r) => s + (Number(r.depositAmount) || 0), 0);
    const matSum = filteredData.reduce((s, r) => s + (Number(r.maturityAmount) || 0), 0);
    const legIntSum = filteredData.reduce((s, r) => s + (Number(r.legacyAccruedInt) || 0), 0);
    const rows: any[] = filteredData.map((r, idx) => {
      const durText = r.durationValue && r.durationValue > 0
        ? `${r.durationValue}${r.durationType === 'Days' ? 'दि.' : r.durationType === 'Years' ? 'व.' : 'म.'}`
        : (r.durationInDays && r.durationInDays > 0 ? `${r.durationInDays}दि.` : '-');
      return {
        rowKind: 'data',
        cells: [
          String(idx + 1),
          format14(r.accountNo),
          r.legacyAccountNumber || '-',
          r.cifNo || '-',
          r.customerName || r.memberName || '-',
          r.schemeName || '-',
          formatDateDmy(r.openingDate),
          `${durText} @ ${r.interestRate || 0}%`,
          fmtCur(r.depositAmount),
          formatDateDmy(r.maturityDate),
          fmtCur(r.maturityAmount),
          fmtCur(r.legacyAccruedInt),
          r.statusAsOfDate || r.status || '-',
        ],
      };
    });
    if (filteredData.length > 0) {
      rows.push({
        rowKind: 'grand-total',
        cells: [
          '', '', '', '', `एकूण (${filteredData.length} खाती) :`, '', '', '',
          fmtCur(depSum), '', fmtCur(matSum), fmtCur(legIntSum), '',
        ],
      });
    }
    return {
      endpoint: '/api/ReportPdf/TabularReport',
      filename: `FdMigrated_${format}_${orientTag}_${asOfDate}.pdf`,
      payload: {
        ...baseMeta,
        reportTitle: 'स्थलांतरित मुदत ठेव यादी (MIGRATED FD REPORT)',
        leftMetaLabel: 'एकूण खाती',
        leftMetaValue: String(filteredData.length),
        rightMetaLabel: 'अखेर दिनांक',
        rightMetaValue: formatDateDmy(asOfDate),
        filePrefix: 'FdMigrated',
        kpis: [
          { label: 'एकूण स्थलांतरित खाती', value: String(filteredData.length) },
          { label: 'एकूण ठेव मुद्दल', value: `₹ ${fmtCur(depSum)}` },
          { label: 'एकूण मुदतपूर्ती रक्कम', value: `₹ ${fmtCur(matSum)}` },
          { label: 'एकूण मागील व्याज', value: `₹ ${fmtCur(legIntSum)}` },
        ],
        columns: [
          { header: '#', widthWeight: 0.38, align: 'center', isNumeric: true },
          { header: 'नवीन पावती', widthWeight: 1.15, align: 'center', isNumeric: true },
          { header: 'जुनी पावती', widthWeight: 0.72, align: 'center', isNumeric: true },
          { header: 'CIF नं.', widthWeight: 0.8, align: 'center', isNumeric: true },
          { header: 'खातेदाराचे नाव', widthWeight: 1.65, align: 'left', isNumeric: false },
          { header: 'योजना', widthWeight: 1.1, align: 'left', isNumeric: false },
          { header: 'ठेव दि.', widthWeight: 0.82, align: 'center', isNumeric: true },
          { header: 'कालावधी/दर', widthWeight: 0.85, align: 'center', isNumeric: true },
          { header: 'ठेव मुद्दल ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
          { header: 'मुदत दि.', widthWeight: 0.82, align: 'center', isNumeric: true },
          { header: 'मुदतपूर्ती ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
          { header: 'मागील व्याज ₹', widthWeight: 0.85, align: 'right', isNumeric: true },
          { header: 'स्थिती', widthWeight: 0.65, align: 'center', isNumeric: false },
        ],
        rows,
        emptyMessage: 'स्थलांतरित मुदत ठेव नोंदी आढळल्या नाहीत.',
        closingBannerText: `स्थलांतरित खाती : ${filteredData.length}  |  ठेव मुद्दल : ₹ ${fmtCur(depSum)}  |  मागील व्याज : ₹ ${fmtCur(legIntSum)}`,
        footerLeftText: `स्थलांतरित मुदत ठेव यादी | ${branchName}`,
      },
    };
  }

  // 6. Outstanding
  if (reportType === 'Outstanding') {
    const hasLegacy = filteredData.some((r) => Boolean(r.legacyAccountNumber));
    const depSum = filteredData.reduce((s, r) => s + (Number(r.depositAmount) || 0), 0);
    const postedIntSum = filteredData.reduce((s, r) => s + (Number(r.postedInterest) || 0), 0);
    const outSum = filteredData.reduce((s, r) => s + (Number(r.totalOutstandingWithInterest ?? r.depositAmount) || 0), 0);

    const columns: any[] = [
      { header: '#', widthWeight: 0.38, align: 'center', isNumeric: true },
      { header: 'FD पावती क्र.', widthWeight: 1.2, align: 'center', isNumeric: true },
    ];
    if (hasLegacy) columns.push({ header: 'जुनी पावती', widthWeight: 0.72, align: 'center', isNumeric: true });
    columns.push(
      { header: 'CIF नं.', widthWeight: 0.8, align: 'center', isNumeric: true },
      { header: 'खातेदाराचे नाव', widthWeight: 1.75, align: 'left', isNumeric: false },
      { header: 'योजना', widthWeight: 1.15, align: 'left', isNumeric: false },
      { header: 'ठेव दि.', widthWeight: 0.82, align: 'center', isNumeric: true },
      { header: 'ठेव मुद्दल ₹', widthWeight: 0.95, align: 'right', isNumeric: true },
      { header: 'पोस्ट व्याज ₹', widthWeight: 0.85, align: 'right', isNumeric: true },
      { header: 'मुद्दल+व्याज ₹', widthWeight: 1.0, align: 'right', isNumeric: true },
      { header: 'दर %', widthWeight: 0.55, align: 'center', isNumeric: true },
      { header: 'मुदत दि.', widthWeight: 0.82, align: 'center', isNumeric: true },
      { header: 'स्थिती', widthWeight: 0.72, align: 'center', isNumeric: false }
    );

    const rows: any[] = filteredData.map((r, idx) => {
      const cells = [
        String(idx + 1),
        `${format14(r.accountNo)}${r.isLegacyAccount ? ' [OB]' : ''}`,
      ];
      if (hasLegacy) cells.push(r.legacyAccountNumber || '-');
      cells.push(
        r.cifNo || '-',
        r.customerName || r.memberName || '-',
        r.schemeName || '-',
        formatDateDmy(r.openingDate),
        fmtCur(r.depositAmount),
        r.isInterestCapitalized && (r.postedInterest || 0) > 0 ? fmtCur(r.postedInterest) : '-',
        fmtCur(r.totalOutstandingWithInterest ?? r.depositAmount),
        `${r.interestRate || 0}%`,
        formatDateDmy(r.maturityDate),
        r.statusAsOfDate || r.status || '-'
      );
      return { rowKind: 'data', cells };
    });

    if (filteredData.length > 0) {
      const gtCells = ['', ''];
      if (hasLegacy) gtCells.push('');
      gtCells.push('', `एकूण (${filteredData.length} खाती) :`, '', '', fmtCur(depSum), fmtCur(postedIntSum), fmtCur(outSum), '', '', '');
      rows.push({ rowKind: 'grand-total', cells: gtCells });
    }

    return {
      endpoint: '/api/ReportPdf/TabularReport',
      filename: `FdOutstanding_${format}_${orientTag}_${asOfDate}.pdf`,
      payload: {
        ...baseMeta,
        reportTitle: 'मुदत ठेव बाकी अहवाल (FD OUTSTANDING)',
        leftMetaLabel: 'योजना',
        leftMetaValue: selectedSchemeName || 'सर्व योजना',
        rightMetaLabel: 'अखेर दिनांक',
        rightMetaValue: formatDateDmy(asOfDate),
        filePrefix: 'FdOutstanding',
        kpis: [
          { label: 'एकूण बाकी खाती', value: String(filteredData.length) },
          { label: 'एकूण ठेव मुद्दल', value: `₹ ${fmtCur(depSum)}` },
          { label: 'एकूण पोस्ट व्याज', value: `₹ ${fmtCur(postedIntSum)}` },
          { label: 'एकूण मुद्दल + व्याज', value: `₹ ${fmtCur(outSum)}` },
        ],
        columns,
        rows,
        emptyMessage: 'निवडलेल्या निकषांनुसार बाकी FD खाती आढळली नाहीत.',
        closingBannerText: `एकूण बाकी खाती : ${filteredData.length}  |  ठेव मुद्दल : ₹ ${fmtCur(depSum)}  |  मुद्दल + व्याज : ₹ ${fmtCur(outSum)}`,
        footerLeftText: `मुदत ठेव बाकी अहवाल | दि. ${formatDateDmy(asOfDate)} अखेर`,
      },
    };
  }

  // 7. Register / MaturityDue
  const isMaturity = reportType === 'MaturityDue';
  const hasLegacy = filteredData.some((r) => Boolean(r.legacyAccountNumber));
  const depSum = filteredData.reduce((s, r) => s + (Number(r.depositAmount) || 0), 0);
  const matSum = filteredData.reduce((s, r) => s + (Number(r.maturityAmount) || 0), 0);

  const columns: any[] = [
    { header: '#', widthWeight: 0.4, align: 'center', isNumeric: true },
    { header: 'FD पावती क्र.', widthWeight: 1.25, align: 'center', isNumeric: true },
  ];
  if (hasLegacy) columns.push({ header: 'जुनी पावती', widthWeight: 0.72, align: 'center', isNumeric: true });
  columns.push(
    { header: 'CIF नं.', widthWeight: 0.85, align: 'center', isNumeric: true },
    { header: 'खातेदाराचे नाव', widthWeight: 1.85, align: 'left', isNumeric: false },
    { header: 'योजना', widthWeight: 1.2, align: 'left', isNumeric: false },
    { header: 'ठेव दि.', widthWeight: 0.85, align: 'center', isNumeric: true },
    { header: 'ठेव रक्कम ₹', widthWeight: 1.0, align: 'right', isNumeric: true },
    { header: 'व्याज %', widthWeight: 0.6, align: 'center', isNumeric: true },
    { header: 'मुदतपूर्ती दि.', widthWeight: 0.85, align: 'center', isNumeric: true },
    { header: 'मुदतपूर्ती ₹', widthWeight: 1.0, align: 'right', isNumeric: true },
    { header: 'स्थिती', widthWeight: 0.75, align: 'center', isNumeric: false }
  );

  const rows: any[] = filteredData.map((r, idx) => {
    const cells = [String(idx + 1), format14(r.accountNo)];
    if (hasLegacy) cells.push(r.legacyAccountNumber || '-');
    cells.push(
      r.cifNo || '-',
      r.customerName || r.memberName || '-',
      r.schemeName || '-',
      formatDateDmy(r.openingDate),
      fmtCur(r.depositAmount),
      `${r.interestRate || 0}%`,
      formatDateDmy(r.maturityDate),
      fmtCur(r.maturityAmount),
      r.statusAsOfDate || r.status || '-'
    );
    return { rowKind: 'data', cells };
  });

  if (filteredData.length > 0) {
    const gtCells = ['', ''];
    if (hasLegacy) gtCells.push('');
    gtCells.push('', `एकूण (${filteredData.length} खाती) :`, '', '', fmtCur(depSum), '', '', fmtCur(matSum), '');
    rows.push({ rowKind: 'grand-total', cells: gtCells });
  }

  return {
    endpoint: '/api/ReportPdf/TabularReport',
    filename: `${isMaturity ? 'FdMaturityDue' : 'FdRegister'}_${format}_${orientTag}_${fromDate}_to_${toDate}.pdf`,
    payload: {
      ...baseMeta,
      reportTitle: isMaturity
        ? 'मुदतपूर्ती देय अहवाल (FD MATURITY DUE)'
        : 'मुदत ठेव नोंदवही (FD REGISTER)',
      leftMetaLabel: 'योजना',
      leftMetaValue: selectedSchemeName || 'सर्व योजना',
      rightMetaLabel: 'कालावधी',
      rightMetaValue: `${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
      filePrefix: isMaturity ? 'FdMaturityDue' : 'FdRegister',
      kpis: [
        { label: isMaturity ? 'एकूण देय खाती' : 'एकूण FD खाती', value: String(filteredData.length) },
        { label: 'एकूण ठेव रक्कम', value: `₹ ${fmtCur(depSum)}` },
        { label: 'एकूण मुदतपूर्ती रक्कम', value: `₹ ${fmtCur(matSum)}` },
        { label: 'योजना', value: selectedSchemeName || 'सर्व योजना' },
      ],
      columns,
      rows,
      emptyMessage: isMaturity
        ? 'निवडलेल्या कालावधीत मुदतपूर्ती देय ठेवी आढळल्या नाहीत.'
        : 'निवडलेल्या कालावधीत मुदत ठेव नोंदी आढळल्या नाहीत.',
      closingBannerText: `एकूण खाती : ${filteredData.length}  |  ठेव रक्कम : ₹ ${fmtCur(depSum)}  |  मुदतपूर्ती : ₹ ${fmtCur(matSum)}`,
      footerLeftText: `${isMaturity ? 'मुदतपूर्ती देय अहवाल' : 'मुदत ठेव नोंदवही'} | ${formatDateDmy(fromDate)} ते ${formatDateDmy(toDate)}`,
    },
  };
}
