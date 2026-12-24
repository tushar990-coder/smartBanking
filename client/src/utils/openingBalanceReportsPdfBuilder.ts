import { buildCleanAddressLine, CbsPaperPreset, formatDateDmy, parsePaperPreset } from './cbsPdfReportUtils';

export const fmtObAmt = (n: number | null | undefined): string =>
  Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtSignedAmt = (n: number | null | undefined): string => {
  const v = Number(n || 0);
  if (Math.abs(v) < 0.005) return '0.00';
  return v < 0 ? `-${fmtObAmt(Math.abs(v))}` : fmtObAmt(v);
};

const buildSansthaMeta = (s: any) => ({
  sansthaName: s?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
  addressLine: buildCleanAddressLine(s),
  regNo: s?.registrationNo || '-',
  regDate: formatDateDmy(s?.registrationDate),
});

interface TabularColumnDef {
  header: string;
  widthWeight: number;
  align: 'left' | 'center' | 'right';
  isNumeric: boolean;
}

interface TabularRowDef {
  rowKind: 'data' | 'group-header' | 'subtotal' | 'grand-total';
  groupTitle?: string;
  cells: string[];
}

export interface ObSummaryBuildParams {
  sansthaDetail: any;
  branchName: string;
  fyCode: string;
  cutoffDisplay: string;
  signatureTier: '3-tier' | '4-tier';
  paperPreset: CbsPaperPreset;
  summaryData: any;
}

export function buildObSummaryTabularPayload(p: ObSummaryBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const tb = p.summaryData?.trialBalanceCheck || {};
  const modules: any[] = Array.isArray(p.summaryData?.modules) ? p.summaryData.modules : [];
  const totalAccounts = modules
    .filter((m) => !['cash', 'bank', 'branch-ledger', 'customer'].includes(m.moduleKey))
    .reduce((s, m) => s + Number(m.accountCount || 0), 0);

  const columns: TabularColumnDef[] = [
    { header: '#', widthWeight: 0.42, align: 'center', isNumeric: true },
    { header: 'मॉड्यूल नाव', widthWeight: 2.55, align: 'left', isNumeric: false },
    { header: 'बाजू', widthWeight: 0.62, align: 'center', isNumeric: false },
    { header: 'खाती', widthWeight: 0.78, align: 'right', isNumeric: true },
    { header: 'मॉड्यूल शिल्लक (₹)', widthWeight: 1.55, align: 'right', isNumeric: true },
    { header: 'व्याज / लाभांश / घसारा (₹)', widthWeight: 1.75, align: 'right', isNumeric: true },
    { header: 'GL ओपनिंग (₹)', widthWeight: 1.50, align: 'right', isNumeric: true },
    { header: 'तफावत (₹)', widthWeight: 1.25, align: 'right', isNumeric: true },
  ];

  const rows: TabularRowDef[] = modules.map((m, idx) => {
    let modAmtText = `₹ ${fmtObAmt(m.principalTotal)}`;
    if (m.moduleKey === 'branch-ledger') modAmtText += ' (Dr)';
    else if (m.moduleKey === 'bank' && m.balanceSide === 'Cr') modAmtText += ' (OD)';
    else if (m.moduleKey === 'cash' && m.balanceSide === 'Cr') modAmtText += ' (Cr!)';

    let secText = '-';
    if (Number(m.secondaryTotal || 0) > 0) {
      secText = `₹ ${fmtObAmt(m.secondaryTotal)}`;
      if (m.interestGlTotal !== undefined && m.interestGlTotal !== null) {
        secText += m.isInterestMatched
          ? ' (GL OK)'
          : ` (±${fmtObAmt(Math.abs(Number(m.interestDifference || 0)))})`;
      }
    } else if (m.interestGlTotal !== undefined && m.interestGlTotal !== null && Math.abs(Number(m.interestGlTotal || 0)) > 0) {
      secText = m.isInterestInfoOnly
        ? `GL: ${fmtObAmt(m.interestGlTotal)}`
        : `0.00 (GL: ${fmtObAmt(m.interestGlTotal)})`;
    }

    let glText = `₹ ${fmtObAmt(m.glOpeningTotal)}`;
    if (m.moduleKey === 'branch-ledger') glText += ' (Cr)';

    const diffText = !m.hasGlComparison
      ? 'थेट GL'
      : m.isMatched
      ? '0.00'
      : fmtSignedAmt(m.difference);

    const modLabel = m.titleEn ? `${m.titleMr} (${m.titleEn})` : m.titleMr;

    return {
      rowKind: 'data',
      cells: [
        String(idx + 1),
        modLabel,
        m.balanceSide || '-',
        Number(m.accountCount || 0).toLocaleString('en-IN'),
        modAmtText,
        secText,
        glText,
        diffText,
      ],
    };
  });

  if (rows.length > 0) {
    rows.push({
      rowKind: 'grand-total',
      cells: [
        '',
        'तेरीज एकूण (GL Dr / Cr) :',
        'Dr/Cr',
        Number(tb.totalLedgers || 0).toLocaleString('en-IN'),
        `₹ ${fmtObAmt(tb.totalDebit)}`,
        Number(tb.contraTotalAmount || 0) > 0 ? `Contra: ₹ ${fmtObAmt(tb.contraTotalAmount)}` : '-',
        `₹ ${fmtObAmt(tb.totalCredit)}`,
        tb.isBalanced ? '0.00' : fmtSignedAmt(tb.difference),
      ],
    });
  }

  const warningParts: string[] = [];
  if (Number(tb.excludedIncomeExpenseCount || 0) > 0) {
    warningParts.push(`उत्पन्न/खर्च OB वगळले: ${tb.excludedIncomeExpenseCount} खाती`);
  }
  if (Number(tb.contraTotalAmount || 0) > 0) {
    warningParts.push(`विपरीत (Contra): ${tb.contraLedgerCount || 1} लेजर (₹ ${fmtObAmt(tb.contraTotalAmount)})`);
  }
  if (!tb.isBalanced && tb.shortfallSummary) {
    warningParts.push(String(tb.shortfallSummary));
  }

  const periodText = p.cutoffDisplay
    ? `${p.cutoffDisplay} अखेर`
    : p.fyCode || 'आरंभिक शिल्लक';

  return {
    ...buildSansthaMeta(p.sansthaDetail),
    branchName: p.branchName || 'सर्व शाखा',
    reportTitle: 'एकत्रित आरंभिक शिल्लक ताळमेळ',
    leftMetaLabel: 'आर्थिक वर्ष',
    leftMetaValue: p.fyCode || '-',
    rightMetaLabel: 'दिनांक अखेर',
    rightMetaValue: periodText,
    draftWarningBanner: warningParts.length > 0 ? warningParts.join(' | ') : undefined,
    kpis: [
      { label: 'एकूण स्थलांतरित खाती', value: `${totalAccounts.toLocaleString('en-IN')} (GL: ${Number(tb.totalLedgers || 0)})` },
      { label: 'एकूण GL नावे (Dr)', value: `₹ ${fmtObAmt(tb.totalDebit)}` },
      { label: 'एकूण GL जमा (Cr)', value: `₹ ${fmtObAmt(tb.totalCredit)}` },
      { label: 'ताळेबंद संतुलन', value: tb.isBalanced ? 'संतुलित (₹ 0.00)' : `तफावत: ₹ ${fmtObAmt(Math.abs(Number(tb.difference || 0)))}` },
    ],
    columns,
    rows,
    emptyMessage: 'आरंभिक शिल्लक सारांश डेटा उपलब्ध नाही.',
    closingBannerText: `GL नावे (Dr) : ₹ ${fmtObAmt(tb.totalDebit)}  |  GL जमा (Cr) : ₹ ${fmtObAmt(tb.totalCredit)}`,
    showTally: true,
    isTallied: Boolean(tb.isBalanced),
    tallyDiffAmount: Math.abs(Number(tb.difference || 0)),
    singleLineRows: true,
    signatureMode: p.signatureTier,
    footerLeftText: `एकत्रित आरंभिक शिल्लक ताळमेळ | ${periodText}`,
    filePrefix: 'OpeningBalanceSummary',
    format,
    orientation,
  };
}

export interface ObBalanceSheetBuildParams {
  sansthaDetail: any;
  branchName: string;
  fyCode: string;
  toDateIso: string;
  signatureTier: '3-tier' | '4-tier';
  paperPreset: CbsPaperPreset;
  reportData: any;
}

export function buildObBalanceSheetPdfPayload(p: ObBalanceSheetBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const rd = p.reportData || {};

  const flattenNodes = (nodes: any[], level = 0, out: any[] = []): any[] => {
    for (const n of nodes || []) {
      const prefix = n.isGroup
        ? n.displayOrder && n.displayOrder > 0
          ? `${n.displayOrder} - `
          : n.code
          ? `${n.code} - `
          : ''
        : n.code || n.id
        ? `${n.code || n.id} - `
        : '';
      out.push({
        label: `${prefix}${n.name || '-'}`,
        level,
        isGroup: Boolean(n.isGroup),
        isMemo: false,
        prevAmount: 0,
        currAmount: Number(n.amount || 0),
      });
      if (Array.isArray(n.children) && n.children.length > 0) {
        flattenNodes(n.children, level + 1, out);
      }
    }
    return out;
  };

  const excluded: any[] = Array.isArray(rd.excludedOpeningLedgers) ? rd.excludedOpeningLedgers : [];
  let draftWarningBanner: string | undefined;
  if (excluded.length > 0) {
    draftWarningBanner = `ऑडिट सूचना: ${excluded.length} उत्पन्न/खर्च खात्यांवर आरंभिक शिल्लक (निव्वळ: ₹ ${fmtObAmt(rd.excludedOpeningNetDifference)}) — ताळेबंदातून वगळली.`;
  } else if (rd.isAsOfSnapshotMode) {
    draftWarningBanner = `मध्यवर्ष As-Of स्नॅपशॉट: ${formatDateDmy(p.toDateIso)} अखेरचे मंजूर व्यवहार व नफा/तोटा समाविष्ट.`;
  }

  const lockStatusText = rd.isOpeningBalanceLocked
    ? `लॉक (Verified${rd.openingBalanceLockedOn ? ` - ${formatDateDmy(rd.openingBalanceLockedOn)}` : ''})`
    : 'अनलॉक (Unverified)';

  return {
    ...buildSansthaMeta(p.sansthaDetail),
    branchName: p.branchName || 'सर्व शाखा',
    financialYearCode: p.fyCode || '',
    toDate: p.toDateIso || '',
    variant: 'standard',
    openingOnly: true,
    draftWarningBanner,
    openingLockStatusText: lockStatusText,
    signatureMode: p.signatureTier,
    authorizedCapitalPrev: 0,
    authorizedCapitalCurr: Number(rd.authorizedCapital?.currentYearAmount || 0),
    liabilityRows: flattenNodes(rd.liabilities || []),
    assetRows: flattenNodes(rd.assets || []),
    totalPrevLiabilities: 0,
    totalLiabilities: Number(rd.totalLiabilities || 0),
    totalPrevAssets: 0,
    totalAssets: Number(rd.totalAssets || 0),
    format,
    orientation,
  };
}

export interface ObModuleBuildParams {
  moduleKey: string;
  titleMr: string;
  sansthaDetail: any;
  branchName: string;
  fyCode: string;
  cutoffDisplay: string;
  filterLabel?: string;
  filterValue?: string;
  agentValue?: string;
  statusFilter: string;
  signatureTier: '3-tier' | '4-tier';
  paperPreset: CbsPaperPreset;
  rows: any[];
  totals?: Record<string, any>;
  isFiltered: boolean;
}

const formatGlMatchTag = (diffVal: number | null | undefined): string => {
  if (diffVal === undefined || diffVal === null) return '';
  return Math.abs(Number(diffVal)) <= 0.5 ? 'जुळले' : `तफावत: ₹ ${fmtObAmt(diffVal)}`;
};

export function buildObModuleTabularPayload(p: ObModuleBuildParams) {
  const { format, orientation } = parsePaperPreset(p.paperPreset);
  const rows = p.rows || [];
  const t = p.totals || {};

  let columns: TabularColumnDef[] = [];
  let tableRows: TabularRowDef[] = [];
  let kpis: Array<{ label: string; value: string }> = [];
  let closingBannerText = '';
  let showTally = false;
  let isTallied = true;
  let tallyDiffAmount = 0;

  switch (p.moduleKey) {
    case 'saving': {
      const sumOb = rows.reduce((s, r) => s + Number(r.openingBalance || 0), 0);
      const sumCur = rows.reduce((s, r) => s + Number(r.currentBalance || 0), 0);
      columns = [
        { header: '#', widthWeight: 0.4, align: 'center', isNumeric: true },
        { header: 'खाते क्र.', widthWeight: 1.25, align: 'center', isNumeric: true },
        { header: 'जुना क्र.', widthWeight: 0.72, align: 'center', isNumeric: true },
        { header: 'CIF', widthWeight: 0.9, align: 'center', isNumeric: true },
        { header: 'खातेदाराचे नाव', widthWeight: 2.35, align: 'left', isNumeric: false },
        { header: 'योजना', widthWeight: 1.4, align: 'left', isNumeric: false },
        { header: 'उघडले दि.', widthWeight: 0.92, align: 'center', isNumeric: true },
        { header: 'दर%', widthWeight: 0.52, align: 'center', isNumeric: true },
        { header: 'आरंभिक शिल्लक (₹)', widthWeight: 1.2, align: 'right', isNumeric: true },
        { header: 'सध्याची शिल्लक (₹)', widthWeight: 1.2, align: 'right', isNumeric: true },
        { header: 'स्थिती', widthWeight: 0.72, align: 'center', isNumeric: false },
      ];
      tableRows = rows.map((r, i) => ({
        rowKind: 'data',
        cells: [
          String(i + 1),
          r.accountNo || '-',
          r.legacyAccountNo || '-',
          r.cifNo || '-',
          r.customerName || '-',
          r.schemeName || '-',
          formatDateDmy(r.openingDate),
          `${r.interestRate ?? 0}%`,
          fmtObAmt(r.openingBalance),
          fmtObAmt(r.currentBalance),
          r.status || '-',
        ],
      }));
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', '', '', '', 'एकूण बेरीज :', '', `₹ ${fmtObAmt(sumOb)}`, `₹ ${fmtObAmt(sumCur)}`, ''],
        });
      }
      const glVal = !p.isFiltered && t.savingLiabilityGl !== undefined ? Number(t.savingLiabilityGl) : null;
      const glDiff = !p.isFiltered && t.savingLiabilityDiff !== undefined ? Number(t.savingLiabilityDiff) : null;
      kpis = [
        { label: 'एकूण खाती', value: rows.length.toLocaleString('en-IN') },
        { label: 'आरंभिक बचत शिल्लक (Cr)', value: `₹ ${fmtObAmt(sumOb)}` },
        { label: 'सध्याची शिल्लक', value: `₹ ${fmtObAmt(sumCur)}` },
        ...(glVal !== null ? [{ label: 'बचत GL तुलना', value: `₹ ${fmtObAmt(glVal)} (${formatGlMatchTag(glDiff)})` }] : []),
      ];
      closingBannerText = `एकूण खाती : ${rows.length}  |  आरंभिक शिल्लक : ₹ ${fmtObAmt(sumOb)}  |  सध्याची शिल्लक : ₹ ${fmtObAmt(sumCur)}${glVal !== null ? `  |  GL : ₹ ${fmtObAmt(glVal)} (${formatGlMatchTag(glDiff)})` : ''}`;
      break;
    }

    case 'fd': {
      const sumDep = rows.reduce((s, r) => s + Number(r.depositAmount || 0), 0);
      const sumCapInt = rows.reduce((s, r) => s + Number(r.capitalizedInterest || 0), 0);
      const sumCap = rows.reduce((s, r) => s + Number(r.capitalizedTotal || r.depositAmount || 0), 0);
      const sumProv = rows.reduce((s, r) => s + Number(r.provisionInterest || 0), 0);
      const sumMat = rows.reduce((s, r) => s + Number(r.maturityAmount || 0), 0);
      columns = [
        { header: '#', widthWeight: 0.34, align: 'center', isNumeric: true },
        { header: 'पावती क्र.', widthWeight: 1.05, align: 'center', isNumeric: true },
        { header: 'जुनी', widthWeight: 0.56, align: 'center', isNumeric: true },
        { header: 'CIF', widthWeight: 0.72, align: 'center', isNumeric: true },
        { header: 'खातेदार नाव', widthWeight: 1.75, align: 'left', isNumeric: false },
        { header: 'योजना', widthWeight: 1.25, align: 'left', isNumeric: false },
        { header: 'ठेव दि.', widthWeight: 0.78, align: 'center', isNumeric: true },
        { header: 'दर%', widthWeight: 0.44, align: 'center', isNumeric: true },
        { header: 'मुद्दल (₹)', widthWeight: 0.95, align: 'right', isNumeric: true },
        { header: 'मुद्दलात व्याज', widthWeight: 0.85, align: 'right', isNumeric: true },
        { header: 'ठेव एकूण (₹)', widthWeight: 0.98, align: 'right', isNumeric: true },
        { header: 'व्याज तरतूद', widthWeight: 0.85, align: 'right', isNumeric: true },
        { header: 'मुदत दि.', widthWeight: 0.78, align: 'center', isNumeric: true },
        { header: 'मुदतपूर्ती (₹)', widthWeight: 0.95, align: 'right', isNumeric: true },
        { header: 'स्थिती', widthWeight: 0.6, align: 'center', isNumeric: false },
      ];
      tableRows = rows.map((r, i) => ({
        rowKind: 'data',
        cells: [
          String(i + 1),
          r.accountNo || '-',
          r.legacyAccountNo || '-',
          r.cifNo || '-',
          r.customerName || '-',
          `${r.schemeName || '-'}${r.isCompound ? '(च.)' : ''}`,
          formatDateDmy(r.openingDate),
          `${r.interestRate ?? 0}%`,
          fmtObAmt(r.depositAmount),
          fmtObAmt(r.capitalizedInterest),
          fmtObAmt(r.capitalizedTotal || r.depositAmount),
          fmtObAmt(r.provisionInterest),
          formatDateDmy(r.maturityDate),
          fmtObAmt(r.maturityAmount),
          r.status || '-',
        ],
      }));
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', '', '', '', '', 'एकूण :', fmtObAmt(sumDep), fmtObAmt(sumCapInt), fmtObAmt(sumCap), fmtObAmt(sumProv), '', fmtObAmt(sumMat), ''],
        });
      }
      const glVal = !p.isFiltered && t.fdLiabilityGl !== undefined ? Number(t.fdLiabilityGl) : null;
      const glDiff = !p.isFiltered && t.fdLiabilityDiff !== undefined ? Number(t.fdLiabilityDiff) : null;
      kpis = [
        { label: 'एकूण पावत्या', value: rows.length.toLocaleString('en-IN') },
        { label: 'मुद्दल + मुद्दलात व्याज', value: `₹ ${fmtObAmt(sumCap)}` },
        { label: 'देणे व्याज तरतूद', value: `₹ ${fmtObAmt(sumProv)}` },
        ...(glVal !== null ? [{ label: 'FD GL तुलना', value: `₹ ${fmtObAmt(glVal)} (${formatGlMatchTag(glDiff)})` }] : [{ label: 'मुदतपूर्ती एकूण', value: `₹ ${fmtObAmt(sumMat)}` }]),
      ];
      closingBannerText = `एकूण FD : ${rows.length}  |  मुद्दल : ₹ ${fmtObAmt(sumDep)}  |  मुद्दलात व्याज : ₹ ${fmtObAmt(sumCapInt)}  |  एकूण FD : ₹ ${fmtObAmt(sumCap)}  |  तरतूद : ₹ ${fmtObAmt(sumProv)}`;
      break;
    }

    case 'rd': {
      const sumInst = rows.reduce((s, r) => s + Number(r.installmentAmount || 0), 0);
      const sumDep = rows.reduce((s, r) => s + Number(r.depositAmount || 0), 0);
      const sumCur = rows.reduce((s, r) => s + Number(r.currentBalance || 0), 0);
      const sumInt = rows.reduce((s, r) => s + Number(r.legacyAccruedInt || 0), 0);
      columns = [
        { header: '#', widthWeight: 0.36, align: 'center', isNumeric: true },
        { header: 'खाते क्र.', widthWeight: 1.1, align: 'center', isNumeric: true },
        { header: 'जुना', widthWeight: 0.58, align: 'center', isNumeric: true },
        { header: 'CIF', widthWeight: 0.78, align: 'center', isNumeric: true },
        { header: 'खातेदार नाव', widthWeight: 1.9, align: 'left', isNumeric: false },
        { header: 'योजना', widthWeight: 1.2, align: 'left', isNumeric: false },
        { header: 'सुरुवात दि.', widthWeight: 0.82, align: 'center', isNumeric: true },
        { header: 'हप्ता (₹)', widthWeight: 0.82, align: 'right', isNumeric: true },
        { header: 'हप्ते', widthWeight: 0.45, align: 'center', isNumeric: true },
        { header: 'आरंभिक मुद्दल (₹)', widthWeight: 1.0, align: 'right', isNumeric: true },
        { header: 'सध्याची शिल्लक', widthWeight: 1.0, align: 'right', isNumeric: true },
        { header: 'साचलेले व्याज', widthWeight: 0.88, align: 'right', isNumeric: true },
        { header: 'मुदत दि.', widthWeight: 0.82, align: 'center', isNumeric: true },
        { header: 'स्थिती', widthWeight: 0.62, align: 'center', isNumeric: false },
      ];
      tableRows = rows.map((r, i) => ({
        rowKind: 'data',
        cells: [
          String(i + 1),
          r.accountNo || '-',
          r.legacyAccountNo || '-',
          r.cifNo || '-',
          r.customerName || '-',
          r.schemeName || '-',
          formatDateDmy(r.openingDate),
          fmtObAmt(r.installmentAmount),
          String(r.paidInstallments ?? 0),
          fmtObAmt(r.depositAmount),
          fmtObAmt(r.currentBalance),
          fmtObAmt(r.legacyAccruedInt),
          formatDateDmy(r.maturityDate),
          r.status || '-',
        ],
      }));
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', '', '', '', 'एकूण :', fmtObAmt(sumInst), '', fmtObAmt(sumDep), fmtObAmt(sumCur), fmtObAmt(sumInt), '', ''],
        });
      }
      const glVal = !p.isFiltered && t.rdLiabilityGl !== undefined ? Number(t.rdLiabilityGl) : null;
      const glDiff = !p.isFiltered && t.rdLiabilityDiff !== undefined ? Number(t.rdLiabilityDiff) : null;
      kpis = [
        { label: 'एकूण खाती', value: rows.length.toLocaleString('en-IN') },
        { label: 'आरंभिक जमा मुद्दल (Cr)', value: `₹ ${fmtObAmt(sumDep)}` },
        { label: 'साचलेले व्याज', value: `₹ ${fmtObAmt(sumInt)}` },
        ...(glVal !== null ? [{ label: 'RD GL तुलना', value: `₹ ${fmtObAmt(glVal)} (${formatGlMatchTag(glDiff)})` }] : [{ label: 'सध्याची शिल्लक', value: `₹ ${fmtObAmt(sumCur)}` }]),
      ];
      closingBannerText = `एकूण RD : ${rows.length}  |  मासिक हप्ता : ₹ ${fmtObAmt(sumInst)}  |  आरंभिक मुद्दल : ₹ ${fmtObAmt(sumDep)}  |  व्याज : ₹ ${fmtObAmt(sumInt)}`;
      break;
    }

    case 'pigmy': {
      const sumOb = rows.reduce((s, r) => s + Number(r.openingBalance || 0), 0);
      const sumCap = rows.reduce((s, r) => s + Number(r.capitalizedInterest || 0), 0);
      const sumPay = rows.reduce((s, r) => s + Number(r.openingPayableInterest || 0), 0);
      const sumCur = rows.reduce((s, r) => s + Number(r.currentBalance || 0), 0);
      columns = [
        { header: '#', widthWeight: 0.38, align: 'center', isNumeric: true },
        { header: 'खाते क्र.', widthWeight: 1.15, align: 'center', isNumeric: true },
        { header: 'जुना', widthWeight: 0.62, align: 'center', isNumeric: true },
        { header: 'CIF', widthWeight: 0.82, align: 'center', isNumeric: true },
        { header: 'खातेदार नाव', widthWeight: 1.95, align: 'left', isNumeric: false },
        { header: 'एजंट नाव', widthWeight: 1.35, align: 'left', isNumeric: false },
        { header: 'योजना', widthWeight: 1.15, align: 'left', isNumeric: false },
        { header: 'अखेर दि.', widthWeight: 0.85, align: 'center', isNumeric: true },
        { header: 'स्थलांतरित शिल्लक', widthWeight: 1.05, align: 'right', isNumeric: true },
        { header: 'मुद्दलात व्याज', widthWeight: 0.9, align: 'right', isNumeric: true },
        { header: 'देणे व्याज तरतूद', widthWeight: 0.92, align: 'right', isNumeric: true },
        { header: 'सध्याची शिल्लक', widthWeight: 1.0, align: 'right', isNumeric: true },
        { header: 'स्थिती', widthWeight: 0.62, align: 'center', isNumeric: false },
      ];
      tableRows = rows.map((r, i) => ({
        rowKind: 'data',
        cells: [
          String(i + 1),
          r.accountNo || '-',
          r.legacyAccountNo || '-',
          r.cifNo || '-',
          r.customerName || '-',
          r.agentName || '-',
          r.schemeName || '-',
          formatDateDmy(r.asOfDate || r.openingDate),
          fmtObAmt(r.openingBalance),
          fmtObAmt(r.capitalizedInterest),
          fmtObAmt(r.openingPayableInterest),
          fmtObAmt(r.currentBalance),
          r.status || '-',
        ],
      }));
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', '', '', '', '', 'एकूण :', fmtObAmt(sumOb), fmtObAmt(sumCap), fmtObAmt(sumPay), fmtObAmt(sumCur), ''],
        });
      }
      const glVal = !p.isFiltered && t.pigmyLiabilityGl !== undefined ? Number(t.pigmyLiabilityGl) : null;
      const glDiff = !p.isFiltered && t.pigmyLiabilityDiff !== undefined ? Number(t.pigmyLiabilityDiff) : null;
      kpis = [
        { label: 'एकूण खाती', value: rows.length.toLocaleString('en-IN') },
        { label: 'आरंभिक पिग्मी शिल्लक (Cr)', value: `₹ ${fmtObAmt(sumOb)}` },
        { label: 'देणे व्याज तरतूद', value: `₹ ${fmtObAmt(sumPay)}` },
        ...(glVal !== null ? [{ label: 'पिग्मी GL तुलना', value: `₹ ${fmtObAmt(glVal)} (${formatGlMatchTag(glDiff)})` }] : [{ label: 'सध्याची शिल्लक', value: `₹ ${fmtObAmt(sumCur)}` }]),
      ];
      closingBannerText = `एकूण पिग्मी : ${rows.length}  |  आरंभिक : ₹ ${fmtObAmt(sumOb)}  |  मुद्दलात व्याज : ₹ ${fmtObAmt(sumCap)}  |  तरतूद : ₹ ${fmtObAmt(sumPay)}`;
      break;
    }

    case 'loan': {
      const sumPrin = rows.reduce((s, r) => s + Number(r.principalBalance || 0), 0);
      const sumCurPrin = rows.reduce((s, r) => s + Number(r.currentPrincipalBalance ?? r.principalBalance ?? 0), 0);
      const sumInt = rows.reduce((s, r) => s + Number(r.interestBalance || 0) + Number(r.overdueBalance || 0), 0);
      const sumTot = sumPrin + sumInt;
      columns = [
        { header: '#', widthWeight: 0.34, align: 'center', isNumeric: true },
        { header: 'कर्ज क्र.', widthWeight: 1.05, align: 'center', isNumeric: true },
        { header: 'जुना', widthWeight: 0.56, align: 'center', isNumeric: true },
        { header: 'CIF', widthWeight: 0.74, align: 'center', isNumeric: true },
        { header: 'कर्जदाराचे नाव', widthWeight: 1.85, align: 'left', isNumeric: false },
        { header: 'कर्ज योजना', widthWeight: 1.2, align: 'left', isNumeric: false },
        { header: 'वाटप दि.', widthWeight: 0.8, align: 'center', isNumeric: true },
        { header: 'मुदत दि.', widthWeight: 0.8, align: 'center', isNumeric: true },
        { header: 'दर%', widthWeight: 0.45, align: 'center', isNumeric: true },
        { header: 'आरंभिक मुद्दल', widthWeight: 1.0, align: 'right', isNumeric: true },
        { header: 'सध्याची मुद्दल', widthWeight: 1.0, align: 'right', isNumeric: true },
        { header: 'व्याज + दंड', widthWeight: 0.88, align: 'right', isNumeric: true },
        { header: 'एकूण बाकी (₹)', widthWeight: 1.02, align: 'right', isNumeric: true },
        { header: 'स्थिती', widthWeight: 0.65, align: 'center', isNumeric: false },
      ];
      tableRows = rows.map((r, i) => {
        const rowInt = Number(r.interestBalance || 0) + Number(r.overdueBalance || 0);
        const rowTot = Number(r.principalBalance || 0) + rowInt;
        const stLabel = r.npaClassification && r.npaClassification !== 'Standard'
          ? `${r.status}(${r.npaClassification})`
          : r.status || '-';
        return {
          rowKind: 'data',
          cells: [
            String(i + 1),
            r.accountNo || '-',
            r.legacyAccountNo || '-',
            r.cifNo || '-',
            r.customerName || '-',
            r.schemeName || '-',
            formatDateDmy(r.disbursementDate || r.openingDate),
            formatDateDmy(r.maturityDate),
            `${r.interestRate ?? 0}%`,
            fmtObAmt(r.principalBalance),
            fmtObAmt(r.currentPrincipalBalance ?? r.principalBalance),
            fmtObAmt(rowInt),
            fmtObAmt(rowTot),
            stLabel,
          ],
        };
      });
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', '', '', '', '', '', 'एकूण :', fmtObAmt(sumPrin), fmtObAmt(sumCurPrin), fmtObAmt(sumInt), `₹ ${fmtObAmt(sumTot)}`, ''],
        });
      }
      const glVal = !p.isFiltered && t.loanPrincipalGl !== undefined ? Number(t.loanPrincipalGl) : null;
      const glDiff = !p.isFiltered && t.loanPrincipalDiff !== undefined ? Number(t.loanPrincipalDiff) : null;
      kpis = [
        { label: 'एकूण कर्ज खाती', value: rows.length.toLocaleString('en-IN') },
        { label: 'आरंभिक मुद्दल (Dr)', value: `₹ ${fmtObAmt(sumPrin)}` },
        { label: 'व्याज + दंड बाकी', value: `₹ ${fmtObAmt(sumInt)}` },
        ...(glVal !== null ? [{ label: 'कर्ज GL तुलना', value: `₹ ${fmtObAmt(glVal)} (${formatGlMatchTag(glDiff)})` }] : [{ label: 'एकूण आरंभिक बाकी', value: `₹ ${fmtObAmt(sumTot)}` }]),
      ];
      closingBannerText = `एकूण कर्ज : ${rows.length}  |  आरंभिक मुद्दल : ₹ ${fmtObAmt(sumPrin)}  |  व्याज+दंड : ₹ ${fmtObAmt(sumInt)}  |  एकूण : ₹ ${fmtObAmt(sumTot)}`;
      break;
    }

    case 'share': {
      const sumCnt = rows.reduce((s, r) => s + Number(r.shareCount || 0), 0);
      const sumAmt = rows.reduce((s, r) => s + Number(r.shareAmount || 0), 0);
      const sumCur = rows.reduce((s, r) => s + Number(r.currentShareAmount ?? r.shareAmount ?? 0), 0);
      const sumDiv = rows.reduce((s, r) => s + Number(r.dividendPayable || 0), 0);
      columns = [
        { header: '#', widthWeight: 0.34, align: 'center', isNumeric: true },
        { header: 'सभासद क्र.', widthWeight: 0.96, align: 'center', isNumeric: true },
        { header: 'जुना', widthWeight: 0.56, align: 'center', isNumeric: true },
        { header: 'CIF', widthWeight: 0.74, align: 'center', isNumeric: true },
        { header: 'सभासद नाव', widthWeight: 1.9, align: 'left', isNumeric: false },
        { header: 'प्रमाणपत्र क्र.', widthWeight: 0.92, align: 'center', isNumeric: true },
        { header: 'शेअर क्र.', widthWeight: 0.85, align: 'center', isNumeric: true },
        { header: 'संख्या', widthWeight: 0.52, align: 'right', isNumeric: true },
        { header: 'दर्शनी', widthWeight: 0.65, align: 'right', isNumeric: true },
        { header: 'आरंभिक भांडवल', widthWeight: 1.0, align: 'right', isNumeric: true },
        { header: 'सध्याची शिल्लक', widthWeight: 0.98, align: 'right', isNumeric: true },
        { header: 'देय लाभांश', widthWeight: 0.88, align: 'right', isNumeric: true },
        { header: 'दिनांक', widthWeight: 0.78, align: 'center', isNumeric: true },
        { header: 'स्थिती', widthWeight: 0.6, align: 'center', isNumeric: false },
      ];
      tableRows = rows.map((r, i) => ({
        rowKind: 'data',
        cells: [
          String(i + 1),
          r.memberCode || r.accountNo || '-',
          r.legacyMemberNo || '-',
          r.cifNo || '-',
          r.customerName || '-',
          r.certificateNo || '-',
          r.shareRange || '-',
          String(r.shareCount ?? 0),
          fmtObAmt(r.faceValue),
          fmtObAmt(r.shareAmount),
          fmtObAmt(r.currentShareAmount ?? r.shareAmount),
          fmtObAmt(r.dividendPayable),
          formatDateDmy(r.openingDate),
          r.status || 'Active',
        ],
      }));
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', '', '', '', 'एकूण :', sumCnt.toLocaleString('en-IN'), '', fmtObAmt(sumAmt), fmtObAmt(sumCur), fmtObAmt(sumDiv), '', ''],
        });
      }
      const glVal = !p.isFiltered && t.shareCapitalGl !== undefined ? Number(t.shareCapitalGl) : null;
      const glDiff = !p.isFiltered && t.shareCapitalDiff !== undefined ? Number(t.shareCapitalDiff) : null;
      kpis = [
        { label: 'एकूण सभासद / शेअर्स', value: `${rows.length} (${sumCnt.toLocaleString('en-IN')} शेअर्स)` },
        { label: 'आरंभिक भाग भांडवल (Cr)', value: `₹ ${fmtObAmt(sumAmt)}` },
        { label: 'देय लाभांश', value: `₹ ${fmtObAmt(sumDiv)}` },
        ...(glVal !== null ? [{ label: 'भाग भांडवल GL', value: `₹ ${fmtObAmt(glVal)} (${formatGlMatchTag(glDiff)})` }] : [{ label: 'सध्याचे भांडवल', value: `₹ ${fmtObAmt(sumCur)}` }]),
      ];
      closingBannerText = `एकूण सभासद : ${rows.length}  |  शेअर्स : ${sumCnt}  |  भांडवल : ₹ ${fmtObAmt(sumAmt)}  |  लाभांश : ₹ ${fmtObAmt(sumDiv)}`;
      break;
    }

    case 'investment': {
      const sumPrin = rows.reduce((s, r) => s + Number(r.principalAmount || 0), 0);
      const sumInt = rows.reduce((s, r) => s + Number(r.accruedInterest || 0), 0);
      const sumMat = rows.reduce((s, r) => s + Number(r.maturityAmount || 0), 0);
      columns = [
        { header: '#', widthWeight: 0.38, align: 'center', isNumeric: true },
        { header: 'गुंतवणूक क्र.', widthWeight: 1.15, align: 'center', isNumeric: true },
        { header: 'जुनी क्र.', widthWeight: 0.72, align: 'center', isNumeric: true },
        { header: 'संस्था / बँक नाव', widthWeight: 2.0, align: 'left', isNumeric: false },
        { header: 'योजना', widthWeight: 1.35, align: 'left', isNumeric: false },
        { header: 'तारीख', widthWeight: 0.85, align: 'center', isNumeric: true },
        { header: 'दर%', widthWeight: 0.5, align: 'center', isNumeric: true },
        { header: 'आरंभिक मुद्दल (₹)', widthWeight: 1.1, align: 'right', isNumeric: true },
        { header: 'साचलेले व्याज (₹)', widthWeight: 1.0, align: 'right', isNumeric: true },
        { header: 'मुदत दि.', widthWeight: 0.85, align: 'center', isNumeric: true },
        { header: 'मुदतपूर्ती (₹)', widthWeight: 1.1, align: 'right', isNumeric: true },
        { header: 'स्थिती', widthWeight: 0.65, align: 'center', isNumeric: false },
      ];
      tableRows = rows.map((r, i) => ({
        rowKind: 'data',
        cells: [
          String(i + 1),
          r.investmentNo || '-',
          r.oldInvestmentNo || '-',
          r.institutionName || '-',
          r.schemeName || '-',
          formatDateDmy(r.investmentDate),
          `${r.interestRate ?? 0}%`,
          fmtObAmt(r.principalAmount),
          fmtObAmt(r.accruedInterest),
          formatDateDmy(r.maturityDate),
          fmtObAmt(r.maturityAmount),
          r.status || '-',
        ],
      }));
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', '', '', '', 'एकूण :', fmtObAmt(sumPrin), fmtObAmt(sumInt), '', fmtObAmt(sumMat), ''],
        });
      }
      const glVal = !p.isFiltered && t.investmentGl !== undefined ? Number(t.investmentGl) : null;
      const glDiff = !p.isFiltered && t.investmentDiff !== undefined ? Number(t.investmentDiff) : null;
      kpis = [
        { label: 'एकूण नोंदी', value: rows.length.toLocaleString('en-IN') },
        { label: 'आरंभिक मुद्दल (Dr)', value: `₹ ${fmtObAmt(sumPrin)}` },
        { label: 'साचलेले व्याज', value: `₹ ${fmtObAmt(sumInt)}` },
        ...(glVal !== null ? [{ label: 'गुंतवणूक GL', value: `₹ ${fmtObAmt(glVal)} (${formatGlMatchTag(glDiff)})` }] : [{ label: 'मुदतपूर्ती एकूण', value: `₹ ${fmtObAmt(sumMat)}` }]),
      ];
      closingBannerText = `एकूण गुंतवणूक : ${rows.length}  |  मुद्दल : ₹ ${fmtObAmt(sumPrin)}  |  व्याज : ₹ ${fmtObAmt(sumInt)}  |  मुदतपूर्ती : ₹ ${fmtObAmt(sumMat)}`;
      break;
    }

    case 'deadstock': {
      const sumQty = rows.reduce((s, r) => s + (Number(r.quantity) > 0 ? Number(r.quantity) : 1), 0);
      const sumOrig = rows.reduce((s, r) => s + Number(r.originalCost || 0), 0);
      const sumDep = rows.reduce((s, r) => s + Number(r.accumulatedDepreciation || 0), 0);
      const sumWdv = rows.reduce((s, r) => s + Number(r.openingBookValue ?? r.currentBookValue ?? 0), 0);
      columns = [
        { header: '#', widthWeight: 0.4, align: 'center', isNumeric: true },
        { header: 'कोड', widthWeight: 0.95, align: 'center', isNumeric: true },
        { header: 'मालमत्ता नाव', widthWeight: 2.1, align: 'left', isNumeric: false },
        { header: 'वर्गवारी', widthWeight: 1.35, align: 'left', isNumeric: false },
        { header: 'नग', widthWeight: 0.52, align: 'center', isNumeric: true },
        { header: 'खरेदी दि.', widthWeight: 0.88, align: 'center', isNumeric: true },
        { header: 'मूळ किंमत (₹)', widthWeight: 1.05, align: 'right', isNumeric: true },
        { header: 'घसारा (₹)', widthWeight: 0.95, align: 'right', isNumeric: true },
        { header: 'निव्वळ मूल्य / WDV', widthWeight: 1.15, align: 'right', isNumeric: true },
        { header: 'ठिकाण', widthWeight: 1.0, align: 'left', isNumeric: false },
        { header: 'स्थिती', widthWeight: 0.65, align: 'center', isNumeric: false },
      ];
      tableRows = rows.map((r, i) => ({
        rowKind: 'data',
        cells: [
          String(i + 1),
          r.assetCode || '-',
          r.assetName || '-',
          r.categoryName || '-',
          String(Number(r.quantity) > 0 ? Number(r.quantity) : 1),
          formatDateDmy(r.purchaseDate),
          fmtObAmt(r.originalCost),
          fmtObAmt(r.accumulatedDepreciation),
          fmtObAmt(r.openingBookValue ?? r.currentBookValue),
          r.location || '-',
          r.status || '-',
        ],
      }));
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', 'एकूण :', String(sumQty), '', fmtObAmt(sumOrig), fmtObAmt(sumDep), `₹ ${fmtObAmt(sumWdv)}`, '', ''],
        });
      }
      const glVal = !p.isFiltered && t.deadstockGl !== undefined ? Number(t.deadstockGl) : null;
      const glDiff = !p.isFiltered && t.deadstockDiff !== undefined ? Number(t.deadstockDiff) : null;
      kpis = [
        { label: 'नोंदी / एकूण नग', value: `${rows.length} (${sumQty} नग)` },
        { label: 'मूळ किंमत', value: `₹ ${fmtObAmt(sumOrig)}` },
        { label: 'निव्वळ मूल्य (WDV)', value: `₹ ${fmtObAmt(sumWdv)}` },
        ...(glVal !== null ? [{ label: 'डेडस्टॉक GL', value: `₹ ${fmtObAmt(glVal)} (${formatGlMatchTag(glDiff)})` }] : [{ label: 'एकूण घसारा', value: `₹ ${fmtObAmt(sumDep)}` }]),
      ];
      closingBannerText = `एकूण मालमत्ता : ${rows.length} (${sumQty} नग)  |  मूळ : ₹ ${fmtObAmt(sumOrig)}  |  घसारा : ₹ ${fmtObAmt(sumDep)}  |  WDV : ₹ ${fmtObAmt(sumWdv)}`;
      break;
    }

    case 'cash':
    case 'bank':
    case 'branch-ledger': {
      const sumDr = rows.reduce((s, r) => s + Number(r.debitAmount || 0), 0);
      const sumCr = rows.reduce((s, r) => s + Number(r.creditAmount || 0), 0);
      const diff = sumDr - sumCr;
      columns = [
        { header: '#', widthWeight: 0.42, align: 'center', isNumeric: true },
        { header: 'शाखा', widthWeight: 1.4, align: 'left', isNumeric: false },
        { header: 'आ.व.', widthWeight: 0.8, align: 'center', isNumeric: true },
        { header: 'खाते गट', widthWeight: 1.65, align: 'left', isNumeric: false },
        { header: 'जी.एल. लेजर नाव', widthWeight: 2.8, align: 'left', isNumeric: false },
        { header: 'स्वरूप', widthWeight: 0.9, align: 'center', isNumeric: false },
        { header: 'नावे Dr (₹)', widthWeight: 1.25, align: 'right', isNumeric: true },
        { header: 'जमा Cr (₹)', widthWeight: 1.25, align: 'right', isNumeric: true },
      ];
      tableRows = rows.map((r, i) => {
        const tags: string[] = [];
        if (p.moduleKey === 'branch-ledger' && r.entrySource === 'AutoSync') tags.push('सिंक');
        else if (p.moduleKey === 'branch-ledger' && r.entrySource === 'Manual') tags.push('मॅन्युअल');
        else if (p.moduleKey === 'branch-ledger' && r.entrySource === 'AsOfPnl') tags.push('नफा-तोटा');
        if (r.isContra) tags.push('विपरीत');
        if (r.isExcludedIncomeExpense) tags.push('वगळले');
        const label = tags.length > 0 ? `${r.ledgerName || '-'} [${tags.join(', ')}]` : r.ledgerName || '-';
        return {
          rowKind: 'data',
          cells: [
            String(i + 1),
            r.branchName || '-',
            r.yearCode || '-',
            r.groupName || '-',
            label,
            r.nature || '-',
            Number(r.debitAmount || 0) > 0 ? fmtObAmt(r.debitAmount) : '-',
            Number(r.creditAmount || 0) > 0 ? fmtObAmt(r.creditAmount) : '-',
          ],
        };
      });
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', '', 'एकूण बेरीज :', diff < -0.005 ? 'Cr' : 'Dr', `₹ ${fmtObAmt(sumDr)}`, `₹ ${fmtObAmt(sumCr)}`],
        });
      }
      const isBalanced = Math.abs(diff) <= 0.5;
      kpis = [
        { label: 'एकूण लेजर्स', value: rows.length.toLocaleString('en-IN') },
        { label: 'एकूण नावे (Dr)', value: `₹ ${fmtObAmt(sumDr)}` },
        { label: 'एकूण जमा (Cr)', value: `₹ ${fmtObAmt(sumCr)}` },
        {
          label: p.moduleKey === 'branch-ledger' ? 'तेरीज तफावत' : 'निव्वळ शिल्लक',
          value: p.moduleKey === 'branch-ledger'
            ? isBalanced ? 'संतुलित (₹ 0.00)' : `₹ ${fmtObAmt(Math.abs(diff))}`
            : `₹ ${fmtObAmt(Math.abs(diff))} (${diff < -0.005 ? 'Cr' : 'Dr'})`,
        },
      ];
      closingBannerText = `एकूण लेजर्स : ${rows.length}  |  नावे : ₹ ${fmtObAmt(sumDr)}  |  जमा : ₹ ${fmtObAmt(sumCr)}`;
      if (p.moduleKey === 'branch-ledger' && !p.isFiltered) {
        showTally = true;
        isTallied = isBalanced;
        tallyDiffAmount = Math.abs(diff);
      }
      break;
    }

    case 'customer': {
      const sumDr = rows.reduce((s, r) => s + Number(r.debitAmount || 0), 0);
      const sumCr = rows.reduce((s, r) => s + Number(r.creditAmount || 0), 0);
      const netCr = sumCr - sumDr;
      columns = [
        { header: '#', widthWeight: 0.4, align: 'center', isNumeric: true },
        { header: 'CIF क्र.', widthWeight: 0.9, align: 'center', isNumeric: true },
        { header: 'जुना क्र.', widthWeight: 0.72, align: 'center', isNumeric: true },
        { header: 'खातेदाराचे नाव', widthWeight: 2.1, align: 'left', isNumeric: false },
        { header: 'शाखा', widthWeight: 1.25, align: 'left', isNumeric: false },
        { header: 'जी.एल. लेजर', widthWeight: 1.85, align: 'left', isNumeric: false },
        { header: 'स्रोत', widthWeight: 1.05, align: 'center', isNumeric: false },
        { header: 'नावे Dr (₹)', widthWeight: 1.15, align: 'right', isNumeric: true },
        { header: 'जमा Cr (₹)', widthWeight: 1.15, align: 'right', isNumeric: true },
      ];
      tableRows = rows.map((r, i) => ({
        rowKind: 'data',
        cells: [
          String(i + 1),
          r.cifNo || '-',
          r.legacyCustomerNo || '-',
          r.customerName || '-',
          r.branchName || '-',
          r.isLedgerMatched === false ? `${r.ledgerName || '-'} [!]` : r.ledgerName || '-',
          r.sourceModule === 'CustomerOpeningBalance' ? 'स्वतंत्र' : r.sourceModule || '-',
          Number(r.debitAmount || 0) > 0 ? fmtObAmt(r.debitAmount) : '-',
          Number(r.creditAmount || 0) > 0 ? fmtObAmt(r.creditAmount) : '-',
        ],
      }));
      if (tableRows.length > 0) {
        tableRows.push({
          rowKind: 'grand-total',
          cells: ['', '', '', 'एकूण बेरीज :', '', '', netCr >= 0 ? 'Cr' : 'Dr', `₹ ${fmtObAmt(sumDr)}`, `₹ ${fmtObAmt(sumCr)}`],
        });
      }
      kpis = [
        { label: 'एकूण नोंदी', value: rows.length.toLocaleString('en-IN') },
        { label: 'एकूण नावे (Dr)', value: `₹ ${fmtObAmt(sumDr)}` },
        { label: 'एकूण जमा (Cr)', value: `₹ ${fmtObAmt(sumCr)}` },
        { label: 'निव्वळ शिल्लक', value: `₹ ${fmtObAmt(Math.abs(netCr))} (${netCr >= 0 ? 'Cr' : 'Dr'})` },
      ];
      closingBannerText = `एकूण नोंदी : ${rows.length}  |  नावे : ₹ ${fmtObAmt(sumDr)}  |  जमा : ₹ ${fmtObAmt(sumCr)}  |  निव्वळ : ₹ ${fmtObAmt(Math.abs(netCr))} (${netCr >= 0 ? 'Cr' : 'Dr'})`;
      break;
    }

    default:
      break;
  }

  const metaParts: string[] = [];
  if (p.filterValue) metaParts.push(`${p.filterLabel || 'फिल्टर'}: ${p.filterValue}`);
  else if (p.fyCode) metaParts.push(p.fyCode);
  if (p.agentValue) metaParts.push(`एजंट: ${p.agentValue}`);
  if (p.statusFilter && p.statusFilter !== 'ALL') metaParts.push(p.statusFilter);

  const periodText = p.cutoffDisplay ? `${p.cutoffDisplay} अखेर` : p.fyCode || 'आरंभिक शिल्लक';

  return {
    ...buildSansthaMeta(p.sansthaDetail),
    branchName: p.branchName || 'सर्व शाखा',
    reportTitle: p.titleMr || 'आरंभिक शिल्लक अहवाल',
    leftMetaLabel: p.filterValue ? (p.filterLabel || 'फिल्टर') : 'आर्थिक वर्ष',
    leftMetaValue: metaParts.join(' | ') || '-',
    rightMetaLabel: 'दिनांक अखेर',
    rightMetaValue: periodText,
    kpis,
    columns,
    rows: tableRows,
    emptyMessage: 'या मॉड्यूलसाठी कोणतीही आरंभिक शिल्लक नोंद आढळली नाही.',
    closingBannerText,
    showTally,
    isTallied,
    tallyDiffAmount,
    singleLineRows: true,
    signatureMode: p.signatureTier,
    footerLeftText: `${p.titleMr} | ${periodText}`,
    filePrefix: `OpeningBalance_${p.moduleKey}`,
    format,
    orientation,
  };
}
