import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import { 
  Scale, 
  ShieldAlert, 
  FileText, 
  Calendar, 
  Gavel, 
  FileSpreadsheet, 
  Settings, 
  Award, 
  Clock, 
  DollarSign, 
  ArrowRight,
  UserCheck,
  LayoutDashboard
} from 'lucide-react';

import { useAuth } from '../context/AuthContext';
import { isHeadOfficeUser, getEffectiveBranchId, resolveWriteBranchId } from '../utils/branchAccess';
import CustomerLegalTracker from './CustomerLegalTracker';
import Sec101NoticeMaster from './Sec101NoticeMaster';
import Sec101CaseFilingMaster from './Sec101CaseFilingMaster';
import Sec101HearingDiary from './Sec101HearingDiary';
import Sec101ExecutionAuctionMaster from './Sec101ExecutionAuctionMaster';
import Sec101LegalReports from './Sec101LegalReports';
import LegalRecoveryMappingMaster from './LegalRecoveryMappingMaster';

type LegalSubTab = 'overview' | 'tracker' | 'notices' | 'filing' | 'hearings' | 'executions' | 'reports' | 'mapping';

interface LegalRecoveryDashboardProps {
  initialSubTab?: LegalSubTab;
}

interface DashboardStats {
  totalCases: number;
  filedCases: number;
  hearingCases: number;
  certificatesIssued: number;
  executionCases: number;
  closedCases: number;
  totalClaimAmount: number;
  totalCourtFees: number;
  totalExpenses: number;
  totalNoticesIssued: number;
  upcomingHearingsNext15Days: number;
}

export default function LegalRecoveryDashboard({ initialSubTab = 'overview', onClose }: LegalRecoveryDashboardProps & { onClose?: () => void }) {
  const { user, globalBranchId } = useAuth();
  const isHo = isHeadOfficeUser(user);

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<number | 'all'>(() => {
    const eff = getEffectiveBranchId(user, globalBranchId);
    return eff ?? resolveWriteBranchId(user, globalBranchId);
  });
  const [branches, setBranches] = useState<any[]>([]);
  const [activeSubTab, setActiveSubTab] = useState<LegalSubTab>(initialSubTab);
  const [navContext, setNavContext] = useState<{ customerId?: number; loanAccountId?: number; caseId?: number }>(() => {
    const sp = new URLSearchParams(window.location.search);
    const cId = Number(sp.get('customerId') || 0);
    const lId = Number(sp.get('loanAccountId') || 0);
    const csId = Number(sp.get('caseId') || 0);
    return {
      customerId: cId > 0 ? cId : undefined,
      loanAccountId: lId > 0 ? lId : undefined,
      caseId: csId > 0 ? csId : undefined,
    };
  });
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    if (initialSubTab) {
      setActiveSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    const eff = getEffectiveBranchId(user, globalBranchId);
    if (!isHo && eff && eff !== 'all') {
      setSelectedBranchId(eff);
    } else if (eff !== null) {
      setSelectedBranchId(eff);
    }
  }, [user, globalBranchId, isHo]);

  useEffect(() => {
    const handleGlobalBranchChange = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const eff = getEffectiveBranchId(user, detail?.branchId ?? detail ?? globalBranchId);
      if (eff !== null) setSelectedBranchId(eff);
    };
    window.addEventListener('globalBranchChange', handleGlobalBranchChange);
    return () => window.removeEventListener('globalBranchChange', handleGlobalBranchChange);
  }, [user, globalBranchId]);

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId, selectedBranchId);
  const writeBranchId = resolveWriteBranchId(user, selectedBranchId);

  // Ordered workflow tabs (plain Marathi labels + live count badges)
  const recoveryActionButtons = [
    {
      id: 'overview',
      titleMr: 'डॅशबोर्ड',
      icon: LayoutDashboard,
      tab: 'overview' as const,
      count: undefined as number | undefined,
      alertDot: false
    },
    {
      id: 'notices',
      titleMr: '१. नोटिसा',
      icon: ShieldAlert,
      tab: 'notices' as const,
      count: stats?.totalNoticesIssued,
      alertDot: false
    },
    {
      id: 'filing',
      titleMr: '२. दावा व Form M',
      icon: FileText,
      tab: 'filing' as const,
      count: stats?.filedCases,
      alertDot: false
    },
    {
      id: 'hearings',
      titleMr: '३. सुनावणी व दाखला',
      icon: Calendar,
      tab: 'hearings' as const,
      count: stats ? (stats.hearingCases || 0) + (stats.certificatesIssued || 0) : undefined,
      alertDot: Boolean(stats && stats.upcomingHearingsNext15Days > 0)
    },
    {
      id: 'executions',
      titleMr: '४. जप्ती व लिलाव',
      icon: Gavel,
      tab: 'executions' as const,
      count: stats?.executionCases,
      alertDot: false
    },
    {
      id: 'tracker',
      titleMr: 'ग्राहक ट्रॅकर',
      icon: UserCheck,
      tab: 'tracker' as const,
      count: undefined as number | undefined,
      alertDot: false
    },
    {
      id: 'reports',
      titleMr: 'अहवाल',
      icon: FileSpreadsheet,
      tab: 'reports' as const,
      count: undefined as number | undefined,
      alertDot: false
    },
    {
      id: 'mapping',
      titleMr: 'लेजर सेटअप',
      icon: Settings,
      tab: 'mapping' as const,
      count: undefined as number | undefined,
      alertDot: false
    }
  ];

  useEffect(() => {
    fetchBranches();
  }, []);

  useEffect(() => {
    fetchStats();
  }, [selectedBranchId]);

  const fetchBranches = async () => {
    try {
      const res = await axios.get('/api/Branches');
      if (res.data) setBranches(res.data);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchStats = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, any> = {};
      if (effectiveBranch && effectiveBranch !== 'all' && Number(effectiveBranch) > 0) {
        params.branchId = effectiveBranch;
      }
      const res = await axios.get('/api/LegalRecovery/dashboard-stats', { params });
      if (res.data) setStats(res.data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [effectiveBranch]);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  const handleNavigateSubTab = (tab: LegalSubTab, ctx?: { customerId?: number; loanAccountId?: number; caseId?: number }) => {
    if (ctx) {
      setNavContext(ctx);
    }
    setActiveSubTab(tab);
  };

  return (
    <div className="p-2.5 max-w-full h-full flex flex-col bg-transparent text-[11px] font-sans space-y-2.5">
      {/* Compact Single-Row CBS Header & Numbered Workflow Tabs (Hidden on Print) */}
      <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary px-3 py-2 space-y-2 print:hidden">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-primary shrink-0" />
            <h1 className="text-sm font-bold tracking-tight text-primary">
              कलम १०१/९१ कायदेशीर वसुली केंद्र
            </h1>
          </div>

          {/* Single Master Branch Switcher */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-700">शाखा:</span>
            <select
              value={selectedBranchId === 'all' ? 'all' : selectedBranchId}
              disabled={!isHo}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedBranchId(val === 'all' ? 'all' : Number(val));
              }}
              className="bg-white text-slate-800 font-semibold text-xs border border-gray-300 rounded-sm px-2 py-1 focus:border-primary focus:ring-1 focus:ring-primary outline-none disabled:bg-gray-100 disabled:text-slate-500"
            >
              {isHo && <option value="all">सर्व शाखा</option>}
              {branches.map((b) => (
                <option key={b.branchID} value={b.branchID}>
                  {b.branchName} ({b.branchCode})
                </option>
              ))}
            </select>
            {onClose && <CbsFormCloseButton onClose={onClose} variant="light" className="w-7 h-7 rounded-sm" />}
          </div>
        </div>

        {/* Slim Numbered Tab Bar */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-gray-100">
          {recoveryActionButtons.map((btn) => {
            const IconComponent = btn.icon;
            const isActive = activeSubTab === btn.tab;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => setActiveSubTab(btn.tab)}
                className={`relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm border text-xs transition cursor-pointer select-none whitespace-nowrap ${
                  isActive
                    ? 'bg-primary text-white border-primary shadow-xs font-bold'
                    : 'bg-white text-slate-700 border-gray-200 hover:bg-primary/10 hover:border-primary/30 hover:text-primary font-semibold'
                }`}
              >
                <IconComponent className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-white' : 'text-primary'}`} />
                <span>{btn.titleMr}</span>
                {typeof btn.count === 'number' && btn.count > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold leading-tight ${
                      isActive ? 'bg-white/25 text-white' : 'bg-primary/10 text-primary'
                    }`}
                  >
                    {btn.count}
                  </span>
                )}
                {btn.alertDot && (
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" title="आगामी सुनावण्या आहेत" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content Area */}
      {activeSubTab === 'overview' && (
        <div className="space-y-2.5">
          {/* Upcoming Hearing Alert Banner */}
          {stats && stats.upcomingHearingsNext15Days > 0 && (
            <div className="bg-amber-50 border border-amber-300 border-l-4 border-l-amber-600 rounded-sm px-3 py-2 flex items-center justify-between gap-2 shadow-xs">
              <div className="flex items-center gap-2 text-xs text-amber-950 font-bold">
                <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>आगामी १५ दिवसांत {stats.upcomingHearingsNext15Days} कोर्ट सुनावण्या आहेत.</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveSubTab('hearings')}
                className="bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold px-3 py-1 rounded-sm transition shrink-0"
              >
                सुनावण्या पहा →
              </button>
            </div>
          )}

          {/* 4 Clickable Summary KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveSubTab('notices')}
              className="text-left bg-white px-3.5 py-2.5 rounded-sm border border-gray-200 border-t-2 border-t-primary hover:border-primary shadow-xs transition cursor-pointer"
            >
              <div className="flex justify-between items-center text-gray-500 text-[11px] font-bold">
                <span>जारी नोटिसा</span>
                <ShieldAlert className="w-4 h-4 text-primary" />
              </div>
              <div className="text-xl font-bold text-gray-900 mt-0.5">{loading ? '...' : (stats?.totalNoticesIssued || 0)}</div>
              <div className="text-[10px] text-primary font-semibold">नोटिसा पहा →</div>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('filing')}
              className="text-left bg-white px-3.5 py-2.5 rounded-sm border border-gray-200 border-t-2 border-t-primary hover:border-primary shadow-xs transition cursor-pointer"
            >
              <div className="flex justify-between items-center text-gray-500 text-[11px] font-bold">
                <span>दाखल दावे</span>
                <Scale className="w-4 h-4 text-primary" />
              </div>
              <div className="text-xl font-bold text-gray-900 mt-0.5">{loading ? '...' : (stats?.totalCases || 0)}</div>
              <div className="text-[10px] text-gray-600 font-semibold">
                दाखल: {stats?.filedCases || 0} • सुनावणी: {stats?.hearingCases || 0}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('hearings')}
              className="text-left bg-white px-3.5 py-2.5 rounded-sm border border-gray-200 border-t-2 border-t-primary hover:border-primary shadow-xs transition cursor-pointer"
            >
              <div className="flex justify-between items-center text-gray-500 text-[11px] font-bold">
                <span>वसुली दाखले मंजूर</span>
                <Award className="w-4 h-4 text-primary" />
              </div>
              <div className="text-xl font-bold text-primary mt-0.5">{loading ? '...' : (stats?.certificatesIssued || 0)}</div>
              <div className="text-[10px] text-primary font-semibold">सुनावणी व दाखला →</div>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab('executions')}
              className="text-left bg-white px-3.5 py-2.5 rounded-sm border border-gray-200 border-t-2 border-t-primary hover:border-primary shadow-xs transition cursor-pointer"
            >
              <div className="flex justify-between items-center text-gray-500 text-[11px] font-bold">
                <span>एकूण दावा रक्कम</span>
                <DollarSign className="w-4 h-4 text-primary" />
              </div>
              <div className="text-xl font-bold text-gray-900 mt-0.5">
                {loading ? '...' : `₹${stats?.totalClaimAmount?.toLocaleString('en-IN') || '0'}`}
              </div>
              <div className="text-[10px] text-gray-600 font-semibold">जप्ती/कपात: {stats?.executionCases || 0}</div>
            </button>
          </div>

          {/* 4-Step Visual Workflow Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div
              onClick={() => setActiveSubTab('notices')}
              className="p-3 rounded-sm border border-gray-200 border-l-4 border-l-primary hover:border-primary bg-white shadow-xs cursor-pointer transition space-y-1"
            >
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 bg-primary text-white rounded-full flex items-center justify-center font-bold text-[11px] shrink-0">१</span>
                <h3 className="text-xs font-bold text-gray-900">नोटीस काढा</h3>
              </div>
              <p className="text-[11px] text-gray-600">१ली, २री व कलम १०१ अंतिम मागणी नोटीस व प्रिंट.</p>
              <div className="text-[11px] font-bold text-primary flex items-center gap-1 pt-0.5">
                सुरू करा <ArrowRight className="w-3 h-3" />
              </div>
            </div>

            <div
              onClick={() => setActiveSubTab('filing')}
              className="p-3 rounded-sm border border-gray-200 border-l-4 border-l-primary hover:border-primary bg-white shadow-xs cursor-pointer transition space-y-1"
            >
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 bg-primary text-white rounded-full flex items-center justify-center font-bold text-[11px] shrink-0">२</span>
                <h3 className="text-xs font-bold text-gray-900">दावा व Form M</h3>
              </div>
              <p className="text-[11px] text-gray-600">निबंधक दावा अर्ज, Form M तक्ता व कोर्ट फी.</p>
              <div className="text-[11px] font-bold text-primary flex items-center gap-1 pt-0.5">
                दावा दाखल करा <ArrowRight className="w-3 h-3" />
              </div>
            </div>

            <div
              onClick={() => setActiveSubTab('hearings')}
              className="p-3 rounded-sm border border-gray-200 border-l-4 border-l-primary hover:border-primary bg-white shadow-xs cursor-pointer transition space-y-1"
            >
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 bg-primary text-white rounded-full flex items-center justify-center font-bold text-[11px] shrink-0">३</span>
                <h3 className="text-xs font-bold text-gray-900">सुनावणी व दाखला</h3>
              </div>
              <p className="text-[11px] text-gray-600">सुनावणी तारखा नोंदवा व वसुली दाखला मंजूर करा.</p>
              <div className="text-[11px] font-bold text-primary flex items-center gap-1 pt-0.5">
                डायरी उघडा <ArrowRight className="w-3 h-3" />
              </div>
            </div>

            <div
              onClick={() => setActiveSubTab('executions')}
              className="p-3 rounded-sm border border-gray-200 border-l-4 border-l-primary hover:border-primary bg-white shadow-xs cursor-pointer transition space-y-1"
            >
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 bg-primary text-white rounded-full flex items-center justify-center font-bold text-[11px] shrink-0">४</span>
                <h3 className="text-xs font-bold text-gray-900">जप्ती व लिलाव</h3>
              </div>
              <p className="text-[11px] text-gray-600">पगार कपात, मालमत्ता जप्ती व लिलाव वसुली.</p>
              <div className="text-[11px] font-bold text-primary flex items-center gap-1 pt-0.5">
                कार्यवाही सुरू करा <ArrowRight className="w-3 h-3" />
              </div>
            </div>
          </div>

          {/* Slim 1-Line Expenses & Quick Links Bar */}
          <div className="bg-white px-3 py-2 rounded-sm border border-gray-200 shadow-xs flex flex-wrap justify-between items-center gap-2">
            <div className="text-[11px] text-slate-700 font-medium flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span>कोर्ट फी खर्च: <strong className="text-primary">₹{stats?.totalCourtFees?.toLocaleString('en-IN') || '0'}</strong></span>
              <span>•</span>
              <span>एकूण कायदेशीर खर्च: <strong className="text-primary">₹{stats?.totalExpenses?.toLocaleString('en-IN') || '0'}</strong></span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveSubTab('tracker')}
                className="px-3 py-1 rounded-sm text-xs font-bold border border-gray-300 bg-white hover:bg-primary/10 text-slate-700 hover:text-primary transition"
              >
                ग्राहक ट्रॅकर →
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('mapping')}
                className="px-3 py-1 rounded-sm text-xs font-bold bg-primary hover:opacity-95 text-white transition"
              >
                लेजर सेटअप →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sub-Components View */}
      {activeSubTab === 'tracker' && (
        <CustomerLegalTracker
          branchId={writeBranchId}
          effectiveBranch={effectiveBranch}
          initialCustomerId={navContext.customerId}
          initialLoanAccountId={navContext.loanAccountId}
          embedded
          onNavigateTab={(t, ctx) => handleNavigateSubTab(t, ctx)}
        />
      )}
      {activeSubTab === 'notices' && (
        <Sec101NoticeMaster
          branchId={writeBranchId}
          effectiveBranch={effectiveBranch}
          initialLoanAccountId={navContext.loanAccountId}
          embedded
          onDataChanged={fetchStats}
        />
      )}
      {activeSubTab === 'filing' && (
        <Sec101CaseFilingMaster
          branchId={writeBranchId}
          effectiveBranch={effectiveBranch}
          initialLoanAccountId={navContext.loanAccountId}
          embedded
          onDataChanged={fetchStats}
        />
      )}
      {activeSubTab === 'hearings' && (
        <Sec101HearingDiary
          branchId={writeBranchId}
          effectiveBranch={effectiveBranch}
          initialCaseId={navContext.caseId}
          embedded
          onDataChanged={fetchStats}
        />
      )}
      {activeSubTab === 'executions' && (
        <Sec101ExecutionAuctionMaster
          branchId={writeBranchId}
          effectiveBranch={effectiveBranch}
          initialCaseId={navContext.caseId}
          embedded
          onDataChanged={fetchStats}
        />
      )}
      {activeSubTab === 'reports' && (
        <Sec101LegalReports
          branchId={writeBranchId}
          effectiveBranch={effectiveBranch}
          embedded
          onDataChanged={fetchStats}
        />
      )}
      {activeSubTab === 'mapping' && (
        <LegalRecoveryMappingMaster
          branchId={writeBranchId}
          embedded
          onDataChanged={fetchStats}
        />
      )}
    </div>
  );
}
