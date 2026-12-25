import React, { useEffect, useRef } from 'react';
import { CheckCircle, Printer, X } from 'lucide-react';

export interface OpeningBalanceSuccessDetail {
  label: string;
  value: string;
  mono?: boolean;
}

export interface OpeningBalanceSuccessBadge {
  label?: string;
  value: string;
  tone?: 'emerald' | 'amber' | 'slate';
}

export interface OpeningBalanceSuccessModalData {
  title: string;
  subtitle?: string;
  badges?: OpeningBalanceSuccessBadge[];
  details?: OpeningBalanceSuccessDetail[];
  amountLabel?: string;
  amountValue?: string;
  secondaryAmountLabel?: string;
  secondaryAmountValue?: string;
  secondaryAction?: {
    label: string;
    shortcutKey?: string;
    onClick: () => void;
  };
}

interface OpeningBalanceSaveSuccessModalProps {
  data: OpeningBalanceSuccessModalData | null;
  onClose: () => void;
}

const BADGE_TONE_CLASSES: Record<NonNullable<OpeningBalanceSuccessBadge['tone']>, string> = {
  emerald: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  amber: 'bg-amber-100 text-amber-900 border-amber-300',
  slate: 'bg-slate-100 text-slate-800 border-slate-300',
};

const OpeningBalanceSaveSuccessModal: React.FC<OpeningBalanceSaveSuccessModalProps> = ({
  data,
  onClose,
}) => {
  const okBtnRef = useRef<HTMLButtonElement>(null);
  const openedAtRef = useRef<number>(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!data) return;
    openedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      okBtnRef.current?.focus();
    }, 40);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (Date.now() - openedAtRef.current < 150) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      } else if (
        data.secondaryAction?.shortcutKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        e.key.toLowerCase() === data.secondaryAction.shortcutKey.toLowerCase()
      ) {
        e.preventDefault();
        e.stopPropagation();
        data.secondaryAction.onClick();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [data]);

  if (!data) return null;

  const visibleDetails = (data.details || []).filter((d) => d && d.value && d.value.trim() !== '');
  const visibleBadges = (data.badges || []).filter((b) => b && b.value && b.value.trim() !== '');
  const hasSummaryBox =
    visibleDetails.length > 0 ||
    visibleBadges.length > 0 ||
    Boolean(data.amountValue) ||
    Boolean(data.secondaryAmountValue);

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="max-w-sm w-full bg-white rounded-xl shadow-2xl border border-emerald-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="bg-gradient-to-r from-emerald-600 to-teal-600 px-3.5 py-2.5 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle className="w-5 h-5 shrink-0" />
            <h3 className="text-sm font-bold truncate">{data.title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 rounded hover:bg-white/20 text-white cursor-pointer shrink-0"
            aria-label="बंद करा"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 space-y-2.5">
          {data.subtitle && (
            <p className="text-[11px] text-slate-600 font-medium leading-snug">{data.subtitle}</p>
          )}

          {hasSummaryBox && (
            <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-lg p-2.5 space-y-1.5 text-[11px] text-slate-700">
              {visibleDetails.map((item, idx) => (
                <div key={`${item.label}-${idx}`} className="flex items-start justify-between gap-2">
                  <span className="text-slate-500 shrink-0">{item.label}:</span>
                  <span
                    className={`font-bold text-slate-900 text-right break-words ${
                      item.mono ? 'font-mono' : ''
                    }`}
                  >
                    {item.value}
                  </span>
                </div>
              ))}

              {visibleBadges.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {visibleBadges.map((badge, idx) => (
                    <span
                      key={`${badge.value}-${idx}`}
                      className={`px-1.5 py-0.5 border rounded font-mono font-bold text-[10px] ${
                        BADGE_TONE_CLASSES[badge.tone || 'emerald']
                      }`}
                    >
                      {badge.label ? `${badge.label}: ${badge.value}` : badge.value}
                    </span>
                  ))}
                </div>
              )}

              {(data.amountValue || data.secondaryAmountValue) && (
                <div className="pt-1.5 border-t border-emerald-200/70 flex items-center justify-between gap-2 flex-wrap">
                  {data.amountValue && (
                    <span className="text-emerald-800 font-bold">
                      {data.amountLabel ? `${data.amountLabel}: ` : ''}
                      <span className="font-mono">{data.amountValue}</span>
                    </span>
                  )}
                  {data.secondaryAmountValue && (
                    <span className="text-amber-900 font-semibold">
                      {data.secondaryAmountLabel ? `${data.secondaryAmountLabel}: ` : ''}
                      <span className="font-mono font-bold">{data.secondaryAmountValue}</span>
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <div className={data.secondaryAction ? 'grid grid-cols-2 gap-2' : ''}>
            {data.secondaryAction && (
              <button
                type="button"
                onClick={data.secondaryAction.onClick}
                className="w-full py-2 px-3 bg-amber-500 hover:bg-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-400 focus:ring-offset-1 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>{data.secondaryAction.label}</span>
              </button>
            )}
            <button
              ref={okBtnRef}
              type="button"
              onClick={onClose}
              className="w-full py-2 px-4 bg-emerald-600 hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:ring-offset-1 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            >
              <CheckCircle className="w-4 h-4 shrink-0" />
              <span>ठीक आहे (Enter)</span>
            </button>
          </div>

          <p className="text-[10px] text-slate-500 text-center">
            {data.secondaryAction?.shortcutKey
              ? `प्रिंटसाठी '${data.secondaryAction.shortcutKey.toUpperCase()}' की किंवा बंद करण्यासाठी Enter दाबा`
              : 'Enter की दाबल्यास हा मेसेज बॉक्स आपोआप बंद होईल'}
          </p>
        </div>
      </div>
    </div>
  );
};

export default OpeningBalanceSaveSuccessModal;
