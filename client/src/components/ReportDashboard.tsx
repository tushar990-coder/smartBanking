import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calculator,
  Wallet,
  Users,
  PiggyBank,
  FileText,
  Lock,
  LayoutDashboard,
  Clock,
  Building,
  KeyRound,
  Scale,
  ShieldCheck,
  Search,
  X,
  Layers,
  Coins,
  Landmark,
  Star,
  ExternalLink,
  Sparkles,
  Plus,
  Pencil
} from 'lucide-react';
import { openAuthenticatedChildTab } from '../utils/authStorage';
import api from '../utils/api';
import { CustomReportTemplateDto } from '../utils/reportBuilderTypes';

interface ReportDashboardProps {
  setActiveTab?: (tab: string, params?: any) => void;
}

interface ReportItem {
  id: string;
  name: string;
}

type AccentKey =
  | 'maroon'
  | 'rose'
  | 'emerald'
  | 'green'
  | 'amber'
  | 'violet'
  | 'teal'
  | 'sky'
  | 'orange'
  | 'cyan'
  | 'fuchsia'
  | 'purple';

interface ReportModule {
  key: string;
  titleMr: string;
  titleEn: string;
  shortTitle: string;
  icon: React.ElementType;
  accent: AccentKey;
  reports: ReportItem[];
}

interface AccentTheme {
  accentHex: string;
  badgeBg: string;
  badgeText: string;
  tabBorder: string;
  tabBg: string;
  tabHover: string;
  sectionHeaderBg: string;
  tileBorder: string;
  tileBg: string;
  subText: string;
}

const ACCENTS: Record<AccentKey, AccentTheme> = {
  maroon: {
    accentHex: '#9A3412',
    badgeBg: 'bg-[#7C2418]',
    badgeText: 'text-[#7C2418]',
    tabBorder: 'border-[#C87D55]',
    tabBg: 'bg-[#FDF5EF]',
    tabHover: 'hover:bg-[#FCE8DC] hover:border-[#9A3412]',
    sectionHeaderBg: 'bg-gradient-to-r from-[#FDF4EF] via-[#FFFBF7] to-[#FEF5E7]',
    tileBorder: 'border-[#C87D55] hover:border-[#7C2418]',
    tileBg: 'bg-[#FFF9F4] hover:bg-[#FDECE0]',
    subText: 'text-[#8C4A32]'
  },
  rose: {
    accentHex: '#BE123C',
    badgeBg: 'bg-rose-700',
    badgeText: 'text-rose-800',
    tabBorder: 'border-rose-400',
    tabBg: 'bg-rose-50/70',
    tabHover: 'hover:bg-rose-100/80 hover:border-rose-600',
    sectionHeaderBg: 'bg-gradient-to-r from-rose-50/90 via-white to-amber-50/40',
    tileBorder: 'border-rose-400 hover:border-rose-600',
    tileBg: 'bg-rose-50/45 hover:bg-rose-100/75',
    subText: 'text-rose-700/80'
  },
  emerald: {
    accentHex: '#047857',
    badgeBg: 'bg-emerald-700',
    badgeText: 'text-emerald-800',
    tabBorder: 'border-emerald-400',
    tabBg: 'bg-emerald-50/70',
    tabHover: 'hover:bg-emerald-100/80 hover:border-emerald-600',
    sectionHeaderBg: 'bg-gradient-to-r from-emerald-50/90 via-white to-teal-50/35',
    tileBorder: 'border-emerald-400 hover:border-emerald-600',
    tileBg: 'bg-emerald-50/45 hover:bg-emerald-100/75',
    subText: 'text-emerald-700/85'
  },
  green: {
    accentHex: '#15803D',
    badgeBg: 'bg-green-700',
    badgeText: 'text-green-800',
    tabBorder: 'border-green-400',
    tabBg: 'bg-green-50/70',
    tabHover: 'hover:bg-green-100/80 hover:border-green-600',
    sectionHeaderBg: 'bg-gradient-to-r from-green-50/90 via-white to-emerald-50/35',
    tileBorder: 'border-green-400 hover:border-green-600',
    tileBg: 'bg-green-50/45 hover:bg-green-100/75',
    subText: 'text-green-700/85'
  },
  amber: {
    accentHex: '#B45309',
    badgeBg: 'bg-amber-700',
    badgeText: 'text-amber-900',
    tabBorder: 'border-amber-400',
    tabBg: 'bg-amber-50/75',
    tabHover: 'hover:bg-amber-100/85 hover:border-amber-600',
    sectionHeaderBg: 'bg-gradient-to-r from-amber-50/95 via-white to-yellow-50/45',
    tileBorder: 'border-amber-400 hover:border-amber-600',
    tileBg: 'bg-amber-50/50 hover:bg-amber-100/80',
    subText: 'text-amber-800/85'
  },
  violet: {
    accentHex: '#6D28D9',
    badgeBg: 'bg-violet-700',
    badgeText: 'text-violet-800',
    tabBorder: 'border-violet-400',
    tabBg: 'bg-violet-50/70',
    tabHover: 'hover:bg-violet-100/80 hover:border-violet-600',
    sectionHeaderBg: 'bg-gradient-to-r from-violet-50/90 via-white to-purple-50/35',
    tileBorder: 'border-violet-400 hover:border-violet-600',
    tileBg: 'bg-violet-50/45 hover:bg-violet-100/75',
    subText: 'text-violet-700/85'
  },
  teal: {
    accentHex: '#0F766E',
    badgeBg: 'bg-teal-700',
    badgeText: 'text-teal-800',
    tabBorder: 'border-teal-400',
    tabBg: 'bg-teal-50/70',
    tabHover: 'hover:bg-teal-100/80 hover:border-teal-600',
    sectionHeaderBg: 'bg-gradient-to-r from-teal-50/90 via-white to-cyan-50/35',
    tileBorder: 'border-teal-400 hover:border-teal-600',
    tileBg: 'bg-teal-50/45 hover:bg-teal-100/75',
    subText: 'text-teal-700/85'
  },
  sky: {
    accentHex: '#0369A1',
    badgeBg: 'bg-sky-700',
    badgeText: 'text-sky-800',
    tabBorder: 'border-sky-400',
    tabBg: 'bg-sky-50/70',
    tabHover: 'hover:bg-sky-100/80 hover:border-sky-600',
    sectionHeaderBg: 'bg-gradient-to-r from-sky-50/90 via-white to-blue-50/35',
    tileBorder: 'border-sky-400 hover:border-sky-600',
    tileBg: 'bg-sky-50/45 hover:bg-sky-100/75',
    subText: 'text-sky-700/85'
  },
  orange: {
    accentHex: '#C2410C',
    badgeBg: 'bg-orange-700',
    badgeText: 'text-orange-800',
    tabBorder: 'border-orange-400',
    tabBg: 'bg-orange-50/70',
    tabHover: 'hover:bg-orange-100/80 hover:border-orange-600',
    sectionHeaderBg: 'bg-gradient-to-r from-orange-50/90 via-white to-amber-50/35',
    tileBorder: 'border-orange-400 hover:border-orange-600',
    tileBg: 'bg-orange-50/45 hover:bg-orange-100/75',
    subText: 'text-orange-700/85'
  },
  cyan: {
    accentHex: '#0E7490',
    badgeBg: 'bg-cyan-700',
    badgeText: 'text-cyan-800',
    tabBorder: 'border-cyan-400',
    tabBg: 'bg-cyan-50/70',
    tabHover: 'hover:bg-cyan-100/80 hover:border-cyan-600',
    sectionHeaderBg: 'bg-gradient-to-r from-cyan-50/90 via-white to-sky-50/35',
    tileBorder: 'border-cyan-400 hover:border-cyan-600',
    tileBg: 'bg-cyan-50/45 hover:bg-cyan-100/75',
    subText: 'text-cyan-700/85'
  },
  fuchsia: {
    accentHex: '#A21CAF',
    badgeBg: 'bg-fuchsia-700',
    badgeText: 'text-fuchsia-800',
    tabBorder: 'border-fuchsia-400',
    tabBg: 'bg-fuchsia-50/70',
    tabHover: 'hover:bg-fuchsia-100/80 hover:border-fuchsia-600',
    sectionHeaderBg: 'bg-gradient-to-r from-fuchsia-50/90 via-white to-pink-50/35',
    tileBorder: 'border-fuchsia-400 hover:border-fuchsia-600',
    tileBg: 'bg-fuchsia-50/45 hover:bg-fuchsia-100/75',
    subText: 'text-fuchsia-700/85'
  },
  purple: {
    accentHex: '#6B21A8',
    badgeBg: 'bg-purple-700',
    badgeText: 'text-purple-800',
    tabBorder: 'border-purple-400',
    tabBg: 'bg-purple-50/70',
    tabHover: 'hover:bg-purple-100/80 hover:border-purple-600',
    sectionHeaderBg: 'bg-gradient-to-r from-purple-50/90 via-white to-indigo-50/35',
    tileBorder: 'border-purple-400 hover:border-purple-600',
    tileBg: 'bg-purple-50/45 hover:bg-purple-100/75',
    subText: 'text-purple-700/85'
  }
};

const REPORT_MODULES: ReportModule[] = [
  {
    key: 'accounting',
    titleMr: 'अकाउंटिंग व वैधानिक अहवाल',
    titleEn: 'ACCOUNTING & STATUTORY',
    shortTitle: 'अकाउंटिंग व वैधानिक',
    icon: Calculator,
    accent: 'maroon',
    reports: [
      { id: 'daybook', name: 'रोजकीर्द (Daybook)' },
      { id: 'draft-daybook', name: 'कच्ची रोजकीर्द - पासिंग पूर्व (Draft Daybook)' },
      { id: 'legacy-daybook', name: 'लेगसी रोजकीर्द (Legacy Daybook)' },
      { id: 'daybook-summary', name: 'रोजकीर्द सारांश (Daybook Summary)' },
      { id: 'cash-book', name: 'रोख पुस्तक (Cash Book)' },
      { id: 'general-ledger', name: 'जनरल लेजर (General Ledger)' },
      { id: 'trial-balance', name: 'तेरीज पत्रक (Trial Balance)' },
      { id: 'trial-balance-namuna-n', name: 'तेरीज पत्रक - नमुना N (Trial Balance Form N)' },
      { id: 'profit-loss', name: 'नफा-तोटा पत्रक (Profit & Loss A/c)' },
      { id: 'balance-sheet', name: 'ताळेबंद पत्रक (Balance Sheet)' },
      { id: 'balance-sheet-form-n', name: 'ताळेबंद पत्रक - नमुना न (Balance Sheet Form N)' },
      { id: 'ibt-reconciliation-report', name: 'आंतर-शाखा ताळमेळ अहवाल (IBT Reconciliation)' },
      { id: 'branch-comparative-mis-report', name: 'शाखानिहाय तुलनात्मक MIS अहवाल (Branch Comparative MIS)' },
      { id: 'swanidhi-report', name: 'स्वनिधी व कमाल उचल अहवाल (Rule 35 Swanidhi)' },
      { id: 'audit-compliance&reportType=cd-ratio', name: 'सी.डी. रेशो व कर्ज वाटपासाठी उपलब्ध निधी अहवाल (CD Ratio Circular 2010)' },
      { id: 'audit-compliance&reportType=swanidhi', name: 'पोटनियम स्वनिधी व कर्जमर्यादा अहवाल (Owned Funds Bye-Law)' },
      { id: 'regulatory-mis-report', name: 'पतसंस्था नियामक मंडळ MIS अहवाल (Regulatory MIS)' },
      { id: 'crr-report', name: 'CRR रोख राखीव प्रमाण अहवाल (Cash Reserve Ratio)' },
      { id: 'voucher-batch-print', name: 'व्हाउचर प्रिंटिंग (Voucher Print)' }
    ]
  },
  {
    key: 'loan',
    titleMr: 'कर्ज विभाग अहवाल',
    titleEn: 'LOAN DEPARTMENT',
    shortTitle: 'कर्ज विभाग',
    icon: Wallet,
    accent: 'rose',
    reports: [
      { id: 'loan-disbursement-register', name: 'कर्ज वाटप रजिस्टर (Loan Disbursement Register)' },
      { id: 'loan-collection-register', name: 'कर्ज वसुली रजिस्टर (Loan Collection Register)' },
      { id: 'loan-ledger-report', name: 'कर्ज खतावणी (Loan Ledger)' },
      { id: 'loan-outstanding-report', name: 'कर्ज येणे बाकी व जनरल अहवाल (Loan Outstanding)' },
      { id: 'closed-loan-report', name: 'बंद झालेले कर्ज खाते अहवाल (Closed Loan Report)' },
      { id: 'loan-overdue-report', name: 'थकीत कर्ज यादी (Overdue Loan List)' },
      { id: 'loan-recovery-notice-report', name: 'लवादपूर्व कर्ज फेडीची नोटीस (Notice Report)' },
      { id: 'guarantor-loan-report', name: 'सभासद जामीनदार अहवाल (Guarantor Report)' },
      { id: 'gold-jewelry-report', name: 'सोने तारण जिन्नस यादी (Gold Jewelry List)' },
      { id: 'gold-pledge-receipt-report', name: 'सुवर्ण कर्ज तारण ठेव पावती व मूल्यांकन प्रमाणपत्र (Gold Pledge Receipt)' },
      { id: 'npa-register', name: 'NPA तरतूद माहिती (NPA Register)' },
      { id: 'interest-waiver-register', name: 'कर्ज व्याज सूट व तडजोड अहवाल (OTS & Waiver)' },
      { id: 'loan-rate', name: 'कर्ज व्याजदर पत्रक (Loan Rate Chart)' }
    ]
  },
  {
    key: 'members',
    titleMr: 'खातेदार, सभासद व शेअर्स अहवाल',
    titleEn: 'CUSTOMER, MEMBER & SHARES',
    shortTitle: 'खातेदार व शेअर्स',
    icon: Users,
    accent: 'emerald',
    reports: [
      { id: 'customer-list-report', name: 'खातेदार यादी (Customer / CIF List)' },
      { id: 'customer-opening-balance-report', name: 'खातेदार आरंभी बाकी अहवाल (Opening Balance)' },
      { id: 'member-list-report', name: 'सभासद यादी (Member List)' },
      { id: 'aadhaar-list', name: 'आधार कार्ड यादी (Aadhaar Card List)' },
      { id: 'member-balance-report', name: 'सभासद शेअर्स बाकी यादी (Member Shares List)' },
      { id: 'share-certificate-report', name: 'अधिकृत शेअर प्रमाणपत्र (Official Share Certificate)' },
      { id: 'sabhasad-labhansh-report', name: 'सभासद लाभांश यादी (Dividend List)' },
      { id: 'sabhasad-labhansh-khatavani-report', name: 'सभासद लाभांश खतावणी (Dividend Khatavani)' },
      { id: 'shares-khatavani-report', name: 'शेअर्स खतावणी (Shares Ledger)' },
      { id: 'cbs-sample-report', name: 'सीबीएस ऑडिट नमुना अहवाल (CBS Sample Report)' },
      { id: 'i-namuna-report', name: 'वैधानिक नमूना आय रजिस्टर (I-Namuna)' },
      { id: 'voter-list-report', name: 'मतदार यादी (Voter List - Form E-1)' }
    ]
  },
  {
    key: 'saving',
    titleMr: 'बचत ठेव विभाग अहवाल',
    titleEn: 'SAVING DEPOSITS',
    shortTitle: 'बचत ठेव',
    icon: Coins,
    accent: 'green',
    reports: [
      { id: 'saving-account-list-report', name: 'बचत खाते यादी (Saving Account List)' },
      { id: 'saving-khatavani-report', name: 'बचत ठेव खतावणी (Saving Ledger)' },
      { id: 'saving-passbook', name: 'बचत पासबुक छपाई (Passbook Print)' }
    ]
  },
  {
    key: 'fd',
    titleMr: 'मुदत ठेव विभाग अहवाल',
    titleEn: 'FIXED DEPOSITS (FD)',
    shortTitle: 'मुदत ठेव (FD)',
    icon: Lock,
    accent: 'amber',
    reports: [
      { id: 'fd-reports&reportType=Register', name: 'मुदत ठेव नोंदवही (FD Register)' },
      { id: 'fd-reports&reportType=Outstanding', name: 'मुदत ठेव बाकी अहवाल (FD Outstanding)' },
      { id: 'fd-reports&reportType=MaturityDue', name: 'मुदतपूर्ती देय अहवाल (Maturity Due)' },
      { id: 'fd-reports&reportType=MemberLedger', name: 'मुदत ठेव खातावणी अहवाल (FD Account Ledger)' },
      { id: 'fd-reports&reportType=AccrualProvision', name: 'मुदत ठेव व्याज तरतूद (FD Interest Provision)' },
      { id: 'fd-reports&reportType=VoucherPassing', name: 'मुदत ठेव व्हाउचर पासिंग अहवाल (Voucher Passing)' },
      { id: 'fd-reports&reportType=DeletedEntries', name: 'रद्द नोंदी व रोलबॅक अहवाल (Deleted & Rollback)' },
      { id: 'fd-reports&reportType=MigratedFD', name: 'स्थलांतरित मुदत ठेव यादी (Migrated FD Report)' },
      { id: 'fd-customer-summary', name: 'ग्राहक-निहाय एकत्रित ठेवी (CBS Customer Summary)' },
      { id: 'fd-reports&reportType=RenewedFD', name: 'मुदत ठेव नूतनीकरण अहवाल (FD Renewal Report)' }
    ]
  },
  {
    key: 'rd',
    titleMr: 'आवर्ती ठेव विभाग अहवाल',
    titleEn: 'RECURRING DEPOSITS (RD)',
    shortTitle: 'आवर्ती ठेव (RD)',
    icon: PiggyBank,
    accent: 'violet',
    reports: [
      { id: 'rd-reports&reportType=register', name: 'आरडी नोंदवही (RD Register)' },
      { id: 'rd-reports&reportType=outstanding', name: 'आरडी बाकी अहवाल (RD Outstanding)' },
      { id: 'rd-reports&reportType=defaulters', name: 'थकीत खातेदार यादी (RD Defaulters)' },
      { id: 'rd-reports&reportType=maturity', name: 'मुदतपूर्ती देय अहवाल (Maturity Due)' },
      { id: 'rd-reports&reportType=closed', name: 'खाते बंद अहवाल (Closure Report)' },
      { id: 'rd-khatavani-report', name: 'आरडी खतावणी (RD Khatavani / Ledger)' }
    ]
  },
  {
    key: 'pigmy',
    titleMr: 'पिग्मी ठेव विभाग अहवाल',
    titleEn: 'PIGMY DEPOSITS',
    shortTitle: 'पिग्मी ठेव',
    icon: PiggyBank,
    accent: 'teal',
    reports: [
      { id: 'pigmy-reports&reportType=collection-register', name: 'पिग्मी दैनंदिन वसुली नोंदवही (Collection Register)' },
      { id: 'pigmy-reports&reportType=account-register', name: 'पिग्मी खाती नोंदवही (Pigmy Accounts Register)' },
      { id: 'pigmy-daybook', name: 'एजंट रोख ताळमेळ (Daily Settlement / Daybook)' },
      { id: 'pigmy-commission', name: 'एजंट कमिशन विवरणपत्रक (Commission Statement)' },
      { id: 'pigmy-khatavani-report', name: 'पिग्मी ठेव खतावणी (Pigmy Khatavani / Ledger)' }
    ]
  },
  {
    key: 'investment',
    titleMr: 'गुंतवणूक विभाग व ऑडिट शेड्यूल',
    titleEn: 'INVESTMENTS & AUDIT',
    shortTitle: 'गुंतवणूक',
    icon: Landmark,
    accent: 'sky',
    reports: [
      { id: 'inv-reports&reportType=summary', name: 'गुंतवणूक सारांश (Investment Summary)' },
      { id: 'inv-reports&reportType=list', name: 'गुंतवणूक नोंदवही (Investment Register)' },
      { id: 'inv-reports&reportType=maturityDue', name: 'मुदतपूर्ती देय अहवाल (Maturity Schedule)' },
      { id: 'inv-reports&reportType=accrued', name: 'संचित / येणे व्याज अहवाल (Accrued Interest)' },
      { id: 'inv-reports&reportType=renewed', name: 'गुंतवणूक नूतनीकरण अहवाल (Renewed Investments)' },
      { id: 'inv-reports&reportType=auditSchedule', name: 'वैधानिक ऑडिट नमुना - गुंतवणूक शेड्यूल (Audit Schedule)' }
    ]
  },
  {
    key: 'npa',
    titleMr: 'एन.पी.ए. व कलम १०१ कायदेशीर वसुली',
    titleEn: 'NPA & SEC 101 LEGAL',
    shortTitle: 'NPA व कलम १०१',
    icon: Scale,
    accent: 'orange',
    reports: [
      { id: 'npa-statement', name: 'एन.पी.ए. वैधानिक विवरणपत्र (NPA Statement)' },
      { id: 'npa-defaulters', name: 'एन.पी.ए. थकबाकीदार यादी (NPA Defaulters List)' },
      { id: 'collateral-compliance', name: 'तारण व कागदपत्र पूर्तता अहवाल (Collateral Compliance)' },
      { id: 'sec101-reports', name: 'कलम १०१ दावे व वसुली खर्च अहवाल (Sec 101 Legal Reports)' }
    ]
  },
  {
    key: 'locker',
    titleMr: 'लॉकर विभाग अहवाल',
    titleEn: 'SAFE DEPOSIT LOCKERS',
    shortTitle: 'लॉकर',
    icon: KeyRound,
    accent: 'cyan',
    reports: [
      { id: 'locker-reports&reportType=occupancy', name: 'लॉकर उपलब्धता व स्थिती अहवाल (Locker Occupancy)' },
      { id: 'locker-reports&reportType=allotment', name: 'लॉकर वाटप नोंदवही (Allotment Register)' },
      { id: 'locker-reports&reportType=visits', name: 'लॉकर व्हिजिट ऑडिट रजिस्टर (Visit Audit Log)' },
      { id: 'locker-reports&reportType=notices', name: 'थकीत भाडे नोटीस अहवाल (Overdue Rent Notice)' }
    ]
  },
  {
    key: 'assets',
    titleMr: 'मालमत्ता व्यवस्थापन / डेडस्टॉक अहवाल',
    titleEn: 'ASSETS & DEADSTOCK',
    shortTitle: 'मालमत्ता / डेडस्टॉक',
    icon: Building,
    accent: 'fuchsia',
    reports: [
      { id: 'asset-reports&reportType=register', name: 'मालमत्ता नोंदवही (Asset Register)' },
      { id: 'asset-reports&reportType=depreciation', name: 'घसारा पत्रक अहवाल (Depreciation)' },
      { id: 'asset-reports&reportType=maintenance', name: 'देखभाल खर्च अहवाल (Maintenance)' }
    ]
  },
  {
    key: 'audit',
    titleMr: 'सुरक्षा व सिस्टीम ऑडीट',
    titleEn: 'SECURITY & AUDIT TRAIL',
    shortTitle: 'सिस्टीम ऑडीट',
    icon: ShieldCheck,
    accent: 'purple',
    reports: [{ id: 'audit-logs', name: 'सिस्टीम ऑडीट ट्रेल अहवाल (System Audit Trail Log)' }]
  }
];

const QUICK_REPORT_IDS = [
  'daybook',
  'cash-book',
  'trial-balance',
  'profit-loss',
  'balance-sheet',
  'loan-outstanding-report',
  'gold-pledge-receipt-report'
];

const UPCOMING_REPORTS = ['दैनंदिन व्हाउचर', 'शेअर्स रजिस्टर', 'पिग्मी यादी', 'खर्च / उत्पन्न तपशील'];

const STORAGE_KEY = 'cbs_reports_dashboard_tab';

const splitReportName = (name: string): { mr: string; en: string } => {
  const idx = name.lastIndexOf('(');
  if (idx > 0 && name.trim().endsWith(')')) {
    return { mr: name.slice(0, idx).trim(), en: name.slice(idx + 1, -1).trim() };
  }
  return { mr: name, en: '' };
};

export default function ReportDashboard({ setActiveTab }: ReportDashboardProps) {
  const [selectedModule, setSelectedModule] = useState<string>(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved && (saved === 'all' || saved === 'custom' || REPORT_MODULES.some((m) => m.key === saved))) return saved;
    } catch {}
    return 'all';
  });
  const [search, setSearch] = useState<string>('');
  const [customTemplates, setCustomTemplates] = useState<CustomReportTemplateDto[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let mounted = true;
    api
      .get<CustomReportTemplateDto[]>('/ReportBuilder/Templates')
      .then((res) => {
        if (mounted && Array.isArray(res.data)) {
          setCustomTemplates(res.data);
        }
      })
      .catch(() => {
        // Keep standard reports functional even if custom reports endpoint is unavailable
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, selectedModule);
    } catch {}
  }, [selectedModule]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'Escape' && document.activeElement === searchInputRef.current && search) {
        setSearch('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [search]);

  const totalReportsCount = useMemo(() => REPORT_MODULES.reduce((sum, m) => sum + m.reports.length, 0), []);

  const quickReports = useMemo(() => {
    const all = REPORT_MODULES.flatMap((m) =>
      m.reports.map((r) => ({ ...r, accent: m.accent, deptShort: m.shortTitle }))
    );
    return QUICK_REPORT_IDS.map((id) => all.find((r) => r.id === id)).filter(Boolean) as {
      id: string;
      name: string;
      accent: AccentKey;
      deptShort: string;
    }[];
  }, []);

  const normalizedSearch = search.trim().toLowerCase();

  const matchingCustomTemplates = useMemo(() => {
    if (!normalizedSearch) return customTemplates;
    return customTemplates.filter(
      (t) =>
        t.reportNameMr.toLowerCase().includes(normalizedSearch) ||
        t.moduleLabelMr.toLowerCase().includes(normalizedSearch) ||
        (t.reportSubtitle || '').toLowerCase().includes(normalizedSearch)
    );
  }, [customTemplates, normalizedSearch]);

  const visibleModules = useMemo(() => {
    if (selectedModule === 'custom' && !normalizedSearch) return [];
    const base = normalizedSearch
      ? REPORT_MODULES
      : selectedModule === 'all'
        ? REPORT_MODULES
        : REPORT_MODULES.filter((m) => m.key === selectedModule);

    if (!normalizedSearch) return base.map((m) => ({ module: m, reports: m.reports }));

    return base
      .map((m) => ({
        module: m,
        reports: m.reports.filter(
          (r) =>
            r.name.toLowerCase().includes(normalizedSearch) ||
            m.titleMr.toLowerCase().includes(normalizedSearch) ||
            m.titleEn.toLowerCase().includes(normalizedSearch)
        )
      }))
      .filter((x) => x.reports.length > 0);
  }, [selectedModule, normalizedSearch]);

  const matchedCount = visibleModules.reduce((s, x) => s + x.reports.length, 0);
  const activeTabKey = normalizedSearch ? '' : selectedModule;

  const buildReportTabUrl = (
    reportId: string
  ): { url: string; tab: string; params?: Record<string, string> } => {
    const ampIdx = reportId.indexOf('&');
    if (ampIdx > -1) {
      const tab = reportId.slice(0, ampIdx);
      const rawQuery = reportId.slice(ampIdx + 1);
      const parsed = new URLSearchParams(rawQuery);
      const params: Record<string, string> = {};
      parsed.forEach((val, key) => {
        params[key] = val;
      });
      const serialized = parsed.toString();
      return {
        url: serialized
          ? `/?tab=${encodeURIComponent(tab)}&${serialized}&standalone=1`
          : `/?tab=${encodeURIComponent(tab)}&standalone=1`,
        tab,
        params
      };
    }
    return {
      url: `/?tab=${encodeURIComponent(reportId)}&standalone=1`,
      tab: reportId
    };
  };

  const handleReportClick = (reportId: string) => {
    const { url, tab, params } = buildReportTabUrl(reportId);
    const childWin = openAuthenticatedChildTab(url);
    if (!childWin) {
      // Fallback if browser popup blocker blocks opening a new tab
      if (setActiveTab) {
        setActiveTab(tab, params);
      } else {
        window.location.href = url;
      }
    }
  };

  const renderSidebarTab = (
    key: string,
    label: string,
    count: number,
    Icon: React.ElementType,
    accent: AccentKey
  ) => {
    const isActive = activeTabKey === key;
    const a = ACCENTS[accent];

    return (
      <button
        key={key}
        type="button"
        onClick={() => {
          setSelectedModule(key);
          setSearch('');
        }}
        className={`cbs-report-tab group shrink-0 md:shrink md:w-full flex items-center justify-between gap-2 h-[31px] px-2 rounded-md border-[1.5px] text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
          isActive
            ? 'cbs-btn-primary border-[#7C2418] text-white font-bold shadow-xs'
            : `${a.tabBg} ${a.tabBorder} ${a.tabHover} text-slate-800 hover:text-slate-950`
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <span
            className={`w-[18px] h-[18px] rounded flex items-center justify-center shrink-0 transition-colors ${
              isActive ? 'bg-white/20 text-white' : `${a.badgeBg} text-white`
            }`}
          >
            <Icon className="w-3 h-3 stroke-[2.2]" />
          </span>
          <span className="truncate leading-tight">{label}</span>
        </span>

        <span
          className={`min-w-[18px] px-1 h-[16px] inline-flex items-center justify-center rounded-full text-[9.5px] font-bold leading-none shrink-0 ${
            isActive ? 'bg-white text-[#7C2418]' : 'bg-white/90 text-slate-600 border border-slate-200/80'
          }`}
        >
          {count}
        </span>
      </button>
    );
  };

  const renderReportButton = (
    reactKey: string,
    reportId: string,
    name: string,
    accent: AccentKey,
    badgeLabel: string | number,
    subtitleOverride?: string
  ) => {
    const a = ACCENTS[accent];
    const { mr, en } = splitReportName(name);
    const subtitle = subtitleOverride || en;

    return (
      <button
        key={reactKey}
        type="button"
        onClick={() => handleReportClick(reportId)}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            handleReportClick(reportId);
          }
        }}
        title={`${name} — नवीन टॅबमध्ये उघडा (Open in New Tab)`}
        className={`cbs-report-btn group relative flex flex-col items-center justify-center text-center px-3 pr-5 py-1.5 h-[42px] border-[1.5px] rounded-md w-full cursor-pointer overflow-hidden ${a.tileBg} ${a.tileBorder}`}
      >
        <ExternalLink
          aria-hidden="true"
          className="w-2.5 h-2.5 absolute top-1 right-1 opacity-40 group-hover:opacity-95 text-slate-600 transition-opacity pointer-events-none"
        />
        <span className="text-[11.5px] font-bold text-slate-900 group-hover:text-black truncate max-w-full leading-snug">
          {badgeLabel}. {mr}
        </span>
        {subtitle && (
          <span className={`text-[9.5px] font-semibold truncate max-w-full leading-tight ${a.subText}`}>
            {subtitle}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="p-2.5 sm:p-3 min-h-[calc(100vh-75px)] flex flex-col cbs-page-canvas text-[11px] font-sans gap-2.5">
      {/* ================= Standard Compact CBS Header Banner ================= */}
      <div className="cbs-top-banner rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#7C2418] via-[#B44814] to-[#D97706] text-white flex items-center justify-center shrink-0 shadow-xs">
            <LayoutDashboard className="w-4 h-4 stroke-[2.2]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-extrabold text-[#4A1410] tracking-tight leading-tight truncate">
              सर्व रिपोर्ट केंद्र (Reports Dashboard)
            </h1>
            <p className="text-[10px] text-[#6E493C] font-medium leading-tight truncate">
              संस्थेचे विभागनिहाय सर्व वैधानिक, आर्थिक व दैनंदिन कामकाज अहवाल एकाच ठिकाणी
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#9A3412]/70 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="अहवाल शोधा... (Ctrl+K)"
              className="w-52 sm:w-60 h-[29px] pl-8 pr-7 text-[11px] border border-amber-300 rounded-md bg-white/95 focus:outline-none focus:ring-1 focus:ring-[#B44814] focus:border-[#B44814] font-semibold text-slate-800 shadow-2xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                title="शोध साफ करा"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <span className="h-[29px] inline-flex items-center px-2.5 bg-white/95 border border-amber-300 text-[#7C2418] rounded-md text-[10.5px] font-bold">
            विभाग: {REPORT_MODULES.length}
          </span>
          <span className="h-[29px] inline-flex items-center px-2.5 cbs-btn-primary rounded-md text-[10.5px] font-bold">
            अहवाल: {totalReportsCount}
          </span>
          <button
            type="button"
            onClick={() => (setActiveTab ? setActiveTab('report-builder') : handleReportClick('report-builder'))}
            className="h-[29px] inline-flex items-center gap-1.5 px-3 rounded-md bg-gradient-to-r from-[#5A1A14] via-[#7C2418] to-[#B44814] hover:opacity-95 text-white text-[10.5px] font-extrabold shadow-xs cursor-pointer transition-opacity"
            title="Drag & Drop ने स्वतःचा नवीन रिपोर्ट बनवा"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-200" />
            <span>कस्टम रिपोर्ट बिल्डर</span>
          </button>
        </div>
      </div>

      {/* ================= Two-Pane Professional CBS Workspace ================= */}
      <div className="flex flex-col md:flex-row flex-1 gap-2.5 items-start">
        {/* Left Department Navigation Sidebar */}
        <aside className="w-full md:w-56 lg:w-60 bg-[#FFFBF7]/95 border border-amber-200/85 rounded-lg shadow-xs shrink-0 p-1.5 md:sticky md:top-2">
          <div className="hidden md:flex items-center justify-between px-2 py-1 mb-1 border-b border-amber-200/75">
            <span className="text-[10px] font-bold text-[#9A3412] uppercase tracking-wider">
              अहवाल विभाग (Category)
            </span>
            <span className="text-[9.5px] font-bold text-[#7A5045]">
              {REPORT_MODULES.length}
            </span>
          </div>

          <div className="flex md:flex-col gap-1 overflow-x-auto md:overflow-x-visible pb-1 md:pb-0">
            {renderSidebarTab('all', 'सर्व अहवाल (All)', totalReportsCount, Layers, 'maroon')}
            {renderSidebarTab('custom', 'कस्टम रिपोर्ट्स (Custom)', customTemplates.length, Sparkles, 'purple')}
            <div className="hidden md:block my-0.5 border-t border-amber-200/60" />
            {REPORT_MODULES.map((m) =>
              renderSidebarTab(m.key, m.shortTitle, m.reports.length, m.icon, m.accent)
            )}
          </div>
        </aside>

        {/* Right Main Reports Workspace */}
        <main className="flex-1 min-w-0 w-full flex flex-col gap-2.5">
          {normalizedSearch && (
            <div className="flex items-center justify-between px-3 py-1.5 bg-amber-50 border border-amber-300 rounded-md text-[11px] text-[#7C2418] font-semibold">
              <span>
                &ldquo;<strong>{search}</strong>&rdquo; साठी <strong>{matchedCount}</strong> अहवाल सापडले
              </span>
              <button
                type="button"
                onClick={() => setSearch('')}
                className="px-2 py-0.5 rounded bg-white border border-amber-300 text-[10.5px] font-bold cursor-pointer hover:bg-amber-100"
              >
                सर्व दाखवा
              </button>
            </div>
          )}

          {/* Quick-Access Daily Reports Bar */}
          {!normalizedSearch && selectedModule === 'all' && (
            <section className="cbs-card rounded-lg overflow-hidden">
              <div className="cbs-card-header px-3 py-1.5 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11.5px] font-extrabold text-[#5A1A14]">
                  <Star className="w-3.5 h-3.5 text-[#B44814]" />
                  <span>त्वरित दैनंदिन अहवाल (Quick Daily Reports)</span>
                </span>
                <span className="text-[10px] font-bold text-[#8C2B19] bg-white px-2 py-0.5 rounded-full border border-amber-300/80">
                  {quickReports.length} मुख्य
                </span>
              </div>
              <div className="p-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                {quickReports.map((qr, idx) => {
                  const { en } = splitReportName(qr.name);
                  return renderReportButton(
                    `quick-${qr.id}`,
                    qr.id,
                    qr.name,
                    qr.accent,
                    idx + 1,
                    en ? `${qr.deptShort} • ${en}` : qr.deptShort
                  );
                })}
              </div>
            </section>
          )}

          {/* Department Sections */}
          <div key={`${activeTabKey}-${normalizedSearch}`} className="cbs-report-content-in flex flex-col gap-2.5">
            {/* Custom Drag & Drop Reports Section */}
            {(selectedModule === 'custom' ||
              (selectedModule === 'all' && matchingCustomTemplates.length > 0) ||
              (Boolean(normalizedSearch) && matchingCustomTemplates.length > 0)) && (
              <section className="bg-white border border-purple-200/90 rounded-lg shadow-2xs overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-purple-200/80 bg-gradient-to-r from-purple-50 via-white to-amber-50/40">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-md bg-purple-700 text-white flex items-center justify-center shrink-0">
                      <Sparkles className="w-3.5 h-3.5" />
                    </span>
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className="text-xs font-extrabold text-purple-900 truncate">
                        माझे कस्टम रिपोर्ट्स (Custom Reports)
                      </h2>
                      <span className="hidden sm:inline-block text-[9.5px] font-bold text-purple-600/80 uppercase">
                        Drag &amp; Drop Builder
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 text-[10px] font-bold rounded-full border border-purple-200 bg-white text-purple-800">
                      {matchingCustomTemplates.length} अहवाल
                    </span>
                    <button
                      type="button"
                      onClick={() => (setActiveTab ? setActiveTab('report-builder') : handleReportClick('report-builder'))}
                      className="px-2.5 py-0.5 rounded-md bg-purple-700 hover:bg-purple-800 text-white text-[10px] font-bold cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>नवीन रिपोर्ट बनवा</span>
                    </button>
                  </div>
                </div>

                {matchingCustomTemplates.length === 0 ? (
                  <div className="p-8 text-center bg-purple-50/20 space-y-2">
                    <Sparkles className="w-7 h-7 mx-auto text-purple-400" />
                    <div className="text-xs font-bold text-slate-700">अजून एकही कस्टम रिपोर्ट सेव्ह केलेला नाही</div>
                    <p className="text-[10.5px] text-slate-500">
                      फक्त ड्रॅग आणि ड्रॉप करून तुमचा स्वतःचा रिपोर्ट बनवा, सेव्ह करा आणि कधीही एका क्लिकवर प्रिंट करा.
                    </p>
                    <button
                      type="button"
                      onClick={() => (setActiveTab ? setActiveTab('report-builder') : handleReportClick('report-builder'))}
                      className="mt-1 px-3.5 py-1.5 rounded-md bg-[#7C2418] hover:bg-[#5A1A14] text-white text-[11px] font-bold cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>पहिला कस्टम रिपोर्ट बनवा</span>
                    </button>
                  </div>
                ) : (
                  <div className="p-2 bg-[#FFFDFB] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                    {matchingCustomTemplates.map((tpl, idx) => (
                      <div key={tpl.templateID} className="relative group">
                        <button
                          type="button"
                          onClick={() => handleReportClick(`custom-report-runner&templateId=${tpl.templateID}`)}
                          className="cbs-report-btn flex flex-col items-center justify-center text-center px-3 pr-10 py-1.5 h-[42px] border-[1.5px] rounded-md w-full cursor-pointer overflow-hidden bg-purple-50/45 hover:bg-purple-100/70 border-purple-400 hover:border-purple-600"
                          title={`${tpl.reportNameMr} — नवीन टॅबमध्ये उघडा`}
                        >
                          <span className="text-[11.5px] font-bold text-slate-900 truncate max-w-full leading-snug">
                            {idx + 1}. {tpl.reportNameMr}
                          </span>
                          <span className="text-[9.5px] font-semibold truncate max-w-full leading-tight text-purple-700/85">
                            {tpl.moduleLabelMr} • {tpl.visibility === 'Private' ? 'खाजगी' : 'शेअर'}
                          </span>
                        </button>
                        {tpl.canEdit && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (setActiveTab) {
                                setActiveTab('report-builder', { templateId: String(tpl.templateID) });
                              } else {
                                handleReportClick(`report-builder&templateId=${tpl.templateID}`);
                              }
                            }}
                            title="डिझाइन एडिट करा"
                            className="absolute top-1/2 -translate-y-1/2 right-1.5 p-1 rounded bg-white/90 hover:bg-purple-700 text-purple-700 hover:text-white border border-purple-300 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {visibleModules.length === 0 && selectedModule !== 'custom' && matchingCustomTemplates.length === 0 && (
              <div className="bg-white border border-dashed border-amber-300 rounded-lg py-10 text-center text-slate-500">
                <Search className="w-7 h-7 mx-auto mb-1.5 text-amber-300" />
                <div className="text-xs font-bold text-slate-700">कोणताही अहवाल सापडला नाही</div>
                <div className="text-[10.5px] mt-0.5">कृपया वेगळा शब्द वापरून शोधा.</div>
              </div>
            )}

            {visibleModules.map(({ module, reports }) => {
              const a = ACCENTS[module.accent];
              const Icon = module.icon;
              const moduleNo = REPORT_MODULES.findIndex((m) => m.key === module.key) + 1;

              return (
                <section
                  key={module.key}
                  className="bg-white border border-amber-200/80 rounded-lg shadow-2xs overflow-hidden"
                >
                  <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-amber-200/75 ${a.sectionHeaderBg}`}>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`w-6 h-6 rounded-md ${a.badgeBg} text-white flex items-center justify-center shrink-0`}>
                        <Icon className="w-3.5 h-3.5 stroke-[2.2]" />
                      </span>
                      <div className="flex items-center gap-2 min-w-0">
                        <h2 className={`text-xs font-extrabold tracking-tight leading-snug truncate ${a.badgeText}`}>
                          {moduleNo}. {module.titleMr}
                        </h2>
                        <span className="hidden sm:inline-block text-[9.5px] font-bold text-slate-500 uppercase tracking-wide">
                          {module.titleEn}
                        </span>
                      </div>
                    </div>

                    <span className="shrink-0 px-2 py-0.5 text-[10px] font-bold rounded-full border border-slate-200 bg-white text-slate-700">
                      {reports.length} अहवाल
                    </span>
                  </div>

                  {/* Compact 3-Column Executive Report Buttons Grid */}
                  <div className="p-2 bg-[#FFFDFB] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                    {reports.map((report) => {
                      const serialNo = module.reports.findIndex((r) => r.id === report.id) + 1;
                      return renderReportButton(report.id, report.id, report.name, module.accent, serialNo);
                    })}
                  </div>
                </section>
              );
            })}

            {/* Upcoming Reports */}
            {!normalizedSearch && selectedModule === 'all' && (
              <section className="bg-white border border-slate-200 rounded-lg shadow-2xs overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 bg-slate-50">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-md bg-slate-600 text-white flex items-center justify-center shrink-0">
                      <Clock className="w-3.5 h-3.5" />
                    </span>
                    <h2 className="text-xs font-bold text-slate-700 truncate">
                      लवकरच येत आहेत (Upcoming Reports)
                    </h2>
                  </div>
                  <span className="shrink-0 px-2 py-0.5 text-[10px] font-bold rounded-full border border-slate-200 bg-white text-slate-600">
                    {UPCOMING_REPORTS.length}
                  </span>
                </div>
                <div className="p-2 bg-slate-50/50 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {UPCOMING_REPORTS.map((name) => (
                    <div
                      key={name}
                      title="लवकरच येत आहे (Coming Soon)"
                      className="flex items-center gap-1.5 px-2.5 h-[32px] bg-white border border-dashed border-slate-300 text-slate-500 cursor-not-allowed rounded-md"
                    >
                      <FileText className="w-3 h-3 shrink-0 text-slate-400" />
                      <span className="text-[10.5px] font-medium truncate">{name}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
