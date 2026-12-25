import React, { useState, useEffect } from 'react';
import { Lock, Unlock, Building2, ShieldCheck } from 'lucide-react';
import CbsLoader from './common/CbsLoader';
import { useAuth } from '../context/AuthContext';
import { isHeadOfficeUser } from '../utils/branchAccess';
import { useOpeningBalanceLock } from '../hooks/useOpeningBalanceLock';
import CbsFormCloseButton from './common/CbsFormCloseButton';

const SavingOpeningBalance = React.lazy(() => import('./SavingOpeningBalance'));
const FdOpeningBalanceMigration = React.lazy(() => import('./FdOpeningBalanceMigration'));
const RdOpeningBalanceMigration = React.lazy(() => import('./RdOpeningBalanceMigration'));
const PigmyOpeningBalance = React.lazy(() => import('./PigmyOpeningBalance'));
const InvestmentOpeningBalance = React.lazy(() => import('./InvestmentOpeningBalance'));
const LoanOpeningBalanceMaster = React.lazy(() => import('./LoanOpeningBalanceMaster'));
const ShareOpeningBalance = React.lazy(() => import('./ShareOpeningBalance'));
const ShareOpeningBalanceBulk = React.lazy(() => import('./ShareOpeningBalanceBulk'));
const LedgerOpeningBalance = React.lazy(() => import('./LedgerOpeningBalance'));
const CustomerOpeningBalance = React.lazy(() => import('./CustomerOpeningBalance'));
const BranchLedgerOpeningMaster = React.lazy(() => import('./BranchLedgerOpeningMaster'));
const OpeningBalanceReportsMaster = React.lazy(() => import('./OpeningBalanceReportsMaster'));
const DeadstockOpeningBalance = React.lazy(() => import('./DeadstockOpeningBalance'));

interface OpeningBalanceDashboardProps {
  defaultSub?: string;
  onNavigate?: (tab: string, params?: any) => void;
  onClose?: () => void;
}

const GLOBAL_ONLY_TABS = new Set(['cash-ob', 'bank-ob', 'ledger-ob']);

const OpeningBalanceDashboard: React.FC<OpeningBalanceDashboardProps> = ({ defaultSub, onClose }) => {
  const { user } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const obLock = useOpeningBalanceLock();

  const resolveInitialSub = (raw?: string | null): string => {
    const candidate = (raw || '').trim();
    if (!candidate) return 'opening-balance-reports';
    if (candidate === 'customer-opening') return 'customer-ob';
    if (candidate === 'fd-migrate') return 'fd-ob';
    if (candidate === 'branch-ledger-opening') return 'branch-ledger-ob';
    if (candidate === 'deadstock-opening') return 'deadstock-ob';
    if (candidate === 'loan-opening') return 'loan-ob';
    if (!isHOUser && GLOBAL_ONLY_TABS.has(candidate)) return 'branch-ledger-ob';
    return candidate;
  };

  const [activeSubTab, setActiveSubTab] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return resolveInitialSub(defaultSub || params.get('sub'));
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const next = defaultSub || params.get('sub');
    if (next) {
      setActiveSubTab(resolveInitialSub(next));
    } else if (!isHOUser && GLOBAL_ONLY_TABS.has(activeSubTab)) {
      setActiveSubTab('branch-ledger-ob');
    }
  }, [defaultSub, isHOUser]);

  const subTabs: { id: string; label: string; icon: string; hoOnly?: boolean }[] = [
    { id: 'opening-balance-reports', label: 'आरंभिक शिल्लक अहवाल (Opening Balance Reports)', icon: '📊' },
    { id: 'branch-ledger-ob', label: 'शाखानिहाय लेजर शिल्लक (Branch-wise Ledger OB)', icon: '🏢' },
    { id: 'customer-ob', label: 'खातेदार शिल्लक (Customer OB)', icon: '👥' },
    { id: 'saving-ob', label: 'बचत खाते शिल्लक (Saving OB)', icon: '💰' },
    { id: 'fd-ob', label: 'मुदत ठेव सुरुवातीची शिल्लक (FD OB)', icon: '🏛️' },
    { id: 'rd-ob', label: 'आवर्ती ठेव शिल्लक (RD OB)', icon: '💳' },
    { id: 'pigmy-ob', label: 'पिग्मी शिल्लक (Pigmy OB)', icon: '🐖' },
    { id: 'inv-ob', label: 'गुंतवणूक शिल्लक (Investment OB)', icon: '📈' },
    { id: 'loan-ob', label: 'कर्ज बाकी शिल्लक (Loan OB)', icon: '📉' },
    { id: 'share-ob', label: 'शेअर शिल्लक (Share OB)', icon: '🤝' },
    { id: 'share-bulk-ob', label: 'शेअर बल्क ग्रिड (Share Bulk Grid)', icon: '🧾' },
    { id: 'deadstock-ob', label: 'डेडस्टॉक शिल्लक (Deadstock OB)', icon: '📦' },
    { id: 'cash-ob', label: 'रोख शिल्लक — ग्लोबल (Cash OB)', icon: '💵', hoOnly: true },
    { id: 'bank-ob', label: 'बँक शिल्लक — ग्लोबल (Bank OB)', icon: '🏦', hoOnly: true },
    { id: 'ledger-ob', label: 'इतर खाते शिल्लक — ग्लोबल (Ledger OB)', icon: '📖', hoOnly: true },
  ];

  const visibleSubTabs = subTabs.filter((t) => !t.hoOnly || isHOUser);

  const renderComponent = () => {
    switch (activeSubTab) {
      case 'opening-balance-reports': return <OpeningBalanceReportsMaster />;
      case 'branch-ledger-ob': return <BranchLedgerOpeningMaster />;
      case 'customer-ob':
      case 'customer-opening': return <CustomerOpeningBalance />;
      case 'saving-ob': return <SavingOpeningBalance />;
      case 'fd-migrate':
      case 'fd-ob': return <FdOpeningBalanceMigration />;
      case 'rd-ob': return <RdOpeningBalanceMigration />;
      case 'pigmy-ob': return <PigmyOpeningBalance />;
      case 'inv-ob': return <InvestmentOpeningBalance />;
      case 'loan-ob': return <LoanOpeningBalanceMaster />;
      case 'share-ob': return <ShareOpeningBalance onSwitchToBulk={() => setActiveSubTab('share-bulk-ob')} />;
      case 'share-bulk-ob': return <ShareOpeningBalanceBulk onSwitchToSingle={() => setActiveSubTab('share-ob')} />;
      case 'deadstock-ob': return <DeadstockOpeningBalance />;
      case 'cash-ob': return isHOUser ? <LedgerOpeningBalance defaultFilter="Cash" /> : <BranchLedgerOpeningMaster />;
      case 'bank-ob': return isHOUser ? <LedgerOpeningBalance defaultFilter="Bank" /> : <BranchLedgerOpeningMaster />;
      case 'ledger-ob': return isHOUser ? <LedgerOpeningBalance defaultFilter="All" /> : <BranchLedgerOpeningMaster />;
      default: return <OpeningBalanceReportsMaster />;
    }
  };

  return (
    <div className="flex flex-col min-h-[calc(100vh-75px)] cbs-page-canvas p-2 text-[11px] font-sans">
      {/* Compact Top Ribbon */}
      <div className="bg-[#FFFBF7]/95 px-3 py-2 rounded-lg shadow-xs border border-amber-200/80 mb-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-md bg-gradient-to-br from-[#7C2418] via-[#B44814] to-[#D97706] text-white flex items-center justify-center font-black text-sm shadow-xs shrink-0">
            ⚖️
          </div>
          <div className="min-w-0">
            <h1 className="text-xs sm:text-sm font-black text-[#4A1410] leading-tight truncate">
              सुरुवातीची शिल्लक (Opening Balances Workspace)
            </h1>
            <p className="text-[10px] text-[#6E493C] font-medium leading-tight truncate">
              {isHOUser
                ? 'मुख्य कार्यालय (HO/Admin) अधिकार: सर्व शाखांची आरंभिक शिल्लक पाहता व नोंदवता येईल.'
                : 'शाखा मर्यादा सक्रिय: तुम्ही फक्त स्वतःच्याच शाखेची आरंभिक शिल्लक नोंदवू व बदलू शकता.'}
            </p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-1.5 shrink-0">
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
            isHOUser
              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
              : 'bg-amber-50 text-[#7C2418] border-amber-300'
          }`}>
            {isHOUser ? <ShieldCheck size={12} /> : <Building2 size={12} />}
            <span>{user?.branchName || 'शाखा'}{!isHOUser ? ' (फक्त ही शाखा)' : ' (सर्व शाखा)'}</span>
          </span>

          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
            obLock.isLocked
              ? 'bg-rose-50 text-rose-800 border-rose-300'
              : 'bg-sky-50 text-sky-800 border-sky-300'
          }`}>
            {obLock.isLocked ? <Lock size={11} /> : <Unlock size={11} />}
            <span>{obLock.isLocked ? 'आरंभिक शिल्लक लॉक (Read-Only)' : 'नोंदणी सुरू (Open)'}</span>
          </span>

          {onClose && <CbsFormCloseButton onClose={onClose} variant="light" className="w-7 h-7 rounded-md" />}
        </div>
      </div>

      {/* Main Workspace Layout */}
      <div className="flex flex-col md:flex-row flex-1 gap-2">
        {/* Left Submenu Navigation Sidebar */}
        <div className="w-full md:w-56 bg-[#FFFBF7]/95 border border-amber-200/80 rounded-lg shadow-2xs flex-shrink-0 flex flex-col p-1.5 overflow-y-auto">
          <div className="text-[10px] font-bold text-[#9A6852] uppercase tracking-wider px-2 py-1 border-b border-amber-200/70 mb-1">
            आरंभिक शिल्लक प्रकार
          </div>
          {visibleSubTabs.map((subTab) => (
            <button
              key={subTab.id}
              type="button"
              onClick={() => setActiveSubTab(subTab.id)}
              className={`w-full text-left px-2.5 py-1.5 text-[11px] font-semibold rounded-md mb-0.5 transition-all flex items-center cursor-pointer ${
                activeSubTab === subTab.id
                  ? 'bg-[#FDF4EF] text-[#7C2418] border-l-3 border-[#9A3412] shadow-2xs font-bold'
                  : 'text-[#5A1A14]/80 hover:bg-amber-50/70 hover:text-[#4A1410]'
              }`}
            >
              <span className="mr-2 text-xs">{subTab.icon}</span>
              <span className="truncate">{subTab.label}</span>
            </button>
          ))}
          {!isHOUser && (
            <div className="mt-2 p-2 rounded-md bg-amber-50/80 border border-amber-200 text-[10px] text-[#6E493C] leading-snug">
              🔒 रोख, बँक व इतर लेजरची आरंभिक शिल्लक भरण्यासाठी वरचा <strong>शाखानिहाय लेजर शिल्लक</strong> पर्याय वापरा.
            </div>
          )}
        </div>

        {/* Component Content Area */}
        <div className="relative flex-1 bg-[#FFFBF7]/60 border border-amber-200/80 rounded-lg shadow-sm overflow-y-auto p-2 min-h-[550px]">
          <React.Suspense fallback={<CbsLoader variant="panel" />}>
            {renderComponent()}
          </React.Suspense>
        </div>
      </div>
    </div>
  );
};

export default OpeningBalanceDashboard;
