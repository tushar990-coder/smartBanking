import React from 'react';
import TrialBalance from './TrialBalance';

export interface TrialBalanceNamunaNProps {
  onClose?: () => void;
}

/**
 * तेरीज पत्रक नं - १ (नमुना 'न' — Namuna N Trial Balance)
 * Unified on the single-source-of-truth TrialBalance QuestPDF engine
 * with default Statutory Auditor signature block and Namuna 'N' title/export naming.
 */
export default function TrialBalanceNamunaN({ onClose }: TrialBalanceNamunaNProps = {}) {
  return <TrialBalance variant="namuna-n" defaultSignatureMode="statutory-auditor" onClose={onClose} />;
}
