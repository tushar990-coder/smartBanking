import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import {
  Rocket,
  CloudDownload,
  FileArchive,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Database,
  ShieldCheck,
  History,
  Sparkles,
  ArrowRight,
  Server,
  Calendar,
  Layers,
  UploadCloud,
  Check,
  Building2,
  HardDrive,
  X,
  Info,
  Activity,
  Clock,
  Lock,
  FileCheck2
} from 'lucide-react';

interface VersionInfo {
  currentVersion: string;
  buildDate: string;
  databaseName: string;
  serverInstance?: string;
  sansthaName?: string;
  branchName?: string;
  isConnected?: boolean;
  totalTables?: number;
  lastUpdatedOn?: string | null;
  lastAppliedPatch?: string;
  changelog?: string[];
  history: HistoryEntry[];
}

interface HistoryEntry {
  id: number;
  versionNumber: string;
  appliedOn: string;
  patchName: string;
  status: string;
  remarks?: string;
  appliedBy?: string;
}

interface OnlineCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseDate: string;
  downloadUrl: string;
  downloadSizeMb: number;
  changelog: string[];
  isCritical: boolean;
  message: string;
}

interface StagedValidation {
  isValid: boolean;
  version: string;
  releaseDate: string;
  changelog: string[];
  hasDatabaseMigration: boolean;
  fileSizeBytes: number;
  errorMessage?: string;
}

export default function SystemUpdateMaster() {
  const [activeTab, setActiveTab] = useState<'online' | 'offline' | 'history'>('online');
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null);
  const [isLoadingInfo, setIsLoadingInfo] = useState<boolean>(true);

  // Inline Banner Feedback
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Online Update State
  const [isCheckingOnline, setIsCheckingOnline] = useState<boolean>(false);
  const [onlineResult, setOnlineResult] = useState<OnlineCheckResult | null>(null);
  const [isDownloadingOnline, setIsDownloadingOnline] = useState<boolean>(false);

  // Offline Patch State
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [stagedPatch, setStagedPatch] = useState<StagedValidation | null>(null);

  // Applying Update Flow State
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [applyStep, setApplyStep] = useState<number>(0);
  const [applyStatusText, setApplyStatusText] = useState<string>('');
  const [isReconnecting, setIsReconnecting] = useState<boolean>(false);
  const [updateSuccess, setUpdateSuccess] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchCurrentVersionInfo();
  }, []);

  const fetchCurrentVersionInfo = async () => {
    setIsLoadingInfo(true);
    try {
      const res = await axios.get('/api/SystemUpdate/current-version');
      setVersionInfo(res.data);
    } catch (err) {
      console.error('Failed to fetch system version info', err);
    } finally {
      setIsLoadingInfo(false);
    }
  };

  const handleCheckOnline = async () => {
    setIsCheckingOnline(true);
    setOnlineResult(null);
    setNotice(null);
    try {
      const res = await axios.get('/api/SystemUpdate/check-online');
      setOnlineResult(res.data);
    } catch (err: any) {
      console.error('Online update check failed', err);
      setNotice({
        type: 'error',
        text: 'अपडेट सर्व्हरशी संपर्क होऊ शकला नाही. कृपया इंटरनेट कनेक्शन किंवा सर्व्हर सेटिंग तपासा.'
      });
    } finally {
      setIsCheckingOnline(false);
    }
  };

  const handleDownloadAndStageOnline = async () => {
    if (!onlineResult || !onlineResult.downloadUrl) return;

    setIsDownloadingOnline(true);
    setNotice(null);
    try {
      const res = await axios.post('/api/SystemUpdate/download-online', {
        downloadUrl: onlineResult.downloadUrl
      });
      setStagedPatch(res.data);
      setNotice({
        type: 'success',
        text: 'नवीन आवृत्ती यशस्वीरीत्या डाउनलोड व व्हेरिफाय झाली आहे! आता खालील "अपडेट लागू करा" बटणावर क्लिक करा.'
      });
    } catch (err: any) {
      console.error('Download failed', err);
      setNotice({
        type: 'error',
        text: err.response?.data?.message || 'डाउनलोड करताना त्रुटी आली.'
      });
    } finally {
      setIsDownloadingOnline(false);
    }
  };

  const acceptZipFile = (file: File) => {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setNotice({ type: 'error', text: 'फक्त .zip स्वरूपातील वैध पॅच फाईल निवडा.' });
      return;
    }
    setNotice(null);
    setSelectedFile(file);
    setStagedPatch(null);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      acceptZipFile(e.target.files[0]);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      acceptZipFile(e.dataTransfer.files[0]);
    }
  };

  const handleUploadAndStageOffline = async () => {
    if (!selectedFile) {
      setNotice({ type: 'error', text: 'कृपया प्रथम .zip पॅच फाईल निवडा.' });
      return;
    }

    setIsUploading(true);
    setStagedPatch(null);
    setNotice(null);

    const formData = new FormData();
    formData.append('patchFile', selectedFile);

    try {
      const res = await axios.post('/api/SystemUpdate/upload-patch', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      if (res.data.isValid) {
        setStagedPatch(res.data);
        setNotice({
          type: 'success',
          text: `पॅच फाईल (v${res.data.version}) यशस्वीरीत्या तपासली व स्टेज झाली आहे. आता अपडेट लागू करू शकता.`
        });
      } else {
        setNotice({ type: 'error', text: res.data.errorMessage || 'पॅच फाईल अवैध आहे.' });
      }
    } catch (err: any) {
      console.error('Offline staging failed', err);
      setNotice({
        type: 'error',
        text: err.response?.data?.message || 'पॅच फाईल अपलोड करताना त्रुटी आली.'
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleApplyUpdate = async () => {
    if (!stagedPatch && !onlineResult) {
      setNotice({ type: 'error', text: 'कोणतीही वैध पॅच फाईल निवडलेली नाही.' });
      return;
    }

    const confirmMsg =
      `लक्ष द्या! आपण प्रणाली v${stagedPatch?.version || onlineResult?.latestVersion} वर अपडेट करत आहात.\n\n` +
      `१. सिस्टीम स्वयंचलित सुरक्षित बॅकअप घेईल.\n` +
      `२. डेटाबेस स्कीमा अपडेट केली जाईल.\n` +
      `३. नवीन सॉफ्टवेअर फाईल्स लागू केल्या जातील.\n\n` +
      `आपण पुढे सुरू ठेवू इच्छिता का?`;

    if (!window.confirm(confirmMsg)) return;

    setIsApplying(true);
    setApplyStep(1);
    setApplyStatusText('डेटाबेस व सॉफ्टवेअरचा स्वयंचलित सुरक्षा बॅकअप तयार होत आहे...');

    try {
      setTimeout(() => {
        setApplyStep(2);
        setApplyStatusText('नवीन स्कीमा व मायग्रेशन स्क्रिप्ट्स डेटाबेसवर लागू होत आहेत...');
      }, 1500);

      setTimeout(() => {
        setApplyStep(3);
        setApplyStatusText('नवीन सॉफ्टवेअर फाईल्स व कंपोनंट्स डिप्लॉय होत आहेत...');
      }, 3500);

      const res = await axios.post('/api/SystemUpdate/apply');

      if (res.data.success) {
        setApplyStep(4);
        setApplyStatusText('सर्व्हर रीस्टार्ट व सिस्टीम व्हेरिफिकेशन होत आहे...');

        setTimeout(() => {
          setIsReconnecting(true);
          pollForServerRestart();
        }, 3000);
      } else {
        setNotice({ type: 'error', text: 'अपडेट अयशस्वी: ' + res.data.message });
        setIsApplying(false);
        setApplyStep(0);
      }
    } catch (err: any) {
      console.error('Apply update failed', err);
      setNotice({
        type: 'error',
        text: err.response?.data?.message || 'अपडेट लागू करताना त्रुटी आली.'
      });
      setIsApplying(false);
      setApplyStep(0);
    }
  };

  const pollForServerRestart = async () => {
    let attempts = 0;
    const maxAttempts = 30;

    const interval = setInterval(async () => {
      attempts++;
      try {
        const res = await axios.get('/api/SystemUpdate/current-version', { timeout: 3000 });
        if (res.status === 200) {
          clearInterval(interval);
          setIsReconnecting(false);
          setApplyStep(5);
          setUpdateSuccess(true);
          setVersionInfo(res.data);
          setTimeout(() => {
            window.location.reload();
          }, 2500);
        }
      } catch {
        console.log(`Waiting for server restart... attempt ${attempts}/${maxAttempts}`);
        if (attempts >= maxAttempts) {
          clearInterval(interval);
          setIsReconnecting(false);
          setNotice({
            type: 'info',
            text: 'सर्व्हर रीस्टार्ट होण्यास वेळ लागत आहे. कृपया काही सेकंदांनी पृष्ठ मॅन्युअली रीफ्रेश करा.'
          });
          setIsApplying(false);
        }
      }
    }, 2000);
  };

  const formatFileSize = (bytes?: number) => {
    if (!bytes || bytes <= 0) return '-';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const formatDisplayDate = (dateStr?: string | null) => {
    if (!dateStr) return 'अद्ययावत';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  };

  const progressPercent = updateSuccess ? 100 : Math.min(95, applyStep * 24);
  const historyCount = versionInfo?.history?.length || 0;

  return (
    <div className="cbs-page-canvas p-2.5 sm:p-4 space-y-4 max-w-7xl mx-auto pb-10 rounded-xl font-sans">

      {/* ===================================================================== */}
      {/* 1. EXECUTIVE HERO RELEASE CENTER BANNER (Pastel Maroon Gold)          */}
      {/* ===================================================================== */}
      <div
        className="relative overflow-hidden rounded-2xl p-5 sm:p-6 text-white shadow-[0_12px_32px_rgba(90,26,20,0.22)] border border-amber-300/35"
        style={{
          background: 'linear-gradient(128deg, #4A1410 0%, #7C2418 44%, #9A3412 76%, #B44814 100%)'
        }}
      >
        {/* Subtle Decorative Gold/Rose Ambient Glows */}
        <div
          className="pointer-events-none absolute -top-16 -right-12 w-60 h-60 rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #FDE68A 0%, transparent 70%)' }}
        />
        <div
          className="pointer-events-none absolute -bottom-20 left-1/3 w-72 h-52 rounded-full opacity-15 blur-3xl"
          style={{ background: 'radial-gradient(circle, #FDBA74 0%, transparent 70%)' }}
        />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Left Identity */}
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-amber-300/25 to-white/10 border border-amber-200/40 backdrop-blur-md flex items-center justify-center text-amber-200 shadow-lg shrink-0">
              <Rocket size={28} className="drop-shadow-xs" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-300/20 text-amber-100 border border-amber-200/40">
                  <Sparkles size={11} className="text-amber-300" />
                  CBS Release & Patch Center
                </span>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-400/20 text-emerald-100 border border-emerald-300/35">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                  Zero-Loss Engine
                </span>
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight mt-1 text-white drop-shadow-2xs">
                सिस्टीम अपडेट व आवृत्ती व्यवस्थापन
              </h1>
              <p className="text-xs text-amber-100/90 mt-0.5 font-medium max-w-2xl">
                स्मार्ट बँकिंग सॉफ्टवेअर नवीन आवृत्तीवर सुरक्षितपणे अद्ययावत करा — स्वयंचलित डेटाबेस बॅकअप, स्कीमा मायग्रेशन व 1-Click पॅच डिप्लॉयमेंटसह.
              </p>
            </div>
          </div>

          {/* Right Live Version Pill + Refresh */}
          <div className="flex items-center gap-2.5 self-start lg:self-center shrink-0 flex-wrap">
            <div className="px-3.5 py-2 rounded-xl bg-black/25 border border-amber-200/30 backdrop-blur-md flex items-center gap-3">
              <div>
                <span className="block text-[9.5px] uppercase tracking-wider text-amber-200/80 font-bold">
                  स्थापित आवृत्ती
                </span>
                <span className="block text-base font-black font-mono text-amber-100 leading-tight">
                  v{versionInfo?.currentVersion || '1.0.0'}
                </span>
              </div>
              <div className="h-7 w-px bg-amber-200/25" />
              <div>
                <span className="block text-[9.5px] uppercase tracking-wider text-amber-200/80 font-bold">
                  रिलीज दिनांक
                </span>
                <span className="block text-xs font-bold font-mono text-white leading-tight">
                  {formatDisplayDate(versionInfo?.buildDate)}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={fetchCurrentVersionInfo}
              disabled={isLoadingInfo}
              className="px-3.5 py-2.5 bg-white/15 hover:bg-white/25 active:scale-95 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all border border-amber-200/35 shadow-sm cursor-pointer disabled:opacity-60"
              title="सिस्टीम माहिती रीफ्रेश करा"
            >
              <RefreshCw size={14} className={isLoadingInfo ? 'animate-spin' : ''} />
              <span>रीफ्रेश</span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {notice && (
        <div
          className={`rounded-xl px-4 py-3 border shadow-xs flex items-center justify-between gap-3 text-xs font-bold animate-in fade-in duration-200 ${
            notice.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : notice.type === 'error'
              ? 'bg-rose-50 border-rose-300 text-rose-900'
              : 'bg-amber-50 border-amber-300 text-[#5A1A14]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {notice.type === 'success' ? (
              <CheckCircle2 size={17} className="text-emerald-600 shrink-0" />
            ) : notice.type === 'error' ? (
              <AlertTriangle size={17} className="text-rose-600 shrink-0" />
            ) : (
              <Info size={17} className="text-[#9A3412] shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-1 rounded-md hover:bg-black/5 cursor-pointer shrink-0"
            title="बंद करा"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 2. ELEVATED 4-CARD SYSTEM TELEMETRY GRID                              */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">

        {/* Card 1: Current Version */}
        <div className="cbs-card relative overflow-hidden p-4 hover:shadow-md transition-all group">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-[#5A1A14] via-[#B44814] to-amber-400" />
          <div className="flex items-start justify-between gap-2">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FDF4EF] to-amber-100 border border-amber-300/80 flex items-center justify-center text-[#7C2418] shadow-2xs group-hover:scale-105 transition-transform shrink-0">
              <Layers size={19} />
            </div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-[#9A3412] border border-amber-200/90 font-mono">
              Stable
            </span>
          </div>
          <div className="mt-3">
            <span className="text-[10px] font-bold text-[#8C6858] uppercase tracking-wider block">
              सध्याची आवृत्ती (Software Version)
            </span>
            <span className="text-lg font-black text-[#4A1410] font-mono tracking-tight block mt-0.5">
              v{versionInfo?.currentVersion || '1.0.0'}
            </span>
            <span className="text-[10.5px] text-[#7A5045] flex items-center gap-1 mt-1 truncate">
              <Calendar size={11} className="text-[#B44814] shrink-0" />
              {versionInfo?.buildDate ? `रिलीज: ${formatDisplayDate(versionInfo.buildDate)}` : 'नवीनतम स्टेबल रिलीज'}
            </span>
          </div>
        </div>

        {/* Card 2: Connected Database */}
        <div className="cbs-card relative overflow-hidden p-4 hover:shadow-md transition-all group">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-emerald-600 via-teal-500 to-emerald-400" />
          <div className="flex items-start justify-between gap-2">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-50 to-teal-100 border border-emerald-300/80 flex items-center justify-center text-emerald-700 shadow-2xs group-hover:scale-105 transition-transform shrink-0">
              <Database size={19} />
            </div>
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-emerald-800 bg-emerald-100/90 border border-emerald-300 px-2 py-0.5 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
              सक्रिय
            </span>
          </div>
          <div className="mt-3">
            <span className="text-[10px] font-bold text-[#8C6858] uppercase tracking-wider block">
              सक्रिय डेटाबेस (Active Database)
            </span>
            <span
              className="text-sm font-black text-emerald-900 font-mono truncate block mt-1"
              title={versionInfo?.databaseName || 'SmartBanking'}
            >
              {versionInfo?.databaseName || 'SmartBanking'}
            </span>
            <span className="text-[10.5px] text-[#7A5045] flex items-center gap-1 mt-1 truncate">
              <Server size={11} className="text-emerald-700 shrink-0" />
              {versionInfo?.serverInstance || 'स्थानिक SQL सर्व्हर'}
              {versionInfo?.totalTables ? ` • ${versionInfo.totalTables} टेबल्स` : ''}
            </span>
          </div>
        </div>

        {/* Card 3: Sanstha & Branch */}
        <div className="cbs-card relative overflow-hidden p-4 hover:shadow-md transition-all group">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-[#9A3412] via-orange-500 to-amber-400" />
          <div className="flex items-start justify-between gap-2">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FFF7ED] to-orange-100 border border-orange-200 flex items-center justify-center text-[#9A3412] shadow-2xs group-hover:scale-105 transition-transform shrink-0">
              <Building2 size={19} />
            </div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FDF4EF] text-[#7C2418] border border-amber-200">
              CBS Node
            </span>
          </div>
          <div className="mt-3">
            <span className="text-[10px] font-bold text-[#8C6858] uppercase tracking-wider block">
              संस्था व शाखा तपशील
            </span>
            <span
              className="text-xs font-extrabold text-[#4A1410] truncate block mt-1"
              title={versionInfo?.sansthaName || 'स्मार्ट बँकिंग प्रणाली'}
            >
              {versionInfo?.sansthaName || 'स्मार्ट बँकिंग प्रणाली'}
            </span>
            <span className="text-[10.5px] text-[#7A5045] flex items-center gap-1 mt-1 truncate">
              <HardDrive size={11} className="text-[#9A3412] shrink-0" />
              {versionInfo?.branchName ? `शाखा: ${versionInfo.branchName}` : 'मुख्य प्रशासकीय प्रणाली'}
            </span>
          </div>
        </div>

        {/* Card 4: Data Safety & History */}
        <div className="cbs-card relative overflow-hidden p-4 hover:shadow-md transition-all group">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-[#7C2418] via-rose-600 to-amber-500" />
          <div className="flex items-start justify-between gap-2">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-rose-50 to-amber-50 border border-rose-200 flex items-center justify-center text-[#7C2418] shadow-2xs group-hover:scale-105 transition-transform shrink-0">
              <ShieldCheck size={19} />
            </div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-[#7C2418] border border-rose-200 font-mono">
              {historyCount} पॅच नोंदी
            </span>
          </div>
          <div className="mt-3">
            <span className="text-[10px] font-bold text-[#8C6858] uppercase tracking-wider block">
              डेटा सुरक्षा हमी (Safety Shield)
            </span>
            <span className="text-xs font-extrabold text-[#7C2418] block mt-1">
              Zero Data Loss Protection
            </span>
            <span className="text-[10.5px] text-[#7A5045] flex items-center gap-1 mt-1 truncate">
              <Lock size={11} className="text-[#7C2418] shrink-0" />
              अपडेटपूर्वी स्वयंचलित `.bak` बॅकअप सक्षम
            </span>
          </div>
        </div>

      </div>

      {/* ===================================================================== */}
      {/* 3. 4-STEP SAFETY PIPELINE VISUALIZER                                  */}
      {/* ===================================================================== */}
      <div className="cbs-card px-4 py-3">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#5A1A14]">
            <Activity size={14} className="text-[#B44814]" />
            <span>सुरक्षित अपडेट प्रक्रिया टप्पे (Automated Update Pipeline)</span>
          </div>
          <span className="text-[10px] font-semibold text-[#7A5045]">
            कोणत्याही त्रुटीस सिस्टीम मूळ स्थितीत सुरक्षित राहते
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {[
            { step: '०१', title: 'ऑटो डेटाबेस बॅकअप', desc: 'अपडेटपूर्वी सुरक्षित .bak प्रत', icon: Database },
            { step: '०२', title: 'संचयी स्कीमा सिंक', desc: 'नवीन टेबल्स व कॉलम्स अद्ययावत', icon: Layers },
            { step: '०३', title: 'फाईल डिप्लॉयमेंट', desc: 'API व UI कंपोनंट्स रिप्लेसमेंट', icon: FileCheck2 },
            { step: '०४', title: 'ऑटो रीस्टार्ट & रीलोड', desc: 'शून्य हस्तक्षेपासह प्रणाली सुरू', icon: Rocket }
          ].map((item, idx) => {
            const IconComp = item.icon;
            return (
              <div
                key={item.step}
                className="relative flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[#FFFBF7] border border-amber-200/80"
              >
                <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#5A1A14] to-[#B44814] text-amber-100 flex items-center justify-center shrink-0 shadow-2xs">
                  <IconComp size={13} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9.5px] font-mono font-black text-[#B44814]">{item.step}</span>
                    <span className="text-[11px] font-bold text-[#4A1410] truncate">{item.title}</span>
                  </div>
                  <p className="text-[10px] text-[#7A5045] truncate">{item.desc}</p>
                </div>
                {idx < 3 && (
                  <ArrowRight size={13} className="hidden lg:block text-amber-400 shrink-0" />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 4. CURRENT VERSION RELEASE HIGHLIGHTS ("WHAT'S NEW")                  */}
      {/* ===================================================================== */}
      {versionInfo?.changelog && versionInfo.changelog.length > 0 && (
        <div
          className="rounded-2xl border border-amber-300/80 p-4 sm:p-5 shadow-xs animate-in fade-in duration-200"
          style={{
            background: 'linear-gradient(135deg, #FFFBF7 0%, #FDF4EF 55%, #FEF3E2 100%)'
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-amber-200/80">
            <div className="flex items-center gap-2">
              <span className="flex h-2.5 w-2.5 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-600" />
              </span>
              <h3 className="text-xs sm:text-sm font-extrabold text-[#4A1410] flex items-center gap-1.5">
                <Sparkles size={15} className="text-[#B44814]" />
                <span>सध्याच्या आवृत्तीतील प्रमुख वैशिष्ट्ये व सुधारणा (What&apos;s New)</span>
              </h3>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black font-mono bg-[#5A1A14] text-amber-100 shadow-2xs">
              v{versionInfo.currentVersion}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {versionInfo.changelog.map((c, i) => (
              <div
                key={i}
                className="flex items-start gap-2.5 px-3 py-2 rounded-lg bg-white/85 border border-amber-200/70 shadow-2xs"
              >
                <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-300 flex items-center justify-center shrink-0 mt-0.5">
                  <Check size={11} className="stroke-[3]" />
                </span>
                <span className="text-xs font-semibold text-[#4A1410] leading-relaxed">{c}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 5. MAIN WORKSPACE CARD WITH SEGMENTED MAROON-GOLD TABS                */}
      {/* ===================================================================== */}
      <div className="cbs-card overflow-hidden shadow-md">
        {/* Segmented Tab Strip */}
        <div className="p-2 bg-[#FDF4EF] border-b border-amber-200/80 flex flex-col sm:flex-row gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('online')}
            className={`flex-1 py-2.5 px-4 text-xs font-bold rounded-lg flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeTab === 'online'
                ? 'cbs-btn-primary text-white shadow-sm'
                : 'bg-white/75 text-[#5A1A14] hover:bg-amber-100/70 border border-amber-200/80'
            }`}
          >
            <CloudDownload size={15} />
            <span>१. ऑनलाइन ऑटो-अपडेट (Cloud)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('offline')}
            className={`flex-1 py-2.5 px-4 text-xs font-bold rounded-lg flex items-center justify-center gap-2 transition-all cursor-pointer ${
              activeTab === 'offline'
                ? 'cbs-btn-primary text-white shadow-sm'
                : 'bg-white/75 text-[#5A1A14] hover:bg-amber-100/70 border border-amber-200/80'
            }`}
          >
            <FileArchive size={15} />
            <span>२. ऑफलाइन पॅच अपलोड (.zip)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`sm:w-52 py-2.5 px-4 text-xs font-bold rounded-lg flex items-center justify-center gap-2 transition-all cursor-pointer shrink-0 ${
              activeTab === 'history'
                ? 'cbs-btn-primary text-white shadow-sm'
                : 'bg-white/75 text-[#5A1A14] hover:bg-amber-100/70 border border-amber-200/80'
            }`}
          >
            <History size={15} />
            <span>अपडेट इतिहास</span>
            <span
              className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                activeTab === 'history'
                  ? 'bg-white/20 text-amber-100'
                  : 'bg-amber-100 text-[#7C2418]'
              }`}
            >
              {historyCount}
            </span>
          </button>
        </div>

        {/* =================================================================== */}
        {/* TAB 1: ONLINE CLOUD AUTO-UPDATE                                     */}
        {/* =================================================================== */}
        {activeTab === 'online' && (
          <div className="p-4 sm:p-6 space-y-4 bg-white">
            {/* Cloud Sync Action Hero */}
            <div
              className="rounded-xl p-5 border border-amber-200/90 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-2xs"
              style={{
                background: 'linear-gradient(135deg, #FFFBF7 0%, #FEF3E2 100%)'
              }}
            >
              <div className="flex items-start sm:items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#5A1A14] to-[#B44814] text-amber-100 flex items-center justify-center shadow-md shrink-0">
                  <CloudDownload size={23} />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[#4A1410]">
                    क्लाउड सर्व्हरवरून थेट 1-Click ऑटो-अपडेट
                  </h3>
                  <p className="text-xs text-[#7A5045] mt-0.5 max-w-xl">
                    इंटरनेट कनेक्शन सुरू असल्यास खालील बटणावर क्लिक करा — प्रणाली स्वयंचलितपणे नवीनतम सुरक्षित आवृत्ती तपासेल व रिलीज नोट्स दाखवेल.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCheckOnline}
                disabled={isCheckingOnline}
                className="cbs-btn-primary px-5 py-2.5 rounded-xl text-xs font-extrabold shadow-md hover:shadow-lg transition-all flex items-center gap-2 cursor-pointer disabled:opacity-60 shrink-0"
              >
                {isCheckingOnline ? (
                  <>
                    <RefreshCw size={15} className="animate-spin" />
                    <span>क्लाउडवर तपासत आहे...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={15} className="text-amber-200" />
                    <span>नवीन अपडेट तपासा (Check Updates)</span>
                  </>
                )}
              </button>
            </div>

            {/* Online Check Result */}
            {onlineResult && (
              <div className="animate-in fade-in duration-300">
                {onlineResult.hasUpdate ? (
                  <div className="rounded-2xl border-2 border-amber-300 bg-gradient-to-br from-amber-50/80 via-[#FFFBF7] to-orange-50/60 p-5 space-y-4 shadow-sm">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="bg-gradient-to-r from-[#7C2418] to-[#B44814] text-white text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider shadow-2xs">
                            नवीन आवृत्ती उपलब्ध
                          </span>
                          {onlineResult.isCritical && (
                            <span className="bg-rose-600 text-white text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider animate-pulse">
                              महत्त्वाचे सुरक्षा अपडेट
                            </span>
                          )}
                        </div>

                        {/* Version Upgrade Pill */}
                        <div className="flex items-center gap-2.5 pt-0.5">
                          <span className="px-2.5 py-1 rounded-lg bg-white border border-amber-200 font-mono text-xs font-bold text-[#7A5045]">
                            v{onlineResult.currentVersion || versionInfo?.currentVersion || '1.0.0'}
                          </span>
                          <ArrowRight size={16} className="text-[#B44814]" />
                          <span className="px-3 py-1 rounded-lg bg-[#5A1A14] text-amber-100 font-mono text-sm font-black shadow-xs">
                            v{onlineResult.latestVersion}
                          </span>
                        </div>

                        <p className="text-xs text-[#7A5045] flex items-center gap-3 flex-wrap pt-0.5">
                          <span className="inline-flex items-center gap-1">
                            <Calendar size={12} className="text-[#9A3412]" />
                            रिलीज: <strong className="font-mono text-[#4A1410]">{onlineResult.releaseDate || 'नवीन'}</strong>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <HardDrive size={12} className="text-[#9A3412]" />
                            आकार: <strong className="font-mono text-[#4A1410]">{onlineResult.downloadSizeMb ? `${onlineResult.downloadSizeMb} MB` : '35 MB'}</strong>
                          </span>
                        </p>
                      </div>

                      {!stagedPatch && (
                        <button
                          type="button"
                          onClick={handleDownloadAndStageOnline}
                          disabled={isDownloadingOnline}
                          className="px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-xl text-xs font-extrabold shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {isDownloadingOnline ? (
                            <>
                              <RefreshCw size={15} className="animate-spin" />
                              <span>पॅच डाउनलोड होत आहे...</span>
                            </>
                          ) : (
                            <>
                              <CloudDownload size={15} />
                              <span>१. पॅच डाउनलोड करा</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {onlineResult.changelog && onlineResult.changelog.length > 0 && (
                      <div className="bg-white/90 rounded-xl p-3.5 border border-amber-200/80 text-xs">
                        <span className="font-extrabold text-[#5A1A14] block mb-2">
                          ✨ या नवीन आवृत्तीतील सुधारणा (Release Notes):
                        </span>
                        <ul className="space-y-1.5 text-[#4A1410]">
                          {onlineResult.changelog.map((c, i) => (
                            <li key={i} className="flex items-start gap-2 leading-snug">
                              <Check size={13} className="text-emerald-600 shrink-0 mt-0.5" />
                              <span>{c}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl bg-gradient-to-r from-emerald-50 to-teal-50/70 border border-emerald-300 p-4 flex items-center gap-3.5 text-emerald-900 shadow-2xs">
                    <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                      <CheckCircle2 size={21} />
                    </div>
                    <div>
                      <div className="text-xs font-extrabold text-emerald-950">प्रणाली पूर्णपणे अद्ययावत आहे!</div>
                      <div className="text-xs text-emerald-800 mt-0.5">
                        {onlineResult.message || 'आपले सॉफ्टवेअर अद्ययावत (Up-to-date) आहे! कोणत्याही नवीन अपडेटची आवश्यकता नाही.'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Staged Ready-to-Apply Callout */}
            {stagedPatch && (
              <div className="rounded-2xl bg-gradient-to-r from-emerald-50 via-white to-teal-50 border-2 border-emerald-400 p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-md animate-in fade-in duration-300">
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                    <Check size={22} className="stroke-[3]" />
                  </div>
                  <div>
                    <h4 className="text-sm font-extrabold text-emerald-950">
                      अपडेट पॅच (v{stagedPatch.version}) लागू करण्यासाठी तयार आहे!
                    </h4>
                    <p className="text-xs text-emerald-800 mt-0.5">
                      सॉफ्टवेअर सुरक्षित बॅकअप घेऊन नवीन आवृत्तीवर अपग्रेड करण्यासाठी उजवीकडील बटण दाबा.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleApplyUpdate}
                  disabled={isApplying}
                  className="px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-xl text-xs font-black shadow-lg transition-all flex items-center gap-2 cursor-pointer shrink-0"
                >
                  <Rocket size={15} />
                  <span>२. अपडेट लागू करा (Apply Update)</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 2: OFFLINE ZIP PATCH UPLOAD                                     */}
        {/* =================================================================== */}
        {activeTab === 'offline' && (
          <div className="p-4 sm:p-6 space-y-4 bg-white">
            {/* Drag & Drop Interactive Upload Zone */}
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-all duration-200 ${
                isDragging
                  ? 'border-[#B44814] bg-amber-50/90 scale-[1.01] shadow-md'
                  : selectedFile
                  ? 'border-emerald-400 bg-emerald-50/30'
                  : 'border-amber-300/90 bg-[#FFFBF7] hover:border-[#9A3412] hover:bg-[#FDF4EF]/70'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip"
                onChange={handleFileChange}
                className="hidden"
              />

              <div
                className={`w-14 h-14 rounded-2xl mx-auto mb-3.5 flex items-center justify-center shadow-sm transition-transform ${
                  selectedFile
                    ? 'bg-emerald-100 text-emerald-700 border border-emerald-300'
                    : 'bg-gradient-to-br from-[#FDF4EF] to-amber-100 text-[#7C2418] border border-amber-300'
                }`}
              >
                {selectedFile ? <FileArchive size={28} /> : <UploadCloud size={28} />}
              </div>

              <h3 className="text-sm sm:text-base font-extrabold text-[#4A1410]">
                {selectedFile ? selectedFile.name : 'ऑफलाइन अपडेट पॅच फाईल (.zip) येथे ड्रॅग करा किंवा निवडा'}
              </h3>

              {selectedFile ? (
                <div className="mt-2 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white border border-emerald-300 text-[11px] font-bold text-emerald-800 shadow-2xs">
                  <FileCheck2 size={13} className="text-emerald-600" />
                  <span>निवडलेली फाईल • आकार: {formatFileSize(selectedFile.size)}</span>
                </div>
              ) : (
                <p className="text-xs text-[#7A5045] mt-1 max-w-md mx-auto">
                  डेव्हलपरकडून मिळालेली सिंगल-सर्व्हर{' '}
                  <span className="font-mono font-bold text-[#7C2418]">SmartBanking_Update_vX.X.X.zip</span> फाईल सिलेक्ट करा.
                </p>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 bg-white border border-amber-300 hover:bg-amber-50 text-[#5A1A14] rounded-xl text-xs font-bold shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
                >
                  <FileArchive size={14} className="text-[#9A3412]" />
                  <span>{selectedFile ? 'दुसरी .zip फाईल निवडा' : 'ब्राउझ करा (.zip फाईल)'}</span>
                </button>

                {selectedFile && !stagedPatch && (
                  <button
                    type="button"
                    onClick={handleUploadAndStageOffline}
                    disabled={isUploading}
                    className="cbs-btn-primary px-5 py-2 rounded-xl text-xs font-extrabold shadow-md transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isUploading ? (
                      <>
                        <RefreshCw size={14} className="animate-spin" />
                        <span>पॅच तपासत आहे...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={14} />
                        <span>पॅच तपासा व स्टेज करा (Verify & Stage)</span>
                      </>
                    )}
                  </button>
                )}

                {selectedFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null);
                      setStagedPatch(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                  >
                    रद्द करा
                  </button>
                )}
              </div>
            </div>

            {/* VPS Multi-App Testing Guidance Card */}
            <div className="rounded-xl bg-[#FDF4EF] border border-amber-300/80 p-3.5 flex items-start gap-3 text-xs text-[#5A1A14]">
              <div className="w-8 h-8 rounded-lg bg-amber-100 border border-amber-300 text-[#9A3412] flex items-center justify-center shrink-0 mt-0.5">
                <Info size={16} />
              </div>
              <div className="leading-relaxed">
                <strong className="font-extrabold text-[#4A1410]">VPS / मल्टी-अ‍ॅप Testing सर्व्हर सूचना:</strong>{' '}
                स्वतंत्र IIS फ्रंटएंड असलेल्या VPS सर्व्हरवर{' '}
                <span className="font-mono font-bold text-[#7C2418] bg-white px-1.5 py-0.5 rounded border border-amber-200">
                  SmartBanking_VPS_Multi_App_Master_Patch_vX.X.X.zip
                </span>{' '}
                सर्व्हरवर Extract करून{' '}
                <span className="font-mono font-bold text-[#7C2418] bg-white px-1.5 py-0.5 rounded border border-amber-200">
                  1_Click_Update_Testing.bat
                </span>{' '}
                (Run as Administrator) द्वारेच लागू करा.
              </div>
            </div>

            {/* Verified Staged Offline Patch Card */}
            {stagedPatch && (
              <div className="rounded-2xl bg-gradient-to-br from-emerald-50 via-white to-teal-50/70 border-2 border-emerald-400 p-5 space-y-3.5 shadow-md animate-in fade-in duration-300">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="bg-emerald-600 text-white text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase">
                        ✓ वैध पॅच फाईल (Verified)
                      </span>
                      <span className="text-sm font-black text-emerald-950 font-mono">
                        आवृत्ती: v{stagedPatch.version}
                      </span>
                      {stagedPatch.fileSizeBytes > 0 && (
                        <span className="text-[11px] font-mono text-emerald-800 bg-emerald-100/80 px-2 py-0.5 rounded-full">
                          {formatFileSize(stagedPatch.fileSizeBytes)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-emerald-900 flex items-center gap-3 flex-wrap">
                      <span>
                        रिलीज दिनांक: <strong className="font-mono">{stagedPatch.releaseDate}</strong>
                      </span>
                      {stagedPatch.hasDatabaseMigration && (
                        <span className="text-amber-900 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-full text-[10.5px] font-bold">
                          ✓ नवीन डेटाबेस स्कीमा समाविष्ट
                        </span>
                      )}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleApplyUpdate}
                    disabled={isApplying}
                    className="px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-xl text-xs font-black shadow-md transition-all flex items-center gap-2 cursor-pointer shrink-0"
                  >
                    <Rocket size={15} />
                    <span>अपडेट लागू करा (Apply Patch)</span>
                  </button>
                </div>

                {stagedPatch.changelog && stagedPatch.changelog.length > 0 && (
                  <div className="bg-white/95 rounded-xl p-3.5 border border-emerald-200 text-xs">
                    <span className="font-extrabold text-[#4A1410] block mb-1.5">या पॅचमधील बदल (Changelog):</span>
                    <ul className="space-y-1 text-[#5A1A14]">
                      {stagedPatch.changelog.map((c, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <Check size={13} className="text-emerald-600 shrink-0 mt-0.5" />
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 3: UPDATE HISTORY AUDIT LOG                                     */}
        {/* =================================================================== */}
        {activeTab === 'history' && (
          <div className="p-4 sm:p-5 space-y-3 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-200/80">
              <h3 className="text-xs font-extrabold text-[#4A1410] flex items-center gap-2">
                <History size={15} className="text-[#9A3412]" />
                <span>लागू केलेल्या अपडेट्सचा ऑडिट इतिहास (Update History Log)</span>
              </h3>
              <span className="text-[10.5px] font-bold text-[#7C2418] bg-[#FDF4EF] border border-amber-200 px-2.5 py-0.5 rounded-full font-mono">
                एकूण नोंदी: {historyCount}
              </span>
            </div>

            {!versionInfo?.history || versionInfo.history.length === 0 ? (
              <div className="text-center py-10 bg-[#FFFBF7] rounded-xl border border-amber-200/80 space-y-2">
                <div className="w-11 h-11 rounded-full bg-amber-100 text-[#9A3412] flex items-center justify-center mx-auto">
                  <Clock size={20} />
                </div>
                <p className="text-xs font-bold text-[#5A1A14]">कोणतीही मागील अपडेट नोंद उपलब्ध नाही.</p>
                <p className="text-[11px] text-[#8C6858]">पहिला अपडेट पॅच लागू केल्यानंतर त्याचा संपूर्ण ऑडिट इतिहास येथे दिसेल.</p>
              </div>
            ) : (
              <div className="overflow-x-auto border border-amber-200/80 rounded-lg">
                <table className="cbs-list-table w-full text-left border-collapse">
                  <thead>
                    <tr>
                      <th className="text-center w-9 whitespace-nowrap">क्र.</th>
                      <th className="whitespace-nowrap">आवृत्ती (Version)</th>
                      <th className="whitespace-nowrap">दिनांक व वेळ</th>
                      <th className="whitespace-nowrap">पॅच नाव</th>
                      <th className="whitespace-nowrap">ऑपरेटर</th>
                      <th className="text-center whitespace-nowrap">स्थिती</th>
                      <th className="whitespace-nowrap">तपशील (Remarks)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {versionInfo.history.map((h, idx) => (
                      <tr key={h.id}>
                        <td className="text-center font-mono text-[#7A5045] whitespace-nowrap">{idx + 1}</td>
                        <td className="whitespace-nowrap">
                          <span className="font-mono font-extrabold text-[#7C2418] bg-[#FDF4EF] border border-amber-200 px-2 py-0.5 rounded">
                            v{h.versionNumber}
                          </span>
                        </td>
                        <td className="text-[#5A1A14] font-mono whitespace-nowrap">
                          {new Date(h.appliedOn).toLocaleString('en-GB')}
                        </td>
                        <td className="font-semibold text-[#4A1410] whitespace-nowrap">{h.patchName}</td>
                        <td className="text-[#7A5045] whitespace-nowrap">{h.appliedBy || 'Admin'}</td>
                        <td className="text-center whitespace-nowrap">
                          <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full text-[10px] font-bold">
                            {h.status}
                          </span>
                        </td>
                        <td className="text-[#7A5045] max-w-xs truncate" title={h.remarks || ''}>
                          {h.remarks || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* 6. LIVE UPDATING PROGRESS MODAL (Pastel Maroon Gold)                  */}
      {/* ===================================================================== */}
      {isApplying && (
        <div className="fixed inset-0 bg-[#3B100C]/75 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-in fade-in duration-200 font-sans">
          <div className="cbs-list-modal-shell max-w-md w-full overflow-hidden shadow-2xl">
            {/* Modal Header */}
            <div
              className="px-5 py-4 text-white text-center border-b border-amber-400/30"
              style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
            >
              <div className="w-14 h-14 rounded-2xl bg-white/15 border border-amber-200/40 flex items-center justify-center mx-auto mb-2.5 shadow-inner">
                {updateSuccess ? (
                  <CheckCircle2 size={32} className="text-emerald-300 animate-bounce" />
                ) : (
                  <RefreshCw size={28} className="animate-spin text-amber-200" />
                )}
              </div>
              <h2 className="text-base font-extrabold">
                {updateSuccess ? 'अपडेट यशस्वीरीत्या पूर्ण झाले!' : 'सिस्टीम अपडेट प्रक्रिया सुरू आहे...'}
              </h2>
              <p className="text-[11px] text-amber-100/90 mt-0.5">
                कृपया ब्राउझर किंवा संगणक बंद करू नका.
              </p>
            </div>

            <div className="p-5 space-y-4 bg-[#FFFBF7]">
              {/* Progress Bar */}
              <div>
                <div className="flex justify-between text-[11px] font-bold text-[#5A1A14] mb-1">
                  <span>{isReconnecting ? 'सर्व्हरशी पुन्हा जोडले जात आहे...' : 'प्रगती (Progress)'}</span>
                  <span className="font-mono text-[#9A3412]">{progressPercent}%</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-amber-100 border border-amber-200 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${progressPercent}%`,
                      background: updateSuccess
                        ? 'linear-gradient(90deg, #059669, #10B981)'
                        : 'linear-gradient(90deg, #5A1A14, #B44814, #D97706)'
                    }}
                  />
                </div>
              </div>

              {/* 4 Step Checklist */}
              <div className="space-y-2 text-left bg-white p-3.5 rounded-xl border border-amber-200/80 text-xs">
                {[
                  { n: 1, label: '१. डेटाबेसचा स्वयंचलित बॅकअप (.bak)' },
                  { n: 2, label: '२. संचयी डेटाबेस स्कीमा सिंक' },
                  { n: 3, label: '३. सर्व्हर फाइल्स रिप्लेसमेंट' },
                  { n: 4, label: '४. सर्व्हर रीस्टार्ट व स्वयंचलित रीलोड' }
                ].map((s) => {
                  const done = applyStep > s.n || updateSuccess;
                  const active = applyStep === s.n && !updateSuccess;
                  return (
                    <div
                      key={s.n}
                      className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg transition-colors ${
                        done
                          ? 'bg-emerald-50/70 text-emerald-800 font-bold'
                          : active
                          ? 'bg-amber-50 text-[#9A3412] font-extrabold animate-pulse'
                          : 'text-[#A08476]'
                      }`}
                    >
                      {done ? (
                        <Check size={14} className="text-emerald-600 shrink-0 stroke-[3]" />
                      ) : active ? (
                        <RefreshCw size={13} className="animate-spin text-[#B44814] shrink-0" />
                      ) : (
                        <div className="w-3.5 h-3.5 rounded-full border-2 border-current shrink-0" />
                      )}
                      <span>{s.label}</span>
                    </div>
                  );
                })}
              </div>

              <div className="text-center text-[11px] text-[#7A5045] font-semibold bg-[#FDF4EF] border border-amber-200/70 rounded-lg py-2 px-3">
                {applyStatusText}
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
