import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import {
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  Save,
  Settings,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  Archive,
  RotateCcw,
  Lock,
  ArrowUpDown,
  Search,
  ChevronRight,
  Check,
  SlidersHorizontal,
  GripVertical,
  X
} from 'lucide-react';
import SearchableSelect, { SearchableSelectOption } from './SearchableSelect';
import { useAuth } from '../context/AuthContext';
import { hasPermission } from '../utils/permissionUtils';

interface LoanRateOption {
  loanRateID: number;
  loanType: string;
  loanCode: string;
  shortName?: string;
  loanLedgerID?: number;
  interestLedgerID?: number;
  receivableInterestLedgerID?: number;
  overdueInterestLedgerID?: number;
}

interface SavingSchemeOption {
  settingID: number;
  schemeCode: string;
  schemeName: string;
  interestRate: number;
  postingFrequency: string;
  savingLiabilityLedgerID?: number;
  ledgerID?: number;
}

interface RdSchemeOption {
  rdSchemeID: number;
  schemeCode: string;
  schemeName: string;
  durationMonths: number;
  minimumInstallment: number;
  rdLiabilityLedgerID?: number;
}

interface ShareSchemeOption {
  shareSchemeId: number;
  schemeCode: string;
  schemeName: string;
  shareFaceValue: number;
  shareCapitalLedgerID?: number;
}

interface PigmySchemeOption {
  pigmySchemeID: number;
  schemeCode: string;
  schemeName: string;
  durationMonths?: number;
  interestRate: number;
  pigmyLiabilityLedgerID?: number;
}

interface LedgerOption {
  ledgerID: number;
  ledgerCode: string;
  ledgerName: string;
  accountType?: string;
  groupID?: number;
  groupName?: string;
  natureOfGroup?: string;
  isDepositLedger?: boolean;
  linkedSchemeSource?: string;
}

export interface DemandColumnSettingRow {
  demandColumnSettingId: number;
  sequenceOrder: number;
  columnHeaderMr: string;
  itemType: 'LOAN' | 'THRIFT_SAVING' | 'DEPOSIT_LEDGER' | 'RD' | 'PIGMY' | 'SHARE' | 'LEDGER_OTHER';
  loanRateID?: number | null;
  savingSchemeID?: number | null;
  rdSchemeID?: number | null;
  shareSchemeId?: number | null;
  pigmySchemeID?: number | null;
  principalOrDepositLedgerID?: number | null;
  interestLedgerID?: number | null;
  receivableInterestLedgerID?: number | null;
  overdueInterestLedgerID?: number | null;
  showBalanceColumn: boolean;
  includeOverduePenalInterest: boolean;
  loanIntraAllocationOrder: 'INTEREST_FIRST' | 'PRINCIPAL_FIRST';
  isContributionTarget: boolean;
  defaultAmount: number;
  isActive: boolean;
}

interface DemandColumnSettingUiRow extends DemandColumnSettingRow {
  clientKey: string;
  defaultAmountDraft: string;
}

interface DemandSettingsMasterProps {
  onNavigate?: (tab: string) => void;
  onClose?: () => void;
}

type LedgerSlotRole = 'principal' | 'interest' | 'receivable' | 'overdue';

type DragPayload =
  | { type: 'REORDER_ROW'; clientKey: string }
  | {
      type: 'CATALOG_ITEM';
      kind: 'SAVING' | 'RD' | 'PIGMY' | 'SHARE' | 'DEPOSIT_LEDGER' | 'LOAN';
      id: number;
    };

const createClientKey = () =>
  `row-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

const isDepositGroupType = (itemType: DemandColumnSettingRow['itemType']): boolean =>
  itemType !== 'LOAN';

const isContributionEligible = (itemType: DemandColumnSettingRow['itemType']): boolean =>
  itemType === 'THRIFT_SAVING' ||
  itemType === 'DEPOSIT_LEDGER' ||
  itemType === 'PIGMY' ||
  itemType === 'LEDGER_OTHER';

const toUiRow = (row: DemandColumnSettingRow, idx: number): DemandColumnSettingUiRow => ({
  ...row,
  sequenceOrder: idx + 1,
  isActive: true,
  clientKey: createClientKey(),
  defaultAmount: Number(row.defaultAmount || 0),
  defaultAmountDraft: Number(row.defaultAmount || 0) === 0 ? '' : String(Number(row.defaultAmount || 0))
});

const toPayloadRow = (row: DemandColumnSettingUiRow, seq: number): DemandColumnSettingRow => ({
  demandColumnSettingId: row.demandColumnSettingId,
  sequenceOrder: seq,
  columnHeaderMr: row.columnHeaderMr.trim(),
  itemType: row.itemType,
  loanRateID: row.itemType === 'LOAN' ? (row.loanRateID ?? null) : null,
  savingSchemeID: row.itemType === 'THRIFT_SAVING' ? (row.savingSchemeID ?? null) : null,
  rdSchemeID: row.itemType === 'RD' ? (row.rdSchemeID ?? null) : null,
  shareSchemeId: row.itemType === 'SHARE' ? (row.shareSchemeId ?? null) : null,
  pigmySchemeID: row.itemType === 'PIGMY' ? (row.pigmySchemeID ?? null) : null,
  principalOrDepositLedgerID: row.principalOrDepositLedgerID ?? null,
  interestLedgerID: row.itemType === 'LOAN' ? (row.interestLedgerID ?? null) : null,
  receivableInterestLedgerID: row.itemType === 'LOAN' ? (row.receivableInterestLedgerID ?? null) : null,
  overdueInterestLedgerID: row.itemType === 'LOAN' ? (row.overdueInterestLedgerID ?? null) : null,
  showBalanceColumn: row.itemType === 'LOAN' ? row.showBalanceColumn : false,
  includeOverduePenalInterest: row.itemType === 'LOAN' ? row.includeOverduePenalInterest : false,
  loanIntraAllocationOrder: row.loanIntraAllocationOrder || 'INTEREST_FIRST',
  isContributionTarget: isContributionEligible(row.itemType) ? row.isContributionTarget : false,
  defaultAmount: Math.max(0, Math.round((Number(row.defaultAmount) || 0) * 100) / 100),
  isActive: true
});

const serializeSnapshot = (list: DemandColumnSettingUiRow[]) =>
  JSON.stringify(list.map((r, i) => toPayloadRow(r, i + 1)));

const isCashOrBankLedger = (l?: LedgerOption): boolean => {
  if (!l) return false;
  const acctType = (l.accountType || '').trim().toLowerCase();
  return acctType.includes('cash') || acctType.includes('bank');
};

const getExpectedNatures = (
  itemType: DemandColumnSettingRow['itemType'],
  slotRole: LedgerSlotRole
): string[] => {
  if (slotRole === 'interest' || slotRole === 'overdue') return ['Income'];
  if (slotRole === 'receivable') return ['Assets'];
  if (itemType === 'LOAN') return ['Assets'];
  if (itemType === 'LEDGER_OTHER') return ['Liabilities', 'Income', 'Assets'];
  return ['Liabilities'];
};

const buildFlexibleLedgerOptions = (
  ledgers: LedgerOption[],
  itemType: DemandColumnSettingRow['itemType'],
  slotRole: LedgerSlotRole,
  clearLabel?: string
): SearchableSelectOption[] => {
  const expected = getExpectedNatures(itemType, slotRole).map((n) => n.toLowerCase());
  const nonCash = ledgers.filter((l) => !isCashOrBankLedger(l));

  // Put expected-nature and deposit-prioritized ledgers first, but allow ALL non-Cash/Bank ledgers (zero rigid locks!)
  const sorted = nonCash.slice().sort((a, b) => {
    const aMatches = expected.includes((a.natureOfGroup || '').trim().toLowerCase()) ? 1 : 0;
    const bMatches = expected.includes((b.natureOfGroup || '').trim().toLowerCase()) ? 1 : 0;
    if (aMatches !== bMatches) return bMatches - aMatches;

    if (slotRole === 'principal' && itemType !== 'LOAN') {
      const aDep = a.isDepositLedger ? 1 : 0;
      const bDep = b.isDepositLedger ? 1 : 0;
      if (aDep !== bDep) return bDep - aDep;
    }

    return a.ledgerName.localeCompare(b.ledgerName, 'mr');
  });

  const options: SearchableSelectOption[] = [];
  if (clearLabel) {
    options.push({
      value: '',
      label: clearLabel,
      subLabel: 'ऐच्छिक — निवड काढण्यासाठी क्लिक करा'
    });
  }

  sorted.forEach((l) => {
    const nat = (l.natureOfGroup || '').trim();
    const isExpected = expected.includes(nat.toLowerCase());
    const metaParts = [
      `ID: ${l.ledgerID}`,
      l.groupName || l.accountType || '',
      l.linkedSchemeSource || ''
    ].filter(Boolean);

    options.push({
      value: l.ledgerID,
      label: `${l.ledgerName} (${l.ledgerCode || l.ledgerID})`,
      subLabel: metaParts.join(' | '),
      badge: l.isDepositLedger && slotRole === 'principal' && itemType !== 'LOAN'
        ? 'ठेव लेजर'
        : (nat || 'लेजर'),
      badgeColor: isExpected
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : 'bg-amber-50 text-amber-700 border-amber-200'
    });
  });

  return options;
};

const getItemTypeMeta = (itemType: DemandColumnSettingRow['itemType']) => {
  switch (itemType) {
    case 'THRIFT_SAVING':
      return {
        shortLabel: 'बचत / संजीवनी ठेव',
        pillClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        emoji: '💰'
      };
    case 'DEPOSIT_LEDGER':
      return {
        shortLabel: 'ठेव लेजर',
        pillClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        emoji: '💰'
      };
    case 'RD':
      return {
        shortLabel: 'आवर्ती ठेव (RD)',
        pillClass: 'bg-teal-50 text-teal-800 border-teal-200',
        emoji: '🔄'
      };
    case 'PIGMY':
      return {
        shortLabel: 'पिग्मी ठेव',
        pillClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
        emoji: '🪙'
      };
    case 'SHARE':
      return {
        shortLabel: 'शेअर्स / भागभांडवल',
        pillClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
        emoji: '📜'
      };
    case 'LEDGER_OTHER':
      return {
        shortLabel: 'इतर सामान्य कपात',
        pillClass: 'bg-slate-100 text-slate-700 border-slate-200',
        emoji: '📌'
      };
    case 'LOAN':
    default:
      return {
        shortLabel: 'कर्ज वसुली',
        pillClass: 'bg-amber-50 text-amber-900 border-amber-300',
        emoji: '🏦'
      };
  }
};

const extractApiErrorMessage = (err: any, fallback: string): string => {
  const status = err?.response?.status;
  const data = err?.response?.data;

  if (typeof data === 'string' && data.trim().length > 0) return data.trim();

  if (data && typeof data === 'object') {
    const fieldErrors = data.errors && typeof data.errors === 'object'
      ? Object.values(data.errors).flat().filter((x: any) => typeof x === 'string' && x.trim().length > 0)
      : [];
    if (fieldErrors.length > 0) return fieldErrors.join(' | ');
    if (typeof data.message === 'string' && data.message.trim().length > 0) return data.message.trim();
    if (typeof data.title === 'string' && data.title.trim().length > 0) return data.title.trim();
  }

  if (status === 401) return 'तुमचे लॉगिन सत्र संपले आहे (401). कृपया पुन्हा लॉगिन करा.';
  if (status === 403) return 'संस्थेचे डिमांड सेटिंग्ज बदलण्याची परवानगी फक्त Head Office / Admin यांना आहे (403).';
  return fallback;
};

const getRowLedgerIssue = (
  row: DemandColumnSettingUiRow,
  ledgersMap: Map<number, LedgerOption>
): string | null => {
  const prin = row.principalOrDepositLedgerID ? ledgersMap.get(row.principalOrDepositLedgerID) : undefined;
  if (!prin) return 'जमा / मुद्दल लेजर निवडा';
  if (isCashOrBankLedger(prin)) return 'रोख/बँक लेजर टाळा';

  if (row.itemType === 'LOAN') {
    const intL = row.interestLedgerID ? ledgersMap.get(row.interestLedgerID) : undefined;
    if (!intL) return 'व्याज उत्पन्न लेजर निवडा';
    if (isCashOrBankLedger(intL)) return 'व्याजासाठी रोख/बँक टाळा';
  }
  return null;
};

const validateSettingsRows = (
  rows: DemandColumnSettingUiRow[],
  ledgersMap: Map<number, LedgerOption>
): string | null => {
  if (rows.length === 0) return 'कृपया किमान एक डिमांड कॉलम जोडा.';

  let contribCount = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const seq = i + 1;
    const label = r.columnHeaderMr.trim() || `क्रम ${seq}`;
    if (!r.columnHeaderMr.trim()) return `क्रम ${seq}: कॉलमचे नाव रिकामे ठेवता येत नाही.`;
    if (r.isContributionTarget) contribCount++;

    const issue = getRowLedgerIssue(r, ledgersMap);
    if (issue) {
      return `क्रम ${seq} ('${label}'): ${issue} (⚙️ बटणावर क्लिक करून लेजर निवडा).`;
    }
  }

  if (contribCount > 1) {
    return "फक्त एकच ठेव कॉलम 'वर्गणी Auto-Fill' म्हणून निवडता येतो.";
  }

  return null;
};

export default function DemandSettingsMaster({ onNavigate, onClose }: DemandSettingsMasterProps) {
  const { user } = useAuth();
  const canEditSettings = hasPermission(user?.role, 'Settings', 'Edit');

  const [rows, setRows] = useState<DemandColumnSettingUiRow[]>([]);
  const [inactiveSettings, setInactiveSettings] = useState<DemandColumnSettingRow[]>([]);
  const [suggestedDefaults, setSuggestedDefaults] = useState<DemandColumnSettingRow[]>([]);
  const [loanRates, setLoanRates] = useState<LoanRateOption[]>([]);
  const [savingSchemes, setSavingSchemes] = useState<SavingSchemeOption[]>([]);
  const [rdSchemes, setRdSchemes] = useState<RdSchemeOption[]>([]);
  const [pigmySchemes, setPigmySchemes] = useState<PigmySchemeOption[]>([]);
  const [shareSchemes, setShareSchemes] = useState<ShareSchemeOption[]>([]);
  const [depositLedgers, setDepositLedgers] = useState<LedgerOption[]>([]);
  const [ledgers, setLedgers] = useState<LedgerOption[]>([]);
  const [isConfigured, setIsConfigured] = useState(false);
  const [savedSnapshotJson, setSavedSnapshotJson] = useState<string>('[]');

  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [showArchived, setShowArchived] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [customLedgerPick, setCustomLedgerPick] = useState<string | number>('');

  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const [isOverDropZone, setIsOverDropZone] = useState<boolean>(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saveWarnings, setSaveWarnings] = useState<string[]>([]);

  const ledgersMap = useMemo(() => {
    const m = new Map<number, LedgerOption>();
    ledgers.forEach((l) => m.set(l.ledgerID, l));
    return m;
  }, [ledgers]);

  const isDirty = useMemo(() => {
    if (loading) return false;
    return serializeSnapshot(rows) !== savedSnapshotJson;
  }, [rows, savedSnapshotJson, loading]);

  // Check if any LOAN appears before any Deposit/Share row
  const hasLoanBeforeDeposit = useMemo(() => {
    let seenLoan = false;
    for (const r of rows) {
      if (r.itemType === 'LOAN') seenLoan = true;
      else if (seenLoan) return true;
    }
    return false;
  }, [rows]);

  const depositCount = useMemo(() => rows.filter((r) => isDepositGroupType(r.itemType)).length, [rows]);
  const loanCount = useMemo(() => rows.filter((r) => r.itemType === 'LOAN').length, [rows]);
  const missingLedgerRowCount = useMemo(
    () => rows.filter((r) => Boolean(getRowLedgerIssue(r, ledgersMap))).length,
    [rows, ledgersMap]
  );

  useEffect(() => {
    if (!isDirty || !canEditSettings) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty, canEditSettings]);

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await axios.get('/api/DemandSettings');
      const data = res.data || {};
      const configured = Boolean(data.isConfigured);
      setIsConfigured(configured);
      setLoanRates(data.loanRates || []);
      setSavingSchemes(data.savingSchemes || []);
      setRdSchemes(data.rdSchemes || []);
      setPigmySchemes(data.pigmySchemes || []);
      setShareSchemes(data.shareSchemes || []);
      setDepositLedgers(data.depositLedgers || []);
      setLedgers(data.ledgers || []);
      setSuggestedDefaults(data.suggestedDefaults || []);
      setInactiveSettings(Array.isArray(data.inactiveSettings) ? data.inactiveSettings : []);

      const loaded: DemandColumnSettingRow[] =
        data.settings && data.settings.length > 0
          ? data.settings
          : data.suggestedDefaults || [];

      const uiRows = loaded
        .slice()
        .sort((a, b) => a.sequenceOrder - b.sequenceOrder)
        .map((r, idx) => toUiRow(r, idx));

      setRows(uiRows);
      setSavedSnapshotJson(configured ? serializeSnapshot(uiRows) : '[]');
    } catch (err: any) {
      setError(extractApiErrorMessage(err, 'डिमांड सेटिंग्ज लोड करताना त्रुटी आली.'));
    } finally {
      setLoading(false);
    }
  };

  const resequence = (list: DemandColumnSettingUiRow[]): DemandColumnSettingUiRow[] =>
    list.map((item, idx) => ({ ...item, sequenceOrder: idx + 1 }));

  // Smart placement: Deposits insert BEFORE the first LOAN row; Loans append at the end
  const smartInsertRow = (newRow: DemandColumnSettingUiRow) => {
    setRows((prev) => {
      const copy = prev.slice();
      if (isDepositGroupType(newRow.itemType)) {
        const firstLoanIdx = copy.findIndex((r) => r.itemType === 'LOAN');
        if (firstLoanIdx === -1) {
          copy.push(newRow);
        } else {
          copy.splice(firstLoanIdx, 0, newRow);
        }
      } else {
        copy.push(newRow);
      }
      return resequence(copy);
    });
  };

  const handleSortDepositsFirst = () => {
    if (!canEditSettings) return;
    setError('');
    setSuccess('');
    setRows((prev) => {
      const deposits = prev.filter((r) => isDepositGroupType(r.itemType));
      const loans = prev.filter((r) => r.itemType === 'LOAN');
      return resequence([...deposits, ...loans]);
    });
    setSuccess('क्रम लावला: आधी खातेदाराच्या ठेवी ➔ नंतर कर्ज वसुली! बदल लागू करण्यासाठी "सेटिंग्ज जतन करा" दाबा.');
  };

  const handleApplyAutoSetup = () => {
    if (!canEditSettings || suggestedDefaults.length === 0) return;
    if (rows.length > 0) {
      const ok = window.confirm(
        'ऑटो-सेटअप सुरू केल्यास सध्याची यादी बदलून "आधी ठेवी ➔ नंतर कर्ज" या प्रमाणित क्रमाने सर्व सक्रिय योजना आपोआप भरल्या जातील. पुढे जायचे का?'
      );
      if (!ok) return;
    }
    const uiRows = suggestedDefaults
      .slice()
      .sort((a, b) => a.sequenceOrder - b.sequenceOrder)
      .map((r, idx) => toUiRow(r, idx));
    setRows(uiRows);
    setExpandedKeys({});
    setError('');
    setSaveWarnings([]);
    setSuccess('ऑटो-सेटअप लोड झाला! (आधी ठेवी ➔ नंतर कर्जे). आता कृपया "सेटिंग्ज जतन करा" वर क्लिक करा.');
  };

  const handleMove = (clientKey: string, direction: -1 | 1) => {
    if (!canEditSettings) return;
    const index = rows.findIndex((r) => r.clientKey === clientKey);
    const targetIdx = index + direction;
    if (index < 0 || targetIdx < 0 || targetIdx >= rows.length) return;
    const copy = rows.slice();
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    setRows(resequence(copy));
  };

  const clearDragState = () => {
    setDragPayload(null);
    setDropTargetIndex(null);
    setIsOverDropZone(false);
  };

  const startDrag = (e: React.DragEvent, payload: DragPayload) => {
    if (!canEditSettings) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
    } catch {
      // Ignore environments that restrict setData
    }
    setDragPayload(payload);
  };

  const insertRowAtIndex = (newRow: DemandColumnSettingUiRow, targetIndex: number) => {
    setRows((prev) => {
      const copy = prev.slice();
      const clamped = Math.max(0, Math.min(targetIndex, copy.length));
      copy.splice(clamped, 0, newRow);
      return resequence(copy);
    });
  };

  const reorderRowToIndex = (sourceClientKey: string, targetIndex: number) => {
    setRows((prev) => {
      const sourceIdx = prev.findIndex((r) => r.clientKey === sourceClientKey);
      if (sourceIdx < 0) return prev;
      const clampedTarget = Math.max(0, Math.min(targetIndex, prev.length));
      if (sourceIdx === clampedTarget || sourceIdx + 1 === clampedTarget) return prev;
      const copy = prev.slice();
      const [moved] = copy.splice(sourceIdx, 1);
      const destIdx = sourceIdx < clampedTarget ? clampedTarget - 1 : clampedTarget;
      copy.splice(destIdx, 0, moved);
      return resequence(copy);
    });
  };

  const handleDropAtIndex = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    e.stopPropagation();
    let payload: DragPayload | null = dragPayload;
    if (!payload) {
      try {
        const raw = e.dataTransfer.getData('text/plain');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && (parsed.type === 'REORDER_ROW' || parsed.type === 'CATALOG_ITEM')) {
            payload = parsed;
          }
        }
      } catch {
        payload = null;
      }
    }
    if (!canEditSettings || !payload) {
      clearDragState();
      return;
    }

    if (payload.type === 'REORDER_ROW') {
      reorderRowToIndex(payload.clientKey, targetIndex);
      clearDragState();
      return;
    }

    // CATALOG_ITEM: move existing row if already present (no duplicates), else insert new row at exact index
    const findExisting = (): DemandColumnSettingUiRow | undefined => {
      switch (payload!.kind) {
        case 'SAVING':
          return rows.find((r) => r.itemType === 'THRIFT_SAVING' && r.savingSchemeID === payload!.id);
        case 'RD':
          return rows.find((r) => r.itemType === 'RD' && r.rdSchemeID === payload!.id);
        case 'PIGMY':
          return rows.find((r) => r.itemType === 'PIGMY' && r.pigmySchemeID === payload!.id);
        case 'SHARE':
          return payload!.id > 0
            ? rows.find((r) => r.itemType === 'SHARE' && r.shareSchemeId === payload!.id)
            : rows.find((r) => r.itemType === 'SHARE' && !r.shareSchemeId);
        case 'DEPOSIT_LEDGER':
          return rows.find(
            (r) =>
              (r.itemType === 'DEPOSIT_LEDGER' || r.itemType === 'LEDGER_OTHER') &&
              r.principalOrDepositLedgerID === payload!.id
          );
        case 'LOAN':
          return rows.find((r) => r.itemType === 'LOAN' && r.loanRateID === payload!.id);
      }
    };

    const existing = findExisting();
    if (existing) {
      reorderRowToIndex(existing.clientKey, targetIndex);
      clearDragState();
      return;
    }

    const alreadyHasContrib = rows.some((r) => r.isContributionTarget);
    let newRow: DemandColumnSettingUiRow | null = null;
    let shouldExpand = false;

    if (payload.kind === 'SAVING') {
      const ss = savingSchemes.find((s) => s.settingID === payload!.id);
      if (ss) {
        const ledgerId = findValidNonCashLedger(ss.savingLiabilityLedgerID ?? ss.ledgerID);
        newRow = toUiRow(
          {
            demandColumnSettingId: 0,
            sequenceOrder: targetIndex + 1,
            columnHeaderMr: ss.schemeName || ss.schemeCode || 'बचत ठेव',
            itemType: 'THRIFT_SAVING',
            loanRateID: null,
            savingSchemeID: ss.settingID,
            rdSchemeID: null,
            pigmySchemeID: null,
            shareSchemeId: null,
            principalOrDepositLedgerID: ledgerId,
            interestLedgerID: null,
            receivableInterestLedgerID: null,
            overdueInterestLedgerID: null,
            showBalanceColumn: false,
            includeOverduePenalInterest: false,
            loanIntraAllocationOrder: 'INTEREST_FIRST',
            isContributionTarget: !alreadyHasContrib,
            defaultAmount: 0,
            isActive: true
          },
          targetIndex
        );
        shouldExpand = !ledgerId;
      }
    } else if (payload.kind === 'RD') {
      const rd = rdSchemes.find((s) => s.rdSchemeID === payload!.id);
      if (rd) {
        const ledgerId = findValidNonCashLedger(rd.rdLiabilityLedgerID);
        newRow = toUiRow(
          {
            demandColumnSettingId: 0,
            sequenceOrder: targetIndex + 1,
            columnHeaderMr: rd.schemeName || 'आर.डी. ठेव',
            itemType: 'RD',
            loanRateID: null,
            savingSchemeID: null,
            rdSchemeID: rd.rdSchemeID,
            pigmySchemeID: null,
            shareSchemeId: null,
            principalOrDepositLedgerID: ledgerId,
            interestLedgerID: null,
            receivableInterestLedgerID: null,
            overdueInterestLedgerID: null,
            showBalanceColumn: false,
            includeOverduePenalInterest: false,
            loanIntraAllocationOrder: 'INTEREST_FIRST',
            isContributionTarget: false,
            defaultAmount: Number(rd.minimumInstallment || 0),
            isActive: true
          },
          targetIndex
        );
        shouldExpand = !ledgerId;
      }
    } else if (payload.kind === 'PIGMY') {
      const pg = pigmySchemes.find((s) => s.pigmySchemeID === payload!.id);
      if (pg) {
        const ledgerId = findValidNonCashLedger(pg.pigmyLiabilityLedgerID);
        newRow = toUiRow(
          {
            demandColumnSettingId: 0,
            sequenceOrder: targetIndex + 1,
            columnHeaderMr: pg.schemeName || 'पिग्मी ठेव',
            itemType: 'PIGMY',
            loanRateID: null,
            savingSchemeID: null,
            rdSchemeID: null,
            pigmySchemeID: pg.pigmySchemeID,
            shareSchemeId: null,
            principalOrDepositLedgerID: ledgerId,
            interestLedgerID: null,
            receivableInterestLedgerID: null,
            overdueInterestLedgerID: null,
            showBalanceColumn: false,
            includeOverduePenalInterest: false,
            loanIntraAllocationOrder: 'INTEREST_FIRST',
            isContributionTarget: false,
            defaultAmount: 0,
            isActive: true
          },
          targetIndex
        );
        shouldExpand = !ledgerId;
      }
    } else if (payload.kind === 'SHARE') {
      const sh = payload.id > 0 ? shareSchemes.find((s) => s.shareSchemeId === payload!.id) : undefined;
      const ledgerId = sh ? findValidNonCashLedger(sh.shareCapitalLedgerID) : null;
      newRow = toUiRow(
        {
          demandColumnSettingId: 0,
          sequenceOrder: targetIndex + 1,
          columnHeaderMr: sh?.schemeName || 'शेअर्स',
          itemType: 'SHARE',
          loanRateID: null,
          savingSchemeID: null,
          rdSchemeID: null,
          pigmySchemeID: null,
          shareSchemeId: sh ? sh.shareSchemeId : null,
          principalOrDepositLedgerID: ledgerId,
          interestLedgerID: null,
          receivableInterestLedgerID: null,
          overdueInterestLedgerID: null,
          showBalanceColumn: false,
          includeOverduePenalInterest: false,
          loanIntraAllocationOrder: 'INTEREST_FIRST',
          isContributionTarget: false,
          defaultAmount: Number(sh?.shareFaceValue || 0),
          isActive: true
        },
        targetIndex
      );
      shouldExpand = !ledgerId;
    } else if (payload.kind === 'DEPOSIT_LEDGER') {
      const ledger = ledgersMap.get(payload.id);
      if (ledger) {
        const itemType: DemandColumnSettingRow['itemType'] = ledger.isDepositLedger
          ? 'DEPOSIT_LEDGER'
          : 'LEDGER_OTHER';
        newRow = toUiRow(
          {
            demandColumnSettingId: 0,
            sequenceOrder: targetIndex + 1,
            columnHeaderMr: ledger.ledgerName,
            itemType,
            loanRateID: null,
            savingSchemeID: null,
            rdSchemeID: null,
            pigmySchemeID: null,
            shareSchemeId: null,
            principalOrDepositLedgerID: ledger.ledgerID,
            interestLedgerID: null,
            receivableInterestLedgerID: null,
            overdueInterestLedgerID: null,
            showBalanceColumn: false,
            includeOverduePenalInterest: false,
            loanIntraAllocationOrder: 'INTEREST_FIRST',
            isContributionTarget: itemType === 'DEPOSIT_LEDGER' && !alreadyHasContrib,
            defaultAmount: 0,
            isActive: true
          },
          targetIndex
        );
      }
    } else if (payload.kind === 'LOAN') {
      const lr = loanRates.find((l) => l.loanRateID === payload!.id);
      if (lr) {
        const prinId = findValidNonCashLedger(lr.loanLedgerID);
        const intId = findValidNonCashLedger(lr.interestLedgerID);
        const recId = findValidNonCashLedger(lr.receivableInterestLedgerID);
        const ovdId = findValidNonCashLedger(lr.overdueInterestLedgerID);
        newRow = toUiRow(
          {
            demandColumnSettingId: 0,
            sequenceOrder: targetIndex + 1,
            columnHeaderMr: lr.shortName?.trim() || lr.loanType || 'कर्ज',
            itemType: 'LOAN',
            loanRateID: lr.loanRateID,
            savingSchemeID: null,
            rdSchemeID: null,
            pigmySchemeID: null,
            shareSchemeId: null,
            principalOrDepositLedgerID: prinId,
            interestLedgerID: intId,
            receivableInterestLedgerID: recId,
            overdueInterestLedgerID: ovdId,
            showBalanceColumn: true,
            includeOverduePenalInterest: false,
            loanIntraAllocationOrder: 'INTEREST_FIRST',
            isContributionTarget: false,
            defaultAmount: 0,
            isActive: true
          },
          targetIndex
        );
        shouldExpand = !prinId || !intId;
      }
    }

    if (newRow) {
      insertRowAtIndex(newRow, targetIndex);
      if (shouldExpand) {
        setExpandedKeys((p) => ({ ...p, [newRow!.clientKey]: true }));
      }
      setError('');
    }
    clearDragState();
  };

  const handleAutoFixMissingLedgers = () => {
    if (!canEditSettings) return;
    let fixedCount = 0;
    const findLedgerByKeyword = (name?: string | null): number | null => {
      const q = (name || '').trim().toLowerCase();
      if (!q) return null;
      const nonCash = ledgers.filter((l) => !isCashOrBankLedger(l));
      const exact = nonCash.find((l) => l.ledgerName.trim().toLowerCase() === q);
      if (exact) return exact.ledgerID;
      const partial = nonCash.find((l) => l.ledgerName.trim().toLowerCase().includes(q));
      return partial ? partial.ledgerID : null;
    };

    const updated = rows.map((r) => {
      const next = { ...r };
      if (r.itemType === 'THRIFT_SAVING') {
        if (!findValidNonCashLedger(next.principalOrDepositLedgerID)) {
          const ss = savingSchemes.find((s) => s.settingID === r.savingSchemeID);
          const cand =
            findValidNonCashLedger(ss?.savingLiabilityLedgerID ?? ss?.ledgerID) ||
            findLedgerByKeyword(ss?.schemeName || r.columnHeaderMr);
          if (cand) { next.principalOrDepositLedgerID = cand; fixedCount++; }
        }
      } else if (r.itemType === 'RD') {
        if (!findValidNonCashLedger(next.principalOrDepositLedgerID)) {
          const rd = rdSchemes.find((s) => s.rdSchemeID === r.rdSchemeID);
          const cand =
            findValidNonCashLedger(rd?.rdLiabilityLedgerID) ||
            findLedgerByKeyword(rd?.schemeName || r.columnHeaderMr);
          if (cand) { next.principalOrDepositLedgerID = cand; fixedCount++; }
        }
      } else if (r.itemType === 'PIGMY') {
        if (!findValidNonCashLedger(next.principalOrDepositLedgerID)) {
          const pg = pigmySchemes.find((s) => s.pigmySchemeID === r.pigmySchemeID);
          const cand =
            findValidNonCashLedger(pg?.pigmyLiabilityLedgerID) ||
            findLedgerByKeyword(pg?.schemeName || r.columnHeaderMr);
          if (cand) { next.principalOrDepositLedgerID = cand; fixedCount++; }
        }
      } else if (r.itemType === 'SHARE') {
        if (!findValidNonCashLedger(next.principalOrDepositLedgerID)) {
          const sh = r.shareSchemeId
            ? shareSchemes.find((s) => s.shareSchemeId === r.shareSchemeId)
            : shareSchemes[0];
          const cand =
            findValidNonCashLedger(sh?.shareCapitalLedgerID) ||
            findLedgerByKeyword(sh?.schemeName || 'शेअर');
          if (cand) { next.principalOrDepositLedgerID = cand; fixedCount++; }
        }
      } else if (r.itemType === 'LOAN') {
        const lr = loanRates.find((l) => l.loanRateID === r.loanRateID);
        if (!findValidNonCashLedger(next.principalOrDepositLedgerID)) {
          const cand =
            findValidNonCashLedger(lr?.loanLedgerID) ||
            findLedgerByKeyword(lr?.loanType || r.columnHeaderMr);
          if (cand) { next.principalOrDepositLedgerID = cand; fixedCount++; }
        }
        if (!findValidNonCashLedger(next.interestLedgerID)) {
          const cand = findValidNonCashLedger(lr?.interestLedgerID);
          if (cand) { next.interestLedgerID = cand; fixedCount++; }
        }
        if (!findValidNonCashLedger(next.receivableInterestLedgerID)) {
          const cand = findValidNonCashLedger(lr?.receivableInterestLedgerID);
          if (cand) { next.receivableInterestLedgerID = cand; fixedCount++; }
        }
        if (!findValidNonCashLedger(next.overdueInterestLedgerID)) {
          const cand = findValidNonCashLedger(lr?.overdueInterestLedgerID);
          if (cand) { next.overdueInterestLedgerID = cand; fixedCount++; }
        }
      }
      return next;
    });

    setRows(updated);
    if (fixedCount > 0) {
      setError('');
      setSuccess(`✨ ${fixedCount} मिसिंग लेजर आपोआप जोडले आहेत! कृपया "सेटिंग्ज जतन करा" वर क्लिक करा.`);
    } else {
      setError('काही लेजर्स आपोआप सापडले नाहीत — कृपया संबंधित ओळीवरील ⚙️ बटण दाबून लेजर निवडा.');
    }
  };

  const handleRemoveRow = (clientKey: string) => {
    if (!canEditSettings) return;
    const target = rows.find((r) => r.clientKey === clientKey);
    if (!target) return;
    if (target.demandColumnSettingId > 0) {
      const label = target.columnHeaderMr.trim() || 'हा कॉलम';
      const ok = window.confirm(
        `'${label}' डिमांड यादीतून काढायचा का? (जुन्या डिमांड व वसुली नोंदी सुरक्षित राहतील.)`
      );
      if (!ok) return;
    }
    setRows((prev) => resequence(prev.filter((r) => r.clientKey !== clientKey)));
    setExpandedKeys((prev) => {
      const next = { ...prev };
      delete next[clientKey];
      return next;
    });
  };

  const updateRow = (clientKey: string, patch: Partial<DemandColumnSettingUiRow>) => {
    if (!canEditSettings) return;
    setRows((prev) =>
      prev.map((r) => (r.clientKey === clientKey ? { ...r, ...patch } : r))
    );
  };

  const handleToggleContributionTarget = (clientKey: string) => {
    if (!canEditSettings) return;
    setRows((prev) => {
      const current = prev.find((r) => r.clientKey === clientKey);
      const nextValue = !current?.isContributionTarget;
      return prev.map((r) => ({
        ...r,
        isContributionTarget: r.clientKey === clientKey ? nextValue : false
      }));
    });
  };

  const toggleAdvanced = (clientKey: string) => {
    setExpandedKeys((prev) => ({ ...prev, [clientKey]: !prev[clientKey] }));
  };

  // --- 1-Click Catalog Toggles ---
  const findValidNonCashLedger = (id?: number | null): number | null => {
    if (!id || id <= 0) return null;
    const l = ledgersMap.get(id);
    if (!l || isCashOrBankLedger(l)) return null;
    return id;
  };

  const hasContributionTargetAlready = rows.some((r) => r.isContributionTarget);

  const handleToggleSavingScheme = (ss: SavingSchemeOption) => {
    if (!canEditSettings) return;
    const existing = rows.find((r) => r.itemType === 'THRIFT_SAVING' && r.savingSchemeID === ss.settingID);
    if (existing) {
      handleRemoveRow(existing.clientKey);
      return;
    }
    const ledgerId = findValidNonCashLedger(ss.savingLiabilityLedgerID ?? ss.ledgerID);
    const newRow = toUiRow(
      {
        demandColumnSettingId: 0,
        sequenceOrder: 1,
        columnHeaderMr: ss.schemeName || ss.schemeCode || 'बचत ठेव',
        itemType: 'THRIFT_SAVING',
        loanRateID: null,
        savingSchemeID: ss.settingID,
        rdSchemeID: null,
        pigmySchemeID: null,
        shareSchemeId: null,
        principalOrDepositLedgerID: ledgerId,
        interestLedgerID: null,
        receivableInterestLedgerID: null,
        overdueInterestLedgerID: null,
        showBalanceColumn: false,
        includeOverduePenalInterest: false,
        loanIntraAllocationOrder: 'INTEREST_FIRST',
        isContributionTarget: !hasContributionTargetAlready,
        defaultAmount: 0,
        isActive: true
      },
      rows.length
    );
    smartInsertRow(newRow);
    if (!ledgerId) setExpandedKeys((p) => ({ ...p, [newRow.clientKey]: true }));
  };

  const handleToggleRdScheme = (rd: RdSchemeOption) => {
    if (!canEditSettings) return;
    const existing = rows.find((r) => r.itemType === 'RD' && r.rdSchemeID === rd.rdSchemeID);
    if (existing) {
      handleRemoveRow(existing.clientKey);
      return;
    }
    const ledgerId = findValidNonCashLedger(rd.rdLiabilityLedgerID);
    const newRow = toUiRow(
      {
        demandColumnSettingId: 0,
        sequenceOrder: 1,
        columnHeaderMr: rd.schemeName || 'आर.डी. ठेव',
        itemType: 'RD',
        loanRateID: null,
        savingSchemeID: null,
        rdSchemeID: rd.rdSchemeID,
        pigmySchemeID: null,
        shareSchemeId: null,
        principalOrDepositLedgerID: ledgerId,
        interestLedgerID: null,
        receivableInterestLedgerID: null,
        overdueInterestLedgerID: null,
        showBalanceColumn: false,
        includeOverduePenalInterest: false,
        loanIntraAllocationOrder: 'INTEREST_FIRST',
        isContributionTarget: false,
        defaultAmount: Number(rd.minimumInstallment || 0),
        isActive: true
      },
      rows.length
    );
    smartInsertRow(newRow);
    if (!ledgerId) setExpandedKeys((p) => ({ ...p, [newRow.clientKey]: true }));
  };

  const handleTogglePigmyScheme = (pg: PigmySchemeOption) => {
    if (!canEditSettings) return;
    const existing = rows.find((r) => r.itemType === 'PIGMY' && r.pigmySchemeID === pg.pigmySchemeID);
    if (existing) {
      handleRemoveRow(existing.clientKey);
      return;
    }
    const ledgerId = findValidNonCashLedger(pg.pigmyLiabilityLedgerID);
    const newRow = toUiRow(
      {
        demandColumnSettingId: 0,
        sequenceOrder: 1,
        columnHeaderMr: pg.schemeName || 'पिग्मी ठेव',
        itemType: 'PIGMY',
        loanRateID: null,
        savingSchemeID: null,
        rdSchemeID: null,
        pigmySchemeID: pg.pigmySchemeID,
        shareSchemeId: null,
        principalOrDepositLedgerID: ledgerId,
        interestLedgerID: null,
        receivableInterestLedgerID: null,
        overdueInterestLedgerID: null,
        showBalanceColumn: false,
        includeOverduePenalInterest: false,
        loanIntraAllocationOrder: 'INTEREST_FIRST',
        isContributionTarget: false,
        defaultAmount: 0,
        isActive: true
      },
      rows.length
    );
    smartInsertRow(newRow);
    if (!ledgerId) setExpandedKeys((p) => ({ ...p, [newRow.clientKey]: true }));
  };

  const handleToggleShareScheme = (sh?: ShareSchemeOption) => {
    if (!canEditSettings) return;
    const existing = sh
      ? rows.find((r) => r.itemType === 'SHARE' && r.shareSchemeId === sh.shareSchemeId)
      : rows.find((r) => r.itemType === 'SHARE' && !r.shareSchemeId);
    if (existing) {
      handleRemoveRow(existing.clientKey);
      return;
    }
    const ledgerId = sh ? findValidNonCashLedger(sh.shareCapitalLedgerID) : null;
    const newRow = toUiRow(
      {
        demandColumnSettingId: 0,
        sequenceOrder: 1,
        columnHeaderMr: sh?.schemeName || 'शेअर्स',
        itemType: 'SHARE',
        loanRateID: null,
        savingSchemeID: null,
        rdSchemeID: null,
        pigmySchemeID: null,
        shareSchemeId: sh ? sh.shareSchemeId : null,
        principalOrDepositLedgerID: ledgerId,
        interestLedgerID: null,
        receivableInterestLedgerID: null,
        overdueInterestLedgerID: null,
        showBalanceColumn: false,
        includeOverduePenalInterest: false,
        loanIntraAllocationOrder: 'INTEREST_FIRST',
        isContributionTarget: false,
        defaultAmount: Number(sh?.shareFaceValue || 0),
        isActive: true
      },
      rows.length
    );
    smartInsertRow(newRow);
    if (!ledgerId) setExpandedKeys((p) => ({ ...p, [newRow.clientKey]: true }));
  };

  const handleToggleLoanScheme = (lr: LoanRateOption) => {
    if (!canEditSettings) return;
    const existing = rows.find((r) => r.itemType === 'LOAN' && r.loanRateID === lr.loanRateID);
    if (existing) {
      handleRemoveRow(existing.clientKey);
      return;
    }
    const prinId = findValidNonCashLedger(lr.loanLedgerID);
    const intId = findValidNonCashLedger(lr.interestLedgerID);
    const recId = findValidNonCashLedger(lr.receivableInterestLedgerID);
    const ovdId = findValidNonCashLedger(lr.overdueInterestLedgerID);

    const newRow = toUiRow(
      {
        demandColumnSettingId: 0,
        sequenceOrder: rows.length + 1,
        columnHeaderMr: lr.shortName?.trim() || lr.loanType || 'कर्ज',
        itemType: 'LOAN',
        loanRateID: lr.loanRateID,
        savingSchemeID: null,
        rdSchemeID: null,
        pigmySchemeID: null,
        shareSchemeId: null,
        principalOrDepositLedgerID: prinId,
        interestLedgerID: intId,
        receivableInterestLedgerID: recId,
        overdueInterestLedgerID: ovdId,
        showBalanceColumn: true,
        includeOverduePenalInterest: false,
        loanIntraAllocationOrder: 'INTEREST_FIRST',
        isContributionTarget: false,
        defaultAmount: 0,
        isActive: true
      },
      rows.length
    );
    smartInsertRow(newRow);
    if (!prinId || !intId) setExpandedKeys((p) => ({ ...p, [newRow.clientKey]: true }));
  };

  const handleAddCustomLedger = (ledgerVal: string | number) => {
    if (!canEditSettings || !ledgerVal) return;
    const lid = Number(ledgerVal);
    const ledger = ledgersMap.get(lid);
    if (!ledger) return;

    const alreadyUsed = rows.some(
      (r) =>
        (r.itemType === 'DEPOSIT_LEDGER' || r.itemType === 'LEDGER_OTHER') &&
        r.principalOrDepositLedgerID === lid
    );
    if (alreadyUsed) {
      setError(`'${ledger.ledgerName}' हे लेजर आधीच डिमांड यादीत जोडलेले आहे.`);
      setCustomLedgerPick('');
      return;
    }

    const itemType: DemandColumnSettingRow['itemType'] = ledger.isDepositLedger
      ? 'DEPOSIT_LEDGER'
      : 'LEDGER_OTHER';

    const newRow = toUiRow(
      {
        demandColumnSettingId: 0,
        sequenceOrder: 1,
        columnHeaderMr: ledger.ledgerName,
        itemType,
        loanRateID: null,
        savingSchemeID: null,
        rdSchemeID: null,
        pigmySchemeID: null,
        shareSchemeId: null,
        principalOrDepositLedgerID: lid,
        interestLedgerID: null,
        receivableInterestLedgerID: null,
        overdueInterestLedgerID: null,
        showBalanceColumn: false,
        includeOverduePenalInterest: false,
        loanIntraAllocationOrder: 'INTEREST_FIRST',
        isContributionTarget: itemType === 'DEPOSIT_LEDGER' && !hasContributionTargetAlready,
        defaultAmount: 0,
        isActive: true
      },
      rows.length
    );
    smartInsertRow(newRow);
    setCustomLedgerPick('');
    setError('');
  };

  const handleRestoreArchived = (arch: DemandColumnSettingRow) => {
    if (!canEditSettings) return;
    const restored = toUiRow(
      {
        ...arch,
        isActive: true,
        isContributionTarget: arch.isContributionTarget && !hasContributionTargetAlready
      },
      rows.length
    );
    smartInsertRow(restored);
    setInactiveSettings((prev) =>
      prev.filter((x) => x.demandColumnSettingId !== arch.demandColumnSettingId)
    );
    setSuccess(`'${arch.columnHeaderMr}' पुन्हा जोडले आहे. कायम करण्यासाठी "सेटिंग्ज जतन करा" दाबा.`);
  };

  const handleSave = async () => {
    if (!canEditSettings) return;
    setError('');
    setSuccess('');
    setSaveWarnings([]);

    const validationErr = validateSettingsRows(rows, ledgersMap);
    if (validationErr) {
      setError(validationErr);
      // Auto-expand any rows that have ledger issues so user can fix them immediately
      const autoExpand: Record<string, boolean> = {};
      rows.forEach((r) => {
        if (getRowLedgerIssue(r, ledgersMap)) autoExpand[r.clientKey] = true;
      });
      if (Object.keys(autoExpand).length > 0) {
        setExpandedKeys((prev) => ({ ...prev, ...autoExpand }));
      }
      return;
    }

    setSaving(true);
    try {
      const payload = {
        items: rows.map((r, idx) => toPayloadRow(r, idx + 1))
      };
      const res = await axios.put('/api/DemandSettings', payload);
      const savedSettings: DemandColumnSettingRow[] = res.data?.settings || [];
      const savedInactive: DemandColumnSettingRow[] = res.data?.inactiveSettings || [];
      const warningsList: string[] = Array.isArray(res.data?.warnings) ? res.data.warnings : [];

      const uiRows = savedSettings
        .slice()
        .sort((a, b) => a.sequenceOrder - b.sequenceOrder)
        .map((r, idx) => toUiRow(r, idx));

      setRows(uiRows);
      setInactiveSettings(savedInactive);
      setIsConfigured(true);
      setSavedSnapshotJson(serializeSnapshot(uiRows));
      setSaveWarnings(warningsList);
      setSuccess(res.data?.message || 'डिमांड सेटिंग्ज यशस्वीरीत्या जतन केल्या आहेत!');
    } catch (err: any) {
      setError(extractApiErrorMessage(err, 'डिमांड सेटिंग्ज जतन करताना त्रुटी आली.'));
    } finally {
      setSaving(false);
    }
  };

  // Custom ledger dropdown options (non-Cash/Bank, Deposit ledgers first)
  const customLedgerOptions = useMemo(() => {
    const usedCustomIds = new Set(
      rows
        .filter((r) => r.itemType === 'DEPOSIT_LEDGER' || r.itemType === 'LEDGER_OTHER')
        .map((r) => r.principalOrDepositLedgerID)
        .filter(Boolean)
    );
    return ledgers
      .filter((l) => !isCashOrBankLedger(l) && !usedCustomIds.has(l.ledgerID))
      .slice()
      .sort((a, b) => {
        const aDep = a.isDepositLedger ? 1 : 0;
        const bDep = b.isDepositLedger ? 1 : 0;
        if (aDep !== bDep) return bDep - aDep;
        return a.ledgerName.localeCompare(b.ledgerName, 'mr');
      })
      .map((l): SearchableSelectOption => ({
        value: l.ledgerID,
        label: `${l.ledgerName} (${l.ledgerCode || l.ledgerID})`,
        subLabel: [l.groupName || l.accountType || '', l.linkedSchemeSource || ''].filter(Boolean).join(' | '),
        badge: l.isDepositLedger ? 'ठेव लेजर' : (l.natureOfGroup || 'लेजर'),
        badgeColor: l.isDepositLedger
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : 'bg-slate-100 text-slate-600 border-slate-200'
      }));
  }, [ledgers, rows]);

  // Deposit ledgers not already represented by a Saving/RD/Pigmy/Share scheme (quick-pick chips)
  const standaloneDepositLedgers = useMemo(() => {
    const schemeLedgerIds = new Set<number>();
    savingSchemes.forEach((s) => {
      const id = s.savingLiabilityLedgerID || s.ledgerID;
      if (id) schemeLedgerIds.add(id);
    });
    rdSchemes.forEach((r) => { if (r.rdLiabilityLedgerID) schemeLedgerIds.add(r.rdLiabilityLedgerID); });
    pigmySchemes.forEach((p) => { if (p.pigmyLiabilityLedgerID) schemeLedgerIds.add(p.pigmyLiabilityLedgerID); });
    shareSchemes.forEach((s) => { if (s.shareCapitalLedgerID) schemeLedgerIds.add(s.shareCapitalLedgerID); });

    return depositLedgers.filter(
      (d) =>
        !schemeLedgerIds.has(d.ledgerID) &&
        !(d.groupName || '').includes('देणे') &&
        !(d.ledgerName || '').includes('अनामत')
    ).slice(0, 8);
  }, [depositLedgers, savingSchemes, rdSchemes, pigmySchemes, shareSchemes]);

  const searchQ = pickerSearch.trim().toLowerCase();
  const matchesSearch = (text?: string) => !searchQ || (text || '').toLowerCase().includes(searchQ);

  if (loading) {
    return (
      <div className="p-8 text-center text-slate-500 font-medium">
        डिमांड सेटिंग्ज लोड होत आहेत...
      </div>
    );
  }

  return (
    <div className="cbs-page-canvas p-2 sm:p-3 space-y-3 rounded-lg">
      {/* 1. Header & Action Bar */}
      <div className="cbs-top-banner p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-[#5A1A14] to-[#B44814] text-white shadow-sm">
              <Settings className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[#4A1410]">
                  कर्मचारी पगार डिमांड सेटिंग्ज
                </h2>
                {!isConfigured && (
                  <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                    प्रथम सेटअप
                  </span>
                )}
                {isDirty && canEditSettings && (
                  <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-orange-100 text-orange-800 border border-orange-200 animate-pulse">
                    बदल जतन बाकी
                  </span>
                )}
                {!canEditSettings && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                    <Lock className="w-3 h-3" /> Read-Only
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                डावीकडून योजना टिक करा — <strong className="text-emerald-700">आधी खातेदाराच्या ठेवी</strong> आणि नंतर <strong className="text-amber-800">कर्ज वसुली</strong> आपोआप लावली जाईल.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEditSettings && rows.length > 1 && (
              <button
                type="button"
                onClick={handleSortDepositsFirst}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-lg border transition-colors ${
                  hasLoanBeforeDeposit
                    ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700 shadow-sm'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                }`}
                title="सर्व ठेवी व शेअर्स वर (क्रम 1, 2...) आणि सर्व कर्जे खाली लावा"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                आधी ठेवी ➔ नंतर कर्ज
              </button>
            )}

            {canEditSettings && suggestedDefaults.length > 0 && (
              <button
                type="button"
                onClick={handleApplyAutoSetup}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                ऑटो-सेटअप
              </button>
            )}

            {inactiveSettings.length > 0 && (
              <button
                type="button"
                onClick={() => setShowArchived((s) => !s)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100 transition-colors"
              >
                <Archive className="w-3.5 h-3.5" />
                निष्क्रिय ({inactiveSettings.length})
              </button>
            )}

            {canEditSettings && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-[#7c1d23] text-white hover:bg-[#64171c] disabled:opacity-60 shadow-sm transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'जतन होत आहे...' : 'सेटिंग्ज जतन करा'}
              </button>
            )}

            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('employee-demand')}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors"
              >
                डिमांड फॉर्म
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
            {onClose && <CbsFormCloseButton onClose={onClose} variant="light" />}
          </div>
        </div>

        {/* Interactive Excel-Style Live Demand Sheet Preview (Horizontal Drag & Drop) */}
        <div className="mt-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
              <GripVertical className="w-3.5 h-3.5 text-[#7c1d23]" />
              लाईव्ह डिमांड पत्रक प्रिव्ह्यू — कॉलम हेडर्स माउसने डावीकडे ↔ उजवीकडे ड्रॅग करून क्रम बदला
            </span>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
              {canEditSettings && missingLedgerRowCount > 0 && (
                <button
                  type="button"
                  onClick={handleAutoFixMissingLedgers}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[10.5px] font-bold cursor-pointer transition-colors"
                >
                  <Sparkles className="w-3 h-3 text-amber-700" />
                  मिसिंग लेजर्स ऑटो-जोडा ({missingLedgerRowCount})
                </button>
              )}
              <span className="text-emerald-700">💰 ठेवी: {depositCount}</span>
              <span className="text-amber-800">🏦 कर्जे: {loanCount}</span>
            </div>
          </div>

          {rows.length === 0 ? (
            <div
              onDragOver={(e) => {
                if (!canEditSettings) return;
                e.preventDefault();
                setIsOverDropZone(true);
                setDropTargetIndex(0);
              }}
              onDragLeave={() => setIsOverDropZone(false)}
              onDrop={(e) => handleDropAtIndex(e, 0)}
              className={`rounded-lg border-2 border-dashed px-4 py-3 text-center text-xs font-medium transition-colors ${
                isOverDropZone && dropTargetIndex === 0
                  ? 'border-[#7c1d23] bg-amber-50 text-[#7c1d23]'
                  : 'border-slate-300 bg-slate-50 text-slate-500'
              }`}
            >
              डाव्या यादीतून योजना येथे ड्रॅग करून सोडा किंवा क्लिक करा...
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-300 bg-white shadow-2xs">
              <table className="w-full text-[11px] border-collapse min-w-max">
                <thead>
                  <tr className="border-b border-slate-300">
                    <th
                      rowSpan={2}
                      className="px-2 py-1.5 bg-slate-100 text-slate-700 font-bold border-r border-slate-300 text-center w-10 whitespace-nowrap"
                    >
                      अ.क्र.
                    </th>
                    <th
                      rowSpan={2}
                      className="px-2.5 py-1.5 bg-slate-100 text-slate-700 font-bold border-r border-slate-300 text-left whitespace-nowrap"
                    >
                      खातेदार नाव
                    </th>
                    {rows.map((r, idx) => {
                      const isDep = isDepositGroupType(r.itemType);
                      const isLoan = r.itemType === 'LOAN';
                      const isDraggingThis =
                        dragPayload?.type === 'REORDER_ROW' && dragPayload.clientKey === r.clientKey;
                      const isTarget = dropTargetIndex === idx;
                      return (
                        <th
                          key={`pv-h1-${r.clientKey}`}
                          colSpan={isLoan ? (r.showBalanceColumn ? 3 : 2) : 1}
                          rowSpan={isLoan ? 1 : 2}
                          draggable={canEditSettings}
                          onDragStart={(e) => startDrag(e, { type: 'REORDER_ROW', clientKey: r.clientKey })}
                          onDragOver={(e) => {
                            if (!canEditSettings) return;
                            e.preventDefault();
                            setDropTargetIndex(idx);
                          }}
                          onDrop={(e) => handleDropAtIndex(e, idx)}
                          onDragEnd={clearDragState}
                          title={canEditSettings ? 'क्रम बदलण्यासाठी डावीकडे किंवा उजवीकडे ड्रॅग करा' : undefined}
                          className={`px-2 py-1 border-r border-slate-300 text-center whitespace-nowrap select-none transition-all ${
                            canEditSettings ? 'cursor-grab active:cursor-grabbing' : ''
                          } ${
                            isDep
                              ? 'bg-emerald-50 text-emerald-900'
                              : 'bg-amber-50 text-amber-950'
                          } ${isDraggingThis ? 'opacity-45' : ''} ${
                            isTarget ? 'border-l-4 border-l-[#7c1d23] ring-1 ring-inset ring-[#7c1d23]/30' : ''
                          }`}
                        >
                          <div className="inline-flex items-center justify-center gap-1 font-bold">
                            {canEditSettings && <GripVertical className="w-3 h-3 opacity-55 shrink-0" />}
                            <span>{isDep ? '💰' : '🏦'}</span>
                            <span>
                              {idx + 1}. {r.columnHeaderMr.trim() || '(नाव रिकामे)'}
                            </span>
                            {r.isContributionTarget && (
                              <span className="text-[10px] text-emerald-700" title="वर्गणी Auto-Fill">
                                ★
                              </span>
                            )}
                            {canEditSettings && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveRow(r.clientKey);
                                }}
                                onDragStart={(e) => e.preventDefault()}
                                className="ml-0.5 p-0.5 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-700 cursor-pointer"
                                title="हा कॉलम काढा"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </th>
                      );
                    })}
                    <th
                      rowSpan={2}
                      onDragOver={(e) => {
                        if (!canEditSettings) return;
                        e.preventDefault();
                        setDropTargetIndex(rows.length);
                      }}
                      onDrop={(e) => handleDropAtIndex(e, rows.length)}
                      className={`px-2.5 py-1.5 bg-slate-800 text-white font-bold text-right whitespace-nowrap transition-all ${
                        dropTargetIndex === rows.length ? 'border-l-4 border-l-amber-400' : ''
                      }`}
                    >
                      एकूण कपात ₹
                    </th>
                  </tr>
                  <tr className="border-b border-slate-300">
                    {rows.map((r) =>
                      r.itemType === 'LOAN' ? (
                        <React.Fragment key={`pv-h2-${r.clientKey}`}>
                          <th className="px-1.5 py-0.5 bg-amber-100/70 text-amber-950 font-semibold text-[10px] border-r border-slate-200 whitespace-nowrap">
                            मुद्दल
                          </th>
                          <th className="px-1.5 py-0.5 bg-amber-100/70 text-amber-950 font-semibold text-[10px] border-r border-slate-200 whitespace-nowrap">
                            व्याज
                          </th>
                          {r.showBalanceColumn && (
                            <th className="px-1.5 py-0.5 bg-amber-200/60 text-amber-950 font-semibold text-[10px] border-r border-slate-300 whitespace-nowrap">
                              बाकी
                            </th>
                          )}
                        </React.Fragment>
                      ) : null
                    )}
                  </tr>
                </thead>
                <tbody>
                  <tr className="text-[10.5px] text-slate-500 italic bg-slate-50/40">
                    <td className="px-2 py-1 text-center border-r border-slate-200 font-mono">1</td>
                    <td className="px-2.5 py-1 border-r border-slate-200 whitespace-nowrap">नमुना कर्मचारी नाव</td>
                    {rows.map((r) =>
                      r.itemType === 'LOAN' ? (
                        <React.Fragment key={`pv-s-${r.clientKey}`}>
                          <td className="px-1.5 py-1 text-right font-mono border-r border-slate-200">₹2,000</td>
                          <td className="px-1.5 py-1 text-right font-mono border-r border-slate-200">₹450</td>
                          {r.showBalanceColumn && (
                            <td className="px-1.5 py-1 text-right font-mono border-r border-slate-300 text-amber-800/80">
                              ₹45,000
                            </td>
                          )}
                        </React.Fragment>
                      ) : (
                        <td
                          key={`pv-s-${r.clientKey}`}
                          className="px-2 py-1 text-right font-mono border-r border-slate-200"
                        >
                          ₹{Number(r.defaultAmount || 500).toLocaleString('en-IN')}
                        </td>
                      )
                    )}
                    <td className="px-2.5 py-1 text-right font-mono font-bold not-italic text-slate-700 bg-slate-100/70">
                      ₹
                      {rows
                        .reduce(
                          (acc, r) =>
                            acc + (r.itemType === 'LOAN' ? 2450 : Number(r.defaultAmount || 500)),
                          0
                        )
                        .toLocaleString('en-IN')}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {hasLoanBeforeDeposit && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                सध्या कर्ज कॉलम ठेवीच्या आधी आलेला आहे — पगार कमी आल्यास कर्ज आधी वसुली होईल.
              </span>
              {canEditSettings && (
                <button
                  type="button"
                  onClick={handleSortDepositsFirst}
                  className="px-2.5 py-1 rounded bg-emerald-600 text-white font-bold text-[11px] hover:bg-emerald-700"
                >
                  १-क्लिक: आधी ठेवी ➔ नंतर कर्ज लावा
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Feedback Banners */}
      {error && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div className="flex-1">{error}</div>
        </div>
      )}

      {success && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div className="flex-1">{success}</div>
        </div>
      )}

      {saveWarnings.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
          <div className="font-bold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            सेटिंग्ज सुरक्षितपणे जतन झाल्या — काही सौम्य सूचना:
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
            {saveWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Archived Settings Drawer */}
      {showArchived && inactiveSettings.length > 0 && (
        <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <Archive className="w-3.5 h-3.5" />
              पूर्वीचे निष्क्रिय केलेले डिमांड कॉलम्स ({inactiveSettings.length})
            </h3>
            <button
              type="button"
              onClick={() => setShowArchived(false)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              बंद करा
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {inactiveSettings.map((arch) => {
              const meta = getItemTypeMeta(arch.itemType);
              return (
                <div
                  key={arch.demandColumnSettingId}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs"
                >
                  <span>{meta.emoji}</span>
                  <span className="font-semibold text-slate-800">{arch.columnHeaderMr}</span>
                  <span className="text-[10px] text-slate-400">({meta.shortLabel})</span>
                  {canEditSettings && (
                    <button
                      type="button"
                      onClick={() => handleRestoreArchived(arch)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 font-bold text-[11px]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      पुन्हा जोडा
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. Main 2-Panel Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT PANEL: 1-Click Scheme Catalog (Deposits First, Loans Second) */}
        <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-3 bg-slate-50 border-b border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-800">
                १-क्लिक योजना निवड
              </h3>
              <span className="text-[11px] text-slate-500 font-medium">
                टिक करा किंवा उजवीकडे ड्रॅग करा
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder="योजना शोधा (उदा. संजीवनी, RD, साधारण कर्ज)..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#7c1d23]/20 focus:border-[#7c1d23]"
              />
            </div>
          </div>

          <div className="p-3 space-y-4 max-h-[680px] overflow-y-auto">
            {/* Group A: Deposits & Shares (Priority 1) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200/70">
                <span className="text-xs font-bold text-emerald-900">
                  💰 टप्पा १: खातेदाराच्या ठेवी व शेअर्स
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                  प्रथम प्राधान्य
                </span>
              </div>

              <div className="space-y-1.5">
                {/* Saving / Thrift Schemes */}
                {savingSchemes
                  .filter((s) => matchesSearch(s.schemeName) || matchesSearch(s.schemeCode))
                  .map((ss) => {
                    const checked = rows.some(
                      (r) => r.itemType === 'THRIFT_SAVING' && r.savingSchemeID === ss.settingID
                    );
                    return (
                      <button
                        key={`sav-${ss.settingID}`}
                        type="button"
                        draggable={canEditSettings}
                        onDragStart={(e) => startDrag(e, { type: 'CATALOG_ITEM', kind: 'SAVING', id: ss.settingID })}
                        onDragEnd={clearDragState}
                        disabled={!canEditSettings}
                        onClick={() => handleToggleSavingScheme(ss)}
                        className={`w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition-all ${
                          canEditSettings ? 'cursor-grab active:cursor-grabbing' : ''
                        } ${
                          checked
                            ? 'bg-emerald-50/90 border-emerald-400 text-emerald-950 font-bold shadow-xs'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/30'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {canEditSettings && <GripVertical className="w-3 h-3 text-slate-400 shrink-0" />}
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                              checked
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <span className="truncate">{ss.schemeName || ss.schemeCode}</span>
                        </div>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 shrink-0">
                          बचत ठेव
                        </span>
                      </button>
                    );
                  })}

                {/* RD Schemes */}
                {rdSchemes
                  .filter((rd) => matchesSearch(rd.schemeName) || matchesSearch(rd.schemeCode))
                  .map((rd) => {
                    const checked = rows.some(
                      (r) => r.itemType === 'RD' && r.rdSchemeID === rd.rdSchemeID
                    );
                    return (
                      <button
                        key={`rd-${rd.rdSchemeID}`}
                        type="button"
                        draggable={canEditSettings}
                        onDragStart={(e) => startDrag(e, { type: 'CATALOG_ITEM', kind: 'RD', id: rd.rdSchemeID })}
                        onDragEnd={clearDragState}
                        disabled={!canEditSettings}
                        onClick={() => handleToggleRdScheme(rd)}
                        className={`w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition-all ${
                          canEditSettings ? 'cursor-grab active:cursor-grabbing' : ''
                        } ${
                          checked
                            ? 'bg-teal-50/90 border-teal-400 text-teal-950 font-bold'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-teal-300 hover:bg-teal-50/30'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {canEditSettings && <GripVertical className="w-3 h-3 text-slate-400 shrink-0" />}
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                              checked
                                ? 'bg-teal-600 border-teal-600 text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <span className="truncate">{rd.schemeName}</span>
                        </div>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 shrink-0">
                          RD
                        </span>
                      </button>
                    );
                  })}

                {/* Pigmy Schemes */}
                {pigmySchemes
                  .filter((pg) => matchesSearch(pg.schemeName) || matchesSearch(pg.schemeCode))
                  .map((pg) => {
                    const checked = rows.some(
                      (r) => r.itemType === 'PIGMY' && r.pigmySchemeID === pg.pigmySchemeID
                    );
                    return (
                      <button
                        key={`pg-${pg.pigmySchemeID}`}
                        type="button"
                        draggable={canEditSettings}
                        onDragStart={(e) => startDrag(e, { type: 'CATALOG_ITEM', kind: 'PIGMY', id: pg.pigmySchemeID })}
                        onDragEnd={clearDragState}
                        disabled={!canEditSettings}
                        onClick={() => handleTogglePigmyScheme(pg)}
                        className={`w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition-all ${
                          canEditSettings ? 'cursor-grab active:cursor-grabbing' : ''
                        } ${
                          checked
                            ? 'bg-cyan-50/90 border-cyan-400 text-cyan-950 font-bold'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-cyan-300 hover:bg-cyan-50/30'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {canEditSettings && <GripVertical className="w-3 h-3 text-slate-400 shrink-0" />}
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                              checked
                                ? 'bg-cyan-600 border-cyan-600 text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <span className="truncate">{pg.schemeName}</span>
                        </div>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-100 text-cyan-800 shrink-0">
                          पिग्मी
                        </span>
                      </button>
                    );
                  })}

                {/* Share Schemes */}
                {shareSchemes.length > 0 ? (
                  shareSchemes
                    .filter((sh) => matchesSearch(sh.schemeName) || matchesSearch(sh.schemeCode))
                    .map((sh) => {
                      const checked = rows.some(
                        (r) => r.itemType === 'SHARE' && r.shareSchemeId === sh.shareSchemeId
                      );
                      return (
                        <button
                          key={`sh-${sh.shareSchemeId}`}
                          type="button"
                          draggable={canEditSettings}
                          onDragStart={(e) => startDrag(e, { type: 'CATALOG_ITEM', kind: 'SHARE', id: sh.shareSchemeId })}
                          onDragEnd={clearDragState}
                          disabled={!canEditSettings}
                          onClick={() => handleToggleShareScheme(sh)}
                          className={`w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition-all ${
                            canEditSettings ? 'cursor-grab active:cursor-grabbing' : ''
                          } ${
                            checked
                              ? 'bg-indigo-50/90 border-indigo-400 text-indigo-950 font-bold'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/30'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {canEditSettings && <GripVertical className="w-3 h-3 text-slate-400 shrink-0" />}
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                                checked
                                  ? 'bg-indigo-600 border-indigo-600 text-white'
                                  : 'bg-white border-slate-300'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <span className="truncate">{sh.schemeName}</span>
                          </div>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 shrink-0">
                            शेअर्स
                          </span>
                        </button>
                      );
                    })
                ) : (
                  matchesSearch('शेअर्स shares') && (
                    <button
                      type="button"
                      draggable={canEditSettings}
                      onDragStart={(e) => startDrag(e, { type: 'CATALOG_ITEM', kind: 'SHARE', id: 0 })}
                      onDragEnd={clearDragState}
                      disabled={!canEditSettings}
                      onClick={() => handleToggleShareScheme(undefined)}
                      className={`w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition-all ${
                        canEditSettings ? 'cursor-grab active:cursor-grabbing' : ''
                      } ${
                        rows.some((r) => r.itemType === 'SHARE' && !r.shareSchemeId)
                          ? 'bg-indigo-50/90 border-indigo-400 text-indigo-950 font-bold'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-indigo-300'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        {canEditSettings && <GripVertical className="w-3 h-3 text-slate-400 shrink-0" />}
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                            rows.some((r) => r.itemType === 'SHARE' && !r.shareSchemeId)
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : 'bg-white border-slate-300'
                          }`}
                        >
                          {rows.some((r) => r.itemType === 'SHARE' && !r.shareSchemeId) && (
                            <Check className="w-3 h-3" />
                          )}
                        </span>
                        <span>शेअर्स / भागभांडवल</span>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                        शेअर्स
                      </span>
                    </button>
                  )
                )}

                {/* Standalone Deposit Ledgers */}
                {standaloneDepositLedgers
                  .filter((d) => matchesSearch(d.ledgerName) || matchesSearch(d.ledgerCode))
                  .map((depL) => {
                    const existing = rows.find(
                      (r) =>
                        (r.itemType === 'DEPOSIT_LEDGER' || r.itemType === 'LEDGER_OTHER') &&
                        r.principalOrDepositLedgerID === depL.ledgerID
                    );
                    const checked = Boolean(existing);
                    return (
                      <button
                        key={`dep-${depL.ledgerID}`}
                        type="button"
                        draggable={canEditSettings}
                        onDragStart={(e) => startDrag(e, { type: 'CATALOG_ITEM', kind: 'DEPOSIT_LEDGER', id: depL.ledgerID })}
                        onDragEnd={clearDragState}
                        disabled={!canEditSettings}
                        onClick={() => {
                          if (existing) handleRemoveRow(existing.clientKey);
                          else handleAddCustomLedger(depL.ledgerID);
                        }}
                        className={`w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition-all ${
                          canEditSettings ? 'cursor-grab active:cursor-grabbing' : ''
                        } ${
                          checked
                            ? 'bg-emerald-50/90 border-emerald-400 text-emerald-950 font-bold'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/30'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {canEditSettings && <GripVertical className="w-3 h-3 text-slate-400 shrink-0" />}
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                              checked
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <span className="truncate">{depL.ledgerName}</span>
                        </div>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                          ठेव लेजर
                        </span>
                      </button>
                    );
                  })}
              </div>

              {/* Add any custom Deposit / General Ledger */}
              {canEditSettings && (
                <div className="pt-1.5">
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1 flex items-center gap-1">
                    <Plus className="w-3 h-3 text-emerald-600" />
                    इतर ठेव किंवा सामान्य लेजर जोडा:
                  </label>
                  <SearchableSelect
                    options={customLedgerOptions}
                    value={customLedgerPick}
                    onChange={(val) => handleAddCustomLedger(val)}
                    placeholder="लेजर शोधा व क्लिक करा..."
                  />
                </div>
              )}
            </div>

            {/* Group B: Loan Recovery Schemes (Priority 2) */}
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-amber-50 border border-amber-200">
                <span className="text-xs font-bold text-amber-950">
                  🏦 टप्पा २: कर्ज वसुली योजना
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-700 text-white">
                  ठेवींनंतर
                </span>
              </div>

              <div className="space-y-1.5">
                {loanRates
                  .filter(
                    (lr) =>
                      matchesSearch(lr.loanType) ||
                      matchesSearch(lr.shortName) ||
                      matchesSearch(lr.loanCode)
                  )
                  .map((lr) => {
                    const checked = rows.some(
                      (r) => r.itemType === 'LOAN' && r.loanRateID === lr.loanRateID
                    );
                    return (
                      <button
                        key={`loan-${lr.loanRateID}`}
                        type="button"
                        draggable={canEditSettings}
                        onDragStart={(e) => startDrag(e, { type: 'CATALOG_ITEM', kind: 'LOAN', id: lr.loanRateID })}
                        onDragEnd={clearDragState}
                        disabled={!canEditSettings}
                        onClick={() => handleToggleLoanScheme(lr)}
                        className={`w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition-all ${
                          canEditSettings ? 'cursor-grab active:cursor-grabbing' : ''
                        } ${
                          checked
                            ? 'bg-amber-50 border-amber-400 text-amber-950 font-bold shadow-xs'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-amber-300 hover:bg-amber-50/30'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {canEditSettings && <GripVertical className="w-3 h-3 text-slate-400 shrink-0" />}
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                              checked
                                ? 'bg-amber-700 border-amber-700 text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <span className="truncate">{lr.shortName || lr.loanType}</span>
                        </div>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 shrink-0">
                          कर्ज
                        </span>
                      </button>
                    );
                  })}

                {loanRates.length === 0 && (
                  <p className="text-xs text-slate-400 italic px-2 py-1">
                    सक्रिय कर्ज योजना सापडल्या नाहीत.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT PANEL: Clean 4-Column Active Demand Table + Collapsible Advanced Drawer */}
        <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-800">
                सक्रिय डिमांड कॉलम्स ({rows.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                ⋮⋮ धरून वर-खाली ड्रॅग करा किंवा ↑ / ↓ बाणांनी क्रम बदला · लेजर्स आपोआप लिंक होतात (बदलण्यासाठी ⚙️ दाबा).
              </p>
            </div>
            {rows.length > 0 && (
              <span className="text-[11px] px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-600 font-medium">
                वसुली प्राधान्य: १ ➔ {rows.length}
              </span>
            )}
          </div>

          {rows.length === 0 ? (
            <div
              onDragOver={(e) => {
                if (!canEditSettings) return;
                e.preventDefault();
                setIsOverDropZone(true);
                setDropTargetIndex(0);
              }}
              onDragLeave={() => setIsOverDropZone(false)}
              onDrop={(e) => handleDropAtIndex(e, 0)}
              className={`m-3 p-10 text-center space-y-3 rounded-xl border-2 border-dashed transition-colors ${
                isOverDropZone
                  ? 'border-[#7c1d23] bg-amber-50/60'
                  : 'border-slate-200 bg-slate-50/30'
              }`}
            >
              <div className="text-3xl">📋</div>
              <p className="text-sm font-bold text-slate-700">
                अद्याप कोणताही डिमांड कॉलम निवडलेला नाही
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                डाव्या बाजूच्या यादीतून हव्या त्या ठेवी व कर्ज योजना फक्त टिक करा, किंवा वरच्या{' '}
                <strong>"ऑटो-सेटअप"</strong> बटणावर क्लिक करा.
              </p>
              {canEditSettings && suggestedDefaults.length > 0 && (
                <button
                  type="button"
                  onClick={handleApplyAutoSetup}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shadow-sm"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  आधी ठेवी ➔ नंतर कर्ज (ऑटो-सेटअप सुरू करा)
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto border border-amber-200/80 rounded-md">
              <table className="cbs-list-table w-full text-left border-collapse">
                <thead>
                  <tr>
                    <th className="w-20 text-center whitespace-nowrap">क्रम</th>
                    <th className="whitespace-nowrap">डिमांड कॉलमचे नाव</th>
                    <th className="whitespace-nowrap">सोपे पर्याय</th>
                    <th className="w-24 text-right whitespace-nowrap">कृती</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row, idx) => {
                    const isDep = isDepositGroupType(row.itemType);
                    const meta = getItemTypeMeta(row.itemType);
                    const ledgerIssue = getRowLedgerIssue(row, ledgersMap);
                    const isExpanded = Boolean(expandedKeys[row.clientKey]);
                    const prinLedgerName = row.principalOrDepositLedgerID
                      ? ledgersMap.get(row.principalOrDepositLedgerID)?.ledgerName
                      : undefined;

                    const isDraggingThis =
                      dragPayload?.type === 'REORDER_ROW' && dragPayload.clientKey === row.clientKey;
                    const isDropHere = dropTargetIndex === idx;

                    return (
                      <React.Fragment key={row.clientKey}>
                        <tr
                          draggable={canEditSettings}
                          onDragStart={(e) => startDrag(e, { type: 'REORDER_ROW', clientKey: row.clientKey })}
                          onDragOver={(e) => {
                            if (!canEditSettings) return;
                            e.preventDefault();
                            setDropTargetIndex(idx);
                          }}
                          onDrop={(e) => handleDropAtIndex(e, idx)}
                          onDragEnd={clearDragState}
                          className={`transition-colors ${
                            isDraggingThis
                              ? 'opacity-45 bg-amber-50/70'
                              : isDropHere
                                ? 'border-t-2 border-t-[#7c1d23] bg-rose-50/40'
                                : ledgerIssue
                                  ? 'bg-red-50/30 hover:bg-red-50/50'
                                  : isExpanded
                                    ? 'bg-slate-50/80'
                                    : 'hover:bg-slate-50/60'
                          }`}
                        >
                          {/* Col 1: Sequence & Drag Handle + Reorder */}
                          <td className="py-2.5 px-3 align-middle">
                            <div className="flex items-center justify-center gap-1">
                              {canEditSettings && (
                                <GripVertical
                                  className="w-4 h-4 text-slate-400 hover:text-slate-700 cursor-grab active:cursor-grabbing shrink-0"
                                  aria-label="वर-खाली ड्रॅग करा"
                                />
                              )}
                              <span
                                className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                                  isDep
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-amber-100 text-amber-900'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              {canEditSettings && (
                                <div className="flex flex-col">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => handleMove(row.clientKey, -1)}
                                    className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25"
                                    title="वर न्या"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === rows.length - 1}
                                    onClick={() => handleMove(row.clientKey, 1)}
                                    className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25"
                                    title="खाली न्या"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Col 2: Editable Header + Priority Badge + Auto-Ledger Health */}
                          <td className="py-2.5 px-3 align-middle min-w-[220px]">
                            <input
                              type="text"
                              disabled={!canEditSettings}
                              value={row.columnHeaderMr}
                              onChange={(e) =>
                                updateRow(row.clientKey, { columnHeaderMr: e.target.value })
                              }
                              placeholder="डिमांड कॉलमचे नाव"
                              className="w-full px-2.5 py-1.5 text-xs font-bold text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#7c1d23]/20 focus:border-[#7c1d23] disabled:bg-slate-50"
                            />
                            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold rounded border ${meta.pillClass}`}
                              >
                                <span>{meta.emoji}</span>
                                <span>{meta.shortLabel}</span>
                              </span>

                              {ledgerIssue ? (
                                <button
                                  type="button"
                                  onClick={() => toggleAdvanced(row.clientKey)}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold rounded bg-red-100 text-red-700 border border-red-200 hover:bg-red-200"
                                >
                                  <AlertTriangle className="w-3 h-3" />
                                  {ledgerIssue}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => toggleAdvanced(row.clientKey)}
                                  title={prinLedgerName ? `लेजर: ${prinLedgerName}` : 'लेजर पहा / बदला'}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-100 text-slate-600 hover:bg-slate-200 max-w-[190px] truncate"
                                >
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                                  <span className="truncate">{prinLedgerName || 'लेजर ऑटो'}</span>
                                </button>
                              )}
                            </div>
                          </td>

                          {/* Col 3: Simple Options */}
                          <td className="py-2.5 px-3 align-middle min-w-[210px]">
                            {row.itemType === 'LOAN' ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    disabled={!canEditSettings}
                                    checked={row.showBalanceColumn}
                                    onChange={(e) =>
                                      updateRow(row.clientKey, {
                                        showBalanceColumn: e.target.checked
                                      })
                                    }
                                    className="rounded border-slate-300 text-[#7c1d23] focus:ring-[#7c1d23]"
                                  />
                                  <span className="font-medium">'बाकी' कॉलम दाखवा</span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() => toggleAdvanced(row.clientKey)}
                                  className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
                                  title="वसुली क्रम बदलण्यासाठी क्लिक करा"
                                >
                                  {row.loanIntraAllocationOrder === 'PRINCIPAL_FIRST'
                                    ? 'मुद्दल ➔ व्याज'
                                    : 'व्याज ➔ मुद्दल'}
                                </button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2">
                                <div className="inline-flex items-center gap-1">
                                  <span className="text-[11px] text-slate-500">डिफॉल्ट ₹</span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    disabled={!canEditSettings}
                                    value={row.defaultAmountDraft}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      const num = raw === '' ? 0 : Math.max(0, Number(raw) || 0);
                                      updateRow(row.clientKey, {
                                        defaultAmountDraft: raw,
                                        defaultAmount: num
                                      });
                                    }}
                                    placeholder="0"
                                    className="w-20 px-2 py-1 text-xs font-semibold text-right border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 disabled:bg-slate-50"
                                  />
                                </div>

                                {isContributionEligible(row.itemType) && (
                                  <button
                                    type="button"
                                    disabled={!canEditSettings}
                                    onClick={() => handleToggleContributionTarget(row.clientKey)}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-bold border transition-colors ${
                                      row.isContributionTarget
                                        ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                                        : 'bg-white text-slate-500 border-slate-200 hover:border-emerald-300 hover:text-emerald-700'
                                    }`}
                                    title="कर्मचाऱ्याची मासिक वर्गणी या कॉलममध्ये आपोआप भरेल"
                                  >
                                    <span>{row.isContributionTarget ? '★' : '☆'}</span>
                                    <span>वर्गणी Auto-Fill</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Col 4: Actions (Advanced Settings Gear + Remove) */}
                          <td className="py-2.5 px-3 align-middle text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => toggleAdvanced(row.clientKey)}
                                className={`p-1.5 rounded-lg border transition-colors ${
                                  isExpanded || ledgerIssue
                                    ? 'bg-slate-800 text-white border-slate-800'
                                    : 'bg-white text-slate-500 border-slate-200 hover:text-slate-800 hover:bg-slate-50'
                                }`}
                                title="प्रगत लेजर व नियम पहा / बदला"
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5" />
                              </button>

                              {canEditSettings && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveRow(row.clientKey)}
                                  className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors"
                                  title="कॉलम काढा"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {/* Collapsible Inline Advanced Drawer (Only shown on click or if ledger missing) */}
                        {isExpanded && (
                          <tr className="bg-slate-50/90 border-b border-slate-200">
                            <td colSpan={4} className="px-4 py-3">
                              <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#7c1d23]" />
                                    प्रगत लेजर मॅपिंग व नियम — {row.columnHeaderMr || `क्रम ${idx + 1}`}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => toggleAdvanced(row.clientKey)}
                                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                                  >
                                    लपवा ✕
                                  </button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                  {/* Principal / Deposit Ledger */}
                                  <div>
                                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                      {row.itemType === 'LOAN'
                                        ? 'कर्ज मुद्दल जमा लेजर *'
                                        : 'ठेव / जमा लेजर *'}
                                    </label>
                                    <SearchableSelect
                                      disabled={!canEditSettings}
                                      options={buildFlexibleLedgerOptions(
                                        ledgers,
                                        row.itemType,
                                        'principal'
                                      )}
                                      value={row.principalOrDepositLedgerID ?? ''}
                                      onChange={(val) =>
                                        updateRow(row.clientKey, {
                                          principalOrDepositLedgerID: val ? Number(val) : null
                                        })
                                      }
                                      placeholder="लेजर निवडा..."
                                    />
                                  </div>

                                  {/* Loan-specific ledgers & rules */}
                                  {row.itemType === 'LOAN' && (
                                    <>
                                      <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                          चालू व्याज उत्पन्न लेजर *
                                        </label>
                                        <SearchableSelect
                                          disabled={!canEditSettings}
                                          options={buildFlexibleLedgerOptions(
                                            ledgers,
                                            'LOAN',
                                            'interest'
                                          )}
                                          value={row.interestLedgerID ?? ''}
                                          onChange={(val) =>
                                            updateRow(row.clientKey, {
                                              interestLedgerID: val ? Number(val) : null
                                            })
                                          }
                                          placeholder="व्याज लेजर निवडा..."
                                        />
                                      </div>

                                      <div>
                                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                                          येणे व्याज लेजर (ऐच्छिक)
                                        </label>
                                        <SearchableSelect
                                          disabled={!canEditSettings}
                                          options={buildFlexibleLedgerOptions(
                                            ledgers,
                                            'LOAN',
                                            'receivable',
                                            '— काहीही नाही (ऐच्छिक) —'
                                          )}
                                          value={row.receivableInterestLedgerID ?? ''}
                                          onChange={(val) =>
                                            updateRow(row.clientKey, {
                                              receivableInterestLedgerID: val ? Number(val) : null
                                            })
                                          }
                                          placeholder="ऐच्छिक..."
                                        />
                                      </div>

                                      <div>
                                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                                          थकीत दंडव्याज लेजर (ऐच्छिक)
                                        </label>
                                        <SearchableSelect
                                          disabled={!canEditSettings}
                                          options={buildFlexibleLedgerOptions(
                                            ledgers,
                                            'LOAN',
                                            'overdue',
                                            '— काहीही नाही (ऐच्छिक) —'
                                          )}
                                          value={row.overdueInterestLedgerID ?? ''}
                                          onChange={(val) =>
                                            updateRow(row.clientKey, {
                                              overdueInterestLedgerID: val ? Number(val) : null
                                            })
                                          }
                                          placeholder="ऐच्छिक..."
                                        />
                                      </div>

                                      <div className="md:col-span-2 flex flex-wrap items-center gap-4 pt-1 border-t border-slate-200/70">
                                        <div className="flex items-center gap-2">
                                          <label className="text-[11px] font-bold text-slate-600">
                                            कर्जांतर्गत वसुली क्रम:
                                          </label>
                                          <select
                                            disabled={!canEditSettings}
                                            value={row.loanIntraAllocationOrder || 'INTEREST_FIRST'}
                                            onChange={(e) =>
                                              updateRow(row.clientKey, {
                                                loanIntraAllocationOrder: e.target.value as
                                                  | 'INTEREST_FIRST'
                                                  | 'PRINCIPAL_FIRST'
                                              })
                                            }
                                            className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 bg-white font-semibold text-slate-700"
                                          >
                                            <option value="INTEREST_FIRST">
                                              आधी व्याज, नंतर मुद्दल (प्रमाणित)
                                            </option>
                                            <option value="PRINCIPAL_FIRST">
                                              आधी मुद्दल, नंतर व्याज
                                            </option>
                                          </select>
                                        </div>

                                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                                          <input
                                            type="checkbox"
                                            disabled={!canEditSettings}
                                            checked={row.includeOverduePenalInterest}
                                            onChange={(e) =>
                                              updateRow(row.clientKey, {
                                                includeOverduePenalInterest: e.target.checked
                                              })
                                            }
                                            className="rounded border-slate-300 text-[#7c1d23]"
                                          />
                                          <span className="font-medium">
                                            थकीत दंडव्याज डिमांडमध्ये समाविष्ट करा
                                          </span>
                                        </label>
                                      </div>
                                    </>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                  {dragPayload !== null && canEditSettings && (
                    <tr
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDropTargetIndex(rows.length);
                      }}
                      onDrop={(e) => handleDropAtIndex(e, rows.length)}
                      className={`transition-colors ${
                        dropTargetIndex === rows.length
                          ? 'bg-amber-100/80 border-t-2 border-t-[#7c1d23]'
                          : 'bg-slate-50/60'
                      }`}
                    >
                      <td
                        colSpan={4}
                        className="py-2.5 px-3 text-center text-xs font-bold text-[#7c1d23] border-2 border-dashed border-[#7c1d23]/40"
                      >
                        ⬇️ येथे सोडल्यास शेवटी (क्रम {rows.length + 1}) जोडले जाईल
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
