export const DEFAULT_DOCUMENT_TITLE = 'SMART BANKING';

/**
 * Lightweight standalone title map (no icon/component imports) so App.tsx can
 * resolve browser tab titles dynamically without breaking ReportDashboard lazy-loading.
 */
export const REPORT_TAB_TITLES: Record<string, string> = {
  // Reports Center
  reports: 'सर्व रिपोर्ट केंद्र',
  'report-builder': 'कस्टम रिपोर्ट बिल्डर',
  'custom-report-runner': 'कस्टम अहवाल',

  // 1. Accounting & Statutory (अकाउंटिंग व वैधानिक अहवाल)
  daybook: 'रोजकीर्द',
  'draft-daybook': 'कच्ची रोजकीर्द - पासिंग पूर्व',
  'legacy-daybook': 'लेगसी रोजकीर्द',
  'daybook-summary': 'रोजकीर्द सारांश',
  'cash-book': 'रोख पुस्तक',
  'general-ledger': 'जनरल लेजर',
  'trial-balance': 'तेरीज पत्रक',
  'trial-balance-namuna-n': 'तेरीज पत्रक - नमुना N',
  'profit-loss': 'नफा-तोटा पत्रक',
  'balance-sheet': 'ताळेबंद पत्रक',
  'balance-sheet-form-n': 'ताळेबंद पत्रक - नमुना न',
  'ibt-reconciliation-report': 'आंतर-शाखा ताळमेळ अहवाल',
  'branch-comparative-mis-report': 'शाखानिहाय तुलनात्मक MIS अहवाल',
  'swanidhi-report': 'स्वनिधी व कमाल उचल अहवाल',
  'audit-compliance': 'सी.डी. रेशो व स्वनिधी अहवाल',
  'audit-compliance&reportType=cd-ratio': 'सी.डी. रेशो व कर्ज वाटपासाठी उपलब्ध निधी अहवाल',
  'audit-compliance&reportType=swanidhi': 'पोटनियम स्वनिधी व कर्जमर्यादा अहवाल',
  'regulatory-mis-report': 'पतसंस्था नियामक मंडळ MIS अहवाल',
  'crr-report': 'CRR रोख राखीव प्रमाण अहवाल',
  'voucher-batch-print': 'व्हाउचर प्रिंटिंग',

  // 2. Loan Department (कर्ज विभाग अहवाल)
  'loan-disbursement-register': 'कर्ज वाटप रजिस्टर',
  'loan-collection-register': 'कर्ज वसुली रजिस्टर',
  'loan-ledger-report': 'कर्ज खतावणी',
  'loan-outstanding-report': 'कर्ज येणे बाकी व जनरल अहवाल',
  'closed-loan-report': 'बंद झालेले कर्ज खाते अहवाल',
  'loan-overdue-report': 'थकीत कर्ज यादी',
  'loan-recovery-notice-report': 'लवादपूर्व कर्ज फेडीची नोटीस',
  'guarantor-loan-report': 'सभासद जामीनदार अहवाल',
  'gold-jewelry-report': 'सोने तारण जिन्नस यादी',
  'gold-pledge-receipt-report': 'सुवर्ण कर्ज तारण ठेव पावती व मूल्यांकन प्रमाणपत्र',
  'npa-register': 'NPA तरतूद माहिती',
  'interest-waiver-register': 'कर्ज व्याज सूट व तडजोड अहवाल',
  'loan-rate': 'कर्ज व्याजदर पत्रक',

  // 3. Customer, Member & Shares (खातेदार, सभासद व शेअर्स अहवाल)
  'customer-list-report': 'खातेदार यादी',
  'customer-opening-balance-report': 'खातेदार आरंभी बाकी अहवाल',
  'member-list-report': 'सभासद यादी',
  'aadhaar-list': 'आधार कार्ड यादी',
  'member-balance-report': 'सभासद शेअर्स बाकी यादी',
  'share-certificate-report': 'अधिकृत शेअर प्रमाणपत्र',
  'sabhasad-labhansh-report': 'सभासद लाभांश यादी',
  'sabhasad-labhansh-khatavani-report': 'सभासद लाभांश खतावणी',
  'shares-khatavani-report': 'शेअर्स खतावणी',
  'cbs-sample-report': 'सीबीएस ऑडिट नमुना अहवाल',
  'i-namuna-report': 'वैधानिक नमूना आय रजिस्टर',
  'voter-list-report': 'मतदार यादी',

  // 4. Saving Deposits (बचत ठेव विभाग अहवाल)
  'saving-account-list-report': 'बचत खाते यादी',
  'saving-khatavani-report': 'बचत ठेव खतावणी',
  'saving-passbook': 'बचत पासबुक छपाई',

  // 5. Fixed Deposits (मुदत ठेव विभाग अहवाल)
  'fd-reports': 'मुदत ठेव अहवाल',
  'fd-reports&reportType=Register': 'मुदत ठेव नोंदवही',
  'fd-reports&reportType=Outstanding': 'मुदत ठेव बाकी अहवाल',
  'fd-reports&reportType=MaturityDue': 'मुदतपूर्ती देय अहवाल',
  'fd-reports&reportType=MemberLedger': 'मुदत ठेव खातावणी अहवाल',
  'fd-reports&reportType=AccrualProvision': 'मुदत ठेव व्याज तरतूद',
  'fd-reports&reportType=VoucherPassing': 'मुदत ठेव व्हाउचर पासिंग अहवाल',
  'fd-reports&reportType=DeletedEntries': 'रद्द नोंदी व रोलबॅक अहवाल',
  'fd-reports&reportType=MigratedFD': 'स्थलांतरित मुदत ठेव यादी',
  'fd-customer-summary': 'ग्राहक-निहाय एकत्रित ठेवी',
  'fd-reports&reportType=RenewedFD': 'मुदत ठेव नूतनीकरण अहवाल',

  // 6. Recurring Deposits (आवर्ती ठेव विभाग अहवाल)
  'rd-reports': 'आवर्ती ठेव अहवाल',
  'rd-reports&reportType=register': 'आरडी नोंदवही',
  'rd-reports&reportType=outstanding': 'आरडी बाकी अहवाल',
  'rd-reports&reportType=defaulters': 'थकीत खातेदार यादी',
  'rd-reports&reportType=maturity': 'मुदतपूर्ती देय अहवाल',
  'rd-reports&reportType=closed': 'खाते बंद अहवाल',
  'rd-khatavani-report': 'आरडी खतावणी',

  // 7. Pigmy Deposits (पिग्मी ठेव विभाग अहवाल)
  'pigmy-reports': 'पिग्मी ठेव अहवाल',
  'pigmy-reports&reportType=collection-register': 'पिग्मी दैनंदिन वसुली नोंदवही',
  'pigmy-reports&reportType=account-register': 'पिग्मी खाती नोंदवही',
  'pigmy-daybook': 'एजंट रोख ताळमेळ',
  'pigmy-commission': 'एजंट कमिशन विवरणपत्रक',
  'pigmy-khatavani-report': 'पिग्मी ठेव खतावणी',

  // 8. Investments & Audit (गुंतवणूक विभाग व ऑडिट शेड्यूल)
  'inv-reports': 'गुंतवणूक अहवाल',
  'inv-reports&reportType=summary': 'गुंतवणूक सारांश',
  'inv-reports&reportType=list': 'गुंतवणूक नोंदवही',
  'inv-reports&reportType=maturityDue': 'मुदतपूर्ती देय अहवाल',
  'inv-reports&reportType=accrued': 'संचित / येणे व्याज अहवाल',
  'inv-reports&reportType=renewed': 'गुंतवणूक नूतनीकरण अहवाल',
  'inv-reports&reportType=auditSchedule': 'वैधानिक ऑडिट नमुना - गुंतवणूक शेड्यूल',

  // 9. NPA & Sec 101 Legal (एन.पी.ए. व कलम १०१ कायदेशीर वसुली)
  'npa-statement': 'एन.पी.ए. वैधानिक विवरणपत्र',
  'npa-defaulters': 'एन.पी.ए. थकबाकीदार यादी',
  'collateral-compliance': 'तारण व कागदपत्र पूर्तता अहवाल',
  'sec101-reports': 'कलम १०१ दावे व वसुली खर्च अहवाल',

  // 10. Safe Deposit Lockers (लॉकर विभाग अहवाल)
  'locker-reports': 'लॉकर विभाग अहवाल',
  'locker-reports&reportType=occupancy': 'लॉकर उपलब्धता व स्थिती अहवाल',
  'locker-reports&reportType=allotment': 'लॉकर वाटप नोंदवही',
  'locker-reports&reportType=visits': 'लॉकर व्हिजिट ऑडिट रजिस्टर',
  'locker-reports&reportType=notices': 'थकीत भाडे नोटीस अहवाल',

  // 11. Assets & Deadstock (मालमत्ता व्यवस्थापन / डेडस्टॉक अहवाल)
  'asset-reports': 'मालमत्ता / डेडस्टॉक अहवाल',
  'asset-reports&reportType=register': 'मालमत्ता नोंदवही',
  'asset-reports&reportType=depreciation': 'घसारा पत्रक अहवाल',
  'asset-reports&reportType=maintenance': 'देखभाल खर्च अहवाल',

  // 12. Security & Audit Trail (सुरक्षा व सिस्टीम ऑडीट)
  'audit-logs': 'सिस्टीम ऑडीट ट्रेल अहवाल',
};

export function resolveReportDocumentTitle(activeTab: string, search: string): string {
  const params = new URLSearchParams(search || '');
  const reportType = params.get('reportType');
  const matched =
    (reportType ? REPORT_TAB_TITLES[`${activeTab}&reportType=${reportType}`] : undefined) ||
    REPORT_TAB_TITLES[activeTab];

  return matched ? `${matched} | ${DEFAULT_DOCUMENT_TITLE}` : DEFAULT_DOCUMENT_TITLE;
}
