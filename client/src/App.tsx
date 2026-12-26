import React, { useState, useEffect, useRef } from 'react';
import { 
  ChevronLeft, 
  ChevronRight, 
  ChevronDown,
  ArrowLeft,
  Menu, 
  LayoutDashboard, 
  BellRing, 
  UserCheck, 
  Users, 
  Award, 
  Landmark, 
  TrendingDown, 
  Wallet, 
  Building2, 
  Clock, 
  Coins, 
  Receipt, 
  BarChart3, 
  Building, 
  Scale, 
  Moon, 
  Calculator, 
  ShieldCheck, 
  FileSpreadsheet, 
  FileText,
  Settings, 
  UserCog,
  Sparkles,
  Headset,
  FileCheck,
  Gavel,
  LogOut,
  Fingerprint,
  Palette
} from 'lucide-react';
import {
  AppThemeId,
  THEME_CHANGE_EVENT,
  applyAppTheme,
  getSavedAppTheme,
  toggleAppTheme,
} from './utils/themeUtils';
import toast from 'react-hot-toast';
import { resolveReportDocumentTitle } from './utils/reportTabTitles';
import { openAuthenticatedChildTab } from './utils/authStorage';
const CustomerMaster = React.lazy(() => import('./components/CustomerMaster'));
const CustomerBulkEntry = React.lazy(() => import('./components/CustomerBulkEntry'));
const MemberMaster = React.lazy(() => import('./components/MemberMaster'));
const EmployeeBankDetails = React.lazy(() => import('./components/EmployeeBankDetails'));
const EmployerMaster = React.lazy(() => import('./components/EmployerMaster'));
const EmployeeDemandForm = React.lazy(() => import('./components/EmployeeDemandForm'));
const DemandRecoveryMaster = React.lazy(() => import('./components/DemandRecoveryMaster'));
const DemandSettingsMaster = React.lazy(() => import('./components/DemandSettingsMaster'));
const CustomerOpeningBalance = React.lazy(() => import('./components/CustomerOpeningBalance'));
const MemberOpeningBalance = React.lazy(() => import('./components/MemberOpeningBalance'));
const MemberClosure = React.lazy(() => import('./components/MemberClosure'));

const LoanProcessMaster = React.lazy(() => import('./components/LoanProcessMaster'));
const LoanCollectionMaster = React.lazy(() => import('./components/LoanCollectionMaster'));
const LoanInterestPostingMaster = React.lazy(() => import('./components/LoanInterestPostingMaster'));
const LoanBulkChargesMaster = React.lazy(() => import('./components/LoanBulkChargesMaster'));
const SavingBulkTransferMaster = React.lazy(() => import('./components/SavingBulkTransferMaster'));

// Voucher & Accounting Modules
const VoucherMaster = React.lazy(() => import('./components/VoucherMaster'));
const VoucherPosting = React.lazy(() => import('./components/VoucherPosting'));
const SansthaMaster = React.lazy(() => import('./components/SansthaMaster'));
const VoucherMappingMaster = React.lazy(() => import('./components/VoucherMappingMaster'));
import Dashboard from './components/Dashboard';
import SupportTicketModal from './components/SupportTicketModal';
import BiometricSetupModal from './components/BiometricSetupModal';
import Sidebar from './components/Sidebar';
const LoanDashboard = React.lazy(() => import('./components/LoanDashboard'));
const SavingDashboard = React.lazy(() => import('./components/SavingDashboard'));
const FdRdDashboard = React.lazy(() => import('./components/FdRdDashboard'));
const PigmyDashboard = React.lazy(() => import('./components/PigmyDashboard'));
const SharesDashboard = React.lazy(() => import('./components/SharesDashboard'));
const VoucherDashboard = React.lazy(() => import('./components/VoucherDashboard'));
const ReportDashboard = React.lazy(() => import('./components/ReportDashboard'));
const ReportBuilderStudio = React.lazy(() => import('./components/reportBuilder/ReportBuilderStudio'));
const CustomReportRunner = React.lazy(() => import('./components/reportBuilder/CustomReportRunner'));
const TrialBalance = React.lazy(() => import('./components/TrialBalance'));
const TrialBalanceNamunaN = React.lazy(() => import('./components/TrialBalanceNamunaN'));
const ProfitAndLoss = React.lazy(() => import('./components/ProfitAndLoss'));
const Daybook = React.lazy(() => import('./components/Daybook'));
const DaybookPdfSample = React.lazy(() => import('./components/DaybookPdfSample'));
const LegacyDaybook = React.lazy(() => import('./components/LegacyDaybook'));
const DaybookSummary = React.lazy(() => import('./components/DaybookSummary'));
const BalanceSheet = React.lazy(() => import('./components/BalanceSheet'));
const BalanceSheetFormN = React.lazy(() => import('./components/BalanceSheetFormN'));
const SwanidhiReport = React.lazy(() => import('./components/SwanidhiReport'));
const RegulatoryMisReport = React.lazy(() => import('./components/RegulatoryMisReport'));
const CrrReport = React.lazy(() => import('./components/CrrReport'));
const IbtReconciliationReport = React.lazy(() => import('./components/IbtReconciliationReport'));
const BranchComparativeMisReport = React.lazy(() => import('./components/BranchComparativeMisReport'));
const GeneralLedger = React.lazy(() => import('./components/GeneralLedger'));
const CashBookReport = React.lazy(() => import('./components/CashBookReport'));
const VoucherPrint = React.lazy(() => import('./components/VoucherPrint'));
const VoucherBatchPrint = React.lazy(() => import('./components/VoucherBatchPrint'));
const MemberBalanceReport = React.lazy(() => import('./components/MemberBalanceReport'));
const LoanRateMaster = React.lazy(() => import('./components/LoanRateMaster'));
const LoanDisbursementRegister = React.lazy(() => import('./components/LoanDisbursementRegister'));
const LoanCollectionRegister = React.lazy(() => import('./components/LoanCollectionRegister'));
const LoanLedgerReport = React.lazy(() => import('./components/LoanLedgerReport'));
const LoanOutstandingReport = React.lazy(() => import('./components/LoanOutstandingReport'));
const ClosedLoanAccountsReport = React.lazy(() => import('./components/ClosedLoanAccountsReport'));
const LoanOverdueReport = React.lazy(() => import('./components/LoanOverdueReport'));
const LoanRecoveryNoticeReport = React.lazy(() => import('./components/LoanRecoveryNoticeReport'));
const GuarantorReport = React.lazy(() => import('./components/GuarantorReport'));
const CustomerListReport = React.lazy(() => import('./components/CustomerListReport'));
const CustomerOpeningBalanceReport = React.lazy(() => import('./components/CustomerOpeningBalanceReport'));
const MemberListReport = React.lazy(() => import('./components/MemberListReport'));
const AadhaarCardYadiReport = React.lazy(() => import('./components/AadhaarCardYadiReport'));
const SabhasadLabhanshReport = React.lazy(() => import('./components/SabhasadLabhanshReport'));
const SabhasadLabhanshKhatavaniReport = React.lazy(() => import('./components/SabhasadLabhanshKhatavaniReport'));
const SharesKhatavaniReport = React.lazy(() => import('./components/SharesKhatavaniReport'));
const CbsSampleReport = React.lazy(() => import('./components/CbsSampleReport'));
const SavingKhatavaniReport = React.lazy(() => import('./components/SavingKhatavaniReport'));
const RdKhatavaniReport = React.lazy(() => import('./components/RdKhatavaniReport'));
const PigmyKhatavaniReport = React.lazy(() => import('./components/PigmyKhatavaniReport'));
const FdCustomerSummaryReport = React.lazy(() => import('./components/FdCustomerSummaryReport'));
const INamunaReport = React.lazy(() => import('./components/INamunaReport'));
const VoterListReport = React.lazy(() => import('./components/VoterListReport'));
const GoldJewelryReport = React.lazy(() => import('./components/GoldJewelryReport'));
const LoanDocumentsUpload = React.lazy(() => import('./components/LoanDocumentsUpload'));
const BorrowingDashboard = React.lazy(() => import('./components/BorrowingDashboard'));
const BorrowingAccountOpening = React.lazy(() => import('./components/BorrowingAccountOpening'));
const BorrowingDisbursementMaster = React.lazy(() => import('./components/BorrowingDisbursementMaster'));
const BorrowingRepaymentMaster = React.lazy(() => import('./components/BorrowingRepaymentMaster'));
const BorrowingGoldUnpledgeMaster = React.lazy(() => import('./components/BorrowingGoldUnpledgeMaster'));
const BorrowingReports = React.lazy(() => import('./components/BorrowingReports'));
const NpaRegister = React.lazy(() => import('./components/NpaRegister'));
const InterestWaiverRegister = React.lazy(() => import('./components/InterestWaiverRegister'));
const SavingAccountMaster = React.lazy(() => import('./components/SavingAccountMaster'));
const SavingTransactionEntry = React.lazy(() => import('./components/SavingTransactionEntry'));
const SavingInterestSettingMaster = React.lazy(() => import('./components/SavingInterestSettingMaster'));
const SavingInterestPostingMaster = React.lazy(() => import('./components/SavingInterestPostingMaster'));
const SavingAccountClosingMaster = React.lazy(() => import('./components/SavingAccountClosingMaster'));
const SavingPassbookMaster = React.lazy(() => import('./components/SavingPassbookMaster'));
import GlobalContextMenu from './components/GlobalContextMenu';
const SettingsDashboard = React.lazy(() => import('./components/SettingsDashboard'));
const OpeningBalanceDashboard = React.lazy(() => import('./components/OpeningBalanceDashboard'));
const OpeningBalanceReportsMaster = React.lazy(() => import('./components/OpeningBalanceReportsMaster'));
const BranchLedgerOpeningMaster = React.lazy(() => import('./components/BranchLedgerOpeningMaster'));
const CommitteeMaster = React.lazy(() => import('./components/CommitteeMaster'));
const CoOpAuditComplianceMaster = React.lazy(() => import('./components/CoOpAuditComplianceMaster'));
const SavingAccountListReport = React.lazy(() => import('./components/SavingAccountListReport'));
const Member360Dashboard = React.lazy(() => import('./components/Member360Dashboard'));
const ShareMaster = React.lazy(() => import('./components/ShareMaster'));
const UserMaster = React.lazy(() => import('./components/UserMaster'));
import NetworkStatusBanner from './components/NetworkStatusBanner';
import LicenseGuardModal from './components/common/LicenseGuardModal';
import CbsLoader, { CbsGlobalLoadingOverlay } from './components/common/CbsLoader';

const ShareWithdrawal = React.lazy(() => import('./components/ShareWithdrawal'));
const ShareTransferMaster = React.lazy(() => import('./components/ShareTransferMaster'));
const AuditLogReport = React.lazy(() => import('./components/AuditLogReport'));
const NpaConfigMaster = React.lazy(() => import('./components/NpaConfigMaster'));
const DayEndDashboard = React.lazy(() => import('./components/DayEndDashboard'));
const ShareCertificateReport = React.lazy(() => import('./components/ShareCertificateReport'));
const TodaysTasksDashboard = React.lazy(() => import('./components/TodaysTasksDashboard'));
import NotificationCenter from './components/NotificationCenter';


// Fixed Deposit Module Imports
const FdSchemeMaster = React.lazy(() => import('./components/FdSchemeMaster'));
const FdOpeningBalanceMigration = React.lazy(() => import('./components/FdOpeningBalanceMigration'));
const FdAccountOpening = React.lazy(() => import('./components/FdAccountOpening'));
const FdWithdrawalMaturity = React.lazy(() => import('./components/FdWithdrawalMaturity'));
const FdAccrualPosting = React.lazy(() => import('./components/FdAccrualPosting'));
const FdMisInterestPayout = React.lazy(() => import('./components/FdMisInterestPayout'));
const FdReports = React.lazy(() => import('./components/FdReports'));

// Recurring Deposit Module Imports
const RdSchemeMaster = React.lazy(() => import('./components/RdSchemeMaster'));
const RdOpeningBalanceMigration = React.lazy(() => import('./components/RdOpeningBalanceMigration'));
const RdAccountOpening = React.lazy(() => import('./components/RdAccountOpening'));
const RdInstallmentCollection = React.lazy(() => import('./components/RdInstallmentCollection'));
const RdWithdrawalMaturity = React.lazy(() => import('./components/RdWithdrawalMaturity'));
const RdAccrualPosting = React.lazy(() => import('./components/RdAccrualPosting'));
const RdReports = React.lazy(() => import('./components/RdReports'));
const RdDashboard = React.lazy(() => import('./components/RdDashboard'));

// Pigmy Deposit Module Imports
const PigmySchemeMaster = React.lazy(() => import('./components/PigmySchemeMaster'));
const PigmyAgentMaster = React.lazy(() => import('./components/PigmyAgentMaster'));
const PigmyAccountOpening = React.lazy(() => import('./components/PigmyAccountOpening'));
const PigmyCollectionMaster = React.lazy(() => import('./components/PigmyCollectionMaster'));
const AgentDayBookMaster = React.lazy(() => import('./components/AgentDayBookMaster'));
const AgentCommissionMaster = React.lazy(() => import('./components/AgentCommissionMaster'));
const PigmyInterestPosting = React.lazy(() => import('./components/PigmyInterestPosting'));
const PigmyClosureMaster = React.lazy(() => import('./components/PigmyClosureMaster'));
const PigmyReports = React.lazy(() => import('./components/PigmyReports'));

// Investment Module Imports
const InvestmentInstitutionMaster = React.lazy(() => import('./components/InvestmentInstitutionMaster'));
const InvestmentSchemeMaster = React.lazy(() => import('./components/InvestmentSchemeMaster'));
const InvestmentAccountOpening = React.lazy(() => import('./components/InvestmentAccountOpening'));
const InvestmentMaturityClaim = React.lazy(() => import('./components/InvestmentMaturityClaim'));
const InvestmentInterestAccrualPosting = React.lazy(() => import('./components/InvestmentInterestAccrualPosting'));
const InvestmentReports = React.lazy(() => import('./components/InvestmentReports'));

// Asset Module Imports
const AssetCategoryMaster = React.lazy(() => import('./components/AssetCategoryMaster'));
const AssetMaster = React.lazy(() => import('./components/AssetMaster'));
const AssetPurchaseForm = React.lazy(() => import('./components/AssetPurchaseForm'));
const AssetReports = React.lazy(() => import('./components/AssetReports'));

// NPA Module Imports
const NpaDashboard = React.lazy(() => import('./components/NpaDashboard'));
const NpaStatementReport = React.lazy(() => import('./components/NpaStatementReport'));
const CollateralComplianceTracker = React.lazy(() => import('./components/CollateralComplianceTracker'));
const NpaDefaultersList = React.lazy(() => import('./components/NpaDefaultersList'));

// Locker Module Imports
const LockerDashboard = React.lazy(() => import('./components/LockerDashboard'));
const LockerTypeMaster = React.lazy(() => import('./components/LockerTypeMaster'));
const LockerMaster = React.lazy(() => import('./components/LockerMaster'));
const LockerAllotmentMaster = React.lazy(() => import('./components/LockerAllotmentMaster'));
const LockerVisitRegister = React.lazy(() => import('./components/LockerVisitRegister'));
const LockerRentRenewal = React.lazy(() => import('./components/LockerRentRenewal'));
const LockerSurrenderMaster = React.lazy(() => import('./components/LockerSurrenderMaster'));
const LockerReports = React.lazy(() => import('./components/LockerReports'));

// Legal Recovery (Sec 101 / 91) Module Imports
const LegalRecoveryDashboard = React.lazy(() => import('./components/LegalRecoveryDashboard'));
const Sec101NoticeMaster = React.lazy(() => import('./components/Sec101NoticeMaster'));
const Sec101CaseFilingMaster = React.lazy(() => import('./components/Sec101CaseFilingMaster'));
const Sec101HearingDiary = React.lazy(() => import('./components/Sec101HearingDiary'));
const Sec101ExecutionAuctionMaster = React.lazy(() => import('./components/Sec101ExecutionAuctionMaster'));
const Sec101LegalReports = React.lazy(() => import('./components/Sec101LegalReports'));
const LegalRecoveryMappingMaster = React.lazy(() => import('./components/LegalRecoveryMappingMaster'));

// Utilities
const InterestCalculator = React.lazy(() => import('./components/InterestCalculator'));

// Cash Management & Cashier Window Imports
const CashierDashboard = React.lazy(() => import('./components/CashierDashboard'));
const CashAllocation = React.lazy(() => import('./components/CashAllocation'));
const CashDenominationEntry = React.lazy(() => import('./components/CashDenominationEntry'));

import axios from 'axios';
import { useAuth } from './context/AuthContext';
import { hasPermission } from './utils/permissionUtils';
import { getCachedMasterData } from './utils/apiCache';
import LoginForm from './components/LoginForm';
import ChangePasswordModal from './components/ChangePasswordModal';

function App() {
  const { user, logout, switchBranch } = useAuth();
  const [headerBranches, setHeaderBranches] = useState<any[]>(() => getCachedMasterData<any[]>('/api/Branches') || []);
  const [headerSansthaName, setHeaderSansthaName] = useState<string>(() => {
    const cached = getCachedMasterData<any[]>('/api/SansthaDetails');
    if (Array.isArray(cached) && cached[0]?.sansthaName) {
      return cached[0].sansthaName;
    }
    try {
      return localStorage.getItem('cbs_sanstha_name') || '';
    } catch {
      return '';
    }
  });
  const [showOpeningBalanceInSidebar, setShowOpeningBalanceInSidebar] = useState<boolean>(() => {
    const cached = getCachedMasterData<any[]>('/api/SansthaDetails');
    if (Array.isArray(cached) && cached[0] && typeof cached[0].showOpeningBalanceInSidebar === 'boolean') {
      return cached[0].showOpeningBalanceInSidebar;
    }
    try {
      const saved = localStorage.getItem('cbs_show_ob_sidebar');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [showBiometricModal, setShowBiometricModal] = useState(false);
  const [systemVersion, setSystemVersion] = useState<string>('2.5.32');

  const formatHeaderBusinessDate = (dateStr?: string | null): string => {
    if (!dateStr) return '';
    const clean = String(dateStr).trim().split('T')[0];
    const parts = clean.split('-');
    if (parts.length === 3 && parts[0].length === 4) {
      return `${parts[2].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[0]}`;
    }
    return clean;
  };

  useEffect(() => {
    const fetchVersion = async () => {
      try {
        const res = await fetch('/version.json?t=' + Date.now());
        if (res.ok) {
          const data = await res.json();
          if (data?.version) {
            setSystemVersion(data.version);
            return;
          }
        }
      } catch {}

      try {
        const res = await fetch('/api/SystemUpdate/current-version');
        if (res.ok) {
          const data = await res.json();
          if (data?.currentVersion) {
            setSystemVersion(data.currentVersion);
          }
        }
      } catch {}
    };

    fetchVersion();
  }, []);

  
  const tabToPathMap: Record<string, string> = {
    // Core & Dashboards
    'dashboard': '/dashboard',
    'todays-tasks': '/todays-tasks',
    'member-360': '/member-360',
    'customer-360': '/customer-360',
    'khatedar-360': '/khatedar-360',
    'committee': '/committee',
    'audit-compliance': '/audit-compliance',

    // Member & Share Module
    'shares': '/shares/dashboard',
    'members': '/members',
    'opening-balance': '/opening-balance',
    'customer-opening': '/opening-balance?sub=customer-ob',
    'customer-ob': '/opening-balance?sub=customer-ob',
    'member-opening': '/members/opening-balance',
    'member-closure': '/members/closure',
    'share-master': '/shares/allocation',
    'share-withdrawal': '/shares/withdrawal',

    // Loan Department (कर्ज विभाग)
    'loan': '/karjvibhag',
    'loan-process': '/karjvibhag/karjmagni',
    'loan-collection': '/karjvibhag/vasuli',
    'loan-interest-posting': '/karjvibhag/vyaj',
    'loan-bulk-charges': '/karjvibhag/vasuli-kharch-nave',
    'loan-documents': '/karjvibhag/documents',
    'bank-borrowing': '/borrowings/dashboard',
    'borrowing-dashboard': '/borrowings/dashboard',
    'borrowing-account': '/borrowings/account-opening',
    'borrowing-disbursement': '/borrowings/disbursement',
    'borrowing-repayment': '/borrowings/repayment',
    'borrowing-custody': '/borrowings/gold-custody',
    'borrowing-reports': '/borrowings/reports',
    'loan-rate': '/karjvibhag/yojana',
    'employer-master': '/karjvibhag/employer',
    'employee-bank': '/karjvibhag/employee-bank',
    'demand-notice': '/karjvibhag/demand',
    'demand-recovery': '/karjvibhag/demand-recovery',
    'demand-settings': '/karjvibhag/demand-settings',

    // Saving Deposit (बचत ठेव)
    'saving': '/saving/dashboard',
    'saving-account': '/saving/accounts',
    'saving-transaction': '/saving/transaction',
    'saving-bulk-transfer': '/saving/bulk-transfer',
    'saving-setting': '/saving/interest-setting',
    'saving-posting': '/saving/interest-posting',
    'saving-closing': '/saving/account-closing',
    'saving-passbook': '/saving/passbook',

    // Fixed Deposit (मुदत ठेव - FD)
    'fd': '/fd/dashboard',
    'fd-account': '/fd/account-opening',
    'fd-scheme': '/fd/schemes',
    'fd-migrate': '/fd/opening-balance',
    'fd-withdrawal': '/fd/withdrawal-maturity',
    'fd-accrual': '/fd/interest-accrual',
    'fd-mis-payout': '/fd/mis-payout',
    'fd-reports': '/fd/reports',
    'fd-customer-summary': '/fd/customer-summary',

    // Recurring Deposit (आवर्ती ठेव - RD)
    'rd': '/rd/dashboard',
    'rd-dashboard': '/rd/dashboard',
    'rd-account': '/rd/account-opening',
    'rd-scheme': '/rd/schemes',
    'rd-migrate': '/rd/opening-balance',
    'rd-collect': '/rd/collection',
    'rd-collection': '/rd/collection',
    'rd-withdrawal': '/rd/withdrawal-maturity',
    'rd-accrual': '/rd/interest-accrual',
    'rd-reports': '/rd/reports',
    'rd-khatavani-report': '/rd/khatavani',

    // Pigmy Deposit (पिग्मी ठेव)
    'pigmy': '/pigmy/dashboard',
    'pigmy-account': '/pigmy/account-opening',
    'pigmy-agent': '/pigmy/agent-registration',
    'pigmy-collection': '/pigmy/daily-collection',
    'pigmy-collect': '/pigmy/daily-collection',
    'pigmy-daybook': '/pigmy/agent-daybook',
    'pigmy-commission': '/pigmy/agent-commission',
    'pigmy-interest': '/pigmy/interest-posting',
    'pigmy-closure': '/pigmy/account-closure',
    'pigmy-reports': '/pigmy/reports',
    'pigmy-khatavani-report': '/pigmy/khatavani',

    // Voucher & Accounting (व्हाऊचर व्यवस्थापन)
    'vouchers': '/vouchers/dashboard',
    'voucher': '/voucher/entry',
    'voucher-posting': '/voucher/passing',
    'voucher-batch-print': '/voucher/batch-print',

    // Cash Management & Cashier Window (कॅश मॅनेजमेंट)
    'cashier-dashboard': '/cashier/dashboard',
    'cash-management': '/cashier/dashboard',
    'cash-allocation': '/cashier/allocation',
    'cash-denomination': '/cashier/denomination',

    // Investment Module (गुंतवणूक)
    'inv-institution': '/investment/institutions',
    'investment': '/investment/institutions',
    'inv-scheme': '/investment/schemes',
    'inv-account': '/investment/accounts',
    'inv-claim': '/investment/maturity-claims',
    'inv-accrual': '/investment/interest-accrual',
    'inv-reports': '/investment/reports',

    // Asset Management / Deadstock (मालमत्ता व्यवस्थापन / डेडस्टॉक)
    'asset-category': '/deadstock/categories',
    'assets': '/deadstock/categories',
    'asset-master': '/deadstock/master',
    'asset-purchase': '/deadstock/purchase',
    'asset-reports': '/deadstock/reports',
    'deadstock-ob': '/opening-balance?sub=deadstock-ob',
    'deadstock-opening': '/opening-balance?sub=deadstock-ob',

    // NPA Module (एन.पी.ए. विभाग)
    'npa-dashboard': '/npa/dashboard',
    'npa-config': '/npa/config',
    'npa-statement': '/npa/statement',
    'collateral-compliance': '/npa/collateral-compliance',
    'npa-defaulters': '/npa/defaulters',

    // Locker Module (लॉकर विभाग)
    'locker': '/locker',
    'locker-dashboard': '/locker/dashboard',
    'locker-types': '/locker/types',
    'locker-master': '/locker/inventory',
    'locker-allotment': '/locker/allotment',
    'locker-visit-register': '/locker/visits',
    'locker-rent-renewal': '/locker/rent-renewal',
    'locker-surrender': '/locker/surrender',
    'locker-reports': '/locker/reports',

    // Legal Recovery Section 101/91 (सहकार कायदा कलम १०१/९१ कायदेशीर वसुली)
    'legal-recovery': '/legal-recovery',
    'sec101-tracker': '/legal-recovery/customer-tracker',
    'sec101-notices': '/legal-recovery/notices',
    'sec101-filing': '/legal-recovery/filing',
    'sec101-hearings': '/legal-recovery/hearings',
    'sec101-executions': '/legal-recovery/executions',
    'sec101-reports': '/legal-recovery/reports',
    'sec101-mapping': '/legal-recovery/mapping',

    // EOD / Day End
    'day-end': '/day-end',
    'eod-dashboard': '/day-end',

    // Reports Center (अहवाल केंद्र)
    'reports': '/reports',
    'trial-balance': '/reports/trial-balance',
    'trial-balance-namuna-n': '/reports/trial-balance-form-n',
    'cash-book': '/reports/cash-book',
    'daybook': '/reports/daybook',
    'daybook-pdf-sample': '/reports/daybook-pdf-sample',
    'draft-daybook': '/reports/draft-daybook',
    'legacy-daybook': '/reports/legacy-daybook',
    'daybook-summary': '/reports/daybook-summary',
    'profit-loss': '/reports/profit-loss',
    'balance-sheet': '/reports/balance-sheet',
    'balance-sheet-form-n': '/reports/balance-sheet-form-n',
    'swanidhi-report': '/reports/swanidhi',
    'regulatory-mis-report': '/reports/regulatory-mis',
    'crr-report': '/reports/crr',
    'general-ledger': '/reports/general-ledger',
    'member-balance-report': '/reports/member-balance',
    'loan-disbursement-register': '/reports/loan-disbursement',
    'loan-collection-register': '/reports/loan-collection',
    'loan-ledger-report': '/reports/loan-ledger',
    'loan-overdue-report': '/reports/loan-overdue',
    'loan-recovery-notice-report': '/reports/loan-recovery-notice',
    'interest-waiver-register': '/reports/interest-waiver',
    'guarantor-loan-report': '/reports/guarantor-report',
    'customer-list-report': '/reports/customer-list',
    'customer-opening-balance-report': '/reports/customer-opening-balance',
    'member-list-report': '/reports/member-list',
    'aadhaar-list': '/reports/aadhaar-list',
    'sabhasad-labhansh-report': '/reports/labhansh-report',
    'sabhasad-labhansh-khatavani-report': '/reports/labhansh-khatavani',
    'shares-khatavani-report': '/reports/shares-khatavani',
    'cbs-sample-report': '/reports/cbs-sample',
    'i-namuna-report': '/reports/i-namuna',
    'voter-list-report': '/reports/voter-list',
    'saving-account-list-report': '/reports/saving-account-list',
    'saving-khatavani-report': '/reports/saving-khatavani',
    'npa-register': '/reports/npa-register',
    'gold-jewelry-report': '/reports/gold-jewelry',
    'gold-jewelry': '/reports/gold-jewelry',
    'gold-pledge-receipt-report': '/reports/gold-pledge-receipt',
    'audit-logs': '/reports/audit-logs',
    'ibt-reconciliation-report': '/reports/ibt-reconciliation',
    'branch-comparative-mis-report': '/reports/branch-comparative-mis',
    'loan-outstanding-report': '/reports/loan-outstanding',
    'closed-loan-report': '/reports/closed-loans',
    'share-certificate-report': '/reports/share-certificate',
    'j-namuna-report': '/reports/member-list',
    'opening-balance-report-view': '/reports/opening-balance-report',
    'report-builder': '/reports/custom-builder',
    'custom-report-runner': '/reports/custom-runner',

    // Utilities & System Settings
    'interest-calculator': '/utilities/interest-calculator',
    'settings': '/settings',
    'users': '/users',
  };

  const pathToTabMap: Record<string, string> = {
    ...Object.entries(tabToPathMap).reduce(
      (acc, [tab, path]) => {
        acc[path.toLowerCase()] = tab;
        return acc;
      },
      {} as Record<string, string>
    ),
    // Backward compatibility aliases for legacy routes
    '/assets/categories': 'asset-category',
    '/assets': 'asset-category',
    '/assets/master': 'asset-master',
    '/assets/purchase': 'asset-purchase',
    '/assets/reports': 'asset-reports',
    '/asset-management/categories': 'asset-category',
    '/asset-management/master': 'asset-master',
    '/asset-management/purchase': 'asset-purchase',
    '/asset-management/reports': 'asset-reports',
    '/karjvibhag/bank-borrowing': 'borrowing-dashboard',
  };

  const getTabFromURL = () => {
    const params = new URLSearchParams(window.location.search);
    const queryTab = params.get('tab');
    if (queryTab) {
      return queryTab.split('&')[0];
    }
    const pathname = window.location.pathname.toLowerCase();
    if (pathToTabMap[pathname]) {
      return pathToTabMap[pathname];
    }
    return 'dashboard';
  };

  const [activeTab, setActiveTab] = useState(getTabFromURL);
  const [lastMemberId, setLastMemberId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('customerId') || params.get('memberId');
  });
  const [selectedDemandNoticeId, setSelectedDemandNoticeId] = useState<number | undefined>(() => {
    const n = new URLSearchParams(window.location.search).get('noticeId');
    return n ? Number(n) : undefined;
  });
  const [navKey, setNavKey] = useState<number>(0);

  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isStandaloneReport] = useState<boolean>(() => {
    try {
      return (
        new URLSearchParams(window.location.search).get('standalone') === '1' ||
        sessionStorage.getItem('cbs_standalone_report_tab') === '1'
      );
    } catch {
      return false;
    }
  });

  useEffect(() => {
    let isMounted = true;
    if (user) {
      axios.get('/api/Branches')
        .then(res => {
          if (isMounted && Array.isArray(res.data)) setHeaderBranches(res.data);
        })
        .catch(err => console.error("Error loading header branches", err));

      axios.get('/api/SansthaDetails')
        .then(res => {
          const list = Array.isArray(res.data) ? res.data : (res.data ? [res.data] : []);
          const name = list[0]?.sansthaName?.trim();
          const showOb = list[0]?.showOpeningBalanceInSidebar !== false;
          if (isMounted) {
            setShowOpeningBalanceInSidebar(showOb);
            try {
              localStorage.setItem('cbs_show_ob_sidebar', String(showOb));
            } catch {}
          }
          if (isMounted && name) {
            setHeaderSansthaName(name);
            try {
              localStorage.setItem('cbs_sanstha_name', name);
              localStorage.setItem('cbs_sanstha_info', JSON.stringify(list[0]));
            } catch {}
          }
        })
        .catch(err => console.error("Error loading header sanstha details", err));
    }
    return () => { isMounted = false; };
  }, [user?.token]);

  useEffect(() => {
    const handleSansthaUpdated = (e: Event) => {
      const customEvt = e as CustomEvent<{ sansthaName?: string; showOpeningBalanceInSidebar?: boolean }>;
      let updatedName = customEvt?.detail?.sansthaName?.trim() || '';
      if (!updatedName) {
        try {
          updatedName = localStorage.getItem('cbs_sanstha_name') || '';
        } catch {}
      }
      if (updatedName) {
        setHeaderSansthaName(updatedName);
      }
      if (typeof customEvt?.detail?.showOpeningBalanceInSidebar === 'boolean') {
        setShowOpeningBalanceInSidebar(customEvt.detail.showOpeningBalanceInSidebar);
      }
    };
    window.addEventListener('cbsSansthaUpdated', handleSansthaUpdated);
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel('smart_banking_session_sync');
      const prevHandler = channel.onmessage;
      channel.onmessage = (event) => {
        if (event?.data?.type === 'OB_SIDEBAR_VISIBILITY' && typeof event.data.showOpeningBalanceInSidebar === 'boolean') {
          setShowOpeningBalanceInSidebar(event.data.showOpeningBalanceInSidebar);
          try {
            localStorage.setItem('cbs_show_ob_sidebar', String(event.data.showOpeningBalanceInSidebar));
          } catch {}
        }
        if (prevHandler && channel) prevHandler.call(channel, event);
      };
    } catch {}
    return () => {
      window.removeEventListener('cbsSansthaUpdated', handleSansthaUpdated);
      if (channel) channel.close();
    };
  }, []);

  const [activeTheme, setActiveTheme] = useState<AppThemeId>(() => getSavedAppTheme());
  const isBrightTheme = activeTheme === 'bright-prism';

  // Apply saved theme (Pastel Maroon Gold or Bright Prism) and stay synced across components
  useEffect(() => {
    const initial = getSavedAppTheme();
    applyAppTheme(initial);
    const onThemeChanged = (e: Event) => {
      const next = (e as CustomEvent)?.detail?.theme as AppThemeId | undefined;
      setActiveTheme(next || getSavedAppTheme());
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChanged);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChanged);
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setActiveTab(getTabFromURL());
      const params = new URLSearchParams(window.location.search);
      const mId = params.get('customerId') || params.get('memberId');
      setLastMemberId(mId || null);
      const nId = params.get('noticeId');
      setSelectedDemandNoticeId(nId ? Number(nId) : undefined);
      if (!mId) {
        try {
          sessionStorage.removeItem('cbs_active_customer_transfer');
        } catch (e) {}
      }
    setNavKey(prev => prev + 1);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    document.title = resolveReportDocumentTitle(activeTab, window.location.search);
  }, [activeTab, navKey]);

  const handleNavigate = (tab: string, params?: any) => {
    let cleanTab = tab;
    const mergedParams: Record<string, any> = { ...(params || {}) };

    if (cleanTab && (cleanTab.includes('&') || cleanTab.includes('?'))) {
      const delimiter = cleanTab.includes('?') ? '?' : '&';
      const parts = cleanTab.split(delimiter);
      cleanTab = parts[0];
      const queryStr = parts.slice(1).join('&');
      const searchParams = new URLSearchParams(queryStr);
      searchParams.forEach((v, k) => {
        if (mergedParams[k] === undefined) {
          mergedParams[k] = v;
        }
      });
    }

    const hasCustomerTarget = Boolean(mergedParams && (mergedParams.customerId || mergedParams.memberId));
    if (hasCustomerTarget) {
      setLastMemberId(String(mergedParams.customerId || mergedParams.memberId));
    } else {
      setLastMemberId(null);
      try {
        sessionStorage.removeItem('cbs_active_customer_transfer');
      } catch (e) {
        console.error('Failed to clear customer transfer bridge:', e);
      }
    }
    if (mergedParams.noticeId !== undefined) {
      setSelectedDemandNoticeId(Number(mergedParams.noticeId) || undefined);
    } else if (cleanTab !== 'demand-recovery') {
      setSelectedDemandNoticeId(undefined);
    }
    setNavKey(prev => prev + 1);

    let targetUrl = '';
    const queryParams = new URLSearchParams();
    Object.keys(mergedParams).forEach(k => {
      if (mergedParams[k] !== undefined && mergedParams[k] !== null && mergedParams[k] !== '') {
        queryParams.set(k, String(mergedParams[k]));
      }
    });
    if (isStandaloneReport && cleanTab !== 'dashboard') {
      queryParams.set('standalone', '1');
    }
    const queryString = queryParams.toString();

    if (tabToPathMap[cleanTab]) {
      targetUrl = tabToPathMap[cleanTab];
      if (queryString) targetUrl += `?${queryString}`;
    } else {
      targetUrl = `/?tab=${cleanTab}`;
      if (queryString) targetUrl += `&${queryString}`;
    }
    window.history.pushState(null, '', targetUrl);
    setActiveTab(cleanTab);
  };

  // Track user login/logout transitions:
  // 1. Any user logging in always starts cleanly on the Dashboard (/dashboard)
  // 2. Logging out immediately resets active tab and clears previous screen URL
  const prevUserRef = useRef<string | null>(user?.username || null);

  useEffect(() => {
    const prevUsername = prevUserRef.current;
    const currentUsername = user?.username || null;

    if (currentUsername && currentUsername !== prevUsername) {
      // User just logged in or switched account!
      // Keep standalone report tabs open on their current report instead of redirecting to dashboard.
      if (!isStandaloneReport) {
        handleNavigate('dashboard');
      }
      try {
        sessionStorage.removeItem('just_logged_in');
      } catch (_) {}
    } else if (!currentUsername && prevUsername) {
      // User logged out! Reset state and browser URL cleanly (except standalone report tabs)
      if (!isStandaloneReport) {
        setActiveTab('dashboard');
        try {
          window.history.replaceState(null, '', '/');
        } catch (_) {}
      }
    }

    prevUserRef.current = currentUsername;
  }, [user, isStandaloneReport]);

  if (!user) {
    return (
      <>
        <LicenseGuardModal />
        <LoginForm />
      </>
    );
  }

  return (
    <div className="flex h-screen bg-gray-100 overflow-hidden font-sans">
      <LicenseGuardModal />
      <GlobalContextMenu />
      {/* Change Password Modal (Mandatory first-login reset only) */}
      <ChangePasswordModal 
        isOpen={Boolean(user?.requirePasswordChange)} 
        isMandatory={true} 
        onClose={() => handleNavigate('dashboard')} 
      />
      <SupportTicketModal
        isOpen={showSupportModal}
        onClose={() => setShowSupportModal(false)}
        user={user}
      />
      <BiometricSetupModal
        isOpen={showBiometricModal}
        onClose={() => setShowBiometricModal(false)}
        username={user?.username}
      />
      {/* Glassmorphic Sidebar (Hidden in standalone report tabs) */}
      {!isStandaloneReport && (
        <Sidebar
          isSidebarOpen={isSidebarOpen}
          setIsSidebarOpen={setIsSidebarOpen}
          activeTab={activeTab}
          handleNavigate={(tab: string, params?: any) => {
            try {
              sessionStorage.removeItem('cbs_active_customer_transfer');
            } catch {}
            handleNavigate(tab, params);
          }}
          user={user}
          logout={logout}
          showOpeningBalanceInSidebar={showOpeningBalanceInSidebar}
        />
      )}
      
      {/* Main Content */}
      <main className={`flex-1 flex flex-col bg-gray-50 relative ${isStandaloneReport ? 'w-screen h-screen overflow-auto' : 'overflow-hidden'}`}>
        {/* Network Disconnection Status Monitor Banner */}
        <NetworkStatusBanner />

        {/* Global Header - Slim & Compact Ribbon (Theme-Aware, hidden in standalone report tabs) */}
        {!isStandaloneReport && (
        <header
          className={`h-9 backdrop-blur-md border-b flex justify-between items-center px-2 sm:px-3 shrink-0 shadow-2xs z-10 print:hidden text-xs gap-2 transition-colors ${
            isBrightTheme
              ? 'bg-white/95 border-sky-200/90'
              : 'bg-[#FFFBF7]/95 border-amber-200/85'
          }`}
        >
          {/* Left Zone: Sidebar Toggle + Context */}
          <div className={`flex items-center space-x-1.5 sm:space-x-2 font-medium ${isBrightTheme ? 'text-slate-700' : 'text-[#5C3A2E]'} ${activeTab === 'dashboard' ? 'min-w-0' : 'shrink-0'}`}>
            <button
              onClick={() => setIsSidebarOpen(!isSidebarOpen)}
              className={`p-1 rounded transition-colors focus:outline-none shrink-0 cursor-pointer ${
                isBrightTheme
                  ? 'hover:bg-sky-100/80 text-slate-500 hover:text-blue-700'
                  : 'hover:bg-amber-100/70 text-[#8C5E4F] hover:text-[#7C2418]'
              }`}
              title={isSidebarOpen ? "साईडबार बंद करा (Close Sidebar)" : "साईडबार उघडा (Open Sidebar)"}
            >
              {isSidebarOpen ? <ChevronLeft size={16} /> : <Menu size={16} />}
            </button>

            {activeTab === 'dashboard' && (
              <div className="flex items-center space-x-1 truncate">
                <span className={`${isBrightTheme ? 'text-blue-600' : 'text-[#B45309]'} text-xs`}>👤</span>
                <span className={`font-bold truncate text-[11px] sm:text-xs ${isBrightTheme ? 'text-slate-900' : 'text-[#5A1A14]'}`}>
                  {user.username} <span className={`hidden sm:inline text-[10px] font-normal ${isBrightTheme ? 'text-slate-500' : 'text-[#8C5E4F]'}`}>({user.role})</span>
                </span>
              </div>
            )}

            <div className="hidden sm:flex items-center space-x-1 shrink-0">
              <span className={`${isBrightTheme ? 'text-blue-600' : 'text-[#B45309]'} text-xs`}>🏢</span>
              {(user.role === 'Admin' || user.role === 'SuperAdmin' || user.role === 'Super Admin' || user.role === 'SystemAdmin' || user.role === 'HeadOffice' || user.role === 'HO_Manager' || user.role === 'HO Manager' || user.role === 'Auditor' || user.role === 'GeneralManager' || user.role === 'CEO' || user.role === 'Chairman') && headerBranches.length > 0 ? (
                <select
                  value={user.branchID}
                  onChange={async (e) => {
                    const selectedId = parseInt(e.target.value);
                    const b = headerBranches.find((x: any) => x.branchID === selectedId);
                    if (b) {
                      const success = await switchBranch(b.branchID, b.branchName);
                      if (success) {
                        toast.success(`शाखा बदलली: ${b.branchName}`);
                      } else {
                        toast.error(`शाखा बदलता आली नाही.`);
                      }
                    }
                  }}
                  className={`text-[11px] font-bold border rounded px-1.5 py-0 outline-none cursor-pointer transition-colors h-6 ${
                    isBrightTheme
                      ? 'text-blue-800 border-sky-300/90 focus:border-blue-500 bg-sky-50/80 hover:bg-sky-100/80'
                      : 'text-[#7C2418] border-amber-300/80 focus:border-[#B44814] bg-amber-50/70 hover:bg-amber-100/70'
                  }`}
                >
                  {headerBranches.map((b: any) => (
                    <option key={b.branchID} value={b.branchID}>
                      {(b.branchType || '').toLowerCase() === 'headoffice' ? '👑 ' : '🏢 '}{b.branchName}
                    </option>
                  ))}
                </select>
              ) : (
                <span className={`font-bold px-1.5 py-0 rounded border text-[11px] flex items-center gap-1 shadow-2xs h-6 ${
                  isBrightTheme
                    ? 'text-blue-900 bg-sky-50/90 border-sky-200/90'
                    : 'text-[#5A1A14] bg-amber-50/80 border-amber-200/80'
                }`}>
                  <span>🔒</span> {user.branchName || 'Main Branch'}
                </span>
              )}
            </div>

            {activeTab === 'dashboard' && (
              <div className={`hidden md:flex items-center space-x-1 text-[11px] shrink-0 ${isBrightTheme ? 'text-slate-600' : 'text-[#6E493C]'}`}>
                <span className={isBrightTheme ? 'text-blue-600' : 'text-[#B45309]'}>📅</span>
                <span>FY: {user.financialYearCode}</span>
              </div>
            )}

            <div className={`${activeTab === 'dashboard' ? 'hidden lg:flex' : 'hidden md:flex'} items-center space-x-1 text-[11px] shrink-0`}>
              <span className={isBrightTheme ? 'text-blue-600' : 'text-[#B45309]'}>📆</span>
              <span className="text-emerald-700 font-bold">{formatHeaderBusinessDate(user.businessDate)}</span>
            </div>

            {activeTab === 'dashboard' && (
              <button 
                onClick={() => handleNavigate('system-update')}
                title={`सिस्टीम आवृत्ती v${systemVersion} (काय नवीन आहे ते पहा)`}
                className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gradient-to-r from-emerald-50 to-teal-50 hover:from-emerald-100 hover:to-teal-100 text-emerald-900 border border-emerald-300 font-mono font-black text-[10px] cursor-pointer shadow-2xs transition-all shrink-0"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>v{systemVersion}</span>
                <span className="text-[9px] bg-emerald-200 text-emerald-950 px-1 py-0.2 rounded font-sans font-bold">New</span>
              </button>
            )}
          </div>

          {/* Center Zone: Prestigious Centered Sanstha Name on Non-Dashboard Screens */}
          {activeTab !== 'dashboard' && headerSansthaName && (
            <div className="flex-1 flex items-center justify-center min-w-0 px-1 sm:px-2">
              <div
                title={headerSansthaName}
                className={`inline-flex items-center gap-2 pl-1.5 pr-3 h-7 rounded-full border max-w-full min-w-0 ${
                  isBrightTheme
                    ? 'border-sky-300/70 shadow-[0_2px_10px_rgba(37,99,235,0.12)]'
                    : 'border-[#D97706]/45 shadow-[0_2px_10px_rgba(124,36,24,0.10)]'
                }`}
                style={{
                  background: isBrightTheme
                    ? 'linear-gradient(90deg, #F0F9FF 0%, #FFFFFF 50%, #ECFDF5 100%)'
                    : 'linear-gradient(90deg, #FFFDF9 0%, #FFF6E8 50%, #FFFDF9 100%)',
                }}
              >
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-white shadow-xs shrink-0 border ${
                    isBrightTheme ? 'border-sky-200/70' : 'border-amber-200/60'
                  }`}
                  style={{
                    background: isBrightTheme
                      ? 'linear-gradient(135deg, #2563EB 0%, #0EA5E9 52%, #10B981 100%)'
                      : 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)',
                  }}
                >
                  <Landmark size={11} className="text-white" strokeWidth={2.4} />
                </span>
                <span className={`font-black text-[12.5px] sm:text-[13.5px] lg:text-[14px] tracking-wide truncate py-0.5 leading-[1.55] ${
                  isBrightTheme ? 'text-blue-950' : 'text-[#5A1A14]'
                }`}>
                  {headerSansthaName}
                </span>
                <Sparkles size={11} className={`${isBrightTheme ? 'text-cyan-500' : 'text-[#D97706]'} shrink-0 hidden sm:inline`} />
              </div>
            </div>
          )}
          
          {/* Right Zone: User Info (non-dashboard) + Notifications + Support + Logout */}
          <div className="flex items-center space-x-1.5 sm:space-x-2.5 shrink-0">
            {activeTab !== 'dashboard' && (
              <>
                <div className="hidden 2xl:flex items-center space-x-1 text-[11px] text-[#6E493C] shrink-0">
                  <span className="text-[#B45309]">📅</span>
                  <span>FY: {user.financialYearCode}</span>
                </div>
                <div className="hidden lg:flex items-center space-x-1 shrink-0" title={`${user.username} (${user.role})`}>
                  <span className="text-[#B45309] text-xs">👤</span>
                  <span className="font-bold text-[#5A1A14] text-[11px]">
                    {user.username}
                  </span>
                </div>
              </>
            )}
            <NotificationCenter onNavigate={handleNavigate} branchId={user?.branchID || 1} />
            <button
              onClick={() => toggleAppTheme(activeTheme)}
              className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors border h-6 flex items-center justify-center shrink-0 gap-1 shadow-2xs cursor-pointer ${
                isBrightTheme
                  ? 'bg-sky-50 text-blue-800 hover:bg-sky-100 border-sky-300'
                  : 'bg-amber-50 text-[#7C2418] hover:bg-amber-100 border-amber-300'
              }`}
              title={isBrightTheme ? 'पेस्टल मरून थीम सुरू करा (Switch to Pastel Maroon)' : 'ब्राईट कलर शेड थीम सुरू करा (Switch to Bright Prism)'}
            >
              <Palette size={12} className={isBrightTheme ? 'text-blue-600 shrink-0' : 'text-[#B44814] shrink-0'} />
              <span className="hidden xl:inline">{isBrightTheme ? 'ब्राईट थीम' : 'थीम'}</span>
            </button>
            <button
              onClick={() => setShowBiometricModal(true)}
              className="px-2 py-0.5 bg-amber-50 text-[#7C2418] rounded text-[11px] font-bold hover:bg-amber-100 transition-colors border border-amber-300 h-6 flex items-center justify-center shrink-0 gap-1 shadow-2xs cursor-pointer"
              title="फिंगरप्रिंट लॉगिन सेटअप (Passkey / Fingerprint Setup)"
            >
              <Fingerprint size={12} className="text-[#B44814] shrink-0" />
              <span className="hidden xl:inline">फिंगरप्रिंट</span>
            </button>
            <button
              onClick={() => setShowSupportModal(true)}
              className="px-2 sm:px-2.5 py-0.5 bg-amber-50 text-[#9A3412] rounded text-[11px] font-bold hover:bg-amber-100 transition-colors border border-amber-300 h-6 flex items-center justify-center shrink-0 gap-1 shadow-2xs cursor-pointer"
              title="सपोर्ट / तक्रार नोंदणी (Helpdesk and Support Center)"
            >
              <Headset size={12} className="text-[#D97706] shrink-0" />
              <span className="hidden sm:inline">सपोर्ट / तक्रार</span>
            </button>
            <button 
              onClick={logout}
              className="px-2 sm:px-2.5 py-0.5 bg-rose-50 text-rose-700 rounded text-[11px] font-bold hover:bg-rose-100 hover:text-rose-800 transition-colors border border-rose-200 h-6 flex items-center justify-center shrink-0 gap-1 shadow-2xs cursor-pointer"
              title="लॉगआउट (Logout)"
            >
              <LogOut size={13} className="shrink-0" />
              <span>Logout</span>
            </button>
          </div>
        </header>
        )}

        <div className="relative flex-1 flex flex-col overflow-hidden">
          <CbsGlobalLoadingOverlay navPulseKey={`${activeTab}-${navKey}`} />
          <div key={`${activeTab}-${lastMemberId || 'clean'}-${navKey}-${user?.branchID || 0}`} className="flex-1 w-full overflow-y-auto">
          {/* Quick return to Khatedar 360 Sticky Banner */}
          {!isStandaloneReport && activeTab !== 'member-360' && activeTab !== 'customer-360' && activeTab !== 'khatedar-360' && Boolean(new URLSearchParams(window.location.search).get('customerId') || new URLSearchParams(window.location.search).get('memberId') || lastMemberId) && (
            <div
              className="text-white px-3.5 py-1.5 flex items-center justify-between shadow-xs border-b border-amber-300/40 font-sans shrink-0 sticky top-0 z-30 animate-in fade-in duration-200"
              style={{ background: 'linear-gradient(90deg, #7C2418 0%, #B44814 55%, #D97706 100%)' }}
            >
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-amber-300 animate-ping"></span>
                <span className="text-xs font-bold tracking-wide">
                  खातेदार ३६०° वरून उघडलेला फॉर्म (Navigated from Khatedar 360°)
                </span>
              </div>
              <button
                onClick={() => {
                  const params = new URLSearchParams(window.location.search);
                  const cId = params.get('customerId') || params.get('memberId') || sessionStorage.getItem('last_khatedar360_customer_id') || lastMemberId;
                  handleNavigate('member-360', cId ? { customerId: cId } : undefined);
                }}
                className="px-3 py-1 bg-white text-[#7C2418] hover:bg-amber-50 font-extrabold text-xs rounded shadow-xs transition-all flex items-center gap-1.5 cursor-pointer border border-amber-200/60"
              >
                <ArrowLeft size={14} />
                <span>खातेदार ३६०° वर परत जा (Back to Khatedar 360°)</span>
              </button>
            </div>
          )}

          <React.Suspense fallback={<CbsLoader variant="workspace" />}>
          {activeTab === 'dashboard' && <Dashboard onNavigate={handleNavigate} />}
          {activeTab === 'todays-tasks' && <TodaysTasksDashboard onNavigate={handleNavigate} showLoginModal={false} onClose={() => handleNavigate('dashboard')} />}
          {(activeTab === 'member-360' || activeTab === 'customer-360' || activeTab === 'khatedar-360') && <Member360Dashboard onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
          {activeTab === 'committee' && <CommitteeMaster onClose={() => handleNavigate('dashboard')} />}
          {activeTab === 'audit-compliance' && (
            <CoOpAuditComplianceMaster
              initialReportType={
                new URLSearchParams(window.location.search).get('reportType') === 'cd-ratio'
                  ? 'cd-ratio'
                  : 'swanidhi'
              }
              onClose={() => handleNavigate('reports')}
            />
          )}
        
        {/* Vouchers & Accounting */}
        {activeTab === 'vouchers' && <VoucherDashboard onNavigate={handleNavigate} />}
        {activeTab === 'voucher' && <VoucherMaster key={`voucher-${navKey}`} onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'voucher-posting' || activeTab === 'voucher-approval') && <VoucherPosting onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}

        {/* Cash Management & Cashier Window */}
        {(activeTab === 'cashier-dashboard' || activeTab === 'cash-management') && <CashierDashboard onNavigate={handleNavigate} />}
        {activeTab === 'cash-allocation' && <CashAllocation onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'cash-denomination' && <CashDenominationEntry onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        
        {/* Customer & Member Module */}
        {activeTab === 'customers' && <CustomerMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'customer-bulk' && <CustomerBulkEntry onBack={() => handleNavigate('customers')} onNavigateToCustomers={() => handleNavigate('customers')} onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'customer-opening' || activeTab === 'customer-ob') && (
          showOpeningBalanceInSidebar && (user?.role || '').trim().toLowerCase() !== 'auditor' ? (
            <OpeningBalanceDashboard defaultSub="customer-ob" onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />
          ) : (
            <div className="p-6 max-w-xl mx-auto mt-10 bg-amber-50 border border-amber-300 rounded-lg text-center text-[#5A1A14] space-y-3 shadow-sm">
              <div className="font-black text-base">सुरुवातीची शिल्लक विभाग लपवलेला आहे</div>
              <p className="text-xs text-[#6E493C]">सुरुवातीची शिल्लक (Opening Balances) विभाग सध्या अ‍ॅडमिनकडून लपवलेला आहे किंवा या रोलसाठी प्रवेश मर्यादित आहे.</p>
              <button type="button" onClick={() => handleNavigate('dashboard')} className="px-4 py-1.5 rounded bg-[#7C2418] text-white text-xs font-bold cursor-pointer">डॅशबोर्डवर परत जा</button>
            </div>
          )
        )}
        {activeTab === 'shares' && <SharesDashboard onNavigate={handleNavigate} />}
        {activeTab === 'members' && <MemberMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'member-opening' && <MemberOpeningBalance onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'member-closure' && <MemberClosure onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'share-master' && <ShareMaster initialMemberId={lastMemberId} onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'share-transfer' && <ShareTransferMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'share-withdrawal' && <ShareWithdrawal onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}

        {/* Loan */}
        {activeTab === 'loan' && <LoanDashboard onNavigate={handleNavigate} />}
        {activeTab === 'loan-process' && <LoanProcessMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'employee-bank' && <EmployeeBankDetails onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'employer-master' && <EmployerMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'demand-notice' && <EmployeeDemandForm onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'demand-recovery' && <DemandRecoveryMaster initialNoticeId={selectedDemandNoticeId} onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'demand-settings' && (
          hasPermission(user?.role, 'Settings', 'View') ? (
            <DemandSettingsMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />
          ) : (
            <div className="p-6 max-w-xl mx-auto mt-8 bg-red-50 border border-red-300 rounded text-center text-red-900 space-y-2">
              <div className="font-bold text-base">प्रवेश नाकारला (Access Denied — 403)</div>
              <p className="text-xs">संस्थेचे डिमांड सेटिंग्ज पाहण्याची किंवा बदलण्याची परवानगी फक्त Head Office / Admin यांना आहे.</p>
              <button
                type="button"
                onClick={() => handleNavigate('demand-notice')}
                className="px-3 py-1.5 rounded bg-primary text-white text-xs font-bold cursor-pointer"
              >
                डिमांड फॉर्मवर परत जा
              </button>
            </div>
          )
        )}
        {activeTab === 'loan-collection' && <LoanCollectionMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'loan-interest-posting' && <LoanInterestPostingMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'loan-bulk-charges' && <LoanBulkChargesMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'loan-documents' && <LoanDocumentsUpload onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'bank-borrowing' || activeTab === 'borrowing-dashboard') && <BorrowingDashboard key={`brw-dash-${navKey}`} onNavigate={handleNavigate} />}
        {activeTab === 'borrowing-account' && <BorrowingAccountOpening key={`brw-acc-${navKey}`} onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'borrowing-disbursement' && <BorrowingDisbursementMaster key={`brw-disb-${navKey}`} onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'borrowing-repayment' && <BorrowingRepaymentMaster key={`brw-repay-${navKey}`} onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'borrowing-custody' && <BorrowingGoldUnpledgeMaster key={`brw-cust-${navKey}`} onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'borrowing-reports' && <BorrowingReports key={`brw-rep-${navKey}`} onNavigate={handleNavigate} onClose={() => handleNavigate('reports')} />}
        {(activeTab === 'loan-ob' || activeTab === 'loan-opening') && (
          showOpeningBalanceInSidebar && (user?.role || '').trim().toLowerCase() !== 'auditor' ? (
            <OpeningBalanceDashboard defaultSub="loan-ob" onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />
          ) : (
            <div className="p-6 max-w-xl mx-auto mt-10 bg-amber-50 border border-amber-300 rounded-lg text-center text-[#5A1A14] space-y-3 shadow-sm">
              <div className="font-black text-base">सुरुवातीची शिल्लक विभाग लपवलेला आहे</div>
              <p className="text-xs text-[#6E493C]">सुरुवातीची शिल्लक (Opening Balances) विभाग सध्या अ‍ॅडमिनकडून लपवलेला आहे.</p>
              <button type="button" onClick={() => handleNavigate('dashboard')} className="px-4 py-1.5 rounded bg-[#7C2418] text-white text-xs font-bold cursor-pointer">डॅशबोर्डवर परत जा</button>
            </div>
          )
        )}

        {/* Day End / EOD Module Screens */}
        {(activeTab === 'day-end' || activeTab === 'eod-dashboard') && <DayEndDashboard onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}

        {/* NPA Module Screens */}
        {activeTab === 'npa-dashboard' && <NpaDashboard onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'npa-config' && <NpaConfigMaster onBack={() => handleNavigate('npa-dashboard')} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'npa-statement' && <NpaStatementReport onBack={() => handleNavigate('npa-dashboard')} onClose={() => handleNavigate('reports')} />}
        {activeTab === 'collateral-compliance' && <CollateralComplianceTracker onBack={() => handleNavigate('npa-dashboard')} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'npa-defaulters' && <NpaDefaultersList onBack={() => handleNavigate('npa-dashboard')} onClose={() => handleNavigate('dashboard')} />}
        
        {/* Saving Module */}
        {activeTab === 'saving' && <SavingDashboard onNavigate={handleNavigate} />}
        {activeTab === 'saving-account' && <SavingAccountMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'saving-transaction' && <SavingTransactionEntry onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'saving-bulk-transfer' && <SavingBulkTransferMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'saving-setting' && <SavingInterestSettingMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'saving-posting' && <SavingInterestPostingMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'saving-closing' && <SavingAccountClosingMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'saving-passbook' && <SavingPassbookMaster onClose={() => handleNavigate('reports')} />}

        {/* Fixed Deposit Module */}
        {activeTab === 'fd' && <FdRdDashboard onNavigate={handleNavigate} />}
        {activeTab === 'fd-scheme' && <SettingsDashboard defaultCategory="schemes" defaultSub="fd-scheme-sub" onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'fd-migrate' && (
          showOpeningBalanceInSidebar && (user?.role || '').trim().toLowerCase() !== 'auditor' ? (
            <OpeningBalanceDashboard defaultSub="fd-ob" onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />
          ) : (
            <div className="p-6 max-w-xl mx-auto mt-10 bg-amber-50 border border-amber-300 rounded-lg text-center text-[#5A1A14] space-y-3 shadow-sm">
              <div className="font-black text-base">सुरुवातीची शिल्लक विभाग लपवलेला आहे</div>
              <p className="text-xs text-[#6E493C]">सुरुवातीची शिल्लक (Opening Balances) विभाग सध्या अ‍ॅडमिनकडून लपवलेला आहे.</p>
              <button type="button" onClick={() => handleNavigate('dashboard')} className="px-4 py-1.5 rounded bg-[#7C2418] text-white text-xs font-bold cursor-pointer">डॅशबोर्डवर परत जा</button>
            </div>
          )
        )}
        {activeTab === 'fd-account' && <FdAccountOpening onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'fd-withdrawal' && <FdWithdrawalMaturity onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'fd-accrual' && <FdAccrualPosting onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'fd-mis-payout' && <FdMisInterestPayout onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'fd-reports' || activeTab.startsWith('fd-reports&')) && <FdReports onNavigate={handleNavigate} onClose={() => handleNavigate('reports')} />}
        {activeTab === 'fd-customer-summary' && <FdCustomerSummaryReport onNavigate={handleNavigate} onClose={() => handleNavigate('reports')} />}

        {/* Pigmy Deposit Module */}
        {activeTab === 'pigmy' && <PigmyDashboard onNavigate={handleNavigate} />}
        {activeTab === 'pigmy-scheme' && <PigmySchemeMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'pigmy-agent' && <PigmyAgentMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'pigmy-account' && <PigmyAccountOpening onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'pigmy-collection' || activeTab === 'pigmy-collect') && <PigmyCollectionMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'pigmy-daybook' && <AgentDayBookMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'pigmy-commission' && <AgentCommissionMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'pigmy-interest' && <PigmyInterestPosting onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'pigmy-closure' && <PigmyClosureMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab.startsWith('pigmy-reports') && <PigmyReports onClose={() => handleNavigate('reports')} />}
        {activeTab === 'pigmy-khatavani-report' && <PigmyKhatavaniReport onClose={() => handleNavigate('reports')} />}

        {/* Recurring Deposit Module */}
        {(activeTab === 'rd' || activeTab === 'rd-dashboard') && <RdDashboard onNavigate={handleNavigate} />}
        {activeTab === 'rd-scheme' && <SettingsDashboard defaultCategory="schemes" defaultSub="rd-scheme-sub" onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'rd-migrate' && (
          showOpeningBalanceInSidebar && (user?.role || '').trim().toLowerCase() !== 'auditor' ? (
            <OpeningBalanceDashboard defaultSub="rd-ob" onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />
          ) : (
            <div className="p-6 max-w-xl mx-auto mt-10 bg-amber-50 border border-amber-300 rounded-lg text-center text-[#5A1A14] space-y-3 shadow-sm">
              <div className="font-black text-base">सुरुवातीची शिल्लक विभाग लपवलेला आहे</div>
              <p className="text-xs text-[#6E493C]">सुरुवातीची शिल्लक (Opening Balances) विभाग सध्या अ‍ॅडमिनकडून लपवलेला आहे.</p>
              <button type="button" onClick={() => handleNavigate('dashboard')} className="px-4 py-1.5 rounded bg-[#7C2418] text-white text-xs font-bold cursor-pointer">डॅशबोर्डवर परत जा</button>
            </div>
          )
        )}
        {activeTab === 'rd-account' && <RdAccountOpening onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'rd-collect' || activeTab === 'rd-collection') && <RdInstallmentCollection onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'rd-withdrawal' && <RdWithdrawalMaturity onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'rd-accrual' && <RdAccrualPosting onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'rd-reports' || activeTab.startsWith('rd-reports&')) && <RdReports onClose={() => handleNavigate('reports')} />}
        {activeTab === 'rd-khatavani-report' && <RdKhatavaniReport onClose={() => handleNavigate('reports')} />}

        {/* Investment Module */}
        {(activeTab === 'investment' || activeTab === 'inv-institution') && <InvestmentInstitutionMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'inv-scheme' && <SettingsDashboard defaultCategory="schemes" defaultSub="inv-scheme-sub" onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'inv-account' && <InvestmentAccountOpening onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'inv-claim' && <InvestmentMaturityClaim onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'inv-accrual' && <InvestmentInterestAccrualPosting onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'inv-reports' || activeTab.startsWith('inv-reports&')) && <InvestmentReports onClose={() => handleNavigate('reports')} />}

        {/* Asset Management Module */}
        {(activeTab === 'assets' || activeTab === 'asset-category') && <AssetCategoryMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'asset-master' && <AssetMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'asset-purchase' && <AssetPurchaseForm onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'asset-reports' || activeTab.startsWith('asset-reports&')) && <AssetReports onClose={() => handleNavigate('reports')} />}
        {(activeTab === 'deadstock-ob' || activeTab === 'deadstock-opening') && (
          showOpeningBalanceInSidebar && (user?.role || '').trim().toLowerCase() !== 'auditor' ? (
            <OpeningBalanceDashboard defaultSub="deadstock-ob" onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />
          ) : (
            <div className="p-6 max-w-xl mx-auto mt-10 bg-amber-50 border border-amber-300 rounded-lg text-center text-[#5A1A14] space-y-3 shadow-sm">
              <div className="font-black text-base">सुरुवातीची शिल्लक विभाग लपवलेला आहे</div>
              <p className="text-xs text-[#6E493C]">सुरुवातीची शिल्लक (Opening Balances) विभाग सध्या अ‍ॅडमिनकडून लपवलेला आहे.</p>
              <button type="button" onClick={() => handleNavigate('dashboard')} className="px-4 py-1.5 rounded bg-[#7C2418] text-white text-xs font-bold cursor-pointer">डॅशबोर्डवर परत जा</button>
            </div>
          )
        )}
        
        {/* Locker Management Module Views */}
        {(activeTab === 'locker' || activeTab === 'locker-dashboard') && <LockerDashboard onNavigate={handleNavigate} />}
        {activeTab === 'locker-types' && <LockerTypeMaster onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'locker-master' && <LockerMaster onNavigateToAllotment={(lid) => handleNavigate('locker-allotment', { lockerId: lid })} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'locker-allotment' && <LockerAllotmentMaster onNavigate={handleNavigate} initialLockerId={Number(new URLSearchParams(window.location.search).get('lockerId')) || undefined} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'locker-visit-register' && <LockerVisitRegister onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'locker-rent-renewal' && <LockerRentRenewal onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'locker-surrender' && <LockerSurrenderMaster onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'locker-reports' || activeTab.startsWith('locker-reports&')) && <LockerReports onClose={() => handleNavigate('reports')} />}

        {/* Legal Recovery (Sec 101 / 91) Module */}
        {activeTab === 'sec101-reports' && <Sec101LegalReports onNavigate={handleNavigate} onClose={() => handleNavigate('reports')} />}
        {(activeTab === 'legal-recovery' || (activeTab.startsWith('sec101-') && activeTab !== 'sec101-reports')) && (
          <LegalRecoveryDashboard
            onClose={() => handleNavigate('dashboard')}
            initialSubTab={
              activeTab === 'sec101-tracker' ? 'tracker' :
              activeTab === 'sec101-notices' ? 'notices' :
              activeTab === 'sec101-filing' ? 'filing' :
              activeTab === 'sec101-hearings' ? 'hearings' :
              activeTab === 'sec101-executions' ? 'executions' :
              activeTab === 'sec101-mapping' ? 'mapping' :
              'overview'
            }
          />
        )}

        {/* Reports */}
        {activeTab === 'reports' && <ReportDashboard setActiveTab={handleNavigate} />}
        {activeTab === 'trial-balance' && <TrialBalance onClose={() => handleNavigate('reports')} />}
        {activeTab === 'trial-balance-namuna-n' && <TrialBalanceNamunaN onClose={() => handleNavigate('reports')} />}
        {activeTab === 'cash-book' && <CashBookReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'daybook' && <Daybook onClose={() => handleNavigate('reports')} />}
        {activeTab === 'daybook-pdf-sample' && <Daybook onClose={() => handleNavigate('reports')} />}
        {activeTab === 'draft-daybook' && <Daybook initialVoucherStatus="pending" onClose={() => handleNavigate('reports')} />}
        {activeTab === 'legacy-daybook' && <LegacyDaybook onClose={() => handleNavigate('reports')} />}
        {activeTab === 'daybook-summary' && <DaybookSummary onClose={() => handleNavigate('reports')} />}
        {activeTab === 'profit-loss' && <ProfitAndLoss onClose={() => handleNavigate('reports')} />}
        {activeTab === 'balance-sheet' && <BalanceSheet onClose={() => handleNavigate('reports')} />}
        {activeTab === 'balance-sheet-form-n' && <BalanceSheetFormN onClose={() => handleNavigate('reports')} />}
        {activeTab === 'ibt-reconciliation-report' && <IbtReconciliationReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'branch-comparative-mis-report' && <BranchComparativeMisReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'swanidhi-report' && <SwanidhiReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'regulatory-mis-report' && <RegulatoryMisReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'crr-report' && <CrrReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'general-ledger' && <GeneralLedger onClose={() => handleNavigate('reports')} />}
        {activeTab === 'voucher-batch-print' && <VoucherBatchPrint onClose={() => handleNavigate('reports')} />}
        {activeTab === 'member-balance-report' && <MemberBalanceReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'share-certificate-report' && <ShareCertificateReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'loan-disbursement-register' && <LoanDisbursementRegister onClose={() => handleNavigate('reports')} />}
        {activeTab === 'loan-collection-register' && <LoanCollectionRegister onClose={() => handleNavigate('reports')} />}
        {activeTab === 'loan-ledger-report' && <LoanLedgerReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'loan-outstanding-report' && <LoanOutstandingReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'closed-loan-report' && <ClosedLoanAccountsReport onClose={() => handleNavigate('reports')} />}
        {(activeTab === 'loan-overdue-report' || activeTab === 'loan-overdue-recovery') && <LoanOverdueReport onNavigate={handleNavigate} onClose={() => handleNavigate('reports')} />}
        {activeTab === 'loan-recovery-notice-report' && <LoanRecoveryNoticeReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'interest-waiver-register' && <InterestWaiverRegister onClose={() => handleNavigate('reports')} />}
        {activeTab === 'guarantor-loan-report' && <GuarantorReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'customer-list-report' && <CustomerListReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'customer-opening-balance-report' && <CustomerOpeningBalanceReport onClose={() => handleNavigate('reports')} />}
        {(activeTab === 'member-list-report' || activeTab === 'j-namuna-report') && <MemberListReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'aadhaar-list' && <AadhaarCardYadiReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'sabhasad-labhansh-report' && <SabhasadLabhanshReport onNavigate={handleNavigate} onClose={() => handleNavigate('reports')} />}
        {activeTab === 'sabhasad-labhansh-khatavani-report' && <SabhasadLabhanshKhatavaniReport onNavigate={handleNavigate} onClose={() => handleNavigate('reports')} />}
        {activeTab === 'shares-khatavani-report' && <SharesKhatavaniReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'cbs-sample-report' && <CbsSampleReport />}
        {activeTab === 'i-namuna-report' && <INamunaReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'voter-list-report' && <VoterListReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'saving-account-list-report' && <SavingAccountListReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'saving-khatavani-report' && <SavingKhatavaniReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'npa-register' && <NpaRegister onNavigate={handleNavigate} onClose={() => handleNavigate('reports')} />}
        {activeTab === 'gold-jewelry-report' && <GoldJewelryReport onNavigate={handleNavigate} onClose={() => handleNavigate('reports')} />}
        {activeTab === 'gold-pledge-receipt-report' && <GoldJewelryReport onNavigate={handleNavigate} receiptCertificateMode onClose={() => handleNavigate('reports')} />}
        {activeTab === 'loan-rate' && <LoanRateMaster isReportOnly={true} onClose={() => handleNavigate('reports')} />}
        {activeTab === 'audit-logs' && <AuditLogReport onClose={() => handleNavigate('reports')} />}
        {activeTab === 'opening-balance-report-view' && (
          <OpeningBalanceReportsMaster onClose={() => handleNavigate('opening-balance')} />
        )}
        {activeTab === 'report-builder' && (
          <ReportBuilderStudio
            initialTemplateId={
              Number(new URLSearchParams(window.location.search).get('templateId')) || null
            }
            onOpenRunner={(tplId) => {
              const url = `/?tab=custom-report-runner&templateId=${tplId}&standalone=1`;
              const win = openAuthenticatedChildTab(url);
              if (!win) handleNavigate('custom-report-runner', { templateId: String(tplId) });
            }}
            onClose={() => handleNavigate('reports')}
          />
        )}
        {activeTab === 'custom-report-runner' && (
          <CustomReportRunner
            templateId={
              Number(new URLSearchParams(window.location.search).get('templateId')) || null
            }
            onEdit={(tplId) => handleNavigate('report-builder', { templateId: String(tplId) })}
            onClose={() => handleNavigate('reports')}
          />
        )}

        {/* Utilities */}
        {activeTab === 'interest-calculator' && <InterestCalculator onClose={() => handleNavigate('dashboard')} />}

        {/* Standalone Opening Balances Workspace (Admin Show/Hide Controlled) */}
        {activeTab === 'opening-balance' && (
          showOpeningBalanceInSidebar && (user?.role || '').trim().toLowerCase() !== 'auditor' ? (
            <OpeningBalanceDashboard defaultSub={new URLSearchParams(window.location.search).get('sub') || undefined} onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />
          ) : (
            <div className="p-6 max-w-xl mx-auto mt-10 bg-amber-50 border border-amber-300 rounded-lg text-center text-[#5A1A14] space-y-3 shadow-sm">
              <div className="font-black text-base">सुरुवातीची शिल्लक (Opening Balances) विभाग लपवलेला आहे</div>
              <p className="text-xs text-[#6E493C] leading-relaxed">
                {(user?.role || '').trim().toLowerCase() === 'auditor'
                  ? 'Auditor (Read-Only) रोलसाठी आरंभिक शिल्लक डेटा एन्ट्री विभाग बंद ठेवला आहे.'
                  : "हा विभाग सध्या अ‍ॅडमिनकडून लपवलेला आहे. पुन्हा सुरू करण्यासाठी अ‍ॅडमिन लॉगिनमधून 'सिस्टीम सेटिंग्ज → प्रशासन → सुरुवातीची शिल्लक मेनू नियंत्रण' मधून Show करा."}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button type="button" onClick={() => handleNavigate('dashboard')} className="px-4 py-1.5 rounded bg-[#7C2418] text-white text-xs font-bold cursor-pointer">
                  डॅशबोर्डवर परत जा
                </button>
                {hasPermission(user?.role, 'Settings', 'View') && (user?.role || '').trim().toLowerCase() !== 'auditor' && (
                  <button
                    type="button"
                    onClick={() => handleNavigate('settings', { category: 'admin', sub: 'ob-sidebar-control' })}
                    className="px-4 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    सेटिंग्जमधून सुरू करा
                  </button>
                )}
              </div>
            </div>
          )
        )}

        {/* Settings */}
        {activeTab === 'settings' && <SettingsDashboard onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'system-update' && <SettingsDashboard defaultCategory="admin" defaultSub="system-update" onClose={() => handleNavigate('dashboard')} />}
        {(activeTab === 'branch-ledger-opening' || activeTab === 'branch-ledger-ob') && (
          showOpeningBalanceInSidebar && (user?.role || '').trim().toLowerCase() !== 'auditor' ? (
            <OpeningBalanceDashboard defaultSub="branch-ledger-ob" onNavigate={handleNavigate} onClose={() => handleNavigate('dashboard')} />
          ) : (
            <div className="p-6 max-w-xl mx-auto mt-10 bg-amber-50 border border-amber-300 rounded-lg text-center text-[#5A1A14] space-y-3 shadow-sm">
              <div className="font-black text-base">सुरुवातीची शिल्लक विभाग लपवलेला आहे</div>
              <p className="text-xs text-[#6E493C]">सुरुवातीची शिल्लक (Opening Balances) विभाग सध्या अ‍ॅडमिनकडून लपवलेला आहे.</p>
              <button type="button" onClick={() => handleNavigate('dashboard')} className="px-4 py-1.5 rounded bg-[#7C2418] text-white text-xs font-bold cursor-pointer">डॅशबोर्डवर परत जा</button>
            </div>
          )
        )}
        {activeTab === 'branch-master' && <SettingsDashboard defaultCategory="general" defaultSub="branch" onClose={() => handleNavigate('dashboard')} />}
        {activeTab === 'users' && <UserMaster onClose={() => handleNavigate('dashboard')} />}
        </React.Suspense>

          </div>
        </div>
      </main>
    </div>
  );
}

export default App;
