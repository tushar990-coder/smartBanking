import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { getCachedMasterData, invalidateApiCache } from '../utils/apiCache';

export interface OpeningBalanceLockState {
  isLocked: boolean;
  loading: boolean;
  financialYearID: number | null;
  yearCode: string;
  lockedByName: string | null;
  lockedOn: string | null;
  refresh: () => Promise<void>;
}

const buildLockStatusUrl = (financialYearId?: number | null): string => {
  return financialYearId && financialYearId > 0
    ? `/api/BranchLedgerOpeningBalances/lock-status?financialYearId=${financialYearId}&light=true`
    : `/api/BranchLedgerOpeningBalances/lock-status?light=true`;
};

/**
 * Queries lightweight GET /api/BranchLedgerOpeningBalances/lock-status?light=true
 * with apiCache deduplication & synchronous initial cache read so switching
 * Opening Balance tabs never triggers redundant API calls or full-screen loaders.
 */
export function useOpeningBalanceLock(financialYearId?: number | null): OpeningBalanceLockState {
  const url = buildLockStatusUrl(financialYearId);
  const initialCached = getCachedMasterData<any>(url);

  const [isLocked, setIsLocked] = useState<boolean>(() => Boolean(initialCached?.isOpeningBalanceLocked));
  const [loading, setLoading] = useState<boolean>(() => !initialCached);
  const [resolvedFyId, setResolvedFyId] = useState<number | null>(() => initialCached?.financialYearID ?? null);
  const [yearCode, setYearCode] = useState<string>(() => initialCached?.yearCode || '');
  const [lockedByName, setLockedByName] = useState<string | null>(() => initialCached?.lockedByName || null);
  const [lockedOn, setLockedOn] = useState<string | null>(() => initialCached?.openingBalanceLockedOn || null);

  const refresh = useCallback(async (forceFresh = false) => {
    try {
      if (forceFresh) {
        invalidateApiCache('/api/branchledgeropeningbalances/lock-status');
      }
      const res = await axios.get(url, {
        headers: { 'X-Cbs-Background': '1' }
      });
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
  }, [url]);

  useEffect(() => {
    refresh(false);
    const onLockChanged = () => {
      refresh(true);
    };
    window.addEventListener('cbsOpeningBalanceLockChanged', onLockChanged);
    return () => {
      window.removeEventListener('cbsOpeningBalanceLockChanged', onLockChanged);
    };
  }, [refresh]);

  return {
    isLocked,
    loading,
    financialYearID: resolvedFyId,
    yearCode,
    lockedByName,
    lockedOn,
    refresh: () => refresh(true)
  };
}
