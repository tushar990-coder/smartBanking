import React, { useRef, useState, useEffect } from 'react';
import { Printer, X, FileText } from 'lucide-react';
import { getAmountInWordsMarathi } from '../utils/marathiWords';

interface Props {
  application: any;
  onClose: () => void;
}

const LoanApplicationPrintModal: React.FC<Props> = ({ application, onClose }) => {
  const [sanstha, setSanstha] = useState<any>(null);
  const [borrowerProfile, setBorrowerProfile] = useState<{
    memberCode?: string;
    shareCapital?: number;
  } | null>(null);
  const printSheetRef = useRef<HTMLDivElement>(null);

  const borrower = application?.customer || application?.member?.customer || application?.member || {};
  const coMember1 = application?.coCustomer || application?.coMember?.customer || application?.coMember || {};
  const coMember2 = application?.coCustomer2 || application?.coMember2?.customer || application?.coMember2 || {};
  const guarantor1 = application?.guarantor1Customer || {};
  const guarantor2 = application?.guarantor2Customer || {};
  const director = application?.recommendedByDirector || {};
  const loanRate = application?.loanRate || {};
  const branch = application?.branch || {};

  useEffect(() => {
    fetch('/api/SansthaDetails')
      .then(res => (res.ok ? res.json() : []))
      .then(data => {
        if (Array.isArray(data) && data.length > 0) {
          setSanstha(data[0]);
        }
      })
      .catch(err => console.error('Failed to fetch SansthaDetails:', err));
  }, []);

  // Enrich borrower's live Member Code & Share Capital (CustomerID-first)
  useEffect(() => {
    const custId = application?.customerID || borrower?.customerID;
    if (!custId) {
      setBorrowerProfile(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/Reports/Customer360/${custId}`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (cancelled || !data) return;
        const memberCode =
          data?.profile?.memberCode ||
          data?.member?.memberCode ||
          borrower?.memberProfile?.memberCode ||
          borrower?.memberCode ||
          '';
        const shareCapital =
          typeof data?.profile?.shareCapital === 'number'
            ? data.profile.shareCapital
            : typeof data?.portfolio?.shares?.balance === 'number'
              ? data.portfolio.shares.balance
              : undefined;
        setBorrowerProfile({ memberCode, shareCapital });
      })
      .catch(() => {
        // Non-blocking enrichment
      });
    return () => {
      cancelled = true;
    };
  }, [application?.customerID, borrower?.customerID]);

  // Bulletproof isolated A4 iframe printing — zero blank pages, zero clipped modal overflow, crisp Devanagari fonts
  const handlePrint = () => {
    const sheetEl = printSheetRef.current;
    const docTitle = `Loan_Application_${application?.applicationNo || 'Draft'}`;

    if (!sheetEl) {
      window.print();
      return;
    }

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const iframeDoc = iframe.contentWindow?.document;
    if (!iframeDoc) {
      document.body.removeChild(iframe);
      window.print();
      return;
    }

    const headStyles = Array.from(
      document.querySelectorAll('link[rel="stylesheet"], style')
    )
      .map(el => el.outerHTML)
      .join('\n');

    iframeDoc.open();
    iframeDoc.write(`<!DOCTYPE html>
<html lang="mr">
<head>
  <meta charset="UTF-8" />
  <title>${docTitle}</title>
  ${headStyles}
  <style>
    @page {
      size: A4 portrait;
      margin: 8mm 9mm;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #000000 !important;
      width: 100% !important;
      height: auto !important;
      overflow: visible !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    #printable-loan-application {
      width: 100% !important;
      max-width: 100% !important;
      min-height: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      border: none !important;
      box-shadow: none !important;
      background: #ffffff !important;
      color: #000000 !important;
    }
    .print-avoid-break {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
    table {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
    tr {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
  </style>
</head>
<body>
  ${sheetEl.outerHTML}
</body>
</html>`);
    iframeDoc.close();

    const triggerPrint = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
        }, 1200);
      }
    };

    // Wait briefly so cloned stylesheet links finish applying before print dialog opens
    setTimeout(triggerPrint, 250);
  };

  const formatDate = (dateVal: any) => {
    if (!dateVal) return '-';
    try {
      const d = new Date(dateVal);
      if (isNaN(d.getTime())) return String(dateVal);
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = d.getFullYear();
      return `${day}/${month}/${year}`;
    } catch {
      return String(dateVal);
    }
  };

  const formatCurrency = (val: any, decimals: number = 2) => {
    const num = Number(val);
    if (!isFinite(num)) return '₹0.00';
    return `₹${num.toLocaleString('en-IN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
  };

  const formatFullName = (p: any) =>
    [p?.firstName, p?.middleName, p?.lastName].filter(Boolean).join(' ').trim() || '-';

  const formatEngName = (p: any) =>
    [p?.firstNameEng, p?.middleNameEng, p?.lastNameEng].filter(Boolean).join(' ').trim();

  const formatAddress = (p: any) => {
    if (!p) return '-';
    if (p.address && String(p.address).trim()) return String(p.address).trim();
    const parts = [p.village, p.taluka ? `ता. ${p.taluka}` : '', p.district ? `जि. ${p.district}` : ''].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : '-';
  };

  const formatKyc = (p: any) => {
    const aadhaar = p?.aadhaarNo || p?.aadharNo || '';
    const pan = p?.panNo || p?.pANNo || '';
    if (aadhaar && pan) return `${aadhaar} / ${pan}`;
    if (aadhaar) return `आधार: ${aadhaar}`;
    if (pan) return `पॅन: ${pan}`;
    return '-';
  };

  const formatIdentityCode = (p: any, explicitMemberCode?: string) => {
    const mCode = explicitMemberCode || p?.memberProfile?.memberCode || p?.memberCode || '';
    const cif = p?.cifNo || p?.cIFNo || '';
    const legacy = p?.legacyCustomerNo || '';
    const parts: string[] = [];
    if (mCode) parts.push(`सभासद: ${mCode}`);
    if (cif) parts.push(`CIF: ${cif}`);
    if (legacy) parts.push(`जुना क्र.: ${legacy}`);
    return parts.length > 0 ? parts.join(' | ') : '-';
  };

  const requestedAmount = Number(application?.requestedAmount || 0);
  const amountInWords = getAmountInWordsMarathi(requestedAmount);

  const effectiveMonthlyIncome =
    Number(application?.monthlyIncome || 0) > 0
      ? Number(application.monthlyIncome)
      : Number(borrower?.monthlyIncome || 0) > 0
        ? Number(borrower.monthlyIncome)
        : 0;
  const existingObligations = Number(application?.existingMonthlyObligations || 0);

  const hasCoBorrower1 = Boolean(coMember1?.customerID || coMember1?.cifNo || coMember1?.firstName);
  const hasCoBorrower2 = Boolean(coMember2?.customerID || coMember2?.cifNo || coMember2?.firstName);
  const coBorrowersList = [
    hasCoBorrower1 ? { label: 'सह-कर्जदार क्र. १', data: coMember1 } : null,
    hasCoBorrower2 ? { label: 'सह-कर्जदार क्र. २', data: coMember2 } : null,
  ].filter(Boolean) as { label: string; data: any }[];

  const sanctionStatus = String(application?.sanctionStatus || 'Pending');
  const isSanctioned = sanctionStatus === 'Sanctioned' && Number(application?.sanctionedAmount || 0) > 0;
  const isRejected = sanctionStatus === 'Rejected' || sanctionStatus === 'Cancelled';
  const isOnHold = sanctionStatus === 'OnHold';

  const effectiveMemberCode =
    borrowerProfile?.memberCode ||
    borrower?.memberProfile?.memberCode ||
    borrower?.memberCode ||
    '';

  const disbursementModeLabel =
    application?.disbursementModeAllowed === 'MultiTranche'
      ? 'टप्प्याटप्प्याने (Multi-Tranche)'
      : 'एकरकमी (Single)';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-hidden print-modal-container">
      <div className="bg-white rounded-md shadow-2xl border border-gray-300 w-full max-w-5xl max-h-[96vh] flex flex-col overflow-hidden">

        {/* Top ERP Action Header (Hidden on Print) */}
        <div className="bg-slate-900 text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-slate-800 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="text-xs sm:text-sm font-bold flex items-center gap-2 truncate">
              <span className="truncate">कर्ज मागणी व मंजुरी अर्ज (Loan Application Form)</span>
              <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] px-2 py-0.5 rounded font-mono shrink-0">
                {application?.applicationNo || 'APP-DRAFT'}
              </span>
              {sanctionStatus && (
                <span
                  className={`text-[10px] px-2 py-0.5 rounded font-bold shrink-0 ${
                    isSanctioned
                      ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-400/40'
                      : isRejected
                        ? 'bg-rose-600/30 text-rose-200 border border-rose-400/40'
                        : isOnHold
                          ? 'bg-amber-600/30 text-amber-200 border border-amber-400/40'
                          : 'bg-slate-700 text-slate-200 border border-slate-600'
                  }`}
                >
                  {isSanctioned
                    ? 'मंजूर (Sanctioned)'
                    : isRejected
                      ? 'नामंजूर (Rejected)'
                      : isOnHold
                        ? 'होल्डवर (On Hold)'
                        : 'प्रलंबित (Pending)'}
                </span>
              )}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
            >
              <Printer size={15} />
              <span>प्रिंट करा (Print A4)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-white/70 hover:text-white hover:bg-white/10 p-1.5 rounded transition-colors cursor-pointer"
              title="बंद करा"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* SCROLLABLE A4 PREVIEW CANVAS (items-start prevents white-sheet cutoff!)   */}
        {/* ========================================================================= */}
        <div className="overflow-y-auto flex-1 p-3 sm:p-5 bg-slate-200/90 flex justify-center items-start">
          <div
            ref={printSheetRef}
            id="printable-loan-application"
            className="w-[210mm] max-w-full min-h-[297mm] h-fit bg-white text-slate-950 px-[9mm] py-[8mm] shadow-xl text-[10.5px] leading-snug space-y-2.5 font-sans border border-slate-300 box-border"
          >
            {/* 1. Society Letterhead */}
            <div className="text-center border-b-2 border-black pb-2 space-y-0.5 print-avoid-break">
              <div className="text-[9.5px] font-bold text-gray-700 tracking-wider">
                ।। श्री गणेशाय नमः ।।
              </div>
              <h1 className="text-[17px] font-black text-black tracking-wide leading-tight">
                {sanstha?.sansthaName || 'नागरी सहकारी पतसंस्था मर्यादित'}
              </h1>
              <p className="text-[9.5px] text-gray-800 font-medium">
                {sanstha?.address || ''}
                {sanstha?.phoneNo ? ` | फोन: ${sanstha.phoneNo}` : ''}
                {sanstha?.registrationNo ? ` | नोंदणी क्र.: ${sanstha.registrationNo}` : ''}
              </p>
              <div className="inline-block bg-black text-white font-black text-[11px] px-4 py-0.5 rounded-xs mt-1 tracking-wider uppercase">
                कर्ज मागणी व मंजुरी अर्ज (Loan Application &amp; Sanction Form)
              </div>
            </div>

            {/* 2. Metadata Bar: Application No, Date, Branch, Scheme & Linked Account */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-50 px-2 py-1.5 rounded-xs border border-black text-[10px] print-avoid-break">
              <div>
                <span className="text-gray-600 block text-[9px]">अर्ज क्रमांक:</span>
                <strong className="text-black font-mono font-bold">{application?.applicationNo || '-'}</strong>
              </div>
              <div>
                <span className="text-gray-600 block text-[9px]">अर्ज दिनांक:</span>
                <strong className="text-black font-mono">{formatDate(application?.applicationDate)}</strong>
              </div>
              <div>
                <span className="text-gray-600 block text-[9px]">शाखा (Branch):</span>
                <strong className="text-black">{branch?.branchName || (application?.branchID ? `शाखा #${application.branchID}` : 'मुख्य शाखा')}</strong>
              </div>
              <div>
                <span className="text-gray-600 block text-[9px]">कर्ज योजना:</span>
                <strong className="text-black">{loanRate?.shortName || loanRate?.loanType || application?.loanType || 'सामान्य कर्ज'}</strong>
                {application?.loanAccountNo && (
                  <span className="block font-mono text-[9px] text-gray-700">खाते क्र.: {application.loanAccountNo}</span>
                )}
              </div>
            </div>

            {/* 3. Section 1: कर्जदार सभासदाचा सविस्तर तपशील */}
            <div className="border border-black rounded-xs overflow-hidden print-avoid-break">
              <div className="bg-slate-200 px-2 py-1 font-bold text-black border-b border-black flex flex-wrap justify-between items-center gap-1 text-[10.5px]">
                <span>१. कर्जदार सभासदाची सविस्तर माहिती (Borrower Details)</span>
                <span className="font-mono text-[9.5px] font-semibold">
                  {formatIdentityCode(borrower, effectiveMemberCode)}
                  {typeof borrowerProfile?.shareCapital === 'number' && borrowerProfile.shareCapital > 0
                    ? ` | भागभांडवल: ${formatCurrency(borrowerProfile.shareCapital, 0)}`
                    : ''}
                </span>
              </div>
              <div className="p-2 grid grid-cols-2 sm:grid-cols-4 gap-x-2.5 gap-y-1.5 text-[10.5px]">
                <div className="sm:col-span-2">
                  <span className="text-gray-600 block text-[9.5px]">सभासदाचे पूर्ण नाव:</span>
                  <strong className="text-black text-[11.5px]">{formatFullName(borrower)}</strong>
                  {formatEngName(borrower) && (
                    <span className="block text-[9.5px] text-gray-600">({formatEngName(borrower)})</span>
                  )}
                </div>
                <div>
                  <span className="text-gray-600 block text-[9.5px]">मोबाईल क्रमांक:</span>
                  <strong className="font-mono text-black">{borrower?.mobileNo || '-'}</strong>
                </div>
                <div>
                  <span className="text-gray-600 block text-[9.5px]">आधार / पॅन क्र.:</span>
                  <strong className="font-mono text-black break-all">{formatKyc(borrower)}</strong>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-gray-600 block text-[9.5px]">पूर्ण पत्ता व गाव:</span>
                  <strong className="text-black">{formatAddress(borrower)}</strong>
                </div>
                <div>
                  <span className="text-gray-600 block text-[9.5px]">व्यवसाय / नोकरी:</span>
                  <strong className="text-black">{borrower?.occupation || '-'}</strong>
                </div>
                <div>
                  <span className="text-gray-600 block text-[9.5px]">मासिक उत्पन्न / इतर हप्ते:</span>
                  <strong className="font-mono text-black">
                    {effectiveMonthlyIncome > 0 ? formatCurrency(effectiveMonthlyIncome, 0) : '-'}
                  </strong>
                  {existingObligations > 0 && (
                    <span className="block text-[9px] text-gray-700 font-mono">
                      इतर हप्ते: {formatCurrency(existingObligations, 0)}/महिना
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* 4. Section 2: मागणी केलेल्या कर्जाचा तपशील */}
            <div className="border border-black rounded-xs overflow-hidden print-avoid-break">
              <div className="bg-slate-200 px-2 py-1 font-bold text-black border-b border-black flex justify-between items-center text-[10.5px]">
                <span>२. मागणी केलेल्या कर्जाचा तपशील (Loan Requirement &amp; Terms)</span>
                <span className="text-[9.5px] font-semibold">वाटप प्रकार: {disbursementModeLabel}</span>
              </div>
              <div className="p-2 grid grid-cols-2 sm:grid-cols-4 gap-x-2.5 gap-y-1.5 text-[10.5px]">
                <div>
                  <span className="text-gray-600 block text-[9.5px]">मागणी केलेली रक्कम:</span>
                  <strong className="text-xs font-black text-black font-mono">{formatCurrency(requestedAmount)}</strong>
                </div>
                <div className="sm:col-span-3">
                  <span className="text-gray-600 block text-[9.5px]">अक्षरी रक्कम:</span>
                  <strong className="text-black font-semibold">{amountInWords}</strong>
                </div>
                <div>
                  <span className="text-gray-600 block text-[9.5px]">परतफेडीची मुदत:</span>
                  <strong className="font-mono text-black">
                    {application?.durationMonths || 12} महिने ({application?.noOfInstallments || application?.durationMonths || 12} हप्ते)
                  </strong>
                  {Number(application?.moratoriumMonths || 0) > 0 && (
                    <span className="block text-[9px] text-gray-700">
                      सवलत काळ (Moratorium): {application.moratoriumMonths} महिने
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-gray-600 block text-[9.5px]">व्याजदर (%):</span>
                  <strong className="font-mono text-black">{application?.interestRate || 0}% वार्षिक</strong>
                  {loanRate?.interestCalculationMethod && (
                    <span className="block text-[9px] text-gray-700">{loanRate.interestCalculationMethod}</span>
                  )}
                </div>
                <div>
                  <span className="text-gray-600 block text-[9.5px]">हप्ता प्रकार:</span>
                  <strong className="text-black">{application?.installmentFrequency || 'मासिक (Monthly)'}</strong>
                </div>
                <div>
                  <span className="text-gray-600 block text-[9.5px]">अंदाजित हप्ता रक्कम:</span>
                  <strong className="font-mono text-black">{formatCurrency(application?.installmentAmount || 0)}</strong>
                </div>
                {(application?.firstInstallmentDate || application?.maturityDate) && (
                  <>
                    <div className="sm:col-span-2">
                      <span className="text-gray-600 text-[9.5px]">पहिला हप्ता दिनांक: </span>
                      <strong className="font-mono text-black">{formatDate(application?.firstInstallmentDate)}</strong>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-gray-600 text-[9.5px]">अंदाजित मुदतपूर्ती दिनांक: </span>
                      <strong className="font-mono text-black">{formatDate(application?.maturityDate)}</strong>
                    </div>
                  </>
                )}
                <div className="sm:col-span-4 border-t border-dashed border-gray-300 pt-1">
                  <span className="text-gray-600 text-[9.5px]">कर्जाचा हेतू / कारण (Purpose): </span>
                  <strong className="text-black">{application?.purpose || '-'}</strong>
                </div>
              </div>
            </div>

            {/* 5. Section 3: सह-कर्जदार व जामीनदारांचा तपशील */}
            <div className="border border-black rounded-xs overflow-hidden print-avoid-break">
              <div className="bg-slate-200 px-2 py-1 font-bold text-black border-b border-black text-[10.5px]">
                ३. सह-कर्जदार व जामीनदारांची माहिती (Co-Borrowers &amp; Guarantors)
              </div>

              <div className="p-2 space-y-1.5">
                {/* Co-Borrowers (Supports BOTH Co-Borrower 1 & Co-Borrower 2) */}
                {coBorrowersList.length > 0 && (
                  <div className="space-y-1">
                    {coBorrowersList.map((cb, idx) => (
                      <div key={idx} className="bg-slate-50 px-2 py-1 rounded-xs border border-gray-400 text-[9.5px]">
                        <div className="font-bold text-black mb-0.5">{cb.label} (Co-Borrower):</div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                          <div>नाव: <strong>{formatFullName(cb.data)}</strong></div>
                          <div>ओळख क्र.: <strong className="font-mono">{cb.data?.cifNo || cb.data?.memberCode || '-'}</strong></div>
                          <div>मोबाईल: <strong className="font-mono">{cb.data?.mobileNo || '-'}</strong></div>
                          <div>पत्ता: <strong>{formatAddress(cb.data)}</strong></div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Guarantors Table */}
                <table className="w-full text-left border-collapse border border-black text-[9.5px]">
                  <thead>
                    <tr className="bg-slate-100 font-bold text-black border-b border-black">
                      <th className="p-1 border-r border-black w-28">तपशील</th>
                      <th className="p-1 border-r border-black w-[38%]">जामीनदार क्र. १ (Guarantor 1)</th>
                      <th className="p-1 w-[38%]">जामीनदार क्र. २ (Guarantor 2)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black">
                    <tr>
                      <td className="p-1 bg-slate-50 font-semibold border-r border-black">पूर्ण नाव</td>
                      <td className="p-1 font-bold border-r border-black">{formatFullName(guarantor1)}</td>
                      <td className="p-1 font-bold">{formatFullName(guarantor2)}</td>
                    </tr>
                    <tr>
                      <td className="p-1 bg-slate-50 font-semibold border-r border-black">ओळख क्र. (CIF / कोड)</td>
                      <td className="p-1 font-mono border-r border-black">{formatIdentityCode(guarantor1)}</td>
                      <td className="p-1 font-mono">{formatIdentityCode(guarantor2)}</td>
                    </tr>
                    <tr>
                      <td className="p-1 bg-slate-50 font-semibold border-r border-black">पत्ता व मोबाईल</td>
                      <td className="p-1 border-r border-black">
                        {formatAddress(guarantor1)}
                        {guarantor1?.mobileNo ? ` | मो.: ${guarantor1.mobileNo}` : ''}
                      </td>
                      <td className="p-1">
                        {formatAddress(guarantor2)}
                        {guarantor2?.mobileNo ? ` | मो.: ${guarantor2.mobileNo}` : ''}
                      </td>
                    </tr>
                    <tr>
                      <td className="p-1 bg-slate-50 font-semibold border-r border-black">व्यवसाय व KYC</td>
                      <td className="p-1 border-r border-black">
                        {guarantor1?.occupation || '-'}
                        {formatKyc(guarantor1) !== '-' ? ` | ${formatKyc(guarantor1)}` : ''}
                      </td>
                      <td className="p-1">
                        {guarantor2?.occupation || '-'}
                        {formatKyc(guarantor2) !== '-' ? ` | ${formatKyc(guarantor2)}` : ''}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* 6. Section 4: तारण / सिक्युरिटी तपशील */}
            <div className="border border-black rounded-xs overflow-hidden print-avoid-break">
              <div className="bg-slate-200 px-2 py-1 font-bold text-black border-b border-black flex justify-between items-center text-[10.5px]">
                <span>४. तारण / हमी मालमत्ता तपशील (Security / Collateral Details)</span>
                {Number(application?.securityValue || 0) > 0 && (
                  <span className="font-mono font-bold text-[9.5px]">
                    तारण मूल्यांकन: {formatCurrency(application.securityValue, 0)}
                  </span>
                )}
              </div>
              <div className="p-2 text-[10px] space-y-1">
                <div>
                  <span className="text-gray-600">तारण वर्णन / प्रकार: </span>
                  <strong className="text-black whitespace-pre-line">
                    {application?.securityDetails || 'वैयक्तिक हमी व जामीनदार बॉण्ड'}
                  </strong>
                </div>
                {(director?.customerID || director?.firstName) && (
                  <div className="text-[9.5px] text-black bg-slate-50 px-2 py-1 rounded-xs border border-gray-400">
                    शिफारस करणारे संचालक: <strong>{formatFullName(director)}</strong>
                    {director?.cifNo ? ` (CIF: ${director.cifNo})` : ''}
                  </div>
                )}
              </div>
            </div>

            {/* 7. Section 5: प्रतिज्ञापत्र व नियम-अटी (Declaration & Undertaking) */}
            <div className="px-2 py-1.5 bg-slate-50 border border-black rounded-xs text-[9.2px] leading-snug space-y-0.5 text-gray-900 print-avoid-break">
              <div className="font-bold text-black">५. प्रतिज्ञापत्र व हमी (Declaration &amp; Undertaking):</div>
              <p>
                १. मी/आम्ही याद्वारे जाहीर करतो/करते की, वरील दिलेली सर्व माहिती सत्य व बिनचूक असून संस्थेचे सर्व पोटनियम, कर्ज मंजुरीच्या अटी व शर्ती मला/आम्हाला पूर्णपणे मान्य व बंधनकारक राहतील.
              </p>
              <p>
                २. मंजूर झालेल्या कर्जाची व व्याजाची परतफेड ठरवून दिलेल्या मुदतीत व नियमाप्रमाणे नियमितपणे करण्याची संपूर्ण जबाबदारी कर्जदार, सह-कर्जदार व जामीनदारांची संयुक्तिक व वैयक्तिक राहील.
              </p>
            </div>

            {/* 8. Signatures Block */}
            <div className="grid grid-cols-4 gap-2 pt-5 pb-1 text-center text-[9.5px] font-bold print-avoid-break">
              <div className="space-y-1">
                <div className="border-b border-dashed border-black h-6"></div>
                <div>कर्जदार सभासदाची सही</div>
              </div>
              <div className="space-y-1">
                <div className="border-b border-dashed border-black h-6"></div>
                <div>सह-कर्जदाराची सही</div>
              </div>
              <div className="space-y-1">
                <div className="border-b border-dashed border-black h-6"></div>
                <div>जामीनदार क्र. १ सही</div>
              </div>
              <div className="space-y-1">
                <div className="border-b border-dashed border-black h-6"></div>
                <div>जामीनदार क्र. २ सही</div>
              </div>
            </div>

            {/* 9. For Office / Sanction Committee Use Only (Stage-2 Appraisal & Sanction Complete) */}
            <div className="border-2 border-black p-2 rounded-xs space-y-1.5 bg-slate-50 print-avoid-break">
              <div className="font-bold text-[10px] text-black uppercase tracking-wider border-b border-black pb-0.5 text-center">
                ।। केवळ कार्यालयीन छाननी व कर्ज मंजुरी समितीच्या उपयोगासाठी (For Office &amp; Sanction Committee Use Only) ।।
              </div>

              {isSanctioned ? (
                <>
                  <div className="grid grid-cols-3 gap-2 text-[9.8px]">
                    <div>
                      शिफारस रक्कम: <strong className="font-mono">{formatCurrency(application?.recommendedAmount || requestedAmount, 0)}</strong>
                    </div>
                    <div>
                      मंजूर कर्ज रक्कम: <strong className="font-mono text-[10.5px]">{formatCurrency(application.sanctionedAmount)}</strong>
                    </div>
                    <div>
                      मंजूर मुदत / व्याजदर:{' '}
                      <strong className="font-mono">
                        {application?.sanctionedDurationMonths || application?.durationMonths} महिने / {application?.sanctionedInterestRate || application?.interestRate}%
                      </strong>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[9.5px] border-t border-dashed border-gray-400 pt-1">
                    <div>
                      मंजुरी क्र.: <strong className="font-mono">{application?.sanctionNo || '-'}</strong>
                    </div>
                    <div>
                      ठराव क्र. / प्राधिकारी:{' '}
                      <strong>
                        {application?.resolutionNo
                          ? `${application.resolutionNo}${application?.boardMeetingDate ? ` (${formatDate(application.boardMeetingDate)})` : ''}`
                          : (application?.sanctionAuthority || 'प्राधिकृत मंजुरी')}
                      </strong>
                    </div>
                    <div>
                      मंजुरी व वैधता दिनांक:{' '}
                      <strong className="font-mono">
                        {formatDate(application?.sanctionDate)}
                        {application?.sanctionExpiryDate ? ` (वैध: ${formatDate(application.sanctionExpiryDate)})` : ''}
                      </strong>
                    </div>
                  </div>
                  {(Number(application?.sanctionedInstallmentAmount || 0) > 0 || application?.sanctionedByName) && (
                    <div className="grid grid-cols-3 gap-2 text-[9.5px] border-t border-dashed border-gray-300 pt-1">
                      <div>
                        मंजूर हप्ता:{' '}
                        <strong className="font-mono">
                          {application?.sanctionedNoOfInstallments || application?.noOfInstallments || '-'} × {formatCurrency(application?.sanctionedInstallmentAmount || application?.installmentAmount || 0, 0)}
                        </strong>
                      </div>
                      <div>
                        वाटप पद्धत: <strong>{disbursementModeLabel}</strong>
                      </div>
                      <div>
                        मंजूर अधिकारी: <strong>{application?.sanctionedByName || application?.sanctionAuthority || '-'}</strong>
                      </div>
                    </div>
                  )}
                  {(application?.sanctionConditions || application?.scrutinyRemarks || application?.isRatificationPending) && (
                    <div className="text-[9.2px] border-t border-dashed border-gray-400 pt-1 space-y-0.5 text-gray-900">
                      {application?.scrutinyRemarks && (
                        <div><strong>छाननी शेरा:</strong> {application.scrutinyRemarks}</div>
                      )}
                      {application?.sanctionConditions && (
                        <div><strong>मंजुरीच्या विशेष अटी:</strong> <span className="whitespace-pre-line">{application.sanctionConditions}</span></div>
                      )}
                      {application?.isRatificationPending && (
                        <div className="font-semibold">* टीप: सदर मंजुरी पुढील संचालक मंडळ सभेत कार्योत्तर मंजुरीच्या अधीन आहे.</div>
                      )}
                    </div>
                  )}
                </>
              ) : isRejected ? (
                <div className="text-[10px] space-y-1 text-black">
                  <div className="flex flex-wrap justify-between gap-2 font-bold">
                    <span>निर्णय स्थिती: नामंजूर / रद्द ({sanctionStatus})</span>
                    <span>दिनांक: {formatDate(application?.sanctionDate)}</span>
                  </div>
                  {application?.rejectionReason && (
                    <div><strong>नामंजुरीचे कारण:</strong> {application.rejectionReason}</div>
                  )}
                  {application?.scrutinyRemarks && (
                    <div><strong>छाननी शेरा:</strong> {application.scrutinyRemarks}</div>
                  )}
                </div>
              ) : isOnHold ? (
                <div className="text-[10px] space-y-1 text-black">
                  <div className="flex flex-wrap justify-between gap-2 font-bold">
                    <span>निर्णय स्थिती: तात्पुरते होल्डवर (On Hold)</span>
                    <span>मागणी रक्कम: {formatCurrency(requestedAmount, 0)}</span>
                  </div>
                  {application?.scrutinyRemarks && (
                    <div><strong>छाननी / प्रलंबित शेरा:</strong> {application.scrutinyRemarks}</div>
                  )}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-2 text-[9.8px]">
                    <div>
                      मागणी / शिफारस रक्कम: <strong className="font-mono">{formatCurrency(application?.recommendedAmount || requestedAmount, 0)}</strong>
                    </div>
                    <div>
                      मंजूर कर्ज रक्कम ₹: ___________________
                    </div>
                    <div>
                      मंजूर मुदत / व्याजदर: _____ महिने / ____%
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[9.5px] pt-0.5">
                    <div>ठराव क्र.: _______________________</div>
                    <div>सभा / मंजुरी दि.: ____ / ____ / 20____</div>
                    <div>वाटप पद्धत: ☐ एकरकमी &nbsp; ☐ टप्प्याटप्प्याने</div>
                  </div>
                  {application?.scrutinyRemarks && (
                    <div className="text-[9.2px] border-t border-dashed border-gray-400 pt-1">
                      <strong>छाननी शेरा:</strong> {application.scrutinyRemarks}
                    </div>
                  )}
                </>
              )}

              <div className="grid grid-cols-4 gap-2 pt-5 text-center text-[9.2px] font-bold">
                <div className="space-y-1">
                  <div className="border-b border-dotted border-gray-500 h-4"></div>
                  <div>कर्ज लिपिक / तपासनीस</div>
                </div>
                <div className="space-y-1">
                  <div className="border-b border-dotted border-gray-500 h-4"></div>
                  <div>शाखा व्यवस्थापक</div>
                </div>
                <div className="space-y-1">
                  <div className="border-b border-dotted border-gray-500 h-4"></div>
                  <div>कर्ज समिती सदस्य</div>
                </div>
                <div className="space-y-1">
                  <div className="border-b border-dotted border-gray-500 h-4"></div>
                  <div>अध्यक्ष / संचालक मंडळ</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer (Hidden on Print) */}
        <div className="bg-slate-100 px-4 py-2 border-t border-gray-200 flex flex-wrap justify-between items-center gap-2 text-xs shrink-0 no-print">
          <span className="text-gray-600 font-medium text-[11px]">
            टीप: वरील कर्ज मागणी अर्ज A4 कागदावर प्रिंट काढून सभासद व जामीनदारांच्या प्रत्यक्ष स्वाक्षऱ्या घ्याव्यात.
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded text-xs transition flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Printer size={15} />
              <span>प्रिंट करा (A4)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded text-xs transition cursor-pointer"
            >
              बंद करा (Close)
            </button>
          </div>
        </div>

      </div>

      {/* Fallback Print CSS if user invokes browser Ctrl+P directly */}
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 8mm 9mm;
          }
          body * {
            visibility: hidden !important;
          }
          #printable-loan-application,
          #printable-loan-application * {
            visibility: visible !important;
          }
          #printable-loan-application {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            box-shadow: none !important;
            border: none !important;
            background: #ffffff !important;
            color: #000000 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .print-avoid-break {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>
    </div>
  );
};

export default LoanApplicationPrintModal;
