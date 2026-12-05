import React from 'react';
import { Lock } from 'lucide-react';
import { OpeningBalanceLockState } from '../hooks/useOpeningBalanceLock';

interface OpeningBalanceLockBannerProps {
  lock: OpeningBalanceLockState;
  className?: string;
}

/**
 * Standardized Freeze (Lock) banner displayed on all Opening Balance & Migration screens
 * when FinancialYears.IsOpeningBalanceLocked == true.
 */
export const OpeningBalanceLockBanner: React.FC<OpeningBalanceLockBannerProps> = ({
  lock,
  className = ''
}) => {
  if (!lock.isLocked) return null;

  const formattedDate = lock.lockedOn
    ? new Date(lock.lockedOn).toLocaleString('en-IN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : null;

  return (
    <div
      className={`mb-3 px-3.5 py-2.5 rounded-md border-2 border-amber-400 bg-amber-50 text-amber-950 shadow-xs flex items-start gap-2.5 ${className}`}
      role="alert"
    >
      <div className="mt-0.5 p-1.5 rounded-full bg-amber-200/80 text-amber-900 shrink-0">
        <Lock className="w-4 h-4" />
      </div>
      <div className="flex-1 text-xs leading-relaxed">
        <div className="font-extrabold text-amber-950 flex flex-wrap items-center gap-1.5">
          <span>
            🔒 आर्थिक वर्ष {lock.yearCode || ''} ची ३१/०३ आरंभिक शिल्लक लॉक (Freeze) केलेली आहे — फक्त पाहण्यासाठी (Read-Only)
          </span>
        </div>
        <div className="text-[11px] text-amber-900 mt-0.5">
          लॉक सुरू असताना कोणतीही आरंभिक शिल्लक जोडता, बदलता, डिलीट किंवा GL शी सिंक करता येणार नाही (सर्व्हरकडून <code>409 Conflict</code> संरक्षण सक्रिय आहे). बदल करण्यासाठी <strong>शाखानिहाय लेजर सुरुवातीची शिल्लक</strong> मधून ॲडमिनकडून तात्पुरते अनलॉक (Unfreeze) करा.
          {(lock.lockedByName || formattedDate) && (
            <span className="ml-1.5 font-semibold text-amber-800">
              [{lock.lockedByName ? `लॉक कर्ता: ${lock.lockedByName}` : ''}
              {lock.lockedByName && formattedDate ? ' • ' : ''}
              {formattedDate ? `वेळ: ${formattedDate}` : ''}]
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export default OpeningBalanceLockBanner;
