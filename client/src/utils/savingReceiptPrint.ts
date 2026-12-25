import { getAmountInWordsMarathi } from './marathiWords';

export interface SavingReceiptSanstha {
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

export interface SavingReceiptData {
  transactionID?: number;
  voucherNo?: string;
  transactionDate: string;
  transactionType: 'Deposit' | 'Withdrawal' | string;
  paymentMode: 'Cash' | 'Bank' | 'Transfer' | string;
  amount: number;
  previousBalance?: number;
  balanceAfterTxn: number;
  accountNo: string;
  oldAccountNo?: string | null;
  customerName: string;
  cifNo?: string | null;
  mobileNo?: string | null;
  branchName?: string | null;
  schemeName?: string | null;
  bankLedgerName?: string | null;
  checkNo?: string | null;
  targetAccountNo?: string | null;
  targetCustomerName?: string | null;
  narration?: string | null;
  cashierName?: string | null;
  isDuplicate?: boolean;
}

const RECEIPT_LAYOUT_STORAGE_KEY = 'cbs_saving_receipt_layout';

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
  return String(val);
};

const formatMoney = (n: number): string =>
  Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const formatAccountDisplay = (raw?: string | null): string => {
  if (!raw) return '-';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 14) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 13)}-${digits.slice(13)}`;
  }
  return raw;
};

const buildSansthaAddress = (s?: SavingReceiptSanstha | null): string => {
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

export function openSavingReceiptInNewTab(
  receipt: SavingReceiptData,
  sanstha?: SavingReceiptSanstha | null
): boolean {
  const win = window.open('', '_blank');
  if (!win) {
    return false;
  }

  let initialLayout: 'a4_dual' | 'thermal_80' = 'a4_dual';
  try {
    const saved = localStorage.getItem(RECEIPT_LAYOUT_STORAGE_KEY);
    if (saved === 'thermal_80') initialLayout = 'thermal_80';
  } catch {
    // ignore
  }

  const isDeposit = receipt.transactionType === 'Deposit';
  const isTransfer = receipt.paymentMode === 'Transfer';
  const isBank = receipt.paymentMode === 'Bank';

  const amount = Math.round(Number(receipt.amount || 0) * 100) / 100;
  const balanceAfter = Math.round(Number(receipt.balanceAfterTxn || 0) * 100) / 100;
  const previousBalance =
    receipt.previousBalance !== undefined
      ? Math.round(Number(receipt.previousBalance) * 100) / 100
      : Math.round((isDeposit ? balanceAfter - amount : balanceAfter + amount) * 100) / 100;

  const receiptTitleMr = isTransfer
    ? 'बचत खाते वर्ग पावती'
    : isDeposit
      ? 'बचत ठेव भरणा पावती'
      : 'बचत ठेव काढणी / पेमेंट पावती';
  const receiptTitleEn = isTransfer
    ? 'SAVING TRANSFER RECEIPT'
    : isDeposit
      ? 'SAVING DEPOSIT RECEIPT'
      : 'SAVING WITHDRAWAL RECEIPT';

  const modeLabel = isTransfer ? 'खाते वर्ग (Transfer)' : isBank ? 'बँक (Bank)' : 'रोख (Cash)';
  const amountLabel = isDeposit ? 'जमा रक्कम (Cr)' : 'नावे रक्कम (Dr)';
  const amountSign = isDeposit ? '+' : '-';
  const wordsMr = getAmountInWordsMarathi(amount);
  const dateDisplay = formatDateDmy(receipt.transactionDate);
  const sansthaName = sanstha?.sansthaNameMarathi || sanstha?.sansthaName || 'सहकारी पतसंस्था मर्यादित';
  const sansthaAddr = buildSansthaAddress(sanstha);
  const regNo = sanstha?.registrationNo || '-';
  const phoneNo = sanstha?.phoneNo || sanstha?.contactNo || '-';
  const branchDisplay = receipt.branchName || 'मुख्य शाखा';
  const accDisplay = formatAccountDisplay(receipt.accountNo);
  const oldAccPart =
    receipt.oldAccountNo && receipt.oldAccountNo !== receipt.accountNo
      ? ` (जुना क्र.: ${receipt.oldAccountNo})`
      : '';
  const voucherDisplay = receipt.voucherNo || (receipt.transactionID ? `TXN-${receipt.transactionID}` : '-');

  const cleanPhone = String(receipt.mobileNo || '').replace(/\D/g, '').slice(-10);
  const waMsg = [
    `*${sansthaName}*`,
    branchDisplay ? `शाखा: ${branchDisplay}` : '',
    `${receiptTitleMr}${receipt.isDuplicate ? ' (डुप्लिकेट)' : ''}`,
    `दिनांक: ${dateDisplay}`,
    `पावती/व्हाउचर क्र.: ${voucherDisplay}`,
    `खातेदार: ${receipt.customerName || '-'}`,
    `खाते क्र.: ${accDisplay}`,
    `${amountLabel}: ₹${formatMoney(amount)} (${modeLabel})`,
    `पूर्वीची शिल्लक: ₹${formatMoney(previousBalance)}`,
    `चालू शिल्लक: ₹${formatMoney(balanceAfter)}`,
    receipt.narration ? `तपशील: ${receipt.narration}` : '',
    'धन्यवाद!',
  ]
    .filter(Boolean)
    .join('\n');
  const waUrl =
    cleanPhone.length === 10
      ? `https://api.whatsapp.com/send?phone=91${cleanPhone}&text=${encodeURIComponent(waMsg)}`
      : '';

  const renderCopyHtml = (copyLabel: string, copyClass: string) => `
    <div class="receipt-card ${copyClass}">
      <div class="card-top-bar">
        <span class="copy-badge">${escapeHtml(copyLabel)}</span>
        ${receipt.isDuplicate ? '<span class="dup-badge">डुप्लिकेट प्रत / DUPLICATE</span>' : ''}
      </div>

      <div class="hdr">
        <div class="org-name">${escapeHtml(sansthaName)}</div>
        ${sansthaAddr ? `<div class="org-sub">${escapeHtml(sansthaAddr)}</div>` : ''}
        <div class="org-sub">नोंदणी क्र.: ${escapeHtml(regNo)} | फोन: ${escapeHtml(phoneNo)} | शाखा: ${escapeHtml(branchDisplay)}</div>
      </div>

      <div class="title-strip ${isDeposit ? 'tone-cr' : isTransfer ? 'tone-tr' : 'tone-dr'}">
        <span class="title-mr">${escapeHtml(receiptTitleMr)}</span>
        <span class="title-en">${escapeHtml(receiptTitleEn)}</span>
      </div>

      <div class="meta-grid">
        <div><span class="lbl">पावती / व्हाउचर क्र.:</span> <strong class="mono">${escapeHtml(voucherDisplay)}</strong></div>
        <div class="right"><span class="lbl">दिनांक:</span> <strong class="mono">${escapeHtml(dateDisplay)}</strong></div>
        <div><span class="lbl">खाते क्र.:</span> <strong class="mono">${escapeHtml(accDisplay)}</strong>${escapeHtml(oldAccPart)}</div>
        <div class="right"><span class="lbl">व्यवहार माध्यम:</span> <strong>${escapeHtml(modeLabel)}</strong></div>
        <div class="span2"><span class="lbl">खातेदार नाव:</span> <strong>${escapeHtml(receipt.customerName || '-')}</strong>${receipt.cifNo ? ` <span class="mono muted">(CIF: ${escapeHtml(receipt.cifNo)})</span>` : ''}${receipt.schemeName ? ` • <span class="muted">${escapeHtml(receipt.schemeName)}</span>` : ''}</div>
        ${isBank && (receipt.bankLedgerName || receipt.checkNo) ? `<div class="span2"><span class="lbl">बँक तपशील:</span> ${escapeHtml(receipt.bankLedgerName || '-')}${receipt.checkNo ? ` | चेक / UTR क्र.: <strong class="mono">${escapeHtml(receipt.checkNo)}</strong>` : ''}</div>` : ''}
        ${isTransfer && receipt.targetAccountNo ? `<div class="span2"><span class="lbl">वर्ग खाते (Target A/c):</span> <strong class="mono">${escapeHtml(formatAccountDisplay(receipt.targetAccountNo))}</strong>${receipt.targetCustomerName ? ` - ${escapeHtml(receipt.targetCustomerName)}` : ''}</div>` : ''}
      </div>

      <table class="amt-table">
        <thead>
          <tr>
            <th>पूर्वीची शिल्लक (₹)</th>
            <th class="${isDeposit ? 'col-cr' : 'col-dr'}">${escapeHtml(amountLabel)} (₹)</th>
            <th class="col-bal">व्यवहारानंतर चालू शिल्लक (₹)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="mono">₹ ${escapeHtml(formatMoney(previousBalance))}</td>
            <td class="mono big-amt ${isDeposit ? 'txt-cr' : 'txt-dr'}">${escapeHtml(amountSign)} ₹ ${escapeHtml(formatMoney(amount))}</td>
            <td class="mono big-bal">₹ ${escapeHtml(formatMoney(balanceAfter))}</td>
          </tr>
        </tbody>
      </table>

      <div class="words-row">
        <span class="lbl">अक्षरी रक्कम:</span> <strong>${escapeHtml(wordsMr)}</strong>
      </div>
      ${receipt.narration ? `<div class="narration-row"><span class="lbl">तपशील:</span> ${escapeHtml(receipt.narration)}</div>` : ''}

      <div class="sig-row ${!isDeposit ? 'sig-3' : 'sig-2'}">
        ${!isDeposit ? '<div class="sig-box"><div class="sig-line"></div><div>पैसे मिळाले — खातेदार स्वाक्षरी</div></div>' : ''}
        <div class="sig-box"><div class="sig-line"></div><div>रोकडपाल / लिपिक${receipt.cashierName ? ` (${escapeHtml(receipt.cashierName)})` : ''}</div></div>
        <div class="sig-box"><div class="sig-line"></div><div>अधिकृत अधिकारी / व्यवस्थापक</div></div>
      </div>

      <div class="foot-note">ही संगणकीय पावती आहे. तक्रार असल्यास पावती क्रमांकासह शाखेशी संपर्क साधा.</div>
    </div>
  `;

  const html = `<!DOCTYPE html>
<html lang="mr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(receiptTitleMr)} - ${escapeHtml(voucherDisplay)}</title>
  <style id="page-style">
    @page { size: ${initialLayout === 'thermal_80' ? '80mm auto' : 'A4 portrait'}; margin: ${initialLayout === 'thermal_80' ? '3mm' : '8mm'}; }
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
    .toolbar-left { font-size: 12.5px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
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

    .paper-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 16px 10px 28px;
    }
    .receipt-card {
      background: #fff;
      border: 1.5px solid #334155;
      border-radius: 4px;
      padding: 10px 14px;
      box-shadow: 0 4px 16px rgba(15,23,42,0.12);
    }
    .card-top-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 4px;
    }
    .copy-badge {
      font-size: 9.5px;
      font-weight: 800;
      background: #f1f5f9;
      border: 1px solid #94a3b8;
      color: #0f172a;
      padding: 1px 7px;
      border-radius: 3px;
    }
    .dup-badge {
      font-size: 9px;
      font-weight: 800;
      background: #fef3c7;
      border: 1px solid #f59e0b;
      color: #92400e;
      padding: 1px 7px;
      border-radius: 3px;
    }
    .hdr { text-align: center; border-bottom: 1.5px solid #1e293b; padding-bottom: 5px; margin-bottom: 6px; }
    .org-name { font-size: 15px; font-weight: 800; color: #0f172a; line-height: 1.25; }
    .org-sub { font-size: 10px; color: #334155; margin-top: 1px; }
    .title-strip {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 3.5px 10px;
      border-radius: 3px;
      margin-bottom: 7px;
      border: 1px solid #cbd5e1;
    }
    .tone-cr { background: #ecfdf5; border-color: #6ee7b7; color: #065f46; }
    .tone-dr { background: #fff1f2; border-color: #fda4af; color: #9f1239; }
    .tone-tr { background: #eff6ff; border-color: #93c5fd; color: #1e40af; }
    .title-mr { font-size: 12px; font-weight: 800; }
    .title-en { font-size: 9px; font-weight: 700; letter-spacing: 0.4px; }
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 3px 10px;
      font-size: 10.5px;
      margin-bottom: 7px;
      line-height: 1.4;
    }
    .meta-grid .span2 { grid-column: 1 / -1; }
    .lbl { color: #475569; font-weight: 600; }
    .amt-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 6px;
      font-size: 10.5px;
    }
    .amt-table th, .amt-table td {
      border: 1px solid #64748b;
      padding: 4px 8px;
      text-align: center;
    }
    .amt-table th { background: #f1f5f9; font-size: 9.5px; font-weight: 700; color: #1e293b; }
    .amt-table th.col-cr { background: #d1fae5; color: #065f46; }
    .amt-table th.col-dr { background: #ffe4e6; color: #9f1239; }
    .amt-table th.col-bal { background: #e2e8f0; color: #0f172a; }
    .big-amt { font-size: 13px; font-weight: 900; }
    .txt-cr { color: #047857; }
    .txt-dr { color: #be123c; }
    .big-bal { font-size: 12px; font-weight: 800; color: #0f172a; }
    .words-row {
      background: #f8fafc;
      border: 1px dashed #94a3b8;
      padding: 4px 8px;
      font-size: 10.5px;
      margin-bottom: 4px;
    }
    .narration-row { font-size: 10px; color: #334155; margin-bottom: 6px; }
    .sig-row {
      display: grid;
      gap: 14px;
      margin-top: 28px;
      font-size: 9.5px;
      font-weight: 700;
      text-align: center;
    }
    .sig-2 { grid-template-columns: 1fr 1fr; }
    .sig-3 { grid-template-columns: 1fr 1fr 1fr; }
    .sig-line { border-top: 1px dashed #475569; margin: 0 8px 3px; }
    .foot-note {
      margin-top: 7px;
      padding-top: 3px;
      border-top: 1px dotted #cbd5e1;
      font-size: 8.5px;
      color: #64748b;
      text-align: center;
    }

    /* A4 Dual Copy mode */
    body.layout-a4_dual .receipt-card {
      width: 194mm;
    }
    .scissor-divider {
      width: 194mm;
      display: flex;
      align-items: center;
      gap: 8px;
      margin: 12px 0;
      font-size: 10px;
      color: #64748b;
      font-weight: 700;
    }
    .scissor-divider::before,
    .scissor-divider::after {
      content: '';
      flex: 1;
      border-top: 1.5px dashed #94a3b8;
    }

    /* Thermal 80mm mode */
    body.layout-thermal_80 .receipt-card.copy-office,
    body.layout-thermal_80 .scissor-divider {
      display: none !important;
    }
    body.layout-thermal_80 .receipt-card.copy-customer {
      width: 74mm;
      padding: 6px 8px;
      border-width: 1px;
    }
    body.layout-thermal_80 .org-name { font-size: 12.5px; }
    body.layout-thermal_80 .org-sub { font-size: 8.5px; }
    body.layout-thermal_80 .title-strip { flex-direction: column; gap: 1px; padding: 3px 6px; }
    body.layout-thermal_80 .title-mr { font-size: 11px; }
    body.layout-thermal_80 .title-en { font-size: 7.5px; }
    body.layout-thermal_80 .meta-grid { grid-template-columns: 1fr; font-size: 9.5px; gap: 2px; }
    body.layout-thermal_80 .meta-grid .right { text-align: left; }
    body.layout-thermal_80 .amt-table th,
    body.layout-thermal_80 .amt-table td { padding: 3px 4px; font-size: 9px; }
    body.layout-thermal_80 .big-amt { font-size: 11px; }
    body.layout-thermal_80 .big-bal { font-size: 10px; }
    body.layout-thermal_80 .sig-row { grid-template-columns: 1fr; gap: 18px; margin-top: 18px; }

    @media print {
      body { background: #fff; }
      .no-print { display: none !important; }
      .paper-wrap { padding: 0; }
      .receipt-card { box-shadow: none; }
      body.layout-a4_dual .receipt-card { width: 100%; }
      body.layout-a4_dual .scissor-divider { width: 100%; margin: 8mm 0; }
      body.layout-thermal_80 .receipt-card.copy-customer { width: 100%; border: none; padding: 0; }
    }
  </style>
</head>
<body class="layout-${initialLayout}">
  <div class="toolbar no-print">
    <div class="toolbar-left">
      <span>🧾 ${escapeHtml(receiptTitleMr)} (${escapeHtml(voucherDisplay)})</span>
    </div>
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
          : '@page { size: A4 portrait; margin: 8mm; }';
      }
      var bA4 = document.getElementById('btn-a4');
      var bTh = document.getElementById('btn-th');
      if (bA4) bA4.classList.toggle('active', mode === 'a4_dual');
      if (bTh) bTh.classList.toggle('active', mode === 'thermal_80');
      try { localStorage.setItem('${RECEIPT_LAYOUT_STORAGE_KEY}', mode); } catch (e) {}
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
