import axios from 'axios';
import { getAmountInWordsMarathi } from './marathiWords';

export interface LoanReceiptSanstha {
  sansthaName?: string;
  sansthaNameMarathi?: string;
  address?: string;
  village?: string;
  taluka?: string;
  district?: string;
  registrationNo?: string;
  phoneNo?: string;
  contactNo?: string;
}

export interface LoanReceiptFeeItem {
  name: string;
  amount: number;
}

export interface LoanReceiptData {
  loanCollectionID?: number;
  receiptNo: string;
  collectionDate: string;
  loanAccountNo: string;
  legacyAccountNumber?: string | null;
  loanType?: string | null;
  borrowerName: string;
  cifNo?: string | null;
  mobileNo?: string | null;
  collectingBranchName?: string | null;
  homeBranchName?: string | null;
  isCrossBranch?: boolean;
  paymentMode: string;
  bankName?: string | null;
  chequeNo?: string | null;
  transferFromPigmyAccountNo?: string | null;
  transferFromSavingAccountNo?: string | null;
  savingCustomerName?: string | null;
  fees?: LoanReceiptFeeItem[];
  penaltyInterestCollected?: number;
  receivableInterestCollected?: number;
  interestCollected?: number;
  surchargeCollected?: number;
  principalCollected?: number;
  totalCollected: number;
  previousPrincipalBalance?: number;
  remainingPrincipalBalance?: number;
  isOTS?: boolean;
  isLoanClosed?: boolean;
  remarks?: string | null;
  cashierName?: string | null;
  isDuplicate?: boolean;
}

const LOAN_RECEIPT_LAYOUT_KEY = 'cbs_loan_receipt_layout';

const escapeHtml = (val: unknown): string =>
  String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatDateDmy = (val?: string | null): string => {
  if (!val) return '-';
  const clean = String(val).split('T')[0].trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const dt = new Date(val);
  if (!isNaN(dt.getTime())) {
    return dt.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  return String(val);
};

const formatMoney = (n: number): string =>
  Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const buildSansthaAddress = (s?: LoanReceiptSanstha | null): string => {
  if (!s) return '';
  if (s.address && s.address.trim()) return s.address.trim();
  return [
    s.village ? `मु. ${s.village}` : '',
    s.taluka ? `ता. ${s.taluka}` : '',
    s.district ? `जि. ${s.district}` : '',
  ]
    .filter(Boolean)
    .join(', ');
};

const formatPaymentModeMr = (r: LoanReceiptData): string => {
  const mode = (r.paymentMode || 'Cash').trim();
  if (mode === 'Cash') return 'रोख (Cash)';
  if (mode === 'Pigmy Transfer' || mode === 'Pigmy') return 'पिग्मी ठेव वर्ग (Pigmy Transfer)';
  if (mode === 'Saving Transfer' || mode === 'Saving') return 'बचत ठेव वर्ग (Saving Transfer)';
  if (mode === 'Bank') return 'बँक (Bank)';
  return mode;
};

export function openLoanReceiptInNewTab(
  receipt: LoanReceiptData,
  sanstha?: LoanReceiptSanstha | null,
  existingWin?: Window | null
): boolean {
  const win = existingWin || window.open('', '_blank');
  if (!win) {
    return false;
  }

  let initialLayout: 'a4_dual' | 'thermal_80' = 'a4_dual';
  try {
    const saved = localStorage.getItem(LOAN_RECEIPT_LAYOUT_KEY);
    if (saved === 'thermal_80') initialLayout = 'thermal_80';
  } catch {
    // ignore
  }

  const fees = (receipt.fees || []).filter((f) => Number(f.amount || 0) > 0);
  const feeTotal = fees.reduce((sum, f) => sum + Number(f.amount || 0), 0);
  const penalty = Number(receipt.penaltyInterestCollected || 0);
  const receivableInt = Number(receipt.receivableInterestCollected || 0);
  const currentInt = Number(receipt.interestCollected || 0);
  const surcharge = Number(receipt.surchargeCollected || 0);
  const principal = Number(receipt.principalCollected || 0);
  const totalCollected = Math.round(
    (receipt.totalCollected > 0
      ? receipt.totalCollected
      : feeTotal + penalty + receivableInt + currentInt + surcharge + principal) * 100
  ) / 100;

  const wordsMr = getAmountInWordsMarathi(totalCollected);
  const dateDisplay = formatDateDmy(receipt.collectionDate);
  const sansthaName = sanstha?.sansthaNameMarathi || sanstha?.sansthaName || 'सहकारी पतसंस्था मर्यादित';
  const sansthaAddr = buildSansthaAddress(sanstha);
  const regNo = sanstha?.registrationNo || '-';
  const phoneNo = sanstha?.phoneNo || sanstha?.contactNo || '-';
  const branchDisplay = receipt.collectingBranchName || 'मुख्य शाखा';
  const modeDisplay = formatPaymentModeMr(receipt);
  const hasPrincipalSummary =
    receipt.previousPrincipalBalance !== undefined || receipt.remainingPrincipalBalance !== undefined;
  const prevPrin = Number(receipt.previousPrincipalBalance ?? (Number(receipt.remainingPrincipalBalance || 0) + principal));
  const remPrin = Number(receipt.remainingPrincipalBalance ?? Math.max(0, prevPrin - principal));

  const feeRowsHtml = fees
    .map(
      (f) =>
        `<tr><td>${escapeHtml(f.name || 'इतर वसूल')}</td><td class="num mono">${escapeHtml(formatMoney(f.amount))}</td></tr>`
    )
    .join('');

  const itemRowsHtml = [
    feeRowsHtml,
    penalty > 0
      ? `<tr><td>जादा / दंड व्याज जमा (Penal Interest)</td><td class="num mono">${escapeHtml(formatMoney(penalty))}</td></tr>`
      : '',
    receivableInt > 0
      ? `<tr><td>थकीत येणे व्याज जमा (Interest Receivable)</td><td class="num mono">${escapeHtml(formatMoney(receivableInt))}</td></tr>`
      : '',
    currentInt > 0
      ? `<tr><td>कर्ज चालू व्याज जमा (Current Interest)</td><td class="num mono">${escapeHtml(formatMoney(currentInt))}</td></tr>`
      : '',
    surcharge > 0
      ? `<tr><td>सरचार्ज जमा (Surcharge)</td><td class="num mono">${escapeHtml(formatMoney(surcharge))}</td></tr>`
      : '',
    principal > 0
      ? `<tr><td><strong>कर्ज मुद्दल जमा (Principal Recovery)</strong></td><td class="num mono"><strong>${escapeHtml(formatMoney(principal))}</strong></td></tr>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const cleanPhone = String(receipt.mobileNo || '').replace(/\D/g, '').slice(-10);
  const waMsgLines = [
    `*${sansthaName}*`,
    `----------------------------------------`,
    `🧾 *कर्ज वसुली जमा पावती*${receipt.isDuplicate ? ' (डुप्लिकेट)' : ''}`,
    `नमस्कार *${receipt.borrowerName || 'खातेदार'}*,`,
    `पावती क्र.: ${receipt.receiptNo || '-'}`,
    `जमा दिनांक: ${dateDisplay}`,
    `वसूल शाखा: ${branchDisplay}`,
    receipt.isCrossBranch && receipt.homeBranchName ? `मूळ शाखा: ${receipt.homeBranchName}` : '',
    `कर्ज खाते क्र.: ${receipt.loanAccountNo || '-'}${receipt.legacyAccountNumber ? ` (जुना: ${receipt.legacyAccountNumber})` : ''}`,
    receipt.loanType ? `कर्ज प्रकार: ${receipt.loanType}` : '',
    `--- जमा तपशील ---`,
    ...fees.map((f) => `• ${f.name}: ₹${formatMoney(f.amount)}`),
    penalty > 0 ? `• दंड व्याज: ₹${formatMoney(penalty)}` : '',
    receivableInt > 0 ? `• थकीत येणे व्याज: ₹${formatMoney(receivableInt)}` : '',
    currentInt > 0 ? `• चालू व्याज: ₹${formatMoney(currentInt)}` : '',
    surcharge > 0 ? `• सरचार्ज: ₹${formatMoney(surcharge)}` : '',
    principal > 0 ? `• मुद्दल जमा: ₹${formatMoney(principal)}` : '',
    `*एकूण जमा रक्कम: ₹${formatMoney(totalCollected)}*`,
    `माध्यम: ${modeDisplay}`,
    hasPrincipalSummary ? `उर्वरित मुद्दल बाकी: ₹${formatMoney(remPrin)}${remPrin <= 0.01 ? ' (निल)' : ''}` : '',
    'धन्यवाद!',
  ].filter(Boolean);
  const waUrl =
    cleanPhone.length === 10
      ? `https://api.whatsapp.com/send?phone=91${cleanPhone}&text=${encodeURIComponent(waMsgLines.join('\n'))}`
      : '';

  const renderCopyHtml = (copyLabel: string, copyClass: string) => `
    <div class="receipt-card ${copyClass}">
      <div class="card-top-bar">
        <span class="copy-badge">${escapeHtml(copyLabel)}</span>
        <div class="badges-right">
          ${receipt.isOTS ? '<span class="ots-badge">OTS तडजोड</span>' : ''}
          ${receipt.isLoanClosed || (hasPrincipalSummary && remPrin <= 0.01) ? '<span class="closed-badge">✓ कर्ज पूर्ण निल</span>' : ''}
          ${receipt.isDuplicate ? '<span class="dup-badge">डुप्लिकेट प्रत</span>' : ''}
        </div>
      </div>

      <div class="hdr">
        <div class="org-name">${escapeHtml(sansthaName)}</div>
        ${sansthaAddr ? `<div class="org-sub">${escapeHtml(sansthaAddr)}</div>` : ''}
        <div class="org-sub">नोंदणी क्र.: ${escapeHtml(regNo)} | फोन: ${escapeHtml(phoneNo)} | वसूल शाखा: ${escapeHtml(branchDisplay)}${receipt.isCrossBranch && receipt.homeBranchName ? ` (मूळ: ${escapeHtml(receipt.homeBranchName)})` : ''}</div>
      </div>

      <div class="title-strip">
        <span class="title-mr">कर्ज वसुली जमा पावती</span>
        <span class="title-en">LOAN RECOVERY RECEIPT</span>
      </div>

      <div class="meta-grid">
        <div><span class="lbl">पावती क्र.:</span> <strong class="mono">${escapeHtml(receipt.receiptNo || '-')}</strong></div>
        <div class="right"><span class="lbl">दिनांक:</span> <strong class="mono">${escapeHtml(dateDisplay)}</strong></div>
        <div><span class="lbl">कर्ज खाते क्र.:</span> <strong class="mono">${escapeHtml(receipt.loanAccountNo || '-')}</strong>${receipt.legacyAccountNumber ? ` <span class="muted">(जुना: ${escapeHtml(receipt.legacyAccountNumber)})</span>` : ''}</div>
        <div class="right"><span class="lbl">माध्यम:</span> <strong>${escapeHtml(modeDisplay)}</strong></div>
        <div class="span2">
          <span class="lbl">कर्जदार नाव:</span> <strong>${escapeHtml(receipt.borrowerName || '-')}</strong>
          ${receipt.cifNo ? ` <span class="mono muted">(CIF: ${escapeHtml(receipt.cifNo)})</span>` : ''}
          ${receipt.loanType ? ` • <span class="muted">${escapeHtml(receipt.loanType)}</span>` : ''}
        </div>
        ${receipt.transferFromPigmyAccountNo ? `<div class="span2"><span class="lbl">पिग्मी खाते क्र.:</span> <strong class="mono">${escapeHtml(receipt.transferFromPigmyAccountNo)}</strong></div>` : ''}
        ${receipt.transferFromSavingAccountNo ? `<div class="span2"><span class="lbl">बचत खाते क्र.:</span> <strong class="mono">${escapeHtml(receipt.transferFromSavingAccountNo)}</strong>${receipt.savingCustomerName ? ` (${escapeHtml(receipt.savingCustomerName)})` : ''}</div>` : ''}
        ${receipt.paymentMode === 'Bank' && (receipt.bankName || receipt.chequeNo) ? `<div class="span2"><span class="lbl">बँक तपशील:</span> ${escapeHtml(receipt.bankName || '-')}${receipt.chequeNo ? ` | चेक/Ref: <strong class="mono">${escapeHtml(receipt.chequeNo)}</strong>` : ''}</div>` : ''}
      </div>

      <table class="item-table">
        <thead>
          <tr>
            <th>तपशील (Particulars)</th>
            <th class="num">रक्कम (₹)</th>
          </tr>
        </thead>
        <tbody>
          ${itemRowsHtml || '<tr><td>कर्ज वसुली जमा</td><td class="num mono">' + escapeHtml(formatMoney(totalCollected)) + '</td></tr>'}
        </tbody>
        <tfoot>
          <tr>
            <td class="right">एकूण जमा रक्कम (Total Collected)</td>
            <td class="num mono total-amt">₹ ${escapeHtml(formatMoney(totalCollected))}</td>
          </tr>
        </tfoot>
      </table>

      ${hasPrincipalSummary ? `
      <div class="bal-strip">
        <div><span class="lbl">पूर्वीची मुद्दल बाकी:</span> <strong class="mono">₹ ${escapeHtml(formatMoney(prevPrin))}</strong></div>
        <div><span class="lbl">मुद्दल जमा:</span> <strong class="mono txt-cr">- ₹ ${escapeHtml(formatMoney(principal))}</strong></div>
        <div><span class="lbl">उर्वरित मुद्दल बाकी:</span> <strong class="mono ${remPrin <= 0.01 ? 'txt-cr' : 'txt-dr'}">₹ ${escapeHtml(formatMoney(remPrin))}</strong></div>
      </div>` : ''}

      <div class="words-row">
        <span class="lbl">अक्षरी रक्कम:</span> <strong>${escapeHtml(wordsMr)}</strong>
      </div>
      ${receipt.remarks ? `<div class="narration-row"><span class="lbl">शेरा:</span> ${escapeHtml(receipt.remarks)}</div>` : ''}

      <div class="sig-row">
        <div class="sig-box"><div class="sig-line"></div><div>खातेदार स्वाक्षरी</div></div>
        <div class="sig-box"><div class="sig-line"></div><div>रोकडपाल / लिपिक${receipt.cashierName ? ` (${escapeHtml(receipt.cashierName)})` : ''}</div></div>
        <div class="sig-box"><div class="sig-line"></div><div>अधिकृत अधिकारी / व्यवस्थापक</div></div>
      </div>

      <div class="foot-note">ही संगणकीय कर्ज वसुली पावती आहे. तक्रार असल्यास पावती क्रमांकासह शाखेशी संपर्क साधा.</div>
    </div>
  `;

  const html = `<!DOCTYPE html>
<html lang="mr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>कर्ज वसुली पावती - ${escapeHtml(receipt.receiptNo || '-')}</title>
  <style id="page-style">
    @page { size: ${initialLayout === 'thermal_80' ? '80mm auto' : 'A4 portrait'}; margin: ${initialLayout === 'thermal_80' ? '3mm' : '7mm'}; }
  </style>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #e2e8f0;
      color: #0f172a;
      font-family: 'Noto Sans Devanagari', 'Nirmala UI', 'Mangal', system-ui, -apple-system, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
    .muted { color: #475569; font-weight: 500; }
    .right { text-align: right; }
    .num { text-align: right; width: 34%; }
    .txt-cr { color: #047857; }
    .txt-dr { color: #be123c; }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #5A1A14;
      color: #fff;
      padding: 8px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      box-shadow: 0 2px 10px rgba(0,0,0,0.2);
    }
    .toolbar-left { font-size: 12.5px; font-weight: 700; }
    .toolbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .btn {
      border: none;
      border-radius: 5px;
      padding: 6px 12px;
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
      font-family: inherit;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .btn-toggle { background: rgba(255,255,255,0.14); color: #fff; border: 1px solid rgba(255,255,255,0.25); }
    .btn-toggle.active { background: #fff; color: #5A1A14; border-color: #fff; }
    .btn-print { background: #f59e0b; color: #1e1b4b; }
    .btn-print:hover { background: #fbbf24; }
    .btn-wa { background: #16a34a; color: #fff; }
    .btn-wa:hover { background: #15803d; }
    .btn-close { background: rgba(255,255,255,0.16); color: #fff; border: 1px solid rgba(255,255,255,0.3); }

    .paper-wrap { display: flex; flex-direction: column; align-items: center; padding: 14px 10px 26px; }
    .receipt-card {
      background: #fff;
      border: 1.5px solid #334155;
      border-radius: 4px;
      padding: 9px 13px;
      box-shadow: 0 4px 16px rgba(15,23,42,0.12);
    }
    .card-top-bar { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 3px; }
    .badges-right { display: flex; gap: 4px; flex-wrap: wrap; }
    .copy-badge { font-size: 9px; font-weight: 800; background: #f1f5f9; border: 1px solid #94a3b8; color: #0f172a; padding: 1px 6px; border-radius: 3px; }
    .dup-badge { font-size: 9px; font-weight: 800; background: #fef3c7; border: 1px solid #f59e0b; color: #92400e; padding: 1px 6px; border-radius: 3px; }
    .ots-badge { font-size: 9px; font-weight: 800; background: #ede9fe; border: 1px solid #8b5cf6; color: #5b21b6; padding: 1px 6px; border-radius: 3px; }
    .closed-badge { font-size: 9px; font-weight: 800; background: #d1fae5; border: 1px solid #10b981; color: #065f46; padding: 1px 6px; border-radius: 3px; }
    .hdr { text-align: center; border-bottom: 1.5px solid #1e293b; padding-bottom: 4px; margin-bottom: 5px; }
    .org-name { font-size: 14.5px; font-weight: 800; color: #0f172a; line-height: 1.2; }
    .org-sub { font-size: 9.5px; color: #334155; margin-top: 1px; }
    .title-strip {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 3px 9px;
      border-radius: 3px;
      margin-bottom: 5px;
      background: #fff7ed;
      border: 1px solid #fdba74;
      color: #7c2d12;
    }
    .title-mr { font-size: 11.5px; font-weight: 800; }
    .title-en { font-size: 8.5px; font-weight: 700; letter-spacing: 0.4px; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 10px; font-size: 10px; margin-bottom: 5px; line-height: 1.35; }
    .meta-grid .span2 { grid-column: 1 / -1; }
    .lbl { color: #475569; font-weight: 600; }
    .item-table { width: 100%; border-collapse: collapse; margin-bottom: 5px; font-size: 10px; }
    .item-table th, .item-table td { border: 1px solid #64748b; padding: 3px 7px; text-align: left; }
    .item-table th.num, .item-table td.num { text-align: right; }
    .item-table thead th { background: #f1f5f9; font-weight: 800; color: #1e293b; font-size: 9.5px; }
    .item-table tfoot td { background: #ecfdf5; font-weight: 800; border-top: 1.5px solid #334155; }
    .total-amt { font-size: 12px; color: #065f46; }
    .bal-strip {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 6px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 3px;
      padding: 3px 8px;
      font-size: 9.5px;
      margin-bottom: 4px;
      text-align: center;
    }
    .words-row { background: #f8fafc; border: 1px dashed #94a3b8; padding: 3px 8px; font-size: 10px; margin-bottom: 3px; }
    .narration-row { font-size: 9.5px; color: #334155; margin-bottom: 4px; }
    .sig-row { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; margin-top: 22px; font-size: 9px; font-weight: 700; text-align: center; }
    .sig-line { border-top: 1px dashed #475569; margin: 0 6px 2px; }
    .foot-note { margin-top: 5px; padding-top: 2px; border-top: 1px dotted #cbd5e1; font-size: 8px; color: #64748b; text-align: center; }

    body.layout-a4_dual .receipt-card { width: 196mm; }
    .scissor-divider {
      width: 196mm;
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 8px 0;
      font-size: 9.5px;
      color: #64748b;
      font-weight: 700;
    }
    .scissor-divider::before, .scissor-divider::after { content: ''; flex: 1; border-top: 1.5px dashed #94a3b8; }

    body.layout-thermal_80 .receipt-card.copy-office,
    body.layout-thermal_80 .scissor-divider { display: none !important; }
    body.layout-thermal_80 .receipt-card.copy-customer { width: 74mm; padding: 6px 8px; border-width: 1px; }
    body.layout-thermal_80 .org-name { font-size: 12px; }
    body.layout-thermal_80 .org-sub { font-size: 8.5px; }
    body.layout-thermal_80 .title-strip { flex-direction: column; gap: 1px; }
    body.layout-thermal_80 .meta-grid { grid-template-columns: 1fr; font-size: 9px; }
    body.layout-thermal_80 .meta-grid .right { text-align: left; }
    body.layout-thermal_80 .bal-strip { grid-template-columns: 1fr; text-align: left; gap: 2px; }
    body.layout-thermal_80 .sig-row { grid-template-columns: 1fr; gap: 14px; margin-top: 16px; }

    @media print {
      body { background: #fff; }
      .no-print { display: none !important; }
      .paper-wrap { padding: 0; }
      .receipt-card { box-shadow: none; }
      body.layout-a4_dual .receipt-card { width: 100%; }
      body.layout-a4_dual .scissor-divider { width: 100%; margin: 6mm 0; }
      body.layout-thermal_80 .receipt-card.copy-customer { width: 100%; border: none; padding: 0; }
    }
  </style>
</head>
<body class="layout-${initialLayout}">
  <div class="toolbar no-print">
    <div class="toolbar-left">🧾 कर्ज वसुली जमा पावती (${escapeHtml(receipt.receiptNo || '-')})</div>
    <div class="toolbar-actions">
      <button type="button" id="btn-a4" class="btn btn-toggle ${initialLayout === 'a4_dual' ? 'active' : ''}" onclick="setLayout('a4_dual')">📄 A4 दुहेरी प्रत</button>
      <button type="button" id="btn-th" class="btn btn-toggle ${initialLayout === 'thermal_80' ? 'active' : ''}" onclick="setLayout('thermal_80')">🧾 थर्मल 80mm</button>
      <button type="button" class="btn btn-print" onclick="window.print()">🖨️ प्रिंट काढा</button>
      ${waUrl ? `<a class="btn btn-wa" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer">💬 WhatsApp पाठवा</a>` : ''}
      <button type="button" class="btn btn-close" onclick="window.close()">✕ बंद करा</button>
    </div>
  </div>

  <div class="paper-wrap">
    ${renderCopyHtml('ग्राहक प्रत (Customer Copy)', 'copy-customer')}
    <div class="scissor-divider">✂ येथून कापा (Cut Here)</div>
    ${renderCopyHtml('संस्था / रोकडपाल प्रत (Office / Cashier Copy)', 'copy-office')}
  </div>

  <script>
    function setLayout(mode) {
      document.body.className = 'layout-' + mode;
      var ps = document.getElementById('page-style');
      if (ps) {
        ps.textContent = mode === 'thermal_80'
          ? '@page { size: 80mm auto; margin: 3mm; }'
          : '@page { size: A4 portrait; margin: 7mm; }';
      }
      var bA4 = document.getElementById('btn-a4');
      var bTh = document.getElementById('btn-th');
      if (bA4) bA4.classList.toggle('active', mode === 'a4_dual');
      if (bTh) bTh.classList.toggle('active', mode === 'thermal_80');
      try { localStorage.setItem('${LOAN_RECEIPT_LAYOUT_KEY}', mode); } catch (e) {}
    }
  <\/script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  return true;
}

export async function fetchAndOpenLoanReceiptInNewTab(
  collectionId: number,
  sanstha?: LoanReceiptSanstha | null,
  isDuplicate = false,
  fallbackCashier?: string | null
): Promise<boolean> {
  // Open window synchronously before any await so browser popup blockers allow it
  const win = window.open('', '_blank');
  if (!win) {
    return false;
  }

  win.document.open();
  win.document.write(
    `<!DOCTYPE html><html lang="mr"><head><meta charset="UTF-8" /><title>पावती लोड होत आहे...</title></head><body style="font-family:sans-serif;text-align:center;padding:48px;color:#334155;">⏳ कर्ज वसुली पावती तयार होत आहे...</body></html>`
  );
  win.document.close();

  try {
    let resolvedSanstha = sanstha;
    const [collRes, sansthaRes] = await Promise.all([
      axios.get(`/api/LoanCollections/${collectionId}`),
      resolvedSanstha ? Promise.resolve(null) : axios.get('/api/SansthaDetails').catch(() => null),
    ]);

    if (!resolvedSanstha && sansthaRes?.data) {
      resolvedSanstha = Array.isArray(sansthaRes.data) ? sansthaRes.data[0] : sansthaRes.data;
    }

    const col = collRes.data;
    if (!col) {
      win.document.open();
      win.document.write(
        `<!DOCTYPE html><html lang="mr"><head><meta charset="UTF-8" /></head><body style="font-family:sans-serif;text-align:center;padding:48px;color:#b91c1c;">पावती सापडली नाही.</body></html>`
      );
      win.document.close();
      return true;
    }

    const borrower = col.loanAccount?.customer;
    const borrowerName = borrower
      ? `${borrower.firstName || ''} ${borrower.middleName || ''} ${borrower.lastName || ''}`.replace(/\s+/g, ' ').trim()
      : 'खातेदार';
    const fees: LoanReceiptFeeItem[] = Array.isArray(col.fees)
      ? col.fees
          .filter((f: any) => Number(f.amount || 0) > 0)
          .map((f: any) => ({
            name: f.ledger?.ledgerName || f.ledgerName || 'इतर वसूल',
            amount: Number(f.amount || 0),
          }))
      : [];
    const feesTotal = fees.reduce((s, f) => s + f.amount, 0);
    const totalCollected = Number(col.totalAmountReceived || 0) + feesTotal;

    const receipt: LoanReceiptData = {
      loanCollectionID: col.loanCollectionID,
      receiptNo: String(col.receiptNo || '-'),
      collectionDate: String(col.collectionDate || ''),
      loanAccountNo: String(col.loanAccount?.loanAccountNo || '-'),
      legacyAccountNumber: col.loanAccount?.legacyAccountNumber || null,
      loanType: col.loanAccount?.loanRate?.shortName || col.loanAccount?.loanRate?.loanType || null,
      borrowerName,
      cifNo: borrower?.cifNo || null,
      mobileNo: borrower?.mobileNo || null,
      collectingBranchName: col.branch?.branchName || null,
      homeBranchName: col.loanAccount?.branch?.branchName || null,
      isCrossBranch: Boolean(col.isCrossBranch || (col.homeBranchID && col.homeBranchID !== col.branchID)),
      paymentMode: String(col.paymentMode || 'Cash'),
      bankName: col.bankName || null,
      chequeNo: col.chequeNo || null,
      transferFromPigmyAccountNo: col.transferFromPigmyAccountNo || null,
      transferFromSavingAccountNo: col.transferFromSavingAccountNo || null,
      savingCustomerName: col.savingCustomerName || null,
      fees,
      penaltyInterestCollected: Number(col.penaltyInterestCollected || 0),
      receivableInterestCollected: Number(col.receivableInterestCollected || 0),
      interestCollected: Number(col.interestCollected || 0),
      surchargeCollected: Number(col.surchargeCollected || 0),
      principalCollected: Number(col.principalCollected || 0),
      totalCollected,
      remainingPrincipalBalance:
        col.loanAccount?.principalBalance !== undefined ? Number(col.loanAccount.principalBalance) : undefined,
      isOTS: Boolean(col.isOTS),
      isLoanClosed: col.loanAccount?.status === 'Closed' || col.loanAccount?.status === 'Closed_OTS',
      remarks: col.remarks || null,
      cashierName: col.cashier?.cashierName || col.createdByUser?.username || fallbackCashier || null,
      isDuplicate,
    };

    openLoanReceiptInNewTab(receipt, resolvedSanstha, win);
    return true;
  } catch (err) {
    console.error('Error opening loan receipt:', err);
    win.document.open();
    win.document.write(
      `<!DOCTYPE html><html lang="mr"><head><meta charset="UTF-8" /></head><body style="font-family:sans-serif;text-align:center;padding:48px;color:#b91c1c;">पावती लोड करताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.</body></html>`
    );
    win.document.close();
    return true;
  }
}
