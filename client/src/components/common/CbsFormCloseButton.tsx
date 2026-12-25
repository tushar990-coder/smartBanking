import React from 'react';
import { X } from 'lucide-react';
import { isStandaloneReportMode } from '../../utils/cbsPdfReportUtils';

export interface CbsFormCloseButtonProps {
  onClose?: () => void;
  onNavigate?: (tab: string) => void;
  fallbackTab?: string;
  variant?: 'light' | 'dark';
  className?: string;
  title?: string;
}

export default function CbsFormCloseButton({
  onClose,
  onNavigate,
  fallbackTab = 'dashboard',
  variant = 'light',
  className = '',
  title = 'बंद करा (Close)',
}: CbsFormCloseButtonProps) {
  const handleClick = () => {
    if (isStandaloneReportMode()) {
      window.close();
      window.setTimeout(() => {
        if (!window.closed) {
          if (onClose) onClose();
          else onNavigate?.(fallbackTab);
        }
      }, 150);
      return;
    }
    if (onClose) onClose();
    else onNavigate?.(fallbackTab);
  };

  const baseClass =
    variant === 'dark'
      ? 'w-7 h-7 rounded-md bg-white/20 hover:bg-rose-600/90 text-white border border-white/30 hover:border-rose-500 flex items-center justify-center transition cursor-pointer shrink-0'
      : 'w-8 h-8 rounded-lg bg-white/90 hover:bg-rose-600 text-[#7C2418] hover:text-white border border-amber-300/90 hover:border-rose-600 flex items-center justify-center transition cursor-pointer shadow-2xs shrink-0';

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`${baseClass}${className ? ` ${className}` : ''}`}
      title={title}
      aria-label="बंद करा"
    >
      <X className="w-4 h-4" />
    </button>
  );
}
