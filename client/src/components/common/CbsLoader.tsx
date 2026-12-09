import React, { useEffect, useState, useRef } from 'react';
import { Landmark } from 'lucide-react';
import { getActiveNetworkLoadCount, subscribeNetworkLoad } from '../../utils/loadingTracker';

export interface CbsLoaderProps {
  /** 'workspace' fills full main area (Suspense), 'panel' renders report/card placeholder, 'overlay' floats over active container */
  variant?: 'workspace' | 'panel' | 'overlay' | 'inline';
  /** Primary Marathi message */
  label?: string;
  /** Optional secondary subtitle */
  sublabel?: string;
  /** Internal flag used by CbsGlobalLoadingOverlay so it doesn't mark itself as an inline loader */
  isGlobalOverlay?: boolean;
}

/**
 * Unified SmartBanking CBS Loading Animation used identically across Reports, Forms, Settings, and Suspense transitions.
 */
export function CbsLoader({
  variant = 'panel',
  label = 'माहिती लोड होत आहे...',
  sublabel = 'SMART BANKING CBS',
  isGlobalOverlay = false,
}: CbsLoaderProps) {
  const coreCard = (
    <div
      className="relative flex flex-col items-center justify-center px-7 py-5 rounded-2xl bg-white/95 backdrop-blur-md border border-amber-300/80 shadow-[0_12px_36px_rgba(124,36,24,0.13)] select-none"
      role="status"
      aria-live="polite"
    >
      {/* Dual Counter-Rotating Golden & Maroon Orbital Rings + Center Royal Crest */}
      <div className="relative w-16 h-16 flex items-center justify-center mb-2.5">
        {/* Soft Breathing Warm Gold Aura */}
        <div
          className="absolute inset-1 rounded-full cbs-loader-aura pointer-events-none"
          style={{
            background: 'radial-gradient(circle, rgba(217,119,6,0.28) 0%, rgba(124,36,24,0.06) 62%, transparent 76%)',
          }}
        />

        {/* Outer Clockwise Sweeping Gold-Maroon Gradient Ring */}
        <svg className="absolute inset-0 w-16 h-16 cbs-loader-spin-cw" viewBox="0 0 64 64" fill="none">
          <defs>
            <linearGradient id="cbsLoaderOuterGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#7C2418" />
              <stop offset="55%" stopColor="#D97706" />
              <stop offset="100%" stopColor="#FBBF24" stopOpacity="0.18" />
            </linearGradient>
          </defs>
          <circle cx="32" cy="32" r="28" stroke="#FDE68A" strokeOpacity="0.45" strokeWidth="2.5" />
          <circle
            cx="32"
            cy="32"
            r="28"
            stroke="url(#cbsLoaderOuterGrad)"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeDasharray="112 68"
          />
        </svg>

        {/* Inner Counter-Clockwise Segmented Terracotta Ring */}
        <svg className="absolute inset-[7px] w-[50px] h-[50px] cbs-loader-spin-ccw" viewBox="0 0 50 50" fill="none">
          <circle
            cx="25"
            cy="25"
            r="21"
            stroke="#B44814"
            strokeOpacity="0.42"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeDasharray="16 12"
          />
        </svg>

        {/* Center Glossy Royal Maroon-Gold Smart Banking Emblem */}
        <div
          className="relative w-9 h-9 rounded-xl flex items-center justify-center text-white shadow-[0_4px_12px_rgba(124,36,24,0.28)] border border-amber-200/70 cbs-loader-crest"
          style={{
            background: 'linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)',
          }}
        >
          <Landmark size={17} className="text-white" strokeWidth={2.2} />
        </div>
      </div>

      {/* Crisp Marathi Status Text */}
      <div className="text-xs font-extrabold text-[#5A1A14] tracking-wide text-center leading-relaxed">
        {label}
      </div>

      {/* Subtle Brand Subtitle */}
      {sublabel && (
        <div className="text-[9.5px] font-bold tracking-[0.16em] text-[#B44814]/85 uppercase mt-0.5">
          {sublabel}
        </div>
      )}

      {/* Smooth Indeterminate Golden Shimmer Progress Bar */}
      <div className="w-32 h-1 rounded-full bg-amber-100/90 overflow-hidden mt-2.5 border border-amber-200/60">
        <div
          className="h-full w-14 rounded-full cbs-loader-shimmer-bar"
          style={{
            background: 'linear-gradient(90deg, #7C2418 0%, #D97706 55%, #F59E0B 100%)',
          }}
        />
      </div>
    </div>
  );

  const dataAttr = isGlobalOverlay ? undefined : 'true';

  if (variant === 'overlay') {
    return (
      <div
        data-cbs-loader-active={dataAttr}
        className="absolute inset-0 z-40 flex items-center justify-center bg-[#FFFBF7]/55 backdrop-blur-[2px] print:hidden no-print transition-opacity duration-150 pointer-events-none"
      >
        {coreCard}
      </div>
    );
  }

  if (variant === 'workspace') {
    return (
      <div
        data-cbs-loader-active={dataAttr}
        className="w-full min-h-[calc(100vh-76px)] flex items-center justify-center p-6 print:hidden no-print"
      >
        {coreCard}
      </div>
    );
  }

  if (variant === 'inline') {
    return (
      <div data-cbs-loader-active={dataAttr} className="w-full py-6 flex items-center justify-center print:hidden no-print">
        {coreCard}
      </div>
    );
  }

  // Default 'panel' (used inside CbsReportLayout and standalone forms/reports)
  return (
    <div
      data-cbs-loader-active={dataAttr}
      className="w-full max-w-4xl mx-auto py-12 px-4 flex items-center justify-center print:hidden no-print"
    >
      {coreCard}
    </div>
  );
}

/**
 * Global Workspace Loading Overlay mounted once inside <main> in App.tsx.
 * Automatically displays the unified CbsLoader whenever any Report, Form, or Setting
 * has in-flight foreground API activity (> 160ms), while suppressing duplicates if an
 * inline CbsLoader (e.g. Suspense or CbsReportLayout) is already visible.
 */
export function CbsGlobalLoadingOverlay({ navPulseKey }: { navPulseKey?: string }) {
  const [visible, setVisible] = useState(false);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownAtRef = useRef<number>(0);

  useEffect(() => {
    const evaluate = (count: number) => {
      if (count > 0) {
        if (hideTimerRef.current) {
          clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
        if (!visible && !showTimerRef.current) {
          showTimerRef.current = setTimeout(() => {
            showTimerRef.current = null;
            // Suppress global overlay if an explicit inline CbsLoader is already mounted in the DOM
            const hasInlineLoader =
              typeof document !== 'undefined' &&
              Boolean(document.querySelector('[data-cbs-loader-active="true"]'));
            if (!hasInlineLoader && getActiveNetworkLoadCount() > 0) {
              shownAtRef.current = Date.now();
              setVisible(true);
            }
          }, 160);
        }
      } else {
        if (showTimerRef.current) {
          clearTimeout(showTimerRef.current);
          showTimerRef.current = null;
        }
        if (visible && !hideTimerRef.current) {
          const elapsed = Date.now() - shownAtRef.current;
          const remaining = Math.max(0, 220 - elapsed);
          hideTimerRef.current = setTimeout(() => {
            hideTimerRef.current = null;
            if (getActiveNetworkLoadCount() === 0) {
              setVisible(false);
            }
          }, remaining);
        }
      }
    };

    evaluate(getActiveNetworkLoadCount());
    const unsub = subscribeNetworkLoad(evaluate);
    return () => {
      unsub();
      if (showTimerRef.current) clearTimeout(showTimerRef.current);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [visible, navPulseKey]);

  if (!visible) return null;

  // Double-check at render time that an inline CbsLoader hasn't mounted simultaneously
  if (typeof document !== 'undefined' && document.querySelector('[data-cbs-loader-active="true"]')) {
    return null;
  }

  return <CbsLoader variant="overlay" isGlobalOverlay={true} />;
}

export default CbsLoader;
