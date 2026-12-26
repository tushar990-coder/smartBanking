import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import {
  AlertOctagon,
  Building2,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  History,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { openAuthenticatedChildTab } from '../utils/authStorage';
import CbsDateInput from './common/CbsDateInput';
import CbsFormCloseButton from './common/CbsFormCloseButton';

interface NpaDashboardProps {
  onNavigate?: (tab: string, params?: any) => void;
  onClose?: () => void;
}

interface StatusMessage {
  type: 'info' | 'success' | 'error';
  text: string;
}

const getLocalTodayStr = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const getBusinessDateStr = (rawDate?: string | null): string => {
  if (rawDate && typeof rawDate === 'string') {
    const clean = rawDate.split('T')[0];
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  }
  return getLocalTodayStr();
};

const fmtLakh = (val: any): string =>
  Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtRunDate = (raw?: string | null): string => {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('mr-IN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const NPA_REPORTS = [
  {
    id: 'npa-register',
    title: 'एन.पी.ए. तरतूद रजिस्टर',
    description: 'खातेनिहाय मुद्दल बाकी, BDDR व व्याज तरतूद (OIR) यादी',
    icon: FileSpreadsheet,
    iconBoxClass: 'bg-rose-50 text-[#7C2418] border-rose-200',
    cardHoverClass: 'hover:border-[#7C2418]/40 hover:bg-rose-50/20',
    badgeClass: 'bg-rose-50 text-[#7C2418] border-rose-200 group-hover:bg-[#7C2418] group-hover:text-white',
  },
  {
    id: 'npa-statement',
    title: 'एन.पी.ए. वैधानिक पत्रक',
    description: 'भाग १ व भाग २ ऑडिट पत्रक आणि स्वाक्षरी नमुना',
    icon: FileText,
    iconBoxClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    cardHoverClass: 'hover:border-indigo-300 hover:bg-indigo-50/20',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200 group-hover:bg-indigo-600 group-hover:text-white',
  },
  {
    id: 'npa-defaulters',
    title: 'पहिले २० थकबाकीदार यादी',
    description: 'संचालक मंडळ सभेसाठी टॉप २० NPA व मोठे कर्जदार',
    icon: Users,
    iconBoxClass: 'bg-amber-50 text-amber-700 border-amber-200',
    cardHoverClass: 'hover:border-amber-300 hover:bg-amber-50/25',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200 group-hover:bg-amber-600 group-hover:text-white',
  },
  {
    id: 'collateral-compliance',
    title: 'तारण पूर्तता ट्रॅकर',
    description: 'स्थावर मालमत्ता मूल्यांकन, विमा मुदत व वार्षिक पाहणी अहवाल',
    icon: ShieldCheck,
    iconBoxClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    cardHoverClass: 'hover:border-emerald-300 hover:bg-emerald-50/20',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200 group-hover:bg-emerald-600 group-hover:text-white',
  },
] as const;

const NpaDashboard: React.FC<NpaDashboardProps> = ({ onNavigate, onClose }) => {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const API_URL = '/api/Npa';

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [statement, setStatement] = useState<any>(null);
  const [runs, setRuns] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [runDate, setRunDate] = useState<string>(() => getBusinessDateStr(user?.businessDate));
  const [runningBatch, setRunningBatch] = useState(false);
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    effectiveBranch === null ? 'all' : String(effectiveBranch)
  );

  useEffect(() => {
    if (user?.businessDate) {
      setRunDate(getBusinessDateStr(user.businessDate));
    }
  }, [user?.businessDate]);

  useEffect(() => {
    axios
      .get('/api/Branches')
      .then((r) => {
        if (!isMountedRef.current) return;
        setBranches(r.data || []);
      })
      .catch(() => {});
  }, []);

  const fetchData = async (date = runDate, bId = selectedBranchId) => {
    try {
      if (isMountedRef.current) setLoading(true);
      const bQuery = bId && bId !== 'all' ? `&branchId=${bId}` : '';
      const [stmtRes, runsRes] = await Promise.allSettled([
        axios.get(`${API_URL}/statement?asOfDate=${date}${bQuery}`),
        axios.get(`${API_URL}/runs`),
      ]);

      if (!isMountedRef.current) return;

      if (stmtRes.status === 'fulfilled' && stmtRes.value?.data) {
        setStatement(stmtRes.value.data);
      }
      if (runsRes.status === 'fulfilled' && runsRes.value?.data) {
        setRuns(Array.isArray(runsRes.value.data) ? runsRes.value.data : []);
      }
    } catch (err) {
      console.error(err);
      if (isMountedRef.current) {
        setMessage({ type: 'error', text: 'माहिती लोड करताना त्रुटी आली. कृपया पुन्हा प्रयत्न करा.' });
      }
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(runDate, selectedBranchId);
  }, [runDate, selectedBranchId]);

  const handleRunBatch = async () => {
    try {
      if (isMountedRef.current) {
        setRunningBatch(true);
        setMessage({ type: 'info', text: 'एन.पी.ए. गणना प्रक्रिया चालू आहे, कृपया थांबा...' });
      }
      await axios.post(`${API_URL}/run`, {
        asOfDate: runDate,
        triggeredBy: user?.username || 'Manager',
      });
      if (!isMountedRef.current) return;
      setMessage({
        type: 'success',
        text: `दि. ${runDate} अखेर एन.पी.ए. वर्गीकरण व तरतूद मोजणी यशस्वीरित्या पूर्ण झाली!`,
      });
      await fetchData(runDate, selectedBranchId);
    } catch (err) {
      console.error(err);
      if (isMountedRef.current) {
        setMessage({ type: 'error', text: 'एन.पी.ए. बॅच चालवताना त्रुटी आली.' });
      }
    } finally {
      if (isMountedRef.current) setRunningBatch(false);
    }
  };

  const openReportInNewTab = (tabId: string) => {
    const url = `/?tab=${encodeURIComponent(tabId)}&standalone=1`;
    const childWin = openAuthenticatedChildTab(url);
    if (!childWin) {
      onNavigate?.(tabId);
    }
  };

  const grossNpaPercent = Number(statement?.grossNpaPercent || 0);
  const netNpaPercent = Number(statement?.netNpaPercent || 0);
  const isGrossNpaViolated = Boolean(statement) && grossNpaPercent > 10;
  const isNetNpaViolated = Boolean(statement) && netNpaPercent > 5;
  const totalCombinedProvision =
    Number(statement?.totalProvision || 0) + Number(statement?.overdueInterestReserve || 0);
  const latestRun = runs[0] || null;
  const visibleBranches =
    isHOUser || !lockedBranchId
      ? branches
      : branches.filter((b: any) => Number(b.branchID) === Number(lockedBranchId));

  return (
    <div className="p-3 sm:p-4 max-w-6xl mx-auto cbs-page-canvas min-h-[calc(100vh-3.15rem)] flex flex-col gap-4 font-sans text-[#4A1410]">
      {/* Executive Header */}
      <div className="cbs-top-banner rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
            <AlertOctagon size={20} />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-primary leading-tight">
              एन.पी.ए. व्यवस्थापन व तरतूद
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              कर्ज थकबाकी वर्गीकरण, तरतूद सारांश व सर्व NPA अहवाल
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-lg px-2.5 h-9 shadow-2xs">
            <Building2 size={14} className="text-primary shrink-0" />
            <select
              value={selectedBranchId}
              disabled={!isHOUser}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none disabled:opacity-70"
            >
              {isHOUser && <option value="all">सर्व शाखा (All)</option>}
              {visibleBranches.map((b: any) => (
                <option key={b.branchID} value={String(b.branchID)}>
                  {b.branchName}
                </option>
              ))}
            </select>
          </div>

          <CbsDateInput
            value={runDate}
            onChange={(e) => setRunDate(e.target.value)}
            className="h-9 px-2.5 border border-slate-300 rounded-lg text-xs font-mono font-bold bg-white shadow-2xs focus:outline-none focus:border-primary"
          />

          <button
            type="button"
            onClick={() => fetchData(runDate, selectedBranchId)}
            disabled={loading}
            title="माहिती रिफ्रेश करा"
            className="h-9 w-9 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center cursor-pointer transition shadow-2xs disabled:opacity-50"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>

          <button
            type="button"
            onClick={() => onNavigate?.('npa-config')}
            className="h-9 px-3 rounded-lg text-xs font-bold bg-white hover:bg-primary/5 text-primary border border-primary/30 flex items-center gap-1.5 cursor-pointer transition shadow-2xs"
          >
            <Settings size={14} />
            <span>तरतूद दर सेटिंग</span>
          </button>

          <button
            type="button"
            onClick={handleRunBatch}
            disabled={runningBatch}
            className="h-9 px-3.5 rounded-lg text-xs font-extrabold text-white bg-primary hover:opacity-90 shadow-xs flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
          >
            {runningBatch ? <RefreshCw size={14} className="animate-spin" /> : <Calculator size={14} />}
            <span>{runningBatch ? 'गणना चालू...' : 'एन.पी.ए. गणना करा'}</span>
          </button>

          <CbsFormCloseButton onClose={onClose} onNavigate={onNavigate} />
        </div>
      </div>

      {/* Feedback Message Banner */}
      {message && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-bold flex items-center justify-between gap-2 ${
            message.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : message.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <span className="flex items-center gap-2">
            {message.type === 'success' && <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />}
            {message.type === 'error' && <ShieldAlert size={15} className="text-rose-600 shrink-0" />}
            {message.type === 'info' && <RefreshCw size={14} className="text-amber-600 animate-spin shrink-0" />}
            <span>{message.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
            aria-label="बंद करा"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Regulatory Threshold Breach Alert */}
      {(isGrossNpaViolated || isNetNpaViolated) && (
        <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-xl px-4 py-3 text-xs space-y-1">
          <div className="font-extrabold flex items-center gap-1.5 text-rose-700">
            <ShieldAlert size={16} />
            <span>नियामक मर्यादेपेक्षा जास्त NPA प्रमाण</span>
          </div>
          {isGrossNpaViolated && (
            <div className="pl-5">
              • एकूण एन.पी.ए. (Gross NPA) सध्या <span className="font-bold font-mono">{grossNpaPercent}%</span> आहे (कमाल मर्यादा १०%).
            </div>
          )}
          {isNetNpaViolated && (
            <div className="pl-5">
              • निव्वळ एन.पी.ए. (Net NPA) सध्या <span className="font-bold font-mono">{netNpaPercent}%</span> आहे (कमाल मर्यादा ५%).
            </div>
          )}
        </div>
      )}

      {/* 4 Clean Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Card 1: Total Loans */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-col justify-between">
          <div className="text-xs font-bold text-slate-500">एकूण कर्ज बाकी</div>
          <div className={`text-xl font-black text-slate-900 font-mono mt-1.5 ${loading && !statement ? 'animate-pulse opacity-50' : ''}`}>
            ₹ {fmtLakh(statement?.grossAdvances)} <span className="text-xs font-bold text-slate-500 font-sans">लाख</span>
          </div>
          <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-600 flex items-center justify-between">
            <span>निव्वळ कर्ज बाकी</span>
            <span className="font-bold font-mono text-slate-800">₹ {fmtLakh(statement?.netAdvances)} लाख</span>
          </div>
        </div>

        {/* Card 2: Gross NPA */}
        <div
          className={`rounded-2xl border p-4 shadow-xs flex flex-col justify-between ${
            isGrossNpaViolated ? 'bg-rose-50/40 border-rose-300' : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">एकूण एन.पी.ए. (Gross NPA)</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold font-mono border ${
                isGrossNpaViolated
                  ? 'bg-rose-100 text-rose-700 border-rose-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              {grossNpaPercent}%
            </span>
          </div>
          <div
            className={`text-xl font-black font-mono mt-1.5 ${
              isGrossNpaViolated ? 'text-rose-700' : 'text-slate-900'
            } ${loading && !statement ? 'animate-pulse opacity-50' : ''}`}
          >
            ₹ {fmtLakh(statement?.grossNpa)} <span className="text-xs font-bold text-slate-500 font-sans">लाख</span>
          </div>
          <div className="mt-2 pt-2 border-t border-slate-200/70 text-[11px] flex items-center justify-between">
            <span className="text-slate-500">मर्यादा: कमाल १०%</span>
            <span className={`font-bold ${isGrossNpaViolated ? 'text-rose-700' : 'text-emerald-700'}`}>
              {isGrossNpaViolated ? 'मर्यादेबाहेर' : 'नियंत्रणात'}
            </span>
          </div>
        </div>

        {/* Card 3: Net NPA */}
        <div
          className={`rounded-2xl border p-4 shadow-xs flex flex-col justify-between ${
            isNetNpaViolated ? 'bg-rose-50/40 border-rose-300' : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">निव्वळ एन.पी.ए. (Net NPA)</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold font-mono border ${
                isNetNpaViolated
                  ? 'bg-rose-100 text-rose-700 border-rose-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              {netNpaPercent}%
            </span>
          </div>
          <div
            className={`text-xl font-black font-mono mt-1.5 ${
              isNetNpaViolated ? 'text-rose-700' : 'text-slate-900'
            } ${loading && !statement ? 'animate-pulse opacity-50' : ''}`}
          >
            ₹ {fmtLakh(statement?.netNpa)} <span className="text-xs font-bold text-slate-500 font-sans">लाख</span>
          </div>
          <div className="mt-2 pt-2 border-t border-slate-200/70 text-[11px] flex items-center justify-between">
            <span className="text-slate-500">मर्यादा: कमाल ५%</span>
            <span className={`font-bold ${isNetNpaViolated ? 'text-rose-700' : 'text-emerald-700'}`}>
              {isNetNpaViolated ? 'मर्यादेबाहेर' : 'नियंत्रणात'}
            </span>
          </div>
        </div>

        {/* Card 4: Total Required Provision */}
        <div className="bg-amber-50/50 rounded-2xl border border-amber-200 p-4 shadow-xs flex flex-col justify-between">
          <div className="text-xs font-bold text-amber-900">एकूण आवश्यक तरतूद</div>
          <div className={`text-xl font-black text-primary font-mono mt-1.5 ${loading && !statement ? 'animate-pulse opacity-50' : ''}`}>
            ₹ {fmtLakh(totalCombinedProvision)} <span className="text-xs font-bold text-amber-800/80 font-sans">लाख</span>
          </div>
          <div className="mt-2 pt-2 border-t border-amber-200/80 text-[11px] text-amber-900/90 space-y-0.5">
            <div className="flex items-center justify-between">
              <span>मुद्दल तरतूद (BDDR)</span>
              <span className="font-bold font-mono">₹ {fmtLakh(statement?.totalProvision)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>व्याज तरतूद (OIR)</span>
              <span className="font-bold font-mono">₹ {fmtLakh(statement?.overdueInterestReserve)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Reports Launcher Section */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
          <h2 className="text-sm font-extrabold text-primary">एन.पी.ए. अहवाल (Reports)</h2>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-600">
            <ExternalLink size={12} className="text-primary" />
            <span>सर्व अहवाल नवीन टॅबमध्ये उघडतात</span>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {NPA_REPORTS.map((report) => {
            const Icon = report.icon;
            return (
              <button
                key={report.id}
                type="button"
                onClick={() => openReportInNewTab(report.id)}
                className={`group text-left rounded-xl border border-slate-200 bg-white p-4 transition cursor-pointer shadow-2xs flex items-start gap-3.5 ${report.cardHoverClass}`}
              >
                <div className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${report.iconBoxClass}`}>
                  <Icon size={20} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-extrabold text-slate-900 group-hover:text-primary transition">
                      {report.title}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 transition ${report.badgeClass}`}
                    >
                      <span>नवीन टॅब</span>
                      <ExternalLink size={10} />
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {report.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Collapsible Latest Batch Run Summary */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
              <History size={15} />
            </div>
            <span className="font-bold text-slate-700">शेवटची एन.पी.ए. गणना:</span>
            {latestRun ? (
              <>
                <span className="font-mono font-bold text-slate-900">{fmtRunDate(latestRun.runDate)}</span>
                <span className="text-slate-300">•</span>
                <span className="text-slate-600">
                  खाती: <strong className="text-slate-900 font-mono">{latestRun.recordsProcessed ?? 0}</strong>
                </span>
                <span className="text-slate-300">•</span>
                <span className="text-slate-600">
                  युझर: <strong className="text-slate-900">{latestRun.triggeredBy || '-'}</strong>
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    latestRun.status === 'Success'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                >
                  {latestRun.status === 'Success' ? 'यशस्वी' : 'अयशस्वी'}
                </span>
              </>
            ) : (
              <span className="text-slate-500">
                {loading ? 'माहिती लोड होत आहे...' : 'अद्याप गणना चालवली नाही'}
              </span>
            )}
          </div>

          {runs.length > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer transition"
            >
              <span>{showHistory ? 'इतिहास लपवा' : `इतिहास पहा (${runs.length})`}</span>
              {showHistory ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
        </div>

        {showHistory && runs.length > 0 && (
          <div className="border-t border-slate-200 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-4 font-bold">दिनांक व वेळ</th>
                  <th className="py-2 px-3 font-bold">युझर</th>
                  <th className="py-2 px-3 font-bold text-right">खाती संख्या</th>
                  <th className="py-2 px-3 font-bold">शेरा</th>
                  <th className="py-2 px-4 font-bold text-center">स्थिती</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runs.slice(0, 15).map((r, i) => (
                  <tr key={r.npaClassificationRunID || i} className="hover:bg-slate-50/70">
                    <td className="py-2 px-4 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      {fmtRunDate(r.runDate)}
                    </td>
                    <td className="py-2 px-3 text-slate-700">{r.triggeredBy || '-'}</td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-slate-800">
                      {r.recordsProcessed ?? 0}
                    </td>
                    <td className="py-2 px-3 text-slate-600">{r.remarks || '-'}</td>
                    <td className="py-2 px-4 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          r.status === 'Success'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {r.status === 'Success' ? 'यशस्वी' : 'अयशस्वी'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default NpaDashboard;
