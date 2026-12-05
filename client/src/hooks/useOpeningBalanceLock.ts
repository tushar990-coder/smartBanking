import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';

export interface OpeningBalanceLockState {
  isLocked: boolean;
  loading: boolean;
  financialYearID: number | null;
  yearCode: string;
  lockedByName: string | null;
  lockedOn: string | null;
  refresh: () => Promise<void>;
}

/**
 * Queries GET /api/BranchLedgerOpeningBalances/lock-status to determine whether
 * the initial Financial Year's 31/03 Opening Balance is Frozen (Locked).
 * Used across all Opening Balance / Migration screens to show a clear Read-Only
 * banner and prevent accidental edits when Frozen.
 */
export function useOpeningBalanceLock(financialYearId?: number | null): OpeningBalanceLockState {
  const [isLocked, setIsLocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [resolvedFyId, setResolvedFyId] = useState<number | null>(null);
  const [yearCode, setYearCode] = useState('');
  const [lockedByName, setLockedByName] = useState<string | null>(null);
  const [lockedOn, setLockedOn] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const params = financialYearId && financialYearId > 0 ? { financialYearId } : undefined;
      const res = await axios.get('/api/BranchLedgerOpeningBalances/lock-status', { params });
      const data = res.data || {};
      setIsLocked(Boolean(data.isOpeningBalanceLocked));
      setResolvedFyId(data.financialYearID ?? null);
      setYearCode(data.yearCode || '');
      setLockedByName(data.lockedByName || null);
      setLockedOn(data.openingBalanceLockedOn || null);
    } catch {
      // Fail open on read-status check; backend still enforces 409 Conflict strictly on all writes
      setIsLocked(false);
    } finally {
      setLoading(false);
    }
  }, [financialYearId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return {
    isLocked,
    loading,
    financialYearID: resolvedFyId,
    yearCode,
    lockedByName,
    lockedOn,
    refresh
  };
}
