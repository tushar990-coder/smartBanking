import React, { useState, useEffect, useRef } from 'react';
import { Printer, X, Award } from 'lucide-react';
import { getAmountInWordsMarathi } from '../utils/marathiWords';

interface Props {
  application: any;
  onClose: () => void;
}

const LoanSanctionLetterPrintModal: React.FC<Props> = ({ application, onClose }) => {
  const [sanstha, setSanstha] = useState<any>(null);
  const printSheetRef = useRef<HTMLDivElement>(null);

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

  const handlePrint = () => {
    const sheetEl = printSheetRef.current;
    const docTitle = `Loan_Sanction_Letter_${application?.sanctionNo || application?.applicationNo || 'Sanction'}`;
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

    const headStyles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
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
    @page { size: A4 portrait; margin: 9mm 10mm; }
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
    #printable-loan-sanction {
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
    .print-avoid-break, table, tr {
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

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1200);
      }
    }, 250);
  };

  const borrower = application?.customer || application?.member?.customer || application?.member || {};
  const coMember1 = application?.coCustomer || {};
  const coMember2 = application?.coCustomer2 || {};
  const guarantor1 = application?.guarantor1Customer || {};
  const guarantor2 = application?.guarantor2Customer || {};
  const director = application?.recommendedByDirector || {};
  const loanRate = application?.loanRate || {};

  const requestedAmount = Number(application?.requestedAmount || 0);
  const sanctionedAmount = Number(application?.sanctionedAmount || requestedAmount || 0);
  const sanctionedRate = Number(application?.sanctionedInterestRate || application?.interestRate || 0);
  const sanctionedMonths = Number(application?.sanctionedDurationMonths || application?.durationMonths || 0);
  const sanctionedInstCount = Number(application?.sanctionedNoOfInstallments || application?.noOfInstallments || 0);
  const sanctionedInstAmt = Number(application?.sanctionedInstallmentAmount || application?.installmentAmount || 0);
  const amountInWords = getAmountInWordsMarathi(sanctionedAmount);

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

  const formatFullName = (p: any) =>
    [p?.firstName, p?.middleName, p?.lastName].filter(Boolean).join(' ').trim() || '-';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto print-modal-container">
      <div className="bg-white rounded-md shadow-2xl border border-gray-300 w-full max-w-4xl max-h-[96vh] flex flex-col overflow-hidden">
        {/* Top Sticky Preview Toolbar (Hidden on Print) */}
        <div className="bg-slate-900 text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-slate-800 no-print">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-emerald-400" />
            <h3 className="text-xs sm:text-sm font-bold flex items-center gap-2">
              <span>कर्ज मंजुरी पत्र — A4 प्रिंट प्रिव्ह्यू (Loan Sanction Letter)</span>
              <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] px-2 py-0.5 rounded font-mono">
                {application?.sanctionNo || application?.applicationNo || 'SANC'}
              </span>
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
            >
              <Printer size={15} />
              <span>🖨️ प्रिंट करा (Print A4)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-white/70 hover:text-white hover:bg-white/10 p-1.5 rounded transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Printable A4 Sheet (items-start ensures full white A4 sheet wraps all content cleanly) */}
        <div className="overflow-y-auto flex-1 p-3 sm:p-5 bg-slate-200/90 flex justify-center items-start">
          <div
            ref={printSheetRef}
            id="printable-loan-sanction"
            className="w-[210mm] max-w-full min-h-[297mm] h-fit bg-white text-slate-950 px-[10mm] py-[9mm] shadow-xl text-[11px] leading-relaxed space-y-3 font-sans border border-slate-300 box-border"
          >
            {/* 1. Society Header */}
            <div className="text-center border-b-2 border-black pb-2.5 space-y-1">
              <div className="text-[10px] font-bold text-gray-700 tracking-wider">
                ।। सहकारातून समृद्धीकडे ।।
              </div>
              <h1 className="text-lg sm:text-xl font-black text-black tracking-wide">
                {sanstha?.sansthaName || 'सहकारी पतसंस्था मर्यादित'}
              </h1>
              <p className="text-[10px] text-gray-800 font-medium">
                {sanstha?.address || ''}
                {sanstha?.phoneNo ? ` | फोन: ${sanstha.phoneNo}` : ''}
                {sanstha?.registrationNo ? ` | नोंदणी क्र.: ${sanstha.registrationNo}` : ''}
              </p>
              <div className="inline-block bg-black text-white font-black text-xs px-5 py-1 rounded-xs mt-1 tracking-wider uppercase">
                अधिकृत कर्ज मंजुरी पत्र (Loan Sanction Intimation Letter)
              </div>
            </div>

            {/* 2. Reference Metadata Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 p-2 rounded-xs border border-black text-[10.5px]">
              <div>
                <span className="text-gray-600 block">मंजुरी क्र. (Sanction No):</span>
                <strong className="font-mono text-black text-xs">{application?.sanctionNo || '-'}</strong>
              </div>
              <div>
                <span className="text-gray-600 block">मंजुरी दिनांक:</span>
                <strong className="font-mono text-black">{formatDate(application?.sanctionDate)}</strong>
              </div>
              <div>
                <span className="text-gray-600 block">मूळ अर्ज क्र. व दि.:</span>
                <strong className="font-mono text-black">{application?.applicationNo || '-'} ({formatDate(application?.applicationDate)})</strong>
              </div>
              <div>
                <span className="text-gray-600 block">ठराव क्र. / प्राधिकारी:</span>
                <strong className="text-black">
                  {application?.resolutionNo
                    ? `${application.resolutionNo}${application?.boardMeetingDate ? ` (${formatDate(application.boardMeetingDate)})` : ''}`
                    : (application?.sanctionAuthority || 'प्राधिकृत मंजुरी')}
                </strong>
              </div>
            </div>

            {/* 3. Borrower Salutation & Subject */}
            <div className="space-y-1.5 text-[11px]">
              <div>
                <div className="text-gray-700 font-semibold">प्रति,</div>
                <div className="font-black text-xs text-black">
                  श्री./सौ. {formatFullName(borrower)}
                  {borrower?.cifNo ? <span className="font-mono font-bold text-[10.5px] ml-2">(CIF: {borrower.cifNo})</span> : null}
                </div>
                <div className="text-[10.5px] text-gray-800">
                  पत्ता: {borrower?.address || borrower?.village || '-'} {borrower?.mobileNo ? `| मोबाईल: ${borrower.mobileNo}` : ''}
                </div>
                {(coMember1?.firstName || coMember2?.firstName) && (
                  <div className="text-[10.5px] text-gray-800">
                    सह-कर्जदार: {[formatFullName(coMember1), formatFullName(coMember2)].filter(n => n !== '-').join(', ')}
                  </div>
                )}
              </div>

              <div className="p-2 bg-slate-50 border-l-4 border-black font-bold text-black text-[11px]">
                विषय: आपला कर्ज मागणी अर्ज क्र. {application?.applicationNo} अन्वये{' '}
                <u>{loanRate?.shortName || loanRate?.loanType || 'कर्ज'}</u> मंजूर झाल्याबाबत.
              </div>

              <p className="text-gray-900">
                महोदय / महोदया, आपण संस्थेकडे केलेल्या कर्ज मागणी अर्जाची व कागदपत्रांची छाननी करून{' '}
                <strong>{application?.sanctionAuthority || 'संचालक मंडळ / कर्ज समिती'}</strong> यांनी खालील अटी व शर्तींवर आपणास कर्ज मंजूर केले आहे:
              </p>
            </div>

            {/* 4. Sanctioned Financial Terms Table */}
            <div className="border border-black rounded-xs overflow-hidden">
              <div className="bg-slate-200 px-2.5 py-1 font-bold text-black border-b border-black text-[11px]">
                १. मंजूर कर्जाचा आर्थिक तपशील (Sanctioned Financial Terms)
              </div>
              <table className="w-full border-collapse text-[11px]">
                <tbody>
                  <tr className="border-b border-gray-300">
                    <td className="p-1.5 font-semibold text-gray-700 w-1/4 border-r border-gray-300">कर्ज योजना:</td>
                    <td className="p-1.5 font-bold text-black w-1/4 border-r border-gray-300">
                      {loanRate?.shortName || loanRate?.loanType || '-'}
                    </td>
                    <td className="p-1.5 font-semibold text-gray-700 w-1/4 border-r border-gray-300">कर्जाचे कारण:</td>
                    <td className="p-1.5 font-medium text-black w-1/4">{application?.purpose || '-'}</td>
                  </tr>
                  <tr className="border-b border-gray-300 bg-slate-50/70">
                    <td className="p-1.5 font-semibold text-gray-700 border-r border-gray-300">मागणी रक्कम (₹):</td>
                    <td className="p-1.5 font-mono font-semibold text-gray-800 border-r border-gray-300">
                      ₹{requestedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="p-1.5 font-bold text-black border-r border-gray-300">मंजूर कर्ज रक्कम (₹):</td>
                    <td className="p-1.5 font-mono font-black text-xs text-black">
                      ₹{sanctionedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-1.5 font-semibold text-gray-700 border-r border-gray-300">अक्षरी मंजूर रक्कम:</td>
                    <td colSpan={3} className="p-1.5 font-bold text-black">
                      रुपये {amountInWords} फक्त
                    </td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-1.5 font-semibold text-gray-700 border-r border-gray-300">मंजूर व्याजदर (% द.सा.द.शे.):</td>
                    <td className="p-1.5 font-mono font-bold text-black border-r border-gray-300">
                      {sanctionedRate}% ({loanRate?.interestCalculationMethod || 'घटती पद्धत'})
                    </td>
                    <td className="p-1.5 font-semibold text-gray-700 border-r border-gray-300">मंजूर मुदत व सवलत काळ:</td>
                    <td className="p-1.5 font-bold text-black">
                      {sanctionedMonths} महिने {application?.moratoriumMonths > 0 ? `(सवलत: ${application.moratoriumMonths} महिने)` : ''}
                    </td>
                  </tr>
                  <tr className="border-b border-gray-300">
                    <td className="p-1.5 font-semibold text-gray-700 border-r border-gray-300">परतफेड हप्ता तपशील:</td>
                    <td className="p-1.5 font-bold text-black border-r border-gray-300">
                      {application?.installmentFrequency || 'मासिक'} — {sanctionedInstCount} हप्ते × ₹{sanctionedInstAmt.toLocaleString('en-IN')}
                    </td>
                    <td className="p-1.5 font-semibold text-gray-700 border-r border-gray-300">वाटप पद्धत व वैधता:</td>
                    <td className="p-1.5 font-medium text-black">
                      {application?.disbursementModeAllowed === 'MultiTranche' ? 'टप्प्याटप्प्याने (Multi-Tranche)' : 'एकरकमी (Single)'}
                      {application?.sanctionExpiryDate ? ` | वैध दि.: ${formatDate(application.sanctionExpiryDate)}` : ''}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* 5. Guarantors & Collateral */}
            <div className="border border-black rounded-xs overflow-hidden">
              <div className="bg-slate-200 px-2.5 py-1 font-bold text-black border-b border-black text-[11px]">
                २. मंजूर जामीनदार व तारण तपशील (Approved Guarantors & Security)
              </div>
              <div className="p-2 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10.5px]">
                <div>
                  <span className="text-gray-600">जामीनदार १: </span>
                  <strong className="text-black">{formatFullName(guarantor1)}</strong>
                  {guarantor1?.cifNo ? <span className="font-mono text-[10px]"> (CIF: {guarantor1.cifNo})</span> : null}
                </div>
                <div>
                  <span className="text-gray-600">जामीनदार २: </span>
                  <strong className="text-black">{formatFullName(guarantor2)}</strong>
                  {guarantor2?.cifNo ? <span className="font-mono text-[10px]"> (CIF: {guarantor2.cifNo})</span> : null}
                </div>
                <div className="sm:col-span-2 border-t border-dashed border-gray-300 pt-1">
                  <span className="text-gray-600">तारण तपशील व मूल्यांकन: </span>
                  <strong className="text-black">{application?.securityDetails || 'वैयक्तिक हमी व जामीनदार बॉण्ड'}</strong>
                  {Number(application?.securityValue || 0) > 0 && (
                    <span className="ml-2 font-mono font-bold">
                      (मूल्यांकन: ₹{Number(application.securityValue).toLocaleString('en-IN')})
                    </span>
                  )}
                </div>
                {director?.firstName && (
                  <div className="sm:col-span-2 text-[10px] text-gray-800">
                    शिफारस करणारे संचालक: <strong>{formatFullName(director)}</strong>
                  </div>
                )}
              </div>
            </div>

            {/* 6. Terms & Conditions */}
            <div className="border border-black rounded-xs p-2.5 bg-slate-50 text-[10px] space-y-1">
              <div className="font-bold text-black">३. कर्ज मंजुरीच्या अटी व शर्ती (Terms & Conditions):</div>
              <p>१. संस्थेच्या पोटनियमांनुसार आवश्यक भागभांडवल (शेअर्स), प्रोसेसिंग फी, विमा व मुद्रांक शुल्क कपात व आवश्यक करारनामा पूर्ण केल्यानंतरच प्रत्यक्ष कर्ज वितरण केले जाईल.</p>
              <p>२. मंजूर कर्जाची उचल विहित वैधता मुदतीत न घेतल्यास सदर मंजुरी आपोआप रद्द समजली जाईल. थकीत हप्त्यांवर संस्थेच्या नियमाप्रमाणे दंड व्याज आकारले जाईल.</p>
              {application?.sanctionConditions && (
                <div className="pt-1 border-t border-dashed border-gray-400 text-black">
                  <strong>विशेष अटी: </strong>
                  <span className="whitespace-pre-line">{application.sanctionConditions}</span>
                </div>
              )}
              {application?.isRatificationPending && (
                <div className="font-semibold text-gray-900">
                  * टीप: सदर मंजुरी पुढील संचालक मंडळ सभेत कार्योत्तर मंजुरीच्या अधीन राहून देण्यात आली आहे.
                </div>
              )}
            </div>

            {/* 7. Signatures */}
            <div className="grid grid-cols-3 gap-4 pt-8 text-center text-[10.5px] font-bold">
              <div className="space-y-1">
                <div className="border-b border-dashed border-black pb-4"></div>
                <div>कर्जदार स्वीकृती स्वाक्षरी</div>
              </div>
              <div className="space-y-1">
                <div className="border-b border-dashed border-black pb-4"></div>
                <div>शाखा व्यवस्थापक / कर्ज अधिकारी</div>
              </div>
              <div className="space-y-1">
                <div className="border-b border-dashed border-black pb-4"></div>
                <div>मुख्य कार्यकारी अधिकारी / अध्यक्ष</div>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="bg-slate-100 px-4 py-2 border-t border-gray-200 flex justify-between items-center text-xs shrink-0 no-print">
          <span className="text-gray-500 font-medium">
            ऑन-स्क्रीन A4 प्रिंट प्रिव्ह्यू — प्रिंट काढण्यासाठी वरील किंवा उजव्या बाजूच्या 'प्रिंट करा' बटणावर क्लिक करा.
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded text-xs transition flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Printer size={15} />
              <span>प्रिंट करा</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded text-xs transition cursor-pointer"
            >
              बंद करा
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoanSanctionLetterPrintModal;
