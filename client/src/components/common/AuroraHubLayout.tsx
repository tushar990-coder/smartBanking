import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ArrowLeft, Sparkles, Building2 } from 'lucide-react';
import { AppThemeId, THEME_CHANGE_EVENT, getSavedAppTheme } from '../../utils/themeUtils';

export interface AuroraHubActionItem {
  id: string;
  titleMr: string;
  titleEn: string;
  subtitleMr: string;
  icon: React.ComponentType<{ className?: string }>;
  tab: string;
  params?: any;
  gradient: string;
  shadowColor: string;
  accentHex: string;
}

interface AuroraHubLayoutProps {
  badgeLabel: string;
  titleMr: string;
  subtitleMr: string;
  heroIcon: React.ComponentType<{ className?: string }>;
  heroEmblemGradient: string;
  heroGlowGradient: string;
  underlineGradient: string;
  accentSparkleColor?: string;
  items: AuroraHubActionItem[];
  onNavigate?: (tab: string, params?: any) => void;
}

const getDockLayoutClasses = (count: number) => {
  switch (count) {
    case 4:
      return { maxW: 'max-w-[820px]', grid: 'grid-cols-2 sm:grid-cols-4' };
    case 5:
      return { maxW: 'max-w-[980px]', grid: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5' };
    case 6:
      return { maxW: 'max-w-[1120px]', grid: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6' };
    case 7:
      return { maxW: 'max-w-[1240px]', grid: 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-7' };
    default:
      return { maxW: 'max-w-[1320px]', grid: 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-8' };
  }
};

export default function AuroraHubLayout({
  badgeLabel,
  titleMr,
  subtitleMr,
  heroIcon: HeroIcon,
  heroEmblemGradient,
  heroGlowGradient,
  underlineGradient,
  accentSparkleColor = '#D97706',
  items,
  onNavigate,
}: AuroraHubLayoutProps) {
  const { user } = useAuth();
  const dockLayout = getDockLayoutClasses(items.length);
  const [activeTheme, setActiveTheme] = useState<AppThemeId>(() => getSavedAppTheme());

  useEffect(() => {
    const onTheme = (e: Event) => {
      const next = (e as CustomEvent)?.detail?.theme as AppThemeId | undefined;
      setActiveTheme(next || getSavedAppTheme());
    };
    window.addEventListener(THEME_CHANGE_EVENT, onTheme);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onTheme);
  }, []);

  const isBrightTheme = activeTheme === 'bright-prism';

  const handleNav = (tab: string, params?: any) => {
    if (onNavigate) {
      onNavigate(tab, params);
    }
  };

  return (
    <div
      className="relative w-full min-h-[calc(100vh-54px)] flex flex-col justify-between overflow-hidden select-none font-sans transition-colors duration-300"
      style={{
        background: isBrightTheme
          ? 'radial-gradient(circle at 14% 14%, rgba(56,189,248,0.36) 0%, rgba(56,189,248,0) 46%), radial-gradient(circle at 86% 12%, rgba(52,211,153,0.32) 0%, rgba(52,211,153,0) 46%), radial-gradient(circle at 80% 78%, rgba(167,139,250,0.34) 0%, rgba(167,139,250,0) 48%), radial-gradient(circle at 14% 84%, rgba(251,146,60,0.26) 0%, rgba(251,146,60,0) 46%), linear-gradient(135deg, #E0F2FE 0%, #FFFFFF 38%, #F5F3FF 72%, #D1FAE5 100%)'
          : 'radial-gradient(circle at 16% 16%, rgba(251,214,205,0.62) 0%, rgba(251,214,205,0) 48%), radial-gradient(circle at 86% 14%, rgba(254,226,184,0.72) 0%, rgba(254,226,184,0) 46%), radial-gradient(circle at 76% 80%, rgba(253,213,155,0.58) 0%, rgba(253,213,155,0) 46%), radial-gradient(circle at 14% 82%, rgba(245,204,196,0.52) 0%, rgba(245,204,196,0) 48%), linear-gradient(135deg, #FDF2EE 0%, #FFFBF7 44%, #FEF3E2 80%, #FCE3BE 100%)',
      }}
    >
      {/* Ambient Light & Silk Wave Canvas */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        <div
          className={`absolute -top-24 -left-20 w-[440px] h-[440px] rounded-full blur-3xl ${isBrightTheme ? 'opacity-42' : 'opacity-35'}`}
          style={{ background: isBrightTheme ? 'radial-gradient(circle, #38BDF8 0%, transparent 70%)' : 'radial-gradient(circle, #E2A396 0%, transparent 70%)' }}
        />
        <div
          className="absolute top-12 right-8 w-[460px] h-[460px] rounded-full opacity-40 blur-3xl"
          style={{ background: isBrightTheme ? 'radial-gradient(circle, #34D399 0%, transparent 70%)' : 'radial-gradient(circle, #FCD396 0%, transparent 70%)' }}
        />
        <div
          className={`absolute bottom-14 left-1/3 w-[520px] h-[320px] rounded-full blur-3xl ${isBrightTheme ? 'opacity-36' : 'opacity-30'}`}
          style={{ background: isBrightTheme ? 'radial-gradient(circle, #A78BFA 0%, transparent 72%)' : 'radial-gradient(circle, #FDBA74 0%, transparent 72%)' }}
        />

        <div
          className="absolute inset-0 opacity-[0.16]"
          style={{
            backgroundImage: isBrightTheme ? 'radial-gradient(#2563EB 0.85px, transparent 0.85px)' : 'radial-gradient(#B45309 0.8px, transparent 0.8px)',
            backgroundSize: '28px 28px',
          }}
        />

        <svg
          viewBox="0 0 1440 520"
          preserveAspectRatio="none"
          className="absolute bottom-0 left-0 w-full h-[60%] opacity-90"
        >
          <defs>
            {isBrightTheme ? (
              <>
                <linearGradient id="hubPastelWave1" x1="0%" y1="50%" x2="100%" y2="30%">
                  <stop offset="0%" stopColor="#2563EB" stopOpacity="0.22" />
                  <stop offset="35%" stopColor="#06B6D4" stopOpacity="0.22" />
                  <stop offset="70%" stopColor="#10B981" stopOpacity="0.20" />
                  <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.24" />
                </linearGradient>
                <linearGradient id="hubPastelWave2" x1="0%" y1="60%" x2="100%" y2="40%">
                  <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.16" />
                  <stop offset="45%" stopColor="#EC4899" stopOpacity="0.15" />
                  <stop offset="80%" stopColor="#F59E0B" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0.20" />
                </linearGradient>
                <linearGradient id="hubPastelWave3" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.80" />
                  <stop offset="50%" stopColor="#E0F2FE" stopOpacity="0.60" />
                  <stop offset="100%" stopColor="#ECFDF5" stopOpacity="0.62" />
                </linearGradient>
              </>
            ) : (
              <>
                <linearGradient id="hubPastelWave1" x1="0%" y1="50%" x2="100%" y2="30%">
                  <stop offset="0%" stopColor="#A94438" stopOpacity="0.20" />
                  <stop offset="38%" stopColor="#D97742" stopOpacity="0.18" />
                  <stop offset="72%" stopColor="#F59E0B" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="#EA8C2E" stopOpacity="0.24" />
                </linearGradient>
                <linearGradient id="hubPastelWave2" x1="0%" y1="60%" x2="100%" y2="40%">
                  <stop offset="0%" stopColor="#B9584A" stopOpacity="0.14" />
                  <stop offset="45%" stopColor="#F59E0B" stopOpacity="0.18" />
                  <stop offset="80%" stopColor="#FBBF24" stopOpacity="0.20" />
                  <stop offset="100%" stopColor="#D97706" stopOpacity="0.22" />
                </linearGradient>
                <linearGradient id="hubPastelWave3" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.72" />
                  <stop offset="50%" stopColor="#FFF7ED" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#FDE6C4" stopOpacity="0.52" />
                </linearGradient>
              </>
            )}
          </defs>
          <path
            d="M0,260 C210,165 390,340 660,245 C920,155 1170,110 1440,195 L1440,520 L0,520 Z"
            fill="url(#hubPastelWave1)"
          />
          <path
            d="M0,335 C260,235 480,385 780,280 C1050,185 1250,240 1440,150 L1440,520 L0,520 Z"
            fill="url(#hubPastelWave2)"
          />
          <path
            d="M0,400 C320,320 620,445 960,365 C1190,310 1330,335 1440,295 L1440,520 L0,520 Z"
            fill="url(#hubPastelWave3)"
          />
        </svg>
      </div>

      {/* Top Minimal Navigation Strip */}
      <div className="relative z-10 w-full px-4 sm:px-7 pt-3.5 flex items-center justify-between gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => handleNav('dashboard')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/90 hover:bg-white backdrop-blur-md border text-[11.5px] font-bold shadow-xs transition-all cursor-pointer hover:-translate-x-0.5 ${
            isBrightTheme ? 'border-sky-200/90 text-slate-800' : 'border-amber-200/80 text-[#5A1A14]'
          }`}
        >
          <ArrowLeft size={14} className={isBrightTheme ? 'text-blue-600' : 'text-[#B44814]'} />
          <span>मुख्य डॅशबोर्डवर जा</span>
        </button>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/88 backdrop-blur-md border shadow-xs text-[11px] font-bold ${
              isBrightTheme ? 'border-sky-200/90 text-slate-800' : 'border-amber-200/80 text-[#6B2118]'
            }`}
          >
            <Building2 size={12} className={isBrightTheme ? 'text-cyan-600' : 'text-[#D97706]'} />
            <span>{user?.branchName || 'मुख्य शाखा'}</span>
            <span className={isBrightTheme ? 'text-sky-300' : 'text-amber-300'}>•</span>
            <span className={`font-mono ${isBrightTheme ? 'text-blue-700' : 'text-[#8C4A32]'}`}>FY {user?.financialYearCode || '2026-2027'}</span>
          </span>
        </div>
      </div>

      {/* Center Prestigious Department Hero */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center text-center px-4 py-8 sm:py-10">
        <div className="relative mb-4 group cursor-default">
          <div
            className="absolute inset-0 rounded-3xl blur-xl opacity-35 scale-110"
            style={{ background: heroGlowGradient }}
          />
          <div
            className={`relative w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-[22px] flex items-center justify-center text-white border border-white/50 transition-transform duration-200 group-hover:scale-105 ${
              isBrightTheme ? 'shadow-[0_12px_28px_rgba(37,99,235,0.28)]' : 'shadow-[0_12px_28px_rgba(124,36,24,0.28)]'
            }`}
            style={{ background: heroEmblemGradient }}
          >
            <HeroIcon className="w-11 h-11" />
          </div>
        </div>

        <div
          className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-white/88 backdrop-blur-md border shadow-2xs text-[10.5px] font-bold tracking-wider uppercase mb-2.5 ${
            isBrightTheme ? 'border-sky-200/90 text-blue-700' : 'border-amber-200/80 text-[#9A3412]'
          }`}
        >
          <Sparkles className="w-3 h-3" style={{ color: isBrightTheme ? '#06B6D4' : accentSparkleColor }} />
          <span>{badgeLabel}</span>
        </div>

        <h1
          className={`text-2xl sm:text-3xl md:text-[34px] font-black tracking-tight leading-snug max-w-3xl drop-shadow-[0_1px_12px_rgba(255,255,255,0.9)] ${
            isBrightTheme
              ? 'bg-gradient-to-r from-[#1E3A8A] via-[#2563EB] to-[#0284C7] bg-clip-text text-transparent'
              : 'text-[#5A1A14]'
          }`}
        >
          {titleMr}
        </h1>

        <div
          className="w-28 h-1 rounded-full my-3 opacity-85"
          style={{
            background: isBrightTheme
              ? 'linear-gradient(90deg, #2563EB 0%, #06B6D4 35%, #10B981 70%, #8B5CF6 100%)'
              : underlineGradient,
          }}
        />

        <p
          className={`text-xs sm:text-[13px] font-semibold bg-white/88 backdrop-blur-md border px-4 py-1.5 rounded-full shadow-2xs max-w-3xl ${
            isBrightTheme ? 'text-slate-700 border-sky-200/90' : 'text-[#6B2118]/90 border-amber-200/80'
          }`}
        >
          {subtitleMr}
        </p>
      </div>

      {/* Bottom Floating Frosted Hover-Animated Icon Dock */}
      <div className="relative z-10 w-full px-3 sm:px-6 pb-5 sm:pb-6">
        <div
          className={`mx-auto bg-white/95 backdrop-blur-xl rounded-[24px] border px-2 py-3 sm:py-3.5 ${dockLayout.maxW} ${
            isBrightTheme
              ? 'border-sky-200/90 shadow-[0_18px_46px_rgba(37,99,235,0.14)]'
              : 'border-amber-200/75 shadow-[0_16px_42px_rgba(124,36,24,0.12)]'
          }`}
        >
          <div className={`grid gap-y-2 lg:gap-y-0 lg:divide-x ${isBrightTheme ? 'divide-sky-100' : 'divide-amber-200/55'} ${dockLayout.grid}`}>
            {items.map((btn) => {
              const IconComp = btn.icon;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => handleNav(btn.tab, btn.params)}
                  title={`${btn.titleMr} (${btn.titleEn}) — ${btn.subtitleMr}`}
                  className={`group flex flex-col items-center justify-center text-center px-2 py-2 rounded-xl transition-all duration-200 cursor-pointer hover:-translate-y-1.5 focus:outline-none ${
                    isBrightTheme ? 'hover:bg-sky-50/85' : 'hover:bg-amber-50/75'
                  }`}
                >
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center text-white transition-transform duration-200 group-hover:scale-110 overflow-hidden"
                    style={{
                      background: btn.gradient,
                      boxShadow: `0 8px 18px -4px ${btn.shadowColor}`,
                    }}
                  >
                    <IconComp className="w-9 h-9" />
                  </div>

                  <span
                    className={`mt-2.5 text-[11.5px] font-extrabold leading-tight truncate max-w-full ${
                      isBrightTheme
                        ? 'text-slate-800 group-hover:text-blue-700'
                        : 'text-[#4A1914] group-hover:text-[#7C2418]'
                    }`}
                  >
                    {btn.titleMr}
                  </span>

                  <span
                    className="mt-0.5 text-[9.5px] font-extrabold tracking-wider uppercase leading-tight truncate max-w-full"
                    style={{ color: btn.accentHex }}
                  >
                    {btn.titleEn}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
