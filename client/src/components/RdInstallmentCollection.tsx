import CashLedgerReflectBadge from './common/CashLedgerReflectBadge';
import BankLedgerSelect from './common/BankLedgerSelect';
import OpeningBalanceSaveSuccessModal, { OpeningBalanceSuccessModalData } from './common/OpeningBalanceSaveSuccessModal';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import { RawLedgerItem } from '../utils/bankLedgerUtils';
import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { isHeadOfficeUser } from '../utils/branchAccess';
import {
  CreditCard,
  Calendar,
  AlertTriangle,
  CheckCircle,
  XCircle,
  X,
  Coins,
  Layers,
  Save,
  Lock,
  AlertCircle,
  Printer,
  Download,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Building2,
  BookOpen,
  PlusCircle,
  ArrowLeft,
  Trash2,
  ShieldCheck,
  Search
} from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import { getCachedMasterData } from '../utils/apiCache';
import CbsDateInput from './common/CbsDateInput';

interface RdAccount {
  rdAccountID: number;
  accountNo: string;
  legacyAccountNumber?: string;
  memberCode: string;
  memberName: string;
  schemeName: string;
  installmentAmount: number;
  totalPaidInstallments: number;
  durationMonths: number;
  status: string;
  openingDate: string;
  maturityDate?: string;
  customerID?: number;
  customerId?: number;
  memberID?: number;
  memberId?: number;
  cifNo?: string;
  customerName?: string;
  totalDepositedAmount?: number;
  rdSchemeID?: number;
  schemeCode?: string;
  schemePenaltyAmount?: number;
  penaltyAmount?: number;
  gracePeriodDays?: number;
}

export interface RdScheduleRow {
  scheduleID?: number;
  rdAccountID?: number;
  installmentNo: number;
  dueDate: string;
  graceDate?: string;
  expectedAmount: number;
  status: 'Paid' | 'Pending' | 'Overdue' | 'Partial' | string;
  paidDate?: string | null;
  paidAmount: number;
  pendingAmount?: number;
  isExtended?: boolean;
  paymentMode?: string;
  overdueDays: number;
  penaltyCharged: number;
  penaltyWaived?: number;
  voucherID?: number | null;
  voucherNo?: string | null;
}

const normalizeNumericInput = (val: string): string =>
  val.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

export interface RdInstallmentCollectionProps {
  voucherId?: number;
  isPassingMode?: boolean;
  onNavigate?: (tab: string) => void;
  onClose?: () => void;
}

export default function RdInstallmentCollection({
  voucherId: propVoucherId,
  isPassingMode: propIsPassingMode,
  onNavigate,
  onClose
}: RdInstallmentCollectionProps = {}) {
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

  const [accounts, setAccounts] = useState<RdAccount[]>(() =>
    (getCachedMasterData<RdAccount[]>('/api/RdAccounts?lightweight=true') || []).filter(
      (a: any) => a.status === 'Active' || a.status === 'Matured'
    )
  );
  const [selectedAccId, setSelectedAccId] = useState('');
  const [selectedAcc, setSelectedAcc] = useState<RdAccount | null>(null);

  // Multi-RD Account Selection Modal State (CIF-First)
  const [customerMatchingRds, setCustomerMatchingRds] = useState<RdAccount[]>([]);
  const [showMultiRdModal, setShowMultiRdModal] = useState(false);
  const [multiRdCustomerInfo, setMultiRdCustomerInfo] = useState<{
    name: string;
    cifNo: string;
    customerId?: number;
  } | null>(null);
  const [noRdFoundAlert, setNoRdFoundAlert] = useState<string | null>(null);

  const { user } = useAuth();
  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];
  const isHOUser = user?.role === 'Admin' || user?.role === 'SuperAdmin' || user?.role === 'Super Admin' || user?.role === 'HeadOffice' || user?.role === 'HO_Manager';

  // Form states
  const [collectionDate, setCollectionDate] = useState<string>(activeBusinessDate);

  // Sync CBS Business Date if changed
  useEffect(() => {
    if (user?.businessDate) {
      setCollectionDate(user.businessDate.split('T')[0]);
    }
  }, [user?.businessDate]);

  const [isBulk, setIsBulk] = useState(false);
  const [count, setCount] = useState(1);
  const [depositAmount, setDepositAmount] = useState<number | ''>('');
  const [depositInputRaw, setDepositInputRaw] = useState<string | null>(null);
  const [isCustomAmount, setIsCustomAmount] = useState<boolean>(false);
  const [penaltyAmount, setPenaltyAmount] = useState(0);
  const [payMode, setPayMode] = useState('Cash');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saveSuccessModal, setSaveSuccessModal] = useState<OpeningBalanceSuccessModalData | null>(null);

  // Multi-Payment Mode States
  const [allLedgers, setAllLedgers] = useState<RawLedgerItem[]>(
    () => getCachedMasterData<RawLedgerItem[]>('/api/Ledgers') || []
  );
  const [rdSchemes, setRdSchemes] = useState<any[]>(
    () => getCachedMasterData<any[]>('/api/RdSchemes') || []
  );
  const [isCustomPenalty, setIsCustomPenalty] = useState<boolean>(false);
  const [selectedBankLedgerId, setSelectedBankLedgerId] = useState<number>(0);
  const [chequeNo, setChequeNo] = useState('');

  // Bulk Payment Mode States
  const [bulkPayMode, setBulkPayMode] = useState<'Cash' | 'Bank'>('Cash');
  const [bulkBankLedgerId, setBulkBankLedgerId] = useState<number>(0);
  const [bulkChequeNo, setBulkChequeNo] = useState('');

  const [customerSavingAccounts, setCustomerSavingAccounts] = useState<any[]>([]);
  const [loadingSavingAccounts, setLoadingSavingAccounts] = useState(false);
  const [selectedSavingAccountId, setSelectedSavingAccountId] = useState<number | ''>('');

  const [customerPigmyAccounts, setCustomerPigmyAccounts] = useState<any[]>([]);
  const [loadingPigmyAccounts, setLoadingPigmyAccounts] = useState(false);
  const [selectedPigmyAccountId, setSelectedPigmyAccountId] = useState<number | ''>('');

  // Post-Maturity / Over-Duration Confirmation Popup State
  const [postMaturityConfirmModal, setPostMaturityConfirmModal] = useState<{
    mode: 'single' | 'bulk';
    accountsInfo: Array<{
      accountNo: string;
      legacyNo?: string;
      memberName: string;
      durationMonths: number;
      paidInstallments: number;
      depositAmount: number;
    }>;
  } | null>(null);

  // Fetch GL Ledgers and RD Schemes on mount
  useEffect(() => {
    let isMounted = true;
    axios.get('/api/Ledgers')
      .then((res) => {
        if (!isMounted) return;
        setAllLedgers(Array.isArray(res.data) ? res.data : []);
      })
      .catch((e) => {
        console.error('Failed to fetch ledgers', e);
      });
    const activeBranch = user?.branchID || Number(localStorage.getItem('globalBranchId')) || 0;
    const isHo = isHeadOfficeUser(user);
    axios.get('/api/RdSchemes', {
      params: !isHo && activeBranch > 0 ? { branchId: activeBranch } : (activeBranch > 0 ? { branchId: activeBranch } : { includeAll: true })
    })
      .then((res) => {
        if (!isMounted) return;
        const list = Array.isArray(res.data) ? res.data : [];
        setRdSchemes(list);
      })
      .catch((e) => {
        console.error('Failed to fetch RD schemes', e);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  const loadCustomerLinkedAccounts = (cId?: number, preferredSavingId?: number | null, preferredPigmyId?: number | null) => {
    if (!cId) {
      setCustomerSavingAccounts([]);
      setSelectedSavingAccountId('');
      setCustomerPigmyAccounts([]);
      setSelectedPigmyAccountId('');
      return;
    }
    // Fetch Saving Accounts
    setLoadingSavingAccounts(true);
    axios.get(`/api/SavingAccounts?customerId=${cId}`)
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : [];
        const active = list.filter((s: any) => {
          const st = String(s.status ?? 'Active').trim().toLowerCase();
          return st === 'active' || (preferredSavingId && Number(s.savingAccountID) === Number(preferredSavingId));
        });
        setCustomerSavingAccounts(active);
        if (preferredSavingId && active.some((s: any) => Number(s.savingAccountID) === Number(preferredSavingId))) {
          setSelectedSavingAccountId(Number(preferredSavingId));
        } else if (active.length > 0) {
          setSelectedSavingAccountId(active[0].savingAccountID);
        } else {
          setSelectedSavingAccountId('');
        }
      })
      .catch(err => {
        console.error('Error fetching saving accounts', err);
        setCustomerSavingAccounts([]);
        setSelectedSavingAccountId('');
      })
      .finally(() => setLoadingSavingAccounts(false));

    // Fetch Pigmy Accounts
    setLoadingPigmyAccounts(true);
    axios.get(`/api/PigmyAccounts/Customer/${cId}`)
      .then(res => {
        const list = Array.isArray(res.data) ? res.data : [];
        const active = list.filter((p: any) => {
          const st = String(p.status ?? 'Active').trim().toLowerCase();
          return st === 'active' || (p.totalDepositedAmount || 0) > 0 || (preferredPigmyId && Number(p.pigmyAccountID) === Number(preferredPigmyId));
        });
        setCustomerPigmyAccounts(active);
        if (preferredPigmyId && active.some((p: any) => Number(p.pigmyAccountID) === Number(preferredPigmyId))) {
          setSelectedPigmyAccountId(Number(preferredPigmyId));
        } else if (active.length > 0) {
          setSelectedPigmyAccountId(active[0].pigmyAccountID);
        } else {
          setSelectedPigmyAccountId('');
        }
      })
      .catch(err => {
        console.error('Error fetching pigmy accounts', err);
        setCustomerPigmyAccounts([]);
        setSelectedPigmyAccountId('');
      })
      .finally(() => setLoadingPigmyAccounts(false));
  };

  // Bulk States
  const [bulkRows, setBulkRows] = useState<{ [key: number]: { count: number; penalty: number; selected: boolean } }>({});

  // Installment Schedule States
  const [schedule, setSchedule] = useState<RdScheduleRow[]>([]);
  const [loadingSchedule, setLoadingSchedule] = useState<boolean>(false);
  const [showScheduleModal, setShowScheduleModal] = useState<boolean>(false);
  const [isInlineScheduleOpen, setIsInlineScheduleOpen] = useState<boolean>(false);
  const [showVoucherPreview, setShowVoucherPreview] = useState<boolean>(true);
  const [bulkSearch, setBulkSearch] = useState<string>('');

  const fetchSchedule = async (accountId: number) => {
    if (!accountId) {
      setSchedule([]);
      return;
    }
    setLoadingSchedule(true);
    try {
      const res = await axios.get(`/api/RdAccounts/${accountId}/schedule`);
      setSchedule(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Failed to fetch RD schedule', err);
      setSchedule([]);
    } finally {
      setLoadingSchedule(false);
    }
  };

  const getAccountSchemePenaltyInfo = (acc: RdAccount | null | undefined): { ratePer100: number; graceDays: number } => {
    if (!acc) return { ratePer100: 0, graceDays: 5 };
    const matchedScheme = rdSchemes.find(
      (s: any) =>
        (acc.rdSchemeID && Number(s.rdSchemeID) === Number(acc.rdSchemeID)) ||
        (acc.schemeName && String(s.schemeName).trim() === String(acc.schemeName).trim())
    );
    const rawRate =
      matchedScheme && matchedScheme.penaltyAmount !== undefined && matchedScheme.penaltyAmount !== null
        ? Number(matchedScheme.penaltyAmount)
        : acc.schemePenaltyAmount !== undefined && acc.schemePenaltyAmount !== null
        ? Number(acc.schemePenaltyAmount)
        : acc.penaltyAmount !== undefined && acc.penaltyAmount !== null
        ? Number(acc.penaltyAmount)
        : 0;
    const rawGrace =
      matchedScheme && Number(matchedScheme.gracePeriodDays) > 0
        ? Number(matchedScheme.gracePeriodDays)
        : Number(acc.gracePeriodDays) > 0
        ? Number(acc.gracePeriodDays)
        : 5;
    return {
      ratePer100: Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 0,
      graceDays: rawGrace,
    };
  };

  const calculateOverduePenalty = (acc: RdAccount | null | undefined, effDateStr?: string): number => {
    if (!acc) return 0;
    const { ratePer100, graceDays } = getAccountSchemePenaltyInfo(acc);
    // १. जर योजनेचा थकीत दंड दर ० किंवा त्यापेक्षा कमी असेल, तर दंड पूर्णपणे ०!
    if (ratePer100 <= 0) {
      return 0;
    }

    // २. संगणकाच्या System Date ऐवजी हप्ता भरणा तारीख (collectionDate / activeBusinessDate) वापरा
    const dateStr = effDateStr || collectionDate || activeBusinessDate;
    const refDate = dateStr ? new Date(`${dateStr}T00:00:00`) : new Date(`${activeBusinessDate}T00:00:00`);
    if (isNaN(refDate.getTime()) || !acc.openingDate) return 0;

    const openDate = new Date(acc.openingDate);
    if (isNaN(openDate.getTime())) return 0;

    const paidCount = Math.max(0, Number(acc.totalPaidInstallments) || 0);
    const duration = Math.max(1, Number(acc.durationMonths) || 12);

    let overdueMonths = 0;
    const nextInstIdx = paidCount;
    if (nextInstIdx < duration) {
      const dueDate = new Date(openDate.getFullYear(), openDate.getMonth() + nextInstIdx, openDate.getDate());
      const graceCutoff = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate() + graceDays);
      if (refDate > graceCutoff) {
        overdueMonths = Math.max(
          1,
          (refDate.getFullYear() - dueDate.getFullYear()) * 12 + (refDate.getMonth() - dueDate.getMonth())
        );
      }
    }

    if (overdueMonths <= 0) return 0;

    return Math.round((acc.installmentAmount / 100) * ratePer100 * overdueMonths);
  };

  const selectRdAccount = (acc: RdAccount) => {
    setSelectedAccId(acc.rdAccountID.toString());
    setSelectedAcc(acc);
    setCount(1);
    setDepositAmount(acc.installmentAmount || '');
    setDepositInputRaw(null);
    setIsCustomAmount(false);
    setIsCustomPenalty(false);
    fetchSchedule(acc.rdAccountID);

    const cId = acc.customerID || acc.customerId;
    loadCustomerLinkedAccounts(cId);

    if (acc) {
      setPenaltyAmount(calculateOverduePenalty(acc, collectionDate || activeBusinessDate));
    } else {
      setSchedule([]);
    }
  };

  // Re-evaluate auto penalty when scheme master list or collectionDate updates (unless passing mode or manually overridden)
  useEffect(() => {
    if (!isPassingMode && selectedAcc && !isCustomPenalty) {
      setPenaltyAmount(calculateOverduePenalty(selectedAcc, collectionDate || activeBusinessDate));
    }
  }, [selectedAcc, rdSchemes, collectionDate, activeBusinessDate, isPassingMode, isCustomPenalty]);

  const handlePrintSchedule = () => {
    if (!selectedAcc || schedule.length === 0) return;
    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) {
      alert('पॉप-अप ब्लॉक केले आहे. कृपया ब्राऊझर पॉप-अपला परवानगी द्या.');
      return;
    }

    const totalExp = schedule.reduce((sum, r) => sum + (r.expectedAmount || 0), 0);
    const totalPaid = schedule.reduce((sum, r) => sum + (r.paidAmount || 0), 0);
    const totalPenalty = schedule.reduce((sum, r) => sum + (r.penaltyCharged || 0), 0);

    const rowsHtml = schedule.map((s) => {
      const isPaid = s.status === 'Paid';
      const isPartial = s.status === 'Partial';
      const isOverdue = s.status === 'Overdue';
      const statusText = isPaid ? 'जमा (Paid)' : isPartial ? 'अंशतः (Partial)' : isOverdue ? 'थकीत (Overdue)' : 'देय (Pending)';
      const statusColor = isPaid ? '#166534' : isPartial ? '#c2410c' : isOverdue ? '#991b1b' : '#854d0e';
      const paidDateStr = s.paidDate ? new Date(s.paidDate).toLocaleDateString('en-GB') : '-';
      const dueDateStr = s.dueDate ? new Date(s.dueDate).toLocaleDateString('en-GB') : '-';

      return `
        <tr>
          <td style="text-align: center; font-weight: bold; border: 1px solid #333; padding: 4px 6px;">#${s.installmentNo}</td>
          <td style="text-align: center; border: 1px solid #333; padding: 4px 6px;">${dueDateStr}</td>
          <td style="text-align: right; border: 1px solid #333; padding: 4px 6px;">₹ ${Number(s.expectedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
          <td style="text-align: center; border: 1px solid #333; padding: 4px 6px;">${paidDateStr}</td>
          <td style="text-align: right; font-weight: bold; color: ${isPaid ? '#166534' : isPartial ? '#c2410c' : '#000'}; border: 1px solid #333; padding: 4px 6px;">${s.paidAmount > 0 ? '₹ ' + Number(s.paidAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-'}</td>
          <td style="text-align: center; border: 1px solid #333; padding: 4px 6px;">${s.overdueDays > 0 ? s.overdueDays + ' दिवस' : '-'}</td>
          <td style="text-align: right; border: 1px solid #333; padding: 4px 6px;">${s.penaltyCharged > 0 ? '₹ ' + Number(s.penaltyCharged).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-'}</td>
          <td style="text-align: center; font-family: monospace; border: 1px solid #333; padding: 4px 6px;">${s.voucherNo || (isPaid ? 'जमा' : isPartial ? 'अंशतः' : '-')}</td>
          <td style="text-align: center; font-weight: bold; color: ${statusColor}; border: 1px solid #333; padding: 4px 6px;">${statusText}</td>
        </tr>
      `;
    }).join('');

    const htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>आरडी हप्ता वेळापत्रक - ${selectedAcc.accountNo}</title>
        <style>
          body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 20px; font-size: 12px; color: #111; }
          .header { text-align: center; margin-bottom: 16px; border-bottom: 2px solid #000; padding-bottom: 10px; }
          .header h2 { margin: 0 0 4px 0; font-size: 18px; color: #7C2418; }
          .header p { margin: 0; font-size: 13px; font-weight: bold; }
          .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 14px; background: #f8fafc; padding: 10px; border: 1px solid #cbd5e1; }
          table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11px; }
          th { background: #e2e8f0; border: 1px solid #333; padding: 6px; font-weight: bold; text-align: center; }
          tfoot tr td { font-weight: bold; background: #f1f5f9; border: 1px solid #333; padding: 6px; }
          @media print {
            body { padding: 0; }
            .no-print { display: none; }
          }
        </style>
      </head>
      <body>
        <div class="no-print" style="margin-bottom: 12px; text-align: right;">
          <button onclick="window.print()" style="padding: 6px 14px; background: #B44814; color: #fff; font-weight: bold; border: none; border-radius: 4px; cursor: pointer;">🖨️ प्रिंट करा (Print)</button>
        </div>
        <div class="header">
          <h2>आरडी हप्ता परतफेड वेळापत्रक (RD Installment Schedule)</h2>
          <p>खाते क्रमांक: ${selectedAcc.accountNo} ${selectedAcc.legacyAccountNumber ? `(जुने आरडी क्र: ${selectedAcc.legacyAccountNumber})` : ''}</p>
        </div>
        <div class="info-grid">
          <div><strong>खातेदार नाव:</strong> ${selectedAcc.memberName || selectedAcc.customerName || '-'}</div>
          <div><strong>योजना:</strong> ${selectedAcc.schemeName || '-'}</div>
          <div><strong>मासिक हप्ता:</strong> ₹ ${Number(selectedAcc.installmentAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
          <div><strong>कालावधी व प्रगती:</strong> ${selectedAcc.totalPaidInstallments} / ${selectedAcc.durationMonths} महिने</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>हप्ता क्र.</th>
              <th>देय दिनांक</th>
              <th>अपेक्षित हप्ता (₹)</th>
              <th>भरणा दिनांक</th>
              <th>भरलेली रक्कम (₹)</th>
              <th>विलंब दिवस</th>
              <th>दंड आकारणी (₹)</th>
              <th>व्हाउचर क्र.</th>
              <th>स्थिती</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="2" style="text-align: right;">एकूण बेरीज:</td>
              <td style="text-align: right;">₹ ${totalExp.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
              <td>-</td>
              <td style="text-align: right; color: #166534;">₹ ${totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
              <td>-</td>
              <td style="text-align: right;">₹ ${totalPenalty.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
              <td colspan="2"></td>
            </tr>
          </tfoot>
        </table>
        <div style="margin-top: 24px; display: flex; justify-content: space-between; font-size: 11px;">
          <div>दिनांक: ${new Date().toLocaleDateString('en-GB')}</div>
          <div>कॅशियर / ऑपरेटर स्वाक्षरी</div>
        </div>
      </body>
      </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  const handleExportScheduleCsv = () => {
    if (!selectedAcc || schedule.length === 0) return;
    const headers = ['हप्ता क्र.', 'देय दिनांक', 'अपेक्षित हप्ता', 'भरणा दिनांक', 'भरलेली रक्कम', 'विलंब दिवस', 'दंड आकारणी', 'व्हाउचर क्र.', 'स्थिती'];
    const rows = schedule.map((s) => [
      s.installmentNo,
      s.dueDate ? new Date(s.dueDate).toLocaleDateString('en-GB') : '',
      s.expectedAmount || 0,
      s.paidDate ? new Date(s.paidDate).toLocaleDateString('en-GB') : '',
      s.paidAmount || 0,
      s.overdueDays || 0,
      s.penaltyCharged || 0,
      s.voucherNo || (s.status === 'Paid' ? 'जमा' : s.status === 'Partial' ? 'अंशतः' : ''),
      s.status === 'Paid' ? 'जमा (Paid)' : s.status === 'Partial' ? 'अंशतः (Partial)' : s.status === 'Overdue' ? 'थकीत (Overdue)' : 'देय (Pending)'
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `RD_Schedule_${selectedAcc.accountNo}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const fetchAccounts = async () => {
    try {
      const params = new URLSearchParams(window.location.search);
      let cifStr = params.get('cifNo') || params.get('cif');
      let customerIdStr = params.get('customerId') || params.get('customerID');
      let memberIdStr = params.get('memberId') || params.get('memberID');
      let entityIdStr = params.get('entityId');
      let rdAccountIdStr = params.get('rdAccountId') || params.get('id');
      let customerNameStr = params.get('customerName');

      // Also read from universal sessionStorage bridge
      if (!cifStr && !customerIdStr && !memberIdStr && !rdAccountIdStr && !entityIdStr) {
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
            }
          }
        } catch (e) {
          console.error('Failed to read sessionStorage transfer:', e);
        }
      }

      const getAccCustId = (a: any) => Number(a.customerID ?? a.customerId ?? a.CustomerID ?? 0);
      const getAccMemId = (a: any) => Number(a.memberID ?? a.memberId ?? a.MemberID ?? 0);
      const getAccCif = (a: any) => String(a.cifNo ?? a.CIFNo ?? a.cif ?? '').trim().toUpperCase();

      const cId = customerIdStr ? parseInt(customerIdStr, 10) : 0;
      const mId = memberIdStr ? parseInt(memberIdStr, 10) : 0;
      const targetAccId = rdAccountIdStr ? parseInt(rdAccountIdStr, 10) : (entityIdStr ? parseInt(entityIdStr, 10) : 0);
      let fastTrackDone = false;

      // ⚡ FAST-TRACK 1: Direct targeted account ID lookup (~15-20ms)
      if (targetAccId > 0) {
        try {
          const singleRes = await axios.get(`/api/RdAccounts/${targetAccId}`);
          const accData = singleRes.data?.AccountDetails || singleRes.data;
          if (accData && accData.rdAccountID) {
            selectRdAccount(accData);
            setAccounts([accData]);
            setCustomerMatchingRds([accData]);
            fastTrackDone = true;
          }
        } catch (err) {
          console.warn('Fast-track targeted RD account lookup failed, falling back', err);
        }
      }
      // ⚡ FAST-TRACK 2: Direct targeted customer / member ID lookup (~20-30ms)
      else if (cId > 0 || mId > 0) {
        try {
          const queryParam = cId > 0 ? `customerId=${cId}` : `memberId=${mId}`;
          const custRes = await axios.get(`/api/RdAccounts?${queryParam}`);
          const custAccounts: RdAccount[] = (custRes.data || []).filter((a: any) => a.status === 'Active' || a.status === 'Matured');
          if (custAccounts.length > 0) {
            setAccounts(custAccounts);
            if (custAccounts.length === 1) {
              selectRdAccount(custAccounts[0]);
              setCustomerMatchingRds(custAccounts);
              setNoRdFoundAlert(null);
            } else {
              setCustomerMatchingRds(custAccounts);
              const custName = customerNameStr || custAccounts[0].customerName || custAccounts[0].memberName || 'खातेदार';
              const primaryCif = cifStr || custAccounts[0].cifNo || '-';
              setMultiRdCustomerInfo({
                name: custName,
                cifNo: primaryCif,
                customerId: cId || getAccCustId(custAccounts[0])
              });
              setShowMultiRdModal(true);
              setNoRdFoundAlert(null);
            }
            fastTrackDone = true;
          }
        } catch (err) {
          console.warn('Fast-track customer RD lookup failed, falling back', err);
        }
      }

      // Background loading of full accounts list for dropdown searches
      axios.get('/api/RdAccounts?lightweight=true').then(res => {
        const active: RdAccount[] = (res.data || []).filter((a: any) => a.status === 'Active' || a.status === 'Matured');
        setAccounts(prev => {
          if (prev.length > 0 && fastTrackDone) {
            return active;
          }
          return active;
        });

        // If fast-track did not trigger, process in-memory
        if (!fastTrackDone && (cifStr || customerIdStr || memberIdStr || entityIdStr || rdAccountIdStr)) {
          const cleanCif = cifStr ? cifStr.trim().toUpperCase() : '';
          const cleanDigits = cleanCif ? cleanCif.replace(/\D/g, '') : '';

          let matched: RdAccount[] = [];

          if (targetAccId > 0) {
            matched = active.filter((a: any) => a.rdAccountID === targetAccId || a.memberID === targetAccId);
          } else if (cleanCif) {
            matched = active.filter((a: any) => {
              const aCif = getAccCif(a);
              if (!aCif) return false;
              if (aCif === cleanCif) return true;
              if (cleanDigits && aCif.replace(/\D/g, '') === cleanDigits) return true;
              return false;
            });
          } else if (cId > 0) {
            matched = active.filter((a: any) => getAccCustId(a) === cId);
          } else if (mId > 0) {
            matched = active.filter((a: any) => getAccMemId(a) === mId || getAccCustId(a) === mId);
          }

          if (matched.length === 1) {
            selectRdAccount(matched[0]);
            setCustomerMatchingRds(matched);
            setNoRdFoundAlert(null);
          } else if (matched.length > 1) {
            setCustomerMatchingRds(matched);
            const custName = customerNameStr || matched[0].customerName || matched[0].memberName || 'खातेदार';
            const primaryCif = cleanCif || getAccCif(matched[0]) || '-';
            setMultiRdCustomerInfo({
              name: custName,
              cifNo: primaryCif,
              customerId: cId || getAccCustId(matched[0])
            });
            setShowMultiRdModal(true);
            setNoRdFoundAlert(null);
          } else {
            setCustomerMatchingRds([]);
            const identifier = cleanCif ? `CIF: ${cleanCif}` : (cId ? `ID: ${cId}` : `Member: ${mId}`);
            setNoRdFoundAlert(`निवडलेल्या खातेदाराचे (${customerNameStr || identifier}) कोणतेही सक्रिय आरडी खाते आढळले नाही.`);
          }
        }
      }).catch(err => {
        console.error('Error fetching full RD accounts list', err);
      });
    } catch (err) {
      console.error('Error fetching RD accounts', err);
    }
  };

  useEffect(() => {
    fetchAccounts();
  }, []);

  useEffect(() => {
    if (isPassingMode && voucherId) {
      loadPassingInstallment(voucherId);
    }
  }, [isPassingMode, voucherId]);

  const loadPassingInstallment = async (vId: number) => {
    setPassingLoading(true);
    try {
      const res = await axios.get(`/api/RdAccounts/installment-by-voucher/${vId}`);
      const { rdAccount, installmentDetails, voucher } = res.data;
      setPassingVoucherData(voucher);

      if (rdAccount) {
        const normalizedRd: RdAccount = {
          ...rdAccount,
          memberName: rdAccount.memberName || rdAccount.customerName || ''
        };
        setSelectedAccId(rdAccount.rdAccountID.toString());
        setSelectedAcc(normalizedRd);
        fetchSchedule(rdAccount.rdAccountID);
        loadCustomerLinkedAccounts(
          rdAccount.customerID || rdAccount.customerId,
          installmentDetails?.sourceSavingAccountID,
          installmentDetails?.sourcePigmyAccountID
        );
      }
      if (installmentDetails) {
        const instCnt = installmentDetails.installmentCount || 1;
        setCount(instCnt);
        setPenaltyAmount(installmentDetails.penaltyAmount || 0);
        if (installmentDetails.collectionDate) {
          setCollectionDate(String(installmentDetails.collectionDate).split('T')[0]);
        }
        if (typeof installmentDetails.depositAmount === 'number' && installmentDetails.depositAmount > 0) {
          setDepositAmount(installmentDetails.depositAmount);
          const expectedStd = (rdAccount?.installmentAmount || 0) * instCnt;
          setIsCustomAmount(Math.abs(installmentDetails.depositAmount - expectedStd) > 0.01);
        } else if (rdAccount?.installmentAmount) {
          setDepositAmount(rdAccount.installmentAmount * instCnt);
          setIsCustomAmount(false);
        }
        if (installmentDetails.paymentMode) {
          setPayMode(installmentDetails.paymentMode);
        }
        if (installmentDetails.bankLedgerID) {
          setSelectedBankLedgerId(Number(installmentDetails.bankLedgerID) || 0);
        }
      }
    } catch (err: any) {
      console.error('Error loading RD installment voucher:', err);
      alert('आरडी हप्ता व्हाउचर लोड करताना त्रुटी आली: ' + (err.response?.data?.message || err.message));
    } finally {
      setPassingLoading(false);
    }
  };

  const handlePassVoucher = async () => {
    if (!voucherId) return;
    if (!window.confirm('आपण खात्रीपूर्वक हे आरडी हप्ता व्हाउचर मंजूर व पास करू इच्छिता?')) return;
    setPassingActionLoading(true);
    try {
      const approverId = Number((user as any)?.userID || (user as any)?.userId || 1);
      await axios.post('/api/VoucherPosting/Post', {
        voucherIds: [voucherId],
        approvedBy: approverId > 0 ? approverId : 1
      });
      alert('व्हाउचर यशस्वीरीत्या मंजूर व पास करण्यात आले!');
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      const msg = typeof err.response?.data === 'string'
        ? err.response.data
        : (err.response?.data?.message || err.message);
      alert('व्हाउचर पास करताना त्रुटी: ' + msg);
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
      const rejectUserId = Number((user as any)?.userID || (user as any)?.userId || 1);
      await axios.delete(`/api/VoucherPosting/${voucherId}`, {
        data: {
          reason: rejectReason.trim(),
          userID: rejectUserId > 0 ? rejectUserId : 1,
          username: user?.username || (user as any)?.fullName || 'Checker',
          userRole: user?.role || 'Admin'
        }
      });
      alert('व्हाउचर यशस्वीरित्या नामंजूर / रद्द करण्यात आले!');
      setRejectModalOpen(false);
      if (onNavigate) {
        onNavigate('voucher-posting');
      } else {
        window.location.href = '/?tab=voucher-posting';
      }
    } catch (err: any) {
      const msg = typeof err.response?.data === 'string'
        ? err.response.data
        : (err.response?.data?.message || err.message);
      alert('व्हाउचर रद्द करताना त्रुटी: ' + msg);
    } finally {
      setPassingActionLoading(false);
    }
  };

  const handleAccountChange = (e: any) => {
    const val = e?.target?.value ?? e;
    setSelectedAccId(val);
    const acc = accounts.find((a) => a.rdAccountID === parseInt(val, 10)) || null;
    if (acc) {
      selectRdAccount(acc);
    } else {
      setSelectedAcc(null);
      setCount(1);
      setDepositAmount('');
      setIsCustomAmount(false);
      setSchedule([]);
      setPenaltyAmount(0);
      loadCustomerLinkedAccounts(undefined);
    }
  };

  // Initialize Bulk Rows when mode changes
  useEffect(() => {
    if (isBulk && accounts.length > 0) {
      const initial: typeof bulkRows = {};
      accounts.forEach((acc) => {
        const penalty = calculateOverduePenalty(acc, collectionDate || activeBusinessDate);

        initial[acc.rdAccountID] = {
          count: 1,
          penalty: penalty,
          selected: false,
        };
      });
      setBulkRows(initial);
    }
  }, [isBulk, accounts, rdSchemes, collectionDate, activeBusinessDate]);

  const handleBulkRowChange = (id: number, field: string, val: any) => {
    setBulkRows((prev) => ({
      ...prev,
      [id]: {
        ...prev[id],
        [field]: val,
      },
    }));
  };

  const handleSelectAllBulk = (checked: boolean) => {
    setBulkRows((prev) => {
      const updated = { ...prev };
      Object.keys(updated).forEach((idStr) => {
        const id = Number(idStr);
        updated[id] = { ...updated[id], selected: checked };
      });
      return updated;
    });
  };

  const getLiveAllocationPreview = () => {
    if (!selectedAcc || !depositAmount || typeof depositAmount !== 'number' || depositAmount <= 0) return null;
    const pending = schedule
      .filter(s => s.status !== 'Paid')
      .sort((a, b) => a.installmentNo - b.installmentNo);

    let rem = depositAmount;
    const allocations: { instNo: number; exp: number; currentlyPaid: number; thisAlloc: number; newTotalPaid: number; newStatus: string; isExtended?: boolean }[] = [];

    for (const s of pending) {
      if (rem <= 0.009) break;
      const expAmt = s.expectedAmount || selectedAcc.installmentAmount;
      const dueForThis = Math.max(0, expAmt - (s.paidAmount || 0));
      if (dueForThis <= 0.009) continue;
      const alloc = Math.min(rem, dueForThis);
      rem = Math.max(0, Number((rem - alloc).toFixed(2)));
      const newTotal = Number(((s.paidAmount || 0) + alloc).toFixed(2));
      const newStatus = (newTotal >= expAmt - 0.01) ? 'Paid' : 'Partial';
      allocations.push({
        instNo: s.installmentNo,
        exp: expAmt,
        currentlyPaid: s.paidAmount || 0,
        thisAlloc: alloc,
        newTotalPaid: newTotal,
        newStatus,
        isExtended: s.installmentNo > (selectedAcc.durationMonths || 0)
      });
    }

    // Preview dynamically appended post-maturity / over-duration installments (#25, #26...) if rem > 0
    if (rem > 0.009 && selectedAcc.installmentAmount > 0) {
      let nextInstNo = schedule.length > 0
        ? Math.max(...schedule.map(s => s.installmentNo))
        : Math.max(selectedAcc.totalPaidInstallments || 0, selectedAcc.durationMonths || 0);

      let safetyGuard = 0;
      while (rem > 0.009 && safetyGuard < 120) {
        safetyGuard++;
        nextInstNo++;
        const expAmt = selectedAcc.installmentAmount;
        const alloc = Math.min(rem, expAmt);
        rem = Math.max(0, Number((rem - alloc).toFixed(2)));
        const newStatus = (alloc >= expAmt - 0.01) ? 'Paid' : 'Partial';
        allocations.push({
          instNo: nextInstNo,
          exp: expAmt,
          currentlyPaid: 0,
          thisAlloc: alloc,
          newTotalPaid: alloc,
          newStatus,
          isExtended: nextInstNo > (selectedAcc.durationMonths || 0)
        });
      }
    }

    if (allocations.length === 0) return null;
    return { allocations, remainingUnallocated: rem };
  };

  const isAccountOverMaturityOrDuration = (acc: RdAccount, addPrincipal: number, effCollDate: string): boolean => {
    const duration = acc.durationMonths || 0;
    const instAmt = acc.installmentAmount || 0;
    const contractTarget = duration * instAmt;
    const currentDeposited = typeof acc.totalDepositedAmount === 'number'
      ? acc.totalDepositedAmount
      : (schedule.length > 0
          ? schedule.reduce((sum, s) => sum + (s.paidAmount || 0), 0)
          : (acc.totalPaidInstallments || 0) * instAmt);

    if (String(acc.status || '').toLowerCase() === 'matured') return true;
    if (duration > 0 && (acc.totalPaidInstallments || 0) >= duration) return true;
    if (contractTarget > 0 && (currentDeposited + addPrincipal) > contractTarget + 0.01) return true;
    if (acc.maturityDate && effCollDate) {
      const matDateStr = acc.maturityDate.split('T')[0];
      if (matDateStr && effCollDate >= matDateStr) return true;
    }
    return false;
  };

  const executeSingleCollection = async (allowPostMaturity: boolean) => {
    if (!selectedAcc) return;
    const effectivePrincipal = (typeof depositAmount === 'number' && depositAmount > 0)
      ? depositAmount
      : (selectedAcc.installmentAmount * count);

    setLoading(true);
    setError('');
    setSuccess('');
    try {
      const qParams = new URLSearchParams({
        count: count.toString(),
        penaltyAmount: penaltyAmount.toString(),
        payMode: payMode,
        collectionDate: collectionDate || activeBusinessDate,
        depositAmount: effectivePrincipal.toString(),
        allowPostMaturity: allowPostMaturity ? 'true' : 'false'
      });
      if (payMode === 'Bank' && Number(selectedBankLedgerId) > 0) {
        qParams.append('bankLedgerId', String(selectedBankLedgerId));
        if (chequeNo.trim()) qParams.append('chequeNo', chequeNo.trim());
      } else if (payMode === 'Saving' && selectedSavingAccountId) {
        qParams.append('sourceSavingAccountId', selectedSavingAccountId.toString());
      } else if (payMode === 'Pigmy' && selectedPigmyAccountId) {
        qParams.append('sourcePigmyAccountId', selectedPigmyAccountId.toString());
      }

      const res = await axios.post(
        `/api/RdAccounts/${selectedAcc.rdAccountID}/CollectInstallment?${qParams.toString()}`
      );
      const allocList = res.data?.allocation || res.data?.Allocation;
      const modeLabel = payMode === 'Cash' ? 'रोख' : payMode === 'Bank' ? 'बँक ट्रान्सफर' : payMode === 'Saving' ? 'बचत वर्ग' : 'पिग्मी वर्ग';
      const totalCollected = Number(effectivePrincipal || 0) + Number(penaltyAmount || 0);
      setSaveSuccessModal({
        title: 'आरडी हप्ता यशस्वीरित्या जमा झाला!',
        subtitle: Array.isArray(allocList) && allocList.length > 0 ? allocList.join(' | ') : undefined,
        details: [
          ...(selectedAcc.customerName || selectedAcc.memberName ? [{ label: 'खातेदार', value: String(selectedAcc.customerName || selectedAcc.memberName) }] : []),
          { label: 'खाते क्र.', value: String(selectedAcc.accountNo), mono: true },
          { label: 'माध्यम', value: modeLabel },
        ],
        amountLabel: 'जमा रक्कम',
        amountValue: `₹${totalCollected.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
      });

      setPostMaturityConfirmModal(null);
      setSelectedAccId('');
      setSelectedAcc(null);
      setSchedule([]);
      setCount(1);
      setDepositAmount('');
      setDepositInputRaw(null);
      setIsCustomAmount(false);
      setPenaltyAmount(0);
      setChequeNo('');
      setCustomerSavingAccounts([]);
      setSelectedSavingAccountId('');
      setCustomerPigmyAccounts([]);
      setSelectedPigmyAccountId('');
      fetchAccounts();
    } catch (err: any) {
      if (err.response?.data?.code === 'POST_MATURITY_CONFIRMATION_REQUIRED' && selectedAcc) {
        setPostMaturityConfirmModal({
          mode: 'single',
          accountsInfo: [{
            accountNo: selectedAcc.accountNo,
            legacyNo: selectedAcc.legacyAccountNumber || (selectedAcc as any).LegacyAccountNumber,
            memberName: selectedAcc.memberName || selectedAcc.customerName || '-',
            durationMonths: selectedAcc.durationMonths,
            paidInstallments: selectedAcc.totalPaidInstallments,
            depositAmount: effectivePrincipal
          }]
        });
        return;
      }
      const errText = typeof err.response?.data === 'string' ? err.response.data : err.response?.data?.message || 'हप्ता संकलन करताना त्रुटी आली.';
      setError(errText);
    } finally {
      setLoading(false);
    }
  };

  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAcc) {
      setError('कृपया आरडी खाते निवडा.');
      return;
    }

    const effectivePrincipal = (typeof depositAmount === 'number' && depositAmount > 0)
      ? depositAmount
      : (selectedAcc.installmentAmount * count);

    if (effectivePrincipal <= 0) {
      setError('हप्ता मुद्दल रक्कम शून्य किंवा उणे असू शकत नाही.');
      return;
    }

    const totalPayable = effectivePrincipal + penaltyAmount;

    // Mode-specific validations
    if (payMode === 'Bank') {
      if (!selectedBankLedgerId || Number(selectedBankLedgerId) <= 0) {
        setError('बँक ट्रान्सफरसाठी कृपया बँक जी.एल. खाते (Bank GL Account) निवडा.');
        return;
      }
    } else if (payMode === 'Saving') {
      if (!selectedSavingAccountId) {
        setError('कृपया बचत खाते निवडा.');
        return;
      }
      const sAcc = customerSavingAccounts.find(s => s.savingAccountID === Number(selectedSavingAccountId));
      const avail = Math.max(0, (sAcc?.currentBalance || 0) - (sAcc?.lienAmount || 0) - (sAcc?.minimumBalance || 0));
      if (totalPayable > avail + 0.01) {
        setError(`बचत खात्यात अपुरी शिल्लक आहे! आवश्यक: ₹${totalPayable.toFixed(2)}, उपलब्ध: ₹${avail.toFixed(2)}`);
        return;
      }
    } else if (payMode === 'Pigmy') {
      if (!selectedPigmyAccountId) {
        setError('कृपया पिग्मी खाते निवडा.');
        return;
      }
      const pAcc = customerPigmyAccounts.find(p => p.pigmyAccountID === Number(selectedPigmyAccountId));
      const avail = Math.max(0, (pAcc?.totalDepositedAmount || 0) - (pAcc?.totalWithdrawnAmount || 0) - (pAcc?.lienAmount || 0));
      if (totalPayable > avail + 0.01) {
        setError(`पिग्मी खात्यात अपुरी शिल्लक आहे! आवश्यक: ₹${totalPayable.toFixed(2)}, उपलब्ध: ₹${avail.toFixed(2)}`);
        return;
      }
    }

    const effCollDate = collectionDate || activeBusinessDate;
    if (isAccountOverMaturityOrDuration(selectedAcc, effectivePrincipal, effCollDate)) {
      setError('');
      setPostMaturityConfirmModal({
        mode: 'single',
        accountsInfo: [{
          accountNo: selectedAcc.accountNo,
          legacyNo: selectedAcc.legacyAccountNumber || (selectedAcc as any).LegacyAccountNumber,
          memberName: selectedAcc.memberName || selectedAcc.customerName || '-',
          durationMonths: selectedAcc.durationMonths,
          paidInstallments: selectedAcc.totalPaidInstallments,
          depositAmount: effectivePrincipal
        }]
      });
      return;
    }

    await executeSingleCollection(false);
  };

  const executeBulkCollection = async (allowPostMaturity: boolean) => {
    const selectedIds = Object.keys(bulkRows)
      .map(Number)
      .filter((id) => bulkRows[id]?.selected);

    if (selectedIds.length === 0) return;

    setLoading(true);
    setError('');
    setSuccess('');
    try {
      let successCount = 0;
      for (const id of selectedIds) {
        const row = bulkRows[id];
        const qParams = new URLSearchParams({
          count: String(row.count),
          penaltyAmount: String(row.penalty),
          payMode: bulkPayMode,
          collectionDate: collectionDate || activeBusinessDate,
          allowPostMaturity: allowPostMaturity ? 'true' : 'false'
        });
        if (bulkPayMode === 'Bank' && Number(bulkBankLedgerId) > 0) {
          qParams.append('bankLedgerId', String(bulkBankLedgerId));
          if (bulkChequeNo.trim()) {
            qParams.append('chequeNo', bulkChequeNo.trim());
          }
        }
        await axios.post(
          `/api/RdAccounts/${id}/CollectInstallment?${qParams.toString()}`
        );
        successCount++;
      }
      setPostMaturityConfirmModal(null);
      setSaveSuccessModal({
        title: 'एकत्रित आरडी संकलन यशस्वी!',
        details: [
          { label: 'एकूण खाती', value: String(successCount), mono: true },
          { label: 'माध्यम', value: bulkPayMode === 'Bank' ? 'बँक ट्रान्सफर' : 'रोख' },
        ],
      });
      setBulkChequeNo('');
      fetchAccounts();
    } catch (err: any) {
      const errText = typeof err.response?.data === 'string' ? err.response.data : err.response?.data?.message || 'एकत्रित संकलन करताना त्रुटी आली.';
      setError(errText);
    } finally {
      setLoading(false);
    }
  };

  const handleBulkSubmit = async () => {
    const selectedIds = Object.keys(bulkRows)
      .map(Number)
      .filter((id) => bulkRows[id].selected);

    if (selectedIds.length === 0) {
      setError('कृपया हप्ता भरण्यासाठी किमान एक खाते निवडा.');
      return;
    }

    if (bulkPayMode === 'Bank' && (!bulkBankLedgerId || Number(bulkBankLedgerId) <= 0)) {
      setError('एकत्रित बँक ट्रान्सफरसाठी कृपया बँक जी.एल. खाते (Bank GL Account) निवडा.');
      return;
    }

    const effCollDate = collectionDate || activeBusinessDate;
    const maturedInBatch = selectedIds
      .map((id) => {
        const acc = accounts.find((a) => a.rdAccountID === id);
        if (!acc) return null;
        const row = bulkRows[id];
        const addPrin = (acc.installmentAmount || 0) * (row?.count || 1);
        if (!isAccountOverMaturityOrDuration(acc, addPrin, effCollDate)) return null;
        return {
          accountNo: acc.accountNo,
          legacyNo: acc.legacyAccountNumber || (acc as any).LegacyAccountNumber,
          memberName: acc.memberName || acc.customerName || '-',
          durationMonths: acc.durationMonths,
          paidInstallments: acc.totalPaidInstallments,
          depositAmount: addPrin
        };
      })
      .filter(Boolean) as Array<{
        accountNo: string;
        legacyNo?: string;
        memberName: string;
        durationMonths: number;
        paidInstallments: number;
        depositAmount: number;
      }>;

    if (maturedInBatch.length > 0) {
      setError('');
      setPostMaturityConfirmModal({
        mode: 'bulk',
        accountsInfo: maturedInBatch
      });
      return;
    }

    await executeBulkCollection(false);
  };

  const handleResetForm = () => {
    setSelectedAccId('');
    setSelectedAcc(null);
    setCustomerMatchingRds([]);
    setSchedule([]);
    setCount(1);
    setDepositAmount('');
    setDepositInputRaw(null);
    setIsCustomAmount(false);
    setPenaltyAmount(0);
    setIsCustomPenalty(false);
    setChequeNo('');
    setSelectedSavingAccountId('');
    setSelectedPigmyAccountId('');
    setError('');
    setSuccess('');
    setNoRdFoundAlert(null);
    setIsInlineScheduleOpen(false);
  };

  const fmtAmt = (n: number) =>
    Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const formatDateDisp = (d?: string) => {
    if (!d) return '-';
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return d;
    return dt.toLocaleDateString('en-GB');
  };

  const curPrincipal =
    typeof depositAmount === 'number' && depositAmount > 0
      ? depositAmount
      : selectedAcc
      ? (selectedAcc.installmentAmount || 0) * count
      : 0;
  const curTotalPayable = curPrincipal + (Number(penaltyAmount) || 0);

  const payModeLabel =
    payMode === 'Cash'
      ? 'रोख (Cash)'
      : payMode === 'Bank'
      ? 'बँक ट्रान्सफर (Bank)'
      : payMode === 'Saving'
      ? 'बचत खात्यातून वर्ग (Saving)'
      : 'पिग्मी खात्यातून वर्ग (Pigmy)';

  const liveAllocationPreview = selectedAcc ? getLiveAllocationPreview() : null;

  const rdVoucherPreview = React.useMemo(() => {
    if (!selectedAcc || curTotalPayable <= 0) return [];
    const safeLedgers = Array.isArray(allLedgers) ? allLedgers : [];
    const findLedgerName = (id: any) => {
      const numId = Number(id || 0);
      if (!numId) return '';
      const found = safeLedgers.find((l: any) => Number(l.ledgerID ?? l.id) === numId);
      return found ? String(found.ledgerName || found.name || '') : '';
    };

    const matchedScheme = (Array.isArray(rdSchemes) ? rdSchemes : []).find(
      (s: any) =>
        (selectedAcc.rdSchemeID && Number(s.rdSchemeID) === Number(selectedAcc.rdSchemeID)) ||
        (selectedAcc.schemeCode && s.schemeCode === selectedAcc.schemeCode)
    );

    let debitName = 'रोख खाते (Cash on Hand)';
    if (payMode === 'Bank') {
      debitName = findLedgerName(selectedBankLedgerId) || 'बँक जी.एल. खाते (निवडा)';
    } else if (payMode === 'Saving') {
      const sAcc = customerSavingAccounts.find(
        (s: any) => Number(s.savingAccountID) === Number(selectedSavingAccountId)
      );
      debitName = sAcc ? `बचत खाते - ${sAcc.formattedAccountNo || sAcc.accountNo}` : 'बचत ठेव खाते (निवडा)';
    } else if (payMode === 'Pigmy') {
      const pAcc = customerPigmyAccounts.find(
        (p: any) => Number(p.pigmyAccountID) === Number(selectedPigmyAccountId)
      );
      debitName = pAcc ? `पिग्मी खाते - ${pAcc.accountNo}` : 'पिग्मी ठेव खाते (निवडा)';
    }

    const principalLedgerName =
      findLedgerName(matchedScheme?.depositLedgerID || matchedScheme?.principalLedgerID || matchedScheme?.rdLedgerID) ||
      `${selectedAcc.schemeName} (आरडी ठेव खाते)`;

    const entries: Array<{ drCr: 'Dr' | 'Cr'; ledgerName: string; amount: number }> = [
      { drCr: 'Dr', ledgerName: debitName, amount: curTotalPayable },
    ];
    if (curPrincipal > 0) {
      entries.push({ drCr: 'Cr', ledgerName: principalLedgerName, amount: curPrincipal });
    }
    if (Number(penaltyAmount) > 0) {
      const penaltyLedgerName =
        findLedgerName(matchedScheme?.penaltyIncomeLedgerID || matchedScheme?.penaltyLedgerID) ||
        'आरडी दंड व्याज उत्पन्न खाते';
      entries.push({ drCr: 'Cr', ledgerName: penaltyLedgerName, amount: Number(penaltyAmount) });
    }
    return entries;
  }, [
    selectedAcc,
    curTotalPayable,
    curPrincipal,
    penaltyAmount,
    allLedgers,
    rdSchemes,
    payMode,
    selectedBankLedgerId,
    customerSavingAccounts,
    selectedSavingAccountId,
    customerPigmyAccounts,
    selectedPigmyAccountId,
  ]);

  const ctrlClass =
    'w-full h-8 text-xs border border-gray-300 rounded-sm px-2 bg-white text-slate-900 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 disabled:bg-slate-100 disabled:text-slate-600';

  const selectedBulkCount = Object.values(bulkRows).filter((r) => r.selected).length;
  const bulkSelectedTotal = accounts.reduce((sum, acc) => {
    const row = bulkRows[acc.rdAccountID];
    if (!row || !row.selected) return sum;
    return sum + (acc.installmentAmount || 0) * (row.count || 1) + (Number(row.penalty) || 0);
  }, 0);
  const filteredBulkAccounts = accounts.filter((acc) => {
    const q = bulkSearch.trim().toLowerCase();
    if (!q) return true;
    const leg = String(acc.legacyAccountNumber || (acc as any).LegacyAccountNumber || '').toLowerCase();
    return (
      String(acc.accountNo || '').toLowerCase().includes(q) ||
      leg.includes(q) ||
      String(acc.memberName || acc.customerName || '').toLowerCase().includes(q) ||
      String(acc.schemeName || '').toLowerCase().includes(q)
    );
  });

  const paidCount = schedule.filter((s) => s.status === 'Paid').length;
  const partialCount = schedule.filter((s) => s.status === 'Partial').length;
  const pendingCount = schedule.filter((s) => s.status !== 'Paid').length;
  const overdueCount = schedule.filter((s) => s.status === 'Overdue').length;

  return (
    <div className="p-1.5 max-w-7xl mx-auto bg-gray-50 min-h-screen font-sans pb-4 space-y-2 text-xs">
      {/* 1. STANDARD CBS TOP HEADER BANNER (Matching FdWithdrawalMaturity Standard) */}
      <div className="bg-white px-3.5 py-2 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-sm bg-primary/10 border border-primary/20 text-primary">
            <Coins className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-bold text-gray-900 leading-tight">
                मासिक आरडी हप्ता संकलन (RD Installment Collection)
              </h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-primary/10 border border-primary/20 text-primary text-[10.5px] font-bold">
                <Building2 className="w-3 h-3" />
                <span>{user?.branchName || 'मुख्य शाखा'}</span>
              </span>
            </div>
            <p className="text-[10.5px] text-gray-500">
              खातेदारांच्या आरडी खात्यांचा मासिक हप्ता व थकीत दंड जमा करा
            </p>
          </div>
        </div>

        {/* Right Header Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {!isBulk && selectedAcc && (
            <button
              type="button"
              onClick={() => setShowScheduleModal(true)}
              className="px-2.5 py-1 rounded-sm bg-primary/10 hover:bg-primary hover:text-white text-primary border border-primary/25 text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              title="संपूर्ण हप्ता परतफेड वेळापत्रक चार्ट पहा"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>हप्ता वेळापत्रक</span>
              {schedule.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-sm bg-white/90 text-primary font-mono text-[10px] font-bold border border-primary/20">
                  {schedule.length}
                </span>
              )}
            </button>
          )}

          {!isPassingMode ? (
            <>
              <button
                type="button"
                onClick={() => { setIsBulk(false); setError(''); setSuccess(''); }}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-sm border transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                  !isBulk
                    ? 'bg-primary text-white border-primary'
                    : 'bg-white text-gray-700 hover:bg-slate-50 border-gray-300'
                }`}
              >
                <Coins className="w-3.5 h-3.5" />
                <span>एकल (Single)</span>
              </button>

              <button
                type="button"
                onClick={() => { setIsBulk(true); setError(''); setSuccess(''); }}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-sm border transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                  isBulk
                    ? 'bg-primary text-white border-primary'
                    : 'bg-white text-gray-700 hover:bg-slate-50 border-gray-300'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>एकत्रित (Bulk)</span>
              </button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>तपासणी मोड (Checker)</span>
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              fetchAccounts();
              if (selectedAcc) {
                fetchSchedule(selectedAcc.rdAccountID);
              }
            }}
            className="p-1.5 rounded-sm bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 transition-colors cursor-pointer shadow-2xs"
            title="माहिती ताजी करा (Refresh)"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-primary ${loading || loadingSchedule ? 'animate-spin' : ''}`} />
          </button>

          {onClose && <CbsFormCloseButton onClose={onClose} variant="light" className="w-7 h-7 rounded-sm" />}
        </div>
      </div>

      {/* Passing Mode Maker-Checker Verification Strip */}
      {isPassingMode && (
        <div className="p-2.5 bg-amber-50/90 border border-amber-300 border-l-4 border-l-amber-600 rounded-sm shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-sm bg-amber-100 text-amber-800 border border-amber-300">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <div className="font-bold text-xs text-amber-950 flex flex-wrap items-center gap-2">
                  <span>आरडी हप्ता भरणा व्हाउचर तपासणी (Maker-Checker Passing)</span>
                  <span className="bg-amber-200/80 text-amber-900 text-[10px] px-2 py-0.5 rounded-sm font-bold border border-amber-300">
                    फक्त वाचन (Read-Only)
                  </span>
                </div>
                <div className="text-[11px] text-amber-900 flex flex-wrap items-center gap-3 mt-0.5">
                  <span>
                    व्हाउचर क्र.: <strong className="font-mono">{passingVoucherData?.voucherNo || voucherId || '-'}</strong>
                  </span>
                  <span>
                    रक्कम:{' '}
                    <strong className="font-mono text-emerald-800">
                      ₹{fmtAmt(Number(passingVoucherData?.totalAmount ?? curTotalPayable ?? 0))}
                    </strong>
                  </span>
                  <span>
                    तारीख:{' '}
                    <strong className="font-mono">
                      {passingVoucherData?.voucherDate
                        ? formatDateDisp(passingVoucherData.voucherDate)
                        : formatDateDisp(collectionDate)}
                    </strong>
                  </span>
                  <span>
                    स्थिती:{' '}
                    <strong className="bg-amber-200/70 text-amber-950 px-1.5 py-0.2 rounded-sm text-[10px]">
                      {passingVoucherData?.status || 'Pending'}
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
        </div>
      )}

      {/* Alert Messages */}
      {noRdFoundAlert && (
        <div className="p-2.5 bg-amber-50 border border-amber-300 border-l-4 border-l-amber-500 text-amber-900 rounded-sm flex items-center justify-between text-xs shadow-2xs">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{noRdFoundAlert}</span>
          </div>
          <button type="button" onClick={() => setNoRdFoundAlert(null)} className="text-amber-800 hover:text-black cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 border-l-4 border-l-red-500 text-red-800 text-xs px-3 py-2 rounded-sm font-medium flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <XCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError('')} className="text-red-700 hover:text-red-950 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Mode Renderings */}
      {!isBulk ? (
        /* ==================== SINGLE MODE: 12-COLUMN CBS SPLIT WORKSPACE ==================== */
        <form onSubmit={handleSingleSubmit}>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
            {/* ================= LEFT 8 COLUMNS: RD COLLECTION ENTRY CARD ================= */}
            <div className="lg:col-span-8 bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-visible">
              <fieldset disabled={isPassingMode} className="min-w-0 p-3.5 space-y-3">
                {/* STEP 1: RD Account Lookup */}
                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="text-[11px] font-bold text-primary flex items-center gap-1">
                      <Layers className="w-3 h-3 text-primary" />
                      <span>१. आरडी खाते क्रमांक / ठेवीदार निवडा <span className="text-rose-600">*</span></span>
                    </label>
                    {customerMatchingRds.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const first = customerMatchingRds[0];
                          setMultiRdCustomerInfo({
                            name: first.customerName || first.memberName || 'खातेदार',
                            cifNo: first.cifNo || '-',
                            customerId: first.customerID
                          });
                          setShowMultiRdModal(true);
                        }}
                        className="text-[10px] font-bold text-primary bg-primary/10 hover:bg-primary/15 border border-primary/25 px-2 py-0.2 rounded-sm flex items-center gap-1 transition-all cursor-pointer"
                      >
                        <Layers className="w-3 h-3 text-primary" />
                        <span>पावती बदला ({customerMatchingRds.length} खाती)</span>
                      </button>
                    )}
                  </div>
                  <div className="relative z-30">
                    <SearchableSelect
                      options={accounts.map((a) => {
                        const legNo = (a.legacyAccountNumber || (a as any).LegacyAccountNumber || '').toString().trim();
                        const legBadge = legNo ? ` [🏷️ जुने आरडी: ${legNo}]` : '';
                        return {
                          value: a.rdAccountID,
                          label: `${a.accountNo}${legBadge} - ${a.memberName} (${a.schemeName})`,
                          subLabel: `खातेदार: ${a.memberName} | योजना: ${a.schemeName}${legNo ? ` | 🏷️ जुने खाते क्र.: ${legNo}` : ''}`,
                          badge: legNo ? `जुने: ${legNo}` : undefined,
                          badgeColor: 'bg-purple-100 text-purple-900 border-purple-300 font-bold',
                        };
                      })}
                      value={selectedAccId}
                      onChange={handleAccountChange}
                      placeholder="नाव किंवा नवीन/जुने खाते क्रमांकाने शोधा..."
                      disabled={isPassingMode}
                    />
                  </div>
                </div>

                {/* Active Selected RD Account Teal Highlight Strip */}
                {selectedAcc && (
                  <div className="px-3 py-2 bg-teal-50/70 rounded-sm border border-teal-200 border-l-4 border-l-primary flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-gray-900 text-[12.5px]">
                        {selectedAcc.memberName || selectedAcc.customerName}
                      </span>
                      {selectedAcc.cifNo && (
                        <span className="px-1.5 py-0.5 rounded-sm bg-white border border-teal-300 text-[#5A1A14] font-mono text-[10.5px] font-bold">
                          CIF: {selectedAcc.cifNo}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded-sm bg-white border border-primary/30 text-primary font-mono font-bold">
                        खाते क्र.: {selectedAcc.accountNo}
                      </span>
                      {(selectedAcc.legacyAccountNumber || (selectedAcc as any).LegacyAccountNumber) && (
                        <span className="px-2 py-0.5 rounded-sm bg-purple-100/80 border border-purple-300 text-purple-950 font-mono font-bold">
                          जुने आरडी: {selectedAcc.legacyAccountNumber || (selectedAcc as any).LegacyAccountNumber}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-sm bg-amber-50 border border-amber-200 text-[#5A1A14] font-bold">
                        हप्ता: <b className="font-mono">₹{fmtAmt(selectedAcc.installmentAmount)}</b>
                      </span>
                      <span className="px-2 py-0.5 rounded-sm bg-white border border-teal-200 text-slate-800 font-bold">
                        {selectedAcc.totalPaidInstallments}/{selectedAcc.durationMonths} म.
                      </span>
                    </div>
                  </div>
                )}

                {/* STEP 2: Installment Collection Sub-Panel */}
                <div className="p-2.5 bg-slate-50/75 rounded-sm border border-gray-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-gray-200/80">
                    <span className="text-[11px] font-bold text-primary">
                      २. हप्ता संख्या, दंड व जमा मुद्दल (Installment Details)
                    </span>
                    {selectedAcc && (
                      <span className="text-[10px] font-bold text-slate-700 bg-white border border-gray-200 px-2 py-0.5 rounded-sm">
                        अपेक्षित रक्कम: <b className="font-mono text-primary">₹{fmtAmt((selectedAcc.installmentAmount || 0) * count)}</b>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-12 gap-2.5 items-start">
                    <div className="md:col-span-3">
                      <div className="flex items-center justify-between mb-0.5">
                        <label className="text-[11px] font-bold text-gray-700">
                          भरणा तारीख <span className="text-rose-600">*</span>
                        </label>
                        <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded-sm border border-emerald-200">
                          <Lock size={9} /> लॉक
                        </span>
                      </div>
                      <CbsDateInput
                        name="collectionDate"
                        value={collectionDate || activeBusinessDate}
                        onChange={(e) => setCollectionDate(e.target.value)}
                        className={`${ctrlClass} !bg-slate-100 cursor-not-allowed select-none font-semibold text-slate-800 font-mono`}
                        required
                        disabled
                        readOnly
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-bold text-gray-700 mb-0.5">हप्ते संख्या *</label>
                      <input
                        type="number"
                        name="count"
                        value={count}
                        onChange={(e) => {
                          const cleanVal = normalizeNumericInput(e.target.value);
                          const newCount = Math.max(1, parseInt(cleanVal, 10) || 1);
                          setCount(newCount);
                          if (!isCustomAmount && selectedAcc) {
                            setDepositAmount(selectedAcc.installmentAmount * newCount);
                            setDepositInputRaw(null);
                          }
                        }}
                        className={`${ctrlClass} text-center font-bold font-mono`}
                        min="1"
                        required
                      />
                    </div>

                    <div className="md:col-span-3">
                      <label className="block text-[11px] font-bold text-gray-700 mb-0.5">थकीत दंड (Penalty ₹)</label>
                      <input
                        type="number"
                        name="penaltyAmount"
                        value={penaltyAmount}
                        onChange={(e) => {
                          const cleanVal = normalizeNumericInput(e.target.value);
                          setIsCustomPenalty(true);
                          setPenaltyAmount(Math.max(0, parseFloat(cleanVal) || 0));
                        }}
                        className={`${ctrlClass} text-right font-bold font-mono`}
                        min="0"
                      />
                      {selectedAcc && (
                        <span className="text-[9.5px] text-slate-500 block mt-0.5">
                          दर: <b>₹{getAccountSchemePenaltyInfo(selectedAcc).ratePer100}/₹100</b>
                          {getAccountSchemePenaltyInfo(selectedAcc).ratePer100 <= 0 ? ' (माफ)' : ''}
                        </span>
                      )}
                    </div>

                    <div className="md:col-span-4">
                      <div className="flex items-center justify-between mb-0.5 gap-1">
                        <label className="text-[11px] font-bold text-gray-700 truncate">
                          जमा मुद्दल (Deposit ₹) <span className="text-rose-600">*</span>
                        </label>
                        {selectedAcc && isCustomAmount && !isPassingMode && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsCustomAmount(false);
                              setDepositAmount(selectedAcc.installmentAmount * count);
                              setDepositInputRaw(null);
                            }}
                            className="text-[9.5px] text-primary hover:underline font-bold cursor-pointer shrink-0"
                          >
                            ↺ मूळ रक्कम
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={depositInputRaw !== null ? depositInputRaw : depositAmount}
                        onChange={(e) => {
                          const rawClean = normalizeNumericInput(e.target.value).replace(/[^0-9.]/g, '');
                          const parts = rawClean.split('.');
                          const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : rawClean;
                          setDepositInputRaw(normalized);
                          if (normalized === '' || normalized === '.') {
                            setDepositAmount('');
                          } else {
                            const parsed = parseFloat(normalized);
                            setDepositAmount(Number.isNaN(parsed) ? '' : parsed);
                          }
                          setIsCustomAmount(true);
                        }}
                        onBlur={() => setDepositInputRaw(null)}
                        placeholder={selectedAcc ? `उदा. ${selectedAcc.installmentAmount * count}` : '0.00'}
                        className={`${ctrlClass} text-right font-mono font-black text-primary ${
                          isCustomAmount && selectedAcc && typeof depositAmount === 'number' && depositAmount < selectedAcc.installmentAmount * count
                            ? '!border-amber-400 !bg-amber-50/40 !text-amber-950'
                            : ''
                        }`}
                        required
                      />
                    </div>
                  </div>

                  {/* Existing Partial / Pending Installment Hint Banner */}
                  {selectedAcc && !isPassingMode && (() => {
                    const activePartial = schedule.find(s => s.status === 'Partial');
                    if (!activePartial) return null;
                    const remOnPartial = Math.max(0, (activePartial.expectedAmount || selectedAcc.installmentAmount) - (activePartial.paidAmount || 0));
                    if (remOnPartial <= 0) return null;
                    return (
                      <div className="p-2 bg-orange-50 border border-orange-300 rounded-sm text-[11px] text-orange-950 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          🟠 मागील <b>हप्ता #{activePartial.installmentNo}</b> अंशतः बाकी: जमा ₹{Number(activePartial.paidAmount || 0).toLocaleString('en-IN')} / ₹{Number(activePartial.expectedAmount || selectedAcc.installmentAmount).toLocaleString('en-IN')} — <b>बाकी: ₹{remOnPartial.toLocaleString('en-IN')}</b>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setDepositAmount(remOnPartial);
                              setDepositInputRaw(null);
                              setIsCustomAmount(true);
                            }}
                            className="px-2 py-0.5 bg-white hover:bg-orange-100 text-orange-900 border border-orange-300 rounded-sm font-bold text-[10px] cursor-pointer"
                          >
                            बाकी ₹{remOnPartial.toLocaleString('en-IN')} पूर्ण करा
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDepositAmount(selectedAcc.installmentAmount * count);
                              setDepositInputRaw(null);
                              setIsCustomAmount(false);
                            }}
                            className="px-2 py-0.5 bg-primary hover:opacity-90 text-white rounded-sm font-bold text-[10px] cursor-pointer"
                          >
                            नियमित ₹{(selectedAcc.installmentAmount * count).toLocaleString('en-IN')}
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Partial Deposit Warning */}
                  {selectedAcc && typeof depositAmount === 'number' && depositAmount > 0 && depositAmount < selectedAcc.installmentAmount * count && (
                    <div className="p-2 bg-amber-50 border border-amber-200 rounded-sm text-[11px] text-amber-900 flex items-start gap-1.5 font-medium">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        <b>अंशतः हप्ता भरणा (Partial Deposit):</b> अपेक्षित हप्त्यापेक्षा कमी रक्कम (₹{depositAmount.toLocaleString('en-IN')}) जमा होत आहे. उर्वरित <b>₹{(selectedAcc.installmentAmount * count - depositAmount).toLocaleString('en-IN')}</b> संबंधित हप्त्यात बाकी (Pending) राहील.
                      </span>
                    </div>
                  )}
                </div>

                {/* STEP 3: Payment Mode & GL Reflection Sub-Panel */}
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                    <div className="md:col-span-5">
                      <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                        ३. पेमेंट पद्धत (Payment Mode) <span className="text-rose-600">*</span>
                      </label>
                      <select
                        value={payMode}
                        onChange={(e) => setPayMode(e.target.value)}
                        className={`${ctrlClass} font-bold text-primary cursor-pointer`}
                      >
                        <option value="Cash">💵 रोख (Cash)</option>
                        <option value="Bank">🏦 बँक ट्रान्सफर (Bank Transfer)</option>
                        <option value="Saving">💳 बचत खात्यातून वर्ग (Transfer from Saving)</option>
                        <option value="Pigmy">🪙 पिग्मी खात्यातून वर्ग (Transfer from Pigmy)</option>
                      </select>
                    </div>
                  </div>

                  {/* GL Reflection Sub-Panel (Matching FdWithdrawalMaturity Standard) */}
                  <div className="p-2.5 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary">
                    {payMode === 'Cash' && (
                      <CashLedgerReflectBadge
                        transactionType="Collection"
                        customTitle="हप्ता जमा होणारे रोख खाते (Cash Collection Ledger)"
                        className="!py-1.5 !px-2"
                      />
                    )}

                    {payMode === 'Bank' && (
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                        <div className="md:col-span-7">
                          <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                            बँक जी.एल. खाते निवडा (Bank GL Account) <span className="text-rose-600">*</span>
                          </label>
                          <BankLedgerSelect
                            ledgers={allLedgers}
                            value={selectedBankLedgerId}
                            onChange={(id) => setSelectedBankLedgerId(id)}
                            disabled={isPassingMode}
                            hideLabel
                            showCountBadge
                          />
                        </div>
                        <div className="md:col-span-5">
                          <label className="block text-[11px] font-bold text-gray-700 mb-0.5">चेक / UTR / संदर्भ क्र.</label>
                          <input
                            type="text"
                            placeholder="उदा. UTR12345678 किंवा चेक क्र."
                            value={chequeNo}
                            onChange={(e) => setChequeNo(e.target.value)}
                            className={`${ctrlClass} font-mono font-bold`}
                          />
                        </div>
                      </div>
                    )}

                    {payMode === 'Saving' && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-gray-700">
                            खातेदाराचे बचत खाते निवडा (Saving Account) <span className="text-rose-600">*</span>
                          </label>
                          {loadingSavingAccounts && (
                            <span className="text-[10px] text-emerald-700 animate-pulse font-medium">बचत खाती शोधत आहे...</span>
                          )}
                        </div>
                        {customerSavingAccounts.length === 0 && !loadingSavingAccounts ? (
                          <div className="text-xs text-rose-700 bg-rose-50 p-2 rounded-sm border border-rose-200 flex items-center gap-1.5 font-medium">
                            <AlertCircle size={14} className="shrink-0" />
                            <span>या खातेदाराचे कोणतेही सक्रिय बचत खाते उपलब्ध नाही.</span>
                          </div>
                        ) : (
                          <select
                            value={selectedSavingAccountId}
                            onChange={(e) => setSelectedSavingAccountId(Number(e.target.value) || '')}
                            className={`${ctrlClass} font-semibold border-emerald-300 bg-emerald-50/60`}
                            required
                          >
                            <option value="">-- बचत खाते निवडा --</option>
                            {customerSavingAccounts.map((s) => {
                              const avail = Math.max(0, (s.currentBalance || 0) - (s.lienAmount || 0) - (s.minimumBalance || 0));
                              const legSb = String(s.legacyAccountNumber || s.oldAccountNo || '').trim();
                              const dispNo = s.formattedAccountNo || s.accountNo;
                              return (
                                <option key={s.savingAccountID} value={s.savingAccountID}>
                                  {dispNo}{legSb ? ` [🏷️ जुने बचत: ${legSb}]` : ''} ({s.schemeName || 'बचत'}) - उपलब्ध: ₹{avail.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                </option>
                              );
                            })}
                          </select>
                        )}
                        {selectedSavingAccountId && (() => {
                          const sAcc = customerSavingAccounts.find(s => s.savingAccountID === Number(selectedSavingAccountId));
                          const avail = Math.max(0, (sAcc?.currentBalance || 0) - (sAcc?.lienAmount || 0) - (sAcc?.minimumBalance || 0));
                          const isShort = !isPassingMode && curTotalPayable > avail;
                          return (
                            <div className={`text-[11px] px-2.5 py-1.5 rounded-sm flex justify-between items-center ${isShort ? 'bg-rose-100 text-rose-800 border border-rose-300 font-bold' : 'bg-emerald-100 text-emerald-900 border border-emerald-300 font-semibold'}`}>
                              <span>बचत खात्यातील उपलब्ध शिल्लक:</span>
                              <span className="font-mono">₹ {fmtAmt(avail)} {isShort && '(⚠️ अपुरी शिल्लक!)'}</span>
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {payMode === 'Pigmy' && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-gray-700">
                            खातेदाराचे पिग्मी खाते निवडा (Pigmy Account) <span className="text-rose-600">*</span>
                          </label>
                          {loadingPigmyAccounts && (
                            <span className="text-[10px] text-purple-700 animate-pulse font-medium">पिग्मी खाती शोधत आहे...</span>
                          )}
                        </div>
                        {customerPigmyAccounts.length === 0 && !loadingPigmyAccounts ? (
                          <div className="text-xs text-rose-700 bg-rose-50 p-2 rounded-sm border border-rose-200 flex items-center gap-1.5 font-medium">
                            <AlertCircle size={14} className="shrink-0" />
                            <span>या खातेदाराचे कोणतेही सक्रिय पिग्मी खाते उपलब्ध नाही.</span>
                          </div>
                        ) : (
                          <select
                            value={selectedPigmyAccountId}
                            onChange={(e) => setSelectedPigmyAccountId(Number(e.target.value) || '')}
                            className={`${ctrlClass} font-semibold border-purple-300 bg-purple-50/60`}
                            required
                          >
                            <option value="">-- पिग्मी खाते निवडा --</option>
                            {customerPigmyAccounts.map((p) => {
                              const avail = Math.max(0, (p.totalDepositedAmount || 0) - (p.totalWithdrawnAmount || 0) - (p.lienAmount || 0));
                              return (
                                <option key={p.pigmyAccountID} value={p.pigmyAccountID}>
                                  {p.accountNo} ({p.schemeName || 'पिग्मी'}) - उपलब्ध: ₹{avail.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                </option>
                              );
                            })}
                          </select>
                        )}
                        {selectedPigmyAccountId && (() => {
                          const pAcc = customerPigmyAccounts.find(p => p.pigmyAccountID === Number(selectedPigmyAccountId));
                          const avail = Math.max(0, (pAcc?.totalDepositedAmount || 0) - (pAcc?.totalWithdrawnAmount || 0) - (pAcc?.lienAmount || 0));
                          const isShort = !isPassingMode && curTotalPayable > avail;
                          return (
                            <div className={`text-[11px] px-2.5 py-1.5 rounded-sm flex justify-between items-center ${isShort ? 'bg-rose-100 text-rose-800 border border-rose-300 font-bold' : 'bg-purple-100 text-purple-900 border border-purple-300 font-semibold'}`}>
                              <span>पिग्मी खात्यातील उपलब्ध शिल्लक:</span>
                              <span className="font-mono">₹ {fmtAmt(avail)} {isShort && '(⚠️ अपुरी शिल्लक!)'}</span>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                </div>

                {/* Empty State Guidance when no RD Account selected */}
                {!selectedAcc && (
                  <div className="p-5 text-center space-y-1 border border-dashed border-gray-300 rounded-sm bg-slate-50/50">
                    <Coins className="w-6 h-6 text-gray-400 mx-auto" />
                    <h3 className="text-xs font-bold text-gray-700">
                      वर आरडी खाते क्रमांक किंवा ठेवीदाराचे नाव निवडा
                    </h3>
                    <p className="text-[11px] text-gray-500 max-w-md mx-auto">
                      खाते निवडताच मासिक हप्ता, थकीत दंड, हप्ता वेळापत्रक व लेखा व्हाउचर प्रिव्ह्यू येथे दिसतील.
                    </p>
                  </div>
                )}

                {/* Optional Inline Collapsible Mini Schedule Table */}
                {selectedAcc && isInlineScheduleOpen && (
                  <div className="border border-gray-200 rounded-sm bg-white overflow-hidden">
                    <div className="px-3 py-1.5 bg-slate-50 border-b border-gray-200 flex items-center justify-between">
                      <span className="text-[11px] font-bold text-primary flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" />
                        <span>हप्ता वेळापत्रक संक्षिप्त यादी ({schedule.length} हप्ते)</span>
                      </span>
                      <div className="flex items-center gap-2">
                        {loadingSchedule && (
                          <span className="text-[10px] text-primary font-medium animate-pulse">लोड होत आहे...</span>
                        )}
                        <button
                          type="button"
                          onClick={() => setIsInlineScheduleOpen(false)}
                          className="text-gray-400 hover:text-gray-700 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="max-h-56 overflow-y-auto">
                      <table className="w-full text-left text-[11px] border-collapse leading-tight">
                        <thead className="bg-[#5A1A14] sticky top-0 text-amber-50 font-bold text-[10px] uppercase">
                          <tr>
                            <th className="py-1 px-2 text-center w-12">हप्ता</th>
                            <th className="py-1 px-2 text-center">देय दि.</th>
                            <th className="py-1 px-2 text-right">रक्कम (₹)</th>
                            <th className="py-1 px-2 text-center">भरणा दि.</th>
                            <th className="py-1 px-2 text-center">पावती क्र.</th>
                            <th className="py-1 px-2 text-center">स्थिती</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-amber-100 font-mono text-[10.5px]">
                          {schedule.map((s) => {
                            const isPaid = s.status === 'Paid';
                            const isPartial = s.status === 'Partial';
                            const isOverdue = s.status === 'Overdue';
                            const remDue = Math.max(0, (s.expectedAmount || 0) - (s.paidAmount || 0));
                            const isExt = s.isExtended || s.installmentNo > (selectedAcc.durationMonths || 0);
                            return (
                              <tr
                                key={s.installmentNo}
                                className={`hover:bg-slate-50 ${
                                  !isPaid && !isOverdue && !isPartial && s.installmentNo === selectedAcc.totalPaidInstallments + 1
                                    ? 'bg-amber-50/70 font-semibold'
                                    : isPartial
                                    ? 'bg-orange-50/80 font-semibold'
                                    : ''
                                }`}
                              >
                                <td className="py-1 px-2 text-center font-bold text-slate-800">
                                  #{s.installmentNo}
                                  {isExt && <span className="block text-[8.5px] text-purple-700 font-sans font-bold">वाढीव</span>}
                                </td>
                                <td className="py-1 px-2 text-center text-slate-700">{formatDateDisp(s.dueDate)}</td>
                                <td className="py-1 px-2 text-right font-bold text-slate-800">
                                  {isPartial ? (
                                    <span>
                                      ₹{Number(s.paidAmount || 0).toLocaleString('en-IN')}{' '}
                                      <span className="text-[9px] text-slate-500 font-normal">/ ₹{Number(s.expectedAmount || 0).toLocaleString('en-IN')}</span>
                                    </span>
                                  ) : (
                                    `₹${Number(s.expectedAmount || 0).toLocaleString('en-IN')}`
                                  )}
                                </td>
                                <td className="py-1 px-2 text-center text-slate-600">{formatDateDisp(s.paidDate)}</td>
                                <td className="py-1 px-2 text-center text-slate-700">{s.voucherNo || (isPaid ? 'जमा' : isPartial ? 'अंशतः' : '-')}</td>
                                <td className="py-1 px-2 text-center">
                                  <span
                                    className={`px-1.5 py-0.2 rounded-sm text-[9.5px] font-bold ${
                                      isPaid
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : isPartial
                                        ? 'bg-orange-100 text-orange-900 border border-orange-300'
                                        : isOverdue
                                        ? 'bg-rose-100 text-rose-800'
                                        : 'bg-amber-100 text-amber-800'
                                    }`}
                                  >
                                    {isPaid ? 'जमा' : isPartial ? `बाकी ₹${remDue.toLocaleString('en-IN')}` : isOverdue ? 'थकीत' : 'देय'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                          {schedule.length === 0 && !loadingSchedule && (
                            <tr>
                              <td colSpan={6} className="py-4 text-center text-slate-400 italic">
                                हप्ता वेळापत्रक उपलब्ध नाही.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </fieldset>

              {/* Horizontal Footer Action Bar */}
              <div className="px-3.5 py-2.5 bg-slate-50/70 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {selectedAcc ? (
                    <>
                      <span className="px-2.5 py-1 rounded-sm bg-white border border-gray-200 text-gray-800 font-semibold">
                        मुद्दल: <b className="font-mono">₹{fmtAmt(curPrincipal)}</b>
                      </span>
                      {Number(penaltyAmount) > 0 && (
                        <span className="px-2.5 py-1 rounded-sm bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                          दंड: <b className="font-mono">₹{fmtAmt(penaltyAmount)}</b>
                        </span>
                      )}
                      <span className="px-2.5 py-1 rounded-sm bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                        एकूण जमा: <b className="font-mono text-emerald-700">₹{fmtAmt(curTotalPayable)}</b>
                      </span>
                    </>
                  ) : (
                    <span className="text-[11px] text-gray-500">
                      हप्ता जमा करण्यासाठी आरडी खाते निवडा.
                    </span>
                  )}
                </div>

                {isPassingMode ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedAcc && (
                      <button
                        type="button"
                        onClick={() => setShowScheduleModal(true)}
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

                    {selectedAcc && (
                      <button
                        type="button"
                        onClick={() => setIsInlineScheduleOpen((prev) => !prev)}
                        className="px-3 py-1.5 rounded-sm bg-white hover:bg-slate-50 text-primary border border-primary/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>{isInlineScheduleOpen ? 'वेळापत्रक लपवा' : 'वेळापत्रक'}</span>
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={loading || !selectedAcc}
                      className={`px-5 py-1.5 rounded-sm text-xs font-bold shadow-xs flex items-center gap-1.5 transition-all ${
                        loading || !selectedAcc
                          ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                          : 'bg-primary hover:opacity-90 text-white cursor-pointer'
                      }`}
                    >
                      {loading ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>प्रक्रिया होत आहे...</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-3.5 h-3.5" />
                          <span>हप्ता जमा करा (Collect Installment)</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* ================= RIGHT 4 COLUMNS: STICKY RD SUMMARY & VOUCHER PREVIEW PANEL ================= */}
            <div className="lg:col-span-4 space-y-2.5 lg:sticky lg:top-2">
              <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary flex flex-col overflow-hidden">
                <div className="px-3.5 py-2 bg-teal-50/70 border-b border-teal-200/70 flex items-center justify-between gap-2">
                  <span className="border-l-4 border-primary pl-2 text-primary font-bold text-xs">
                    आरडी खाते स्थिती व भरणा (RD Summary)
                  </span>
                  {selectedAcc && (
                    <span
                      className={`px-2 py-0.5 rounded-sm text-[10px] font-bold border ${
                        selectedAcc.status === 'Matured'
                          ? 'bg-amber-50 text-amber-800 border-amber-300'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {selectedAcc.status === 'Matured' ? 'मुदतपूर्ती' : 'सक्रिय'}
                    </span>
                  )}
                </div>

                {selectedAcc ? (
                  <div className="p-3 space-y-2.5">
                    {/* 1. Profile Box */}
                    <div className="p-2.5 rounded-sm bg-teal-50/50 border border-teal-200/80 space-y-1.5">
                      <div className="text-[13px] font-extrabold text-gray-900 leading-snug break-words">
                        {selectedAcc.memberName || selectedAcc.customerName}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        <span className="px-2 py-0.5 rounded-sm bg-white border border-teal-300 text-primary font-mono font-bold shadow-2xs">
                          खाते: {selectedAcc.accountNo}
                        </span>
                        {(selectedAcc.legacyAccountNumber || (selectedAcc as any).LegacyAccountNumber) && (
                          <span className="px-2 py-0.5 rounded-sm bg-purple-50 border border-purple-300 text-purple-900 font-mono font-bold shadow-2xs">
                            जुने आरडी: {selectedAcc.legacyAccountNumber || (selectedAcc as any).LegacyAccountNumber}
                          </span>
                        )}
                        {selectedAcc.cifNo && (
                          <span className="px-1.5 py-0.5 rounded-sm bg-white border border-teal-200 text-gray-700 font-mono text-[10px] font-semibold">
                            CIF: {selectedAcc.cifNo}
                          </span>
                        )}
                      </div>
                      <div className="text-[10.5px] text-gray-700">
                        योजना: <b className="text-gray-900">{selectedAcc.schemeName}</b>
                      </div>
                      <div className="w-full bg-teal-100 rounded-full h-1.5 overflow-hidden">
                        <div
                          className="bg-primary h-1.5 rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.min(100, (selectedAcc.totalPaidInstallments / (selectedAcc.durationMonths || 1)) * 100)}%`,
                          }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-[9.5px] pt-0.5">
                        <span className="bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold px-1.5 py-0.2 rounded-sm">
                          जमा: {paidCount}
                        </span>
                        {partialCount > 0 && (
                          <span className="bg-orange-100 text-orange-900 border border-orange-300 font-bold px-1.5 py-0.2 rounded-sm">
                            अंशतः: {partialCount}
                          </span>
                        )}
                        <span className="bg-amber-100 text-amber-800 border border-amber-200 font-bold px-1.5 py-0.2 rounded-sm">
                          बाकी: {pendingCount}
                        </span>
                        {overdueCount > 0 && (
                          <span className="bg-rose-100 text-rose-800 border border-rose-200 font-bold px-1.5 py-0.2 rounded-sm">
                            थकीत: {overdueCount}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 2. 2x2 KPI Tiles */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-2 rounded-sm bg-amber-50/80 border border-amber-200">
                        <div className="text-[10px] font-bold text-[#5A1A14]">मासिक हप्ता</div>
                        <div className="text-sm font-black font-mono text-[#4A1410] mt-0.5">
                          ₹{fmtAmt(selectedAcc.installmentAmount)}
                        </div>
                        <div className="text-[9.5px] text-[#7C2418] mt-0.5">हप्ते संख्या: {count}</div>
                      </div>

                      <div className="p-2 rounded-sm bg-emerald-50/75 border border-emerald-200">
                        <div className="text-[10px] font-bold text-emerald-900">हप्ते प्रगती</div>
                        <div className="text-sm font-black font-mono text-emerald-900 mt-0.5">
                          {selectedAcc.totalPaidInstallments}/{selectedAcc.durationMonths}
                        </div>
                        <div className="text-[9.5px] text-emerald-800 font-semibold mt-0.5">
                          {selectedAcc.totalDepositedAmount ? `जमा: ₹${fmtAmt(selectedAcc.totalDepositedAmount)}` : 'महिने पूर्ण'}
                        </div>
                      </div>

                      <div className="p-2 rounded-sm bg-orange-50/70 border border-amber-200">
                        <div className="text-[10px] font-bold text-[#5A1A14]">मुदतपूर्ती दिनांक</div>
                        <div className="text-[11px] font-bold font-mono text-[#4A1410] mt-0.5">
                          {formatDateDisp(selectedAcc.maturityDate)}
                        </div>
                        <div className="text-[9.5px] text-slate-600 mt-0.5 font-mono">
                          सुरू: {formatDateDisp(selectedAcc.openingDate)}
                        </div>
                      </div>

                      <div className="p-2 rounded-sm bg-cyan-50/60 border border-cyan-200">
                        <div className="text-[10px] font-bold text-cyan-950">थकीत दंड दर</div>
                        <div className="text-xs font-black font-mono text-primary mt-0.5">
                          ₹{getAccountSchemePenaltyInfo(selectedAcc).ratePer100}/₹100
                        </div>
                        <div className="text-[9.5px] font-semibold text-cyan-900 mt-0.5">
                          {overdueCount > 0 ? `${overdueCount} हप्ते थकीत` : 'कोणताही थकीत नाही'}
                        </div>
                      </div>
                    </div>

                    {/* 3. Read-Only Payable Breakdown Table */}
                    <div className="border border-gray-200 rounded-sm divide-y divide-gray-200 bg-white overflow-hidden text-xs">
                      <div className="px-3 py-1.5 flex items-center justify-between gap-2">
                        <span className="text-gray-700 font-semibold">जमा मुद्दल रक्कम</span>
                        <span className="font-mono font-bold text-gray-900">₹ {fmtAmt(curPrincipal)}</span>
                      </div>
                      <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="text-gray-700 font-semibold">थकीत दंड (Penalty)</span>
                        <span className="font-mono font-bold text-rose-700">+ ₹ {fmtAmt(penaltyAmount)}</span>
                      </div>
                      <div className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="text-gray-700 font-semibold">पेमेंट पद्धत</span>
                        <span className="font-semibold text-slate-900">{payModeLabel}</span>
                      </div>
                      <div className="px-3 py-2.5 bg-teal-50/80 border-l-4 border-l-primary flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-gray-900">एकूण जमा रक्कम</div>
                          <div className="text-[10px] text-gray-600 mt-0.5">Total Payable</div>
                        </div>
                        <div className="text-base font-mono font-black text-primary whitespace-nowrap">
                          ₹ {fmtAmt(curTotalPayable)}
                        </div>
                      </div>
                    </div>

                    {/* 4. Compact FIFO Waterfall Allocation Preview */}
                    {liveAllocationPreview && liveAllocationPreview.allocations.length > 0 && (
                      <div className="border border-amber-200 rounded-sm bg-amber-50/40 overflow-hidden text-[10.5px]">
                        <div className="px-2.5 py-1 bg-amber-100/70 border-b border-amber-200 font-bold text-[#5A1A14] flex items-center justify-between">
                          <span>📊 हप्ता वाटप तपशील (FIFO)</span>
                          <span className="text-[9.5px] text-[#9A3412]">{liveAllocationPreview.allocations.length} हप्ते</span>
                        </div>
                        <div className="divide-y divide-amber-100 max-h-36 overflow-y-auto bg-white">
                          {liveAllocationPreview.allocations.map((alloc) => (
                            <div key={alloc.instNo} className="px-2.5 py-1 flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-800">
                                #{alloc.instNo}{alloc.isExtended ? ' (वाढीव)' : ''}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-bold text-emerald-700">+₹{alloc.thisAlloc.toLocaleString('en-IN')}</span>
                                <span className={`px-1 py-0.2 rounded-sm text-[9px] font-bold ${
                                  alloc.newStatus === 'Paid'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-orange-100 text-orange-900 border border-orange-300'
                                }`}>
                                  {alloc.newStatus === 'Paid' ? 'पूर्ण' : `बाकी ₹${(alloc.exp - alloc.newTotalPaid).toLocaleString('en-IN')}`}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setShowScheduleModal(true)}
                        className="px-2.5 py-1 rounded-sm bg-amber-50 hover:bg-amber-100 text-[#5A1A14] border border-amber-300 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Calendar className="w-3 h-3 text-primary" />
                        <span>सविस्तर हप्ता चार्ट पहा</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 text-center text-gray-500 flex flex-col items-center justify-center min-h-[260px] space-y-2">
                    <div className="p-2.5 rounded-full bg-slate-100 text-gray-400 border border-gray-200">
                      <Coins className="w-6 h-6" />
                    </div>
                    <div className="text-xs font-bold text-gray-700">कोणतेही आरडी खाते निवडलेले नाही</div>
                    <p className="text-[11px] text-gray-500 max-w-[230px]">
                      डावीकडील यादीतून आरडी खाते निवडताच येथे हप्ते प्रगती, थकीत दंड, FIFO वाटप आणि एकूण जमा रक्कम दिसेल.
                    </p>
                  </div>
                )}
              </div>

              {/* Collapsible Accounting Voucher Preview Card */}
              {rdVoucherPreview.length > 0 && (
                <div className="bg-white rounded-sm shadow-xs border border-gray-200 overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b border-gray-200 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-primary" />
                      <span>लेखा व्हाउचर प्रिव्ह्यू</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-sm border bg-emerald-50 text-emerald-700 border-emerald-200">
                        संतुलित
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowVoucherPreview((prev) => !prev)}
                        className="text-[11px] text-primary hover:underline font-bold flex items-center gap-0.5 cursor-pointer"
                      >
                        {showVoucherPreview ? (
                          <>लपवा <ChevronUp className="w-3 h-3" /></>
                        ) : (
                          <>पाहा <ChevronDown className="w-3 h-3" /></>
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
                          {rdVoucherPreview.map((entry, idx) => (
                            <tr key={idx}>
                              <td className="py-1 px-2 font-bold text-slate-600">{entry.drCr}</td>
                              <td className="py-1 px-2 font-medium text-slate-800 truncate max-w-[160px]" title={entry.ledgerName}>
                                {entry.ledgerName}
                              </td>
                              <td className="py-1 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {fmtAmt(entry.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-slate-50 border-t border-gray-200 font-bold text-[10.5px]">
                          <tr>
                            <td colSpan={2} className="py-1 px-2 text-right text-slate-600">एकूण:</td>
                            <td className="py-1 px-2 text-right font-mono text-primary">{fmtAmt(curTotalPayable)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </form>
      ) : (
        /* ==================== BULK MODE: CBS BULK COLLECTION WORKSPACE ==================== */
        <div className="bg-white rounded-sm shadow-xs border border-gray-200 border-t-2 border-primary p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-gray-200">
            <div className="flex items-center gap-2 flex-wrap">
              <Layers className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary uppercase tracking-wide">
                एकत्रित हप्ता संकलन यादी (Bulk Collection)
              </h2>
              {selectedBulkCount > 0 && (
                <span className="px-2 py-0.5 bg-primary/10 text-primary font-bold rounded-sm text-[10.5px] border border-primary/25 font-mono">
                  {selectedBulkCount} खाती • ₹{fmtAmt(bulkSelectedTotal)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={bulkSearch}
                  onChange={(e) => setBulkSearch(e.target.value)}
                  placeholder="खाते क्र., जुना क्र., नाव शोधा..."
                  className="h-8 pl-7 pr-2 text-xs border border-gray-300 rounded-sm bg-white text-slate-900 focus:outline-none focus:border-primary w-48"
                />
              </div>

              <select
                value={bulkPayMode}
                onChange={(e) => setBulkPayMode(e.target.value as 'Cash' | 'Bank')}
                className="h-8 text-xs border border-gray-300 rounded-sm px-2 bg-white text-primary font-bold focus:outline-none focus:border-primary cursor-pointer"
              >
                <option value="Cash">💵 रोख (Cash)</option>
                <option value="Bank">🏦 बँक ट्रान्सफर (Bank)</option>
              </select>

              <div className="flex items-center gap-1 bg-slate-100 border border-gray-300 rounded-sm px-1.5 h-8">
                <CbsDateInput
                  value={collectionDate || activeBusinessDate}
                  onChange={(e) => setCollectionDate(e.target.value)}
                  className="text-xs bg-transparent text-slate-800 font-mono font-semibold focus:outline-none cursor-not-allowed w-24"
                  disabled
                  readOnly
                />
                <Lock size={10} className="text-emerald-700" />
              </div>

              <button
                type="button"
                onClick={handleBulkSubmit}
                disabled={loading || selectedBulkCount === 0}
                className="h-8 px-4 bg-primary hover:opacity-90 text-white text-xs font-bold rounded-sm transition-all disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{loading ? 'प्रक्रिया होत आहे...' : `निवडलेले हप्ते जमा करा (${selectedBulkCount})`}</span>
              </button>
            </div>
          </div>

          <div className="p-2.5 bg-slate-50/90 rounded-sm border border-gray-200 border-l-4 border-l-primary">
            {bulkPayMode === 'Bank' ? (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-7">
                  <label className="block text-[11px] font-bold text-gray-700 mb-0.5">
                    बँक जी.एल. खाते निवडा (Bank GL Account) <span className="text-rose-600">*</span>
                  </label>
                  <BankLedgerSelect
                    ledgers={allLedgers}
                    value={bulkBankLedgerId}
                    onChange={(id) => setBulkBankLedgerId(id)}
                    hideLabel
                    showCountBadge
                  />
                </div>
                <div className="md:col-span-5">
                  <label className="block text-[11px] font-bold text-gray-700 mb-0.5">बॅच चेक / UTR / संदर्भ क्र. (ऐच्छिक)</label>
                  <input
                    type="text"
                    placeholder="उदा. UTR12345678 किंवा बॅच चेक क्र."
                    value={bulkChequeNo}
                    onChange={(e) => setBulkChequeNo(e.target.value)}
                    className={`${ctrlClass} font-mono font-bold`}
                  />
                </div>
              </div>
            ) : (
              <CashLedgerReflectBadge
                transactionType="Collection"
                customTitle="एकत्रित हप्ता जमा होणारे रोख खाते (Bulk Cash Collection Ledger)"
                className="!py-1.5 !px-2"
              />
            )}
          </div>

          <div className="overflow-x-auto rounded-sm border border-gray-200">
            <table className="w-full text-left border-collapse leading-tight text-xs">
              <thead>
                <tr className="bg-[#5A1A14] text-amber-50 text-[10.5px] font-bold uppercase tracking-wider border-b border-amber-400/30">
                  <th className="py-1.5 px-2 w-10 text-center whitespace-nowrap">
                    <input
                      type="checkbox"
                      onChange={(e) => handleSelectAllBulk(e.target.checked)}
                      className="rounded-sm border-slate-300 accent-primary h-3.5 w-3.5 cursor-pointer"
                      title="सर्व निवडा"
                    />
                  </th>
                  <th className="py-1.5 px-2 whitespace-nowrap">खाते क्रमांक / नाव</th>
                  <th className="py-1.5 px-2 text-right whitespace-nowrap">मासिक हप्ता (₹)</th>
                  <th className="py-1.5 px-2 text-center whitespace-nowrap">भरलेले / एकूण</th>
                  <th className="py-1.5 px-2 text-center w-24 whitespace-nowrap">हप्ते (Qty)</th>
                  <th className="py-1.5 px-2 text-center w-28 whitespace-nowrap">दंड (₹)</th>
                  <th className="py-1.5 px-2 text-right whitespace-nowrap">एकूण जमा (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-amber-100 text-xs text-slate-700">
                {filteredBulkAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500 font-medium">
                      कोणतीही सक्रिय आरडी खाती उपलब्ध नाहीत.
                    </td>
                  </tr>
                ) : (
                  filteredBulkAccounts.map((acc) => {
                    const row = bulkRows[acc.rdAccountID] || { count: 1, penalty: 0, selected: false };
                    const subtotal = acc.installmentAmount * row.count + row.penalty;
                    return (
                      <tr key={acc.rdAccountID} className={`${row.selected ? 'bg-teal-50/50' : ''} hover:bg-primary/5 transition-colors`}>
                        <td className="py-1.5 px-2 text-center align-middle">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) => handleBulkRowChange(acc.rdAccountID, 'selected', e.target.checked)}
                            className="rounded-sm border-slate-300 accent-primary h-3.5 w-3.5 cursor-pointer"
                          />
                        </td>
                        <td className="py-1.5 px-2 font-semibold text-slate-800 align-middle">
                          <div className="font-mono font-bold text-primary flex items-center gap-1.5 flex-wrap">
                            <span>{acc.accountNo}</span>
                            {(acc.legacyAccountNumber || (acc as any).LegacyAccountNumber) && (
                              <span className="bg-purple-100 text-purple-950 border border-purple-300 px-1 py-0.2 rounded-sm font-mono font-bold text-[9px]">
                                🏷️ {acc.legacyAccountNumber || (acc as any).LegacyAccountNumber}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                selectRdAccount(acc);
                                setShowScheduleModal(true);
                              }}
                              className="p-0.5 text-primary hover:bg-primary/10 rounded-sm cursor-pointer"
                              title="हप्ता वेळापत्रक चार्ट पहा"
                            >
                              <Calendar className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="text-[10px] text-slate-500 font-normal">
                            {acc.memberName} ({acc.schemeName})
                          </div>
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono font-bold text-[#5A1A14] align-middle">
                          ₹{fmtAmt(acc.installmentAmount)}
                        </td>
                        <td className="py-1.5 px-2 text-center font-medium align-middle">
                          {acc.totalPaidInstallments} / {acc.durationMonths}
                        </td>
                        <td className="py-1.5 px-2 text-center align-middle">
                          <input
                            type="number"
                            value={row.count}
                            onChange={(e) =>
                              handleBulkRowChange(acc.rdAccountID, 'count', Math.max(1, parseInt(e.target.value, 10) || 1))
                            }
                            className="w-16 h-7 px-1.5 bg-white border border-gray-300 rounded-sm text-center text-slate-800 text-xs focus:outline-none focus:border-primary font-bold font-mono"
                            min="1"
                          />
                        </td>
                        <td className="py-1.5 px-2 text-center align-middle">
                          <input
                            type="number"
                            value={row.penalty}
                            onChange={(e) =>
                              handleBulkRowChange(acc.rdAccountID, 'penalty', Math.max(0, parseFloat(e.target.value) || 0))
                            }
                            className="w-20 h-7 px-1.5 bg-white border border-gray-300 rounded-sm text-right text-slate-800 text-xs focus:outline-none focus:border-primary font-medium font-mono"
                            min="0"
                          />
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono font-bold text-emerald-700 align-middle">
                          ₹{fmtAmt(subtotal)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-xs">
                <tr>
                  <td colSpan={6} className="py-2 px-3 text-right text-slate-700">
                    निवडलेल्या एकूण {selectedBulkCount} खात्यांची बेरीज:
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-primary">
                    ₹{fmtAmt(bulkSelectedTotal)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Reject Confirmation Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-5 max-w-md w-full shadow-2xl border border-gray-200 space-y-4">
            <div className="flex items-center gap-2 text-rose-600 border-b border-rose-100 pb-2">
              <span className="text-xl">❌</span>
              <h3 className="font-bold text-sm">आरडी हप्ता भरणा व्हाउचर नामंजूर / रद्द करा</h3>
            </div>

            <p className="text-xs text-gray-600">
              व्हाउचर क्र. <strong className="text-gray-900 font-mono">{passingVoucherData?.voucherNo || voucherId}</strong> नामंजूर करण्याचे कारण खालीलप्रमाणे नोंदवा:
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

      {/* Interactive Multi-RD Account Selector Modal (CIF-First) */}
      {showMultiRdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden border border-amber-200">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-[#7C2418] via-[#B44814] to-purple-900 px-4 py-3 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 bg-white/10 rounded-lg">
                  <Coins className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <div className="font-bold text-sm flex items-center gap-2">
                    <span>आरडी खाते निवडा (Select RD Account)</span>
                    <span className="text-[10px] bg-amber-400 text-[#4A1410] font-black px-2 py-0.5 rounded-full">
                      एकूण {customerMatchingRds.length} आरडी खाती
                    </span>
                  </div>
                  <p className="text-xs text-amber-200 mt-0.5">
                    खातेदार: <strong className="text-white">{multiRdCustomerInfo?.name || 'खातेदार'}</strong>
                    {multiRdCustomerInfo?.cifNo && multiRdCustomerInfo.cifNo !== '-' && (
                      <span className="ml-2 font-mono text-amber-200">
                        [CIF: {multiRdCustomerInfo.cifNo}]
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMultiRdModal(false)}
                className="text-white/80 hover:text-white hover:bg-white/10 p-1.5 rounded cursor-pointer transition-colors"
                title="बंद करा"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body: List of RD Accounts */}
            <div className="p-4 max-h-[60vh] overflow-y-auto space-y-2.5 bg-slate-50">
              <div className="text-xs text-slate-700 font-semibold mb-2 flex items-center justify-between">
                <span>कृपया हप्ता जमा करण्यासाठी योग्य आरडी खाते निवडा:</span>
                <span className="text-[11px] text-slate-500">क्लिक करून निवडा</span>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                {customerMatchingRds.map((acc: RdAccount) => {
                  const isCurrent = selectedAcc?.rdAccountID === acc.rdAccountID;
                  return (
                    <div
                      key={acc.rdAccountID}
                      onClick={() => {
                        selectRdAccount(acc);
                        setShowMultiRdModal(false);
                      }}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isCurrent
                          ? 'bg-orange-50/80 border-[#B44814] ring-2 ring-[#B44814] shadow-sm'
                          : 'bg-white hover:bg-orange-50/40 border-slate-200 hover:border-amber-300 shadow-2xs'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div className={`p-2 rounded-lg mt-0.5 ${isCurrent ? 'bg-[#B44814] text-white' : 'bg-slate-100 text-slate-600'}`}>
                          <CreditCard className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-xs text-slate-900 tracking-wide">
                              {acc.accountNo}
                            </span>
                            {(acc.legacyAccountNumber || (acc as any).LegacyAccountNumber) && (
                              <span className="bg-purple-100 text-purple-950 border border-purple-300 px-1.5 py-0.2 rounded font-mono font-bold text-[9.5px]">
                                🏷️ जुने आरडी: {acc.legacyAccountNumber || (acc as any).LegacyAccountNumber}
                              </span>
                            )}
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                              {acc.status || 'Active'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 font-semibold mt-1">
                            योजना: <span className="text-slate-800 font-bold">{acc.schemeName}</span>
                            {acc.openingDate && (
                              <span className="text-slate-400 font-normal ml-2">
                                (सुरू: {new Date(acc.openingDate).toLocaleDateString('en-GB')})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            हप्ता भरले: <span className="font-semibold text-slate-700">{acc.totalPaidInstallments || 0} / {acc.durationMonths} महिने</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 sm:text-right w-full sm:w-auto justify-between sm:justify-end border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-100">
                        <div>
                          <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">मासिक हप्ता रक्कम</div>
                          <div className="text-sm font-black text-[#9A3412]">
                            ₹ {(acc.installmentAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            selectRdAccount(acc);
                            setShowMultiRdModal(false);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                            isCurrent
                              ? 'bg-[#B44814] text-white hover:bg-[#9A3412]'
                              : 'bg-white hover:bg-[#B44814] hover:text-white text-[#9A3412] border border-amber-300'
                          }`}
                        >
                          <CheckCircle className="w-3.5 h-3.5" />
                          <span>{isCurrent ? 'निवडलेले आहे' : 'हे खाते निवडा'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-100 px-4 py-2.5 border-t border-slate-200 flex justify-between items-center text-xs">
              <span className="text-slate-500 font-medium">
                आरडी खाते निवडल्यावर दंड व हप्ता तपशील आपोआप लोड होतील.
              </span>
              <button
                type="button"
                onClick={() => setShowMultiRdModal(false)}
                className="px-3.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg font-bold cursor-pointer transition-colors"
              >
                बंद करा (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Featured RD Installment Schedule Chart Modal */}
      {showScheduleModal && selectedAcc && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 animate-in fade-in duration-150">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-[97vw] xl:max-w-[1460px] max-h-[92vh] flex flex-col overflow-hidden border border-slate-300">
            {/* Modal Header */}
            <div className="bg-[#9A3412] text-white p-3.5 flex justify-between items-center rounded-t-xl shadow-xs">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-white/10 rounded-lg">
                  <Calendar className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <span>आरडी हप्ता परतफेड वेळापत्रक चार्ट (RD Installment Schedule)</span>
                    <span className="bg-white/20 text-white text-[11px] px-2 py-0.5 rounded font-mono font-bold">
                      {selectedAcc.accountNo}
                    </span>
                    {(selectedAcc.legacyAccountNumber || (selectedAcc as any).LegacyAccountNumber) && (
                      <span className="bg-amber-400 text-amber-950 text-[10px] px-2 py-0.5 rounded font-mono font-bold">
                        🏷️ जुने आरडी: {selectedAcc.legacyAccountNumber || (selectedAcc as any).LegacyAccountNumber}
                      </span>
                    )}
                  </h2>
                  <p className="text-[11px] text-amber-100 mt-0.5 flex flex-wrap items-center gap-2">
                    <span>खातेदार: <strong className="text-white">{selectedAcc.memberName || selectedAcc.customerName || '-'}</strong></span>
                    <span>•</span>
                    <span>योजना: <strong className="text-white">{selectedAcc.schemeName}</strong></span>
                    <span>•</span>
                    <span>मासिक हप्ता: <strong className="text-white">₹ {(selectedAcc.installmentAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></span>
                    <span>•</span>
                    <span>कालावधी: <strong className="text-white">{selectedAcc.durationMonths} महिने</strong></span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowScheduleModal(false)}
                className="text-white/80 hover:text-white hover:bg-white/10 p-1.5 rounded-lg transition-colors cursor-pointer"
                title="बंद करा"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal KPI Summaries */}
            <div className="bg-orange-50/60 p-3 border-b border-amber-100 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="bg-white p-2.5 rounded-lg border border-slate-200 shadow-2xs">
                <span className="text-slate-500 text-[10.5px] block font-medium">एकूण हप्ते (Total)</span>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-sm font-bold text-slate-900">{schedule.length} महिने</span>
                  <span className="text-[11px] font-mono font-semibold text-slate-600">
                    ₹ {schedule.reduce((acc, c) => acc + (c.expectedAmount || 0), 0).toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              <div className="bg-white p-2.5 rounded-lg border border-emerald-200 shadow-2xs">
                <span className="text-emerald-700 text-[10.5px] block font-semibold">जमा हप्ते (Paid)</span>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-sm font-bold text-emerald-800">
                    {schedule.filter((s) => s.status === 'Paid').length} हप्ते
                  </span>
                  <span className="text-[11px] font-mono font-bold text-emerald-700">
                    ₹ {schedule.reduce((acc, c) => acc + (c.paidAmount || 0), 0).toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              <div className="bg-white p-2.5 rounded-lg border border-amber-200 shadow-2xs">
                <span className="text-amber-800 text-[10.5px] block font-semibold">चालू देय / अंशतः बाकी (Due)</span>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-sm font-bold text-amber-900">
                    {schedule.filter((s) => s.status !== 'Paid' && s.status !== 'Overdue').length} हप्ते
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-amber-800">
                    ₹ {schedule.filter((s) => s.status !== 'Paid' && s.status !== 'Overdue').reduce((acc, c) => acc + Math.max(0, (c.expectedAmount || 0) - (c.paidAmount || 0)), 0).toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              <div className="bg-white p-2.5 rounded-lg border border-rose-200 shadow-2xs">
                <span className="text-rose-700 text-[10.5px] block font-semibold">थकीत हप्ते व दंड (Overdue)</span>
                <div className="flex items-baseline justify-between mt-1">
                  <span className="text-sm font-bold text-rose-800">
                    {schedule.filter((s) => s.status === 'Overdue').length} हप्ते
                  </span>
                  <span className="text-[11px] font-mono font-bold text-rose-700">
                    दंड: ₹ {schedule.reduce((acc, c) => acc + (c.penaltyCharged || 0), 0).toLocaleString('en-IN')}
                  </span>
                </div>
              </div>
            </div>

            {/* Modal Body / CBS Schedule Table */}
            <div className="flex-1 overflow-auto p-4 bg-slate-50/50">
              <div className="bg-white rounded-lg border border-slate-200 overflow-hidden shadow-2xs">
                <table className="w-full text-[11px] text-left border-collapse leading-tight">
                  <thead>
                    <tr className="bg-[#5A1A14] text-amber-50 font-bold border-b border-amber-400/30 text-[11px] uppercase tracking-wider">
                      <th className="py-1.5 px-2.5 text-center w-12 border-r border-amber-400/25 whitespace-nowrap">हप्ता</th>
                      <th className="py-1.5 px-2 text-center border-r border-amber-400/25 whitespace-nowrap">देय दिनांक (Due Date)</th>
                      <th className="py-1.5 px-2 text-right border-r border-amber-400/25 whitespace-nowrap">अपेक्षित हप्ता (₹)</th>
                      <th className="py-1.5 px-2 text-center border-r border-amber-400/25 whitespace-nowrap">भरणा दिनांक (Paid Date)</th>
                      <th className="py-1.5 px-2 text-right border-r border-amber-400/25 whitespace-nowrap">भरलेली रक्कम (₹)</th>
                      <th className="py-1.5 px-2.5 text-center border-r border-amber-400/25 whitespace-nowrap">विलंब दिवस</th>
                      <th className="py-1.5 px-2.5 text-right border-r border-amber-400/25 whitespace-nowrap">दंड आकारणी (₹)</th>
                      <th className="py-1.5 px-2 text-center border-r border-amber-400/25 whitespace-nowrap">व्हाउचर क्र.</th>
                      <th className="py-1.5 px-2 text-center whitespace-nowrap">हप्ता स्थिती</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 text-[11.5px] font-mono">
                    {schedule.map((s) => {
                      const isPaid = s.status === 'Paid';
                      const isPartial = s.status === 'Partial';
                      const isOverdue = s.status === 'Overdue';
                      const isCurrentNext = !isPaid && !isOverdue && !isPartial && s.installmentNo === (selectedAcc.totalPaidInstallments + 1);
                      const isExt = s.isExtended || s.installmentNo > (selectedAcc.durationMonths || 0);
                      const remDue = Math.max(0, (s.expectedAmount || 0) - (s.paidAmount || 0));

                      return (
                        <tr
                          key={s.installmentNo}
                          className={`hover:bg-orange-50/50 transition-colors ${
                            isCurrentNext ? 'bg-amber-50/80 font-bold' : isPaid ? 'bg-emerald-50/20' : isPartial ? 'bg-orange-50/50' : ''
                          }`}
                        >
                          <td className="py-1 px-2.5 text-center font-bold text-slate-900 border-r border-slate-200 align-middle">
                            #{s.installmentNo}
                            {isCurrentNext && (
                              <span className="block text-[9px] text-amber-700 uppercase font-sans font-extrabold">
                                चालू हप्ता
                              </span>
                            )}
                            {isExt && (
                              <span className="block text-[9px] text-purple-700 font-sans font-extrabold">
                                वाढीव हप्ता
                              </span>
                            )}
                          </td>
                          <td className="py-1 px-2 text-center text-slate-700 border-r border-slate-200 align-middle">
                            {s.dueDate ? new Date(s.dueDate).toLocaleDateString('en-GB') : '-'}
                          </td>
                          <td className="py-1 px-2 text-right font-bold text-slate-900 border-r border-slate-200 align-middle">
                            ₹ {Number(s.expectedAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="py-1 px-2 text-center text-slate-700 border-r border-slate-200 align-middle">
                            {s.paidDate ? new Date(s.paidDate).toLocaleDateString('en-GB') : '-'}
                          </td>
                          <td className="py-1 px-2 text-right font-bold border-r border-slate-200 align-middle">
                            {s.paidAmount > 0 ? (
                              <span className={isPaid ? "text-emerald-700" : "text-orange-700"}>
                                ₹ {Number(s.paidAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                {isPartial && (
                                  <span className="block text-[10px] text-orange-800 font-semibold">
                                    बाकी: ₹ {Number(remDue).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-slate-400 font-normal">-</span>
                            )}
                          </td>
                          <td className="py-1 px-2.5 text-center text-slate-700 border-r border-slate-200 align-middle">
                            {s.overdueDays > 0 ? (
                              <span className="text-rose-700 font-bold">{s.overdueDays} दिवस</span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="py-1 px-2.5 text-right font-bold border-r border-slate-200 align-middle">
                            {s.penaltyCharged > 0 ? (
                              <span className="text-rose-700">
                                ₹ {Number(s.penaltyCharged).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                              </span>
                            ) : (
                              <span className="text-slate-400 font-normal">-</span>
                            )}
                          </td>
                          <td className="py-1 px-2 text-center font-bold text-slate-800 border-r border-slate-200 align-middle">
                            {s.voucherNo || (isPaid ? 'जमा' : isPartial ? 'अंशतः' : '-')}
                          </td>
                          <td className="py-1 px-2 text-center align-middle">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                isPaid
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : isPartial
                                  ? 'bg-orange-100 text-orange-900 border border-orange-300'
                                  : isOverdue
                                  ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                  : 'bg-amber-100 text-amber-900 border border-amber-300'
                              }`}
                            >
                              {isPaid ? '🟢 जमा (Paid)' : isPartial ? `🟠 अंशतः बाकी / Pending (₹${remDue.toLocaleString('en-IN')})` : isOverdue ? '🔴 थकीत (Overdue)' : '🟡 देय (Pending)'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {schedule.length === 0 && !loadingSchedule && (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-slate-400 italic">
                          हप्ता वेळापत्रक उपलब्ध नाही.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 font-bold text-slate-950 border-t-2 border-slate-300 text-xs">
                      <td colSpan={2} className="py-2.5 px-3 text-right uppercase tracking-wider border-r border-slate-200">
                        एकूण बेरीज:
                      </td>
                      <td className="py-2.5 px-3 text-right border-r border-slate-200 text-slate-900 font-mono">
                        ₹ {schedule.reduce((acc, c) => acc + (c.expectedAmount || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-3 text-center border-r border-slate-200">-</td>
                      <td className="py-2.5 px-3 text-right text-emerald-800 border-r border-slate-200 font-mono">
                        ₹ {schedule.reduce((acc, c) => acc + (c.paidAmount || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-2.5 px-2.5 text-center border-r border-slate-200">-</td>
                      <td className="py-2.5 px-2.5 text-right text-rose-700 border-r border-slate-200 font-mono">
                        ₹ {schedule.reduce((acc, c) => acc + (c.penaltyCharged || 0), 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td colSpan={2}></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-100 px-4 py-2.5 border-t border-slate-200 flex flex-wrap justify-between items-center gap-2 text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrintSchedule}
                  disabled={schedule.length === 0}
                  className="px-3.5 py-1.5 bg-[#B44814] hover:bg-[#9A3412] text-white font-bold rounded-lg transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>वेळापत्रक प्रिंट करा (Print)</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportScheduleCsv}
                  disabled={schedule.length === 0}
                  className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold rounded-lg transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>एक्सेल (CSV) डाउनलोड</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowScheduleModal(false)}
                className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-lg transition-colors cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Post-Maturity / Over-Duration Continuation Confirmation Modal */}
      {postMaturityConfirmModal && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden border-2 border-amber-400">
            <div className="bg-gradient-to-r from-amber-500 to-orange-600 text-white px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-white shrink-0" />
                <h3 className="font-bold text-sm">ठेव कालावधी पूर्ण झाल्याची सूचना</h3>
              </div>
              <button
                type="button"
                onClick={() => !loading && setPostMaturityConfirmModal(null)}
                disabled={loading}
                className="text-white/90 hover:text-white p-1 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs text-slate-800">
              <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg font-bold text-sm text-amber-950 leading-relaxed">
                ठेव कालावधी पूर्ण झाला आहे, तरीही पुढील हप्ता घ्यायचा आहे का?
              </div>

              <div className="max-h-48 overflow-y-auto space-y-2">
                {postMaturityConfirmModal.accountsInfo.map((info, idx) => (
                  <div key={idx} className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-mono font-bold text-[#7C2418]">{info.accountNo}</span>
                      {info.legacyNo && (
                        <span className="bg-purple-100 text-purple-950 border border-purple-300 px-1.5 py-0.2 rounded font-mono font-bold text-[10px]">
                          🏷️ जुने आरडी: {info.legacyNo}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-900">
                      खातेदार: {info.memberName}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
                      <span>भरलेले हप्ते: <strong className="text-slate-900">{info.paidInstallments} / {info.durationMonths} महिने</strong></span>
                      <span>आता जमा मुद्दल: <strong className="text-emerald-700 font-mono">₹{info.depositAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong></span>
                    </div>
                  </div>
                ))}
              </div>

              <p className="text-[11px] text-slate-500">
                <strong>&apos;होय&apos;</strong> निवडल्यास पुढील वाढीव हप्ता वेळापत्रकात जोडून व्यवहार सुरक्षितपणे सेव्ह केला जाईल.
              </p>
            </div>

            <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPostMaturityConfirmModal(null)}
                disabled={loading}
                className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold rounded-lg text-xs cursor-pointer transition-colors disabled:opacity-50"
              >
                नाही, रद्द करा (No)
              </button>
              <button
                type="button"
                onClick={() => {
                  if (postMaturityConfirmModal.mode === 'single') {
                    executeSingleCollection(true);
                  } else {
                    executeBulkCollection(true);
                  }
                }}
                disabled={loading}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs shadow-xs flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
              >
                <CheckCircle className="w-4 h-4" />
                <span>{loading ? 'जमा होत आहे...' : 'होय, पुढील हप्ता जमा करा (Yes)'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <OpeningBalanceSaveSuccessModal
        data={saveSuccessModal}
        onClose={() => setSaveSuccessModal(null)}
      />
    </div>
  );
}
