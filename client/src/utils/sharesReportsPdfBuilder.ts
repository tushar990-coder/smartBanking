import { buildCleanAddressLine, CbsPaperPreset, formatDateDmy, parsePaperPreset } from './cbsPdfReportUtils';
import { getAmountInWordsMarathi } from './marathiWords';
export { cbsToolbarSelectStyles } from './savingReportsPdfBuilder';

export const fmtShareAmt = (n: number | null | undefined): string =>
  Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const buildSansthaMeta = (s: any) => ({
  sansthaName: s?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
  addressLine: buildCleanAddressLine(s),
  regNo: s?.registrationNo || '-',
  regDate: formatDateDmy(s?.registrationDate),
});

export interface MemberBalancePdfRow {
  memberId?: number;
  memberCode?: string;
  legacyMemberNo?: string;
  cifNo?: string;
  memberName?: string;
  balance?: number;
}

export function buildMemberBalanceTabularPayload(params: {
  sansthaDetail: any;
  branchName: string;
  ledgerName: string;
  asOfDate: string;
  rows: MemberBalancePdfRow[];
  paperPreset: CbsPaperPreset;
}) {
  const { format, orientation } = parsePaperPreset(params.paperPreset);
  const asOfText = formatDateDmy(params.asOfDate);
  const totalBalance = params.rows.reduce((sum, r) => sum + Number(r.balance || 0), 0);

  const columns = [
    { header: 'अ.क्र.', widthWeight: 0.5, align: 'center', isNumeric: true },
    { header: 'सभासद क्र.', widthWeight: 1.25, align: 'center', isNumeric: true },
    { header: 'जुना क्र.', widthWeight: 0.95, align: 'center', isNumeric: true },
    { header: 'सभासदाचे नाव', widthWeight: 3.1, align: 'left', isNumeric: false },
    { header: 'बाकी रक्कम (₹)', widthWeight: 1.45, align: 'right', isNumeric: true },
  ];

  const rows: Array<{ rowKind: string; cells: string[] }> = params.rows.map((r, idx) => ({
    rowKind: 'data',
    cells: [
      String(idx + 1),
      r.memberCode || String(r.memberId ?? '-'),
      r.legacyMemberNo || '-',
      r.memberName || '-',
      fmtShareAmt(r.balance),
    ],
  }));

  if (rows.length > 0) {
    rows.push({
      rowKind: 'grand-total',
      cells: ['', '', '', 'एकूण बेरीज :', `₹ ${fmtShareAmt(totalBalance)}`],
    });
  }

  return {
    ...buildSansthaMeta(params.sansthaDetail),
    branchName: params.branchName || 'सर्व शाखा',
    reportTitle: 'सभासद शेअर्स बाकी यादी',
    leftMetaLabel: 'लेजर',
    leftMetaValue: params.ledgerName || 'भाग भांडवल',
    rightMetaLabel: 'दिनांक पर्यंत',
    rightMetaValue: asOfText,
    kpis: [
      { label: 'एकूण सभासद', value: params.rows.length.toLocaleString('en-IN') },
      { label: 'एकूण शेअर्स / ठेव बाकी', value: `₹ ${fmtShareAmt(totalBalance)}` },
    ],
    columns,
    rows,
    emptyMessage: 'कोणतीही बाकी नोंद आढळली नाही.',
    closingBannerText: `एकूण सभासद : ${params.rows.length}  |  एकूण बाकी : ₹ ${fmtShareAmt(totalBalance)}`,
    showTally: false,
    singleLineRows: true,
    signatureMode: '3-tier',
    footerLeftText: `सभासद शेअर्स बाकी यादी | ${asOfText} पर्यंत`,
    filePrefix: 'MemberSharesBalanceList',
    format,
    orientation,
  };
}

export interface LabhanshListPdfRow {
  memberID?: number;
  memberNo?: string;
  legacyMemberNo?: string;
  memberName?: string;
  balance?: number;
}

export function buildLabhanshListTabularPayload(params: {
  sansthaDetail: any;
  branchName: string;
  ledgerName: string;
  asOfDate: string;
  rows: LabhanshListPdfRow[];
  paperPreset: CbsPaperPreset;
}) {
  const { format, orientation } = parsePaperPreset(params.paperPreset);
  const asOfText = formatDateDmy(params.asOfDate);
  const totalBalance = params.rows.reduce((sum, r) => sum + Number(r.balance || 0), 0);

  const columns = [
    { header: 'अ.क्र.', widthWeight: 0.5, align: 'center', isNumeric: true },
    { header: 'सभासद क्र.', widthWeight: 1.25, align: 'center', isNumeric: true },
    { header: 'जुना क्र.', widthWeight: 0.95, align: 'center', isNumeric: true },
    { header: 'सभासदाचे नाव', widthWeight: 3.1, align: 'left', isNumeric: false },
    { header: 'लाभांश रक्कम (₹)', widthWeight: 1.45, align: 'right', isNumeric: true },
  ];

  const rows: Array<{ rowKind: string; cells: string[] }> = params.rows.map((r, idx) => ({
    rowKind: 'data',
    cells: [
      String(idx + 1),
      r.memberNo || String(r.memberID ?? '-'),
      r.legacyMemberNo || '-',
      r.memberName || '-',
      fmtShareAmt(r.balance),
    ],
  }));

  if (rows.length > 0) {
    rows.push({
      rowKind: 'grand-total',
      cells: ['', '', '', 'एकूण बेरीज :', `₹ ${fmtShareAmt(totalBalance)}`],
    });
  }

  return {
    ...buildSansthaMeta(params.sansthaDetail),
    branchName: params.branchName || 'सर्व शाखा',
    reportTitle: 'सभासद लाभांश यादी',
    leftMetaLabel: 'लेजर',
    leftMetaValue: params.ledgerName || 'देणे लाभांश',
    rightMetaLabel: 'दिनांक पर्यंत',
    rightMetaValue: asOfText,
    kpis: [
      { label: 'एकूण सभासद', value: params.rows.length.toLocaleString('en-IN') },
      { label: 'एकूण देय लाभांश', value: `₹ ${fmtShareAmt(totalBalance)}` },
    ],
    columns,
    rows,
    emptyMessage: 'कोणतीही लाभांश नोंद आढळली नाही.',
    closingBannerText: `एकूण सभासद : ${params.rows.length}  |  एकूण लाभांश : ₹ ${fmtShareAmt(totalBalance)}`,
    showTally: false,
    singleLineRows: true,
    signatureMode: '3-tier',
    footerLeftText: `सभासद लाभांश यादी | ${asOfText} पर्यंत`,
    filePrefix: 'SabhasadLabhanshYadi',
    format,
    orientation,
  };
}

export interface ShareCertRegisterPdfRow {
  certificateId?: number;
  certificateNo?: string;
  issueDate?: string;
  memberNo?: string;
  legacyMemberNo?: string;
  memberName?: string;
  fromShareNo?: number;
  toShareNo?: number;
  numberOfShares?: number;
  totalAmount?: number;
  status?: string;
}

const getStatusLabelMr = (status?: string): string => {
  if (status === 'Active' || status === 'Issued' || status === 'OpeningBalance') return 'सक्रिय';
  if (status === 'PendingApproval') return 'प्रलंबित';
  if (status === 'Transferred') return 'हस्तांतरित';
  if (status === 'Surrendered') return 'समर्पित';
  if (status === 'Cancelled') return 'रद्द';
  return status || '-';
};

export function buildShareCertificateRegisterTabularPayload(params: {
  sansthaDetail: any;
  branchName: string;
  statusLabel: string;
  periodText: string;
  rows: ShareCertRegisterPdfRow[];
  totalActiveShares: number;
  totalActiveCapital: number;
  paperPreset: CbsPaperPreset;
}) {
  const { format, orientation } = parsePaperPreset(params.paperPreset);

  const columns = [
    { header: 'अ.क्र.', widthWeight: 0.45, align: 'center', isNumeric: true },
    { header: 'प्रमाणपत्र क्र.', widthWeight: 1.15, align: 'center', isNumeric: true },
    { header: 'वाटप दि.', widthWeight: 0.9, align: 'center', isNumeric: true },
    { header: 'सभासद क्र.', widthWeight: 1.0, align: 'center', isNumeric: true },
    { header: 'जुना क्र.', widthWeight: 0.72, align: 'center', isNumeric: true },
    { header: 'सभासदाचे नाव', widthWeight: 2.35, align: 'left', isNumeric: false },
    { header: 'शेअर क्र.', widthWeight: 1.05, align: 'center', isNumeric: true },
    { header: 'शेअर्स', widthWeight: 0.65, align: 'right', isNumeric: true },
    { header: 'भागभांडवल (₹)', widthWeight: 1.2, align: 'right', isNumeric: true },
    { header: 'स्थिती', widthWeight: 0.78, align: 'center', isNumeric: false },
  ];

  const rows: Array<{ rowKind: string; cells: string[] }> = params.rows.map((c, idx) => ({
    rowKind: 'data',
    cells: [
      String(idx + 1),
      c.certificateNo || '-',
      formatDateDmy(c.issueDate),
      c.memberNo || '-',
      c.legacyMemberNo || '-',
      c.memberName || '-',
      `${c.fromShareNo ?? 0}-${c.toShareNo ?? 0}`,
      String(c.numberOfShares ?? 0),
      fmtShareAmt(c.totalAmount),
      getStatusLabelMr(c.status),
    ],
  }));

  if (rows.length > 0) {
    rows.push({
      rowKind: 'grand-total',
      cells: [
        '',
        '',
        '',
        '',
        '',
        '',
        'एकूण सक्रिय :',
        params.totalActiveShares.toLocaleString('en-IN'),
        `₹ ${fmtShareAmt(params.totalActiveCapital)}`,
        '',
      ],
    });
  }

  return {
    ...buildSansthaMeta(params.sansthaDetail),
    branchName: params.branchName || 'सर्व शाखा',
    reportTitle: 'अधिकृत शेअर प्रमाणपत्र नोंदवही',
    leftMetaLabel: 'स्थिती',
    leftMetaValue: params.statusLabel || 'सर्व',
    rightMetaLabel: 'कालावधी',
    rightMetaValue: params.periodText || 'सर्व नोंदी',
    kpis: [
      { label: 'एकूण प्रमाणपत्रे', value: params.rows.length.toLocaleString('en-IN') },
      { label: 'सक्रिय शेअर्स', value: params.totalActiveShares.toLocaleString('en-IN') },
      { label: 'सक्रिय भागभांडवल', value: `₹ ${fmtShareAmt(params.totalActiveCapital)}` },
    ],
    columns,
    rows,
    emptyMessage: 'कोणतेही शेअर प्रमाणपत्र सापडले नाही.',
    closingBannerText: `एकूण प्रमाणपत्रे : ${params.rows.length}  |  सक्रिय शेअर्स : ${params.totalActiveShares}  |  सक्रिय भागभांडवल : ₹ ${fmtShareAmt(params.totalActiveCapital)}`,
    showTally: false,
    singleLineRows: true,
    signatureMode: '3-tier',
    footerLeftText: `अधिकृत शेअर प्रमाणपत्र नोंदवही | ${params.periodText || 'सर्व नोंदी'}`,
    filePrefix: 'ShareCertificateRegister',
    format,
    orientation,
  };
}

export function buildSharesKhatavaniPayload(params: {
  sansthaDetail: any;
  branchName?: string;
  fromDate: string;
  toDate: string;
  ledgerLabel: string;
  reportData: any;
  paperPreset: CbsPaperPreset;
}) {
  const { format, orientation } = parsePaperPreset(params.paperPreset);
  const rd = params.reportData || {};
  const openingBalance = Number(rd.openingBalance || 0);
  const closingBalance = Number(rd.closingBalance || 0);
  const totalDebit = Number(rd.totalDebit || 0);
  const totalCredit = Number(rd.totalCredit || 0);

  const txRows = Array.isArray(rd.transactions) ? rd.transactions : [];
  const transactions = [
    {
      srNoText: '-',
      dateText: formatDateDmy(params.fromDate),
      voucherNo: '-',
      particulars: 'आरंभीची शिल्लक (Opening Balance)',
      debit: 0,
      credit: 0,
      balance: openingBalance,
      isOpening: true,
    },
    ...txRows.map((tx: any, idx: number) => ({
      srNoText: String(idx + 1),
      dateText: formatDateDmy(tx.date || tx.voucherDate),
      voucherNo: tx.voucherNo || '-',
      particulars: tx.particulars || tx.narration || '-',
      debit: Number(tx.debit ?? tx.debitAmount ?? 0),
      credit: Number(tx.credit ?? tx.creditAmount ?? 0),
      balance: Number(tx.balance ?? tx.runningBalance ?? 0),
      isOpening: false,
    })),
  ];

  return {
    ...buildSansthaMeta(params.sansthaDetail),
    branchName: params.branchName || 'मुख्य शाखा',
    fromDate: params.fromDate,
    toDate: params.toDate,
    format,
    orientation,
    memberNo: rd.memberNo || rd.memberCode || '-',
    legacyMemberNo: rd.legacyMemberNo || '',
    cifNo: rd.cifNo || '',
    memberName: rd.memberName || '-',
    ledgerName: rd.ledgerName || params.ledgerLabel || 'भाग भांडवल',
    openingBalance,
    totalDebit,
    totalCredit,
    closingBalance,
    transactions,
    closingBannerText: `आरंभी : ₹ ${fmtShareAmt(openingBalance)}  |  नावे : ₹ ${fmtShareAmt(totalDebit)}  |  जमा : ₹ ${fmtShareAmt(totalCredit)}  |  अखेरची शेअर्स बाकी : ₹ ${fmtShareAmt(closingBalance)}`,
  };
}

export function buildLabhanshKhatavaniPayload(params: {
  sansthaDetail: any;
  branchName: string;
  reportData: any;
  paperPreset: CbsPaperPreset;
}) {
  const { format, orientation } = parsePaperPreset(params.paperPreset);
  const rd = params.reportData || {};
  const openingBalance = Number(rd.openingBalance || 0);
  const openingBalanceType = rd.openingBalanceType || 'Cr';
  const closingBalance = Number(rd.closingBalance || 0);
  const closingBalanceType = rd.closingBalanceType || 'Cr';
  const totalDebit = Number(rd.totalDebit || 0);
  const totalCredit = Number(rd.totalCredit || 0);

  const contactParts = [rd.mobileNo, rd.village || rd.address].filter(Boolean);
  const txRows = Array.isArray(rd.transactions) ? rd.transactions : [];
  const transactions = [
    {
      srNoText: '-',
      dateText: formatDateDmy(rd.fromDate),
      voucherNo: '-',
      modeText: 'आरंभी शिल्लक',
      particulars: 'आरंभीची देय लाभांश शिल्लक (Opening Balance)',
      financialYear: null,
      dividendPercentage: null,
      debit: 0,
      credit: 0,
      balance: openingBalance,
      balanceType: openingBalanceType,
      isOpening: true,
    },
    ...txRows.map((tx: any, idx: number) => ({
      srNoText: String(idx + 1),
      dateText: formatDateDmy(tx.voucherDate),
      voucherNo: tx.voucherNo || '-',
      modeText: tx.paymentMode || tx.voucherType || '-',
      particulars: tx.particulars || '-',
      financialYear: tx.financialYear || null,
      dividendPercentage: tx.dividendPercentage ?? null,
      debit: Number(tx.debitAmount || 0),
      credit: Number(tx.creditAmount || 0),
      balance: Number(tx.runningBalance || 0),
      balanceType: tx.balanceType || 'Cr',
      isOpening: false,
    })),
  ];

  return {
    ...buildSansthaMeta(params.sansthaDetail),
    branchName: params.branchName || rd.branchName || 'मुख्य शाखा',
    fromDate: rd.fromDate,
    toDate: rd.toDate,
    format,
    orientation,
    memberNo: rd.memberNo || '-',
    legacyMemberNo: rd.legacyMemberNo || '',
    cifNo: rd.cifNo || '',
    memberName: rd.memberName || '-',
    contactText: contactParts.join(' | ') || '-',
    ledgerName: rd.ledgerName || 'देणे लाभांश',
    totalShareCount: Number(rd.totalShareCount || 0),
    totalShareCapital: Number(rd.totalShareCapital || 0),
    openingBalance,
    openingBalanceType,
    totalDebit,
    totalCredit,
    closingBalance,
    closingBalanceType,
    transactions,
    closingBannerText: `एकूण शेअर्स : ${Number(rd.totalShareCount || 0)}  |  वाटप (Dr) : ₹ ${fmtShareAmt(totalDebit)}  |  जमा (Cr) : ₹ ${fmtShareAmt(totalCredit)}  |  अखेरची देय शिल्लक : ₹ ${fmtShareAmt(closingBalance)} ${closingBalanceType}`,
  };
}

export function buildShareCertificatePdfPayload(params: {
  sanstha: any;
  certificate: any;
  isDuplicate: boolean;
  paperBgColor: string;
}) {
  const s = params.sanstha || {};
  const c = params.certificate || {};

  const addrParts: string[] = [];
  const baseAddr = buildCleanAddressLine(s, 'मुख्य कार्यालय');
  if (baseAddr) addrParts.push(baseAddr);
  if (s?.pinCode && !baseAddr.includes(String(s.pinCode))) {
    addrParts.push(`- ${s.pinCode}`);
  }

  const contactParts: string[] = [];
  if (s?.contactNo) contactParts.push(`फोन: ${s.contactNo}`);
  if (s?.email) contactParts.push(`ई-मेल: ${s.email}`);

  const memberAddrParts = [
    c.memberAddress || c.village || 'संस्थेच्या कार्यक्षेत्रातील रहिवासी',
    c.taluka ? `ता. ${c.taluka}` : '',
    c.district ? `जि. ${c.district}` : '',
  ].filter(Boolean);

  const mobOccParts: string[] = [];
  mobOccParts.push(c.mobileNo || '-');
  if (c.occupation) mobOccParts.push(`(${c.occupation})`);
  if (c.age) mobOccParts.push(`वय: ${c.age}`);

  const membershipClassLabel =
    c.membershipType === 'Associate'
      ? 'सह-सभासद (वर्ग ब)'
      : c.membershipType === 'Nominal'
        ? 'नाममात्र (वर्ग क)'
        : 'नियमित सभासद (वर्ग अ)';

  const nomineeText = c.nomineeName
    ? `${c.nomineeName}${c.nomineeRelation ? ` (${c.nomineeRelation})` : ''}`
    : '';

  const faceValue = Number(c.faceValue || 0);
  const totalAmount = Number(c.totalAmount || 0);

  return {
    sansthaName: s?.sansthaName || 'आदर्श नागरिक सहकारी पतसंस्था मर्यादित',
    addressLine: addrParts.join(' '),
    contactLine: contactParts.join('  |  '),
    regNo: s?.registrationNo || '-',
    regDate: s?.registrationDate ? formatDateDmy(s.registrationDate) : '-',
    branchName: c.branchName || '',
    certificateNo: c.certificateNo || '-',
    issueDateText: formatDateDmy(c.issueDate),
    memberNo: c.memberNo || '-',
    legacyMemberNo: c.legacyMemberNo || '',
    accountNo: c.accountNo || '-',
    cifNo: c.cifNo || '',
    memberName: c.memberName || '-',
    memberNameEng: c.memberNameEng || '',
    fatherHusbandName: c.fatherHusbandName || '',
    addressText: memberAddrParts.join(', '),
    mobileOccupationAgeText: mobOccParts.join(' '),
    membershipClassLabel,
    nomineeText,
    jointMemberNames: c.jointMemberNames || '',
    fromShareNo: Number(c.fromShareNo || 0),
    toShareNo: Number(c.toShareNo || 0),
    numberOfShares: Number(c.numberOfShares || 0),
    faceValue,
    faceValueWords: getAmountInWordsMarathi(faceValue),
    totalAmount,
    amountInWords: getAmountInWordsMarathi(totalAmount),
    status: c.status || 'Active',
    isDuplicate: Boolean(params.isDuplicate),
    paperBgColor: params.paperBgColor || '#FFFDF5',
  };
}
