import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { getCachedMasterData, markCustomer360Dirty } from '../utils/apiCache';
import { 
  BookOpen, 
  Layers, 
  ShieldCheck, 
  RefreshCw, 
  CheckCircle, 
  AlertTriangle, 
  ArrowRight,
  ArrowLeft,
  Building2,
  Landmark,
  CreditCard,
  PlusCircle,
  Save,
  Trash2,
  DollarSign, 
  Clock, 
  Scale,
  Calendar,
  Check,
  Info,
  ChevronDown,
  ChevronUp,
  UserCheck,
  Edit3,
  RotateCcw,
  Lock,
  X,
  Printer,
  FileText,
  Search,
  Coins,
  Award
} from 'lucide-react';
import CustomerSearchSelect from './common/CustomerSearchSelect';
import CashLedgerReflectBadge from './common/CashLedgerReflectBadge';
import BankLedgerSelect from './common/BankLedgerSelect';
import SearchableSelect from './SearchableSelect';
import { RawLedgerItem, filterBankAccountLedgers } from '../utils/bankLedgerUtils';
import { FdInterestScheduleModal, FdScheduleOverdueInfo } from './FdInterestScheduleModal';
import { generateFdInterestSchedule, FdScheduleSummary } from '../utils/fdInterestSchedule';
import FdReceiptPrintModal from './FdReceiptPrintModal';
import { formatDateDDMMYYYY } from '../utils/dateFormat';
import CbsDateInput from './common/CbsDateInput';

interface Ledger {
  ledgerID: number;
  ledgerName: string;
  accountType?: string;
  groupID?: number;
}

interface SavingJointHolder {
  jointHolderID: number;
  customerID: number;
  cifNo?: string;
  customerName?: string;
  mobileNo?: string;
}

interface SavingAccount {
  savingAccountID: number;
  branchID?: number;
  branchName?: string;
  branchCode?: string;
  accountNo: string;
  formattedAccountNo?: string;
  oldAccountNo?: string;
  legacyAccountNumber?: string;
  displayLegacyNo?: string;
  savingSchemeID?: number | null;
  schemeName?: string;
  accountType?: string;
  customerID?: number;
  cifNo?: string;
  customerName?: string;
  customerNameEng?: string;
  mobileNo?: string;
  memberID?: number;
  ledgerID?: number;
  ledgerName?: string;
  currentBalance: number;
  minimumBalance?: number;
  availableBalance?: number;
  lienAmount?: number;
  interestRate?: number;
  status: string;
  ledger?: Ledger;
  jointHolders?: SavingJointHolder[];
}

interface ActiveLoanItem {
  loanAccountId: number;
  loanAccountNo: string;
  loanType: string;
  principalBalance: number;
  interestBalance: number;
  accruedInterest?: number;
  accruedDays?: number;
  interestCalculatedFrom?: string;
  overdueInterestBalance: number;
  totalDue: number;
  openingDate: string;
  sanctionedAmount: number;
  interestRate: number;
  interestCalculationMethod?: string;
}

interface ActiveLoansResponse {
  hasActiveLoan: boolean;
  hasDirectLien?: boolean;
  directLienLoanNo?: string | null;
  totalOutstandingLiability: number;
  loans: ActiveLoanItem[];
}

interface FdAccount {
  fdAccountID: number;
  branchID: number;
  accountNo: string;
  receiptNo?: string | null;
  parentFdAccountID?: number | null;
  renewalCycleNo?: number;
  customerID?: number;
  customerName?: string;
  cifNo?: string;
  memberID?: number;
  memberName?: string;
  memberCode?: string;
  schemeName: string;
  fdSchemeID: number;
  depositAmount: number;
  interestRate: number;
  openingDate: string;
  maturityDate: string;
  maturityAmount: number;
  legacyAccruedInt: number;
  lastInterestPostingDate?: string | null;
  status: string;
  isLienMarked?: boolean;
  lienLoanAccountNo?: string | null;
  lienAmount?: number | null;
  fdLiabilityLedgerID?: number | null;
  fdLiabilityLedgerName?: string;
  interestExpenseLedgerID?: number | null;
  interestExpenseLedgerName?: string;
  interestPayableLedgerID?: number | null;
  interestPayableLedgerName?: string;
  prematurePenaltyLedgerID?: number | null;
  prematurePenaltyLedgerName?: string;
  birthDate?: string | null;
  isSeniorCitizen?: boolean;
  legacyAccountNumber?: string | null;
  isLegacyAccount?: boolean;
  alreadyPostedInterest?: number;
  backedLegacyProvision?: number;
  effectiveProvisionInterest?: number;
  alreadyCapitalizedInterest?: number;
  totalPostedInterest?: number;
  interestPostingMethod?: string;
  interestCompoundingFrequency?: string;
  branchName?: string;
  nomineeName?: string | null;
  nomineeRelation?: string | null;
}

// प्रभावी स्थिती: API status + मुदतपूर्ती तारीख (CBS व्यवसाय तारखेनुसार Matured / Active / इतर)
const getFdEffectiveStatus = (
  acc: Pick<FdAccount, 'status' | 'maturityDate'>,
  referenceDateIso?: string
): { key: string; label: string } => {
  const raw = (acc.status || '').trim();
  const rawLower = raw.toLowerCase();
  const now = new Date();
  const fallbackTodayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const refIso = (referenceDateIso || fallbackTodayIso).split('T')[0];
  const matIso = acc.maturityDate ? acc.maturityDate.split('T')[0] : '';

  if (rawLower === '' || rawLower === 'active' || rawLower === 'matured') {
    if (matIso && matIso > refIso) {
      return { key: 'Active', label: 'चालू (Active)' };
    }
    if (rawLower === 'matured' || (matIso && matIso <= refIso)) {
      return { key: 'Matured', label: 'मुदतपूर्ण (Matured)' };
    }
    return { key: 'Active', label: 'चालू (Active)' };
  }
  return { key: raw, label: raw };
};

export interface FdSchemeInterestSlab {
  slabID?: number;
  fdSchemeID?: number;
  fromDays: number | string;
  toDays: number | string;
  interestRate: number | string;
  seniorCitizenRate: number | string;
  prematureRate?: number | string;
  isActive?: boolean;
}

export interface PrematureRateResolution {
  prematureRate: number;
  slabRate: number;
  penaltyRate: number;
  matchedSlabText: string;
  isMinimumPeriodViolated: boolean;
  resolutionNote: string;
}

interface FdScheme {
  fdSchemeID: number;
  schemeName: string;
  schemeCode?: string;
  interestRate: number;
  seniorCitizenInterestRate?: number;
  interestType?: string;
  durationMonths: number;
  durationType?: string;
  schemeDurationModel?: string;
  prematureInterestRate?: number;
  fdLiabilityLedgerID?: number | null;
  fdLiabilityLedger?: Ledger | null;
  fdLiabilityLedgerName?: string;
  interestExpenseLedgerID?: number | null;
  interestExpenseLedger?: Ledger | null;
  interestExpenseLedgerName?: string;
  interestPayableLedgerID?: number | null;
  interestPayableLedger?: Ledger | null;
  interestPayableLedgerName?: string;
  prematurePenaltyLedgerID?: number | null;
  prematurePenaltyLedger?: Ledger | null;
  prematurePenaltyLedgerName?: string;
  allowOverdueInterest?: boolean;
  overdueInterestRate?: number | null;
  overdueGraceDays?: number | null;
  overdueRenewalPolicy?: string | null;
  slabs?: FdSchemeInterestSlab[];
  branchID?: number | null;
  branch?: { branchID: number; branchName: string } | null;
}

const getSavingLegacyNo = (s?: SavingAccount | null): string => {
  if (!s) return '';
  return (s.displayLegacyNo || s.legacyAccountNumber || s.oldAccountNo || '').trim();
};

const THIRD_PARTY_TRANSFER_REASONS = [
  'वारसदार / मयत दावा परतावा (Nominee / Legal Heir Claim)',
  'कुटुंब सदस्य / अधिकृत संमती (Family / Authorized Consent)',
  'इतर अधिकृत हस्तांतरण (Other Authorized Transfer)'
];

interface SavingAccountTransferSelectorProps {
  selectedId: number | '';
  onSelectId: (id: number | '', acc?: SavingAccount | null) => void;
  ownAccounts: SavingAccount[];
  knownAccountsMap: Record<number, SavingAccount>;
  onCacheAccounts: (items: SavingAccount[]) => void;
  fdAccount: FdAccount;
  transferAmount: number;
  allowCrossBranchIbt: boolean;
  thirdPartyReason: string;
  onThirdPartyReasonChange: (reason: string) => void;
  disabled?: boolean;
  ctrlClassName: string;
}

const SavingAccountTransferSelector: React.FC<SavingAccountTransferSelectorProps> = ({
  selectedId,
  onSelectId,
  ownAccounts,
  knownAccountsMap,
  onCacheAccounts,
  fdAccount,
  transferAmount,
  allowCrossBranchIbt,
  thirdPartyReason,
  onThirdPartyReasonChange,
  disabled,
  ctrlClassName
}) => {
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchAllBranches, setSearchAllBranches] = useState<boolean>(false);
  const [searchResults, setSearchResults] = useState<SavingAccount[]>([]);
  const [searching, setSearching] = useState<boolean>(false);

  const selectedNumId = selectedId ? Number(selectedId) : 0;
  const selectedSav: SavingAccount | null =
    selectedNumId > 0
      ? knownAccountsMap[selectedNumId] || ownAccounts.find((s) => s.savingAccountID === selectedNumId) || null
      : null;

  const isOwnSavingAccount = (s?: SavingAccount | null): boolean => {
    if (!s) return false;
    if (ownAccounts.some((o) => o.savingAccountID === s.savingAccountID)) return true;
    if (fdAccount.customerID && s.customerID && s.customerID === fdAccount.customerID) return true;
    if (fdAccount.customerID && Array.isArray(s.jointHolders) && s.jointHolders.some((jh) => jh.customerID === fdAccount.customerID)) {
      return true;
    }
    return false;
  };

  const isSelectedThirdParty = Boolean(selectedSav && !isOwnSavingAccount(selectedSav));
  const isSelectedCrossBranch = Boolean(
    selectedSav &&
      selectedSav.branchID &&
      fdAccount.branchID &&
      Number(selectedSav.branchID) !== Number(fdAccount.branchID)
  );

  useEffect(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults([]);
  }, [fdAccount.fdAccountID]);

  useEffect(() => {
    if (!searchOpen || disabled) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await axios.get('/api/SavingAccounts/lookup', {
          params: {
            branchId: fdAccount.branchID || undefined,
            allBranches: allowCrossBranchIbt && searchAllBranches ? true : undefined,
            search: searchQuery.trim() || undefined,
            onlyActive: true,
            limit: 30
          }
        });
        if (cancelled) return;
        const list: SavingAccount[] = Array.isArray(res.data) ? res.data : [];
        setSearchResults(list);
        if (list.length > 0) {
          onCacheAccounts(list);
        }
      } catch (err) {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchOpen, searchQuery, searchAllBranches, allowCrossBranchIbt, fdAccount.branchID, disabled]);

  const fmtAmt = (n: number) =>
    Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const dropdownOptions: SavingAccount[] = [...ownAccounts];
  if (selectedSav && !dropdownOptions.some((o) => o.savingAccountID === selectedSav.savingAccountID)) {
    dropdownOptions.push(selectedSav);
  }

  const formatDropdownOptionLabel = (s: SavingAccount) => {
    const legacy = getSavingLegacyNo(s);
    const own = isOwnSavingAccount(s);
    const holder = s.customerName || (own ? fdAccount.customerName || '' : '');
    const dispAcc = s.formattedAccountNo || s.accountNo;
    const tag = own ? 'स्वतःचे' : 'वारसदार/इतर';
    return `[${tag}] ${dispAcc}${legacy ? ` (जुना: ${legacy})` : ''}${holder ? ` — ${holder}` : ''} | शिल्लक: ₹${fmtAmt(s.currentBalance)}`;
  };

  return (
    <div className="space-y-2">
      {/* Primary Dropdown + Third-Party / Nominee Search Trigger */}
      <div className="flex flex-col sm:flex-row gap-1.5">
        <select
          value={selectedId}
          onChange={(e) => {
            const nextVal = e.target.value ? parseInt(e.target.value, 10) : '';
            const matched = nextVal ? dropdownOptions.find((x) => x.savingAccountID === nextVal) || null : null;
            onSelectId(nextVal, matched);
          }}
          disabled={disabled}
          className={`${ctrlClassName} font-semibold cursor-pointer flex-1`}
          required
        >
          <option value="">
            {dropdownOptions.length > 0
              ? '-- बचत खाते निवडा --'
              : '-- स्वतःचे बचत खाते नाही (वारसदार / इतर खाते शोधा) --'}
          </option>
          {dropdownOptions.map((s) => (
            <option key={s.savingAccountID} value={s.savingAccountID}>
              {formatDropdownOptionLabel(s)}
            </option>
          ))}
        </select>

        {!disabled && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen((prev) => !prev)}
              className={`h-8 px-2.5 rounded-sm border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                searchOpen
                  ? 'bg-[#7C2418] text-white border-[#7C2418]'
                  : 'bg-[#FFF8F1] hover:bg-amber-100/80 text-[#7C2418] border-amber-300'
              }`}
              title="वारसदार किंवा संस्थेतील इतर कोणत्याही खातेदाराचे सक्रिय बचत खाते शोधा व निवडा"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span>{searchOpen ? 'शोध बंद करा' : 'वारसदार / इतर खाते शोधा'}</span>
            </button>

            {isSelectedThirdParty && ownAccounts.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onSelectId(ownAccounts[0].savingAccountID, ownAccounts[0]);
                  setSearchOpen(false);
                }}
                className="h-8 px-2 rounded-sm border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                title="ठेवीदाराच्या स्वतःच्या बचत खात्यावर परत जा"
              >
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span>स्वतःचे खाते</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Helper prompt when depositor has NO active saving account of their own */}
      {ownAccounts.length === 0 && !selectedSav && !disabled && (
        <div className="bg-amber-50 border border-amber-300 rounded-sm px-2.5 py-1.5 text-[11px] text-amber-950 flex flex-wrap items-center justify-between gap-2">
          <span>
            ⚠️ ठेवीदाराचे स्वतःचे कोणतेही सक्रिय बचत खाते आढळले नाही. वारसदारास वर्ग करण्यासाठी{' '}
            <b>&ldquo;वारसदार / इतर खाते शोधा&rdquo;</b> वापरा.
          </span>
          {!searchOpen && (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="px-2 py-0.5 rounded bg-[#7C2418] text-white text-[10.5px] font-bold cursor-pointer"
            >
              खाते शोधा
            </button>
          )}
        </div>
      )}

      {/* Registered FD Nominee Quick Reference Strip */}
      {fdAccount.nomineeName && (searchOpen || isSelectedThirdParty || ownAccounts.length === 0) && (
        <div className="bg-slate-50 border border-slate-200 rounded-sm px-2.5 py-1 text-[11px] text-slate-700 flex flex-wrap items-center justify-between gap-1.5">
          <span>
            📌 पावतीवरील नोंदणीकृत वारसदार:{' '}
            <strong className="text-slate-950">{fdAccount.nomineeName}</strong>
            {fdAccount.nomineeRelation ? <span className="text-slate-500"> ({fdAccount.nomineeRelation})</span> : null}
          </span>
          {searchOpen && !disabled && (
            <button
              type="button"
              onClick={() => setSearchQuery(fdAccount.nomineeName || '')}
              className="text-[10px] font-bold text-primary hover:underline bg-white border border-primary/30 px-2 py-0.5 rounded cursor-pointer"
            >
              या नावाने शोधा
            </button>
          )}
        </div>
      )}

      {/* Inline Search Drawer for Nominee / Third-Party / Any Active Saving Account */}
      {searchOpen && !disabled && (
        <div className="border border-amber-300 bg-[#FFFDF9] rounded-sm p-2.5 shadow-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#5A1A14]">
              🔍 वारसदार / लाभार्थी बचत खाते शोधा (नाव, जुना क्र., नवीन क्र., CIF, मोबाईल)
            </span>
            {allowCrossBranchIbt && (
              <label className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={searchAllBranches}
                  onChange={(e) => setSearchAllBranches(e.target.checked)}
                  className="rounded border-slate-300 text-primary focus:ring-primary/30"
                />
                <span>सर्व शाखा (IBT)</span>
              </label>
            )}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="उदा. खातेदाराचे नाव, जुना बचत क्र., 14-अंकी खाते क्र., CIF किंवा मोबाईल..."
              className="w-full h-8 pl-8 pr-7 text-xs border border-amber-300 rounded-sm bg-white text-slate-900 focus:outline-none focus:border-[#7C2418]"
              autoFocus
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                title="शोध साफ करा"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-sm bg-white divide-y divide-slate-100">
            {searching ? (
              <div className="py-4 text-center text-[11px] text-slate-500">बचत खाती शोधत आहे...</div>
            ) : searchResults.length === 0 ? (
              <div className="py-4 text-center text-[11px] text-slate-500">
                कोणतेही जुळणारे सक्रिय बचत खाते आढळले नाही.
              </div>
            ) : (
              searchResults.map((item) => {
                const itemOwn = isOwnSavingAccount(item);
                const itemLegacy = getSavingLegacyNo(item);
                const itemCrossBr =
                  Boolean(item.branchID && fdAccount.branchID && Number(item.branchID) !== Number(fdAccount.branchID));
                const isSelectedRow = item.savingAccountID === selectedNumId;
                return (
                  <button
                    key={item.savingAccountID}
                    type="button"
                    onClick={() => {
                      onCacheAccounts([item]);
                      onSelectId(item.savingAccountID, item);
                      setSearchOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 hover:bg-amber-50/80 transition-colors cursor-pointer block ${
                      isSelectedRow ? 'bg-amber-100/60' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="text-xs font-bold text-slate-900">{item.customerName || '-'}</span>
                        {item.cifNo && (
                          <span className="font-mono text-[10px] font-bold text-[#5A1A14] bg-slate-100 px-1.5 py-0.2 rounded">
                            {item.cifNo}
                          </span>
                        )}
                        <span
                          className={`text-[9.5px] font-bold px-1.5 py-0.2 rounded border ${
                            itemOwn
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-amber-50 text-amber-900 border-amber-300'
                          }`}
                        >
                          {itemOwn ? 'स्वतःचे खाते' : 'वारसदार / इतर खातेदार'}
                        </span>
                        {itemCrossBr && (
                          <span className="text-[9.5px] font-bold px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                            IBT शाखा: {item.branchName || `#${item.branchID}`}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] font-extrabold text-emerald-800 whitespace-nowrap">
                        शिल्लक: ₹{fmtAmt(item.currentBalance)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] text-slate-600 mt-0.5">
                      <span>
                        खाते क्र.: <strong className="font-mono text-slate-900">{item.formattedAccountNo || item.accountNo}</strong>
                      </span>
                      <span>
                        जुना क्र.: <strong className="font-mono text-[#7C2418]">{itemLegacy || '-'}</strong>
                      </span>
                      <span>
                        योजना/लेजर: <strong className="text-slate-800">{item.schemeName || item.ledgerName || 'बचत ठेव'}</strong>
                      </span>
                      {item.branchName && (
                        <span>
                          शाखा: <strong className="text-slate-800">{item.branchName}</strong>
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Rich Selected Saving Account Details Card */}
      {selectedSav && (
        <div
          className={`rounded-sm border px-2.5 py-2 text-[11px] space-y-1.5 ${
            isSelectedThirdParty
              ? 'bg-amber-50/70 border-amber-300'
              : 'bg-emerald-50/45 border-emerald-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200/80 pb-1">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <UserCheck className={`w-3.5 h-3.5 shrink-0 ${isSelectedThirdParty ? 'text-amber-800' : 'text-emerald-700'}`} />
              <span className="font-bold text-slate-900 text-xs">
                {selectedSav.customerName || (!isSelectedThirdParty ? fdAccount.customerName : '') || '-'}
              </span>
              {(selectedSav.cifNo || (!isSelectedThirdParty && fdAccount.cifNo)) && (
                <span className="font-mono text-[10px] font-bold text-[#5A1A14] bg-white border border-slate-200 px-1.5 py-0.2 rounded">
                  {selectedSav.cifNo || fdAccount.cifNo}
                </span>
              )}
              {Array.isArray(selectedSav.jointHolders) && selectedSav.jointHolders.length > 0 && (
                <span className="text-[10px] text-slate-600">
                  (संयुक्त: {selectedSav.jointHolders.map((j) => j.customerName).filter(Boolean).join(', ')})
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-sm border ${
                  isSelectedThirdParty
                    ? 'bg-amber-100 text-amber-950 border-amber-400'
                    : 'bg-emerald-100/80 text-emerald-900 border-emerald-300'
                }`}
              >
                {isSelectedThirdParty ? '🟠 वारसदार / इतर खातेदार बचत वर्ग' : '🟢 ठेवीदाराचे स्वतःचे बचत खाते'}
              </span>
              {isSelectedCrossBranch && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm bg-indigo-100 text-indigo-900 border border-indigo-300">
                  IBT: {selectedSav.branchName || `शाखा #${selectedSav.branchID}`}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1 text-[10.5px]">
            <div>
              <span className="text-slate-500 block">नवीन बचत खाते क्र.</span>
              <strong className="font-mono text-slate-900">{selectedSav.formattedAccountNo || selectedSav.accountNo}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">जुना खाते क्र.</span>
              <strong className="font-mono text-[#7C2418]">{getSavingLegacyNo(selectedSav) || '-'}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">योजना / जी.एल. लेजर</span>
              <strong className="text-slate-900">
                {selectedSav.schemeName || 'बचत ठेव'}
                {selectedSav.ledgerName && selectedSav.ledgerName !== selectedSav.schemeName
                  ? ` (${selectedSav.ledgerName})`
                  : ''}
              </strong>
            </div>
            <div>
              <span className="text-slate-500 block">शाखा • स्थिती</span>
              <strong className="text-slate-900">
                {selectedSav.branchName || `शाखा #${selectedSav.branchID || fdAccount.branchID}`} •{' '}
                <span className="text-emerald-700">{selectedSav.status || 'Active'}</span>
              </strong>
            </div>
          </div>

          <div className="bg-white/90 border border-slate-200 rounded-sm px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span>
              सध्याची शिल्लक: <strong className="font-mono text-slate-800">₹ {fmtAmt(selectedSav.currentBalance)}</strong>
            </span>
            <span>
              जमा वर्ग रक्कम: <strong className="font-mono text-primary">+ ₹ {fmtAmt(Math.max(0, transferAmount))}</strong>
            </span>
            <span>
              वर्गानंतर शिल्लक:{' '}
              <strong className="font-mono font-black text-emerald-800">
                ₹ {fmtAmt(Number(selectedSav.currentBalance || 0) + Math.max(0, transferAmount))}
              </strong>
            </span>
          </div>

          {isSelectedThirdParty && (
            <div className="pt-1 border-t border-amber-300/80 space-y-1">
              <div className="grid grid-cols-1 sm:grid-cols-[185px_1fr] gap-1.5 items-center">
                <label className="text-[11px] font-bold text-amber-950">
                  हस्तांतरण कारण / नाते <span className="text-red-600">*</span>
                </label>
                <select
                  value={thirdPartyReason}
                  onChange={(e) => onThirdPartyReasonChange(e.target.value)}
                  disabled={disabled}
                  className="h-7 text-[11px] font-semibold border border-amber-400 rounded-sm px-2 bg-white text-slate-900 focus:outline-none focus:border-[#7C2418]"
                >
                  {THIRD_PARTY_TRANSFER_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-[10px] text-amber-900 leading-snug">
                ऑडिट नोंद: मुदत ठेव नावे मूळ ठेवीदार (<b>{fdAccount.customerName}</b>) आणि बचत खाते जमा लाभार्थी (
                <b>{selectedSav.customerName || selectedSav.accountNo}</b>) यांच्या स्वतंत्र सब-लेजरवर अचूक पोस्ट होईल.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// ---------- CBS-style layout primitives (label left, field right) ----------
const FormRow: React.FC<{ label: string; required?: boolean; align?: 'center' | 'start'; children: React.ReactNode }> = ({
  label,
  required,
  align = 'center',
  children
}) => (
  <div className={`grid grid-cols-1 sm:grid-cols-[170px_1fr] gap-x-3 gap-y-1 ${align === 'start' ? 'sm:items-start' : 'sm:items-center'}`}>
    <label className={`text-[12px] font-semibold text-slate-600 sm:text-right leading-tight ${align === 'start' ? 'sm:pt-1.5' : ''}`}>
      {label}
      {required && <span className="text-red-600 ml-0.5">*</span>}
    </label>
    <div className="min-w-0">{children}</div>
  </div>
);

const SectionTitle: React.FC<{ title: string; right?: React.ReactNode }> = ({ title, right }) => (
  <div className="flex items-center justify-between gap-2 mb-2">
    <h2 className="text-[12px] font-bold text-slate-800 uppercase tracking-wide flex items-center gap-2">
      <span className="w-1 h-4 bg-primary rounded-sm" />
      {title}
    </h2>
    {right}
  </div>
);

const InfoItem: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-baseline gap-2 min-w-0">
    <span className="w-28 shrink-0 text-[11px] text-slate-500">{label}</span>
    <span className="text-xs font-semibold text-slate-900 truncate">{children}</span>
  </div>
);

export interface FdWithdrawalMaturityProps {
  voucherId?: number;
  isPassingMode?: boolean;
  onNavigate?: (tab: string) => void;
}

const FdWithdrawalMaturity: React.FC<FdWithdrawalMaturityProps> = ({
  voucherId: propVoucherId,
  isPassingMode: propIsPassingMode,
  onNavigate
}) => {
  const { user, globalBranchId } = useAuth();
  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];
  const isHOUser = user?.role === 'Admin' || user?.role === 'SuperAdmin' || user?.role === 'Super Admin' || user?.role === 'HeadOffice' || user?.role === 'HO_Manager';

  const initialBranchId = (() => {
    if (user?.branchID && user.branchID > 0) return user.branchID;
    if (globalBranchId && globalBranchId !== 'all') {
      const parsed = parseInt(globalBranchId, 10);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
    return 1;
  })();

  const [branches, setBranches] = useState<{ branchID: number; branchName: string; branchCode: string }[]>(
    () => getCachedMasterData('/api/Branches') || []
  );
  const [selectedBranchId, setSelectedBranchId] = useState<number>(initialBranchId);
  const activeBranchObj = useMemo(
    () => branches.find((b) => Number(b.branchID) === Number(selectedBranchId)),
    [branches, selectedBranchId]
  );

  // Today Closure & Renewal Summary Pills (SQL Aggregated)
  const [todayTotalCash, setTodayTotalCash] = useState<number>(0);
  const [todayTotalBank, setTodayTotalBank] = useState<number>(0);
  const [todayClosureCount, setTodayClosureCount] = useState<number>(0);
  const [todayRenewalCount, setTodayRenewalCount] = useState<number>(0);
  const [totalClosedCount, setTotalClosedCount] = useState<number>(0);

  const urlParams = new URLSearchParams(window.location.search);
  const voucherIdFromUrl = urlParams.get('voucherId') ? parseInt(urlParams.get('voucherId')!) : undefined;
  const isPassingModeFromUrl = urlParams.get('passingMode') === 'true';

  const voucherId = propVoucherId || voucherIdFromUrl;
  const isPassingMode = propIsPassingMode || isPassingModeFromUrl;

  const [passingVoucherData, setPassingVoucherData] = useState<any | null>(null);
  const [passingLoading, setPassingLoading] = useState<boolean>(false);
  const [passingActionLoading, setPassingActionLoading] = useState<boolean>(false);
  const [rejectModalOpen, setRejectModalOpen] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');

  const [accounts, setAccounts] = useState<FdAccount[]>([]);
  const [customersDirectory, setCustomersDirectory] = useState<any[]>(() => getCachedMasterData('/api/Customers') || []);
  const [schemes, setSchemes] = useState<FdScheme[]>(() => getCachedMasterData('/api/FdSchemes') || []);
  const [allLedgers, setAllLedgers] = useState<RawLedgerItem[]>(() => getCachedMasterData('/api/Ledgers') || []);
  const [bankLedgers, setBankLedgers] = useState<Ledger[]>(() => filterBankAccountLedgers(getCachedMasterData('/api/Ledgers') || []) as Ledger[]);
  const [selectedAccId, setSelectedAccId] = useState<number>(0);
  const [selectedAccount, setSelectedAccount] = useState<FdAccount | null>(null);
  const [selectedSchemeFilterId, setSelectedSchemeFilterId] = useState<number | null>(null);
  const [selectedDepositorKey, setSelectedDepositorKey] = useState<number | ''>('');

  // Async Sequence & AbortController Guards (Zero Race Condition on Fast Switching)
  const accountLoadSeqRef = useRef<number>(0);
  const accountAbortRef = useRef<AbortController | null>(null);
  const previewReqSeqRef = useRef<number>(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const submittingRef = useRef<boolean>(false);
  const urlBridgeProcessedRef = useRef<boolean>(false);

  // Multi-FD Selection Modal State (CIF-First)
  const [customerMatchingFds, setCustomerMatchingFds] = useState<FdAccount[]>([]);
  const [showMultiFdModal, setShowMultiFdModal] = useState<boolean>(false);
  const [loadingMultiFd, setLoadingMultiFd] = useState<boolean>(false);
  const [multiFdSearch, setMultiFdSearch] = useState<string>('');
  const [multiFdStatusFilter, setMultiFdStatusFilter] = useState<'ALL' | 'Matured' | 'Active'>('ALL');
  const [multiFdCustomerInfo, setMultiFdCustomerInfo] = useState<{
    name: string;
    cifNo: string;
    customerId?: number;
  } | null>(null);
  const [noFdFoundAlert, setNoFdFoundAlert] = useState<string | null>(null);
  const hydratedFdIdsRef = React.useRef<Set<number>>(new Set());

  // Reopen Closed Account Modal State (Lazy Server Search)
  const [showReopenModal, setShowReopenModal] = useState<boolean>(false);
  const [reopenSearchTerm, setReopenSearchTerm] = useState<string>('');
  const [reopenReason, setReopenReason] = useState<string>('क्लोजर व्हाउचर डिलीट झाल्याने खाते पूर्ववत');
  const [reopenLoading, setReopenLoading] = useState<boolean>(false);
  const [reopenSearching, setReopenSearching] = useState<boolean>(false);
  const [allClosedAccounts, setAllClosedAccounts] = useState<FdAccount[]>([]);

  // Closed & Renewed History Modal State (Lazy Paginated)
  const [showClosedHistoryModal, setShowClosedHistoryModal] = useState<boolean>(false);
  const [showMaturedListDrawer, setShowMaturedListDrawer] = useState<boolean>(false);
  const [maturedListSearch, setMaturedListSearch] = useState<string>('');
  const [maturedListItems, setMaturedListItems] = useState<FdAccount[]>([]);
  const [maturedListLoading, setMaturedListLoading] = useState<boolean>(false);
  const [maturedListLoadedKey, setMaturedListLoadedKey] = useState<string>('');
  const [closedHistoryItems, setClosedHistoryItems] = useState<FdAccount[]>([]);
  const [closedHistoryLoading, setClosedHistoryLoading] = useState<boolean>(false);
  const [closedHistorySearch, setClosedHistorySearch] = useState<string>('');
  const [closedHistoryPage, setClosedHistoryPage] = useState<number>(1);
  const [closedHistoryTotal, setClosedHistoryTotal] = useState<number>(0);
  const CLOSED_HISTORY_PAGE_SIZE = 30;

  const [actionType, setActionType] = useState<string>('MaturityClose'); // MaturityClose, PrematureClose, Renewal
  const manualActionChoiceAccIdRef = React.useRef<number>(0);
  const [closureDate, setClosureDate] = useState<string>(activeBusinessDate);
  const [renewalType, setRenewalType] = useState<string>('PrincipalPlusInterest'); // PrincipalOnly, PrincipalPlusInterest
  const [targetSchemeId, setTargetSchemeId] = useState<number>(0);
  const [renewalDurationValue, setRenewalDurationValue] = useState<number>(12);
  const [renewalDurationType, setRenewalDurationType] = useState<'Days' | 'Months' | 'Years'>('Months');
  const [renewalInterestRateInput, setRenewalInterestRateInput] = useState<string>('');
  const [isRenewalRateManuallyEdited, setIsRenewalRateManuallyEdited] = useState<boolean>(false);
  const [renewedSuccessData, setRenewedSuccessData] = useState<any | null>(null);
  const [showReceiptPrintModal, setShowReceiptPrintModal] = useState<boolean>(false);
  const [printInitialSide, setPrintInitialSide] = useState<'front' | 'endorsement'>('front');
  const [printAccountData, setPrintAccountData] = useState<any | null>(null);
  const openRenewedPrintModal = (data: any, side: 'front' | 'endorsement') => {
    setPrintAccountData({
      fdAccountID: data.fdAccountID || 0,
      accountNo: data.newAccountNo,
      receiptNo: data.newReceiptNo || data.newAccountNo,
      oldReceiptNo: data.oldReceiptNo,
      oldAccountNo: data.oldAccountNo,
      oldDepositAmount: data.oldDepositAmount,
      effectivePolicy: data.effectivePolicy,
      durationText: data.duration,
      branchName: data.branchName,
      renewalCycleNo: data.renewalCycleNo || 1,
      parentFdAccountID: data.parentFdAccountID || null,
      customerName: data.customerName,
      cifNo: data.cifNo,
      schemeName: data.schemeName,
      schemeCode: data.schemeCode,
      depositAmount: data.depositAmount,
      interestRate: data.interestRate,
      openingDate: data.openingDateIso || data.openingDate,
      maturityDate: data.maturityDateIso || data.maturityDate,
      maturityAmount: data.maturityAmount,
      status: 'Active',
      interestType: data.interestType,
      monthlyInterestAmount: data.monthlyInterestAmount
    });
    setPrintInitialSide(side);
    setShowReceiptPrintModal(true);
  };
  const [sansthaRenewalPolicy, setSansthaRenewalPolicy] = useState<'NEW_RECEIPT' | 'RETAIN_ORIGINAL' | 'NEXT_LEGACY' | 'HYBRID_CHOICE'>('NEW_RECEIPT');
  const [allowManualRenewalReceipt, setAllowManualRenewalReceipt] = useState<boolean>(false);
  const [sansthaPolicyError, setSansthaPolicyError] = useState<string>('');
  const [receiptNoMode, setReceiptNoMode] = useState<'NEW_RECEIPT' | 'RETAIN_ORIGINAL' | 'NEXT_LEGACY' | 'CUSTOM'>('NEW_RECEIPT');
  const [customReceiptNo, setCustomReceiptNo] = useState<string>('');
  const [nextLegacyPreview, setNextLegacyPreview] = useState<string>('');

  const computeDaysForTenor = (baseDateStr: string, dType: 'Days' | 'Months' | 'Years', dVal: number): number => {
    const start = new Date((baseDateStr || activeBusinessDate) + 'T00:00:00');
    if (isNaN(start.getTime())) return dVal;
    if (dType === 'Days') return Math.max(1, dVal);
    const end = new Date(start);
    if (dType === 'Years') {
      end.setFullYear(end.getFullYear() + dVal);
    } else {
      end.setMonth(end.getMonth() + dVal);
    }
    return Math.max(1, Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
  };

  const resolveDefaultRenewalTenorForScheme = (
    sch: FdScheme | undefined,
    acc?: FdAccount | null
  ): { durType: 'Days' | 'Months' | 'Years'; durVal: number } => {
    let contractedDays = Number((acc as any)?.durationInDays || 0);
    if (contractedDays <= 0 && acc?.openingDate && acc?.maturityDate) {
      const oDt = new Date(acc.openingDate.split('T')[0] + 'T00:00:00');
      const mDt = new Date(acc.maturityDate.split('T')[0] + 'T00:00:00');
      if (!isNaN(oDt.getTime()) && !isNaN(mDt.getTime()) && mDt > oDt) {
        contractedDays = Math.round((mDt.getTime() - oDt.getTime()) / (1000 * 60 * 60 * 24));
      }
    }

    let durType: 'Days' | 'Months' | 'Years' = ((sch?.durationType as any) || 'Months');
    let durVal: number = sch && sch.durationMonths > 0 ? sch.durationMonths : 12;

    if (acc && sch && acc.fdSchemeID === sch.fdSchemeID) {
      const accDurVal = Number((acc as any).durationValue || 0);
      const accDurType = (acc as any).durationType as ('Days' | 'Months' | 'Years' | undefined);
      if (accDurVal > 0 && (accDurType === 'Days' || accDurType === 'Months' || accDurType === 'Years')) {
        durType = accDurType;
        durVal = accDurVal;
      } else if (contractedDays > 0) {
        durType = 'Days';
        durVal = contractedDays;
      }
    }

    if (sch && sch.schemeDurationModel === 'Slab' && sch.slabs && sch.slabs.length > 0) {
      const activeSlabs = sch.slabs.filter(s => s.isActive !== false);
      if (activeSlabs.length > 0) {
        const candidateDays = computeDaysForTenor(closureDate, durType, durVal);
        const fitsCurrent = activeSlabs.some(s => candidateDays >= Number(s.fromDays) && candidateDays <= Number(s.toDays));
        if (!fitsCurrent) {
          if (contractedDays > 0 && activeSlabs.some(s => contractedDays >= Number(s.fromDays) && contractedDays <= Number(s.toDays))) {
            durType = 'Days';
            durVal = contractedDays;
          } else {
            const sortedSlabs = [...activeSlabs].sort(
              (a, b) => Math.abs(Number(a.fromDays) - candidateDays) - Math.abs(Number(b.fromDays) - candidateDays)
            );
            durType = 'Days';
            durVal = Math.max(1, Number(sortedSlabs[0].fromDays));
          }
        }
      }
    }

    return { durType, durVal };
  };

  const handleTargetSchemeChange = (nextSchemeId: number) => {
    setTargetSchemeId(nextSchemeId);
    setIsRenewalRateManuallyEdited(false);
    const sch = schemes.find(s => s.fdSchemeID === nextSchemeId);
    if (sch) {
      const { durType, durVal } = resolveDefaultRenewalTenorForScheme(sch, selectedAccount);
      setRenewalDurationType(durType);
      setRenewalDurationValue(durVal);
    }
  };

  // Automatically sync renewal scheme & valid tenor whenever selected FD account or schemes list loads/changes
  useEffect(() => {
    setIsRenewalRateManuallyEdited(false);
    if (schemes.length === 0) return;
    if (selectedAccount) {
      const matchedSch =
        schemes.find(s => s.fdSchemeID === selectedAccount.fdSchemeID) ||
        schemes.find(s => s.schemeName === selectedAccount.schemeName) ||
        schemes[0];
      if (matchedSch) {
        setTargetSchemeId(matchedSch.fdSchemeID);
        const { durType, durVal } = resolveDefaultRenewalTenorForScheme(matchedSch, selectedAccount);
        setRenewalDurationType(durType);
        setRenewalDurationValue(durVal);
      }
    }
  }, [selectedAccount?.fdAccountID, schemes.length]);

  // Sync CBS Business Date if changed
  useEffect(() => {
    if (user?.businessDate) {
      const bDate = user.businessDate.split('T')[0];
      setClosureDate(bDate);
      setChequeDate(bDate);
    }
  }, [user?.businessDate]);

  // Overdue interest & Renewal Effective controls
  const [applyOverdueInterest, setApplyOverdueInterest] = useState<boolean>(true);
  const [overdueInterestRate, setOverdueInterestRate] = useState<number>(3.00); // Standard SB / Overdue Rate 3%
  const [renewalEffectiveFrom, setRenewalEffectiveFrom] = useState<'ClosureDate' | 'MaturityDate'>('ClosureDate');

  // Payment Mode states
  const [paymentMode, setPaymentMode] = useState<'Cash' | 'Bank' | 'Transfer'>('Cash');
  const [bankAccountLedgerID, setBankAccountLedgerID] = useState<number>(0);
  const [chequeNo, setChequeNo] = useState<string>('');
  const [chequeDate, setChequeDate] = useState<string>(activeBusinessDate);
  const [memberSavingAccounts, setMemberSavingAccounts] = useState<SavingAccount[]>([]);
  const [knownSavingAccountsMap, setKnownSavingAccountsMap] = useState<Record<number, SavingAccount>>({});
  const [selectedSavingAccountId, setSelectedSavingAccountId] = useState<number | ''>('');
  const [thirdPartyTransferReason, setThirdPartyTransferReason] = useState<string>(THIRD_PARTY_TRANSFER_REASONS[0]);
  const [passingCreditedSaving, setPassingCreditedSaving] = useState<any | null>(null);
  const lastFetchedSavFdIdRef = React.useRef<number>(0);

  const cacheSavingAccounts = React.useCallback((items: SavingAccount[]) => {
    if (!Array.isArray(items) || items.length === 0) return;
    setKnownSavingAccountsMap((prev) => {
      const next = { ...prev };
      for (const item of items) {
        if (item && item.savingAccountID > 0) {
          next[item.savingAccountID] = item;
        }
      }
      return next;
    });
  }, []);
  const [adjustInLoan, setAdjustInLoan] = useState<boolean>(false);
  const [targetLoanAccountId, setTargetLoanAccountId] = useState<number>(0);
  const [loanAdjustmentAmount, setLoanAdjustmentAmount] = useState<string>('');
  const [surplusPaymentMode, setSurplusPaymentMode] = useState<'Cash' | 'Bank' | 'Transfer'>('Cash');
  const [surplusBankLedgerID, setSurplusBankLedgerID] = useState<number>(0);
  const [surplusSavingAccountId, setSurplusSavingAccountId] = useState<number | ''>('');
  const [surplusChequeNo, setSurplusChequeNo] = useState<string>('');
  const [narration, setNarration] = useState<string>('');

  // Active Loans Info state (Informational only)
  const [activeLoansData, setActiveLoansData] = useState<ActiveLoansResponse | null>(null);
  const [loadingLoans, setLoadingLoans] = useState<boolean>(false);

  // UI toggle states
  const [showVoucherPreview, setShowVoucherPreview] = useState<boolean>(false);
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState<boolean>(false);
  const [showInlineSchedule, setShowInlineSchedule] = useState<boolean>(false);
  const [showCustomLedgerPickers, setShowCustomLedgerPickers] = useState<boolean>(false);

  // 🛡️ Live Premature Preview State from Backend (RBI Tenor Slabs Resolution)
  const [prematurePreview, setPrematurePreview] = useState<any>(null);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(false);

  // ✍️ Manual Amount Override states (Legacy Reconciliation)
  const [isManualOverride, setIsManualOverride] = useState<boolean>(false);
  const [manualOverrideReason, setManualOverrideReason] = useState<string>('');
  const [customAccruedInterest, setCustomAccruedInterest] = useState<string>('');
  const [customOverdueInterest, setCustomOverdueInterest] = useState<string>('');
  const [customPrematureInterest, setCustomPrematureInterest] = useState<string>('');
  const getDefaultDebitModeForAccount = (_acc?: FdAccount | null): 'Split' => 'Split';

  const [interestDebitMode, setInterestDebitMode] = useState<'Split'>('Split');
  const [postedIntrDebitInput, setPostedIntrDebitInput] = useState<string>('');
  const [postedIntrLedgerId, setPostedIntrLedgerId] = useState<number | ''>('');
  const [expenseIntrDebitInput, setExpenseIntrDebitInput] = useState<string>('');
  const [expenseIntrLedgerId, setExpenseIntrLedgerId] = useState<number | ''>('');
  const [enablePrematureReversal, setEnablePrematureReversal] = useState<boolean>(false);
  const [prematureReversalInput, setPrematureReversalInput] = useState<string>('');
  const [reversalCreditLedgerId, setReversalCreditLedgerId] = useState<number | ''>('');
  const [deductionRows, setDeductionRows] = useState<{ ledgerID: number | ''; amount: string; remarks?: string }[]>([]);
  const [showDeductionsPanel, setShowDeductionsPanel] = useState<boolean>(false);
  const [totalBoxDraft, setTotalBoxDraft] = useState<string | null>(null);

  const totalManualDeductions = useMemo(
    () =>
      Math.round(
        deductionRows.reduce((sum, r) => sum + Math.max(0, parseFloat(r.amount || '0') || 0), 0) * 100
      ) / 100,
    [deductionRows]
  );

  const addDeductionRow = () => {
    setShowDeductionsPanel(true);
    setDeductionRows((prev) => [...prev, { ledgerID: '', amount: '', remarks: '' }]);
  };

  const updateDeductionRow = (idx: number, patch: Partial<{ ledgerID: number | ''; amount: string; remarks?: string }>) => {
    setDeductionRows((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const removeDeductionRow = (idx: number) => {
    setDeductionRows((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length === 0) setShowDeductionsPanel(false);
      return next;
    });
  };

  const handleResetManualOverride = (targetAcc?: FdAccount | null) => {
    const accRef = targetAcc !== undefined ? targetAcc : selectedAccount;
    setIsManualOverride(false);
    setManualOverrideReason('');
    setCustomAccruedInterest('');
    setCustomOverdueInterest('');
    setCustomPrematureInterest('');
    setInterestDebitMode(getDefaultDebitModeForAccount(accRef));
    setPostedIntrDebitInput('');
    setPostedIntrLedgerId('');
    setExpenseIntrDebitInput('');
    setExpenseIntrLedgerId('');
    setEnablePrematureReversal(false);
    setPrematureReversalInput('');
    setReversalCreditLedgerId('');
    setDeductionRows([]);
    setShowDeductionsPanel(false);
    setTotalBoxDraft(null);
    setShowCustomLedgerPickers(false);
  };

  useEffect(() => {
    if (!selectedAccount || isPassingMode) return;
    setInterestDebitMode(getDefaultDebitModeForAccount(selectedAccount));
    setPostedIntrDebitInput('');
    setPostedIntrLedgerId('');
    setExpenseIntrDebitInput('');
    setExpenseIntrLedgerId('');
    setEnablePrematureReversal(false);
    setPrematureReversalInput('');
    setReversalCreditLedgerId('');
    setDeductionRows([]);
    setShowDeductionsPanel(false);
    setTotalBoxDraft(null);
    setShowCustomLedgerPickers(false);
  }, [selectedAccount?.fdAccountID, isPassingMode]);

  useEffect(() => {
    if (!selectedAccount || isPassingMode) return;
    setPostedIntrDebitInput('');
    setExpenseIntrDebitInput('');
    setEnablePrematureReversal(false);
    setPrematureReversalInput('');
    setTotalBoxDraft(null);
  }, [actionType]);

  useEffect(() => {
    if (isPassingMode && voucherId) {
      loadPassingClosure(voucherId);
    }
  }, [isPassingMode, voucherId]);

  const loadPassingClosure = async (vId: number) => {
    setPassingLoading(true);
    try {
      const res = await axios.get(`/api/FdAccounts/closure-by-voucher/${vId}`);
      const { fdAccount, closureDetails, voucher } = res.data;
      setPassingVoucherData(voucher);

      if (fdAccount) {
        hydratedFdIdsRef.current.add(fdAccount.fdAccountID);
        setSelectedAccId(fdAccount.fdAccountID);
        setSelectedAccount(fdAccount);
        setSelectedDepositorKey(getDepositorSyntheticId(fdAccount));
        if (fdAccount.branchID) {
          setSelectedBranchId(fdAccount.branchID);
        }
        setAccounts((prev) =>
          prev.some((a) => a.fdAccountID === fdAccount.fdAccountID) ? prev : [fdAccount, ...prev]
        );
      }
      if (closureDetails) {
        setActionType(closureDetails.closureType || 'MaturityClose');
        if (closureDetails.closureDate) {
          setClosureDate(closureDetails.closureDate.split('T')[0]);
        }
        if (closureDetails.narration) {
          setNarration(closureDetails.narration);
        }
        if (closureDetails.creditedSavingAccount) {
          const cs = closureDetails.creditedSavingAccount;
          setPassingCreditedSaving(cs);
          setPaymentMode('Transfer');
          if (cs.savingAccountID > 0) {
            setSelectedSavingAccountId(cs.savingAccountID);
            cacheSavingAccounts([
              {
                savingAccountID: cs.savingAccountID,
                accountNo: cs.accountNo,
                displayLegacyNo: cs.displayLegacyNo,
                customerID: cs.customerID,
                customerName: cs.customerName,
                cifNo: cs.cifNo,
                branchID: cs.branchID,
                branchName: cs.branchName,
                ledgerName: cs.ledgerName,
                currentBalance: Number(cs.transferAmount || 0),
                status: 'Active'
              }
            ]);
          }
        } else {
          setPassingCreditedSaving(null);
        }
      }
    } catch (err: any) {
      console.error('Error loading FD closure/renewal voucher:', err);
      alert('मुदत ठेव व्हाउचर लोड करताना त्रुटी आली: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingLoading(false);
    }
  };

  const handlePassVoucher = async () => {
    if (!voucherId) return;
    const actionLabel = actionType === 'Renewal' ? 'नूतनीकरण' : 'क्लोजर';
    if (!window.confirm(`आपण खात्रीपूर्वक हे मुदत ठेव ${actionLabel} व्हाउचर मंजूर व पास करू इच्छिता?`)) return;
    setPassingActionLoading(true);
    try {
      await axios.post('/api/VoucherPosting/Post', [voucherId]);
      alert('व्हाउचर यशस्वीरीत्या मंजूर व पास करण्यात आले!');
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      alert('व्हाउचर पास करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingActionLoading(false);
    }
  };

  const handleRejectVoucher = async () => {
    if (!voucherId) return;
    if (!rejectReason.trim()) {
      alert('कृपया नामंजूर / रद्द करण्याचे कारण नमूद करा.');
      return;
    }
    setPassingActionLoading(true);
    try {
      await axios.delete(`/api/VoucherPosting/${voucherId}?reason=${encodeURIComponent(rejectReason)}`);
      alert('व्हाउचर यशस्वीरित्या नामंजूर / रद्द करण्यात आले!');
      setRejectModalOpen(false);
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      alert('व्हाउचर रद्द करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingActionLoading(false);
    }
  };

  const calculatePrematureRate = (
    account: FdAccount,
    scheme: FdScheme | null | undefined,
    actualDays: number
  ): number => {
    return resolvePrematureRateDetails(account, scheme, actualDays).prematureRate;
  };

  const resolvePrematureRateDetails = (
    account: FdAccount,
    scheme: FdScheme | null | undefined,
    actualDays: number
  ): PrematureRateResolution => {
    const isSenior = account.isSeniorCitizen || (account.birthDate ? (new Date(closureDate).getTime() - new Date(account.birthDate).getTime()) / (365.25 * 24 * 60 * 60 * 1000) >= 60 : false);

    if (scheme?.slabs && scheme.slabs.length > 0) {
      const activeSlabs = scheme.slabs.filter(s => s.isActive !== false);
      if (activeSlabs.length > 0) {
        let minFromDays = Math.min(...activeSlabs.map(s => Number(s.fromDays)));
        if ((scheme as any)?.minDurationDays && Number((scheme as any).minDurationDays) > 0) {
          minFromDays = Math.min(minFromDays, Number((scheme as any).minDurationDays));
        }

        // 1. Minimum Holding Period Rule: RBI & MCS Act mandates 0% interest if closed before minimum tenor
        if (actualDays < minFromDays) {
          return {
            prematureRate: 0,
            slabRate: 0,
            penaltyRate: 0,
            matchedSlabText: `किमान ${minFromDays} दिवस आवश्यक (ठेव फक्त ${actualDays} दिवस)`,
            isMinimumPeriodViolated: true,
            resolutionNote: `आरबीआय नियमानुसार किमान ठेव कालावधीपूर्वी (${actualDays} दिवस < ${minFromDays} दिवस) बंद केल्याने ०.००% (शून्य) व्याज देय आहे.`
          };
        }

        // 2. Exact Run Period Slab Match
        const matched = activeSlabs.find(s => actualDays >= Number(s.fromDays) && actualDays <= Number(s.toDays));
        if (matched) {
          const sRate = isSenior && Number(matched.seniorCitizenRate) > 0 ? Number(matched.seniorCitizenRate) : Number(matched.interestRate);
          if (Number(matched.prematureRate) > 0) {
            const finalPrematureRate = Math.min(account.interestRate, Number(matched.prematureRate));
            const penalty = Math.max(0, account.interestRate - finalPrematureRate);
            return {
              prematureRate: finalPrematureRate,
              slabRate: sRate,
              penaltyRate: penalty,
              matchedSlabText: `${matched.fromDays} ते ${matched.toDays} दिवस (स्लॅब दर: ${sRate}%)`,
              isMinimumPeriodViolated: false,
              resolutionNote: `कालावधी स्लॅब (${matched.fromDays}-${matched.toDays} दिवस) पूर्वनिर्धारित मुदतपूर्व दर ${finalPrematureRate}% थेट लागू.`
            };
          }

          const penalty = 1.0;
          const baseRate = Math.min(account.interestRate, sRate);
          const finalPrematureRate = Math.max(0, baseRate - penalty);
          return {
            prematureRate: finalPrematureRate,
            slabRate: sRate,
            penaltyRate: penalty,
            matchedSlabText: `${matched.fromDays} ते ${matched.toDays} दिवस (स्लॅब दर: ${sRate}%)`,
            isMinimumPeriodViolated: false,
            resolutionNote: `आरबीआय स्लॅब नियम: प्रत्यक्ष ${actualDays} दिवस स्लॅब (${matched.fromDays}-${matched.toDays} दिवस) दर ${sRate}%, मूळ करार दर ${account.interestRate}%, दंड -${penalty}% -> अंतिम लागू मुदतपूर्व दर: ${finalPrematureRate}%`
          };
        }

        // Held beyond max slab
        const sorted = [...activeSlabs].sort((a, b) => Number(b.toDays) - Number(a.toDays));
        const maxSlab = sorted[0];
        if (maxSlab && actualDays > Number(maxSlab.toDays)) {
          const sRate = isSenior && Number(maxSlab.seniorCitizenRate) > 0 ? Number(maxSlab.seniorCitizenRate) : Number(maxSlab.interestRate);
          const penalty = 1.0;
          const baseRate = Math.min(account.interestRate, sRate);
          const finalPrematureRate = Math.max(0, baseRate - penalty);
          return {
            prematureRate: finalPrematureRate,
            slabRate: sRate,
            penaltyRate: penalty,
            matchedSlabText: `${maxSlab.fromDays} ते ${maxSlab.toDays}+ दिवस (कमाल स्लॅब दर: ${sRate}%)`,
            isMinimumPeriodViolated: false,
            resolutionNote: `आरबीआय स्लॅब नियम: प्रत्यक्ष ${actualDays} दिवस कमाल स्लॅब (${maxSlab.fromDays}-${maxSlab.toDays} दिवस) दर ${sRate}%, करार दर ${account.interestRate}%, दंड -${penalty}% -> अंतिम लागू मुदतपूर्व दर: ${finalPrematureRate}%`
          };
        }
      }
    }

    // Fallback for Fixed schemes with no active slabs
    const minHoldingDays = (scheme as any)?.minDurationDays || 7;
    if (actualDays < minHoldingDays) {
      return {
        prematureRate: 0,
        slabRate: 0,
        penaltyRate: 0,
        matchedSlabText: `किमान ${minHoldingDays} दिवस आवश्यक (ठेव फक्त ${actualDays} दिवस)`,
        isMinimumPeriodViolated: true,
        resolutionNote: `आरबीआय नियमानुसार किमान ठेव कालावधीपूर्वी (${actualDays} दिवस < ${minHoldingDays} दिवस) बंद केल्याने ०.००% (शून्य) व्याज देय आहे.`
      };
    }

    const fixedPenalty = 1.0;
    const fixedPremature = (scheme?.prematureInterestRate && scheme.prematureInterestRate > 0)
      ? Math.min(account.interestRate, Number(scheme.prematureInterestRate))
      : Math.max(0, account.interestRate - fixedPenalty);
    const effPenalty = (scheme?.prematureInterestRate && scheme.prematureInterestRate > 0)
      ? Math.max(0, account.interestRate - fixedPremature)
      : fixedPenalty;

    return {
      prematureRate: fixedPremature,
      slabRate: account.interestRate,
      penaltyRate: effPenalty,
      matchedSlabText: 'फिक्स्ड योजना (विना-स्लॅब)',
      isMinimumPeriodViolated: false,
      resolutionNote: `फिक्स्ड योजना करार दर: ${account.interestRate}%, दंड: -${effPenalty}% -> अंतिम मुदतपूर्व दर: ${fixedPremature}%`
    };
  };

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const API_URL = '/api';

  const getDepositorSyntheticId = (acc?: FdAccount | null): number => {
    if (!acc) return 0;
    const cId = Number(acc.customerID || 0);
    if (cId > 0) return cId;
    const mId = Number(acc.memberID || 0);
    if (mId > 0) return 100000000 + mId;
    return 200000000 + Number(acc.fdAccountID || 0);
  };

  const fetchBranches = async () => {
    const cached = getCachedMasterData('/api/Branches');
    if (Array.isArray(cached) && cached.length > 0) {
      setBranches(cached);
      return;
    }
    try {
      const res = await axios.get(`${API_URL}/Branches`);
      if (Array.isArray(res.data)) {
        setBranches(res.data);
      }
    } catch (e) {
      console.error('Error fetching branches', e);
    }
  };

  const fetchCustomerDirectory = async () => {
    const cached = getCachedMasterData('/api/Customers?lightweight=true') || getCachedMasterData('/api/Customers');
    if (Array.isArray(cached) && cached.length > 0) {
      setCustomersDirectory(cached);
      return;
    }
    try {
      const res = await axios.get(`${API_URL}/Customers`, { params: { lightweight: true } });
      const rows = Array.isArray(res.data) ? res.data : Array.isArray(res.data?.items) ? res.data.items : [];
      if (rows.length > 0) {
        setCustomersDirectory(rows);
      }
    } catch (e) {
      console.error('Error fetching lightweight customer directory', e);
    }
  };

  // Lazy On-Click Loader: Fetches Matured & Renewal-Eligible FDs ONLY when operator clicks the drawer button
  const fetchMaturedReadyList = async (overrideBranchId?: number, force = false) => {
    const bId = overrideBranchId !== undefined ? overrideBranchId : selectedBranchId;
    const refDate = closureDate || activeBusinessDate;
    const cacheKey = `${bId || 0}|${refDate}`;
    if (!force && maturedListLoadedKey === cacheKey) {
      return;
    }
    setMaturedListLoading(true);
    try {
      const params: Record<string, any> = {
        light: true,
        activeOnly: true,
        maturedOnly: true,
        maturedAsOfDate: refDate
      };
      if (bId && bId > 0) params.branchId = bId;
      const res = await axios.get(`${API_URL}/FdAccounts`, { params });
      const list: FdAccount[] = (Array.isArray(res.data) ? res.data : []).filter(
        (a: any) => a.status !== 'Closed' && a.status !== 'Renewed' && getFdEffectiveStatus(a, refDate).key === 'Matured'
      );
      list.sort((a, b) => (a.maturityDate || '').localeCompare(b.maturityDate || ''));
      setMaturedListItems(list);
      setMaturedListLoadedKey(cacheKey);
    } catch (err) {
      console.error('Error lazy-fetching matured FD accounts:', err);
      setMaturedListItems([]);
    } finally {
      setMaturedListLoading(false);
    }
  };

  const fetchTodaySummary = async (overrideBranchId?: number, overrideDate?: string) => {
    try {
      const bId = overrideBranchId !== undefined ? overrideBranchId : selectedBranchId;
      const dt = overrideDate || closureDate || activeBusinessDate;
      const params: Record<string, any> = { date: dt };
      if (bId && bId > 0) params.branchId = bId;
      const res = await axios.get(`${API_URL}/FdAccounts/closure-today-summary`, { params });
      if (res.data) {
        setTodayTotalCash(Number(res.data.todayCash) || 0);
        setTodayTotalBank(Number(res.data.todayBank) || 0);
        setTodayClosureCount(Number(res.data.todayClosureCount) || 0);
        setTodayRenewalCount(Number(res.data.todayRenewalCount) || 0);
        setTotalClosedCount(Number(res.data.totalClosedOrRenewedCount) || 0);
      }
    } catch (err) {
      console.error('Failed to fetch FD closure today summary:', err);
    }
  };

  const fetchClosedHistory = async (
    overrideBranchId?: number,
    overridePage?: number,
    overrideSearch?: string
  ) => {
    setClosedHistoryLoading(true);
    try {
      const bId = overrideBranchId !== undefined ? overrideBranchId : selectedBranchId;
      const pg = overridePage !== undefined ? overridePage : closedHistoryPage;
      const q = overrideSearch !== undefined ? overrideSearch : closedHistorySearch;
      const params: Record<string, any> = {
        light: true,
        closedOnly: true,
        page: pg,
        pageSize: CLOSED_HISTORY_PAGE_SIZE
      };
      if (bId && bId > 0) params.branchId = bId;
      if (q && q.trim()) params.search = q.trim();
      const res = await axios.get(`${API_URL}/FdAccounts`, { params });
      const list: FdAccount[] = Array.isArray(res.data) ? res.data : [];
      setClosedHistoryItems(list);
      const totalHdr = res.headers?.['x-total-count'] || res.headers?.['X-Total-Count'];
      setClosedHistoryTotal(totalHdr ? parseInt(String(totalHdr), 10) || list.length : list.length);
    } catch (err) {
      console.error('Error fetching closed/renewed FD history:', err);
      setClosedHistoryItems([]);
    } finally {
      setClosedHistoryLoading(false);
    }
  };

  useEffect(() => {
    fetchBranches();
    fetchCustomerDirectory();
    fetchTodaySummary(initialBranchId, activeBusinessDate);
    fetchAccounts(initialBranchId, false);
    fetchSchemes();
    fetchBankLedgers();
    axios
      .get(`${API_URL}/SansthaDetails`)
      .then((res) => {
        const row = Array.isArray(res.data) ? res.data[0] : res.data;
        if (!row) {
          setSansthaPolicyError('संस्था पावती क्रमांक धोरण माहिती उपलब्ध नाही. कृपया संस्था मास्टर तपासा.');
          return;
        }
        setSansthaPolicyError('');
        const pol = (row.fdRenewalReceiptPolicy || 'NEW_RECEIPT') as 'NEW_RECEIPT' | 'RETAIN_ORIGINAL' | 'NEXT_LEGACY' | 'HYBRID_CHOICE';
        setSansthaRenewalPolicy(pol);
        const allowManual = pol === 'RETAIN_ORIGINAL' ? false : Boolean(row.allowManualReceiptNoOnRenewal);
        setAllowManualRenewalReceipt(allowManual);
        setReceiptNoMode(
          pol === 'RETAIN_ORIGINAL'
            ? 'RETAIN_ORIGINAL'
            : pol === 'NEXT_LEGACY'
            ? 'NEXT_LEGACY'
            : 'NEW_RECEIPT'
        );
      })
      .catch((err) => {
        console.error('Failed to fetch SansthaDetails FD renewal policy', err);
        setSansthaPolicyError('संस्था पावती धोरण लोड करण्यात त्रुटी आली. कृपया नेटवर्क तपासून पेज रिफ्रेश करा.');
      });

    return () => {
      accountAbortRef.current?.abort();
      previewAbortRef.current?.abort();
    };
  }, []);

  // Lazy server search when Reopen Closed FD modal is open
  useEffect(() => {
    if (!showReopenModal) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setReopenSearching(true);
      try {
        const params: Record<string, any> = {
          light: true,
          closedOnly: true,
          page: 1,
          pageSize: 25
        };
        if (selectedBranchId && selectedBranchId > 0) params.branchId = selectedBranchId;
        if (reopenSearchTerm.trim()) params.search = reopenSearchTerm.trim();
        const res = await axios.get(`${API_URL}/FdAccounts`, { params });
        if (!cancelled) {
          const list: FdAccount[] = Array.isArray(res.data) ? res.data : [];
          setAllClosedAccounts(list.filter((a) => a.status === 'Closed' || a.status === 'Renewed'));
        }
      } catch (err) {
        if (!cancelled) setAllClosedAccounts([]);
      } finally {
        if (!cancelled) setReopenSearching(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showReopenModal, reopenSearchTerm, selectedBranchId]);

  // Lazy paginated load when Closed/Renewed History modal opens or page/search changes
  useEffect(() => {
    if (!showClosedHistoryModal) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        fetchClosedHistory(selectedBranchId, closedHistoryPage, closedHistorySearch);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showClosedHistoryModal, closedHistoryPage, closedHistorySearch, selectedBranchId]);

  useEffect(() => {
    const branchId = selectedAccount?.branchID;
    const schemeId = targetSchemeId > 0 ? targetSchemeId : selectedAccount?.fdSchemeID;
    const needsNextLegacyPreview =
      Boolean(branchId && branchId > 0) &&
      (sansthaRenewalPolicy === 'NEXT_LEGACY' ||
        receiptNoMode === 'NEXT_LEGACY' ||
        sansthaRenewalPolicy === 'HYBRID_CHOICE');

    if (!needsNextLegacyPreview || !branchId) {
      setNextLegacyPreview('');
      return;
    }

    let cancelled = false;
    const qs = schemeId && schemeId > 0 ? `?schemeId=${schemeId}` : '';
    axios
      .get(`${API_URL}/FdAccounts/next-account-no/${branchId}${qs}`)
      .then((res) => {
        if (!cancelled) {
          setNextLegacyPreview(res.data?.nextLegacyAccountNo ? String(res.data.nextLegacyAccountNo) : '');
        }
      })
      .catch((err) => {
        console.error('Failed to fetch next legacy FD number preview', err);
        if (!cancelled) setNextLegacyPreview('');
      });

    return () => {
      cancelled = true;
    };
  }, [selectedAccount?.branchID, selectedAccount?.fdSchemeID, targetSchemeId, sansthaRenewalPolicy, receiptNoMode]);

  const fetchBankLedgers = async () => {
    try {
      const res = await axios.get(`${API_URL}/Ledgers`);
      const rawLedgers: RawLedgerItem[] = Array.isArray(res.data) ? res.data : [];
      setAllLedgers(rawLedgers);
      const filteredBanks = filterBankAccountLedgers(rawLedgers);
      setBankLedgers(filteredBanks as Ledger[]);
    } catch (e) {
      console.error('Error fetching bank ledgers', e);
    }
  };

  const fetchCustomerSavingsAccounts = async (customerId?: number, memberId?: number, forceAutoSelect = false) => {
    if ((!customerId || customerId <= 0) && (!memberId || memberId <= 0)) {
      setMemberSavingAccounts([]);
      if (forceAutoSelect) {
        setSelectedSavingAccountId('');
        setSurplusSavingAccountId('');
      }
      return;
    }
    try {
      const url = customerId
        ? `${API_URL}/SavingAccounts/lookup?customerId=${customerId}&onlyActive=true&limit=30`
        : `${API_URL}/SavingAccounts?memberId=${memberId}`;
      const res = await axios.get(url);
      const list: SavingAccount[] = Array.isArray(res.data)
        ? res.data.filter((a: any) => a.status === 'Active' || !a.status)
        : [];
      setMemberSavingAccounts(list);
      if (list.length > 0) {
        cacheSavingAccounts(list);
      }
      setSelectedSavingAccountId((prev) => {
        if (!forceAutoSelect && prev && Number(prev) > 0) return prev;
        return list.length > 0 ? list[0].savingAccountID : '';
      });
      setSurplusSavingAccountId((prev) => {
        if (!forceAutoSelect && prev && Number(prev) > 0) return prev;
        return list.length > 0 ? list[0].savingAccountID : '';
      });
    } catch (err) {
      console.error('Error fetching customer savings accounts', err);
      setMemberSavingAccounts([]);
      if (forceAutoSelect) {
        setSelectedSavingAccountId('');
        setSurplusSavingAccountId('');
      }
    }
  };

  const fetchActiveLoans = async (
    fdAccountId: number,
    asOfDateStr?: string,
    expectedSeq?: number,
    signal?: AbortSignal
  ) => {
    if (!fdAccountId || fdAccountId <= 0) {
      setActiveLoansData(null);
      return;
    }
    const seq = expectedSeq ?? accountLoadSeqRef.current;
    setLoadingLoans(true);
    try {
      const qDate = asOfDateStr || closureDate;
      const res = await axios.get(`${API_URL}/FdAccounts/${fdAccountId}/ActiveLoans`, {
        params: qDate ? { asOfDate: qDate } : {},
        signal
      });
      if (signal?.aborted || accountLoadSeqRef.current !== seq) return;
      const data: ActiveLoansResponse = res.data;
      setActiveLoansData(data);
      if (data?.hasActiveLoan && Array.isArray(data.loans) && data.loans.length > 0) {
        const directMatch = data.directLienLoanNo
          ? data.loans.find(l => l.loanAccountNo === data.directLienLoanNo)
          : undefined;
        setTargetLoanAccountId(prev =>
          directMatch
            ? directMatch.loanAccountId
            : (prev > 0 && data.loans.some(l => l.loanAccountId === prev) ? prev : data.loans[0].loanAccountId)
        );
        if (!isPassingMode) {
          const matchedAcc =
            (selectedAccount && selectedAccount.fdAccountID === fdAccountId ? selectedAccount : null) ||
            accounts.find(a => a.fdAccountID === fdAccountId);
          const isDirectLien = Boolean(data.hasDirectLien || matchedAcc?.isLienMarked);
          setAdjustInLoan(isDirectLien);
          if (isDirectLien && matchedAcc && manualActionChoiceAccIdRef.current !== fdAccountId) {
            const cDt = new Date((asOfDateStr || closureDate || activeBusinessDate) + 'T00:00:00');
            const mDt = new Date(matchedAcc.maturityDate.split('T')[0] + 'T00:00:00');
            if (!isNaN(cDt.getTime()) && !isNaN(mDt.getTime()) && cDt.getTime() >= mDt.getTime()) {
              setActionType('Renewal');
            }
          }
        }
      } else {
        setTargetLoanAccountId(0);
        setAdjustInLoan(false);
      }
    } catch (err: any) {
      if (axios.isCancel(err) || err?.name === 'CanceledError' || signal?.aborted) return;
      console.error('Error fetching active loans', err);
      if (accountLoadSeqRef.current === seq) {
        setActiveLoansData(null);
      }
    } finally {
      if (!signal?.aborted && accountLoadSeqRef.current === seq) {
        setLoadingLoans(false);
      }
    }
  };

  // 🛡️ Fetch Live Premature Preview from Server API (AbortController + Sequence Guarded)
  const fetchPrematurePreview = async (accId: number, asOfDateStr?: string) => {
    if (!accId || accId <= 0) {
      setPrematurePreview(null);
      return;
    }
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    previewReqSeqRef.current += 1;
    const seq = previewReqSeqRef.current;

    setLoadingPreview(true);
    try {
      const qDate = asOfDateStr || closureDate;
      const res = await axios.get(`${API_URL}/FdAccounts/${accId}/PrematurePreview`, {
        params: qDate ? { closureDate: qDate } : {},
        signal: controller.signal
      });
      if (controller.signal.aborted || previewReqSeqRef.current !== seq) return;
      setPrematurePreview(res.data);
    } catch (err: any) {
      if (axios.isCancel(err) || err?.name === 'CanceledError' || controller.signal.aborted) return;
      console.error('Error fetching premature preview', err);
      if (previewReqSeqRef.current === seq) {
        setPrematurePreview(null);
      }
    } finally {
      if (!controller.signal.aborted && previewReqSeqRef.current === seq) {
        setLoadingPreview(false);
      }
    }
  };

  // 🔄 Re-fetch premature preview whenever closureDate, selectedAccId or actionType changes
  useEffect(() => {
    if (actionType === 'PrematureClose' && selectedAccId && selectedAccId > 0 && closureDate) {
      fetchPrematurePreview(selectedAccId, closureDate);
    } else if (actionType !== 'PrematureClose') {
      previewAbortRef.current?.abort();
      setPrematurePreview(null);
    }
  }, [actionType, selectedAccId, closureDate]);

  // 🔄 Unified Sequence-Guarded Active Loans + Full Account Posting Breakdown Hydration
  useEffect(() => {
    if (!selectedAccId || selectedAccId <= 0) return;

    accountAbortRef.current?.abort();
    const controller = new AbortController();
    accountAbortRef.current = controller;
    accountLoadSeqRef.current += 1;
    const seq = accountLoadSeqRef.current;

    if (closureDate) {
      fetchActiveLoans(selectedAccId, closureDate, seq, controller.signal);
    }

    if (!hydratedFdIdsRef.current.has(selectedAccId)) {
      axios
        .get(`${API_URL}/FdAccounts/${selectedAccId}`, { signal: controller.signal })
        .then((res) => {
          if (controller.signal.aborted || accountLoadSeqRef.current !== seq) return;
          if (!res.data || !res.data.fdAccountID) return;
          const fullAcc: FdAccount = res.data;
          hydratedFdIdsRef.current.add(fullAcc.fdAccountID);
          setSelectedAccount((prev) =>
            prev && prev.fdAccountID === fullAcc.fdAccountID ? { ...prev, ...fullAcc } : prev
          );
          setAccounts((prev) =>
            prev.map((a) => (a.fdAccountID === fullAcc.fdAccountID ? { ...a, ...fullAcc } : a))
          );
          setCustomerMatchingFds((prev) =>
            prev.map((a) => (a.fdAccountID === fullAcc.fdAccountID ? { ...a, ...fullAcc } : a))
          );
        })
        .catch(() => {});
    }

    return () => {
      controller.abort();
    };
  }, [selectedAccId, closureDate]);

  // Unified Atomic FD Account Selector (Eliminates State Ping-Pong)
  const selectFdAccount = (acc: FdAccount | null, preserveDepositorFds = false) => {
    manualActionChoiceAccIdRef.current = 0;
    setError('');
    setSuccess('');
    setNoFdFoundAlert(null);
    setAdjustInLoan(false);
    setLoanAdjustmentAmount('');
    setSurplusPaymentMode('Cash');
    setSurplusBankLedgerID(0);
    setSurplusChequeNo('');
    setThirdPartyTransferReason(THIRD_PARTY_TRANSFER_REASONS[0]);
    handleResetManualOverride(acc);

    if (!acc) {
      accountAbortRef.current?.abort();
      previewAbortRef.current?.abort();
      accountLoadSeqRef.current += 1;
      setSelectedAccId(0);
      setSelectedAccount(null);
      if (!preserveDepositorFds) {
        setSelectedDepositorKey('');
        setCustomerMatchingFds([]);
      }
      lastFetchedSavFdIdRef.current = 0;
      setMemberSavingAccounts([]);
      setSelectedSavingAccountId('');
      setSurplusSavingAccountId('');
      setActiveLoansData(null);
      setPrematurePreview(null);
      return;
    }

    const depKey = getDepositorSyntheticId(acc);
    setSelectedDepositorKey(depKey);
    setSelectedAccId(acc.fdAccountID);
    setSelectedAccount(acc);

    // Deterministically compute initial actionType once on selection
    const cDt = new Date((closureDate || activeBusinessDate) + 'T00:00:00');
    const mDt = new Date((acc.maturityDate || activeBusinessDate).split('T')[0] + 'T00:00:00');
    const maturedNow = !isNaN(cDt.getTime()) && !isNaN(mDt.getTime()) && cDt.getTime() >= mDt.getTime();
    if (!maturedNow) {
      setActionType('PrematureClose');
    } else if (acc.isLienMarked) {
      setActionType('Renewal');
    } else {
      setActionType('MaturityClose');
    }

    lastFetchedSavFdIdRef.current = acc.fdAccountID;
    fetchCustomerSavingsAccounts(acc.customerID, acc.memberID, true);
  };

  const handleResetForm = () => {
    selectFdAccount(null, false);
    setRenewedSuccessData(null);
    setNarration('');
    setCustomReceiptNo('');
    setShowInlineSchedule(false);
    setShowVoucherPreview(false);
  };

  const fetchAccounts = async (overrideBranchId?: number, skipUrlBridge = false) => {
    try {
      const targetBranchId = overrideBranchId !== undefined ? overrideBranchId : selectedBranchId;
      const useBridge = !skipUrlBridge && !urlBridgeProcessedRef.current;

      const params = new URLSearchParams(window.location.search);
      let entityIdStr = useBridge ? params.get('entityId') : null;
      let fdAccountIdStr = useBridge ? (params.get('fdAccountId') || params.get('id')) : null;
      let customerIdStr = useBridge ? (params.get('customerId') || params.get('customerID')) : null;
      let cifStr = useBridge ? (params.get('cifNo') || params.get('cif')) : null;
      let memberIdStr = useBridge ? (params.get('memberId') || params.get('memberID')) : null;
      let customerNameStr = useBridge ? params.get('customerName') : null;
      let requestedActionStr = useBridge ? (params.get('action') || params.get('mode')) : null;

      // Also read universal sessionStorage transfer bridge once
      if (useBridge && !cifStr && !customerIdStr && !memberIdStr && !fdAccountIdStr && !entityIdStr) {
        try {
          const rawBridge = sessionStorage.getItem('cbs_active_customer_transfer');
          if (rawBridge) {
            sessionStorage.removeItem('cbs_active_customer_transfer');
            const bridgeData = JSON.parse(rawBridge);
            if (bridgeData) {
              cifStr = bridgeData.cifNo || bridgeData.cif;
              customerIdStr = bridgeData.customerId ? String(bridgeData.customerId) : null;
              memberIdStr = bridgeData.memberId ? String(bridgeData.memberId) : null;
              customerNameStr = bridgeData.customerName || customerNameStr;
              if (bridgeData.fdAccountId || bridgeData.accountId) {
                fdAccountIdStr = String(bridgeData.fdAccountId || bridgeData.accountId);
              }
              if (bridgeData.action || bridgeData.mode) {
                requestedActionStr = String(bridgeData.action || bridgeData.mode);
              }
            }
          }
        } catch (e) {
          console.error('Failed to read sessionStorage transfer:', e);
        }
      }

      if (useBridge) {
        urlBridgeProcessedRef.current = true;
      }

      const getAccCustId = (a: any) => Number(a.customerID ?? a.customerId ?? a.CustomerID ?? 0);
      const getAccMemId = (a: any) => Number(a.memberID ?? a.memberId ?? a.MemberID ?? 0);
      const getAccCif = (a: any) => String(a.cifNo ?? a.CIFNo ?? a.cif ?? '').trim().toUpperCase();

      const cId = customerIdStr ? parseInt(customerIdStr, 10) : 0;
      const targetAccId = fdAccountIdStr ? parseInt(fdAccountIdStr, 10) : (entityIdStr ? parseInt(entityIdStr, 10) : 0);
      let fastTrackDone = false;

      // ⚡ FAST-TRACK 1: Direct targeted account ID lookup (~15-20ms)
      if (targetAccId > 0) {
        try {
          const singleRes = await axios.get(`${API_URL}/FdAccounts/${targetAccId}`);
          if (singleRes.data && singleRes.data.fdAccountID) {
            const acc: FdAccount = singleRes.data;
            hydratedFdIdsRef.current.add(acc.fdAccountID);
            if (acc.branchID && isHOUser && acc.branchID !== targetBranchId) {
              setSelectedBranchId(acc.branchID);
              fetchTodaySummary(acc.branchID);
            }
            selectFdAccount(acc);
            if (requestedActionStr === 'Renewal' || requestedActionStr === 'MaturityClose' || requestedActionStr === 'PrematureClose') {
              manualActionChoiceAccIdRef.current = acc.fdAccountID;
              setActionType(requestedActionStr);
            }
            setAccounts([acc]);
            setCustomerMatchingFds([acc]);
            fastTrackDone = true;
          }
        } catch (err) {
          console.warn('Fast-track targeted FD account lookup failed, falling back', err);
        }
      }
      // ⚡ FAST-TRACK 2: Ultra-fast single-query customer FD lookup (light=true & activeOnly=true -> ~25ms!)
      else if (cId > 0) {
        setLoadingMultiFd(true);
        try {
          const custRes = await axios.get(`${API_URL}/FdAccounts`, {
            params: { customerId: cId, activeOnly: true, light: true }
          });
          const custAccounts: FdAccount[] = (custRes.data || []).filter(
            (a: any) => a.status !== 'Closed' && a.status !== 'Renewed'
          );
          if (custAccounts.length > 0) {
            setAccounts(custAccounts);
            selectFdAccount(custAccounts[0]);
            setCustomerMatchingFds(custAccounts);
            setNoFdFoundAlert(null);
            if (custAccounts.length > 1) {
              const custName = customerNameStr || custAccounts[0].customerName || custAccounts[0].memberName || 'खातेदार';
              const primaryCif = cifStr || custAccounts[0].cifNo || '-';
              setMultiFdCustomerInfo({
                name: custName,
                cifNo: primaryCif,
                customerId: cId
              });
            }
            fastTrackDone = true;
          } else {
            setCustomerMatchingFds([]);
            setNoFdFoundAlert(`निवडलेल्या खातेदाराची (${customerNameStr || cifStr || `ID: ${cId}`}) कोणतीही सक्रिय मुदत ठेव (FD) आढळली नाही.`);
            fastTrackDone = true;
          }
        } catch (err) {
          console.warn('Fast-track customer FD lookup failed, falling back', err);
        } finally {
          setLoadingMultiFd(false);
        }
      }

      // Background lightweight loading of ACTIVE FD accounts ONLY (Closed/Renewed are lazy-loaded on modal open!)
      const loadBackgroundList = () => {
        const listParams: Record<string, any> = {
          light: true,
          activeOnly: true
        };
        if (targetBranchId && targetBranchId > 0) {
          listParams.branchId = targetBranchId;
        }
        axios
          .get(`${API_URL}/FdAccounts`, { params: listParams })
          .then((response) => {
            const activeList: FdAccount[] = (response.data || []).filter(
              (a: any) => a.status !== 'Closed' && a.status !== 'Renewed'
            );
            setAccounts((prev) => {
              const pinned = isPassingMode
                ? prev.filter((p) => !activeList.some((a) => a.fdAccountID === p.fdAccountID))
                : [];
              return [...pinned, ...activeList];
            });

            if (!fastTrackDone && useBridge && (cifStr || customerIdStr || memberIdStr || entityIdStr || fdAccountIdStr)) {
              const mId = memberIdStr ? parseInt(memberIdStr, 10) : 0;
              const cleanCif = cifStr ? cifStr.trim().toUpperCase() : '';
              const cleanDigits = cleanCif ? cleanCif.replace(/\D/g, '') : '';

              let matched: FdAccount[] = [];
              if (targetAccId > 0) {
                matched = activeList.filter((a: any) => a.fdAccountID === targetAccId);
              } else if (cleanCif) {
                matched = activeList.filter((a: any) => {
                  const aCif = getAccCif(a);
                  if (!aCif) return false;
                  if (aCif === cleanCif) return true;
                  if (cleanDigits && aCif.replace(/\D/g, '') === cleanDigits) return true;
                  return false;
                });
              } else if (cId > 0) {
                matched = activeList.filter((a: any) => getAccCustId(a) === cId);
              } else if (mId > 0) {
                matched = activeList.filter((a: any) => getAccMemId(a) === mId || getAccCustId(a) === mId);
              }

              if (matched.length >= 1) {
                selectFdAccount(matched[0]);
                setCustomerMatchingFds(matched);
                setNoFdFoundAlert(null);
              } else {
                setCustomerMatchingFds([]);
                const identifier = cleanCif ? `CIF: ${cleanCif}` : (cId ? `ID: ${cId}` : `Member: ${mId}`);
                setNoFdFoundAlert(`निवडलेल्या खातेदाराची (${customerNameStr || identifier}) कोणतीही सक्रिय मुदत ठेव (FD) आढळली नाही.`);
              }
            }
          })
          .catch((err) => {
            console.error('Error fetching active FD accounts list', err);
          });
      };

      if (fastTrackDone) {
        setTimeout(loadBackgroundList, 300);
      } else {
        loadBackgroundList();
      }
    } catch (err) {
      console.error('Error in fetchAccounts:', err);
    }
  };

  const fetchSchemes = async () => {
    try {
      const response = await axios.get(`${API_URL}/FdSchemes`);
      const list: FdScheme[] = response.data || [];
      setSchemes(list);
      if (list.length > 0) {
        setTargetSchemeId(list[0].fdSchemeID);
        setRenewalDurationValue(list[0].durationMonths > 0 ? list[0].durationMonths : 12);
        setRenewalDurationType((list[0].durationType as any) || 'Months');
      }
    } catch (err) {
      console.error('Error fetching schemes', err);
    }
  };

  // Memoized FD Schemes with Active FD Counts (LoanCollectionMaster Step 1 Style)
  const availableFdSchemes = useMemo(() => {
    const countsBySchemeId = new Map<number, number>();
    for (const a of accounts) {
      if (a.fdSchemeID > 0) {
        countsBySchemeId.set(a.fdSchemeID, (countsBySchemeId.get(a.fdSchemeID) || 0) + 1);
      }
    }
    const map = new Map<number, { id: number; name: string; count: number }>();
    for (const s of schemes) {
      map.set(s.fdSchemeID, {
        id: s.fdSchemeID,
        name: s.schemeName,
        count: countsBySchemeId.get(s.fdSchemeID) || 0
      });
    }
    for (const a of accounts) {
      if (a.fdSchemeID > 0 && !map.has(a.fdSchemeID)) {
        map.set(a.fdSchemeID, {
          id: a.fdSchemeID,
          name: a.schemeName || `योजना #${a.fdSchemeID}`,
          count: countsBySchemeId.get(a.fdSchemeID) || 1
        });
      }
    }
    return Array.from(map.values());
  }, [schemes, accounts]);

  const filteredAccountsByScheme = useMemo(() => {
    if (!selectedSchemeFilterId) return accounts;
    return accounts.filter((a) => Number(a.fdSchemeID) === Number(selectedSchemeFilterId));
  }, [accounts, selectedSchemeFilterId]);

  const customerDirectoryMap = useMemo(() => {
    type DirCustInfo = {
      fullName: string;
      legacyCustomerNo: string;
      mobileNo: string;
      cifNo: string;
      firstNameEng: string;
      middleNameEng: string;
      lastNameEng: string;
      nickName: string;
    };
    const byId = new Map<number, DirCustInfo>();
    const byCif = new Map<string, DirCustInfo>();

    for (const c of customersDirectory) {
      if (!c) continue;
      const cid = Number(c.customerID ?? c.CustomerID ?? c.id ?? 0);
      const cif = String(c.cifNo ?? c.CIFNo ?? '').trim();
      const partsName = [
        c.firstName ?? c.FirstName ?? '',
        c.middleName ?? c.MiddleName ?? '',
        c.lastName ?? c.LastName ?? ''
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join(' ');
      const fallbackFull = String(c.fullName ?? c.FullName ?? c.customerName ?? '').trim();
      const fullName = partsName.length >= fallbackFull.length ? partsName : fallbackFull;
      if (!fullName) continue;

      const info: DirCustInfo = {
        fullName,
        legacyCustomerNo: String(c.legacyCustomerNo ?? c.LegacyCustomerNo ?? '').trim(),
        mobileNo: String(c.mobileNo ?? c.MobileNo ?? '').trim(),
        cifNo: cif,
        firstNameEng: String(c.firstNameEng ?? c.FirstNameEng ?? '').trim(),
        middleNameEng: String(c.middleNameEng ?? c.MiddleNameEng ?? '').trim(),
        lastNameEng: String(c.lastNameEng ?? c.LastNameEng ?? '').trim(),
        nickName: String(c.nickName ?? c.NickName ?? '').trim()
      };
      if (cid > 0) byId.set(cid, info);
      if (cif) byCif.set(cif.toUpperCase(), info);
    }

    return { byId, byCif };
  }, [customersDirectory]);

  const resolveFullDepositorName = (accItem?: FdAccount | null): string => {
    if (!accItem) return 'खातेदार';
    const rawName = (accItem.customerName || accItem.memberName || '').trim();
    const cid = Number(accItem.customerID || 0);
    const cif = (accItem.cifNo || '').trim().toUpperCase();
    const dirEntry =
      (cid > 0 ? customerDirectoryMap.byId.get(cid) : undefined) ||
      (cif ? customerDirectoryMap.byCif.get(cif) : undefined);
    if (dirEntry?.fullName && dirEntry.fullName.length > rawName.length) {
      return dirEntry.fullName;
    }
    return rawName || dirEntry?.fullName || 'खातेदार';
  };

  const uniqueDepositorCount = useMemo(() => {
    const ids = new Set<number>();
    for (const acc of filteredAccountsByScheme) {
      ids.add(getDepositorSyntheticId(acc));
    }
    return ids.size;
  }, [filteredAccountsByScheme]);

  const depositorCustomers = useMemo(() => {
    const listToRender =
      selectedAccount && !filteredAccountsByScheme.some((a) => a.fdAccountID === selectedAccount.fdAccountID)
        ? [selectedAccount, ...filteredAccountsByScheme]
        : filteredAccountsByScheme;

    return listToRender.map((acc) => {
      const dispName = resolveFullDepositorName(acc);
      const parts = dispName.split(/\s+/).filter(Boolean);
      const cid = Number(acc.customerID || 0);
      const cif = (acc.cifNo || '').trim();
      const dirEntry =
        (cid > 0 ? customerDirectoryMap.byId.get(cid) : undefined) ||
        (cif ? customerDirectoryMap.byCif.get(cif.toUpperCase()) : undefined);

      const legNo = (acc.legacyAccountNumber || '').trim();
      const recNo = (acc.receiptNo || '').trim();
      const cbsNo = (acc.accountNo || '').trim();
      const cbsDigits = cbsNo.replace(/\D/g, '');
      const singleFdBadge = legNo
        ? cbsNo && legNo !== cbsNo
          ? `${legNo} (${cbsNo})`
          : legNo
        : recNo && cbsNo && recNo !== cbsNo
        ? `${recNo} (${cbsNo})`
        : cbsNo || recNo;

      const allNums = [cbsNo, cbsDigits, recNo, legNo, acc.memberCode]
        .map((n) => (n || '').trim())
        .filter(Boolean);

      return {
        customerID: acc.fdAccountID,
        isAccountOption: true,
        cifNo: cif || dirEntry?.cifNo || '',
        legacyCustomerNo: dirEntry?.legacyCustomerNo || '',
        mobileNo: dirEntry?.mobileNo || '',
        firstName: parts[0] || dispName,
        middleName: parts.length > 2 ? parts.slice(1, -1).join(' ') : '',
        lastName: parts.length > 1 ? parts[parts.length - 1] : '',
        firstNameEng: dirEntry?.firstNameEng || '',
        middleNameEng: dirEntry?.middleNameEng || '',
        lastNameEng: dirEntry?.lastNameEng || '',
        nickName: dirEntry?.nickName || '',
        fullName: dispName,
        legacyLoanAccountNo: singleFdBadge,
        loanAccountNo: Array.from(new Set(allNums)).join(' ')
      };
    });
  }, [filteredAccountsByScheme, selectedAccount, customerDirectoryMap]);

  const maturedReadyAccounts = useMemo(() => {
    if (!selectedSchemeFilterId) return maturedListItems;
    return maturedListItems.filter((a) => Number(a.fdSchemeID) === Number(selectedSchemeFilterId));
  }, [maturedListItems, selectedSchemeFilterId]);

  const filteredMaturedReadyAccounts = useMemo(() => {
    const q = maturedListSearch.trim().toLowerCase();
    if (!q) return maturedReadyAccounts;
    const qDigits = q.replace(/\D/g, '');
    return maturedReadyAccounts.filter((a) => {
      const fullName = resolveFullDepositorName(a).toLowerCase();
      const accNo = (a.accountNo || '').toLowerCase();
      const accDigits = accNo.replace(/\D/g, '');
      const legNo = (a.legacyAccountNumber || '').toLowerCase();
      const recNo = (a.receiptNo || '').toLowerCase();
      const cif = (a.cifNo || '').toLowerCase();
      const sch = (a.schemeName || '').toLowerCase();
      return (
        fullName.includes(q) ||
        accNo.includes(q) ||
        (qDigits.length >= 2 && accDigits.includes(qDigits)) ||
        legNo.includes(q) ||
        recNo.includes(q) ||
        cif.includes(q) ||
        sch.includes(q)
      );
    });
  }, [maturedReadyAccounts, maturedListSearch, customerDirectoryMap]);

  const depositorFds = useMemo(() => {
    const activeKey = selectedDepositorKey || (selectedAccount ? getDepositorSyntheticId(selectedAccount) : 0);
    if (!activeKey) return [];
    const matching = filteredAccountsByScheme.filter((a) => getDepositorSyntheticId(a) === Number(activeKey));
    const refDate = closureDate || activeBusinessDate;
    return [...matching].sort((a, b) => {
      const stA = getFdEffectiveStatus(a, refDate).key === 'Matured' ? 0 : 1;
      const stB = getFdEffectiveStatus(b, refDate).key === 'Matured' ? 0 : 1;
      if (stA !== stB) return stA - stB;
      return (a.maturityDate || '').localeCompare(b.maturityDate || '');
    });
  }, [filteredAccountsByScheme, selectedDepositorKey, selectedAccount?.fdAccountID, closureDate, activeBusinessDate]);

  const handleSchemeFilterChange = (nextSchemeId: number | null) => {
    setSelectedSchemeFilterId(nextSchemeId);
    if (!selectedDepositorKey && !selectedAccount) return;
    const activeKey = selectedDepositorKey || (selectedAccount ? getDepositorSyntheticId(selectedAccount) : 0);
    const pool = nextSchemeId
      ? accounts.filter((a) => Number(a.fdSchemeID) === Number(nextSchemeId))
      : accounts;
    const matching = pool.filter((a) => getDepositorSyntheticId(a) === Number(activeKey));
    if (matching.length === 0) {
      selectFdAccount(null, false);
    } else if (!selectedAccount || !matching.some((m) => m.fdAccountID === selectedAccount.fdAccountID)) {
      selectFdAccount(matching[0], true);
      setCustomerMatchingFds(matching);
    } else {
      setCustomerMatchingFds(matching);
    }
  };

  const handleDepositorSelect = (selectedFdAccId: number | '') => {
    if (!selectedFdAccId) {
      selectFdAccount(null, false);
      return;
    }
    const targetFdId = Number(selectedFdAccId);
    const chosenAcc =
      filteredAccountsByScheme.find((a) => a.fdAccountID === targetFdId) ||
      accounts.find((a) => a.fdAccountID === targetFdId) ||
      null;
    if (!chosenAcc) {
      selectFdAccount(null, false);
      return;
    }
    const synthId = getDepositorSyntheticId(chosenAcc);
    setSelectedDepositorKey(synthId);
    const matching = filteredAccountsByScheme.filter((a) => getDepositorSyntheticId(a) === synthId);
    setCustomerMatchingFds(matching.length > 0 ? matching : [chosenAcc]);
    selectFdAccount(chosenAcc, true);
  };

  const handleAccountSelect = (val: any) => {
    const accId = typeof val === 'object' && val?.target ? parseInt(val.target.value) : parseInt(String(val || 0));
    const selected = accounts.find((a) => a.fdAccountID === accId) || null;
    selectFdAccount(selected, Boolean(selected));
  };

  useEffect(() => {
    if (!selectedAccount || isPassingMode) return;
    const isNewFd = lastFetchedSavFdIdRef.current !== selectedAccount.fdAccountID;
    if (isNewFd || paymentMode === 'Transfer' || surplusPaymentMode === 'Transfer') {
      if (isNewFd) {
        lastFetchedSavFdIdRef.current = selectedAccount.fdAccountID;
        setThirdPartyTransferReason(THIRD_PARTY_TRANSFER_REASONS[0]);
      }
      fetchCustomerSavingsAccounts(selectedAccount.customerID, selectedAccount.memberID, isNewFd);
    }
  }, [paymentMode, surplusPaymentMode, selectedAccount?.fdAccountID, isPassingMode]);

  const handleReopenAccount = async (targetAcc: FdAccount) => {
    if (!targetAcc) return;
    const confirmMsg = `आपण खात्रीपूर्वक मुदत ठेव खाते क्र. ${targetAcc.accountNo}${targetAcc.legacyAccountNumber ? ` (जुना क्र. ${targetAcc.legacyAccountNumber})` : ''} पुन्हा सक्रिय (Reopen) करू इच्छिता?`;
    if (!window.confirm(confirmMsg)) return;

    setReopenLoading(true);
    try {
      const res = await axios.post(`${API_URL}/FdAccounts/${targetAcc.fdAccountID}/Reopen`, {
        reason: reopenReason || 'क्लोजर व्हाउचर डिलीट झाल्याने खाते पूर्ववत'
      });

      alert(res.data?.message || 'खाते यशस्वीरीत्या पूर्ववत करण्यात आले आहे.');
      markCustomer360Dirty();

      // Lightweight refresh of active FDs + today summary + single reopened account (never full /api/FdAccounts!)
      const [singleRes] = await Promise.all([
        axios.get(`${API_URL}/FdAccounts/${targetAcc.fdAccountID}`).catch(() => null),
        fetchAccounts(selectedBranchId, true),
        fetchTodaySummary(selectedBranchId)
      ]);

      const reopened: FdAccount = singleRes?.data?.fdAccountID ? singleRes.data : { ...targetAcc, status: 'Active' };
      hydratedFdIdsRef.current.add(reopened.fdAccountID);
      setAllClosedAccounts((prev) => prev.filter((a) => a.fdAccountID !== reopened.fdAccountID));
      setClosedHistoryItems((prev) => prev.filter((a) => a.fdAccountID !== reopened.fdAccountID));
      selectFdAccount(reopened);

      setShowReopenModal(false);
      setShowClosedHistoryModal(false);
      setReopenSearchTerm('');
    } catch (err: any) {
      console.error('Reopen account error:', err);
      alert('खाते पूर्ववत करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    } finally {
      setReopenLoading(false);
    }
  };

  const accountScheme = useMemo(
    () =>
      schemes.find(
        (s) => s.fdSchemeID === selectedAccount?.fdSchemeID || s.schemeName === selectedAccount?.schemeName
      ),
    [schemes, selectedAccount?.fdSchemeID, selectedAccount?.schemeName]
  );

  // Sync scheme overdue policy ONLY when account ID or scheme ID changes (never clobber user edits on hydration)
  useEffect(() => {
    if (accountScheme) {
      const allowed = accountScheme.allowOverdueInterest ?? false;
      setApplyOverdueInterest(allowed);
      if (accountScheme.overdueInterestRate !== null && accountScheme.overdueInterestRate !== undefined) {
        setOverdueInterestRate(Number(accountScheme.overdueInterestRate));
      }
      if (accountScheme.overdueRenewalPolicy === 'MaturityDate' || accountScheme.overdueRenewalPolicy === 'ClosureDate') {
        setRenewalEffectiveFrom(accountScheme.overdueRenewalPolicy as 'ClosureDate' | 'MaturityDate');
      }
    }
  }, [selectedAccount?.fdAccountID, accountScheme?.fdSchemeID]);

  // Maturity Date validation helper
  const checkIsMatured = () => {
    if (!selectedAccount) return false;
    const closureDt = new Date(closureDate || activeBusinessDate);
    closureDt.setHours(0, 0, 0, 0);

    const matDt = new Date(selectedAccount.maturityDate);
    matDt.setHours(0, 0, 0, 0);

    return closureDt.getTime() >= matDt.getTime();
  };

  const isMatured = checkIsMatured();
  const isPendingMaturityAction = Boolean((actionType === 'MaturityClose' || actionType === 'Renewal') && selectedAccount && !isMatured);

  // Synchronize Action Type with Maturity Status keyed on primitive fields (never ping-ponging on object reference!)
  useEffect(() => {
    if (!selectedAccount || isPassingMode) return;
    const closureDt = new Date(closureDate || activeBusinessDate);
    closureDt.setHours(0, 0, 0, 0);

    const matDt = new Date(selectedAccount.maturityDate);
    matDt.setHours(0, 0, 0, 0);

    const accountIsMatured = closureDt.getTime() >= matDt.getTime();

    if (!accountIsMatured) {
      if (actionType !== 'PrematureClose') {
        setActionType('PrematureClose');
      }
    } else if (manualActionChoiceAccIdRef.current !== selectedAccount.fdAccountID) {
      if (selectedAccount.isLienMarked) {
        setActionType('Renewal');
      } else if (actionType === 'PrematureClose') {
        setActionType('MaturityClose');
      }
    }
  }, [selectedAccount?.fdAccountID, selectedAccount?.maturityDate, selectedAccount?.isLienMarked, closureDate, isPassingMode]);

  // Opening Date validation helper (Prevent Backdating before Opening Date)
  const isBeforeOpeningDate = Boolean(
    selectedAccount &&
    closureDate &&
    new Date(closureDate + 'T00:00:00').getTime() < new Date(selectedAccount.openingDate.split('T')[0] + 'T00:00:00').getTime()
  );

  const todayStr = activeBusinessDate;
  const isFutureDate = Boolean(closureDate && closureDate > todayStr);

  // Accrual Date validation helper (Prevent Backdating before Last Interest Accrual)
  const isBeforeLastAccrual = Boolean(
    selectedAccount?.lastInterestPostingDate &&
    closureDate &&
    new Date(closureDate + 'T00:00:00').getTime() < new Date(selectedAccount.lastInterestPostingDate.split('T')[0] + 'T00:00:00').getTime()
  );

  // Minimum allowed date: whichever is later between OpeningDate and LastInterestPostingDate
  const effectiveMinDate = selectedAccount
    ? (selectedAccount.lastInterestPostingDate && selectedAccount.lastInterestPostingDate > selectedAccount.openingDate
        ? selectedAccount.lastInterestPostingDate.split('T')[0]
        : selectedAccount.openingDate.split('T')[0])
    : undefined;

  // Savings Transfer Backdating Validation (Prevent Scrambling Passbook Running Balance & SMS Mismatch)
  const isBackdatedSavingsTransfer = Boolean(
    ((actionType === 'MaturityClose' || actionType === 'PrematureClose') && !adjustInLoan && paymentMode === 'Transfer' && closureDate < todayStr) ||
    ((actionType === 'MaturityClose' || actionType === 'PrematureClose') && adjustInLoan && surplusPaymentMode === 'Transfer' && closureDate < todayStr) ||
    (actionType === 'Renewal' && renewalType === 'PrincipalOnly' && paymentMode === 'Transfer' && Boolean(selectedSavingAccountId) && closureDate < todayStr)
  );

  // Overdue calculation helper
  const getOverdueDetails = () => {
    if (!selectedAccount) return { isOverdue: false, overdueDays: 0, overdueInterest: 0, baseAmount: 0, isAllowedByScheme: false, effectiveOverdueRate: 0 };
    const closureDt = new Date(closureDate || activeBusinessDate);
    closureDt.setHours(0, 0, 0, 0);

    const matDt = new Date(selectedAccount.maturityDate);
    matDt.setHours(0, 0, 0, 0);

    const diffTime = closureDt.getTime() - matDt.getTime();
    const overdueDays = Math.max(0, Math.floor(diffTime / (1000 * 60 * 60 * 24)));
    const isOverdue = overdueDays > 0;

    // CBS Banking Rule: Overdue interest is strictly calculated on Principal (depositAmount)
    const baseAmount = selectedAccount.depositAmount;

    const isAllowedByScheme = accountScheme ? Boolean(accountScheme.allowOverdueInterest) : false;
    const effectiveOverdueRate = accountScheme?.overdueInterestRate != null ? Number(accountScheme.overdueInterestRate) : overdueInterestRate;

    let overdueInterest = 0;
    if (isOverdue && isAllowedByScheme && applyOverdueInterest && effectiveOverdueRate > 0) {
      if (actionType === 'Renewal' && renewalEffectiveFrom === 'MaturityDate') {
        overdueInterest = 0;
      } else {
        overdueInterest = Math.round((baseAmount * effectiveOverdueRate * overdueDays) / 36500);
      }
    }

    return { isOverdue, overdueDays, overdueInterest, baseAmount, isAllowedByScheme, effectiveOverdueRate };
  };

  const { isOverdue, overdueDays, overdueInterest, baseAmount: overdueBaseAmount, isAllowedByScheme, effectiveOverdueRate } = getOverdueDetails();

  // Helper to format date in Indian DD/MM/YYYY standard
  const formatDateDisplay = (dateStr?: string | null): string => {
    if (!dateStr) return '-';
    const clean = dateStr.split('T')[0];
    const parts = clean.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
  };

  // Generate Period-wise Contracted Interest Schedule
  const scheduleSummary = React.useMemo(() => {
    if (!selectedAccount) return null;
    const scheme = accountScheme;
    return generateFdInterestSchedule({
      depositAmount: selectedAccount.depositAmount,
      interestRate: selectedAccount.interestRate,
      openingDate: selectedAccount.openingDate,
      maturityDate: selectedAccount.maturityDate,
      schemeType: scheme?.interestType || 'Cumulative',
      compoundingFrequency: (scheme as any)?.interestCompoundingFrequency || 'Quarterly',
      targetMaturityAmount: selectedAccount.maturityAmount,
    });
  }, [selectedAccount, accountScheme]);

  const overdueModalDetails: FdScheduleOverdueInfo | undefined = isOverdue && overdueInterest > 0 ? {
    isOverdue: true,
    overdueDays,
    overdueInterest,
    closureDate,
    effectiveOverdueRate,
    baseAmount: overdueBaseAmount
  } : undefined;

  // 📅 Calculate Elapsed / Run Days from Opening Date up to Transaction Closure Date
  const elapsedDaysInfo = React.useMemo(() => {
    if (!selectedAccount) return null;
    try {
      const startDt = new Date(selectedAccount.openingDate.split('T')[0] + 'T00:00:00');
      const matDt = new Date(selectedAccount.maturityDate.split('T')[0] + 'T00:00:00');
      const txnDt = new Date((closureDate || activeBusinessDate).split('T')[0] + 'T00:00:00');

      const contractedDays = Math.max(0, Math.round((matDt.getTime() - startDt.getTime()) / (1000 * 60 * 60 * 24)));
      const elapsedDays = Math.max(0, Math.round((txnDt.getTime() - startDt.getTime()) / (1000 * 60 * 60 * 24)));
      const overdueDays = Math.max(0, Math.round((txnDt.getTime() - matDt.getTime()) / (1000 * 60 * 60 * 24)));
      const remainingDays = Math.max(0, contractedDays - elapsedDays);

      return {
        contractedDays,
        elapsedDays,
        overdueDays,
        remainingDays,
        isMatured: txnDt.getTime() >= matDt.getTime(),
        isOverdue: overdueDays > 0,
        isExactMaturity: txnDt.getTime() === matDt.getTime(),
        isPremature: txnDt.getTime() < matDt.getTime()
      };
    } catch {
      return null;
    }
  }, [selectedAccount, closureDate, activeBusinessDate]);

  // 🔄 Live Renewal Simulation & Maturity Calculator
  const renewalSimulation = React.useMemo(() => {
    if (actionType !== 'Renewal' || !selectedAccount || targetSchemeId <= 0) return null;
    const targetScheme = schemes.find(s => s.fdSchemeID === targetSchemeId);
    if (!targetScheme) return null;

    const principal = selectedAccount.depositAmount;
    const totalMaturity = selectedAccount.maturityAmount && selectedAccount.maturityAmount > selectedAccount.depositAmount
      ? selectedAccount.maturityAmount
      : (selectedAccount.depositAmount + (selectedAccount.legacyAccruedInt || 0));
    const systemAccruedInt = Math.max(0, totalMaturity - principal);
    const systemOverdueInt = (isOverdue && renewalEffectiveFrom === 'ClosureDate') ? overdueInterest : 0;

    const effAccrued = (isManualOverride || customAccruedInterest !== '') && customAccruedInterest !== ''
      ? Math.max(0, parseFloat(customAccruedInterest) || 0)
      : systemAccruedInt;
    const effOverdue = renewalEffectiveFrom === 'MaturityDate'
      ? 0
      : ((isManualOverride || customOverdueInterest !== '') && customOverdueInterest !== ''
          ? Math.max(0, parseFloat(customOverdueInterest) || 0)
          : systemOverdueInt);

    const totalAvailable = principal + effAccrued + effOverdue;
    const newDepositAmount = renewalType === 'PrincipalPlusInterest'
      ? Math.max(0, Number((totalAvailable - totalManualDeductions).toFixed(2)))
      : principal;
    const interestPayoutAmount = renewalType === 'PrincipalOnly'
      ? Math.max(0, Number((effAccrued + effOverdue - totalManualDeductions).toFixed(2)))
      : 0;

    // Simulation effective start date
    const isRetroactive = isOverdue && renewalEffectiveFrom === 'MaturityDate';
    const effectiveStartDateStr = isRetroactive ? selectedAccount.maturityDate.split('T')[0] : closureDate;
    const simOpeningDate = new Date(effectiveStartDateStr + 'T00:00:00');

    // Compute duration in days and new maturity date
    const durVal = renewalDurationValue > 0 ? renewalDurationValue : 12;
    const durType = renewalDurationType || 'Months';
    const simMaturityDate = new Date(simOpeningDate);
    let totalDays = 0;

    if (durType === 'Days') {
      totalDays = durVal;
      simMaturityDate.setDate(simMaturityDate.getDate() + totalDays);
    } else if (durType === 'Years') {
      simMaturityDate.setFullYear(simMaturityDate.getFullYear() + durVal);
      totalDays = Math.max(1, Math.round((simMaturityDate.getTime() - simOpeningDate.getTime()) / (1000 * 60 * 60 * 24)));
    } else {
      // Months
      simMaturityDate.setMonth(simMaturityDate.getMonth() + durVal);
      totalDays = Math.max(1, Math.round((simMaturityDate.getTime() - simOpeningDate.getTime()) / (1000 * 60 * 60 * 24)));
    }

    // Senior citizen eligibility check
    const isSenior = Boolean(selectedAccount.isSeniorCitizen);

    // Resolve rate (1-to-1 match with Backend FdAccountsController.Renew Slab check)
    let schemeDefaultRate = targetScheme.interestRate;
    let matchedSlab: FdSchemeInterestSlab | null = null;
    const activeSlabs = (targetScheme.slabs || []).filter(s => s.isActive !== false);
    const isSlabModel = targetScheme.schemeDurationModel === 'Slab' && activeSlabs.length > 0;

    if (isSlabModel) {
      const matched = activeSlabs.find(s => totalDays >= Number(s.fromDays) && totalDays <= Number(s.toDays));
      if (matched) {
        matchedSlab = matched;
        schemeDefaultRate = isSenior && Number(matched.seniorCitizenRate) > 0 ? Number(matched.seniorCitizenRate) : Number(matched.interestRate);
      } else {
        schemeDefaultRate = isSenior && Number(targetScheme.seniorCitizenInterestRate) > 0 ? Number(targetScheme.seniorCitizenInterestRate) : Number(targetScheme.interestRate);
      }
    } else {
      schemeDefaultRate = isSenior && Number(targetScheme.seniorCitizenInterestRate) > 0 ? Number(targetScheme.seniorCitizenInterestRate) : Number(targetScheme.interestRate);
    }

    const parsedManualRate = parseFloat(renewalInterestRateInput);
    const hasValidManualRate =
      isRenewalRateManuallyEdited &&
      renewalInterestRateInput.trim() !== '' &&
      Number.isFinite(parsedManualRate) &&
      parsedManualRate > 0;
    const appliedRate = hasValidManualRate ? Number(parsedManualRate.toFixed(2)) : schemeDefaultRate;
    const isCustomInterestRate = Math.abs(appliedRate - schemeDefaultRate) >= 0.01;

    const isSlabValid = !isSlabModel || matchedSlab !== null;
    const validSlabsText = isSlabModel
      ? activeSlabs.map(s => `${s.fromDays} ते ${s.toDays} दिवस`).join(', ')
      : '';

    // Maturity Amount Calculation (Exact CBS 365-day basis)
    const p = newDepositAmount;
    const r = appliedRate;
    let simMaturityAmount = 0;

    if (targetScheme.interestType === 'Cumulative') {
      let n = 4; // Quarterly
      const freq = (targetScheme as any).interestCompoundingFrequency || 'Quarterly';
      if (freq === 'Half-Yearly') n = 2;
      if (freq === 'Yearly') n = 1;
      if (freq === 'Monthly') n = 12;

      const baseVal = 1.0 + (r / (n * 100.0));
      const exponent = n * (totalDays / 365.0);
      simMaturityAmount = Math.round(p * Math.pow(baseVal, exponent));
    } else if (targetScheme.interestType === 'MIS' || targetScheme.interestType === 'Monthly Interest') {
      simMaturityAmount = p;
    } else {
      // Simple Interest
      simMaturityAmount = Math.round(p * (1.0 + (r * totalDays) / (36500.0)));
    }

    const estimatedInterest = Math.max(0, simMaturityAmount - newDepositAmount);
    const monthlyPayout = (targetScheme.interestType === 'MIS' || targetScheme.interestType === 'Monthly Interest')
      ? Math.round((p * r) / 1200.0)
      : 0;

    return {
      targetScheme,
      newDepositAmount,
      interestPayoutAmount,
      effectiveStartDateStr,
      simOpeningDate,
      simMaturityDate,
      simMaturityDateStr: `${String(simMaturityDate.getDate()).padStart(2, '0')}/${String(simMaturityDate.getMonth() + 1).padStart(2, '0')}/${simMaturityDate.getFullYear()}`,
      durVal,
      durType,
      totalDays,
      schemeDefaultRate,
      appliedRate,
      isCustomInterestRate,
      isSenior,
      matchedSlab,
      isSlabModel,
      isSlabValid,
      validSlabsText,
      simMaturityAmount,
      estimatedInterest,
      monthlyPayout
    };
  }, [
    actionType,
    selectedAccount,
    targetSchemeId,
    schemes,
    renewalType,
    renewalEffectiveFrom,
    isOverdue,
    overdueInterest,
    isManualOverride,
    customAccruedInterest,
    customOverdueInterest,
    closureDate,
    renewalDurationValue,
    renewalDurationType,
    renewalInterestRateInput,
    isRenewalRateManuallyEdited,
    totalManualDeductions
  ]);

  // Auto-populate Renewal Interest Rate from scheme/slab/senior resolution unless operator manually edited it
  useEffect(() => {
    if (actionType !== 'Renewal' || !renewalSimulation) return;
    if (!isRenewalRateManuallyEdited) {
      setRenewalInterestRateInput(String(Number(renewalSimulation.schemeDefaultRate || 0)));
    }
  }, [
    actionType,
    renewalSimulation?.schemeDefaultRate,
    isRenewalRateManuallyEdited,
    selectedAccount?.fdAccountID,
    targetSchemeId
  ]);

  // Helper to resolve mapped ledgers for selected account scheme
  const resolveLedgerLabelFromId = (customId: number | '', fallbackName: string) => {
    if (customId && Number(customId) > 0) {
      const found = allLedgers.find(l => Number(l.ledgerID ?? l.LedgerID) === Number(customId));
      const nm = found?.ledgerName ?? found?.LedgerName;
      if (nm) return `${customId} - ${nm}`;
    }
    return fallbackName;
  };

  const getSchemeLedgers = () => {
    if (!selectedAccount) return null;
    const scheme = schemes.find(s => s.fdSchemeID === selectedAccount.fdSchemeID || s.schemeName === selectedAccount.schemeName);

    const fdLiability = selectedAccount.fdLiabilityLedgerName 
      || scheme?.fdLiabilityLedger?.ledgerName 
      || scheme?.fdLiabilityLedgerName 
      || '१२ मुदत ठेव देयता खाते (Fixed Deposit Liability)';

    const defaultInterestPayable = selectedAccount.interestPayableLedgerName 
      || scheme?.interestPayableLedger?.ledgerName 
      || scheme?.interestPayableLedgerName 
      || '२३ देणे मुदत ठेव व्याज (POSTING_INTR / Interest Payable)';

    const defaultInterestExpense = selectedAccount.interestExpenseLedgerName 
      || scheme?.interestExpenseLedger?.ledgerName 
      || scheme?.interestExpenseLedgerName 
      || '१३२ मुदत ठेवीवरील व्याज (NAFATOTA DEY VYAJ / Interest Expense)';

    const schemeLiabId = Number(selectedAccount.fdLiabilityLedgerID || scheme?.fdLiabilityLedgerID || 0);
    const schemePayId = Number(selectedAccount.interestPayableLedgerID || scheme?.interestPayableLedgerID || 0);
    const schemePenId = Number(selectedAccount.prematurePenaltyLedgerID || scheme?.prematurePenaltyLedgerID || 0);
    const isPeriodicScheme = scheme?.interestType === 'MIS' || scheme?.interestType === 'Monthly Interest';
    const isInvalidPenaltyMapping = schemePenId > 0 && (schemePenId === schemeLiabId || schemePenId === schemePayId);

    // For Non-MIS (Cumulative / Simple / On Interest), excess posted interest reversal credits Interest Expense
    // (मुदत ठेवीवरील व्याज) by default so P&L Expense & Income are never artificially inflated.
    const defaultPrematurePenalty = (!isPeriodicScheme || isInvalidPenaltyMapping)
      ? defaultInterestExpense
      : (selectedAccount.prematurePenaltyLedgerName 
          || scheme?.prematurePenaltyLedger?.ledgerName 
          || scheme?.prematurePenaltyLedgerName 
          || defaultInterestExpense);

    const interestPayable = resolveLedgerLabelFromId(postedIntrLedgerId, defaultInterestPayable);
    const interestExpense = resolveLedgerLabelFromId(expenseIntrLedgerId, defaultInterestExpense);
    const prematurePenalty = resolveLedgerLabelFromId(reversalCreditLedgerId, defaultPrematurePenalty);

    let payoutLedgerName = '५१ हातातील रोख शिल्लक (Cash Account)';
    if (paymentMode === 'Bank') {
      const b = bankLedgers.find(l => l.ledgerID === bankAccountLedgerID);
      payoutLedgerName = b ? `${b.ledgerID} - ${b.ledgerName} (Bank A/c)` : 'बँक खाते लेजर (Bank GL)';
    } else if (paymentMode === 'Transfer') {
      const sAcc =
        (selectedSavingAccountId ? knownSavingAccountsMap[Number(selectedSavingAccountId)] : undefined) ||
        memberSavingAccounts.find((s) => s.savingAccountID === selectedSavingAccountId);
      if (sAcc) {
        const ledPrefix = sAcc.ledgerID ? `${sAcc.ledgerID} - ` : '';
        const ledTitle = sAcc.ledgerName || sAcc.ledger?.ledgerName || 'बचत ठेव खाते';
        const holderNote = sAcc.customerName ? ` • ${sAcc.customerName}` : '';
        payoutLedgerName = `${ledPrefix}${ledTitle} (${sAcc.accountNo}${holderNote})`;
      } else {
        payoutLedgerName = '७ - खातेदार बचत ठेव देयता खाते (SB Liability)';
      }
    }

    return {
      fdLiability,
      interestPayable,
      interestExpense,
      prematurePenalty,
      defaultInterestPayable,
      defaultInterestExpense,
      defaultPrematurePenalty,
      cashLedger: payoutLedgerName,
      scheme
    };
  };

  // Helper to calculate total FD payout for the current action (net of any optional deduction ledgers)
  const getTotalFdPayout = () => {
    if (!selectedAccount) return 0;
    if (actionType === 'MaturityClose') {
      const principal = selectedAccount.depositAmount;
      const totalMaturity = selectedAccount.maturityAmount && selectedAccount.maturityAmount > selectedAccount.depositAmount
        ? selectedAccount.maturityAmount
        : (selectedAccount.depositAmount + (selectedAccount.legacyAccruedInt || 0));
      const systemAccruedInt = Math.max(0, totalMaturity - principal);
      const systemOverdueInt = isOverdue ? overdueInterest : 0;

      const effAccrued = (isManualOverride || customAccruedInterest !== '') && customAccruedInterest !== ''
        ? Math.max(0, parseFloat(customAccruedInterest) || 0)
        : systemAccruedInt;
      const effOverdue = (isManualOverride || customOverdueInterest !== '') && customOverdueInterest !== ''
        ? Math.max(0, parseFloat(customOverdueInterest) || 0)
        : systemOverdueInt;

      return Math.max(0, Number((principal + effAccrued + effOverdue - totalManualDeductions).toFixed(2)));
    } else if (actionType === 'PrematureClose') {
      const principal = selectedAccount.depositAmount;
      const actualDays = Math.max(1, Math.floor((new Date(closureDate).getTime() - new Date(selectedAccount.openingDate).getTime()) / (1000 * 60 * 60 * 24)));
      const ledgers = getSchemeLedgers();
      const resolution = resolvePrematureRateDetails(selectedAccount, ledgers?.scheme, actualDays);
      const prematureRate = prematurePreview?.prematureRate ?? resolution.prematureRate;
      const systemRecalcInt = prematurePreview?.recalculatedInterest ?? Math.round((principal * prematureRate * actualDays) / 36500);

      const effRecalcInt = (isManualOverride || customPrematureInterest !== '') && customPrematureInterest !== ''
        ? Math.max(0, parseFloat(customPrematureInterest) || 0)
        : systemRecalcInt;

      const isPeriodic = ledgers?.scheme?.interestType === 'MIS' || ledgers?.scheme?.interestType === 'Monthly Interest';
      let grossPremNet = principal + effRecalcInt;
      if (isPeriodic) {
        const cap = Number(prematurePreview?.alreadyCapitalizedInterest ?? selectedAccount.alreadyCapitalizedInterest ?? 0);
        const misPaid = Number(prematurePreview?.alreadyAccruedInterest ?? 0);
        const misAlready = misPaid + cap;
        if (misAlready > effRecalcInt) {
          grossPremNet = Math.max(0, principal - (misAlready - effRecalcInt));
        } else {
          grossPremNet = principal + Math.max(0, effRecalcInt - misAlready);
        }
      }
      return Math.max(0, Number((grossPremNet - totalManualDeductions).toFixed(2)));
    }
    return 0;
  };

  // Resolves 1-to-1 with Backend FdInterestSettlementHelper how interest is split across Capitalized (On Interest),
  // POSTING_INTR (Provision), NAFATOTA DEY VYAJ (Expense), and Premature Reversal (Clawback)
  const resolveInterestAccountingSplit = (
    acc: FdAccount,
    currentInterest: number,
    isPremature: boolean
  ) => {
    const r2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
    const safeInt = r2(Math.max(0, Number.isFinite(currentInterest) ? currentInterest : 0));
    const verifiedProvision = r2(
      isPremature
        ? Number(prematurePreview?.verifiedProvisionInterest ?? acc.alreadyPostedInterest ?? 0)
        : Number(acc.alreadyPostedInterest ?? 0)
    );
    const backedLegacyProvision = r2(
      isPremature
        ? Number(prematurePreview?.backedLegacyProvision ?? acc.backedLegacyProvision ?? 0)
        : Number(acc.backedLegacyProvision ?? 0)
    );
    const effectiveProvision = r2(verifiedProvision + backedLegacyProvision);
    const verifiedCapitalized = r2(
      isPremature
        ? Number(prematurePreview?.alreadyCapitalizedInterest ?? acc.alreadyCapitalizedInterest ?? 0)
        : Number(acc.alreadyCapitalizedInterest ?? 0)
    );
    const rawLegacyAccrued = r2(
      Math.max(
        0,
        Number(isPremature ? (prematurePreview?.legacyAccruedInterest ?? acc.legacyAccruedInt ?? 0) : (acc.legacyAccruedInt ?? 0))
      )
    );
    const unbackedLegacyMemo = r2(Math.max(0, rawLegacyAccrued - backedLegacyProvision));
    const legacyProvisionFallback = r2(Math.max(effectiveProvision, verifiedProvision + rawLegacyAccrued));
    const totalPostedAvailable = r2(effectiveProvision + verifiedCapitalized);
    const accountScheme = schemes.find(s => s.fdSchemeID === acc.fdSchemeID || s.schemeName === acc.schemeName);
    const isPeriodic = accountScheme?.interestType === 'MIS' || accountScheme?.interestType === 'Monthly Interest';

    const hasExplicitInputs =
      postedIntrDebitInput !== '' ||
      expenseIntrDebitInput !== '' ||
      (isPremature && (enablePrematureReversal || prematureReversalInput !== ''));

    if (isPremature && isPeriodic) {
      const misPaid = r2(Number(prematurePreview?.alreadyAccruedInterest ?? 0));
      const misAlready = r2(misPaid + verifiedCapitalized);
      const baseClawback = r2(Math.max(0, misAlready - safeInt));
      const extraPosted = postedIntrDebitInput !== '' ? r2(Math.max(0, parseFloat(postedIntrDebitInput) || 0)) : 0;
      const baseUnpaid = r2(Math.max(0, safeInt - misAlready));
      const expensePortion = expenseIntrDebitInput !== '' ? r2(Math.max(0, parseFloat(expenseIntrDebitInput) || 0)) : baseUnpaid;
      const extraRev = enablePrematureReversal && prematureReversalInput !== ''
        ? r2(Math.max(0, parseFloat(prematureReversalInput) || 0))
        : extraPosted;
      return {
        verifiedProvision,
        backedLegacyProvision,
        effectiveProvision,
        unbackedLegacyMemo,
        verifiedCapitalized,
        clearedCapitalized: verifiedCapitalized,
        legacyProvisionFallback,
        totalPostedAvailable,
        payablePortion: extraPosted > 0 ? extraPosted : Math.max(0, extraRev - baseClawback),
        expensePortion,
        clawbackAmount: r2(baseClawback + (extraPosted > 0 ? extraPosted : Math.max(0, extraRev - baseClawback))),
        effectiveMode: 'Split' as const
      };
    }

    // Default (no manual box edits yet): include VerifiedProvision + CustomerOpeningBalances-backed Legacy provision
    if (!hasExplicitInputs) {
      if (!isPremature) {
        const clearedCapitalized = Math.min(safeInt, verifiedCapitalized);
        const rem = r2(Math.max(0, safeInt - clearedCapitalized));
        const payablePortion = effectiveProvision > 0 ? Math.min(rem, effectiveProvision) : 0;
        const expensePortion = r2(Math.max(0, rem - payablePortion));
        return {
          verifiedProvision,
          backedLegacyProvision,
          effectiveProvision,
          unbackedLegacyMemo,
          verifiedCapitalized,
          clearedCapitalized,
          legacyProvisionFallback,
          totalPostedAvailable,
          payablePortion,
          expensePortion,
          clawbackAmount: 0,
          effectiveMode: 'Split' as const
        };
      }

      const clearedCapitalized = verifiedCapitalized;
      const payablePortion = effectiveProvision;
      const alreadyEffective = r2(clearedCapitalized + payablePortion);
      const expensePortion = r2(Math.max(0, safeInt - alreadyEffective));
      const clawbackAmount = r2(Math.max(0, alreadyEffective - safeInt));
      return {
        verifiedProvision,
        backedLegacyProvision,
        effectiveProvision,
        unbackedLegacyMemo,
        verifiedCapitalized,
        clearedCapitalized,
        legacyProvisionFallback,
        totalPostedAvailable,
        payablePortion,
        expensePortion,
        clawbackAmount,
        effectiveMode: 'Split' as const
      };
    }

    // Explicit Dual-Head Split (POSTING_INTR + NAFATOTA DEY VYAJ + Premature Reversal)
    if (!isPremature) {
      const clearedCapitalized = Math.min(safeInt, verifiedCapitalized);
      const rem = r2(Math.max(0, safeInt - clearedCapitalized));
      let payablePortion = 0;
      let expensePortion = rem;

      if (postedIntrDebitInput !== '' && expenseIntrDebitInput !== '') {
        payablePortion = r2(Math.max(0, parseFloat(postedIntrDebitInput) || 0));
        expensePortion = r2(Math.max(0, parseFloat(expenseIntrDebitInput) || 0));
      } else if (postedIntrDebitInput !== '') {
        payablePortion = Math.min(rem, r2(Math.max(0, parseFloat(postedIntrDebitInput) || 0)));
        expensePortion = r2(Math.max(0, rem - payablePortion));
      } else if (expenseIntrDebitInput !== '') {
        expensePortion = Math.min(rem, r2(Math.max(0, parseFloat(expenseIntrDebitInput) || 0)));
        payablePortion = r2(Math.max(0, rem - expensePortion));
      }

      return {
        verifiedProvision,
        backedLegacyProvision,
        effectiveProvision,
        unbackedLegacyMemo,
        verifiedCapitalized,
        clearedCapitalized,
        legacyProvisionFallback,
        totalPostedAvailable,
        payablePortion,
        expensePortion,
        clawbackAmount: 0,
        effectiveMode: 'Split' as const
      };
    }

    // Premature Explicit Dual-Head Split / Reversal
    const clearedCapitalized = verifiedCapitalized;
    const hasPostedStr = postedIntrDebitInput !== '';
    const hasExpenseStr = expenseIntrDebitInput !== '';
    const hasRevStr = enablePrematureReversal && prematureReversalInput !== '';

    let payablePortion = 0;
    let expensePortion = 0;
    let clawbackAmount = 0;

    if (hasPostedStr && hasExpenseStr) {
      payablePortion = r2(Math.max(0, parseFloat(postedIntrDebitInput) || 0));
      expensePortion = r2(Math.max(0, parseFloat(expenseIntrDebitInput) || 0));
      clawbackAmount = r2(Math.max(0, clearedCapitalized + payablePortion + expensePortion - safeInt));
    } else if (hasPostedStr) {
      payablePortion = r2(Math.max(0, parseFloat(postedIntrDebitInput) || 0));
      const revTarget = hasRevStr ? r2(Math.max(0, parseFloat(prematureReversalInput) || 0)) : 0;
      expensePortion = r2(Math.max(0, safeInt + revTarget - clearedCapitalized - payablePortion));
      clawbackAmount = r2(Math.max(0, clearedCapitalized + payablePortion + expensePortion - safeInt));
    } else if (hasRevStr) {
      const targetRev = r2(Math.max(0, parseFloat(prematureReversalInput) || 0));
      if (effectiveProvision > 0) {
        // Keep full booked POSTING_INTR locked; never reduce payablePortion when operator edits Reversal (Cr)
        payablePortion = effectiveProvision;
        expensePortion = r2(Math.max(0, safeInt + targetRev - clearedCapitalized - payablePortion));
      } else {
        expensePortion = r2(Math.max(0, safeInt - clearedCapitalized));
        const neededTotalDr = safeInt + targetRev;
        let candPosted = r2(neededTotalDr - clearedCapitalized - expensePortion);
        if (candPosted < 0) {
          expensePortion = r2(Math.max(0, neededTotalDr - clearedCapitalized));
          candPosted = r2(Math.max(0, neededTotalDr - clearedCapitalized - expensePortion));
        }
        payablePortion = Math.max(0, candPosted);
      }
      clawbackAmount = r2(Math.max(0, clearedCapitalized + payablePortion + expensePortion - safeInt));
    } else if (hasExpenseStr) {
      expensePortion = r2(Math.max(0, parseFloat(expenseIntrDebitInput) || 0));
      payablePortion = r2(Math.max(0, safeInt - clearedCapitalized - expensePortion));
      clawbackAmount = r2(Math.max(0, clearedCapitalized + payablePortion + expensePortion - safeInt));
    } else {
      payablePortion = effectiveProvision;
      expensePortion = r2(Math.max(0, safeInt - clearedCapitalized - payablePortion));
      clawbackAmount = r2(Math.max(0, clearedCapitalized + payablePortion - safeInt));
    }

    return {
      verifiedProvision,
      backedLegacyProvision,
      effectiveProvision,
      unbackedLegacyMemo,
      verifiedCapitalized,
      clearedCapitalized,
      legacyProvisionFallback,
      totalPostedAvailable,
      payablePortion,
      expensePortion,
      clawbackAmount,
      effectiveMode: 'Split' as const
    };
  };



  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || loading) return;
    setError('');
    setSuccess('');

    if (!selectedAccount) {
      setError('कृपया खाते निवडा.');
      return;
    }

    if (isBeforeOpeningDate) {
      setError(`⚠️ अवैध व्यवहाराची तारीख! व्यवहाराची तारीख (${closureDate.split('-').reverse().join('/')}) ही मुदत ठेव खाते उघडल्याच्या तारखेपेक्षा (${selectedAccount.openingDate.split('T')[0].split('-').reverse().join('/')}) आधीची असू शकत नाही.`);
      return;
    }

    if (isBeforeLastAccrual && selectedAccount?.lastInterestPostingDate) {
      setError(`⚠️ अवैध व्यवहाराची तारीख! या खात्यावर ${selectedAccount.lastInterestPostingDate.split('T')[0].split('-').reverse().join('/')} रोजी व्याज तरतूद (Interest Accrual) झालेली आहे. व्यवहाराची तारीख शेवटच्या व्याज तरतुदीच्या आधीची असू शकत नाही, अन्यथा ताळेबंदात देणे व्याज खात्यात निगेटिव्ह शिल्लक निर्माण होईल.`);
      return;
    }

    if (isFutureDate) {
      setError(`⚠️ अवैध व्यवहाराची तारीख! भविष्यातील तारीख (${closureDate.split('-').reverse().join('/')}) अनुज्ञेय नाही. व्यवहार आजच्या किंवा आजपूर्वीच्या तारखेचाच असावा.`);
      return;
    }

    if (isPendingMaturityAction) {
      setError(`⚠️ सदर मुदत ठेव पावती अद्याप मुदतपूर्ण (Matured) झालेली नाही! मुदतपूर्ती तारीख ${selectedAccount.maturityDate.split('T')[0].split('-').reverse().join('/')} आहे.`);
      return;
    }

    if (isManualOverride && !manualOverrideReason.trim()) {
      setError('⚠️ मॅन्युअल रक्कम बदल सक्षम असल्यामुळे लेखापरीक्षणासाठी (Audit Trail) बदलाचे कारण देणे बंधनकारक आहे.');
      return;
    }

    const isClosureAction = actionType === 'MaturityClose' || actionType === 'PrematureClose';
    const hasActiveLoanForAdjust = Boolean(activeLoansData?.hasActiveLoan && Array.isArray(activeLoansData?.loans) && activeLoansData.loans.length > 0);
    const hasDirectLienBlock = Boolean(
      hasActiveLoanForAdjust
        ? Boolean(activeLoansData?.hasDirectLien)
        : Boolean(selectedAccount.isLienMarked)
    );
    const isLoanAdjustActive = Boolean(isClosureAction && adjustInLoan && hasActiveLoanForAdjust);

    if (isClosureAction && hasDirectLienBlock && !isLoanAdjustActive) {
      const lNo = activeLoansData?.directLienLoanNo || selectedAccount.lienLoanAccountNo || 'सक्रिय कर्ज';
      setError(`🚫 सदर मुदत ठेव पावतीवर कर्ज खाते क्र. '${lNo}' चा तारण बोजा नोंदवला आहे. कर्ज बाकी असताना ठेव मोडून परतावा घेता येत नाही — कृपया ठेव 'नूतनीकरण (FD Renewal)' करा किंवा 'सक्रिय कर्ज खात्यात समायोजित (Adjust in Loan)' निवडा.`);
      return;
    }

    let effectiveTargetLoanId = 0;
    let effectiveLoanAdjustVal = 0;
    let surplusVal = 0;

    if (isLoanAdjustActive && activeLoansData) {
      const totalPayoutForAdjust = getTotalFdPayout();
      const targetLoanObj =
        activeLoansData.loans.find(l => l.loanAccountId === targetLoanAccountId) || activeLoansData.loans[0];
      if (!targetLoanObj || !targetLoanObj.loanAccountId) {
        setError('कृपया मुदत ठेवीची रक्कम समायोजित करण्यासाठी कर्ज खाते निवडा.');
        return;
      }
      effectiveTargetLoanId = targetLoanObj.loanAccountId;
      const maxAdj = Math.min(totalPayoutForAdjust, targetLoanObj.totalDue);
      effectiveLoanAdjustVal =
        loanAdjustmentAmount !== ''
          ? Math.min(Math.max(0, parseFloat(loanAdjustmentAmount) || 0), maxAdj)
          : maxAdj;
      if (effectiveLoanAdjustVal <= 0) {
        setError('कर्जात समायोजित करावयाची रक्कम शून्यापेक्षा जास्त असणे आवश्यक आहे.');
        return;
      }
      if (hasDirectLienBlock && effectiveLoanAdjustVal + 0.01 < maxAdj) {
        setError(`🚫 सदर मुदत ठेव पावतीवर कर्जाचा तारण बोजा असल्यामुळे ठेव मोडताना किमान ₹${maxAdj.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} रक्कम तारण कर्जात समायोजित करणे बंधनकारक आहे (ठेव कायम ठेवायची असल्यास 'नूतनीकरण' निवडा).`);
        return;
      }
      surplusVal = Math.max(0, Number((totalPayoutForAdjust - effectiveLoanAdjustVal).toFixed(2)));

      if (surplusVal > 0) {
        if (surplusPaymentMode === 'Bank' && (!surplusBankLedgerID || surplusBankLedgerID <= 0)) {
          setError('शिल्लक परतावा बँकेद्वारे अदा करण्यासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
          return;
        }
        if (surplusPaymentMode === 'Transfer') {
          if (!surplusSavingAccountId || Number(surplusSavingAccountId) <= 0) {
            setError('⚠️ शिल्लक परतावा वर्ग करण्यासाठी कृपया सक्रिय बचत खाते निवडा.');
            return;
          }
          if (closureDate < todayStr) {
            setError(`⚠️ बचत खात्यातील पासबुक विसंगती प्रतिबंध! शिल्लक परतावा बचत खात्यात वर्ग करताना मागील तारीख (${closureDate.split('-').reverse().join('/')}) अनुज्ञेय नाही.`);
            return;
          }
        }
      }
    } else {
      // Standard Payment Mode Validations
      if ((isClosureAction || (actionType === 'Renewal' && renewalType === 'PrincipalOnly')) && paymentMode === 'Bank') {
        if (!bankAccountLedgerID || bankAccountLedgerID <= 0) {
          setError('बँक व्यवहारासाठी बँक जी.एल. खाते (Bank GL Account) निवडणे बंधनकारक आहे.');
          return;
        }
      }

      if ((isClosureAction || (actionType === 'Renewal' && renewalType === 'PrincipalOnly')) && paymentMode === 'Transfer') {
        if (!selectedSavingAccountId || selectedSavingAccountId <= 0) {
          setError('⚠️ रक्कम वर्ग करण्यासाठी कृपया सक्रिय बचत खाते निवडा.');
          return;
        }

        if (isBackdatedSavingsTransfer) {
          setError(`⚠️ बचत खात्यातील पासबुक विसंगती प्रतिबंध! बचत खात्यात (Saving Account Transfer) परतावा वर्ग करताना मागील तारीख (${closureDate.split('-').reverse().join('/')}) अनुज्ञेय नाही. पासबुकमधील रनिंग शिल्लक व एसएमएस ताळमेळ अचूक राहण्यासाठी हस्तांतरण आजच्याच तारखेने (${todayStr.split('-').reverse().join('/')}) होणे आवश्यक आहे.`);
          return;
        }
      }
    }

    for (const dRow of deductionRows) {
      const dAmt = parseFloat(dRow.amount || '0') || 0;
      if (dAmt < 0) {
        setError('⚠️ कपात / शुल्क रक्कम शून्यापेक्षा कमी असू शकत नाही.');
        return;
      }
      if (dAmt > 0 && (!dRow.ledgerID || Number(dRow.ledgerID) <= 0)) {
        setError('⚠️ कृपया प्रत्येक इतर कपात / शुल्क रकमेसाठी वैध लेजर खाते निवडा.');
        return;
      }
    }

    const validDeductionsPayload = deductionRows
      .filter((r) => Number(r.ledgerID) > 0 && (parseFloat(r.amount || '0') || 0) > 0)
      .map((r) => ({
        ledgerID: Number(r.ledgerID),
        amount: Number((parseFloat(r.amount || '0') || 0).toFixed(2)),
        remarks: r.remarks?.trim() || null
      }));

    const submitPrincipal = selectedAccount.depositAmount;
    const submitTotalMat = selectedAccount.maturityAmount && selectedAccount.maturityAmount > submitPrincipal
      ? selectedAccount.maturityAmount
      : (submitPrincipal + (selectedAccount.legacyAccruedInt || 0));
    const submitSysAccrued = Math.max(0, submitTotalMat - submitPrincipal);
    const submitActualDays = Math.max(1, Math.floor((new Date(closureDate).getTime() - new Date(selectedAccount.openingDate).getTime()) / (1000 * 60 * 60 * 24)));
    const submitLedgers = getSchemeLedgers();
    const submitRes = resolvePrematureRateDetails(selectedAccount, submitLedgers?.scheme, submitActualDays);
    const submitPremRate = prematurePreview?.prematureRate ?? submitRes.prematureRate;
    const submitSysRecalc = prematurePreview?.recalculatedInterest ?? Math.round((submitPrincipal * submitPremRate * submitActualDays) / 36500);
    const submitEffInterest = actionType === 'PrematureClose'
      ? (customPrematureInterest !== '' ? Math.max(0, parseFloat(customPrematureInterest) || 0) : (isManualOverride && customAccruedInterest !== '' ? Math.max(0, parseFloat(customAccruedInterest) || 0) : submitSysRecalc))
      : ((isManualOverride || customAccruedInterest !== '') && customAccruedInterest !== '' ? Math.max(0, parseFloat(customAccruedInterest) || 0) : submitSysAccrued);
    const submitEffOverdue = actionType === 'PrematureClose' || (actionType === 'Renewal' && renewalEffectiveFrom === 'MaturityDate')
      ? 0
      : ((isManualOverride || customOverdueInterest !== '') && customOverdueInterest !== ''
          ? Math.max(0, parseFloat(customOverdueInterest) || 0)
          : (isOverdue && isAllowedByScheme && applyOverdueInterest ? overdueInterest : 0));

    if (totalManualDeductions > 0) {
      if (actionType === 'Renewal' && renewalType === 'PrincipalOnly' && totalManualDeductions > submitEffInterest + submitEffOverdue + 0.001) {
        setError('⚠️ फक्त मुद्दल नूतनीकरणात इतर कपात / शुल्क रक्कम देय व्याजापेक्षा जास्त असू शकत नाही.');
        return;
      }
      if (actionType === 'Renewal' && renewalType !== 'PrincipalOnly' && totalManualDeductions >= submitPrincipal + submitEffInterest + submitEffOverdue) {
        setError('⚠️ इतर कपात / शुल्क रक्कम एकूण नूतनीकरण रकमेपेक्षा जास्त किंवा तितकी असू शकत नाही.');
        return;
      }
      if (actionType !== 'Renewal' && getTotalFdPayout() <= 0) {
        setError('⚠️ इतर कपात / शुल्क रक्कम एकूण परताव्यापेक्षा जास्त किंवा तितकी असू शकत नाही.');
        return;
      }
    }
    const submitSplit = resolveInterestAccountingSplit(selectedAccount, submitEffInterest, actionType === 'PrematureClose');
    const isSubmitPeriodic =
      submitLedgers?.scheme?.interestType === 'MIS' ||
      submitLedgers?.scheme?.interestType === 'Monthly Interest';
    const submitMisPaid = isSubmitPeriodic ? Number(prematurePreview?.alreadyAccruedInterest ?? 0) : 0;
    const submitMisBaseClawback = (actionType === 'PrematureClose' && isSubmitPeriodic)
      ? Math.max(0, (submitMisPaid + submitSplit.clearedCapitalized) - submitEffInterest)
      : 0;
    const effectiveDebitModeToSend: 'Split' = 'Split';

    {
      const drSum = submitSplit.clearedCapitalized + submitSplit.payablePortion + submitSplit.expensePortion;
      if (actionType === 'PrematureClose') {
        if ((isSubmitPeriodic ? (submitMisPaid + drSum) : drSum) + 0.05 < submitEffInterest) {
          setError(`⚠️ नावे केलेले एकूण व्याज (₹${drSum.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) हे मुदतपूर्व व्याजापेक्षा (₹${submitEffInterest.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) कमी आहे.`);
          return;
        }
      } else {
        if (Math.abs(drSum - submitEffInterest) > 0.05) {
          setError(`⚠️ POSTING_INTR आणि नफा-तोटा/खर्च व्याज यांची एकूण नावे विभागणी (₹${drSum.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) ही देय व्याजाशी (₹${submitEffInterest.toLocaleString('en-IN', { minimumFractionDigits: 2 })}) जुळत नाही.`);
          return;
        }
      }
    }

    // 🛡️ Third-Party / Nominee Saving Account Transfer Verification & Audit Confirmation
    const isSurplusSavTransfer = Boolean(isLoanAdjustActive && surplusVal > 0 && surplusPaymentMode === 'Transfer');
    const isMainSavTransfer = Boolean(
      !isLoanAdjustActive &&
        ((isClosureAction && paymentMode === 'Transfer') ||
          (actionType === 'Renewal' && renewalType === 'PrincipalOnly' && paymentMode === 'Transfer'))
    );
    const activeTargetSavId = isSurplusSavTransfer
      ? Number(surplusSavingAccountId || 0)
      : isMainSavTransfer
      ? Number(selectedSavingAccountId || 0)
      : 0;
    const activeTargetSavObj =
      activeTargetSavId > 0
        ? knownSavingAccountsMap[activeTargetSavId] ||
          memberSavingAccounts.find((s) => s.savingAccountID === activeTargetSavId) ||
          null
        : null;
    const isThirdPartySavTransfer = Boolean(
      activeTargetSavObj &&
        selectedAccount.customerID &&
        activeTargetSavObj.customerID &&
        activeTargetSavObj.customerID !== selectedAccount.customerID &&
        !(
          Array.isArray(activeTargetSavObj.jointHolders) &&
          activeTargetSavObj.jointHolders.some((jh) => jh.customerID === selectedAccount.customerID)
        )
    );

    if (isThirdPartySavTransfer && activeTargetSavObj) {
      if (!thirdPartyTransferReason.trim()) {
        setError('⚠️ वारसदार किंवा इतर खातेदाराच्या बचत खात्यात रक्कम वर्ग करताना हस्तांतरणाचे कारण निवडणे बंधनकारक आहे.');
        return;
      }
      const previewOverdueAmt =
        actionType !== 'PrematureClose' && isOverdue && isAllowedByScheme && applyOverdueInterest
          ? (isManualOverride && customOverdueInterest !== '' ? parseFloat(customOverdueInterest) || 0 : overdueInterest)
          : 0;
      const confirmTransferAmt = isSurplusSavTransfer
        ? surplusVal
        : actionType === 'Renewal'
        ? Math.max(0, Number((submitEffInterest + previewOverdueAmt - totalManualDeductions).toFixed(2)))
        : getTotalFdPayout();
      const dispSavNo = activeTargetSavObj.formattedAccountNo || activeTargetSavObj.accountNo;
      const dispSavLegacy = getSavingLegacyNo(activeTargetSavObj);
      const okThirdParty = window.confirm(
        `⚠️ वारसदार / इतर खातेदार बचत वर्ग पुष्टी:\n\n` +
          `• मूळ ठेवीदार: ${selectedAccount.customerName || '-'} (FD क्र.: ${selectedAccount.accountNo})\n` +
          `• लाभार्थी बचत खातेदार: ${activeTargetSavObj.customerName || '-'}${activeTargetSavObj.cifNo ? ` (${activeTargetSavObj.cifNo})` : ''}\n` +
          `• लाभार्थी बचत खाते क्र.: ${dispSavNo}${dispSavLegacy ? ` (जुना क्र.: ${dispSavLegacy})` : ''}\n` +
          `• वर्ग रक्कम: ₹${confirmTransferAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
          `• कारण: ${thirdPartyTransferReason}\n\n` +
          `आपण खात्रीपूर्वक ही रक्कम वरील लाभार्थीच्या बचत खात्यात वर्ग करू इच्छिता?`
      );
      if (!okThirdParty) {
        return;
      }
    }

    if (actionType === 'Renewal') {
      if (targetSchemeId === 0) {
        setError('कृपया नूतनीकरणासाठी नवीन ठेव योजना निवडा.');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (renewalSimulation && !renewalSimulation.isSlabValid) {
        setError(
          `निवडलेला नूतनीकरण कालावधी (${renewalSimulation.totalDays} दिवस) '${renewalSimulation.targetScheme.schemeName}' योजनेच्या कोणत्याही मंजूर स्लॅबमध्ये बसत नाही. कृपया मंजूर स्लॅबमधील कालावधी निवडा (${renewalSimulation.validSlabsText}).`
        );
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (receiptNoMode === 'CUSTOM' && !customReceiptNo.trim()) {
        setError('कस्टम पावती क्र. निवडला असल्यास कृपया नवीन प्री-प्रिंटेड पावती क्रमांक प्रविष्ट करा.');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const parsedEditedRateCheck = parseFloat(renewalInterestRateInput);
      if (renewalInterestRateInput.trim() !== '' && (!Number.isFinite(parsedEditedRateCheck) || parsedEditedRateCheck <= 0 || parsedEditedRateCheck > 30)) {
        setError('⚠️ नवीन मुदत ठेवीचा व्याजदर ०.०१% ते ३०% दरम्यान असणे आवश्यक आहे.');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
    }

    submittingRef.current = true;
    setLoading(true);
    try {
      const basePayload: any = {
        closureDate: closureDate,
        paymentMode: paymentMode,
        bankAccountLedgerID: !isLoanAdjustActive && paymentMode === 'Bank' ? bankAccountLedgerID : null,
        chequeNo: !isLoanAdjustActive && paymentMode === 'Bank' ? chequeNo : null,
        chequeDate: !isLoanAdjustActive && paymentMode === 'Bank' ? chequeDate : null,
        savingAccountID: !isLoanAdjustActive && paymentMode === 'Transfer' ? selectedSavingAccountId : null,
        thirdPartyTransferReason: isThirdPartySavTransfer ? thirdPartyTransferReason : null,
        narration: narration || null,
        // 🛡️ Lien & Loan Recovery + Surplus Payout Support
        adjustInLoan: isLoanAdjustActive,
        targetLoanAccountID: isLoanAdjustActive ? effectiveTargetLoanId : null,
        loanAdjustmentAmount: isLoanAdjustActive ? effectiveLoanAdjustVal : null,
        surplusPaymentMode: isLoanAdjustActive ? surplusPaymentMode : 'Cash',
        surplusBankLedgerID: isLoanAdjustActive && surplusVal > 0 && surplusPaymentMode === 'Bank' ? surplusBankLedgerID : null,
        surplusSavingAccountID: isLoanAdjustActive && surplusVal > 0 && surplusPaymentMode === 'Transfer' ? Number(surplusSavingAccountId) : null,
        surplusChequeNo: isLoanAdjustActive && surplusVal > 0 && surplusPaymentMode === 'Bank' ? (surplusChequeNo.trim() || null) : null,
        surplusChequeDate: isLoanAdjustActive && surplusVal > 0 && surplusPaymentMode === 'Bank' ? chequeDate : null,
        // ✍️ Manual Amount Override (Legacy Reconciliation)
        isManualAmountOverride: Boolean(isManualOverride || customPrematureInterest !== '' || customAccruedInterest !== '' || customOverdueInterest !== ''),
        customAccruedInterest: (isManualOverride || customPrematureInterest !== '' || customAccruedInterest !== '')
          ? (actionType === 'PrematureClose' 
              ? (customPrematureInterest !== '' ? parseFloat(customPrematureInterest) : (customAccruedInterest !== '' ? parseFloat(customAccruedInterest) : null)) 
              : (customAccruedInterest !== '' ? parseFloat(customAccruedInterest) : (customPrematureInterest !== '' ? parseFloat(customPrematureInterest) : null))) 
          : null,
        customOverdueInterest: (isManualOverride || customOverdueInterest !== '') && customOverdueInterest !== '' ? parseFloat(customOverdueInterest) : null,
        manualOverrideReason: (isManualOverride || customPrematureInterest !== '' || customAccruedInterest !== '' || customOverdueInterest !== '') ? (manualOverrideReason.trim() || 'थेट सेटलमेंट संपादन') : null,
        interestDebitMode: effectiveDebitModeToSend,
        postedInterestDebitAmount: effectiveDebitModeToSend === 'Split' ? submitSplit.payablePortion : null,
        postedInterestDebitLedgerID: postedIntrLedgerId && Number(postedIntrLedgerId) > 0 ? Number(postedIntrLedgerId) : null,
        expenseInterestDebitAmount: effectiveDebitModeToSend === 'Split' ? submitSplit.expensePortion : null,
        expenseInterestDebitLedgerID: expenseIntrLedgerId && Number(expenseIntrLedgerId) > 0 ? Number(expenseIntrLedgerId) : null,
        reversePostedInterestAmount: actionType === 'PrematureClose' && effectiveDebitModeToSend === 'Split'
          ? (isSubmitPeriodic ? Math.max(0, Number((submitSplit.clawbackAmount - submitMisBaseClawback).toFixed(2))) : submitSplit.clawbackAmount)
          : null,
        reversalCreditLedgerID: actionType === 'PrematureClose' && reversalCreditLedgerId && Number(reversalCreditLedgerId) > 0 ? Number(reversalCreditLedgerId) : null,
        deductions: validDeductionsPayload.length > 0 ? validDeductionsPayload : null
      };

      if (actionType === 'MaturityClose') {
        const payload = {
          ...basePayload,
          applyOverdueInterest: (isOverdue && isAllowedByScheme ? applyOverdueInterest : false) || customOverdueInterest !== '',
          overdueInterestRate: isOverdue && isAllowedByScheme && applyOverdueInterest ? effectiveOverdueRate : null,
          overdueInterestAmount: customOverdueInterest !== ''
            ? parseFloat(customOverdueInterest) || 0
            : (isOverdue && isAllowedByScheme && applyOverdueInterest ? overdueInterest : null)
        };
        const response = await axios.post(`${API_URL}/FdAccounts/${selectedAccount.fdAccountID}/MaturedClose`, payload);
        const resData = response.data;
        if (typeof resData === 'string') {
          setSuccess(resData);
        } else if (resData?.message) {
          setSuccess(`✅ ${resData.message}`);
        } else {
          setSuccess('✅ मुदत ठेव परतावा यशस्वीरित्या पूर्ण करण्यात आला.');
        }
      } else if (actionType === 'PrematureClose') {
        const response = await axios.post(
          `${API_URL}/FdAccounts/${selectedAccount.fdAccountID}/PrematureClose`,
          basePayload
        );
        const resData = response.data;
        if (typeof resData === 'string') {
          setSuccess(resData);
        } else if (resData?.message || resData?.Message) {
          const msg = resData.message || resData.Message;
          const aDays = resData.actualDays ?? resData.ActualDays;
          const sText = resData.matchedSlab ?? resData.MatchedSlab;
          const pRate = resData.prematureRate ?? resData.PrematureRate;
          const nPayout = resData.netPayout ?? resData.NetPayout;
          const cBack = resData.clawback ?? resData.Clawback;
          setSuccess(`✅ ${msg} [कालावधी: ${aDays} दिवस | लागू स्लॅब: ${sText || '-'} | अंतिम दर: ${pRate}% | परतावा: ₹${Number(nPayout || 0).toLocaleString()}${cBack > 0 ? ` | संस्थेची बचत: ₹${Number(cBack).toLocaleString()}` : ''}]`);
        } else {
          setSuccess(`✅ मुदत पूर्व बंद यशस्वी (${paymentMode})! दिवसांची संख्या: ${resData.actualDays || resData.ActualDays}, मूळ मुद्दल: ₹${selectedAccount.depositAmount.toLocaleString()}, पुनर्गणना केलेले व्याज: ₹${resData.recalcInt || resData.RecalcInt}, दंडात्मक कपात: ₹${resData.clawback || resData.Clawback}, अंतिम पेआउट: ₹${resData.netPayout || resData.NetPayout}`);
        }
      } else if (actionType === 'Renewal') {
        const parsedEditedRate = parseFloat(renewalInterestRateInput);
        const targetScheme = schemes.find(s => s.fdSchemeID === targetSchemeId);
        const payload = {
          targetSchemeID: targetSchemeId,
          renewalType: renewalType,
          closureDate: closureDate,
          durationType: renewalDurationType || targetScheme?.durationType || 'Months',
          durationValue: renewalDurationValue > 0 ? renewalDurationValue : (targetScheme?.durationMonths || 12),
          paymentMode: renewalType === 'PrincipalOnly' ? paymentMode : 'BookTransfer',
          bankAccountLedgerID: renewalType === 'PrincipalOnly' && paymentMode === 'Bank' ? bankAccountLedgerID : null,
          chequeNo: renewalType === 'PrincipalOnly' && paymentMode === 'Bank' ? chequeNo : null,
          chequeDate: renewalType === 'PrincipalOnly' && paymentMode === 'Bank' ? chequeDate : null,
          savingAccountID: renewalType === 'PrincipalOnly' && paymentMode === 'Transfer' ? selectedSavingAccountId : null,
          thirdPartyTransferReason:
            renewalType === 'PrincipalOnly' && paymentMode === 'Transfer' && isThirdPartySavTransfer
              ? thirdPartyTransferReason
              : null,
          narration: narration || null,
          renewalEffectiveFrom: isOverdue ? renewalEffectiveFrom : 'ClosureDate',
          applyOverdueInterest: isOverdue && isAllowedByScheme && renewalEffectiveFrom === 'ClosureDate' ? applyOverdueInterest : false,
          overdueInterestRate: isOverdue && isAllowedByScheme && renewalEffectiveFrom === 'ClosureDate' && applyOverdueInterest ? effectiveOverdueRate : null,
          // ✍️ Manual Amount Override (Legacy Reconciliation)
          isManualAmountOverride: Boolean(isManualOverride || customAccruedInterest !== '' || customPrematureInterest !== '' || customOverdueInterest !== ''),
          customAccruedInterest: (isManualOverride || customAccruedInterest !== '' || customPrematureInterest !== '')
            ? (customAccruedInterest !== '' ? parseFloat(customAccruedInterest) : (customPrematureInterest !== '' ? parseFloat(customPrematureInterest) : null))
            : null,
          customOverdueInterest: (isManualOverride || customOverdueInterest !== '') && customOverdueInterest !== '' ? parseFloat(customOverdueInterest) : null,
          manualOverrideReason: (isManualOverride || customAccruedInterest !== '' || customPrematureInterest !== '' || customOverdueInterest !== '') ? (manualOverrideReason.trim() || 'थेट सेटलमेंट संपादन') : null,
          interestDebitMode: effectiveDebitModeToSend,
          postedInterestDebitAmount: effectiveDebitModeToSend === 'Split' ? submitSplit.payablePortion : null,
          postedInterestDebitLedgerID: postedIntrLedgerId && Number(postedIntrLedgerId) > 0 ? Number(postedIntrLedgerId) : null,
          expenseInterestDebitAmount: effectiveDebitModeToSend === 'Split' ? submitSplit.expensePortion : null,
          expenseInterestDebitLedgerID: expenseIntrLedgerId && Number(expenseIntrLedgerId) > 0 ? Number(expenseIntrLedgerId) : null,
          // Auto-populated & Editable Renewal Interest Rate
          customInterestRate:
            isRenewalRateManuallyEdited && renewalInterestRateInput.trim() !== '' && Number.isFinite(parsedEditedRate) && parsedEditedRate > 0
              ? Number(parsedEditedRate.toFixed(2))
              : null,
          // पावती क्रमांक धोरण
          receiptNoMode: receiptNoMode,
          customReceiptNo: receiptNoMode === 'CUSTOM' && customReceiptNo.trim() ? customReceiptNo.trim() : null,
          deductions: validDeductionsPayload.length > 0 ? validDeductionsPayload : null
        };

        const response = await axios.post(
          `${API_URL}/FdAccounts/${selectedAccount.fdAccountID}/Renew`,
          payload
        );
        const resData = response.data;
        const shownReceiptNo = resData.newReceiptNo || resData.newAccountNo;
        setSuccess(`✅ ${resData.message} (पावती क्र: ${shownReceiptNo}${shownReceiptNo !== resData.newAccountNo ? ` | CBS: ${resData.newAccountNo}` : ''}${resData.voucherNo ? ` | व्हाउचर: ${resData.voucherNo} [Pass Voucher ला Pending]` : ''}${resData.interestVoucherNo ? ` | व्याज व्हाउचर: ${resData.interestVoucherNo}` : ''})${resData.overdueInterest > 0 ? ` [समाविष्ट Overdue व्याज: ₹${resData.overdueInterest.toLocaleString()}]` : ''}`);

        // Set rich post-renewal data for instant review and printing
        const sim = renewalSimulation;
        const openingIso = resData.openingDate || sim?.effectiveStartDateStr || closureDate;
        const maturityIso = resData.maturityDate || sim?.simMaturityDateStr || '';
        setRenewedSuccessData({
          oldAccountNo: selectedAccount.accountNo,
          oldReceiptNo: resData.oldReceiptNo || selectedAccount.receiptNo || selectedAccount.legacyAccountNumber || selectedAccount.accountNo,
          oldDepositAmount: selectedAccount.depositAmount,
          parentFdAccountID: selectedAccount.fdAccountID,
          branchName: selectedAccount.branchName || '',
          newAccountNo: resData.newAccountNo,
          newReceiptNo: shownReceiptNo,
          effectivePolicy: resData.effectivePolicy || sansthaRenewalPolicy,
          renewalCycleNo: resData.renewalCycleNo || ((selectedAccount.renewalCycleNo || 0) + 1),
          voucherNo: resData.voucherNo || '',
          interestVoucherNo: resData.interestVoucherNo || '',
          voucherStatus: resData.voucherStatus || 'Pending',
          depositAmount: resData.newDeposit || sim?.newDepositAmount || 0,
          schemeName: resData.schemeName || targetScheme?.schemeName || '',
          schemeCode: resData.schemeCode || targetScheme?.schemeCode || '',
          interestRate: resData.interestRate || sim?.appliedRate || 0,
          duration: `${renewalDurationValue} ${renewalDurationType === 'Days' ? 'दिवस' : renewalDurationType === 'Years' ? 'वर्षे' : 'महिने'} (${sim?.totalDays || 0} दिवस)`,
          openingDateIso: openingIso,
          maturityDateIso: maturityIso,
          openingDate: formatDateDDMMYYYY(openingIso),
          maturityDate: formatDateDDMMYYYY(maturityIso),
          maturityAmount: resData.maturityAmount || sim?.simMaturityAmount || 0,
          customerName: resData.customerName || selectedAccount.customerName || '',
          cifNo: resData.cifNo || selectedAccount.cifNo || '',
          fdAccountID: resData.newFdAccountId || 0,
          interestType: targetScheme?.interestType || 'Simple',
          monthlyInterestAmount: sim?.monthlyPayout || 0
        });
        setCustomReceiptNo('');
      }

      // Refresh list, Today Summary & Reset
      markCustomer360Dirty();
      handleResetManualOverride(null);
      setSelectedAccount(null);
      setSelectedAccId(0);
      setSelectedDepositorKey('');
      setCustomerMatchingFds([]);
      setNarration('');
      setActiveLoansData(null);
      setMaturedListLoadedKey('');
      if (showMaturedListDrawer) {
        fetchMaturedReadyList(selectedBranchId, true);
      } else {
        setMaturedListItems([]);
      }
      fetchAccounts(selectedBranchId, true);
      fetchTodaySummary(selectedBranchId);
    } catch (err: any) {
      const respData = err?.response?.data;
      let errMsg = 'व्यवहार पूर्ण करताना त्रुटी आली.';
      if (typeof respData === 'string' && respData.trim()) {
        errMsg = respData.trim();
      } else if (respData?.message && typeof respData.message === 'string') {
        errMsg = respData.message;
      } else if (respData?.errors && typeof respData.errors === 'object') {
        const flatErrors = Object.values(respData.errors).flat().filter(Boolean).join(' | ');
        if (flatErrors) errMsg = flatErrors;
      } else if (respData?.title && typeof respData.title === 'string') {
        errMsg = respData.title;
      } else if (err?.message) {
        errMsg = err.message;
      }
      setError(errMsg);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  // Generate Voucher Entries Preview
  const getVoucherEntriesPreview = () => {
    if (!selectedAccount) return null;
    const ledgers = getSchemeLedgers();
    if (!ledgers) return null;

    const entries: { 
      drCr: 'Dr' | 'Cr'; 
      ledgerName: string; 
      note: string; 
      amount: number;
      isEditable?: boolean;
      editKey?: 'accrued' | 'overdue' | 'premature';
      isLockedPrincipal?: boolean;
      isBalancing?: boolean;
      voucherGroup?: string;
    }[] = [];

    const activeDeductionEntries = deductionRows
      .filter((r) => Number(r.ledgerID) > 0 && (parseFloat(r.amount || '0') || 0) > 0)
      .map((r) => ({
        ledgerName: resolveLedgerLabelFromId(Number(r.ledgerID), `कपात लेजर #${r.ledgerID}`),
        amount: Math.round((parseFloat(r.amount || '0') || 0) * 100) / 100,
        note: r.remarks?.trim() ? `इतर कपात / शुल्क: ${r.remarks.trim()}` : 'इतर कपात / शुल्क जमा (Settlement Deduction)'
      }));

    if (actionType === 'MaturityClose') {
      const principal = selectedAccount.depositAmount;
      const totalMaturity = selectedAccount.maturityAmount && selectedAccount.maturityAmount > selectedAccount.depositAmount
        ? selectedAccount.maturityAmount
        : (selectedAccount.depositAmount + (selectedAccount.legacyAccruedInt || 0));
      const systemAccruedInt = Math.max(0, totalMaturity - principal);
      const systemOverdueInt = isOverdue ? overdueInterest : 0;

      const accruedInt = (isManualOverride || customAccruedInterest !== '') && customAccruedInterest !== ''
        ? Math.max(0, parseFloat(customAccruedInterest) || 0)
        : systemAccruedInt;
      const effOverdueInt = (isManualOverride || customOverdueInterest !== '') && customOverdueInterest !== ''
        ? Math.max(0, parseFloat(customOverdueInterest) || 0)
        : systemOverdueInt;

      const split = resolveInterestAccountingSplit(selectedAccount, accruedInt, false);
      const clearedCapitalized = split.clearedCapitalized;
      const payableAmount = split.payablePortion;
      const expenseAmount = split.expensePortion;

      const grossMaturityPayout = Math.round((principal + accruedInt + effOverdueInt) * 100) / 100;
      const netMaturityPayout = Math.max(0, Math.round((grossMaturityPayout - totalManualDeductions) * 100) / 100);
      const isCashMaturedDual = paymentMode === 'Cash' && !adjustInLoan && totalManualDeductions > 0;
      const mV1Group = isCashMaturedDual ? 'व्हाउचर १ (पेमेंट - PAY-FD-CLOSE): मुदतपूर्ती ठेव एकूण रोख अदा' : undefined;
      const mV2Group = isCashMaturedDual ? 'व्हाउचर २ (पावती - REC-FD-CLOSE-DED): कपात / शुल्क रोख जमा' : undefined;

      entries.push({
        drCr: 'Dr',
        ledgerName: ledgers.fdLiability,
        note: clearedCapitalized > 0
          ? `मुद्दल ₹${principal.toLocaleString('en-IN')} + व्याजवर व्याज (On Interest) कॅपिटलाइझ्ड ₹${clearedCapitalized.toLocaleString('en-IN')} निरंक`
          : 'मुदत ठेव मुद्दल खाते कमी करणे (Principal Liability Cleared)',
        amount: principal + clearedCapitalized,
        isLockedPrincipal: true,
        voucherGroup: mV1Group
      });

      if (payableAmount > 0) {
        entries.push({
          drCr: 'Dr',
          ledgerName: ledgers.interestPayable,
          note: 'आधी पोस्ट/तरतूद केलेले व्याज (POSTING_INTR) नावे करणे',
          amount: payableAmount,
          voucherGroup: mV1Group
        });
      }

      const totalExpense = expenseAmount + effOverdueInt;
      if (totalExpense > 0 || isManualOverride) {
        const noteParts: string[] = [];
        if (expenseAmount > 0) {
          noteParts.push('चालू खर्च / नफा-तोटा देय व्याज (NAFATOTA DEY VYAJ)');
        }
        if (effOverdueInt > 0) {
          noteParts.push(`ओव्हरड्यू व्याज (@ ${effectiveOverdueRate}%)`);
        }
        entries.push({
          drCr: 'Dr',
          ledgerName: ledgers.interestExpense,
          note: (noteParts.join(' + ') || 'मुदत ठेव व्याज खर्च (Interest Expense)') + (isManualOverride && (customAccruedInterest !== '' || customOverdueInterest !== '') ? ' [✍️ मॅन्युअल संपादन]' : ''),
          amount: totalExpense,
          isEditable: isManualOverride,
          editKey: 'overdue',
          voucherGroup: mV1Group
        });
      }

      if (isCashMaturedDual) {
        entries.push({
          drCr: 'Cr',
          ledgerName: ledgers.cashLedger,
          note: 'मुदतपूर्ती एकूण रोख अदा (Gross Cash Payout)',
          amount: grossMaturityPayout,
          isBalancing: true,
          voucherGroup: mV1Group
        });
        entries.push({
          drCr: 'Dr',
          ledgerName: ledgers.cashLedger,
          note: 'कपात / शुल्क रोख जमा (Cash Receipt for Deductions)',
          amount: totalManualDeductions,
          voucherGroup: mV2Group
        });
        for (const dItem of activeDeductionEntries) {
          entries.push({
            drCr: 'Cr',
            ledgerName: dItem.ledgerName,
            note: dItem.note,
            amount: dItem.amount,
            voucherGroup: mV2Group
          });
        }
      } else {
        entries.push({
          drCr: 'Cr',
          ledgerName: ledgers.cashLedger,
          note: paymentMode === 'Cash' 
            ? 'खातेदारास रोख पेमेंट (Cash Payout to Customer)' 
            : (paymentMode === 'Bank' ? 'बँक ट्रान्सफर / धनादेश परतावा (Bank Payout)' : 'खातेदाराच्या बचत खात्यात वर्ग (SB Credit Payout)'),
          amount: netMaturityPayout,
          isBalancing: true
        });
        for (const dItem of activeDeductionEntries) {
          entries.push({
            drCr: 'Cr',
            ledgerName: dItem.ledgerName,
            note: dItem.note,
            amount: dItem.amount
          });
        }
      }

    } else if (actionType === 'PrematureClose') {
      const principal = selectedAccount.depositAmount;
      const actualDays = Math.max(1, Math.floor((new Date(closureDate).getTime() - new Date(selectedAccount.openingDate).getTime()) / (1000 * 60 * 60 * 24)));
      const resolution = resolvePrematureRateDetails(selectedAccount, ledgers.scheme, actualDays);
      const prematureRate = prematurePreview?.prematureRate ?? resolution.prematureRate;
      const systemRecalcInt = prematurePreview?.recalculatedInterest ?? Math.round((principal * prematureRate * actualDays) / 36500);

      const recalculatedInterest = (isManualOverride || customPrematureInterest !== '') && customPrematureInterest !== ''
        ? Math.max(0, parseFloat(customPrematureInterest) || 0)
        : systemRecalcInt;

      const split = resolveInterestAccountingSplit(selectedAccount, recalculatedInterest, true);
      const isPeriodicPayout = ledgers.scheme?.interestType === 'MIS' || ledgers.scheme?.interestType === 'Monthly Interest';
      const clearedCapitalized = split.clearedCapitalized;
      const payableAmount = split.payablePortion;
      const expenseAmount = split.expensePortion;
      const clawback = split.clawbackAmount;
      const misAlready = isPeriodicPayout
        ? Number(prematurePreview?.alreadyAccruedInterest ?? 0) + clearedCapitalized
        : 0;
      const misPrincipalClawback = isPeriodicPayout ? Math.max(0, misAlready - recalculatedInterest) : 0;
      const grossPrematureNet = isPeriodicPayout
        ? (misPrincipalClawback > 0
            ? Math.max(0, principal - misPrincipalClawback)
            : principal + Math.max(0, recalculatedInterest - misAlready))
        : (principal + recalculatedInterest);
      const netPayout = Math.max(0, Math.round((grossPrematureNet - totalManualDeductions) * 100) / 100);

      // Same-Ledger Auto-Netting for preview (mirrors backend FdInterestSettlementHelper.ResolveClosureInterestAllocation)
      let previewExpense = expenseAmount;
      let previewClawback = clawback;
      if (previewExpense > 0 && previewClawback > 0 && ledgers.interestExpense === ledgers.prematurePenalty) {
        if (previewExpense >= previewClawback) {
          previewExpense = Math.round((previewExpense - previewClawback) * 100) / 100;
          previewClawback = 0;
        } else {
          previewClawback = Math.round((previewClawback - previewExpense) * 100) / 100;
          previewExpense = 0;
        }
      }

      const totalCashReceiptPreview = Math.round((previewClawback + totalManualDeductions) * 100) / 100;
      const isCashDualPreview = paymentMode === 'Cash' && !adjustInLoan && totalCashReceiptPreview > 0;
      const v1CashGroup = isCashDualPreview ? 'व्हाउचर १ (पेमेंट - PAY-FD-PRECLOSE): मुदतपूर्व ठेव रोख अदा' : undefined;
      const v2CashGroup = isCashDualPreview ? 'व्हाउचर २ (पावती - REC-FD-PRECLOSE-REV): रिव्हर्सल / कपात रोख जमा' : undefined;
      const grossCashPayout = Math.round((principal + clearedCapitalized + payableAmount + previewExpense) * 100) / 100;

      entries.push({
        drCr: 'Dr',
        ledgerName: ledgers.fdLiability,
        note: clearedCapitalized > 0
          ? `मुद्दल ₹${principal.toLocaleString('en-IN')} + व्याजवर व्याज (On Interest) कॅपिटलाइझ्ड ₹${clearedCapitalized.toLocaleString('en-IN')} निरंक`
          : 'मुदत ठेव मुद्दल खाते निरंक करणे (Principal Liability Cleared)',
        amount: principal + clearedCapitalized,
        isLockedPrincipal: true,
        voucherGroup: v1CashGroup
      });

      if (payableAmount > 0) {
        entries.push({
          drCr: 'Dr',
          ledgerName: ledgers.interestPayable,
          note: 'आधी पोस्ट/तरतूद केलेले व्याज (POSTING_INTR) नावे करणे',
          amount: payableAmount,
          voucherGroup: v1CashGroup
        });
      }

      if (previewExpense > 0) {
        entries.push({
          drCr: 'Dr',
          ledgerName: ledgers.interestExpense,
          note: 'चालू कालावधीचे / नफा-तोटा देय व्याज (NAFATOTA DEY VYAJ / Interest Expense)' + (isManualOverride && customPrematureInterest !== '' ? ' [✍️ मॅन्युअल संपादन]' : ''),
          amount: previewExpense,
          isEditable: isManualOverride,
          editKey: 'premature',
          voucherGroup: v1CashGroup
        });
      }

      if (isCashDualPreview) {
        entries.push({
          drCr: 'Cr',
          ledgerName: ledgers.cashLedger,
          note: 'मुदतपूर्व ठेव व पोस्टिंग व्याज एकूण रोख अदा (Gross Cash Payment)',
          amount: grossCashPayout,
          isBalancing: true,
          voucherGroup: v1CashGroup
        });

        entries.push({
          drCr: 'Dr',
          ledgerName: ledgers.cashLedger,
          note: 'रिव्हर्सल / कपात रोख जमा (Cash Receipt for Reversal / Deductions)',
          amount: totalCashReceiptPreview,
          voucherGroup: v2CashGroup
        });

        if (previewClawback > 0) {
          entries.push({
            drCr: 'Cr',
            ledgerName: ledgers.prematurePenalty,
            note: isPeriodicPayout && misPrincipalClawback >= previewClawback
              ? 'मासिक मिळालेल्या जास्तीच्या व्याजाची रोख कपात (Clawback Receipt)'
              : 'जास्तीच्या पोस्टिंग व्याजाची रिव्हर्सल रोख जमा (Interest Expense Reversal)',
            amount: previewClawback,
            voucherGroup: v2CashGroup
          });
        }
        for (const dItem of activeDeductionEntries) {
          entries.push({
            drCr: 'Cr',
            ledgerName: dItem.ledgerName,
            note: dItem.note,
            amount: dItem.amount,
            voucherGroup: v2CashGroup
          });
        }
      } else {
        entries.push({
          drCr: 'Cr',
          ledgerName: ledgers.cashLedger,
          note: paymentMode === 'Cash'
            ? 'प्रत्यक्ष अंतिम रोख पेआउट रक्कम (Net Cash Paid)'
            : (paymentMode === 'Bank' ? 'प्रत्यक्ष अंतिम बँक पेआउट (Net Bank Payout)' : 'बचत खात्यात वर्ग अंतिम पेआउट (Net SB Transfer)'),
          amount: netPayout,
          isBalancing: true
        });

        if (previewClawback > 0) {
          entries.push({
            drCr: 'Cr',
            ledgerName: ledgers.prematurePenalty,
            note: isPeriodicPayout && misPrincipalClawback >= previewClawback
              ? 'मासिक मिळालेल्या जास्तीच्या व्याजाची मुद्दलातून कपात (Clawback Deduction)'
              : 'जास्तीच्या पोस्टिंग व्याजाची रिव्हर्सल जमा (POSTING_INTR / Capitalized Reversal to Interest Expense)',
            amount: previewClawback
          });
        }
        for (const dItem of activeDeductionEntries) {
          entries.push({
            drCr: 'Cr',
            ledgerName: dItem.ledgerName,
            note: dItem.note,
            amount: dItem.amount
          });
        }
      }

    } else if (actionType === 'Renewal') {
      const targetScheme = schemes.find(s => s.fdSchemeID === targetSchemeId);
      const targetLiabilityLedger = targetScheme?.fdLiabilityLedger?.ledgerName 
        || targetScheme?.fdLiabilityLedgerName 
        || `${targetScheme?.schemeName || 'नवीन योजना'} - मुदत ठेव देयता खाते`;

      const principal = selectedAccount.depositAmount;
      const totalMaturity = selectedAccount.maturityAmount && selectedAccount.maturityAmount > selectedAccount.depositAmount
        ? selectedAccount.maturityAmount
        : (selectedAccount.depositAmount + (selectedAccount.legacyAccruedInt || 0));
      const systemAccruedInt = Math.max(0, totalMaturity - principal);

      const isRetroactive = isOverdue && renewalEffectiveFrom === 'MaturityDate';
      const systemOverdueInt = isRetroactive ? 0 : (isOverdue ? overdueInterest : 0);

      const accruedInt = (isManualOverride || customAccruedInterest !== '') && customAccruedInterest !== ''
        ? Math.max(0, parseFloat(customAccruedInterest) || 0)
        : systemAccruedInt;
      const effOverdueInt = isRetroactive
        ? 0
        : ((isManualOverride || customOverdueInterest !== '') && customOverdueInterest !== ''
            ? Math.max(0, parseFloat(customOverdueInterest) || 0)
            : systemOverdueInt);

      const split = resolveInterestAccountingSplit(selectedAccount, accruedInt, false);
      const clearedCapitalized = split.clearedCapitalized;
      const payableAmount = split.payablePortion;
      const expenseAmount = split.expensePortion;

      const totalVal = principal + accruedInt + effOverdueInt;

      const newDepositAmount = renewalType === 'PrincipalPlusInterest'
        ? Math.max(0, Math.round((totalVal - totalManualDeductions) * 100) / 100)
        : principal;
      const grossInterestPayout = renewalType === 'PrincipalOnly' ? (accruedInt + effOverdueInt) : 0;
      const interestPayout = renewalType === 'PrincipalOnly'
        ? Math.max(0, Math.round((grossInterestPayout - totalManualDeductions) * 100) / 100)
        : 0;

      if (renewalType === 'PrincipalOnly') {
        // Voucher 1: मुदत ठेव मुद्दल नूतनीकरण (कीर्द - JV)
        const v1Group = 'व्हाउचर १ (कीर्द - JV): मुदत ठेव मुद्दल नूतनीकरण';
        entries.push({
          drCr: 'Dr',
          ledgerName: ledgers.fdLiability,
          note: 'जुने मुदत ठेव खाते बंद करणे (Old FD Liability Cleared)',
          amount: principal,
          isLockedPrincipal: true,
          voucherGroup: v1Group
        });

        entries.push({
          drCr: 'Cr',
          ledgerName: targetLiabilityLedger,
          note: `नवीन मुदत ठेव खात्यात मुद्दल जमा (${targetScheme?.schemeName || 'New FD Account'})` + (isRetroactive ? ` [सुरुवात दिनांक: ${selectedAccount.maturityDate.split('T')[0].split('-').reverse().join('/')}]` : ''),
          amount: newDepositAmount,
          isBalancing: false,
          voucherGroup: v1Group
        });

        // Voucher 2: व्याज परतावा (Payment / JV)
        if (grossInterestPayout > 0 || isManualOverride || clearedCapitalized > 0) {
          const v2Group = `व्हाउचर २ (${paymentMode === 'Transfer' || interestPayout <= 0 ? 'कीर्द - JV' : 'पेमेंट - Payment'}): व्याज परतावा (${paymentMode === 'Cash' ? 'रोख' : paymentMode === 'Bank' ? 'बँक' : 'बचत'})`;

          if (clearedCapitalized > 0) {
            entries.push({
              drCr: 'Dr',
              ledgerName: ledgers.fdLiability,
              note: 'पूर्वी व्याजवर व्याज (On Interest) कॅपिटलाइझ्ड रक्कम समायोजित करणे',
              amount: clearedCapitalized,
              voucherGroup: v2Group
            });
          }

          if (payableAmount > 0) {
            entries.push({
              drCr: 'Dr',
              ledgerName: ledgers.interestPayable,
              note: 'आधी पोस्ट/तरतूद केलेले व्याज (POSTING_INTR) नावे करणे',
              amount: payableAmount,
              voucherGroup: v2Group
            });
          }

          const totalExpense = expenseAmount + effOverdueInt;
          if (totalExpense > 0 || isManualOverride) {
            const noteParts: string[] = [];
            if (expenseAmount > 0) {
              noteParts.push('चालू कालावधीतील / नफा-तोटा देय व्याज (NAFATOTA DEY VYAJ)');
            }
            if (effOverdueInt > 0) {
              noteParts.push(`ओव्हरड्यू व्याज (@ ${effectiveOverdueRate}%)`);
            }
            entries.push({
              drCr: 'Dr',
              ledgerName: ledgers.interestExpense,
              note: (noteParts.join(' + ') || 'मुदत ठेव व्याज खर्च (Interest Expense)') + (isManualOverride && (customAccruedInterest !== '' || customOverdueInterest !== '') ? ' [✍️ मॅन्युअल संपादन]' : ''),
              amount: totalExpense,
              isEditable: isManualOverride,
              editKey: 'overdue',
              voucherGroup: v2Group
            });
          }

          if (interestPayout > 0) {
            entries.push({
              drCr: 'Cr',
              ledgerName: ledgers.cashLedger,
              note: (paymentMode === 'Cash' 
                ? 'केवळ व्याजाची रक्कम रोखीने अदा करणे (Interest Cash Payout)' 
                : (paymentMode === 'Bank' ? 'व्याज बँक ट्रान्सफरने अदा करणे (Interest Bank Payout)' : 'व्याज बचत खात्यात वर्ग करणे (Interest SB Credit)')) + (isManualOverride ? ' [⚡ स्वयंचलित संतुलित]' : ''),
              amount: interestPayout,
              isBalancing: true,
              voucherGroup: v2Group
            });
          }
          for (const dItem of activeDeductionEntries) {
            entries.push({
              drCr: 'Cr',
              ledgerName: dItem.ledgerName,
              note: dItem.note,
              amount: dItem.amount,
              voucherGroup: v2Group
            });
          }
        }
      } else {
        // PrincipalPlusInterest: Single compound JV
        entries.push({
          drCr: 'Dr',
          ledgerName: ledgers.fdLiability,
          note: clearedCapitalized > 0
            ? `जुने मुद्दल ₹${principal.toLocaleString('en-IN')} + व्याजवर व्याज (On Interest) कॅपिटलाइझ्ड ₹${clearedCapitalized.toLocaleString('en-IN')} निरंक`
            : 'जुने मुदत ठेव खाते बंद करणे (Old FD Liability Cleared)',
          amount: principal + clearedCapitalized,
          isLockedPrincipal: true
        });

        if (payableAmount > 0) {
          entries.push({
            drCr: 'Dr',
            ledgerName: ledgers.interestPayable,
            note: 'आधी पोस्ट/तरतूद केलेले व्याज (POSTING_INTR) नावे करणे',
            amount: payableAmount
          });
        }

        const totalExpense = expenseAmount + effOverdueInt;
        if (totalExpense > 0 || isManualOverride) {
          const noteParts: string[] = [];
          if (expenseAmount > 0) {
            noteParts.push('चालू कालावधीतील / नफा-तोटा देय व्याज (NAFATOTA DEY VYAJ) नवीन मुद्दलात');
          }
          if (effOverdueInt > 0) {
            noteParts.push(`ओव्हरड्यू व्याज (@ ${effectiveOverdueRate}%)`);
          }
          entries.push({
            drCr: 'Dr',
            ledgerName: ledgers.interestExpense,
            note: (noteParts.join(' + ') || 'मुदत ठेव व्याज खर्च (Interest Expense)') + (isManualOverride && (customAccruedInterest !== '' || customOverdueInterest !== '') ? ' [✍️ मॅन्युअल संपादन]' : ''),
            amount: totalExpense,
            isEditable: isManualOverride,
            editKey: 'overdue'
          });
        }

        entries.push({
          drCr: 'Cr',
          ledgerName: targetLiabilityLedger,
          note: `नवीन मुदत ठेव खात्यात मुद्दल जमा (${targetScheme?.schemeName || 'New FD Account'})` + (isRetroactive ? ` [सुरुवात दिनांक: ${selectedAccount.maturityDate.split('T')[0].split('-').reverse().join('/')}]` : ''),
          amount: newDepositAmount,
          isBalancing: true
        });

        for (const dItem of activeDeductionEntries) {
          entries.push({
            drCr: 'Cr',
            ledgerName: dItem.ledgerName,
            note: dItem.note,
            amount: dItem.amount
          });
        }
      }
    }

    return entries;
  };

  const settlementLedgerOptions = useMemo(
    () =>
      allLedgers
        .filter((l) => (l.isActive ?? l.IsActive ?? true))
        .map((l) => {
          const lid = Number(l.ledgerID ?? l.LedgerID ?? 0);
          const lName = l.ledgerName ?? l.LedgerName ?? `Ledger #${lid}`;
          const lType = l.accountType ?? l.AccountType ?? '';
          return {
            value: String(lid),
            label: `${lid} - ${lName}`,
            subLabel: lType || undefined
          };
        }),
    [allLedgers]
  );

  const labelClass = 'block text-[11px] font-bold text-gray-700 mb-0.5';
  const inputClass = 'w-full h-8 text-xs border border-gray-300 rounded-sm px-2.5 py-1 focus:outline-none focus:border-primary bg-white text-gray-900';

  const voucherPreview = getVoucherEntriesPreview();

  const fmtAmt = (n: number) =>
    Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="p-1.5 max-w-7xl mx-auto bg-gray-50 min-h-screen font-sans pb-4 space-y-2 text-xs">
      {/* 1. STANDARD CBS TOP HEADER BANNER (LoanCollectionMaster Standard: border-b-2 border-primary) */}
      <div className="bg-white px-3.5 py-2 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-sm bg-primary/10 border border-primary/20 text-primary">
            <Landmark className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-bold text-gray-900 leading-tight">
                मुदत ठेव क्लोजर व नूतनीकरण (FD Closure &amp; Renewal)
              </h1>
              {isHOUser ? (
                <div className="inline-flex items-center gap-1 bg-slate-50 border border-gray-300 rounded-sm px-1.5 py-0.5">
                  <Building2 className="w-3 h-3 text-primary" />
                  <select
                    value={selectedBranchId}
                    onChange={(e) => {
                      const bId = parseInt(e.target.value, 10);
                      setSelectedBranchId(bId);
                      if (!isPassingMode) {
                        handleResetForm();
                      }
                      setClosedHistoryPage(1);
                      setMaturedListLoadedKey('');
                      fetchTodaySummary(bId);
                      fetchAccounts(bId, true);
                      if (showMaturedListDrawer) {
                        fetchMaturedReadyList(bId, true);
                      } else {
                        setMaturedListItems([]);
                      }
                    }}
                    disabled={isPassingMode}
                    className="text-[11px] font-bold text-gray-800 bg-transparent focus:outline-none cursor-pointer disabled:cursor-not-allowed"
                    title="मुदत ठेव शाखा निवडा"
                  >
                    {branches.map((b) => (
                      <option key={b.branchID} value={b.branchID}>
                        {b.branchName} ({b.branchCode})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-primary/10 border border-primary/20 text-primary text-[10.5px] font-bold">
                  <Building2 className="w-3 h-3" />
                  <span>{activeBranchObj ? `${activeBranchObj.branchName}` : `शाखा #${selectedBranchId}`}</span>
                </span>
              )}
            </div>
            <p className="text-[10.5px] text-gray-500">
              मुदतपूर्ती पेमेंट, मुदतपूर्व परतावा, ठेव नूतनीकरण व तारण कर्ज समायोजन प्रणाली
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {selectedAccount && (
            <button
              type="button"
              onClick={() => setIsScheduleModalOpen(true)}
              className="px-2.5 py-1 rounded-sm bg-primary/10 hover:bg-primary hover:text-white text-primary border border-primary/25 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              title="मुदत ठेव कालावधीनिहाय व्याज वेळापत्रक चार्ट पहा"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>व्याज वेळापत्रक</span>
              {scheduleSummary?.periods && scheduleSummary.periods.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-sm bg-white/90 text-primary font-mono text-[10px] font-bold border border-primary/20">
                  {scheduleSummary.periods.length}
                </span>
              )}
            </button>
          )}

          {!isPassingMode && (
            <button
              type="button"
              onClick={() => {
                const nextOpen = !showMaturedListDrawer;
                setShowMaturedListDrawer(nextOpen);
                if (nextOpen) {
                  fetchMaturedReadyList(selectedBranchId, false);
                }
              }}
              className={`px-2.5 py-1 rounded-sm border text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs ${
                showMaturedListDrawer
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-950 border-emerald-300'
              }`}
              title="क्लिक केल्यावरच मुदत भरलेल्या व नूतनीकरणास पात्र मुदत ठेव पावत्यांची यादी लोड होईल"
            >
              <Clock className={`w-3.5 h-3.5 ${showMaturedListDrawer ? 'text-white' : 'text-emerald-700'}`} />
              <span>मुदत भरलेल्या ठेवी (नूतनीकरण पात्र)</span>
              {maturedListLoadedKey && (
                <span
                  className={`px-1.5 py-0.2 rounded-sm font-mono text-[10px] font-bold ${
                    showMaturedListDrawer
                      ? 'bg-white/20 text-white'
                      : maturedReadyAccounts.length > 0
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {maturedReadyAccounts.length}
                </span>
              )}
              {showMaturedListDrawer ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          )}

          {!isPassingMode && (
            <button
              type="button"
              onClick={() => {
                setShowReopenModal(true);
                setReopenSearchTerm('');
              }}
              className="px-2.5 py-1 rounded-sm bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
              title="क्लोजर व्हाउचर डिलीट झाल्यावर बंद खाते पुन्हा पूर्ववत करा"
            >
              <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
              <span>बंद खाते पूर्ववत</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setClosedHistoryPage(1);
              setShowClosedHistoryModal(true);
            }}
            className="px-2.5 py-1 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
            title="बंद व नूतनीकरण झालेल्या मुदत ठेव नोंदी पहा"
          >
            <FileText className="w-3.5 h-3.5 text-primary" />
            <span>सर्व क्लोजर/नूतनीकरण</span>
            <span className="px-1.5 py-0.2 rounded-sm bg-primary/10 text-primary font-mono text-[10px] font-bold">
              {totalClosedCount}
            </span>
          </button>

          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('fd-reports&reportType=RenewedFD')}
              className="px-2.5 py-1 rounded-sm bg-white hover:bg-primary/5 text-primary border border-primary/30 text-[11px] font-bold hidden sm:flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
              title="नूतनीकरण झालेल्या सर्व ठेव पावत्यांचा सविस्तर अहवाल पहा"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>नूतनीकरण अहवाल</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              fetchTodaySummary(selectedBranchId);
              fetchAccounts(selectedBranchId, true);
              if (showMaturedListDrawer) {
                fetchMaturedReadyList(selectedBranchId, true);
              }
              if (showClosedHistoryModal) {
                fetchClosedHistory(selectedBranchId, closedHistoryPage, closedHistorySearch);
              }
            }}
            className="p-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 transition-colors cursor-pointer shadow-2xs"
            title="माहिती ताजी करा (Refresh)"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-primary ${loading || passingLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Passing Mode Maker-Checker Verification Strip (LoanCollectionMaster Standard) */}
      {isPassingMode && (
        <div className="p-2.5 bg-amber-50/90 border border-amber-300 border-l-4 border-l-amber-600 rounded-sm shadow-2xs space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-sm bg-amber-100 text-amber-800 border border-amber-300">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <div className="font-bold text-xs text-amber-950 flex items-center gap-2">
                  <span>व्हाउचर तपासणी व मंजुरी मोड (Maker-Checker Passing)</span>
                  <span className="bg-amber-200/80 text-amber-900 text-[10px] px-2 py-0.5 rounded-sm font-bold border border-amber-300">
                    फक्त वाचन (Read-Only)
                  </span>
                </div>
                <div className="text-[11px] text-amber-900 flex flex-wrap items-center gap-3 mt-0.5">
                  <span>
                    व्हाउचर क्र.: <strong className="font-mono">{passingVoucherData?.voucherNo || voucherId || '-'}</strong>
                  </span>
                  {passingVoucherData?.scrollNo && (
                    <span>
                      स्क्रोल क्र.: <strong className="font-mono">{passingVoucherData.scrollNo}</strong>
                    </span>
                  )}
                  {passingVoucherData?.createdByUser?.username && (
                    <span>
                      नोंद करणारा (Maker): <strong>{passingVoucherData.createdByUser.username}</strong>
                    </span>
                  )}
                  <span>
                    रक्कम:{' '}
                    <strong className="font-mono text-emerald-800">
                      ₹{fmtAmt(passingVoucherData?.totalAmount ?? selectedAccount?.maturityAmount ?? selectedAccount?.depositAmount ?? 0)}
                    </strong>
                  </span>
                  <span>
                    तारीख:{' '}
                    <strong className="font-mono">
                      {passingVoucherData?.voucherDate
                        ? formatDateDisplay(passingVoucherData.voucherDate)
                        : formatDateDisplay(closureDate)}
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => (onNavigate ? onNavigate('voucher-posting') : (window.location.href = '/?tab=voucher-posting'))}
                className="bg-white hover:bg-slate-100 text-gray-700 border border-gray-300 text-[11px] font-bold px-2.5 py-1 rounded-sm transition-colors flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>मागे जा</span>
              </button>
              <button
                type="button"
                onClick={() => setRejectModalOpen(true)}
                disabled={passingActionLoading}
                className="bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold px-2.5 py-1 rounded-sm transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>रिजेक्ट करा</span>
              </button>
              <button
                type="button"
                onClick={handlePassVoucher}
                disabled={passingActionLoading}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-1 rounded-sm shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle className="w-3.5 h-3.5" />
                <span>{passingActionLoading ? 'पास होत आहे...' : 'व्हाउचर पास करा (Approve)'}</span>
              </button>
            </div>
          </div>

          {passingCreditedSaving && (
            <div
              className={`px-2.5 py-1.5 rounded-sm border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                passingCreditedSaving.isThirdPartyTransfer
                  ? 'bg-orange-100/80 border-orange-400 text-orange-950'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-950'
              }`}
            >
              <div>
                <strong>
                  {passingCreditedSaving.isThirdPartyTransfer
                    ? '🟠 वारसदार / इतर खातेदार बचत खात्यात जमा:'
                    : '🟢 ठेवीदाराच्या स्वतःच्या बचत खात्यात जमा:'}
                </strong>{' '}
                <span className="font-bold">{passingCreditedSaving.customerName || '-'}</span>
                {passingCreditedSaving.cifNo ? ` (${passingCreditedSaving.cifNo})` : ''} • खाते क्र.:{' '}
                <span className="font-mono font-bold">{passingCreditedSaving.accountNo}</span>
                {passingCreditedSaving.displayLegacyNo ? ` (जुना: ${passingCreditedSaving.displayLegacyNo})` : ''}
                {passingCreditedSaving.branchName ? ` • शाखा: ${passingCreditedSaving.branchName}` : ''}
              </div>
              <span className="font-mono font-black">
                जमा रक्कम: ₹{fmtAmt(Number(passingCreditedSaving.transferAmount || 0))}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Alerts */}
      {error && (
        <div className="bg-red-50 border border-red-200 border-l-4 border-l-red-500 text-red-800 text-xs px-3 py-2 rounded-sm font-medium flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError('')} className="text-red-700 hover:text-red-950 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {success && (
        <div className="bg-emerald-50 border border-emerald-200 border-l-4 border-l-emerald-500 text-emerald-900 text-xs px-3 py-2 rounded-sm font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{success}</span>
          </div>
          <button type="button" onClick={() => setSuccess('')} className="text-emerald-700 hover:text-emerald-950 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {noFdFoundAlert && (
        <div className="p-2.5 bg-amber-50 text-amber-900 rounded-sm border border-amber-300 flex items-center justify-between text-xs shadow-2xs">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{noFdFoundAlert}</span>
          </div>
          <button type="button" onClick={() => setNoFdFoundAlert(null)} className="text-amber-800 hover:text-amber-950 p-0.5 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Post-Renewal Confirmation & Receipt Printing Card */}
      {renewedSuccessData && (
        <div className="bg-gradient-to-r from-emerald-900 via-emerald-800 to-teal-900 text-white rounded-sm p-3.5 shadow-md border-2 border-emerald-400 space-y-2.5 animate-in fade-in">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-700/60 pb-2">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 bg-emerald-500/20 rounded-full border border-emerald-400">
                <CheckCircle className="w-4 h-4 text-emerald-300" />
              </div>
              <div>
                <h3 className="text-sm font-black text-white">
                  मुदत ठेव नूतनीकरण यशस्वीरीत्या पूर्ण झाले! (FD Renewal Completed)
                </h3>
                <p className="text-[11px] text-emerald-200">
                  नवीन मुदत ठेव पावती जनरेट झाली आहे.
                  {renewedSuccessData.voucherNo && (
                    <span className="ml-1.5 inline-block bg-amber-400/20 border border-amber-300/60 text-amber-200 px-2 py-0.2 rounded font-bold">
                      🧾 व्हाउचर: {renewedSuccessData.voucherNo}
                      {renewedSuccessData.interestVoucherNo ? ` / ${renewedSuccessData.interestVoucherNo}` : ''} (Pass Voucher ला Pending)
                    </span>
                  )}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => openRenewedPrintModal(renewedSuccessData, 'front')}
                className="bg-amber-400 hover:bg-amber-300 text-amber-950 font-bold px-3 py-1.5 rounded-sm text-xs shadow-sm flex items-center gap-1.5 cursor-pointer transition-all border border-amber-300"
              >
                <Printer className="w-3.5 h-3.5 text-amber-900" />
                <span>नवीन ठेव पावती प्रिंट करा</span>
              </button>
              <button
                type="button"
                onClick={() => openRenewedPrintModal(renewedSuccessData, 'endorsement')}
                className="bg-amber-100 hover:bg-amber-200 text-[#4A1410] font-bold px-3 py-1.5 rounded-sm text-xs shadow-sm flex items-center gap-1.5 cursor-pointer transition-all border border-amber-300"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#7C2418]" />
                <span>मागील शेरा प्रिंट (Endorsement)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleResetForm();
                  setSuccess('');
                  fetchAccounts(selectedBranchId, true);
                }}
                className="bg-white/10 hover:bg-white/20 text-white font-bold px-3 py-1.5 rounded-sm text-xs cursor-pointer border border-white/20 transition-all"
              >
                नवीन व्यवहार करा (New Entry)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-black/20 p-2.5 rounded-sm border border-emerald-600/40 text-[11px]">
            <div>
              <span className="text-emerald-300 block text-[10px]">मूळ पावती / खाते (Old FD):</span>
              <strong className="font-mono text-white">{renewedSuccessData.oldReceiptNo || renewedSuccessData.oldAccountNo}</strong>
            </div>
            <div>
              <span className="text-emerald-300 block text-[10px]">नूतनीकृत पावती क्र. (Receipt No):</span>
              <strong className="font-mono text-amber-300 text-xs font-black">
                {renewedSuccessData.newReceiptNo || renewedSuccessData.newAccountNo}
              </strong>
              {renewedSuccessData.newReceiptNo && renewedSuccessData.newReceiptNo !== renewedSuccessData.newAccountNo && (
                <span className="block text-[9.5px] text-emerald-200 font-mono">CBS: {renewedSuccessData.newAccountNo}</span>
              )}
            </div>
            <div>
              <span className="text-emerald-300 block text-[10px]">नवीन योजना (Scheme):</span>
              <span className="text-white font-bold">{renewedSuccessData.schemeName} ({renewedSuccessData.interestRate}%)</span>
            </div>
            <div>
              <span className="text-emerald-300 block text-[10px]">नूतनीकरण कालावधी (Tenor):</span>
              <span className="text-white font-bold">{renewedSuccessData.duration}</span>
            </div>
            <div>
              <span className="text-emerald-300 block text-[10px]">नवीन ठेव मुद्दल (New Deposit):</span>
              <strong className="font-mono text-white text-xs">₹{fmtAmt(renewedSuccessData.depositAmount)}</strong>
            </div>
            <div>
              <span className="text-emerald-300 block text-[10px]">नूतनीकरण दिनांक (Opening Date):</span>
              <span className="text-white font-bold">{renewedSuccessData.openingDate}</span>
            </div>
            <div>
              <span className="text-emerald-300 block text-[10px]">नवीन मुदतपूर्ती दिनांक (Maturity Date):</span>
              <span className="text-amber-200 font-bold">{renewedSuccessData.maturityDate}</span>
            </div>
            <div>
              <span className="text-emerald-300 block text-[10px]">नवीन मुदतपूर्ती रक्कम (Maturity Amount):</span>
              <strong className="font-mono text-emerald-200 text-xs font-black">₹{fmtAmt(renewedSuccessData.maturityAmount)}</strong>
            </div>
          </div>
        </div>
      )}

      {/* 1B. Collapsible Matured / Renewal-Eligible FDs Quick Selection Drawer (Lazy-Loaded On Click Only) */}
      {!isPassingMode && showMaturedListDrawer && (
        <div className="bg-white rounded-sm shadow-xs border-2 border-emerald-500/80 overflow-hidden">
          <div className="px-3.5 py-2 bg-emerald-50/90 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Clock className="w-4 h-4 text-emerald-700" />
              <span className="font-extrabold text-xs text-emerald-950">
                मुदत भरलेल्या व नूतनीकरण पात्र मुदत ठेवी यादी
                {!maturedListLoading && ` (${filteredMaturedReadyAccounts.length} / ${maturedReadyAccounts.length})`}
              </span>
              <span className="text-[10.5px] text-emerald-800 font-medium">
                — कोणत्याही पावतीसमोरील &ldquo;नूतनीकरण करा&rdquo; क्लिक करून थेट नूतनीकरण प्रक्रिया सुरू करा
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={maturedListSearch}
                  onChange={(e) => setMaturedListSearch(e.target.value)}
                  placeholder="पावती क्र., जुना क्र., नाव, CIF शोधा..."
                  className="h-7 pl-7 pr-2 text-xs border border-emerald-300 rounded-sm bg-white text-slate-900 focus:outline-none focus:border-emerald-600 w-56"
                />
              </div>
              <button
                type="button"
                onClick={() => fetchMaturedReadyList(selectedBranchId, true)}
                disabled={maturedListLoading}
                className="px-2 py-1 rounded-sm bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                title="यादी रिफ्रेश करा"
              >
                <RefreshCw className={`w-3 h-3 ${maturedListLoading ? 'animate-spin' : ''}`} />
                <span>रिफ्रेश</span>
              </button>
              <button
                type="button"
                onClick={() => setShowMaturedListDrawer(false)}
                className="px-2 py-1 rounded-sm bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold cursor-pointer"
              >
                ✕ लपवा
              </button>
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto overflow-x-auto">
            {maturedListLoading ? (
              <div className="p-5 text-center text-xs text-emerald-900 font-bold flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-emerald-700" />
                <span>मुदत भरलेल्या मुदत ठेवींची यादी लोड होत आहे...</span>
              </div>
            ) : filteredMaturedReadyAccounts.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500 font-semibold">
                निवडलेल्या शाखेत / योजनेत सध्या कोणतीही मुदत भरलेली प्रलंबित मुदत ठेव आढळली नाही.
              </div>
            ) : (
              <table className="w-full text-[11px] text-left border-collapse whitespace-nowrap">
                <thead className="bg-emerald-900 text-white font-bold text-[10.5px] sticky top-0 z-10">
                  <tr>
                    <th className="py-1.5 px-2.5 text-center w-8">#</th>
                    <th className="py-1.5 px-2.5">ठेव / पावती क्र.</th>
                    <th className="py-1.5 px-2.5">जुनी पावती</th>
                    <th className="py-1.5 px-2.5">खातेदाराचे नाव व CIF</th>
                    <th className="py-1.5 px-2.5">ठेव योजना</th>
                    <th className="py-1.5 px-2.5 text-right">मुद्दल (₹)</th>
                    <th className="py-1.5 px-2.5 text-center">दर %</th>
                    <th className="py-1.5 px-2.5 text-center">मुदतपूर्ती दि.</th>
                    <th className="py-1.5 px-2.5 text-right">मुदतपूर्ती रक्कम (₹)</th>
                    <th className="py-1.5 px-2.5 text-center">कृती (Action)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-100">
                  {filteredMaturedReadyAccounts.map((item, idx) => {
                    const isSelectedRow = selectedAccount?.fdAccountID === item.fdAccountID;
                    const legDisplay = (item.legacyAccountNumber || '').trim() || (item.receiptNo && item.receiptNo !== item.accountNo ? item.receiptNo : '-');
                    return (
                      <tr
                        key={item.fdAccountID}
                        className={`${isSelectedRow ? 'bg-emerald-100/80 font-semibold' : idx % 2 === 0 ? 'bg-white' : 'bg-emerald-50/30'} hover:bg-emerald-50`}
                      >
                        <td className="py-1.5 px-2.5 text-center font-mono text-slate-500">{idx + 1}</td>
                        <td className="py-1.5 px-2.5 font-mono font-bold text-primary">{item.accountNo}</td>
                        <td className="py-1.5 px-2.5 font-mono font-bold text-purple-900">{legDisplay}</td>
                        <td className="py-1.5 px-2.5">
                          <span className="font-bold text-slate-900">{resolveFullDepositorName(item)}</span>
                          {item.cifNo && <span className="ml-1.5 text-[10px] font-mono text-slate-500">({item.cifNo})</span>}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-700">{item.schemeName || '-'}</td>
                        <td className="py-1.5 px-2.5 text-right font-mono font-bold text-slate-900">₹{fmtAmt(item.depositAmount)}</td>
                        <td className="py-1.5 px-2.5 text-center font-mono text-slate-700">{item.interestRate}%</td>
                        <td className="py-1.5 px-2.5 text-center font-mono font-bold text-amber-900">{formatDateDisplay(item.maturityDate)}</td>
                        <td className="py-1.5 px-2.5 text-right font-mono font-bold text-emerald-800">₹{fmtAmt(item.maturityAmount || item.depositAmount)}</td>
                        <td className="py-1 px-2.5 text-center">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setAccounts((prev) =>
                                  prev.some((a) => a.fdAccountID === item.fdAccountID) ? prev : [item, ...prev]
                                );
                                selectFdAccount(item, false);
                                manualActionChoiceAccIdRef.current = item.fdAccountID;
                                setActionType('Renewal');
                                setShowMaturedListDrawer(false);
                              }}
                              className="px-2 py-0.5 rounded-sm bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>नूतनीकरण करा</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAccounts((prev) =>
                                  prev.some((a) => a.fdAccountID === item.fdAccountID) ? prev : [item, ...prev]
                                );
                                selectFdAccount(item, false);
                                manualActionChoiceAccIdRef.current = item.fdAccountID;
                                setActionType('MaturityClose');
                                setShowMaturedListDrawer(false);
                              }}
                              className="px-2 py-0.5 rounded-sm bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[10.5px] font-bold cursor-pointer"
                            >
                              परतावा
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* 2. MAIN 12-COLUMN CBS WORKSPACE: ALWAYS STABLE LEFT ENTRY CARD (8) + RIGHT STICKY SETTLEMENT PANEL (4) */}
      <form onSubmit={handleSubmit}>
        {(() => {
          const acc = selectedAccount;

          // ---------- Settlement computations (100% preserved business logic) ----------
          let principal = 0;
          let interestPayable = 0;
          let clawback = 0;
          let systemAccruedInt = 0;
          let systemRecalcInt = 0;
          let effOverdue = 0;
          let netPayout = 0;
          let totalDr = 0;
          let totalCr = 0;
          let prematureResolutionInfo: PrematureRateResolution | null = null;

          if (acc) {
            principal = acc.depositAmount;
            const totalMaturity =
              acc.maturityAmount && acc.maturityAmount > acc.depositAmount
                ? acc.maturityAmount
                : acc.depositAmount + (acc.legacyAccruedInt || 0);
            systemAccruedInt = Math.max(0, totalMaturity - principal);

            if (actionType === 'PrematureClose') {
              const actualDays = Math.max(
                1,
                Math.floor((new Date(closureDate).getTime() - new Date(acc.openingDate).getTime()) / (1000 * 60 * 60 * 24))
              );
              const ledgers = getSchemeLedgers();
              const resolution = resolvePrematureRateDetails(acc, ledgers?.scheme, actualDays);
              prematureResolutionInfo = resolution;
              const prematureRate = prematurePreview?.prematureRate ?? resolution.prematureRate;
              systemRecalcInt = prematurePreview?.recalculatedInterest ?? Math.round((principal * prematureRate * actualDays) / 36500);

              const effInt =
                (isManualOverride || customPrematureInterest !== '') && customPrematureInterest !== ''
                  ? parseFloat(customPrematureInterest) || 0
                  : systemRecalcInt;

              interestPayable = effInt;
              const prematureSplit = resolveInterestAccountingSplit(acc, interestPayable, true);
              clawback = prematureSplit.clawbackAmount;
            } else {
              const effAccrued =
                (isManualOverride || customAccruedInterest !== '') && customAccruedInterest !== ''
                  ? Math.max(0, parseFloat(customAccruedInterest) || 0)
                  : systemAccruedInt;
              interestPayable = effAccrued;
            }

            effOverdue =
              actionType !== 'PrematureClose' && !(actionType === 'Renewal' && renewalEffectiveFrom === 'MaturityDate')
                ? (isManualOverride || customOverdueInterest !== '') && customOverdueInterest !== ''
                  ? Math.max(0, parseFloat(customOverdueInterest) || 0)
                  : isOverdue
                  ? overdueInterest
                  : 0
                : 0;

            netPayout = getTotalFdPayout();
            totalDr = voucherPreview ? voucherPreview.filter((e) => e.drCr === 'Dr').reduce((s, e) => s + e.amount, 0) : 0;
            totalCr = voucherPreview ? voucherPreview.filter((e) => e.drCr === 'Cr').reduce((s, e) => s + e.amount, 0) : 0;
          }

          const isBalanced = Math.abs(totalDr - totalCr) < 0.01;
          const hasAnyActiveLoan = Boolean(
            activeLoansData?.hasActiveLoan &&
              Array.isArray(activeLoansData?.loans) &&
              activeLoansData.loans.length > 0 &&
              (activeLoansData?.totalOutstandingLiability || 0) > 0.01
          );
          const hasDirectLien = Boolean(activeLoansData ? activeLoansData.hasDirectLien : acc?.isLienMarked);
          const hasLien = hasDirectLien || hasAnyActiveLoan;
          const isFullRoll = actionType === 'Renewal' && renewalType === 'PrincipalPlusInterest';
          const finalAmount = isFullRoll
            ? Math.max(0, Number((principal + interestPayable + effOverdue - totalManualDeductions).toFixed(2)))
            : actionType === 'Renewal'
            ? principal
            : netPayout;
          const fmt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const hasDateError = isBeforeOpeningDate || isBeforeLastAccrual || isFutureDate || isBackdatedSavingsTransfer;
          const submitDisabled = loading || !acc || isPendingMaturityAction || hasDateError;
          const paymentModeLabel =
            paymentMode === 'Cash' ? 'रोख (Cash)' : paymentMode === 'Bank' ? 'बँक (Bank)' : 'बचत खात्यात वर्ग (Transfer)';
          const ctrl =
            'w-full h-8 text-xs border border-gray-300 rounded-sm px-2 bg-white text-slate-900 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 disabled:bg-slate-100 disabled:text-slate-600';
          const segBase =
            'flex-1 h-8 px-2.5 text-xs font-bold border-y border-r first:border-l first:rounded-l-sm last:rounded-r-sm flex items-center justify-center gap-1.5 cursor-pointer transition-colors select-none';
          const segOn = 'bg-primary text-white border-primary shadow-2xs';
          const segOff = 'bg-white text-slate-700 border-gray-300 hover:bg-slate-50';

          return (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
              {/* ================= LEFT 8 COLUMNS: FD CLOSURE & RENEWAL ENTRY CARD ================= */}
              <div className="lg:col-span-8 bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-visible">
                {/* Card Top Strip: Title + Active Receipt Badge + Inline Today Summary Pills + Reset */}
                <div className="px-3.5 py-2 bg-slate-50/80 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="border-l-4 border-primary pl-2 text-primary font-bold text-xs">
                      क्लोजर व नूतनीकरण नोंद (Closure &amp; Renewal)
                    </span>
                    <span className="px-2 py-0.5 rounded-sm bg-primary/10 border border-primary/20 text-primary font-mono text-[10.5px] font-bold">
                      ठेव क्र.: {acc ? acc.accountNo : 'निवडा'}
                    </span>
                    {acc && (acc.legacyAccountNumber?.trim() || (acc.receiptNo && acc.receiptNo !== acc.accountNo)) && (
                      <span className="px-2 py-0.5 rounded-sm bg-purple-50 border border-purple-200 text-purple-900 font-mono text-[10.5px] font-bold">
                        पावती/जुना क्र.: {acc.legacyAccountNumber?.trim() || acc.receiptNo}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    <span className="px-2 py-0.5 rounded-sm bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                      आज रोख: <b className="font-mono">₹{fmt(todayTotalCash)}</b>
                    </span>
                    <span className="px-2 py-0.5 rounded-sm bg-primary/5 border border-primary/20 text-primary font-semibold">
                      आज बँक/इतर: <b className="font-mono">₹{fmt(todayTotalBank)}</b>
                    </span>
                    <span className="px-2 py-0.5 rounded-sm bg-white border border-gray-300 text-gray-800 font-bold">
                      आज एकूण: <b className="font-mono text-primary">₹{fmt(todayTotalCash + todayTotalBank)}</b>
                    </span>
                    {(todayRenewalCount > 0 || todayClosureCount > 0) && (
                      <span
                        className="px-2 py-0.5 rounded-sm bg-amber-50 border border-amber-200 text-amber-900 font-bold"
                        title={`आजचे क्लोजर: ${todayClosureCount} | आजचे नूतनीकरण: ${todayRenewalCount}`}
                      >
                        क्लोजर: <b>{todayClosureCount}</b> • नूतनीकरण: <b>{todayRenewalCount}</b>
                      </span>
                    )}
                    {!isPassingMode && (
                      <button
                        type="button"
                        onClick={handleResetForm}
                        className="px-2 py-0.5 rounded-sm bg-white hover:bg-slate-100 text-gray-700 border border-gray-300 font-bold flex items-center gap-1 cursor-pointer transition-colors"
                        title="फॉर्म रिकामा करा (Reset)"
                      >
                        <RotateCcw className="w-3 h-3 text-primary" />
                        <span>रीसेट</span>
                      </button>
                    )}
                  </div>
                </div>

                <fieldset disabled={isPassingMode} className="min-w-0 p-3.5 space-y-3">
                  {/* STEP 1: FD Scheme Filter (4 cols) + Depositor / Receipt Lookup (8 cols) */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-4">
                      <label className={`${labelClass} text-primary flex items-center gap-1`}>
                        <Layers className="w-3 h-3 text-primary" />
                        <span>१. मुदत ठेव योजना (Scheme)</span>
                      </label>
                      <select
                        value={selectedSchemeFilterId ? String(selectedSchemeFilterId) : ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          handleSchemeFilterChange(val ? parseInt(val, 10) : null);
                        }}
                        disabled={isPassingMode}
                        className={`${inputClass} font-semibold cursor-pointer ${
                          selectedSchemeFilterId ? 'bg-primary/5 border-primary text-primary font-bold' : ''
                        }`}
                      >
                        <option value="">सर्व ठेव योजना ({accounts.length} ठेवी)</option>
                        {availableFdSchemes.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.count})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-8">
                      <div className="flex items-center justify-between mb-0.5">
                        <label className="text-[11px] font-bold text-gray-700 flex items-center gap-1.5">
                          <span>
                            २. ठेवीदार खातेदार / पावती निवडा <span className="text-rose-600">*</span>
                          </span>
                          <span className="text-[10px] font-semibold text-gray-500">
                            ({uniqueDepositorCount} ठेवीदार • {filteredAccountsByScheme.length} ठेवी)
                          </span>
                        </label>

                        {acc && depositorFds.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const first = depositorFds[0];
                              setCustomerMatchingFds(depositorFds);
                              setMultiFdCustomerInfo({
                                name: resolveFullDepositorName(first),
                                cifNo: first.cifNo || '-',
                                customerId: first.customerID
                              });
                              setShowMultiFdModal(true);
                            }}
                            className="text-[10px] font-bold text-primary bg-primary/10 hover:bg-primary/15 border border-primary/25 px-2 py-0.2 rounded-sm flex items-center gap-1 transition-all cursor-pointer"
                            title="या खातेदाराच्या इतर मुदत ठेव पावत्यांमधून निवडा"
                          >
                            <Layers className="w-3 h-3 text-primary" />
                            <span>पावती बदला ({depositorFds.length} ठेवी)</span>
                          </button>
                        )}
                      </div>

                      <div className="relative z-30">
                        <CustomerSearchSelect
                          customers={depositorCustomers}
                          value={selectedAccId || ''}
                          onChange={handleDepositorSelect}
                          isDisabled={isPassingMode}
                          accountBadgePrefix="ठेव क्र."
                          controlHeight={32}
                          placeholder="-- खातेदाराचे नाव, ठेव क्र., जुना FD क्र., पावती क्र. किंवा CIF शोधा --"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Active Selected FD Deposit & Receipt Banner (Shows ONLY the single selected receipt!) */}
                  {acc && (
                    <div className="px-3 py-2 bg-teal-50/70 rounded-sm border border-teal-200 border-l-4 border-l-primary flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="font-extrabold text-gray-900 text-[12.5px]">
                          {resolveFullDepositorName(acc)}
                        </span>
                        {acc.cifNo && (
                          <span className="px-1.5 py-0.5 rounded-sm bg-white border border-teal-300 text-[#5A1A14] font-mono text-[10.5px] font-bold">
                            CIF: {acc.cifNo}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded-sm bg-white border border-primary/30 text-primary font-mono font-bold">
                          ठेव क्र.: {acc.accountNo}
                        </span>
                        {(acc.legacyAccountNumber?.trim() || (acc.receiptNo && acc.receiptNo !== acc.accountNo)) && (
                          <span className="px-2 py-0.5 rounded-sm bg-purple-100/80 border border-purple-300 text-purple-950 font-mono font-bold">
                            पावती/जुना क्र.: {acc.legacyAccountNumber?.trim() || acc.receiptNo}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-sm bg-amber-50 border border-amber-200 text-[#5A1A14] font-bold">
                          मुद्दल: <b className="font-mono">₹{fmt(acc.depositAmount)}</b> ({acc.interestRate}%)
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Cross-Branch Compact Alert */}
                  {acc && acc.branchID && acc.branchID !== selectedBranchId && (
                    <div className="px-2.5 py-1.5 bg-amber-50 border border-amber-300 rounded-sm text-amber-900 text-[11px] flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>
                        <b>आंतर-शाखा माहिती:</b> सदर मुदत ठेव <b>{acc.branchName || `शाखा #${acc.branchID}`}</b> मधील आहे.
                      </span>
                    </div>
                  )}

                  {/* STEP 2: Transaction Date & Action Type Strip */}
                  <div className="p-2.5 bg-slate-50/75 rounded-sm border border-gray-200 space-y-2.5">
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                      <div className="md:col-span-4">
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="text-[11px] font-bold text-gray-700">
                            व्यवहार दिनांक (Date) <span className="text-rose-600">*</span>
                          </label>
                          <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded-sm border border-emerald-200">
                            <Lock className="w-2.5 h-2.5" /> लॉक
                          </span>
                        </div>
                        <CbsDateInput
                          value={closureDate || activeBusinessDate}
                          min={effectiveMinDate}
                          max={todayStr}
                          onChange={(e) => setClosureDate(e.target.value)}
                          className={`${inputClass} font-mono font-bold ${
                            hasDateError ? '!border-red-500 !bg-red-50 !text-red-900' : '!bg-slate-100 !text-slate-800'
                          } cursor-not-allowed select-none`}
                          required
                          disabled
                          readOnly
                        />
                        {acc && isOverdue && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-amber-900 bg-amber-100/80 px-2 py-0.5 rounded-xs border border-amber-300">
                            ⏳ मुदतपूर्तीनंतर +{overdueDays} दिवस ओव्हरड्यू
                          </div>
                        )}
                        {acc && !isMatured && elapsedDaysInfo && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-xs border border-amber-200">
                            🏃 मुदतीपूर्वी {elapsedDaysInfo.remainingDays} दिवस बाकी
                          </div>
                        )}
                      </div>

                      <div className="md:col-span-8">
                        <label className={labelClass}>
                          ३. व्यवहार प्रकार व कृती (Transaction Action) <span className="text-rose-600">*</span>
                        </label>
                        {!acc ? (
                          <div className="flex opacity-60">
                            <span className={`${segBase} bg-slate-100 text-slate-500 border-gray-300 !cursor-not-allowed`}>
                              <CheckCircle className="w-3.5 h-3.5" />
                              मुदतपूर्ती पेमेंट
                            </span>
                            <span className={`${segBase} bg-slate-100 text-slate-500 border-gray-300 !cursor-not-allowed`}>
                              <Clock className="w-3.5 h-3.5" />
                              मुदतपूर्व बंद
                            </span>
                            <span className={`${segBase} bg-slate-100 text-slate-500 border-gray-300 !cursor-not-allowed`}>
                              <RefreshCw className="w-3.5 h-3.5" />
                              ठेव नूतनीकरण
                            </span>
                          </div>
                        ) : !isMatured ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="h-8 px-3 rounded-sm bg-rose-600 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs">
                              <Clock className="w-3.5 h-3.5" />
                              मुदतपूर्व बंद व परतावा (Premature Close)
                            </span>
                            <span className="h-8 px-2.5 rounded-sm bg-white border border-amber-300 text-[#7C2418] font-mono font-bold text-xs inline-flex items-center gap-1">
                              लागू मुदतपूर्व दर:{' '}
                              <b>
                                {prematurePreview?.prematureRate ??
                                  prematureResolutionInfo?.prematureRate ??
                                  acc.interestRate}
                                % p.a.
                              </b>
                              {loadingPreview && <RefreshCw className="w-3 h-3 animate-spin ml-1" />}
                            </span>
                          </div>
                        ) : (
                          <div className="flex">
                            <label className={`${segBase} ${actionType === 'MaturityClose' ? segOn : segOff}`}>
                              <input
                                type="radio"
                                name="actionType"
                                value="MaturityClose"
                                checked={actionType === 'MaturityClose'}
                                onChange={(e) => {
                                  manualActionChoiceAccIdRef.current = acc.fdAccountID;
                                  setActionType(e.target.value);
                                  if (hasDirectLien && activeLoansData?.loans?.length) {
                                    setAdjustInLoan(true);
                                  }
                                }}
                                className="sr-only"
                              />
                              <CheckCircle className="w-3.5 h-3.5" />
                              <span>मुदतपूर्ती पेमेंट (Maturity Payout)</span>
                            </label>
                            <label className={`${segBase} ${actionType === 'Renewal' ? segOn : segOff}`}>
                              <input
                                type="radio"
                                name="actionType"
                                value="Renewal"
                                checked={actionType === 'Renewal'}
                                onChange={(e) => {
                                  manualActionChoiceAccIdRef.current = acc.fdAccountID;
                                  setActionType(e.target.value);
                                  setError('');
                                  if (!targetSchemeId && schemes.length > 0) {
                                    setTargetSchemeId(acc.fdSchemeID || schemes[0].fdSchemeID);
                                  }
                                }}
                                className="sr-only"
                              />
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>नूतनीकरण (FD Renewal)</span>
                            </label>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Date Validation Warnings */}
                    {acc && (isBeforeOpeningDate || isFutureDate || isBeforeLastAccrual || isBackdatedSavingsTransfer) && (
                      <div className="space-y-1 pt-1 border-t border-red-200 text-[11px] text-red-700 font-semibold">
                        {isBeforeOpeningDate && (
                          <p>⚠️ तारीख खाते उघडण्याच्या ({formatDateDisplay(acc.openingDate)}) आधीची असू शकत नाही.</p>
                        )}
                        {isFutureDate && <p>⚠️ भविष्यातील तारीख प्रतिबंधित आहे. कृपया आजची किंवा मागील तारीख निवडा.</p>}
                        {isBeforeLastAccrual && acc.lastInterestPostingDate && (
                          <p>
                            ⚠️ तारीख शेवटच्या व्याज तरतुदीच्या ({formatDateDisplay(acc.lastInterestPostingDate)}) आधीची असू शकत नाही.
                          </p>
                        )}
                        {isBackdatedSavingsTransfer && (
                          <p className="flex items-center gap-2">
                            <span>⚠️ बचत खात्यात वर्ग करताना आजचीच तारीख लागते.</span>
                            <button
                              type="button"
                              onClick={() => setClosureDate(todayStr)}
                              className="text-primary font-bold underline cursor-pointer"
                            >
                              आजची तारीख घ्या
                            </button>
                          </p>
                        )}
                      </div>
                    )}

                    {/* Premature RBI Slab Note */}
                    {acc && actionType === 'PrematureClose' && prematureResolutionInfo && (
                      <div className="px-2.5 py-1.5 rounded-sm bg-amber-50/90 border border-amber-200 text-[11px] text-amber-950 flex flex-wrap items-center justify-between gap-1.5">
                        <span>
                          📌 <b>RBI स्लॅब नियम:</b> {prematureResolutionInfo.resolutionNote}
                        </span>
                        <span className="font-mono font-bold text-[#7C2418] bg-white px-2 py-0.5 rounded border border-amber-200">
                          {prematureResolutionInfo.matchedSlabText}
                        </span>
                      </div>
                    )}

                    {/* Conditional Renewal Configuration Panel */}
                    {acc && actionType === 'Renewal' && (
                      <div className="p-3 bg-white rounded-sm border border-amber-300 border-l-4 border-l-primary space-y-2.5">
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                          <div className="md:col-span-6">
                            <label className={labelClass}>
                              नूतनीकरण प्रकार (Renewal Mode) <span className="text-rose-600">*</span>
                            </label>
                            <div className="flex">
                              <label className={`${segBase} ${renewalType === 'PrincipalPlusInterest' ? segOn : segOff}`}>
                                <input
                                  type="radio"
                                  name="renewalType"
                                  value="PrincipalPlusInterest"
                                  checked={renewalType === 'PrincipalPlusInterest'}
                                  onChange={(e) => setRenewalType(e.target.value)}
                                  className="sr-only"
                                />
                                मुद्दल + व्याज (Full Roll)
                              </label>
                              <label className={`${segBase} ${renewalType === 'PrincipalOnly' ? segOn : segOff}`}>
                                <input
                                  type="radio"
                                  name="renewalType"
                                  value="PrincipalOnly"
                                  checked={renewalType === 'PrincipalOnly'}
                                  onChange={(e) => setRenewalType(e.target.value)}
                                  className="sr-only"
                                />
                                फक्त मुद्दल (Principal Only)
                              </label>
                            </div>
                          </div>

                          <div className="md:col-span-6">
                            <label className={labelClass}>
                              नवीन योजना (New FD Scheme) <span className="text-rose-600">*</span>
                            </label>
                            <select
                              value={targetSchemeId}
                              onChange={(e) => handleTargetSchemeChange(parseInt(e.target.value, 10))}
                              className={`${ctrl} font-semibold cursor-pointer`}
                              required
                            >
                              {schemes.map((s) => (
                                <option key={s.fdSchemeID} value={s.fdSchemeID}>
                                  {s.schemeName} ({s.interestRate}%, {s.durationMonths}{' '}
                                  {s.durationType === 'Days' ? 'दिवस' : s.durationType === 'Years' ? 'वर्षे' : 'महिने'}
                                  {s.schemeDurationModel === 'Slab' ? ' - स्लॅब' : ''})
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Tenor, Interest Rate & Effective Date Row */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-12 gap-2.5 items-start">
                          <div className="md:col-span-5">
                            <label className={labelClass}>
                              नूतनीकरण कालावधी (Tenor) <span className="text-rose-600">*</span>
                            </label>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min="1"
                                max="3650"
                                value={renewalDurationValue}
                                onChange={(e) => setRenewalDurationValue(Math.max(1, parseInt(e.target.value, 10) || 1))}
                                className={`${ctrl} !w-20 font-bold text-center`}
                                required
                              />
                              <select
                                value={renewalDurationType}
                                onChange={(e) => setRenewalDurationType(e.target.value as 'Days' | 'Months' | 'Years')}
                                className={`${ctrl} flex-1 font-semibold cursor-pointer`}
                              >
                                <option value="Months">महिने (Months)</option>
                                <option value="Days">दिवस (Days)</option>
                                <option value="Years">वर्षे (Years)</option>
                              </select>
                              <span className="text-[10.5px] font-bold text-primary bg-primary/10 px-2 py-1.5 rounded-sm border border-primary/20 whitespace-nowrap">
                                ~{renewalSimulation?.totalDays || 0} दि.
                              </span>
                            </div>
                          </div>

                          <div className={isOverdue ? 'md:col-span-4' : 'md:col-span-7'}>
                            <label className={labelClass}>
                              नवीन ठेव व्याजदर (% p.a.) <span className="text-rose-600">*</span>
                            </label>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <div className="relative flex items-center">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0.01"
                                  max="30"
                                  value={renewalInterestRateInput}
                                  onChange={(e) => {
                                    setIsRenewalRateManuallyEdited(true);
                                    setRenewalInterestRateInput(e.target.value);
                                    setError('');
                                  }}
                                  placeholder="9.00"
                                  className={`${ctrl} !w-24 pr-6 font-bold font-mono text-center ${
                                    renewalSimulation?.isCustomInterestRate
                                      ? 'border-amber-500 bg-amber-50/70 text-amber-950'
                                      : ''
                                  }`}
                                  required
                                />
                                <span className="absolute right-2 text-[11px] font-bold text-gray-500 pointer-events-none">
                                  %
                                </span>
                              </div>
                              {renewalSimulation && (
                                <span className="text-[10.5px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-2 py-1 rounded-sm">
                                  Auto: <b className="font-mono text-slate-900">{renewalSimulation.schemeDefaultRate}%</b>
                                </span>
                              )}
                              {renewalSimulation?.isCustomInterestRate && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsRenewalRateManuallyEdited(false);
                                    if (renewalSimulation) {
                                      setRenewalInterestRateInput(String(Number(renewalSimulation.schemeDefaultRate || 0)));
                                    }
                                    setError('');
                                  }}
                                  className="text-[10.5px] font-bold text-primary hover:underline bg-primary/5 border border-primary/25 px-2 py-1 rounded-sm cursor-pointer"
                                  title="योजनेचा मूळ ऑटो दर परत लागू करा"
                                >
                                  ↺ ऑटो दर
                                </button>
                              )}
                            </div>
                          </div>

                          {isOverdue && (
                            <div className="md:col-span-3">
                              <label className={labelClass}>प्रभावी दिनांक (Effective)</label>
                              <select
                                value={renewalEffectiveFrom}
                                onChange={(e) => setRenewalEffectiveFrom(e.target.value as 'ClosureDate' | 'MaturityDate')}
                                className={`${ctrl} font-semibold cursor-pointer`}
                              >
                                <option value="ClosureDate">आजपासून (Closure Date)</option>
                                <option value="MaturityDate">मुदतपूर्तीपासून (Retro)</option>
                              </select>
                            </div>
                          )}
                        </div>

                        {/* Slab Validation Quick-Fix Alert */}
                        {renewalSimulation && !renewalSimulation.isSlabValid && (
                          <div className="p-2 bg-red-50 border border-red-300 rounded-sm text-[11px] text-red-900 space-y-1">
                            <div className="font-bold flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                              <span>
                                निवडलेला कालावधी ({renewalSimulation.totalDays} दिवस) या योजनेच्या कोणत्याही मंजूर स्लॅबमध्ये बसत नाही!
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[10.5px] text-red-800">मंजूर स्लॅब निवडा:</span>
                              {(renewalSimulation.targetScheme.slabs || [])
                                .filter((s) => s.isActive !== false)
                                .map((slab, sIdx) => (
                                  <button
                                    key={sIdx}
                                    type="button"
                                    onClick={() => {
                                      setRenewalDurationType('Days');
                                      setRenewalDurationValue(Number(slab.fromDays));
                                      setError('');
                                    }}
                                    className="px-2 py-0.5 bg-white hover:bg-red-100 text-red-900 border border-red-300 rounded-sm font-bold text-[10px] cursor-pointer"
                                  >
                                    {slab.fromDays}–{slab.toDays} दिवस ({slab.interestRate}%)
                                  </button>
                                ))}
                            </div>
                          </div>
                        )}

                        {/* Senior Citizen + Scheme Type & Active Tenor Slabs Summary */}
                        {renewalSimulation?.targetScheme && (
                          <div className="bg-slate-50 border border-slate-200 rounded-sm p-2 space-y-1.5 text-[10.5px]">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-slate-800">{renewalSimulation.targetScheme.schemeName}</span>
                                <span className="px-1.5 py-0.5 rounded-xs font-bold bg-white border border-slate-300 text-slate-700">
                                  {renewalSimulation.targetScheme.interestType === 'Cumulative'
                                    ? 'चक्रवाढ व्याज (Cumulative)'
                                    : renewalSimulation.targetScheme.interestType === 'MIS' ||
                                      renewalSimulation.targetScheme.interestType === 'Monthly Interest'
                                    ? 'मासिक व्याज (MIS)'
                                    : 'सरळ व्याज (Simple)'}
                                </span>
                                {renewalSimulation.isSenior && (
                                  <span className="px-1.5 py-0.5 rounded-xs font-bold bg-emerald-50 border border-emerald-300 text-emerald-900">
                                    👴 ज्येष्ठ नागरिक दर ({renewalSimulation.appliedRate}%) लागू
                                  </span>
                                )}
                              </div>
                              <span className="text-slate-600">
                                सामान्य: <b>{renewalSimulation.targetScheme.interestRate}%</b> • ज्येष्ठ:{' '}
                                <b className="text-emerald-700">
                                  {renewalSimulation.targetScheme.seniorCitizenInterestRate ||
                                    renewalSimulation.targetScheme.interestRate}
                                  %
                                </b>
                              </span>
                            </div>

                            {renewalSimulation.targetScheme.schemeDurationModel === 'Slab' &&
                              renewalSimulation.targetScheme.slabs &&
                              renewalSimulation.targetScheme.slabs.length > 0 && (
                                <div className="overflow-x-auto max-h-28 border border-slate-200 rounded-sm bg-white">
                                  <table className="w-full text-left text-[10px] border-collapse leading-tight">
                                    <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 font-bold">
                                      <tr>
                                        <th className="p-1 border-r border-amber-400/25">कालावधी (दिवस)</th>
                                        <th className="p-1 border-r border-amber-400/25 text-right">सामान्य (%)</th>
                                        <th className="p-1 border-r border-amber-400/25 text-right">ज्येष्ठ (%)</th>
                                        <th className="p-1 text-center">स्थिती</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {renewalSimulation.targetScheme.slabs
                                        .filter((s) => s.isActive !== false)
                                        .map((slab, idx) => {
                                          const isMatched = renewalSimulation.matchedSlab === slab;
                                          return (
                                            <tr
                                              key={idx}
                                              className={`border-b border-slate-100 last:border-0 ${
                                                isMatched ? 'bg-emerald-100/70 font-bold text-emerald-950' : 'text-slate-700'
                                              }`}
                                            >
                                              <td className="p-1 border-r border-slate-200">
                                                {slab.fromDays} ते {slab.toDays} दि.
                                              </td>
                                              <td className="p-1 border-r border-slate-200 text-right font-mono">
                                                {slab.interestRate}%
                                              </td>
                                              <td className="p-1 border-r border-slate-200 text-right font-mono text-emerald-700">
                                                {slab.seniorCitizenRate}%
                                              </td>
                                              <td className="p-1 text-center">
                                                {isMatched ? (
                                                  <span className="bg-emerald-700 text-white text-[9px] px-1.5 py-0.2 rounded font-black">
                                                    ✓ लागू
                                                  </span>
                                                ) : (
                                                  '-'
                                                )}
                                              </td>
                                            </tr>
                                          );
                                        })}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                          </div>
                        )}

                        {/* पावती क्रमांक धोरण (Receipt Numbering Policy) */}
                        <div className="space-y-1.5">
                          <label className={labelClass}>पावती क्रमांक धोरण (Receipt No Policy)</label>
                          {sansthaPolicyError && (
                            <div className="px-2.5 py-1 bg-rose-50 border border-rose-300 rounded-sm text-[10.5px] font-bold text-rose-800">
                              ⚠️ {sansthaPolicyError}
                            </div>
                          )}
                          {sansthaRenewalPolicy === 'HYBRID_CHOICE' || allowManualRenewalReceipt ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(sansthaRenewalPolicy === 'NEW_RECEIPT' || sansthaRenewalPolicy === 'HYBRID_CHOICE') && (
                                <button
                                  type="button"
                                  onClick={() => setReceiptNoMode('NEW_RECEIPT')}
                                  className={`px-2.5 py-1 rounded-sm text-[11px] font-bold border cursor-pointer ${
                                    receiptNoMode === 'NEW_RECEIPT'
                                      ? 'bg-primary text-white border-primary'
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  नवीन CBS पावती क्र.
                                </button>
                              )}
                              {(sansthaRenewalPolicy === 'RETAIN_ORIGINAL' || sansthaRenewalPolicy === 'HYBRID_CHOICE') && (
                                <button
                                  type="button"
                                  onClick={() => setReceiptNoMode('RETAIN_ORIGINAL')}
                                  className={`px-2.5 py-1 rounded-sm text-[11px] font-bold border cursor-pointer ${
                                    receiptNoMode === 'RETAIN_ORIGINAL'
                                      ? 'bg-amber-600 text-white border-amber-700'
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  मूळ क्र. कायम ({acc.receiptNo || acc.legacyAccountNumber || acc.accountNo})
                                </button>
                              )}
                              {(sansthaRenewalPolicy === 'NEXT_LEGACY' || sansthaRenewalPolicy === 'HYBRID_CHOICE') && (
                                <button
                                  type="button"
                                  onClick={() => setReceiptNoMode('NEXT_LEGACY')}
                                  className={`px-2.5 py-1 rounded-sm text-[11px] font-bold border cursor-pointer ${
                                    receiptNoMode === 'NEXT_LEGACY'
                                      ? 'bg-emerald-600 text-white border-emerald-700'
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  पुढील जुना FD क्र.{nextLegacyPreview ? ` (${nextLegacyPreview})` : ''}
                                </button>
                              )}
                              {allowManualRenewalReceipt && (
                                <button
                                  type="button"
                                  onClick={() => setReceiptNoMode('CUSTOM')}
                                  className={`px-2.5 py-1 rounded-sm text-[11px] font-bold border cursor-pointer ${
                                    receiptNoMode === 'CUSTOM'
                                      ? 'bg-[#B44814] text-white border-[#7C2418]'
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  कस्टम / प्री-प्रिंटेड क्र.
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-sm text-[11px] font-bold text-slate-800">
                              {sansthaRenewalPolicy === 'RETAIN_ORIGINAL'
                                ? `📌 मूळ पावती क्र. "${acc.receiptNo || acc.legacyAccountNumber || acc.accountNo}" कायम राहील (नूतनीकरण सायकल #${(acc.renewalCycleNo || 0) + 1})`
                                : sansthaRenewalPolicy === 'NEXT_LEGACY'
                                ? `🔢 पुढील जुना FD क्रमांक आपोआप तयार होईल${nextLegacyPreview ? `: ${nextLegacyPreview}` : ''} (संस्था धोरणानुसार)`
                                : '🆕 नवीन १४-अंकी CBS पावती क्रमांक आपोआप तयार होईल (संस्था धोरणानुसार)'}
                            </div>
                          )}

                          {receiptNoMode === 'CUSTOM' && allowManualRenewalReceipt && (
                            <input
                              type="text"
                              value={customReceiptNo}
                              onChange={(e) => setCustomReceiptNo(e.target.value)}
                              placeholder="नवीन प्री-प्रिंटेड पावती क्रमांक टाका (उदा. 895)..."
                              className={`${ctrl} font-mono font-bold`}
                            />
                          )}
                        </div>

                        {/* Live Renewal Maturity Preview Strip */}
                        {renewalSimulation && (
                          <div className="bg-gradient-to-r from-[#FDF2EE] via-[#FFFBF7] to-emerald-50 border border-amber-300 rounded-sm p-2.5 space-y-1.5">
                            <div className="flex items-center justify-between border-b border-amber-200/80 pb-1 font-bold text-[#4A1410] text-[11px]">
                              <span className="flex items-center gap-1.5">
                                <Scale className="w-3.5 h-3.5 text-[#9A3412]" />
                                📊 नूतनीकरण मुदतपूर्ती अंदाजपत्रक (Live Renewal Preview)
                              </span>
                              <span className="text-[10px] bg-amber-200/80 text-[#5A1A14] px-2 py-0.5 rounded-xs font-black">
                                लागू दर: {renewalSimulation.appliedRate}%
                              </span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[10.5px]">
                              <div className="bg-white p-1.5 rounded-sm border border-amber-100">
                                <span className="text-gray-500 block text-[9.5px]">नवीन ठेव मुद्दल:</span>
                                <strong className="text-slate-900 font-mono text-xs">
                                  ₹{fmt(renewalSimulation.newDepositAmount)}
                                </strong>
                              </div>
                              <div className="bg-white p-1.5 rounded-sm border border-amber-100">
                                <span className="text-gray-500 block text-[9.5px]">सुरुवात → नवीन मुदतपूर्ती:</span>
                                <strong className="text-amber-900 font-mono text-[11px]">
                                  {formatDateDisplay(renewalSimulation.effectiveStartDateStr)} →{' '}
                                  {renewalSimulation.simMaturityDateStr}
                                </strong>
                              </div>
                              <div className="bg-white p-1.5 rounded-sm border border-amber-100">
                                <span className="text-gray-500 block text-[9.5px]">नवीन मुदतपूर्ती रक्कम:</span>
                                <strong className="text-emerald-700 font-mono text-xs font-black">
                                  ₹{fmt(renewalSimulation.simMaturityAmount)}
                                </strong>
                              </div>
                              {renewalSimulation.estimatedInterest > 0 && (
                                <div className="bg-white p-1.5 rounded-sm border border-amber-100">
                                  <span className="text-gray-500 block text-[9.5px]">अपेक्षित एकूण व्याज:</span>
                                  <strong className="text-primary font-mono text-xs">
                                    ₹{fmt(renewalSimulation.estimatedInterest)}
                                  </strong>
                                </div>
                              )}
                              {renewalSimulation.monthlyPayout > 0 && (
                                <div className="bg-white p-1.5 rounded-sm border border-amber-100">
                                  <span className="text-gray-500 block text-[9.5px]">मासिक व्याज परतावा:</span>
                                  <strong className="text-[#9A3412] font-mono text-xs">
                                    ₹{fmt(renewalSimulation.monthlyPayout)} / महिना
                                  </strong>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* STEP 4: LoanCollectionMaster-Style 6-Box Amount & Settlement Allocation Panel */}
                  {(() => {
                    const allocSplit = acc
                      ? resolveInterestAccountingSplit(acc, interestPayable, actionType === 'PrematureClose')
                      : null;
                    const clearedCap = allocSplit?.clearedCapitalized ?? 0;
                    const payablePortion = allocSplit?.payablePortion ?? 0;
                    const expensePortion = allocSplit?.expensePortion ?? 0;
                    const ledgersPreview = getSchemeLedgers();
                    const isPeriodic =
                      ledgersPreview?.scheme?.interestType === 'MIS' ||
                      ledgersPreview?.scheme?.interestType === 'Monthly Interest';
                    const remainingAfterCap = Math.max(0, Number((interestPayable - clearedCap).toFixed(2)));
                    const activePremRev =
                      actionType === 'PrematureClose'
                        ? enablePrematureReversal && prematureReversalInput !== ''
                          ? Math.max(0, parseFloat(prematureReversalInput) || 0)
                          : clawback
                        : 0;
                    const combinedDeductions = Number(((actionType === 'PrematureClose' ? clawback : 0) + totalManualDeductions).toFixed(2));
                    const boxTotalAmount = !acc
                      ? 0
                      : actionType === 'PrematureClose'
                      ? netPayout
                      : Math.max(0, Number((principal + interestPayable + effOverdue - totalManualDeductions).toFixed(2)));
                    const hasAnyCustomEdit =
                      isManualOverride ||
                      customAccruedInterest !== '' ||
                      customPrematureInterest !== '' ||
                      customOverdueInterest !== '' ||
                      postedIntrDebitInput !== '' ||
                      expenseIntrDebitInput !== '' ||
                      enablePrematureReversal ||
                      prematureReversalInput !== '' ||
                      Boolean(postedIntrLedgerId) ||
                      Boolean(expenseIntrLedgerId) ||
                      Boolean(reversalCreditLedgerId) ||
                      deductionRows.length > 0;
                    const isOverdueDisabled =
                      !acc ||
                      isPassingMode ||
                      actionType === 'PrematureClose' ||
                      (actionType === 'Renewal' && renewalEffectiveFrom === 'MaturityDate');

                    return (
                      <div className="bg-amber-50/40 border border-amber-200/80 rounded-sm p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-amber-200/70">
                          <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                            <Coins className="w-3.5 h-3.5 text-primary" />
                            <span>४. रक्कम व परतावा विभागणी (Amount &amp; Settlement Allocation)</span>
                          </span>

                          {acc && !isPassingMode && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {allocSplit && allocSplit.unbackedLegacyMemo > 0 && !isPeriodic && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const rem = remainingAfterCap;
                                    const targetLegacyTotal = allocSplit.effectiveProvision + allocSplit.unbackedLegacyMemo;
                                    const fillPosted = rem > 0 ? Math.min(rem, targetLegacyTotal) : targetLegacyTotal;
                                    const fillExpense = Math.max(0, Number((rem - fillPosted).toFixed(2)));
                                    setPostedIntrDebitInput(fillPosted.toFixed(2));
                                    setExpenseIntrDebitInput(fillExpense.toFixed(2));
                                    if (actionType === 'PrematureClose' && rem === 0 && fillPosted > 0) {
                                      setEnablePrematureReversal(true);
                                      setPrematureReversalInput(fillPosted.toFixed(2));
                                    }
                                  }}
                                  className="px-2 py-0.5 text-[10px] font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-sm cursor-pointer"
                                  title="जुने पोस्ट केलेले व्याज (POSTING_INTR) वापरा"
                                >
                                  जुने पोस्ट केलेले व्याज ₹{fmt(allocSplit.unbackedLegacyMemo)} वापरा
                                </button>
                              )}

                              {hasAnyCustomEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleResetManualOverride()}
                                  className="px-2 py-0.5 text-[10.5px] font-bold bg-amber-100/80 text-[#5A1A14] hover:bg-amber-200/90 border border-amber-300 rounded-sm transition-colors flex items-center gap-1 cursor-pointer"
                                  title="सर्व रकमा मूळ ऑटो गणनेवर पूर्ववत करा"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>मूळ ऑटो गणना</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* 6-Box Horizontal Pastel Allocation Grid (Identical to LoanCollectionMaster) */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5 items-end">
                          {/* Box 1: Total Net Payable / New FD Deposit */}
                          <div className="p-1.5 rounded-sm bg-amber-50/90 border border-amber-200">
                            <div className="flex items-center justify-between mb-0.5 gap-1">
                              <label className="block text-[11px] font-bold text-[#4A1410] truncate">
                                {isFullRoll
                                  ? 'नवीन ठेव (Total ₹)'
                                  : actionType === 'Renewal'
                                  ? 'एकूण रक्कम (Total ₹)'
                                  : 'अंतिम देय (Total ₹)'}{' '}
                                <span className="text-rose-600">*</span>
                              </label>
                              {totalManualDeductions > 0 && (
                                <span className="text-[9px] font-mono font-bold text-purple-800 whitespace-nowrap">
                                  -कपात ₹{totalManualDeductions.toLocaleString('en-IN')}
                                </span>
                              )}
                            </div>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={!acc ? '' : totalBoxDraft !== null ? totalBoxDraft : boxTotalAmount}
                              onFocus={() => {
                                if (acc) setTotalBoxDraft(String(boxTotalAmount));
                              }}
                              onBlur={() => setTotalBoxDraft(null)}
                              onChange={(e) => {
                                if (!acc) return;
                                const rawStr = e.target.value;
                                setTotalBoxDraft(rawStr);
                                const targetTot = Math.max(0, parseFloat(rawStr) || 0);
                                let newInt = 0;
                                if (actionType === 'PrematureClose' && isPeriodic) {
                                  const misPaid = Number(prematurePreview?.alreadyAccruedInterest ?? 0);
                                  const misAlready = misPaid + clearedCap;
                                  newInt = Math.max(
                                    0,
                                    Number((targetTot - principal + misAlready + totalManualDeductions).toFixed(2))
                                  );
                                } else {
                                  newInt = Math.max(
                                    0,
                                    Number((targetTot - principal - effOverdue + totalManualDeductions).toFixed(2))
                                  );
                                }
                                setIsManualOverride(true);
                                if (!manualOverrideReason.trim()) setManualOverrideReason('थेट सेटलमेंट संपादन');
                                setCustomAccruedInterest(newInt.toFixed(2));
                                setCustomPrematureInterest(newInt.toFixed(2));
                                setPostedIntrDebitInput('');
                                setExpenseIntrDebitInput('');
                                setPrematureReversalInput('');
                                setEnablePrematureReversal(false);
                              }}
                              disabled={!acc || isPassingMode}
                              placeholder="0.00"
                              className={`w-full border border-amber-400 px-2 py-1 rounded-sm font-mono font-bold text-xs text-right h-[30px] focus:outline-none focus:ring-1 focus:ring-[#B44814] ${
                                !acc || isPassingMode ? 'bg-slate-100 text-gray-600 cursor-not-allowed' : 'bg-white text-[#4A1410]'
                              }`}
                            />
                          </div>

                          {/* Box 2: FD Principal (Read-only) */}
                          <div className="p-1.5 rounded-sm bg-orange-50/70 border border-amber-200">
                            <div className="flex items-center justify-between mb-0.5 gap-1">
                              <label className="text-[11px] font-bold text-[#4A1410] truncate">मुद्दल (Principal ₹)</label>
                              {clearedCap > 0 && (
                                <span
                                  className="text-[9px] font-mono font-bold text-orange-700 whitespace-nowrap"
                                  title="व्याजवर व्याज (On Interest) कॅपिटलाइझ्ड रक्कम"
                                >
                                  +कॅप ₹{clearedCap.toLocaleString('en-IN')}
                                </span>
                              )}
                            </div>
                            <input
                              type="number"
                              value={acc ? principal : 0}
                              readOnly
                              tabIndex={-1}
                              placeholder="0.00"
                              className={`${inputClass} h-[30px] text-right font-mono font-bold border-amber-300 text-[#4A1410] bg-slate-50/90 cursor-default`}
                            />
                          </div>

                          {/* Box 3: Posted Interest (पोस्ट केलेले व्याज) */}
                          <div className="p-1.5 rounded-sm bg-emerald-50/70 border border-emerald-200">
                            <div className="flex items-center justify-between mb-0.5 gap-1">
                              <label className="text-[11px] font-bold text-emerald-900 truncate" title="आधी पोस्ट केलेले देणे व्याज (POSTING_INTR)">
                                पोस्ट केलेले व्याज
                              </label>
                              {allocSplit && allocSplit.totalPostedAvailable > 0 && (
                                <span
                                  className="text-[9.5px] font-mono font-bold text-emerald-700 whitespace-nowrap"
                                  title="उपलब्ध पोस्ट केलेले व्याज"
                                >
                                  ₹{allocSplit.totalPostedAvailable.toLocaleString('en-IN')}
                                </span>
                              )}
                            </div>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={
                                !acc
                                  ? 0
                                  : postedIntrDebitInput !== ''
                                  ? postedIntrDebitInput
                                  : Number(payablePortion.toFixed(2))
                              }
                              onChange={(e) => {
                                if (!acc) return;
                                const v = e.target.value;
                                setTotalBoxDraft(null);
                                setPostedIntrDebitInput(v);
                                if (!isPeriodic) {
                                  const num = Math.max(0, parseFloat(v) || 0);
                                  if (actionType !== 'PrematureClose') {
                                    if (num <= remainingAfterCap) {
                                      const autoExp = Math.max(0, Number((remainingAfterCap - num).toFixed(2)));
                                      setExpenseIntrDebitInput(autoExp.toFixed(2));
                                    } else {
                                      setExpenseIntrDebitInput('0');
                                      const raisedInt = Number((clearedCap + num).toFixed(2));
                                      setIsManualOverride(true);
                                      if (!manualOverrideReason.trim()) setManualOverrideReason('थेट सेटलमेंट संपादन');
                                      setCustomAccruedInterest(raisedInt.toFixed(2));
                                      setCustomPrematureInterest(raisedInt.toFixed(2));
                                    }
                                  } else {
                                    const targetTotalDr = Number((interestPayable + activePremRev - clearedCap).toFixed(2));
                                    if (num <= targetTotalDr) {
                                      const autoExp = Math.max(0, Number((targetTotalDr - num).toFixed(2)));
                                      setExpenseIntrDebitInput(autoExp.toFixed(2));
                                    } else {
                                      setExpenseIntrDebitInput('0');
                                      const extraRev = Math.max(0, Number((clearedCap + num - interestPayable).toFixed(2)));
                                      setEnablePrematureReversal(extraRev > 0);
                                      setPrematureReversalInput(extraRev > 0 ? extraRev.toFixed(2) : '');
                                    }
                                  }
                                }
                              }}
                              disabled={!acc || isPassingMode}
                              placeholder="0.00"
                              className={`${inputClass} h-[30px] text-right font-mono font-bold border-emerald-300 text-emerald-950 bg-white focus:border-emerald-600 disabled:bg-slate-100`}
                            />
                          </div>

                          {/* Box 4: Current Period Interest Expense (चालू व्याज खर्च) */}
                          <div className="p-1.5 rounded-sm bg-amber-50/80 border border-amber-200">
                            <div className="flex items-center justify-between mb-0.5 gap-1">
                              <label className="text-[11px] font-bold text-amber-950 truncate" title="चालू कालावधीचा व्याज खर्च (नफा-तोटा)">
                                चालू व्याज खर्च
                              </label>
                              <div className="flex items-center gap-1 shrink-0">
                                {(customAccruedInterest !== '' ||
                                  customPrematureInterest !== '' ||
                                  expenseIntrDebitInput !== '') &&
                                  acc &&
                                  !isPassingMode && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setTotalBoxDraft(null);
                                        setCustomAccruedInterest('');
                                        setCustomPrematureInterest('');
                                        setPostedIntrDebitInput('');
                                        setExpenseIntrDebitInput('');
                                        setPrematureReversalInput('');
                                        setEnablePrematureReversal(false);
                                        if (customOverdueInterest === '') {
                                          setIsManualOverride(false);
                                          setManualOverrideReason('');
                                        }
                                      }}
                                      className="px-1 py-0.2 text-[9px] font-bold bg-amber-200/90 hover:bg-amber-300 text-amber-950 rounded-xs border border-amber-400 cursor-pointer"
                                      title="सिस्टीमने मोजलेले व्याज पुन्हा लागू करा"
                                    >
                                      Auto
                                    </button>
                                  )}
                                {acc && elapsedDaysInfo && elapsedDaysInfo.elapsedDays > 0 && (
                                  <span className="text-[9.5px] font-mono font-semibold text-amber-800 whitespace-nowrap">
                                    {elapsedDaysInfo.elapsedDays} दि.
                                  </span>
                                )}
                              </div>
                            </div>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={
                                !acc
                                  ? 0
                                  : expenseIntrDebitInput !== ''
                                  ? expenseIntrDebitInput
                                  : Number(expensePortion.toFixed(2))
                              }
                              onChange={(e) => {
                                if (!acc) return;
                                const v = e.target.value;
                                setTotalBoxDraft(null);
                                setExpenseIntrDebitInput(v);
                                if (!isPeriodic) {
                                  const num = Math.max(0, parseFloat(v) || 0);
                                  const fixedPosted =
                                    postedIntrDebitInput !== ''
                                      ? Math.max(0, parseFloat(postedIntrDebitInput) || 0)
                                      : payablePortion;
                                  const updatedInt = Math.max(
                                    0,
                                    Number(
                                      (
                                        clearedCap +
                                        fixedPosted +
                                        num -
                                        (actionType === 'PrematureClose' ? activePremRev : 0)
                                      ).toFixed(2)
                                    )
                                  );
                                  setIsManualOverride(true);
                                  if (!manualOverrideReason.trim()) setManualOverrideReason('थेट सेटलमेंट संपादन');
                                  setPostedIntrDebitInput(fixedPosted.toFixed(2));
                                  setCustomAccruedInterest(updatedInt.toFixed(2));
                                  setCustomPrematureInterest(updatedInt.toFixed(2));
                                }
                              }}
                              disabled={!acc || isPassingMode}
                              placeholder="0.00"
                              className={`${inputClass} h-[30px] text-right font-mono font-bold border-amber-300 text-amber-950 bg-white focus:border-amber-600 disabled:bg-slate-100`}
                            />
                          </div>

                          {/* Box 5: Overdue / Post-Maturity Extra Interest */}
                          <div className="p-1.5 rounded-sm bg-rose-50/70 border border-rose-200">
                            <div className="flex items-center justify-between mb-0.5 gap-1">
                              <label className="text-[11px] font-bold text-rose-900 truncate">ओव्हरड्यू व्याज</label>
                              <div className="flex items-center gap-1 shrink-0">
                                {customOverdueInterest !== '' && acc && !isPassingMode && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCustomOverdueInterest('');
                                      if (customAccruedInterest === '' && customPrematureInterest === '') {
                                        setIsManualOverride(false);
                                        setManualOverrideReason('');
                                      }
                                    }}
                                    className="px-1 py-0.2 text-[9px] font-bold bg-rose-100 hover:bg-rose-200 text-rose-900 rounded-xs border border-rose-300 cursor-pointer"
                                    title="मूळ ओव्हरड्यू व्याज लागू करा"
                                  >
                                    Auto
                                  </button>
                                )}
                                {acc && isOverdue && overdueDays > 0 && (
                                  <span className="text-[9px] font-mono font-semibold text-rose-800 whitespace-nowrap">
                                    +{overdueDays} दि.
                                  </span>
                                )}
                              </div>
                            </div>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={
                                isOverdueDisabled
                                  ? 0
                                  : customOverdueInterest !== ''
                                  ? customOverdueInterest
                                  : Number(effOverdue.toFixed(2))
                              }
                              onChange={(e) => {
                                if (isOverdueDisabled) return;
                                const val = e.target.value;
                                setTotalBoxDraft(null);
                                setIsManualOverride(true);
                                if (!manualOverrideReason.trim()) setManualOverrideReason('थेट सेटलमेंट संपादन');
                                setCustomOverdueInterest(val);
                              }}
                              disabled={isOverdueDisabled}
                              placeholder="0.00"
                              className={`${inputClass} h-[30px] text-right font-mono font-semibold border-rose-300 text-rose-950 bg-white focus:border-rose-500 disabled:bg-slate-100 disabled:text-slate-500`}
                            />
                          </div>

                          {/* Box 6: Reversal / Deductions (कपात / वजावट ₹) */}
                          <div className="p-1.5 rounded-sm bg-purple-50/70 border border-purple-200">
                            <div className="flex items-center justify-between mb-0.5 gap-1">
                              <label className="block text-[11px] font-bold text-purple-950 truncate">
                                कपात / वजावट (₹)
                              </label>
                              {actionType === 'PrematureClose' && clawback > 0 && (
                                <span className="text-[9px] font-mono font-bold text-purple-800 whitespace-nowrap" title="जादा तरतूद व्याज रिव्हर्सल">
                                  रिव्ह.
                                </span>
                              )}
                            </div>
                            {acc && actionType === 'PrematureClose' && deductionRows.length === 0 ? (
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={
                                  enablePrematureReversal
                                    ? prematureReversalInput
                                    : Number(clawback.toFixed(2))
                                }
                                onChange={(e) => {
                                  const v = e.target.value;
                                  setTotalBoxDraft(null);
                                  setEnablePrematureReversal(true);
                                  if (!isPeriodic) {
                                    const fixedPosted =
                                      postedIntrDebitInput !== ''
                                        ? Math.max(0, parseFloat(postedIntrDebitInput) || 0)
                                        : payablePortion;
                                    const fixedExp =
                                      expenseIntrDebitInput !== ''
                                        ? Math.max(0, parseFloat(expenseIntrDebitInput) || 0)
                                        : expensePortion;
                                    const maxAllowedRev = Math.max(
                                      0,
                                      Number((clearedCap + fixedPosted + fixedExp).toFixed(2))
                                    );
                                    const rawNum = Math.max(0, parseFloat(v) || 0);
                                    const clampedRev =
                                      maxAllowedRev > 0 && rawNum > maxAllowedRev ? maxAllowedRev : rawNum;
                                    setPrematureReversalInput(
                                      v === ''
                                        ? ''
                                        : rawNum > maxAllowedRev && maxAllowedRev > 0
                                        ? maxAllowedRev.toFixed(2)
                                        : v
                                    );
                                    const updatedPremInt = Math.max(
                                      0,
                                      Number((clearedCap + fixedPosted + fixedExp - clampedRev).toFixed(2))
                                    );
                                    setIsManualOverride(true);
                                    if (!manualOverrideReason.trim()) setManualOverrideReason('थेट सेटलमेंट संपादन');
                                    setPostedIntrDebitInput(fixedPosted.toFixed(2));
                                    setExpenseIntrDebitInput(fixedExp.toFixed(2));
                                    setCustomPrematureInterest(updatedPremInt.toFixed(2));
                                    setCustomAccruedInterest(updatedPremInt.toFixed(2));
                                  } else {
                                    setPrematureReversalInput(v);
                                  }
                                }}
                                disabled={isPassingMode}
                                placeholder="0.00"
                                className={`${inputClass} h-[30px] text-right font-mono font-semibold border-purple-300 text-purple-950 bg-white focus:border-purple-500 disabled:bg-slate-100`}
                              />
                            ) : (
                              <input
                                type="number"
                                value={acc ? combinedDeductions : 0}
                                readOnly
                                onClick={() => {
                                  if (acc && !isPassingMode && deductionRows.length === 0) {
                                    addDeductionRow();
                                  }
                                }}
                                placeholder="0.00"
                                title={
                                  acc && !isPassingMode && deductionRows.length === 0
                                    ? 'इतर कपात / टीडीएस / शुल्क जोडण्यासाठी क्लिक करा'
                                    : 'एकूण कपात व रिव्हर्सल रक्कम'
                                }
                                className={`${inputClass} h-[30px] text-right font-mono font-semibold border-purple-300 text-purple-950 ${
                                  acc && !isPassingMode && deductionRows.length === 0
                                    ? 'bg-white cursor-pointer hover:border-purple-400'
                                    : 'bg-slate-50/90 cursor-default'
                                }`}
                              />
                            )}
                          </div>
                        </div>

                        {/* Compact Optional Toggles Row: Other Deduction Ledgers, Custom GL Toggle & Special Interest Override */}
                        <div className="pt-2 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-3">
                            {!isPassingMode && (
                              <button
                                type="button"
                                onClick={addDeductionRow}
                                disabled={!acc}
                                className={`font-bold flex items-center gap-1 ${
                                  acc
                                    ? 'text-primary hover:underline cursor-pointer'
                                    : 'text-slate-400 cursor-not-allowed'
                                }`}
                              >
                                <PlusCircle className="w-3.5 h-3.5" />
                                <span>इतर कपात / शुल्क खाते जोडा</span>
                              </button>
                            )}
                            {deductionRows.length > 0 && (
                              <span className="px-1.5 py-0.2 rounded-sm bg-purple-100 text-purple-900 border border-purple-200 font-mono text-[10px] font-bold">
                                {deductionRows.length} कपात खाते (₹{fmt(totalManualDeductions)})
                              </span>
                            )}
                            {acc && !isPassingMode && (
                              <button
                                type="button"
                                onClick={() => setShowCustomLedgerPickers((prev) => !prev)}
                                className={`text-[10.5px] font-semibold flex items-center gap-1 cursor-pointer ${
                                  showCustomLedgerPickers ||
                                  postedIntrLedgerId ||
                                  expenseIntrLedgerId ||
                                  reversalCreditLedgerId
                                    ? 'text-primary font-bold underline'
                                    : 'text-slate-600 hover:text-primary'
                                }`}
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>{showCustomLedgerPickers ? 'व्याज लेजर निवड लपवा' : 'व्याज लेजर खाते बदला'}</span>
                              </button>
                            )}
                          </div>

                          <label className="flex items-center gap-1.5 cursor-pointer select-none font-semibold text-amber-900">
                            <input
                              type="checkbox"
                              checked={isManualOverride}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setIsManualOverride(checked);
                                if (checked && !manualOverrideReason.trim()) {
                                  setManualOverrideReason('थेट सेटलमेंट संपादन');
                                }
                                if (!checked) {
                                  handleResetManualOverride();
                                }
                              }}
                              disabled={!acc || isPassingMode}
                              className="w-3.5 h-3.5 rounded-sm accent-primary cursor-pointer disabled:cursor-not-allowed"
                            />
                            <Award className="w-3.5 h-3.5 text-amber-700" />
                            <span>विशेष व्याज तडजोड / सूट-वाढ सवलत</span>
                          </label>
                        </div>

                        {/* Expandable Dynamic Deduction Ledger Rows (TDS / Penalty / Service Fee) */}
                        {showDeductionsPanel && deductionRows.length > 0 && (
                          <div className="p-2.5 bg-white border border-purple-200 rounded-sm space-y-2">
                            <div className="flex items-center justify-between text-[10.5px] font-bold text-purple-950 border-b border-purple-100 pb-1">
                              <span>इतर कपात / शुल्क लेजर तपशील (जमा - Cr)</span>
                              <span className="font-mono">एकूण कपात: ₹{fmt(totalManualDeductions)}</span>
                            </div>
                            {deductionRows.map((dRow, dIdx) => (
                              <div key={dIdx} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                                <div className="md:col-span-6">
                                  <SearchableSelect
                                    options={settlementLedgerOptions}
                                    value={dRow.ledgerID ? String(dRow.ledgerID) : ''}
                                    onChange={(e) =>
                                      updateDeductionRow(dIdx, {
                                        ledgerID: e.target.value ? Number(e.target.value) : ''
                                      })
                                    }
                                    placeholder="कपात / शुल्क लेजर निवडा (उदा. TDS, सेवा शुल्क)..."
                                    searchPlaceholder="लेजर नाव किंवा कोड शोधा..."
                                    className="w-full h-8 border border-gray-300 px-2 py-1 rounded-sm flex justify-between items-center bg-white text-[11px] font-medium text-gray-800 cursor-pointer"
                                  />
                                </div>
                                <div className="md:col-span-3">
                                  <input
                                    type="text"
                                    value={dRow.remarks || ''}
                                    onChange={(e) => updateDeductionRow(dIdx, { remarks: e.target.value })}
                                    placeholder="शेरा (ऐच्छिक, उदा. TDS)"
                                    disabled={isPassingMode}
                                    className={`${ctrl} text-[11px]`}
                                  />
                                </div>
                                <div className="md:col-span-3 flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={dRow.amount}
                                    onChange={(e) => {
                                      setTotalBoxDraft(null);
                                      updateDeductionRow(dIdx, { amount: e.target.value });
                                    }}
                                    placeholder="रक्कम ₹"
                                    disabled={isPassingMode}
                                    className={`${ctrl} text-right font-mono font-bold border-purple-300 text-purple-950`}
                                  />
                                  {!isPassingMode && (
                                    <button
                                      type="button"
                                      onClick={() => removeDeductionRow(dIdx)}
                                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-sm border border-rose-200 cursor-pointer shrink-0"
                                      title="कपात ओळ काढा"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Optional Custom Interest GL Ledger Pickers (Hidden unless operator clicks 'व्याज लेजर खाते बदला') */}
                        {acc && showCustomLedgerPickers && (
                          <div className="p-2.5 bg-white border border-gray-200 rounded-sm grid grid-cols-1 md:grid-cols-3 gap-2 text-[10.5px]">
                            <div>
                              <label className="block font-bold text-emerald-900 mb-0.5">पोस्ट केलेले व्याज लेजर (Dr)</label>
                              <SearchableSelect
                                options={[
                                  {
                                    value: '',
                                    label: `डीफॉल्ट: ${ledgersPreview?.defaultInterestPayable || 'देणे व्याज खाते'}`
                                  },
                                  ...settlementLedgerOptions
                                ]}
                                value={postedIntrLedgerId ? String(postedIntrLedgerId) : ''}
                                onChange={(e) => setPostedIntrLedgerId(e.target.value ? Number(e.target.value) : '')}
                                placeholder="पोस्ट केलेले व्याज लेजर निवडा..."
                                searchPlaceholder="लेजर शोधा..."
                                className="w-full border border-gray-300 px-2 py-1 rounded-sm flex justify-between items-center bg-white text-[10.5px] font-medium text-gray-700 cursor-pointer"
                              />
                            </div>
                            <div>
                              <label className="block font-bold text-amber-950 mb-0.5">चालू व्याज खर्च लेजर (Dr)</label>
                              <SearchableSelect
                                options={[
                                  {
                                    value: '',
                                    label: `डीफॉल्ट: ${ledgersPreview?.defaultInterestExpense || 'व्याज खर्च खाते'}`
                                  },
                                  ...settlementLedgerOptions
                                ]}
                                value={expenseIntrLedgerId ? String(expenseIntrLedgerId) : ''}
                                onChange={(e) => setExpenseIntrLedgerId(e.target.value ? Number(e.target.value) : '')}
                                placeholder="व्याज खर्च लेजर निवडा..."
                                searchPlaceholder="लेजर शोधा..."
                                className="w-full border border-gray-300 px-2 py-1 rounded-sm flex justify-between items-center bg-white text-[10.5px] font-medium text-gray-700 cursor-pointer"
                              />
                            </div>
                            {actionType === 'PrematureClose' && (
                              <div>
                                <label className="block font-bold text-purple-950 mb-0.5">मुदतपूर्व रिव्हर्सल लेजर (Cr)</label>
                                <SearchableSelect
                                  options={[
                                    {
                                      value: '',
                                      label: `डीफॉल्ट: ${ledgersPreview?.defaultPrematurePenalty || 'व्याज खर्च परत खाते'}`
                                    },
                                    ...settlementLedgerOptions
                                  ]}
                                  value={reversalCreditLedgerId ? String(reversalCreditLedgerId) : ''}
                                  onChange={(e) => setReversalCreditLedgerId(e.target.value ? Number(e.target.value) : '')}
                                  placeholder="रिव्हर्सल जमा लेजर निवडा..."
                                  searchPlaceholder="लेजर शोधा..."
                                  className="w-full border border-gray-300 px-2 py-1 rounded-sm flex justify-between items-center bg-white text-[10.5px] font-medium text-gray-700 cursor-pointer"
                                />
                              </div>
                            )}
                          </div>
                        )}

                        {/* Compact Audit Reason Input when Special Interest Override is active */}
                        {acc && isManualOverride && (
                          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-white border border-amber-300 rounded-sm px-2.5 py-1.5 text-[11px]">
                            <span className="font-bold text-amber-950 whitespace-nowrap">✍️ तडजोड / बदलाचे कारण:</span>
                            <input
                              type="text"
                              value={manualOverrideReason}
                              onChange={(e) => setManualOverrideReason(e.target.value)}
                              placeholder="उदा. जुनी संचित व्याज जुळवणी / संचालक मंडळ ठराव..."
                              disabled={isPassingMode}
                              className="flex-1 h-7 text-xs border border-amber-200 rounded-sm px-2 bg-amber-50/30 text-slate-900 focus:outline-none focus:border-primary"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* STEP 5: Lien / Active Loan Adjustment & Payment Mode Execution */}
                  {!acc ? (
                    <div className="p-6 text-center space-y-1.5 border border-dashed border-gray-300 rounded-sm bg-slate-50/50">
                      <BookOpen className="w-6 h-6 text-gray-400 mx-auto" />
                      <h3 className="text-xs font-bold text-gray-700">
                        वर ठेव योजना किंवा ठेवीदार / पावती क्र. निवडा
                      </h3>
                      <p className="text-[11px] text-gray-500 max-w-md mx-auto">
                        ठेवीदाराचे नाव, पावती क्रमांक, जुना FD क्रमांक किंवा CIF टाकताच सर्व मुदत ठेवी, व्याज गणना व पेमेंट पर्याय येथे दिसतील.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {isFullRoll ? (
                        <div className="space-y-2">
                          <div className="bg-emerald-50 border border-emerald-200 rounded-sm px-3 py-2 text-xs text-emerald-950 flex items-start gap-2">
                            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>
                              मूळ मुद्दल (₹{fmt(principal)}) + साचलेले व्याज (₹{fmt(interestPayable)})
                              {effOverdue > 0 && <> + ओव्हरड्यू व्याज (₹{fmt(effOverdue)})</>} ={' '}
                              <b>₹{fmt(finalAmount)}</b> संपूर्ण रक्कम नवीन मुदत ठेव पावतीमध्ये जमा होईल. रोख/बँक पेआउटची आवश्यकता नाही.
                            </span>
                          </div>
                          <div>
                            <label className={labelClass}>तपशील / शेरा (Remarks / Narration)</label>
                            <input
                              type="text"
                              value={narration}
                              onChange={(e) => setNarration(e.target.value)}
                              placeholder="उदा. मुदत ठेव नूतनीकरण शेरा..."
                              className={inputClass}
                            />
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* Direct Lien Block Warning */}
                          {(actionType === 'MaturityClose' || actionType === 'PrematureClose') &&
                            hasDirectLien &&
                            !adjustInLoan && (
                              <div className="bg-red-50 border border-red-300 border-l-4 border-l-red-600 rounded-sm p-2.5 space-y-2 text-xs text-red-950">
                                <div className="flex items-start gap-2 font-semibold">
                                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                                  <span>
                                    सदर मुदत ठेव पावतीवर कर्ज खाते क्र.{' '}
                                    <b>{activeLoansData?.directLienLoanNo || acc.lienLoanAccountNo || 'सक्रिय कर्ज'}</b> चा तारण बोजा आहे. कर्ज बाकी असताना ठेव मोडून थेट परतावा घेता येत नाही.
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 pl-6">
                                  {isMatured && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        manualActionChoiceAccIdRef.current = acc.fdAccountID;
                                        setActionType('Renewal');
                                        setError('');
                                      }}
                                      className="h-7 px-2.5 text-[11px] font-bold bg-primary text-white rounded-sm hover:opacity-90 flex items-center gap-1 cursor-pointer"
                                    >
                                      <RefreshCw className="w-3 h-3" />
                                      नूतनीकरण करा (FD Renewal)
                                    </button>
                                  )}
                                  {activeLoansData?.loans && activeLoansData.loans.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const firstLn =
                                          activeLoansData.loans.find((l) => l.loanAccountId === targetLoanAccountId) ||
                                          activeLoansData.loans[0];
                                        setAdjustInLoan(true);
                                        if (firstLn) {
                                          setTargetLoanAccountId(firstLn.loanAccountId);
                                          setLoanAdjustmentAmount(String(Math.min(netPayout, firstLn.totalDue)));
                                        }
                                        setError('');
                                      }}
                                      className="h-7 px-2.5 text-[11px] font-bold bg-amber-600 text-white rounded-sm hover:bg-amber-700 flex items-center gap-1 cursor-pointer"
                                    >
                                      🛡️ कर्जात समायोजित करा (Adjust in Loan)
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}

                          {/* Active Loan Adjustment Panel */}
                          {(actionType === 'MaturityClose' || actionType === 'PrematureClose') &&
                            hasLien &&
                            activeLoansData &&
                            Array.isArray(activeLoansData.loans) &&
                            activeLoansData.loans.length > 0 &&
                            (() => {
                              const selectedLoanObj =
                                activeLoansData.loans.find((l) => l.loanAccountId === targetLoanAccountId) ||
                                activeLoansData.loans[0];
                              const maxLoanAdj = selectedLoanObj ? Math.min(netPayout, selectedLoanObj.totalDue) : 0;
                              const effLoanAdj = adjustInLoan
                                ? loanAdjustmentAmount !== ''
                                  ? Math.min(Math.max(0, parseFloat(loanAdjustmentAmount) || 0), maxLoanAdj)
                                  : maxLoanAdj
                                : 0;
                              const surplusAmt = adjustInLoan
                                ? Math.max(0, Number((netPayout - effLoanAdj).toFixed(2)))
                                : 0;

                              return (
                                <div className="bg-amber-50/70 border border-amber-300 rounded-sm p-2.5 space-y-2">
                                  <label className="flex items-center gap-2 text-xs font-bold text-amber-950 cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={adjustInLoan}
                                      onChange={(e) => {
                                        const checked = e.target.checked;
                                        setAdjustInLoan(checked);
                                        if (checked && selectedLoanObj) {
                                          setTargetLoanAccountId(selectedLoanObj.loanAccountId);
                                          setLoanAdjustmentAmount(String(Math.min(netPayout, selectedLoanObj.totalDue)));
                                        }
                                      }}
                                      disabled={isPassingMode}
                                      className="w-3.5 h-3.5 text-amber-600 rounded"
                                    />
                                    <span>
                                      🛡️ सक्रिय कर्ज खात्यात परतावा रक्कम समायोजित करा (एकूण कर्ज बाकी: ₹
                                      {fmt(activeLoansData.totalOutstandingLiability || 0)})
                                    </span>
                                  </label>

                                  {!hasDirectLien && !adjustInLoan && (
                                    <p className="text-[11px] text-slate-600 pl-5">
                                      सदर पावती तारण नाही — थेट बचत/रोख/बँक परतावा घेता येईल किंवा ऐच्छिकपणे कर्जात समायोजित करता येईल.
                                    </p>
                                  )}

                                  {adjustInLoan && (
                                    <div className="space-y-2 pt-2 border-t border-amber-200">
                                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                                        <div className="md:col-span-7">
                                          <label className={labelClass}>
                                            कर्ज खाते निवडा (Loan A/c) <span className="text-rose-600">*</span>
                                          </label>
                                          <select
                                            value={selectedLoanObj?.loanAccountId || 0}
                                            onChange={(e) => {
                                              const newLoanId = parseInt(e.target.value, 10) || 0;
                                              setTargetLoanAccountId(newLoanId);
                                              const foundLoan = activeLoansData.loans.find((l) => l.loanAccountId === newLoanId);
                                              if (foundLoan) {
                                                setLoanAdjustmentAmount(String(Math.min(netPayout, foundLoan.totalDue)));
                                              }
                                            }}
                                            className={`${ctrl} font-semibold cursor-pointer`}
                                          >
                                            {activeLoansData.loans.map((ln) => (
                                              <option key={ln.loanAccountId} value={ln.loanAccountId}>
                                                {ln.loanAccountNo} - {ln.loanType} (एकूण येणे: ₹{fmt(ln.totalDue)})
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <div className="md:col-span-5">
                                          <label className={labelClass}>
                                            कर्जात जमा रक्कम (₹) <span className="text-rose-600">*</span>
                                          </label>
                                          <input
                                            type="number"
                                            step="0.01"
                                            min="0.01"
                                            max={maxLoanAdj}
                                            value={loanAdjustmentAmount !== '' ? loanAdjustmentAmount : maxLoanAdj}
                                            onChange={(e) => setLoanAdjustmentAmount(e.target.value)}
                                            className={`${ctrl} font-mono font-bold text-right`}
                                          />
                                          <div className="text-[10px] text-amber-900 font-semibold mt-0.5">
                                            कमाल: ₹{fmt(maxLoanAdj)} • उर्वरित परतावा:{' '}
                                            <strong className="text-emerald-800 font-mono">₹{fmt(surplusAmt)}</strong>
                                          </div>
                                        </div>
                                      </div>

                                      {surplusAmt > 0 && (
                                        <div className="bg-white border border-amber-200 rounded-sm p-2.5 space-y-2">
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="text-[11px] font-bold text-[#5A1A14]">
                                              शिल्लक परतावा वाटप (Surplus Payout: ₹{fmt(surplusAmt)})
                                            </span>
                                            <select
                                              value={surplusPaymentMode}
                                              onChange={(e) =>
                                                setSurplusPaymentMode(e.target.value as 'Cash' | 'Bank' | 'Transfer')
                                              }
                                              className={`${ctrl} !w-56 font-bold cursor-pointer`}
                                            >
                                              <option value="Cash">रोख (Cash)</option>
                                              <option value="Bank">बँक (Bank)</option>
                                              <option value="Transfer">बचत खात्यात वर्ग (Saving Transfer)</option>
                                            </select>
                                          </div>

                                          {surplusPaymentMode === 'Cash' && (
                                            <CashLedgerReflectBadge
                                              branchId={acc.branchID}
                                              transactionType="Withdrawal"
                                              customTitle="शिल्लक रोख परतावा खाते"
                                              className="!py-1.5 !px-2"
                                            />
                                          )}

                                          {surplusPaymentMode === 'Bank' && (
                                            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                                              <div className="md:col-span-8">
                                                <label className={labelClass}>
                                                  शिल्लक बँक जी.एल. खाते <span className="text-rose-600">*</span>
                                                </label>
                                                <BankLedgerSelect
                                                  ledgers={allLedgers}
                                                  value={surplusBankLedgerID}
                                                  onChange={(id) => setSurplusBankLedgerID(id)}
                                                  disabled={isPassingMode}
                                                  hideLabel
                                                  showCountBadge
                                                />
                                              </div>
                                              <div className="md:col-span-4">
                                                <label className={labelClass}>धनादेश / UTR क्र.</label>
                                                <input
                                                  type="text"
                                                  value={surplusChequeNo}
                                                  onChange={(e) => setSurplusChequeNo(e.target.value)}
                                                  placeholder="Cheque / UTR क्र."
                                                  className={`${ctrl} font-mono font-bold`}
                                                />
                                              </div>
                                            </div>
                                          )}

                                          {surplusPaymentMode === 'Transfer' && (
                                            <SavingAccountTransferSelector
                                              selectedId={surplusSavingAccountId}
                                              onSelectId={(id, accObj) => {
                                                setSurplusSavingAccountId(id);
                                                if (accObj) cacheSavingAccounts([accObj]);
                                              }}
                                              ownAccounts={memberSavingAccounts}
                                              knownAccountsMap={knownSavingAccountsMap}
                                              onCacheAccounts={cacheSavingAccounts}
                                              fdAccount={acc}
                                              transferAmount={surplusAmt}
                                              allowCrossBranchIbt={false}
                                              thirdPartyReason={thirdPartyTransferReason}
                                              onThirdPartyReasonChange={setThirdPartyTransferReason}
                                              disabled={isPassingMode}
                                              ctrlClassName={ctrl}
                                            />
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                          {/* Primary Payment Mode & Remarks Row (LoanCollectionMaster Style) */}
                          {!((actionType === 'MaturityClose' || actionType === 'PrematureClose') && adjustInLoan && hasLien) ? (
                            <div className="space-y-2.5">
                              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                                <div className="md:col-span-5">
                                  <label className={labelClass}>
                                    ५. {actionType === 'Renewal' ? 'व्याज पेमेंट पद्धत (Mode)' : 'परतावा पेमेंट पद्धत (Mode)'}{' '}
                                    <span className="text-rose-600">*</span>
                                  </label>
                                  <select
                                    value={paymentMode}
                                    onChange={(e) => setPaymentMode(e.target.value as 'Cash' | 'Bank' | 'Transfer')}
                                    className={`${inputClass} font-bold cursor-pointer`}
                                  >
                                    <option value="Cash">रोख (Cash)</option>
                                    <option value="Bank">बँक ट्रान्सफर / चेक (Bank)</option>
                                    <option value="Transfer">बचत खात्यात वर्ग (Saving Transfer)</option>
                                  </select>
                                </div>

                                <div className="md:col-span-7">
                                  <label className={labelClass}>तपशील / शेरा (Remarks / Narration)</label>
                                  <input
                                    type="text"
                                    value={narration}
                                    onChange={(e) => setNarration(e.target.value)}
                                    placeholder="उदा. मुदत ठेव परतावा / मुदतपूर्व बंद..."
                                    className={inputClass}
                                  />
                                </div>
                              </div>

                              {/* GL Reflection Sub-Panel */}
                              <div className="p-2.5 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary">
                                {paymentMode === 'Cash' && (
                                  <CashLedgerReflectBadge
                                    branchId={acc.branchID}
                                    transactionType="Withdrawal"
                                    customTitle="रोख परतावा खाते (Cash Ledger)"
                                    className="!py-1.5 !px-2"
                                  />
                                )}

                                {paymentMode === 'Bank' && (
                                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                                    <div className="md:col-span-6">
                                      <label className={labelClass}>
                                        बँक जी.एल. खाते निवडा (Bank GL Account) <span className="text-rose-600">*</span>
                                      </label>
                                      <BankLedgerSelect
                                        ledgers={allLedgers}
                                        value={bankAccountLedgerID}
                                        onChange={(id) => setBankAccountLedgerID(id)}
                                        disabled={isPassingMode}
                                        hideLabel
                                        showCountBadge
                                      />
                                    </div>
                                    <div className="md:col-span-3">
                                      <label className={labelClass}>धनादेश / UTR क्र.</label>
                                      <input
                                        type="text"
                                        value={chequeNo}
                                        onChange={(e) => setChequeNo(e.target.value)}
                                        placeholder="Cheque / UTR क्र."
                                        className={`${inputClass} font-mono font-bold`}
                                      />
                                    </div>
                                    <div className="md:col-span-3">
                                      <label className={labelClass}>धनादेश दिनांक</label>
                                      <CbsDateInput
                                        value={chequeDate}
                                        onChange={(e) => setChequeDate(e.target.value)}
                                        className={inputClass}
                                        title="धनादेश तारीख (Cheque Date)"
                                      />
                                    </div>
                                  </div>
                                )}

                                {paymentMode === 'Transfer' && (
                                  <div>
                                    <label className={labelClass}>
                                      जमा करावयाचे बचत खाते निवडा (Saving Account) <span className="text-rose-600">*</span>
                                    </label>
                                    <SavingAccountTransferSelector
                                      selectedId={selectedSavingAccountId}
                                      onSelectId={(id, accObj) => {
                                        setSelectedSavingAccountId(id);
                                        if (accObj) cacheSavingAccounts([accObj]);
                                      }}
                                      ownAccounts={memberSavingAccounts}
                                      knownAccountsMap={knownSavingAccountsMap}
                                      onCacheAccounts={cacheSavingAccounts}
                                      fdAccount={acc}
                                      transferAmount={
                                        actionType === 'Renewal'
                                          ? Math.max(0, Number((interestPayable + effOverdue - totalManualDeductions).toFixed(2)))
                                          : netPayout
                                      }
                                      allowCrossBranchIbt={actionType !== 'Renewal'}
                                      thirdPartyReason={thirdPartyTransferReason}
                                      onThirdPartyReasonChange={setThirdPartyTransferReason}
                                      disabled={isPassingMode}
                                      ctrlClassName={ctrl}
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div>
                              <label className={labelClass}>तपशील / शेरा (Remarks / Narration)</label>
                              <input
                                type="text"
                                value={narration}
                                onChange={(e) => setNarration(e.target.value)}
                                placeholder="उदा. मुदत ठेव कर्ज समायोजन परतावा..."
                                className={inputClass}
                              />
                            </div>
                          )}
                        </>
                      )}

                      {/* Optional Inline Interest Schedule Table */}
                      {showInlineSchedule && scheduleSummary && (
                        <div className="border border-gray-200 rounded-sm bg-white overflow-hidden">
                          <div className="px-3 py-1.5 bg-slate-50 border-b border-gray-200 flex items-center justify-between">
                            <span className="text-[11px] font-bold text-primary flex items-center gap-1.5">
                              <Calendar className="w-3.5 h-3.5" />
                              कालावधीनिहाय व्याज आकारणी वेळापत्रक ({scheduleSummary.periods.length} टप्पे)
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowInlineSchedule(false)}
                              className="text-gray-400 hover:text-gray-700 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="max-h-48 overflow-y-auto">
                            <table className="w-full border-collapse text-[11px] leading-tight">
                              <thead className="bg-[#5A1A14] text-amber-50 text-[10px] uppercase font-bold sticky top-0">
                                <tr>
                                  <th className="px-2 py-1 text-left">टप्पा</th>
                                  <th className="px-2 py-1 text-center">कालावधी</th>
                                  <th className="px-2 py-1 text-center">दिवस</th>
                                  <th className="px-2 py-1 text-right">आरंभी (₹)</th>
                                  <th className="px-2 py-1 text-right">व्याज (₹)</th>
                                  <th className="px-2 py-1 text-right">अंतिम (₹)</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-amber-100">
                                {scheduleSummary.periods.map((q, idx) => (
                                  <tr key={idx} className="hover:bg-slate-50">
                                    <td className="px-2 py-1 font-semibold text-slate-800">{q.periodLabel}</td>
                                    <td className="px-2 py-1 text-center text-slate-600">
                                      {q.fromDate} ते {q.toDate}
                                    </td>
                                    <td className="px-2 py-1 text-center font-mono">{q.days}</td>
                                    <td className="px-2 py-1 text-right font-mono">{fmt(q.openingBalance)}</td>
                                    <td className="px-2 py-1 text-right font-mono font-semibold text-primary">
                                      {fmt(q.interestAmount)}
                                    </td>
                                    <td className="px-2 py-1 text-right font-mono font-semibold text-slate-900">
                                      {fmt(q.closingBalance)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </fieldset>

                {/* STEP 4: Clean Horizontal Footer Action Bar (LoanCollectionMaster Standard) */}
                <div className="px-3.5 py-2.5 bg-slate-50/70 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {acc ? (
                      <>
                        <span className="px-2.5 py-1 rounded-sm bg-white border border-gray-200 text-gray-800 font-semibold">
                          मुद्दल: <b className="font-mono">₹{fmt(principal)}</b>
                        </span>
                        <span className="px-2.5 py-1 rounded-sm bg-amber-50 border border-amber-200 text-amber-950 font-semibold">
                          व्याज: <b className="font-mono text-[#7C2418]">₹{fmt(interestPayable + effOverdue)}</b>
                        </span>
                        {clawback > 0 && actionType === 'PrematureClose' && (
                          <span className="px-2 py-1 rounded-sm bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                            रिव्हर्सल: <b className="font-mono">₹{fmt(clawback)}</b>
                          </span>
                        )}
                        {totalManualDeductions > 0 && (
                          <span className="px-2 py-1 rounded-sm bg-purple-50 border border-purple-200 text-purple-900 font-semibold">
                            कपात: <b className="font-mono">₹{fmt(totalManualDeductions)}</b>
                          </span>
                        )}
                        <span className="px-2.5 py-1 rounded-sm bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                          {actionType === 'Renewal' ? 'नवीन ठेव:' : 'अंतिम देय:'}{' '}
                          <b className="font-mono text-emerald-700">₹{fmt(finalAmount)}</b>
                        </span>
                        {hasDirectLien && actionType !== 'Renewal' && !adjustInLoan && (
                          <span className="px-2 py-1 rounded-sm bg-rose-100 border border-rose-300 text-rose-900 text-[11px] font-bold">
                            🔒 कर्ज तारण बोजा
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-[11px] text-gray-500">
                        व्यवहार पूर्ण करण्यासाठी ठेवीदार / मुदत ठेव पावती निवडा.
                      </span>
                    )}
                  </div>

                  {isPassingMode ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {acc && (
                        <button
                          type="button"
                          onClick={() => setIsScheduleModalOpen(true)}
                          className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Calendar className="w-3.5 h-3.5 text-primary" />
                          <span>वेळापत्रक</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setRejectModalOpen(true)}
                        disabled={passingActionLoading}
                        className="px-3 py-1.5 rounded-sm bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>रिजेक्ट करा</span>
                      </button>
                      <button
                        type="button"
                        onClick={handlePassVoucher}
                        disabled={passingActionLoading}
                        className="px-4 py-1.5 rounded-sm bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle className="w-3.5 h-3.5" />
                        <span>{passingActionLoading ? 'पास होत आहे...' : 'व्हाउचर पास करा (Approve)'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleResetForm}
                        className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <PlusCircle className="w-3.5 h-3.5 text-gray-600" />
                        <span>नवीन नोंद</span>
                      </button>

                      {acc && (
                        <button
                          type="button"
                          onClick={() => setShowInlineSchedule(!showInlineSchedule)}
                          className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-primary border border-primary/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>{showInlineSchedule ? 'वेळापत्रक लपवा' : 'वेळापत्रक'}</span>
                        </button>
                      )}

                      <button
                        type="submit"
                        disabled={submitDisabled}
                        className={`px-5 py-1.5 rounded-sm text-xs font-bold shadow-xs flex items-center gap-1.5 transition-all ${
                          submitDisabled
                            ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                            : actionType === 'PrematureClose'
                            ? 'bg-rose-600 hover:bg-rose-700 text-white cursor-pointer'
                            : actionType === 'Renewal'
                            ? 'bg-primary hover:opacity-90 text-white cursor-pointer'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                        }`}
                      >
                        {loading ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>जतन होत आहे...</span>
                          </>
                        ) : actionType === 'PrematureClose' ? (
                          <>
                            <Save className="w-3.5 h-3.5" />
                            <span>मुदतपूर्व परतावा जतन करा</span>
                          </>
                        ) : actionType === 'Renewal' ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>नूतनीकरण जतन करा</span>
                          </>
                        ) : (
                          <>
                            <Save className="w-3.5 h-3.5" />
                            <span>मुदतपूर्ती पेमेंट जतन करा</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* ================= RIGHT 4 COLUMNS: STICKY FD STATUS, SETTLEMENT & VOUCHER PANEL ================= */}
              <div className="lg:col-span-4 space-y-2.5 lg:sticky lg:top-2">
                <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-hidden">
                  {/* Right Card Top Strip */}
                  <div className="px-3.5 py-2 bg-teal-50/70 border-b border-teal-200/70 flex items-center justify-between gap-2">
                    <span className="border-l-4 border-primary pl-2 text-primary font-bold text-xs">
                      मुदत ठेव स्थिती व सेटलमेंट (FD &amp; Settlement)
                    </span>
                    {acc && (
                      <div className="flex items-center gap-1">
                        {hasDirectLien && (
                          <span className="px-1.5 py-0.5 rounded-sm text-[9.5px] font-bold bg-rose-50 text-rose-800 border border-rose-300">
                            🔒 तारण
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-sm text-[10px] font-bold border ${
                            isMatured
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-300'
                          }`}
                        >
                          {isMatured ? 'मुदतपूर्ण' : 'मुदतपूर्व'}
                        </span>
                      </div>
                    )}
                  </div>

                  {acc ? (
                    <fieldset disabled={isPassingMode} className="min-w-0 p-3 space-y-2.5">
                      {/* 1. Compact FD Profile Box (Full Name + Explicit FD Deposit & Receipt Numbers) */}
                      <div className="p-2.5 rounded-sm bg-teal-50/50 border border-teal-200/80 space-y-1.5">
                        <div className="text-[13px] font-extrabold text-gray-900 leading-snug break-words">
                          {resolveFullDepositorName(acc)}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                          <span className="px-2 py-0.5 rounded-sm bg-white border border-teal-300 text-primary font-mono font-bold shadow-2xs">
                            ठेव क्र.: {acc.accountNo}
                          </span>
                          {(acc.legacyAccountNumber?.trim() || (acc.receiptNo && acc.receiptNo !== acc.accountNo)) && (
                            <span className="px-2 py-0.5 rounded-sm bg-purple-50 border border-purple-300 text-purple-900 font-mono font-bold shadow-2xs">
                              पावती/जुना क्र.: {acc.legacyAccountNumber?.trim() || acc.receiptNo}
                            </span>
                          )}
                          {acc.cifNo && (
                            <span className="px-1.5 py-0.5 rounded-sm bg-white border border-teal-200 text-gray-700 font-mono text-[10px] font-semibold">
                              CIF: {acc.cifNo}
                            </span>
                          )}
                        </div>

                        <div className="pt-1.5 border-t border-teal-200/70 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10.5px] text-gray-700">
                          <span>
                            योजना: <b className="text-gray-900">{acc.schemeName}</b>
                          </span>
                          <span>
                            दर: <b className="font-mono text-primary">{acc.interestRate}%</b>
                          </span>
                          {acc.isSeniorCitizen && (
                            <span className="text-emerald-800 font-bold">👴 ज्येष्ठ नागरिक</span>
                          )}
                          {(acc.renewalCycleNo || 0) > 0 && (
                            <span className="text-[#9A3412] font-bold">नूतनीकरण #{acc.renewalCycleNo}</span>
                          )}
                          {acc.nomineeName && (
                            <span className="text-slate-600">
                              वारसदार: <b>{acc.nomineeName}</b>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* 2. Four Key KPI Tiles (2x2 Grid) */}
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2 rounded-sm bg-amber-50/80 border border-amber-200">
                          <div className="text-[10px] font-bold text-[#5A1A14]">ठेव मुद्दल (Principal)</div>
                          <div className="text-sm font-black font-mono text-[#4A1410] mt-0.5">
                            ₹{fmt(acc.depositAmount)}
                          </div>
                          <div className="text-[9.5px] text-[#7C2418] mt-0.5 truncate">
                            CBS: {acc.accountNo}
                          </div>
                        </div>

                        <div className="p-2 rounded-sm bg-emerald-50/75 border border-emerald-200">
                          <div className="text-[10px] font-bold text-emerald-900">करार मुदतपूर्ती रक्कम</div>
                          <div className="text-sm font-black font-mono text-emerald-900 mt-0.5">
                            ₹{fmt(acc.maturityAmount || acc.depositAmount)}
                          </div>
                          <div className="text-[9.5px] text-emerald-800 font-semibold mt-0.5">
                            व्याजदर: {acc.interestRate}% p.a.
                          </div>
                        </div>

                        <div className="p-2 rounded-sm bg-orange-50/70 border border-amber-200">
                          <div className="text-[10px] font-bold text-[#5A1A14]">ठेव व मुदतपूर्ती दिनांक</div>
                          <div className="text-[11px] font-bold font-mono text-[#4A1410] mt-0.5">
                            {formatDateDisplay(acc.maturityDate)}
                          </div>
                          <div className="text-[9.5px] text-slate-600 mt-0.5 font-mono">
                            सुरू: {formatDateDisplay(acc.openingDate)}
                          </div>
                        </div>

                        <div className="p-2 rounded-sm bg-cyan-50/60 border border-cyan-200">
                          <div className="text-[10px] font-bold text-cyan-950">प्रत्यक्ष कालावधी / स्थिती</div>
                          <div className="text-xs font-black font-mono text-primary mt-0.5">
                            {elapsedDaysInfo ? `${elapsedDaysInfo.elapsedDays} दिवस` : '-'}
                          </div>
                          <div className="text-[9.5px] font-semibold text-cyan-900 mt-0.5">
                            {elapsedDaysInfo?.isOverdue
                              ? `+${elapsedDaysInfo.overdueDays} दि. ओव्हरड्यू`
                              : elapsedDaysInfo?.isPremature
                              ? `${elapsedDaysInfo.remainingDays} दि. मुदत बाकी`
                              : 'तंतोतंत मुदतपूर्ती'}
                          </div>
                        </div>
                      </div>

                      {/* 3. Clean Read-Only CBS Settlement Summary Table (Zero Duplicate Inputs) */}
                      {(() => {
                        const split = resolveInterestAccountingSplit(acc, interestPayable, actionType === 'PrematureClose');
                        const clearedCap = split.clearedCapitalized;
                        const payablePortion = split.payablePortion;
                        const expensePortion = split.expensePortion;
                        const netRenewalInterestPayout = Math.max(
                          0,
                          Number((interestPayable + effOverdue - totalManualDeductions).toFixed(2))
                        );

                        return (
                          <div className="space-y-2">
                            <div className="border border-gray-200 rounded-sm divide-y divide-gray-200 bg-white overflow-hidden text-xs">
                              {/* Row 1: Principal */}
                              <div className="px-3 py-2 flex items-center justify-between gap-2">
                                <span className="text-gray-700 font-semibold">
                                  ठेव मुद्दल (Principal)
                                  {clearedCap > 0 && (
                                    <span className="ml-1 text-[10px] font-mono text-amber-800">
                                      (+कॅप ₹{fmt(clearedCap)})
                                    </span>
                                  )}
                                </span>
                                <span className="font-mono font-bold text-gray-900">₹ {fmt(principal)}</span>
                              </div>

                              {/* Row 2: Posted Interest (Always shown so operator clearly sees Posted Interest) */}
                              <div className="px-3 py-1.5 bg-emerald-50/40 flex items-center justify-between gap-2 text-[11.5px]">
                                <span className="text-emerald-950 font-semibold">पोस्ट केलेले व्याज (Dr)</span>
                                <span className="font-mono font-bold text-emerald-800">+ ₹ {fmt(payablePortion)}</span>
                              </div>

                              {/* Row 3: Current Period Interest Expense */}
                              <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                                <span className="text-gray-700 font-semibold">
                                  चालू व्याज खर्च ({actionType === 'PrematureClose' ? 'मुदतपूर्व' : 'नफा-तोटा'})
                                </span>
                                <span className="font-mono font-bold text-gray-900">+ ₹ {fmt(expensePortion)}</span>
                              </div>

                              {/* Row 4: Overdue Interest (only if > 0) */}
                              {effOverdue > 0 && (
                                <div className="px-3 py-1.5 bg-rose-50/30 flex items-center justify-between gap-2 text-[11.5px]">
                                  <span className="text-rose-900 font-semibold">
                                    ओव्हरड्यू / जादा व्याज{overdueDays > 0 ? ` (${overdueDays} दि.)` : ''}
                                  </span>
                                  <span className="font-mono font-bold text-rose-800">+ ₹ {fmt(effOverdue)}</span>
                                </div>
                              )}

                              {/* Row 5: Premature Excess Posted Interest Reversal (Shown ONLY when clawback > 0) */}
                              {actionType === 'PrematureClose' && clawback > 0 && (
                                <div className="px-3 py-1.5 bg-purple-50/40 flex items-center justify-between gap-2 text-[11px]">
                                  <span className="text-purple-900 font-semibold">जादा पोस्ट केलेले व्याज रिव्हर्सल (Cr)</span>
                                  <span className="font-mono font-bold text-purple-800">- ₹ {fmt(clawback)}</span>
                                </div>
                              )}

                              {/* Row 6: Extra Deduction Ledgers (TDS / Fee) */}
                              {totalManualDeductions > 0 && (
                                <div className="px-3 py-1.5 bg-purple-50/60 flex items-center justify-between gap-2 text-[11px]">
                                  <span className="text-purple-950 font-semibold">
                                    इतर कपात / शुल्क ({deductionRows.filter((r) => (parseFloat(r.amount || '0') || 0) > 0).length} खाते)
                                  </span>
                                  <span className="font-mono font-bold text-purple-900">- ₹ {fmt(totalManualDeductions)}</span>
                                </div>
                              )}

                              {/* Row 7: Separate Interest Payout info for PrincipalOnly Renewal */}
                              {actionType === 'Renewal' &&
                                renewalType === 'PrincipalOnly' &&
                                (interestPayable + effOverdue > 0) && (
                                  <div className="px-3 py-1.5 bg-emerald-50/50 flex items-center justify-between gap-2 text-[11px]">
                                    <span className="text-emerald-900 font-semibold">
                                      वेगळा निव्वळ व्याज परतावा ({paymentModeLabel})
                                    </span>
                                    <span className="font-mono font-bold text-emerald-800">
                                      ₹ {fmt(netRenewalInterestPayout)}
                                    </span>
                                  </div>
                                )}

                              {/* Final Net Payable / New FD Deposit Highlight Row */}
                              <div className="px-3 py-2.5 bg-teal-50/80 border-l-4 border-l-primary flex items-center justify-between gap-2">
                                <div>
                                  <div className="text-xs font-bold text-gray-900">
                                    {actionType === 'Renewal'
                                      ? isFullRoll
                                        ? 'नवीन मुदत ठेव रक्कम'
                                        : 'नवीन ठेव मुद्दल'
                                      : 'अंतिम देय रक्कम (Net Payable)'}
                                  </div>
                                  <div className="text-[10px] text-gray-600 mt-0.5">
                                    {actionType === 'Renewal'
                                      ? 'नवीन मुदत ठेव पावतीत जमा'
                                      : adjustInLoan && hasLien
                                      ? 'कर्ज समायोजन + उर्वरित परतावा'
                                      : `पद्धत: ${paymentModeLabel}`}
                                  </div>
                                </div>
                                <div className="text-base font-mono font-black text-primary whitespace-nowrap">
                                  ₹ {fmt(finalAmount)}
                                </div>
                              </div>
                            </div>

                            {/* Compact Utility Links Row (Schedule Chart + Reset if Overridden) */}
                            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                              <div>
                                {isManualOverride && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-amber-50 border border-amber-300 text-amber-900 text-[10px] font-bold">
                                    ✍️ विशेष व्याज तडजोड लागू
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => setIsScheduleModalOpen(true)}
                                className="px-2.5 py-1 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <Calendar className="w-3 h-3 text-primary" />
                                <span>
                                  वेळापत्रक
                                  {scheduleSummary?.periods && scheduleSummary.periods.length > 0
                                    ? ` (${scheduleSummary.periods.length})`
                                    : ''}
                                </span>
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                    </fieldset>
                  ) : (
                    <div className="p-6 text-center text-gray-500 flex flex-col items-center justify-center min-h-[260px] space-y-2">
                      <div className="p-2.5 rounded-full bg-slate-100 text-gray-400 border border-gray-200">
                        <Landmark className="w-6 h-6" />
                      </div>
                      <div className="text-xs font-bold text-gray-700">कोणतेही मुदत ठेव खाते निवडलेले नाही</div>
                      <p className="text-[11px] text-gray-500 max-w-[230px]">
                        डावीकडील यादीतून ठेवीदार किंवा पावती क्र. निवडताच येथे ठेव मुद्दल, पोस्टिंग व्याज, दंड व अंतिम देय सेटलमेंट दिसेल.
                      </p>
                    </div>
                  )}
                </div>

                {/* Collapsible Accounting Voucher Preview Card */}
                {acc && voucherPreview && (
                  <div className="bg-white rounded-sm shadow-xs border border-gray-200 overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 border-b border-gray-200 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-primary" />
                        <span>लेखा व्हाउचर प्रिव्ह्यू</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-sm border ${
                            isBalanced
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {isBalanced ? 'संतुलित' : 'असंतुलित'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowVoucherPreview(!showVoucherPreview)}
                          className="text-[11px] text-primary hover:underline font-bold flex items-center gap-0.5 cursor-pointer"
                        >
                          {showVoucherPreview ? (
                            <>
                              लपवा <ChevronUp className="w-3 h-3" />
                            </>
                          ) : (
                            <>
                              पाहा <ChevronDown className="w-3 h-3" />
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {showVoucherPreview && (
                      <div className="max-h-56 overflow-y-auto">
                        <table className="w-full border-collapse text-[11px] leading-tight">
                          <thead className="bg-[#5A1A14] text-amber-50 text-[10px] uppercase font-bold sticky top-0">
                            <tr>
                              <th className="py-1 px-2 text-left w-10">Dr/Cr</th>
                              <th className="py-1 px-2 text-left">खाते (Ledger)</th>
                              <th className="py-1 px-2 text-right w-24">रक्कम (₹)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-amber-100">
                            {voucherPreview.map((entry, idx) => {
                              const prevGroup = idx > 0 ? voucherPreview[idx - 1].voucherGroup : null;
                              const isNewGroup = entry.voucherGroup && entry.voucherGroup !== prevGroup;
                              return (
                                <React.Fragment key={idx}>
                                  {isNewGroup && (
                                    <tr className="bg-slate-100 font-bold text-[10px] text-primary border-y border-slate-200">
                                      <td colSpan={3} className="py-1 px-2.5">
                                        📑 {entry.voucherGroup}
                                      </td>
                                    </tr>
                                  )}
                                  <tr>
                                    <td className="py-1 px-2 font-bold text-slate-600">{entry.drCr}</td>
                                    <td
                                      className="py-1 px-2 font-medium text-slate-800 truncate max-w-[160px]"
                                      title={`${entry.ledgerName} — ${entry.note}`}
                                    >
                                      {entry.ledgerName}
                                    </td>
                                    <td className="py-1 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                                      {fmt(entry.amount)}
                                    </td>
                                  </tr>
                                </React.Fragment>
                              );
                            })}
                          </tbody>
                          <tfoot className="bg-slate-50 border-t border-slate-200 font-mono text-[10px] font-bold text-slate-700">
                            <tr>
                              <td colSpan={2} className="py-1 px-2.5">
                                एकूण Dr: {fmt(totalDr)}
                              </td>
                              <td className="py-1 px-2.5 text-right">Cr: {fmt(totalCr)}</td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </form>

      {/* FD Interest Accrual & Amortization Chart Modal */}
      {isScheduleModalOpen && scheduleSummary && selectedAccount && (
        <FdInterestScheduleModal
          isOpen={isScheduleModalOpen}
          onClose={() => setIsScheduleModalOpen(false)}
          summary={scheduleSummary}
          customerName={selectedAccount.customerName || selectedAccount.memberName || 'ठेवीदार'}
          memberCode={selectedAccount.memberCode || ''}
          cifNo={selectedAccount.cifNo || (selectedAccount.customerID ? `CIF-${selectedAccount.customerID}` : '')}
          schemeName={selectedAccount.schemeName || 'मुदत ठेव योजना'}
          isSeniorCitizen={selectedAccount.isSeniorCitizen}
          overdueDetails={overdueModalDetails}
        />
      )}

      {/* Reject Confirmation Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-5 max-w-md w-full shadow-2xl border border-gray-200 space-y-4">
            <div className="flex items-center gap-2 text-rose-600 border-b border-rose-100 pb-2">
              <span className="text-xl">❌</span>
              <h3 className="font-bold text-sm">मुदत ठेव क्लोजर व्हाउचर नामंजूर / रद्द करा</h3>
            </div>

            <p className="text-xs text-gray-600">
              व्हाउचर क्र. <strong className="text-gray-900 font-mono">{passingVoucherData?.voucherNo || voucherId}</strong>{' '}
              नामंजूर करण्याचे कारण खालीलप्रमाणे नोंदवा:
            </p>

            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="नामंजूर / रद्द करण्याचे कारण प्रविष्ट करा..."
              rows={3}
              className="w-full text-xs border border-gray-300 rounded p-2.5 focus:outline-none focus:ring-2 focus:ring-rose-500 font-sans"
              required
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                disabled={passingActionLoading}
                className="px-3 py-1.5 text-xs font-semibold rounded border border-gray-300 text-gray-700 hover:bg-gray-100 cursor-pointer"
              >
                मागे फिरा
              </button>
              <button
                type="button"
                onClick={handleRejectVoucher}
                disabled={passingActionLoading || !rejectReason.trim()}
                className="px-4 py-1.5 text-xs font-bold rounded bg-rose-600 hover:bg-rose-700 text-white shadow-xs cursor-pointer disabled:opacity-50"
              >
                {passingActionLoading ? 'रद्द होत आहे...' : 'होय, व्हाउचर रद्द करा'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Multi-FD Account Selector Form Modal */}
      {showMultiFdModal &&
        (() => {
          const refDateStr = closureDate || activeBusinessDate;
          const enrichedFds = customerMatchingFds.map((accItem) => ({
            acc: accItem,
            effStatus: getFdEffectiveStatus(accItem, refDateStr)
          }));
          const maturedCount = enrichedFds.filter((x) => x.effStatus.key === 'Matured').length;
          const activeCount = enrichedFds.filter((x) => x.effStatus.key === 'Active').length;
          const totalDepositSum = customerMatchingFds.reduce((s, a) => s + Number(a.depositAmount || 0), 0);
          const totalMaturitySum = customerMatchingFds.reduce((s, a) => s + Number(a.maturityAmount || 0), 0);

          const q = multiFdSearch.trim().toLowerCase();
          const filteredFds = enrichedFds.filter(({ acc: accItem, effStatus }) => {
            if (multiFdStatusFilter !== 'ALL' && effStatus.key !== multiFdStatusFilter) return false;
            if (!q) return true;
            return (
              (accItem.receiptNo || '').toLowerCase().includes(q) ||
              (accItem.accountNo || '').toLowerCase().includes(q) ||
              (accItem.legacyAccountNumber || '').toLowerCase().includes(q) ||
              (accItem.schemeName || '').toLowerCase().includes(q)
            );
          });

          const handlePickFd = (picked: FdAccount) => {
            selectFdAccount(picked, true);
            setShowMultiFdModal(false);
          };

          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B0F0B]/60 backdrop-blur-xs p-2 sm:p-3 animate-in fade-in duration-100">
              <div className="bg-[#FFFBF7] rounded-xl shadow-2xl max-w-[96vw] lg:max-w-5xl w-full max-h-[88vh] flex flex-col overflow-hidden border border-amber-300/90">
                <div className="cbs-top-banner px-4 py-2.5 flex items-center justify-between gap-2 border-b border-amber-200/80 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg cbs-btn-primary text-amber-50 flex items-center justify-center shrink-0">
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="font-extrabold text-sm text-[#4A1410] flex items-center gap-2 flex-wrap">
                        <span>मुदत ठेव पावती निवडा (Select FD Receipt)</span>
                        <span className="text-[10px] bg-amber-200/90 text-[#5A1A14] border border-amber-400 font-black px-2 py-0.5 rounded-full">
                          एकूण {customerMatchingFds.length} सक्रिय ठेवी
                        </span>
                      </div>
                      <p className="text-[11px] text-[#7C4A3A] mt-0.5 truncate">
                        खातेदार: <strong className="text-[#4A1410]">{multiFdCustomerInfo?.name || 'खातेदार'}</strong>
                        {multiFdCustomerInfo?.cifNo && multiFdCustomerInfo.cifNo !== '-' && (
                          <span className="ml-2 font-mono font-bold text-[#9A3412]">[CIF: {multiFdCustomerInfo.cifNo}]</span>
                        )}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMultiFdModal(false)}
                    className="text-[#7C2418] hover:text-[#4A1410] hover:bg-amber-100 p-1.5 rounded-lg cursor-pointer transition-colors"
                    title="बंद करा"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="px-3.5 py-2 bg-amber-50/60 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2.5 py-1 rounded-md bg-white border border-amber-200 font-bold text-[#4A1410]">
                      एकूण ठेव मुद्दल: <strong className="font-mono text-[#7C2418]">₹{fmtAmt(totalDepositSum)}</strong>
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 font-bold text-emerald-900">
                      एकूण मुदतपूर्ती:{' '}
                      <strong className="font-mono text-emerald-800">₹{totalMaturitySum.toLocaleString('en-IN')}</strong>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex items-center bg-white p-0.5 rounded-md border border-amber-200 text-[10.5px]">
                      <button
                        type="button"
                        onClick={() => setMultiFdStatusFilter('ALL')}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          multiFdStatusFilter === 'ALL' ? 'cbs-btn-primary text-white' : 'text-[#6E493C] hover:bg-amber-50'
                        }`}
                      >
                        सर्व ({customerMatchingFds.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setMultiFdStatusFilter('Matured')}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          multiFdStatusFilter === 'Matured'
                            ? 'cbs-btn-primary text-white'
                            : 'text-emerald-800 hover:bg-emerald-50'
                        }`}
                      >
                        मुदत पूर्ण ({maturedCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setMultiFdStatusFilter('Active')}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          multiFdStatusFilter === 'Active'
                            ? 'cbs-btn-primary text-white'
                            : 'text-amber-800 hover:bg-amber-50'
                        }`}
                      >
                        चालू ({activeCount})
                      </button>
                    </div>

                    <div className="relative w-48 sm:w-56">
                      <input
                        type="text"
                        value={multiFdSearch}
                        onChange={(e) => setMultiFdSearch(e.target.value)}
                        placeholder="पावती / जुना क्र. / योजना शोधा..."
                        className="w-full h-7 px-2.5 rounded-md border border-amber-300 bg-white text-[11px] font-semibold text-[#4A1410] focus:outline-none focus:border-[#B44814]"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-auto bg-white custom-scrollbar">
                  {loadingMultiFd ? (
                    <div className="py-12 text-center text-xs font-bold text-[#7C4A3A]">मुदत ठेवी लोड होत आहेत...</div>
                  ) : filteredFds.length === 0 ? (
                    <div className="py-12 text-center text-xs font-semibold text-[#9A6852]">
                      निवडलेल्या फिल्टरनुसार कोणतीही मुदत ठेव पावती आढळली नाही.
                    </div>
                  ) : (
                    <table className="w-full border-collapse text-left text-[11px] leading-tight">
                      <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 z-10 text-[10.5px] font-bold">
                        <tr>
                          <th className="px-2 py-1.5 text-center w-9">अ.क्र.</th>
                          <th className="px-2 py-1.5">पावती / CBS खाते क्र.</th>
                          <th className="px-2 py-1.5">जुना क्र.</th>
                          <th className="px-2 py-1.5">योजना व व्याजदर</th>
                          <th className="px-2 py-1.5 text-center">सुरू दिनांक</th>
                          <th className="px-2 py-1.5 text-center">मुदतपूर्ती दिनांक</th>
                          <th className="px-2 py-1.5 text-right">ठेव रक्कम (₹)</th>
                          <th className="px-2 py-1.5 text-right">मुदतपूर्ती (₹)</th>
                          <th className="px-2 py-1.5 text-center">स्थिती</th>
                          <th className="px-2 py-1.5 text-center">कृती</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-100">
                        {filteredFds.map(({ acc: accItem, effStatus }, idx) => {
                          const isCurrent = selectedAccId === accItem.fdAccountID;
                          const statusCls =
                            effStatus.key === 'Matured'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : effStatus.key === 'Active'
                              ? 'bg-amber-50 text-amber-900 border-amber-300'
                              : 'bg-slate-100 text-slate-700 border-slate-200';
                          return (
                            <tr
                              key={accItem.fdAccountID}
                              onClick={() => handlePickFd(accItem)}
                              className={`cursor-pointer transition-colors ${
                                isCurrent
                                  ? 'bg-amber-100/75 hover:bg-amber-100'
                                  : idx % 2 === 0
                                  ? 'bg-white hover:bg-amber-50/80'
                                  : 'bg-[#FFFBF7] hover:bg-amber-50/80'
                              }`}
                            >
                              <td className="px-2 py-1.5 text-center font-mono text-[10px] text-[#7C4A3A]">
                                {idx + 1}
                              </td>
                              <td className="px-2 py-1.5 whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <span className="font-mono font-extrabold text-[#4A1410]">
                                    {accItem.receiptNo || accItem.accountNo}
                                  </span>
                                  {accItem.receiptNo && accItem.receiptNo !== accItem.accountNo && (
                                    <span className="text-[9.5px] font-mono px-1 rounded bg-amber-50 text-[#7C2418] border border-amber-200">
                                      {accItem.accountNo}
                                    </span>
                                  )}
                                  {(accItem.renewalCycleNo || 0) > 0 && (
                                    <span className="text-[9.5px] font-bold px-1 rounded bg-orange-100 text-[#9A3412] border border-orange-200">
                                      नूतनीकरण #{accItem.renewalCycleNo}
                                    </span>
                                  )}
                                  {accItem.isLienMarked && (
                                    <span className="text-[9.5px] font-bold px-1 rounded bg-rose-100 text-rose-800 border border-rose-200">
                                      🔒 तारण
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-2 py-1.5 font-mono font-bold text-[#9A3412]">
                                {accItem.legacyAccountNumber?.trim() || '-'}
                              </td>
                              <td className="px-2 py-1.5 max-w-[200px] truncate">
                                <span className="font-bold text-[#4A1410]">{accItem.schemeName}</span>
                                <span className="ml-1.5 text-[10px] font-mono font-bold text-[#B44814]">
                                  {accItem.interestRate}%
                                </span>
                              </td>
                              <td className="px-2 py-1.5 text-center font-mono text-[#6E493C]">
                                {formatDateDisplay(accItem.openingDate)}
                              </td>
                              <td className="px-2 py-1.5 text-center font-mono font-bold text-[#7C2418]">
                                {formatDateDisplay(accItem.maturityDate)}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono font-extrabold text-[#4A1410]">
                                ₹{fmtAmt(accItem.depositAmount || 0)}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono font-extrabold text-emerald-800">
                                ₹{(accItem.maturityAmount || 0).toLocaleString('en-IN')}
                              </td>
                              <td className="px-2 py-1.5 text-center">
                                <span
                                  className={`inline-block text-[9.5px] font-extrabold px-2 py-0.5 rounded-full border ${statusCls}`}
                                >
                                  {effStatus.label}
                                </span>
                              </td>
                              <td className="px-2 py-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handlePickFd(accItem);
                                  }}
                                  className={`px-2.5 py-1 rounded text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                                    isCurrent
                                      ? 'cbs-btn-primary text-white'
                                      : 'bg-amber-50 hover:bg-[#B44814] hover:text-white text-[#7C2418] border border-amber-300'
                                  }`}
                                >
                                  <CheckCircle className="w-3 h-3" />
                                  <span>{isCurrent ? 'निवडलेले' : 'निवडा'}</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="bg-[#FCEAE4]/55 px-4 py-2 border-t border-amber-200/80 flex justify-between items-center text-[11px] shrink-0">
                  <span className="text-[#6E493C] font-medium">
                    कोणत्याही मुदत ठेवीवर क्लिक करताच तिचे अचूक व्याज, तरतूद व मुदतपूर्ती तपशील तत्काळ लोड होतील.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMultiFdModal(false)}
                    className="px-3.5 py-1 bg-white hover:bg-amber-50 text-[#4A1410] border border-amber-300 rounded-md font-bold cursor-pointer transition-colors"
                  >
                    बंद करा (Close)
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* 🔄 Lazy Server-Searched Reopen Closed FD Account Modal */}
      {showReopenModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-3 animate-fade-in backdrop-blur-xs">
          <div className="bg-white rounded-sm shadow-2xl max-w-xl w-full border border-gray-300 overflow-hidden flex flex-col max-h-[85vh]">
            <div className="bg-primary text-white px-4 py-2.5 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-4 h-4" />
                <div>
                  <h3 className="font-bold text-sm leading-tight">
                    बंद झालेले मुदत ठेव खाते पूर्ववत करा (Reopen Closed FD)
                  </h3>
                  <p className="text-[11px] text-white/80">
                    क्लोजर व्हाउचर डिलीट झाल्यावर खाते पुन्हा सक्रिय करण्यासाठी
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowReopenModal(false)}
                className="text-white/80 hover:text-white p-1 rounded-sm transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto flex-1 text-xs">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  बंद खाते शोधा (पावती क्र., जुना FD क्र., खातेदार नाव किंवा CIF)
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={reopenSearchTerm}
                    onChange={(e) => setReopenSearchTerm(e.target.value)}
                    placeholder="उदा. 1455 किंवा खाते क्र. किंवा खातेदाराचे नाव..."
                    className="w-full border border-slate-300 rounded-sm pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:border-primary bg-white"
                    autoFocus
                  />
                </div>
              </div>

              <div className="space-y-2">
                {reopenSearching ? (
                  <div className="p-4 text-center text-slate-500 bg-slate-50 border border-slate-200 rounded-sm">
                    बंद खाती शोधत आहे...
                  </div>
                ) : allClosedAccounts.filter((a) => a.status === 'Closed').length === 0 ? (
                  <div className="p-4 text-center text-slate-500 bg-slate-50 border border-slate-200 rounded-sm">
                    {reopenSearchTerm.trim()
                      ? `'${reopenSearchTerm}' शी जुळणारे कोणतेही बंद (Closed) मुदत ठेव खाते आढळले नाही.`
                      : 'या शाखेत सध्या कोणतेही बंद (Closed) मुदत ठेव खाते आढळले नाही.'}
                  </div>
                ) : (
                  allClosedAccounts
                    .filter((a) => a.status === 'Closed')
                    .map((accItem) => {
                      const matFlag = accItem.maturityDate ? new Date(accItem.maturityDate) <= new Date() : false;
                      return (
                        <div
                          key={accItem.fdAccountID}
                          className="p-2.5 bg-amber-50/60 border border-amber-200 rounded-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 hover:bg-amber-100/60 transition"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-slate-900">
                                {accItem.receiptNo || accItem.accountNo}
                              </span>
                              {accItem.legacyAccountNumber && (
                                <span className="bg-purple-100 text-purple-800 font-bold px-1.5 py-0.5 rounded-xs text-[10px] border border-purple-200">
                                  जुना क्र: {accItem.legacyAccountNumber}
                                </span>
                              )}
                              <span className="bg-red-100 text-red-800 font-bold px-1.5 py-0.5 rounded-xs text-[10px] border border-red-200">
                                {accItem.status}
                              </span>
                            </div>
                            <div className="text-slate-800 font-bold mt-0.5">
                              {accItem.customerName || accItem.memberName || 'खातेदार'}
                              {accItem.cifNo && (
                                <span className="text-slate-500 font-mono font-normal ml-2">CIF: {accItem.cifNo}</span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              ठेव: ₹{(accItem.depositAmount || 0).toLocaleString('en-IN')} • मुदतपूर्ती:{' '}
                              {formatDateDisplay(accItem.maturityDate)} ({matFlag ? 'मुदतपूर्ण' : 'चालू'}) •{' '}
                              {accItem.schemeName}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={reopenLoading}
                            onClick={() => handleReopenAccount(accItem)}
                            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-sm text-xs shrink-0 flex items-center gap-1 cursor-pointer transition shadow-2xs disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{reopenLoading ? 'पूर्ववत होत आहे...' : 'खाते पूर्ववत करा'}</span>
                          </button>
                        </div>
                      );
                    })
                )}
              </div>
            </div>

            <div className="bg-slate-100 px-4 py-2 border-t border-slate-200 flex justify-between items-center text-xs shrink-0">
              <span className="text-[11px] text-slate-500">
                खाते पूर्ववत केल्यावर ते आपोआप क्लोजर व नूतनीकरण फॉर्मवर निवडले जाईल.
              </span>
              <button
                type="button"
                onClick={() => setShowReopenModal(false)}
                className="px-3 py-1 bg-white hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-sm font-bold cursor-pointer transition"
              >
                बंद करा (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 📋 Lazy Paginated Closed & Renewed FD History Modal (LoanCollectionMaster Receipts Modal Standard) */}
      {showClosedHistoryModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-2 sm:p-3 animate-in fade-in duration-150">
          <div className="bg-white rounded-sm shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden border border-gray-300">
            <div className="bg-primary text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4" />
                <div>
                  <h3 className="text-sm font-bold leading-tight">
                    सर्व बंद व नूतनीकरण मुदत ठेव नोंदी (Closed &amp; Renewed FD History)
                  </h3>
                  <p className="text-[11px] text-white/80">
                    एकूण नोंदी: {closedHistoryTotal} • शाखा:{' '}
                    {activeBranchObj ? activeBranchObj.branchName : `#${selectedBranchId}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowClosedHistoryModal(false);
                      onNavigate('fd-reports&reportType=RenewedFD');
                    }}
                    className="px-2.5 py-1 rounded-sm bg-white/15 hover:bg-white/25 text-white border border-white/30 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>नूतनीकरण अहवाल उघडा</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowClosedHistoryModal(false)}
                  className="text-white/80 hover:text-white p-1 rounded-sm cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="px-3.5 py-2 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={closedHistorySearch}
                  onChange={(e) => {
                    setClosedHistorySearch(e.target.value);
                    setClosedHistoryPage(1);
                  }}
                  placeholder="पावती क्र., जुना FD क्र., खातेदाराचे नाव किंवा CIF ने शोधा..."
                  className="w-full h-8 pl-8 pr-7 text-xs border border-gray-300 rounded-sm bg-white focus:outline-none focus:border-primary"
                />
                {closedHistorySearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setClosedHistorySearch('');
                      setClosedHistoryPage(1);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="text-[11px] text-gray-600 font-semibold">
                पृष्ठ <b>{closedHistoryPage}</b> / <b>{Math.max(1, Math.ceil(closedHistoryTotal / CLOSED_HISTORY_PAGE_SIZE))}</b>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-auto bg-white">
              {closedHistoryLoading ? (
                <div className="py-12 text-center text-xs font-bold text-gray-500">नोंदी लोड होत आहेत...</div>
              ) : closedHistoryItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-gray-500">
                  कोणतीही बंद किंवा नूतनीकृत मुदत ठेव नोंद आढळली नाही.
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-[11px] leading-tight">
                  <thead className="bg-[#5A1A14] text-amber-50 sticky top-0 z-10 text-[10.5px] font-bold">
                    <tr>
                      <th className="px-2.5 py-1.5">पावती / CBS क्र.</th>
                      <th className="px-2.5 py-1.5">जुना क्र.</th>
                      <th className="px-2.5 py-1.5">ठेवीदार खातेदार</th>
                      <th className="px-2.5 py-1.5">योजना</th>
                      <th className="px-2.5 py-1.5 text-center">मुदतपूर्ती दिनांक</th>
                      <th className="px-2.5 py-1.5 text-right">ठेव मुद्दल (₹)</th>
                      <th className="px-2.5 py-1.5 text-center">स्थिती</th>
                      <th className="px-2.5 py-1.5 text-center">कृती</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {closedHistoryItems.map((item) => {
                      const isRenewed = item.status === 'Renewed';
                      return (
                        <tr key={item.fdAccountID} className="hover:bg-amber-50/40">
                          <td className="px-2.5 py-1.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                            {item.receiptNo || item.accountNo}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono font-bold text-primary whitespace-nowrap">
                            {item.legacyAccountNumber || '-'}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <div className="font-bold text-gray-900">{item.customerName || item.memberName || '-'}</div>
                            {item.cifNo && <div className="text-[10px] font-mono text-gray-500">{item.cifNo}</div>}
                          </td>
                          <td className="px-2.5 py-1.5 text-gray-700">
                            {item.schemeName} ({item.interestRate}%)
                          </td>
                          <td className="px-2.5 py-1.5 text-center font-mono text-gray-700">
                            {formatDateDisplay(item.maturityDate)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono font-bold text-gray-900">
                            ₹{fmtAmt(item.depositAmount || 0)}
                          </td>
                          <td className="px-2.5 py-1.5 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                isRenewed
                                  ? 'bg-teal-50 text-teal-800 border-teal-200'
                                  : 'bg-rose-50 text-rose-800 border-rose-200'
                              }`}
                            >
                              {isRenewed ? 'नूतनीकृत (Renewed)' : 'बंद (Closed)'}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                            {!isPassingMode && item.status === 'Closed' ? (
                              <button
                                type="button"
                                disabled={reopenLoading}
                                onClick={() => handleReopenAccount(item)}
                                className="px-2 py-0.5 bg-amber-50 hover:bg-amber-600 hover:text-white text-amber-900 border border-amber-300 rounded-sm text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>पूर्ववत</span>
                              </button>
                            ) : (
                              <span className="text-gray-400 text-[10px]">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="px-4 py-2 bg-slate-50 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={closedHistoryPage <= 1 || closedHistoryLoading}
                  onClick={() => setClosedHistoryPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded-sm bg-white border border-gray-300 font-bold text-gray-700 disabled:opacity-40 cursor-pointer"
                >
                  ← मागील
                </button>
                <button
                  type="button"
                  disabled={
                    closedHistoryPage * CLOSED_HISTORY_PAGE_SIZE >= closedHistoryTotal || closedHistoryLoading
                  }
                  onClick={() => setClosedHistoryPage((p) => p + 1)}
                  className="px-2.5 py-1 rounded-sm bg-white border border-gray-300 font-bold text-gray-700 disabled:opacity-40 cursor-pointer"
                >
                  पुढील →
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowClosedHistoryModal(false)}
                className="px-3.5 py-1 bg-white hover:bg-slate-100 text-gray-700 border border-gray-300 rounded-sm font-bold cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Direct FD Receipt Print Modal */}
      {showReceiptPrintModal && printAccountData && (
        <FdReceiptPrintModal
          account={printAccountData}
          initialSide={printInitialSide}
          onClose={() => setShowReceiptPrintModal(false)}
        />
      )}
    </div>
  );
};

export default FdWithdrawalMaturity;
