import React from 'react';
import TrialBalance from './TrialBalance';

/**
 * तेरीज पत्रक नं - १ (नमुना 'न' — Namuna N Trial Balance)
 * Unified on the single-source-of-truth TrialBalance engine and CbsReportLayout
 * with default Statutory Auditor signature block and Namuna 'N' title/export naming.
 */
export default function TrialBalanceNamunaN() {
  return <TrialBalance variant="namuna-n" defaultSignatureMode="statutory-auditor" />;
}
