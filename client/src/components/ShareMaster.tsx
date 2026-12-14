import React, { useState, useEffect, useRef } from 'react';
import { getStoredAuthToken } from '../utils/authStorage';
import MemberSearchSelect from './common/MemberSearchSelect';
import ShareCertificatePreview from './ShareCertificatePreview';
import VoucherPrint from './VoucherPrint';
import SearchableSelect from './SearchableSelect';
import BankLedgerSelect from './common/BankLedgerSelect';
import { filterBankAccountLedgers } from '../utils/bankLedgerUtils';
import { getCachedMasterData } from '../utils/apiCache';
import { useAuth } from '../context/AuthContext';
import { 
  PlusCircle, 
  Users, 
  BookOpen, 
  Printer, 
  Edit2, 
  Trash2, 
  RotateCcw, 
  Search, 
  CheckCircle, 
  XCircle, 
  AlertTriangle, 
  RefreshCw, 
  Scale,
  CreditCard,
  Building,
  Wallet,
  ArrowRight,
  ArrowLeft,
  FileSpreadsheet,
  Layers,
  IndianRupee,
  Coins,
  X,
  Plus,
  Save,
  ChevronLeft,
  ChevronRight,
  Hash,
  UserPlus,
  Sparkles
} from 'lucide-react';
import * as XLSX from 'xlsx';
import CbsDateInput from './common/CbsDateInput';

interface Member {
  memberID: number;
  customerID?: number;
  firstName: string;
  middleName?: string;
  lastName: string;
  fullName?: string;
  customerName?: string;
  memberCode: string;
  cifNo?: string;
  legacyMemberNo?: string;
  mobileNo?: string;
  village?: string;
  taluka?: string;
  address?: string;
}

interface ShareAccount {
  shareAccountId: number;
  accountNo: string;
  totalShareAmount: number;
  totalShareCount: number;
  dividendPayableBalance?: number;
  openingDate?: string;
  status?: string;
}

interface CertificateData {
  certificateId: number;
  certificateNo: string;
  issueDate: string;
  memberName: string;
  memberNo: string;
  fromShareNo: number;
  toShareNo: number;
  numberOfShares: number;
  faceValue: number;
  totalAmount: number;
  memberAddress?: string;
  fatherHusbandName?: string;
  status: string;
  printCount: number;
}

interface ShareTransactionData {
  transactionId: number;
  shareAccountId: number;
  transactionDate: string;
  transactionType: string;
  numberOfShares: number;
  amount: number;
  narration?: string;
  voucherId?: number;
  voucherNo?: string;
  voucherType?: string;
  voucherStatus?: string;
  paymentMode?: string;
  memberId?: number;
  memberCode?: string;
  memberName?: string;
  accountNo?: string;
}

export interface ShareMasterProps {
  initialMemberId?: string | number | null;
  onNavigate?: (tab: string, params?: any) => void;
  voucherId?: string | number | null;
  isPassingMode?: boolean;
}

export default function ShareMaster({ initialMemberId, onNavigate, voucherId, isPassingMode }: ShareMasterProps = {}) {
  const queryParams = new URLSearchParams(window.location.search);
  const effectiveVoucherId = voucherId || queryParams.get('voucherId');
  const isPassing = isPassingMode || queryParams.get('passingMode') === 'true';

  const [passingVoucherData, setPassingVoucherData] = useState<any | null>(null);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  // Master Data
  const [members, setMembers] = useState<Member[]>(() => getCachedMasterData<Member[]>('/api/Members') || []);
  const [selectedMemberId, setSelectedMemberId] = useState<number | ''>('');
  const [legacyMemberNo, setLegacyMemberNo] = useState('');
  const [nextCertNo, setNextCertNo] = useState('CERT-2026-00001');
  const [customCertNo, setCustomCertNo] = useState('');
  const [isCustomCertNo, setIsCustomCertNo] = useState(false);
  const [legacyAccountNo, setLegacyAccountNo] = useState('');
  const [nextLegacyAccountNo, setNextLegacyAccountNo] = useState('1');
  const [nextFromShareNo, setNextFromShareNo] = useState<number>(1);
  const [shareAccount, setShareAccount] = useState<ShareAccount | null>(null);
  const [certificates, setCertificates] = useState<CertificateData[]>([]);
  const [memberTransactions, setMemberTransactions] = useState<ShareTransactionData[]>([]);
  const [allTransactions, setAllTransactions] = useState<ShareTransactionData[]>([]);

  // Pending Membership Applications Awaiting Share Allotment
  const [pendingMembers, setPendingMembers] = useState<any[]>([]);
  const [showPendingModal, setShowPendingModal] = useState(false);
  const [pendingSearch, setPendingSearch] = useState('');

  // Pop-up Modal for All Transactions
  const [showAllTxnModal, setShowAllTxnModal] = useState(false);
  const [memberHistoryTab, setMemberHistoryTab] = useState<'certificates' | 'ledger'>('certificates');

  // Payment Form States
  const [paymentMode, setPaymentMode] = useState<'Cash' | 'Transfer' | 'Bank' | 'LedgerTransfer'>('Cash');
  const [memberSavingAccounts, setMemberSavingAccounts] = useState<any[]>([]);
  const [selectedSavingAccountId, setSelectedSavingAccountId] = useState<number | ''>('');
  const [chequeNo, setChequeNo] = useState('');
  const [allLedgers, setAllLedgers] = useState<any[]>(() => getCachedMasterData<any[]>('/api/Ledgers') || []);
  const [selectedSourceLedgerId, setSelectedSourceLedgerId] = useState<number | ''>('');
  const [selectedBankLedgerId, setSelectedBankLedgerId] = useState<number | ''>('');
  const [selectedCashLedgerId, setSelectedCashLedgerId] = useState<number | ''>(47);

  const { user } = useAuth();
  const activeBusinessDate = user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0];

  // Form Inputs
  const [shareSchemes, setShareSchemes] = useState<any[]>([]);
  const [selectedShareSchemeId, setSelectedShareSchemeId] = useState<number | ''>('');
  const [numberOfShares, setNumberOfShares] = useState<number | ''>('');
  const [faceValue, setFaceValue] = useState<number>(100);
  const [transactionDate, setTransactionDate] = useState<string>(activeBusinessDate);
  const [narration, setNarration] = useState('');

  const activeShareScheme = React.useMemo(() => {
    if (!shareSchemes.length) return null;
    if (selectedShareSchemeId) {
      const found = shareSchemes.find(s => Number(s.shareSchemeId) === Number(selectedShareSchemeId));
      if (found) return found;
    }
    const activeOnly = shareSchemes.filter(s => s?.isActive);
    const pool = activeOnly.length > 0 ? activeOnly : shareSchemes;
    return [...pool].sort((a, b) => Number(b.shareSchemeId || 0) - Number(a.shareSchemeId || 0))[0] || null;
  }, [shareSchemes, selectedShareSchemeId]);

  useEffect(() => {
    if (user?.businessDate) {
      setTransactionDate(user.businessDate.split('T')[0]);
    }
  }, [user?.businessDate]);

  // Live Auto-Calculations matching MemberMaster layout
  const shareCapitalAmount = (Number(numberOfShares) || 0) * (faceValue || 100);
  const hasShares = numberOfShares !== '' && Number(numberOfShares) > 0;
  const autoFromShareNo = nextFromShareNo || 1;
  const autoToShareNo = hasShares ? autoFromShareNo + Number(numberOfShares) - 1 : 0;
  const autoCertificateNo = hasShares ? (nextCertNo || `CERT-${new Date().getFullYear()}-00001`) : '-';

  // Status & Feedback
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  // Search for All Transactions Modal
  const [allTxnSearch, setAllTxnSearch] = useState('');

  // Modals for Actions
  const [previewCertificate, setPreviewCertificate] = useState<CertificateData | null>(null);
  const [printingVoucherId, setPrintingVoucherId] = useState<number | null>(null);
  
  // 🌟 CBS Interactive Success Confirmation Modal State
  const [successModalData, setSuccessModalData] = useState<{
    open: boolean;
    memberId: number;
    memberCode: string;
    memberName: string;
    accountNo?: string;
    voucherNo: string;
    voucherId?: number;
    amount: number;
    numberOfShares: number;
    fromShareNo?: number | string;
    toShareNo?: number | string;
    certificateNo?: string;
    paymentMode: string;
    status: string;
    branchId?: number;
  } | null>(null);

  const [editTxnModal, setEditTxnModal] = useState<{ open: boolean; txn: ShareTransactionData | null }>({ open: false, txn: null });
  const [editTxnDate, setEditTxnDate] = useState('');
  const [editTxnNarration, setEditTxnNarration] = useState('');
  const [editTxnReason, setEditTxnReason] = useState('');

  const [cancelAllotModal, setCancelAllotModal] = useState<{ open: boolean; txn: ShareTransactionData | null }>({ open: false, txn: null });
  const [cancellationReason, setCancellationReason] = useState('');

  const [cancelCertModal, setCancelCertModal] = useState<{ open: boolean; cert: CertificateData | null }>({ open: false, cert: null });
  const [certCancelReason, setCertCancelReason] = useState('');
  const [certCancelPaymentMode, setCertCancelPaymentMode] = useState<'Cash' | 'Transfer' | 'Bank'>('Cash');
  const [certCancelBankLedgerId, setCertCancelBankLedgerId] = useState<number>(0);
  const [certCancelSavingAccountId, setCertCancelSavingAccountId] = useState<number | ''>('');

  const numberOfSharesInputRef = useRef<HTMLInputElement>(null);
  const formContainerRef = useRef<HTMLDivElement>(null);
  const isMountedRef = useRef(true);

  const labelClass = "block text-[11px] font-bold text-gray-700 mb-0.5";
  const inputClass = "w-full text-[11px] border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-medium transition duration-150 h-[28px]";

  // Calculations for summary stats from transactions (excluding OpeningBalance)
  const summaryStats = React.useMemo(() => {
    let totalShares = 0;
    let totalAmount = 0;
    const memberSet = new Set<number>();
    const nonOpTxns = allTransactions.filter(t => t.transactionType !== 'OpeningBalance');

    nonOpTxns.forEach(t => {
      if (t.memberId) memberSet.add(t.memberId);
      if (t.transactionType === 'Allotment') {
        totalShares += t.numberOfShares || 0;
        totalAmount += t.amount || 0;
      } else if (t.transactionType === 'TransferOut' || t.transactionType === 'Transfer-Out' || t.transactionType === 'Surrender' || t.transactionType === 'Withdrawal') {
        totalShares -= t.numberOfShares || 0;
        totalAmount -= t.amount || 0;
      }
    });

    return {
      shareholderCount: memberSet.size,
      totalShares: Math.max(0, totalShares),
      totalAmount: Math.max(0, totalAmount),
      totalTransactions: nonOpTxns.length
    };
  }, [allTransactions]);

  const filteredAllTransactions = React.useMemo(() => {
    const list = allTransactions.filter(t => t.transactionType !== 'OpeningBalance');
    if (!allTxnSearch.trim()) return list;
    const q = allTxnSearch.toLowerCase().trim();
    return list.filter(t => {
      const name = (t.memberName || '').toLowerCase();
      const code = (t.memberCode || '').toLowerCase();
      const vch = (t.voucherNo || '').toLowerCase();
      const narr = (t.narration || '').toLowerCase();
      return name.includes(q) || code.includes(q) || vch.includes(q) || narr.includes(q);
    });
  }, [allTransactions, allTxnSearch]);

  useEffect(() => {
    isMountedRef.current = true;
    fetchInitialData();
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isPassing && effectiveVoucherId) {
      loadPassingVoucher(effectiveVoucherId);
    }
  }, [isPassing, effectiveVoucherId]);

  const loadPassingVoucher = async (vId: string | number) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/ShareAccounts/by-voucher/${vId}`);
      if (res.ok) {
        const data = await res.json();
        setPassingVoucherData(data);
        if (data.member?.memberID) {
          setSelectedMemberId(data.member.memberID);
          setLegacyMemberNo(data.member.legacyMemberNo || '');
          loadShareData(data.member.memberID);
        }
        if (data.numberOfShares) setNumberOfShares(data.numberOfShares);
        if (data.paymentMode) setPaymentMode(data.paymentMode);
        if (data.bankLedgerId) setSelectedBankLedgerId(Number(data.bankLedgerId));
        if (data.voucher?.narration) setNarration(data.voucher.narration);
        if (data.voucher?.voucherDate) setTransactionDate(data.voucher.voucherDate.split('T')[0]);
      }
    } catch (e) {
      console.error('Failed to load passing voucher', e);
    } finally {
      setLoading(false);
    }
  };

  const handleDirectPass = async () => {
    if (!effectiveVoucherId) return;
    setActionLoading(true);
    try {
      const res = await fetch('/api/VoucherPosting/Post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([Number(effectiveVoucherId)])
      });
      if (res.ok) {
        alert('व्हाउचर यशस्वीरित्या मंजूर व पास करण्यात आले!');
        if (onNavigate) {
          onNavigate('voucher-posting');
        } else {
          window.location.href = '/?tab=voucher-posting';
        }
      } else {
        const err = await res.json().catch(() => ({}));
        alert('पासिंग अयशस्वी: ' + (err.message || 'सर्व्हर त्रुटी'));
      }
    } catch (e) {
      alert('सर्व्हर त्रुटी.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!effectiveVoucherId || !rejectReason.trim()) {
      alert('कृपया नामंजूर करण्याचे कारण प्रविष्ट करा.');
      return;
    }
    setActionLoading(true);
    try {
      const res = await fetch(`/api/VoucherPosting/${effectiveVoucherId}?reason=${encodeURIComponent(rejectReason)}`, {
        method: 'DELETE'
      });
      if (res.ok) {
        alert('व्हाउचर नामंजूर / रद्द करण्यात आले!');
        setRejectModalOpen(false);
        if (onNavigate) {
          onNavigate('voucher-posting');
        } else {
          window.location.href = '/?tab=voucher-posting';
        }
      } else {
        const err = await res.json().catch(() => ({}));
        alert('रद्द करणे अयशस्वी: ' + (err.message || 'सर्व्हर त्रुटी'));
      }
    } catch (e) {
      alert('सर्व्हर त्रुटी.');
    } finally {
      setActionLoading(false);
    }
  };

  const fetchPendingMembers = async () => {
    try {
      const token = getStoredAuthToken();
      const res = await fetch('/api/Members/pending-allotment', {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (res.ok && isMountedRef.current) {
        const data = await res.json();
        setPendingMembers(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      if (isMountedRef.current) console.error('Error fetching pending members', e);
    }
  };

  const fetchInitialData = () => {
    fetchShareSchemes();
    fetchNextShareConfig();
    fetchLedgers();
    fetchPendingMembers();
    setTimeout(() => {
      if (!isMountedRef.current) return;
      fetchMembers();
      fetchAllTransactions();
    }, 40);
  };

  const fetchShareSchemes = async () => {
    try {
      const token = getStoredAuthToken();
      const res = await fetch('/api/ShareSchemes', {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (res.ok && isMountedRef.current) {
        const raw = await res.json();
        const list = Array.isArray(raw) ? raw : (raw?.value || []);
        setShareSchemes(list);
        const activeOnly = list.filter((s: any) => s?.isActive);
        const pool = activeOnly.length > 0 ? activeOnly : list;
        const latest = [...pool].sort((a: any, b: any) => Number(b.shareSchemeId || 0) - Number(a.shareSchemeId || 0))[0];
        if (latest) {
          setSelectedShareSchemeId(Number(latest.shareSchemeId));
          if (Number(latest.shareFaceValue) > 0) {
            setFaceValue(Number(latest.shareFaceValue));
          }
        }
      }
    } catch (e) {
      if (isMountedRef.current) console.error('Error fetching share schemes', e);
    }
  };

  const fetchLedgers = async () => {
    try {
      const res = await fetch('/api/Ledgers');
      if (res.ok) {
        const data = await res.json();
        if (!isMountedRef.current) return;
        setAllLedgers(data);
        if (data.length > 0) {
          setSelectedSourceLedgerId(data[0].ledgerID);

          const bLedgers = filterBankAccountLedgers(data);
          setSelectedBankLedgerId(bLedgers.length > 0 ? bLedgers[0].ledgerID : '');

          const cLedgers = data.filter((l: any) => 
            (l.accountType || '').toLowerCase() === 'cash' || 
            (l.ledgerName || '').includes('रोख') || 
            (l.ledgerName || '').toLowerCase().includes('cash')
          );
          if (cLedgers.length > 0) {
            setSelectedCashLedgerId(cLedgers[0].ledgerID);
          }
        }
      }
    } catch (e) {
      if (isMountedRef.current) console.error('Error fetching ledgers', e);
    }
  };

  const fetchNextShareConfig = async (schemeId?: number, memberType?: string) => {
    try {
      const params = new URLSearchParams();
      if (schemeId) params.set('shareSchemeId', String(schemeId));
      if (memberType) params.set('memberType', memberType);
      const qs = params.toString();
      const res = await fetch(`/api/ShareAccounts/NextShareConfig${qs ? `?${qs}` : ''}`);
      if (res.ok) {
        const data = await res.json();
        if (!isMountedRef.current) return;
        if (data.nextCertificateNo) setNextCertNo(data.nextCertificateNo);
        if (data.nextFromShareNo) setNextFromShareNo(data.nextFromShareNo);
        if (Number(data.faceValue) > 0) setFaceValue(Number(data.faceValue));
        if (data.shareSchemeId && !selectedShareSchemeId) setSelectedShareSchemeId(Number(data.shareSchemeId));
        const nextLegAcc = data.nextLegacyAccountNo ? String(data.nextLegacyAccountNo) : '1';
        setNextLegacyAccountNo(nextLegAcc);
        if (!selectedMemberId) {
          setLegacyAccountNo(nextLegAcc);
        }
      }
    } catch (e) {
      if (isMountedRef.current) console.error(e);
    }
  };

  const selectMemberById = (mId: number, memberList = members) => {
    const sel = memberList.find(m => m.memberID === mId) || memberList.find(m => m.customerID === mId);
    if (sel) {
      setSelectedMemberId(sel.memberID);
      setLegacyMemberNo(sel.legacyMemberNo || '');
      loadShareData(sel.memberID);
      if (shareSchemes.length > 0 && (sel as any).membershipType) {
        const mType = String((sel as any).membershipType).toLowerCase();
        const activeOnly = shareSchemes.filter((s: any) => s?.isActive);
        const pool = activeOnly.length > 0 ? activeOnly : shareSchemes;
        const matched = [...pool]
          .sort((a: any, b: any) => Number(b.shareSchemeId || 0) - Number(a.shareSchemeId || 0))
          .find((s: any) => (s.memberType || '').toLowerCase() === mType);
        if (matched) {
          setSelectedShareSchemeId(Number(matched.shareSchemeId));
          if (Number(matched.shareFaceValue) > 0) setFaceValue(Number(matched.shareFaceValue));
        }
      }
    }
  };

  const fetchMembers = async () => {
    try {
      const token = getStoredAuthToken();
      const membersRes = await fetch('/api/Members', {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (membersRes.ok) {
        const data = await membersRes.json();
        if (!isMountedRef.current) return;
        const safeList: Member[] = Array.isArray(data) ? data : [];
        setMembers(safeList);

        if (safeList.length > 0) {
          const urlParams = new URLSearchParams(window.location.search);
          const memberIdParam = initialMemberId || urlParams.get('memberId');
          if (memberIdParam) {
            const mId = parseInt(String(memberIdParam));
            const target = safeList.find(m => m.memberID === mId);
            if (target) {
              selectMemberById(mId, safeList);
            }
          }
        }
      }
    } catch (e) {
      if (isMountedRef.current) console.error(e);
    }
  };

  useEffect(() => {
    if (initialMemberId && members.length > 0) {
      const mId = parseInt(String(initialMemberId));
      if (!isNaN(mId) && mId !== selectedMemberId) {
        selectMemberById(mId, members);
      }
    }
  }, [initialMemberId, members]);

  const fetchAllTransactions = async () => {
    try {
      const res = await fetch('/api/ShareAccounts/AllTransactions');
      if (res.ok) {
        const data = await res.json();
        if (!isMountedRef.current) return;
        setAllTransactions(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      if (isMountedRef.current) console.error(e);
    }
  };

  const fetchMemberSavingAccounts = async (memberId: number, customerId?: number) => {
    try {
      const selected = members.find((m: any) => m.memberID === memberId);
      const cId = customerId || selected?.customerID;
      const url = cId 
        ? `/api/SavingAccounts?customerId=${cId}&memberId=${memberId}`
        : `/api/SavingAccounts?memberId=${memberId}`;
      const res = await fetch(url);
      if (res.ok) {
        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
          const data = await res.json();
          if (!isMountedRef.current) return;
          const memberAccs = Array.isArray(data) ? data.filter((a: any) => a.status === 'Active') : [];
          setMemberSavingAccounts(memberAccs);
          if (memberAccs.length > 0) {
            setSelectedSavingAccountId(memberAccs[0].savingAccountId || memberAccs[0].savingAccountID);
          } else {
            setSelectedSavingAccountId('');
          }
        }
      }
    } catch (err) {
      if (isMountedRef.current) console.error('Failed to fetch saving accounts', err);
    }
  };

  const loadShareData = async (memberId: number) => {
    setLoading(true);
    setShareAccount(null);
    setCertificates([]);
    setMemberTransactions([]);
    setMessage(null);
    const selected = members.find((m: any) => m.memberID === memberId);
    fetchMemberSavingAccounts(memberId, selected?.customerID);
    try {
      const [accRes, certRes, txnRes] = await Promise.all([
        fetch(`/api/ShareAccounts/ByMember/${memberId}`),
        fetch(`/api/ShareCertificates/ByMember/${memberId}`),
        fetch(`/api/ShareAccounts/TransactionsByMember/${memberId}`)
      ]);

      if (!isMountedRef.current) return;

      if (accRes.ok && accRes.headers.get('content-type')?.includes('application/json')) {
        const accData = await accRes.json();
        setShareAccount(accData);
        if (accData?.legacyAccountNumber) {
          setLegacyAccountNo(accData.legacyAccountNumber);
        } else {
          setLegacyAccountNo(selected?.legacyMemberNo || nextLegacyAccountNo || '1');
        }
      } else {
        setLegacyAccountNo(selected?.legacyMemberNo || nextLegacyAccountNo || '1');
      }
      if (certRes.ok && certRes.headers.get('content-type')?.includes('application/json')) {
        setCertificates(await certRes.json());
      }
      if (txnRes.ok && txnRes.headers.get('content-type')?.includes('application/json')) {
        const tData = await txnRes.json();
        const validTxns = Array.isArray(tData) ? tData.filter((t: any) => t.transactionType !== 'OpeningBalance') : [];
        setMemberTransactions(validTxns);
      }
    } catch (err) {
      if (isMountedRef.current) setMessage({ text: 'नेटवर्क त्रुटी: डेटा लोड होऊ शकला नाही.', type: 'error' });
    }
    if (isMountedRef.current) setLoading(false);

    setTimeout(() => {
      if (numberOfSharesInputRef.current) {
        numberOfSharesInputRef.current.focus();
        numberOfSharesInputRef.current.select();
      }
    }, 100);
  };

  const selectedMember = members.find(m => m.memberID === selectedMemberId) || members.find(m => m.customerID === selectedMemberId);

  const resetForm = () => {
    setSelectedMemberId('');
    setLegacyMemberNo('');
    setShareAccount(null);
    setCertificates([]);
    setMemberTransactions([]);
    setNumberOfShares('');
    setNarration('');
    setPaymentMode('Cash');
    setCustomCertNo('');
    setIsCustomCertNo(false);
    setLegacyAccountNo('');
    setMessage(null);
    fetchNextShareConfig();
  };

  // ➕ CREATE: Allot Shares
  const handleAllot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMemberId) {
      setMessage({ text: '⚠️ कृपया प्रथम खातेदार / सभासद निवडा.', type: 'error' });
      return;
    }
    if (!numberOfShares || Number(numberOfShares) <= 0) {
      setMessage({ text: '⚠️ कृपया शेअर्स संख्या (कमितकमी १) प्रविष्ट करा.', type: 'error' });
      return;
    }

    if (paymentMode === 'Transfer') {
      if (!selectedSavingAccountId) {
        setMessage({ text: '⚠️ कृपया रक्कम वर्ग करण्यासाठी बचत खाते निवडा.', type: 'error' });
        return;
      }
      const reqShareAmt = Number(numberOfShares) * Number(faceValue || 0);
      const selSb: any = memberSavingAccounts.find((a: any) => Number(a.savingAccountID) === Number(selectedSavingAccountId));
      if (selSb && reqShareAmt > 0) {
        const curBal = Number(selSb.currentBalance ?? 0);
        const minBal = Number(selSb.minimumBalance ?? 0);
        const lienAmt = Number(selSb.lienAmount ?? 0);
        const availBal = Math.max(0, curBal - lienAmt - minBal);
        if (reqShareAmt > availBal) {
          setMessage({
            text: `⚠️ बचत खात्यात अपुरी वर्गपात्र शिल्लक! (किमान शिल्लक ₹${minBal.toFixed(2)} व तारण ₹${lienAmt.toFixed(2)} वगळून उपलब्ध: ₹${availBal.toFixed(2)}, आवश्यक रक्कम: ₹${reqShareAmt.toFixed(2)})`,
            type: 'error'
          });
          return;
        }
      }
    }
    if (paymentMode === 'Bank' && (!selectedBankLedgerId || Number(selectedBankLedgerId) <= 0)) {
      setMessage({ text: '⚠️ कृपया वैध बँक खाते लेजर निवडा.', type: 'error' });
      return;
    }
    if (paymentMode === 'LedgerTransfer' && !selectedSourceLedgerId) {
      setMessage({ text: '⚠️ कृपया रक्कम वर्ग करण्यासाठी लेजर निवडा.', type: 'error' });
      return;
    }

    setLoading(true);
    setMessage(null);

    const payload = {
      customerId: selectedMember?.customerID || undefined,
      memberId: selectedMember?.memberID || selectedMemberId,
      shareSchemeId: selectedShareSchemeId ? Number(selectedShareSchemeId) : (activeShareScheme?.shareSchemeId ? Number(activeShareScheme.shareSchemeId) : undefined),
      numberOfShares: Number(numberOfShares),
      transactionDate: transactionDate,
      faceValue: faceValue,
      fromShareNo: autoFromShareNo,
      toShareNo: autoToShareNo,
      certificateNo: isCustomCertNo && customCertNo.trim() ? customCertNo.trim() : (autoCertificateNo !== '-' ? autoCertificateNo : null),
      legacyAccountNumber: legacyAccountNo.trim() || null,
      paymentMode: paymentMode,
      savingAccountId: paymentMode === 'Transfer' ? selectedSavingAccountId : null,
      bankLedgerId: paymentMode === 'Bank' ? Number(selectedBankLedgerId) : null,
      sourceLedgerId: paymentMode === 'LedgerTransfer' ? selectedSourceLedgerId : null,
      chequeNo: paymentMode === 'Bank' ? chequeNo : null,
      narration: narration.trim() || 'भाग भांडवल वाटप'
    };

    try {
      const res = await fetch('/api/ShareAccounts/Allot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (res.ok) {
        const mem = members.find(m => m.memberID === selectedMemberId);
        const memberFullName = mem?.fullName || [mem?.firstName, mem?.middleName, mem?.lastName].filter(Boolean).join(' ').trim() || mem?.customerName || 'सभासद';
        setSuccessModalData({
          open: true,
          memberId: selectedMemberId as number,
          memberCode: mem?.memberCode || '',
          memberName: memberFullName,
          accountNo: data.accountNo,
          voucherNo: data.voucherNo || '',
          voucherId: data.voucherId,
          amount: data.amount || shareCapitalAmount,
          numberOfShares: Number(numberOfShares),
          fromShareNo: autoFromShareNo,
          toShareNo: autoToShareNo,
          certificateNo: data.certificateNo || autoCertificateNo,
          paymentMode: paymentMode,
          status: data.status || 'Pending',
          branchId: data.branchId
        });

        setMessage({ 
          text: `✅ ${data.message || 'शेअर्स वाटप अर्ज यशस्वीरित्या जतन झाला!'} (व्हाउचर क्र.: ${data.voucherNo || 'तयार झाले'}, प्रमाणपत्र: ${data.certificateNo || 'तयार झाले'})`, 
          type: 'success' 
        });
        setNumberOfShares('');
        setNarration('');
        loadShareData(selectedMemberId as number);
        fetchNextShareConfig();
        fetchMembers();
        fetchPendingMembers();
        fetchAllTransactions();
      } else {
        setMessage({ text: `❌ त्रुटी: ${data.message || 'वाटप अयशस्वी.'}`, type: 'error' });
      }
    } catch (err) {
      setMessage({ text: 'सर्व्हरशी संपर्क होऊ शकला नाही.', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  // ✏️ UPDATE: Edit Transaction
  const handleOpenEditTxn = (txn: ShareTransactionData) => {
    setEditTxnModal({ open: true, txn });
    setEditTxnDate(txn.transactionDate ? txn.transactionDate.split('T')[0] : '');
    setEditTxnNarration(txn.narration || '');
    setEditTxnReason('');
  };

  const handleSaveEditTxn = async () => {
    if (!editTxnModal.txn) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/ShareAccounts/Transactions/${editTxnModal.txn.transactionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionDate: editTxnDate,
          narration: editTxnNarration,
          editReason: editTxnReason
        })
      });

      if (res.ok) {
        setMessage({ text: '✅ व्यवहार यशस्वीरीत्या अद्ययावत केला!', type: 'success' });
        setEditTxnModal({ open: false, txn: null });
        if (selectedMemberId) loadShareData(selectedMemberId as number);
        fetchAllTransactions();
      } else {
        const err = await res.json();
        setMessage({ text: `❌ संपादन अयशस्वी: ${err.message || ''}`, type: 'error' });
      }
    } catch (e) {
      setMessage({ text: 'सर्व्हर त्रुटी.', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  // ❌ DELETE / REVERSE: Cancel Allotment
  const handleOpenCancelAllot = (txn: ShareTransactionData) => {
    setCancelAllotModal({ open: true, txn });
    setCancellationReason('');
  };

  const handleConfirmCancelAllot = async () => {
    if (!cancelAllotModal.txn) return;
    if (!cancellationReason.trim()) {
      alert('कृपया रद्दीकरणाचे कारण प्रविष्ट करा.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`/api/ShareAccounts/Transactions/${cancelAllotModal.txn.transactionId}/Cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cancellationReason })
      });

      const data = await res.json();
      if (res.ok) {
        setMessage({ text: `✅ ${data.message || 'शेअर वाटप यशस्वीरीत्या रद्द व रिव्हर्स केले!'}`, type: 'success' });
        setCancelAllotModal({ open: false, txn: null });
        if (selectedMemberId) loadShareData(selectedMemberId as number);
        fetchMembers();
        fetchAllTransactions();
        fetchNextShareConfig();
      } else {
        setMessage({ text: `❌ रद्दीकरण अयशस्वी: ${data.message || ''}`, type: 'error' });
      }
    } catch (e) {
      setMessage({ text: 'सर्व्हर त्रुटी.', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const handleCancelCertificate = (cert: CertificateData) => {
    setCancelCertModal({ open: true, cert });
    setCertCancelReason('');
    setCertCancelPaymentMode('Cash');
    const bLedgers = filterBankAccountLedgers(allLedgers);
    setCertCancelBankLedgerId(bLedgers.length > 0 ? bLedgers[0].ledgerID : 0);
    setCertCancelSavingAccountId(memberSavingAccounts.length > 0 ? memberSavingAccounts[0].savingAccountID : '');
  };

  const handleConfirmCancelCertificate = async () => {
    if (!cancelCertModal.cert) return;
    if (!certCancelReason.trim()) {
      setMessage({ text: '⚠️ कृपया प्रमाणपत्र रद्दीकरणाचे कारण प्रविष्ट करा.', type: 'error' });
      return;
    }
    if (certCancelPaymentMode === 'Transfer' && !certCancelSavingAccountId) {
      setMessage({ text: '⚠️ कृपया परतावा जमा करण्यासाठी सभासदाचे बचत खाते निवडा.', type: 'error' });
      return;
    }
    if (certCancelPaymentMode === 'Bank' && (!certCancelBankLedgerId || certCancelBankLedgerId <= 0)) {
      setMessage({ text: '⚠️ बँक परताव्यासाठी कृपया वैध बँक खाते लेजर निवडा.', type: 'error' });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`/api/ShareCertificates/${cancelCertModal.cert.certificateId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: certCancelReason.trim(),
          paymentMode: certCancelPaymentMode,
          savingAccountId: certCancelPaymentMode === 'Transfer' ? Number(certCancelSavingAccountId) : null,
          bankLedgerId: certCancelPaymentMode === 'Bank' ? certCancelBankLedgerId : null
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setMessage({ text: `✅ ${data.message || 'प्रमाणपत्र यशस्वीरीत्या रद्द केले.'}`, type: 'success' });
        setCancelCertModal({ open: false, cert: null });
        if (selectedMemberId) loadShareData(selectedMemberId as number);
        fetchAllTransactions();
        fetchNextShareConfig();
      } else {
        setMessage({ text: `❌ त्रुटी: ${data.message || data || 'प्रमाणपत्र रद्दीकरण अयशस्वी.'}`, type: 'error' });
      }
    } catch (e) {
      setMessage({ text: 'सर्व्हर त्रुटी.', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const handleExportAllTxnExcel = () => {
    if (filteredAllTransactions.length === 0) return alert('एक्सपोर्ट करण्यासाठी डेटा उपलब्ध नाही.');
    const rows = filteredAllTransactions.map((t, idx) => ({
      'अ.क्र.': idx + 1,
      'दिनांक': t.transactionDate ? t.transactionDate.split('T')[0] : '-',
      'सभासदाचे नाव': t.memberName || '-',
      'सभासद कोड': t.memberCode || t.accountNo || '-',
      'व्यवहार प्रकार': t.transactionType,
      'शेअर्स संख्या': t.numberOfShares,
      'रक्कम (₹)': t.amount,
      'व्हाउचर क्र.': t.voucherNo || '-',
      'शेरा / तपशील': t.narration || '-'
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'ShareTransactions');
    XLSX.writeFile(wb, `Share_Transactions_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  return (
    <div className="p-2 sm:p-3 max-w-6xl mx-auto min-h-screen flex flex-col bg-slate-50 text-[11px] font-sans">
      
      {/* ========================================================================= */}
      {/* 1. TOP SLEEK CBS HEADER BANNER                                            */}
      {/* ========================================================================= */}
      <div className="bg-white px-3.5 py-2.5 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-2xs">
            <Scale size={18} className="stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-gray-900 tracking-tight flex items-center gap-2">
              <span>भाग भांडवल व्यवस्थापन</span>
              <span className="text-[10px] font-semibold text-primary font-mono hidden sm:inline">(Share Capital Management)</span>
            </h1>
            <p className="text-[11px] text-gray-500 font-medium">
              सुटसुटीत शेअर वाटप नोंद (Allotment Entry), खातावणी आणि शेअर प्रमाणपत्रे प्रिंटिंग
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          {/* PENDING MEMBERS BUTTON */}
          <button
            type="button"
            onClick={() => {
              fetchPendingMembers();
              setShowPendingModal(true);
            }}
            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-sm text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer relative"
            title="सभासदत्व अर्ज भरलेले व शेअर्स वाटपासाठी प्रलंबित असलेले नवीन सभासद"
          >
            <UserPlus className="w-4 h-4" />
            <span>📋 नवीन सभासद अर्ज ({pendingMembers.length})</span>
            {pendingMembers.length > 0 && (
              <span className="flex h-2 w-2 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-300 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-red-400"></span>
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={resetForm}
            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-sm text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>नवीन नोंद (Reset)</span>
          </button>

          {/* VIEW ALL TRANSACTIONS MODAL */}
          <button
            type="button"
            onClick={() => {
              fetchAllTransactions();
              setShowAllTxnModal(true);
            }}
            className="px-3.5 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="संस्थेतील सर्व शेअर वाटप व व्यवहार नोंदी पहा"
          >
            <BookOpen className="w-4 h-4" />
            <span>📋 सर्व शेअर्स व्यवहार ({allTransactions.length})</span>
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. FOUR FINANCIAL KPI METRIC SUMMARY CARDS                                */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-primary/10 text-primary border border-primary/20 rounded">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">एकूण भागधारक</div>
            <div className="text-sm font-black text-gray-900">{summaryStats.shareholderCount}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
            <IndianRupee className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">एकूण भाग भांडवल (₹)</div>
            <div className="text-sm font-black text-emerald-800">
              ₹{summaryStats.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-orange-50 text-[#9A3412] border border-amber-200 rounded">
            <Coins className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">एकूण शेअर्स संख्या</div>
            <div className="text-sm font-black text-[#4A1410]">{summaryStats.totalShares}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-amber-50 text-amber-700 border border-amber-200 rounded">
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">संस्थेतील सर्व व्यवहार</div>
            <div className="text-sm font-black text-amber-800">{summaryStats.totalTransactions}</div>
          </div>
        </div>
      </div>

      {/* Alert Messages */}
      {message && (
        <div className={`mb-3 p-2 rounded-sm font-bold flex items-center justify-between border text-xs shadow-2xs ${
          message.type === 'success' ? 'bg-emerald-50 text-emerald-800 border-emerald-300' :
          message.type === 'error' ? 'bg-rose-50 text-rose-800 border-rose-300' : 'bg-primary/5 text-primary border-primary/20'
        }`}>
          <div className="flex items-center gap-2">
            {message.type === 'success' && <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />}
            {message.type === 'error' && <XCircle className="w-4 h-4 text-rose-600 shrink-0" />}
            {message.type === 'info' && <AlertTriangle className="w-4 h-4 text-primary shrink-0" />}
            <span>{message.text}</span>
          </div>
          <button 
            type="button" 
            onClick={() => setMessage(null)}
            className="text-gray-400 hover:text-gray-700 text-sm font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* ⚠️ Checker Mode Notification Banner */}
      {isPassing && (
        <div className="mb-3 bg-gradient-to-r from-amber-500/15 via-amber-500/10 to-amber-500/5 border-2 border-amber-500/40 rounded-sm p-3 shadow-xs">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-500 text-slate-950 rounded font-bold text-base">
                🛡️
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 bg-amber-500 text-slate-950 text-[10px] font-black rounded uppercase tracking-wider">
                    चेकर मोड (Checker Mode) - भाग भांडवल वाटप
                  </span>
                  <span className="text-xs text-amber-700 font-semibold font-mono">
                    व्हाउचर क्र: {passingVoucherData?.voucher?.voucherNo || effectiveVoucherId}
                  </span>
                </div>
                <h2 className="text-sm font-bold text-slate-900 mt-0.5">
                  शेअर वाटप पडताळणी व पासिंग (Strict Read-Only Verification)
                </h2>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  मेकर-चेकर नियमानुसार सर्व माहिती लॉक करण्यात आली आहे. कृपया शेअर्स वाटप, रक्कम व खातेदार माहिती तपासून व्हाउचर मंजूर अथवा नामंजूर करा.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate ? onNavigate('voucher-posting') : window.location.href = '/?tab=voucher-posting'}
              className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 text-xs font-semibold rounded border border-amber-500/30 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>पासिंग यादीकडे परत जा</span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. MAIN CLEAN SINGLE UNIFIED ALLOTMENT FORM                               */}
      {/* ========================================================================= */}
      <div 
        ref={formContainerRef}
        className="bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border border-gray-200 space-y-3"
      >
        <form onSubmit={handleAllot} className="space-y-3">
          <fieldset disabled={isPassing} className="space-y-3">
          
          {/* Section 1: Member Selection & Share Details */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
              <div className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-primary" />
                <h2 className="text-xs font-bold text-primary">१. सभासद व शेअर्स वाटप माहिती (Member & Share Details)</h2>
              </div>
              {selectedMember && (
                <div>
                  {(!shareAccount || shareAccount.totalShareCount === 0) ? (
                    <span className="text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 rounded shadow-2xs flex items-center gap-1">
                      <Sparkles className="w-3 h-3 text-amber-600" />
                      🆕 प्रथम भाग वाटप (Initial Allotment)
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold bg-orange-50 text-[#5A1A14] border border-amber-200 px-2 py-0.5 rounded shadow-2xs flex items-center gap-1">
                      <Coins className="w-3 h-3 text-[#B44814]" />
                      ➕ अतिरिक्त शेअर्स वाटप (विद्यमान शेअर्स: {shareAccount.totalShareCount})
                    </span>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className={labelClass}>
                खातेदार / सभासद शोधा व निवडा (Select Member by Name / Code / Mobile) <span className="text-red-500">*</span>
              </label>
              <MemberSearchSelect
                members={members}
                value={selectedMemberId}
                isDisabled={isPassing}
                onChange={(val, selMember) => {
                  if (val) {
                    const sel = selMember || members.find(m => m.memberID === val) || members.find(m => m.customerID === val);
                    const targetMemberId = sel?.memberID || (val as number);
                    setSelectedMemberId(targetMemberId);
                    setLegacyMemberNo(sel?.legacyMemberNo || '');
                    loadShareData(targetMemberId);
                  } else {
                    setSelectedMemberId('');
                    setLegacyMemberNo('');
                    setShareAccount(null);
                    setCertificates([]);
                    setMemberTransactions([]);
                  }
                }}
                placeholder="-- सभासद नाव, कोड किंवा मोबाईलने शोधा व निवडा --"
                className="w-full text-xs"
              />
            </div>

            {/* Selected Member Info Preview Badge */}
            {selectedMember && (
              <div className="mt-2 p-2.5 bg-primary/5 border border-primary/20 rounded-sm text-[11px] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                <div>
                  <div className="font-bold text-gray-900 leading-tight text-xs flex items-center gap-2">
                    <span>{selectedMember.firstName} {selectedMember.middleName || ''} {selectedMember.lastName}</span>
                    {selectedMember.memberCode && !selectedMember.memberCode.startsWith('TEMP') ? (
                      <span className="font-mono text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.5 rounded font-bold shadow-2xs">
                        ★ सभासद: {selectedMember.memberCode}
                      </span>
                    ) : (
                      <span className="text-[10px] bg-amber-50 text-[#7C2418] border border-amber-200 px-1.5 py-0.5 rounded font-semibold">
                        खातेदार (नवीन शेअर वाटप)
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-gray-500 font-mono mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>ID: <strong>#{selectedMember.memberID}</strong></span>
                    {selectedMember.cifNo && <span>| CIF: <strong>{selectedMember.cifNo}</strong></span>}
                    {selectedMember.legacyMemberNo && <span>| जुना नंबर: <strong>{selectedMember.legacyMemberNo}</strong></span>}
                    {selectedMember.mobileNo && <span>| मो.: <strong>{selectedMember.mobileNo}</strong></span>}
                    {selectedMember.village && <span>| गाव: <strong>{selectedMember.village}</strong></span>}
                  </div>
                </div>
                <div className="text-left sm:text-right shrink-0 bg-white/70 px-2 py-1 rounded border border-primary/15">
                  <div className="text-[9px] text-gray-500 uppercase font-semibold">चालू भाग भांडवल</div>
                  <div className="font-mono font-bold text-primary text-xs">
                    ₹{(shareAccount ? shareAccount.totalShareAmount : 0).toFixed(2)}
                    <span className="text-[10px] font-normal text-gray-600 ml-1">
                      ({shareAccount ? shareAccount.totalShareCount : 0} शेअर्स)
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Scheme Selector Banner (Dynamic Face Value per ShareScheme) */}
            {shareSchemes.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50/50 border border-amber-200/80 rounded-sm px-2.5 py-1.5">
                <div className="flex items-center gap-2">
                  <label className="text-[11px] font-bold text-primary whitespace-nowrap">शेअर योजना (Share Scheme):</label>
                  <select
                    value={selectedShareSchemeId}
                    onChange={e => {
                      const sId = Number(e.target.value);
                      setSelectedShareSchemeId(sId || '');
                      const matched = shareSchemes.find(s => Number(s.shareSchemeId) === sId);
                      if (matched && Number(matched.shareFaceValue) > 0) {
                        setFaceValue(Number(matched.shareFaceValue));
                      }
                    }}
                    className="text-[11px] border border-primary/40 rounded-sm px-2 py-0.5 bg-white text-primary font-bold focus:outline-none focus:ring-1 focus:ring-primary h-[26px]"
                  >
                    {(shareSchemes.some(s => s?.isActive) ? shareSchemes.filter(s => s?.isActive) : shareSchemes).map(s => (
                      <option key={s.shareSchemeId} value={s.shareSchemeId}>
                        {s.schemeCode} - {s.schemeName} (₹{Number(s.shareFaceValue || 0).toLocaleString('en-IN')}/शेअर | {s.memberType})
                      </option>
                    ))}
                  </select>
                </div>
                {activeShareScheme && (
                  <div className="text-[10px] text-slate-600 font-semibold">
                    किमान: <span className="font-mono font-bold text-slate-800">{activeShareScheme.minSharesCount ?? 1}</span> | कमाल: <span className="font-mono font-bold text-slate-800">{activeShareScheme.maxSharesCount ?? 1000}</span> शेअर्स
                  </div>
                )}
              </div>
            )}

            {/* Row 1: Share Basic Allotment */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 pt-1.5 border-t border-gray-200">
              <div>
                <label className={labelClass}>वाटप तारीख (Date) <span className="text-red-500">*</span></label>
                <CbsDateInput 
                  className={`${inputClass} font-mono font-bold bg-slate-100 text-slate-800 cursor-not-allowed select-none`}
                  value={transactionDate}
                  readOnly={true}
                  disabled={true}
                  required
                />
              </div>

              <div>
                <label className={labelClass}>शेअर्स संख्या (Qty) <span className="text-red-500">*</span></label>
                <input 
                  ref={numberOfSharesInputRef}
                  type="number" 
                  min={activeShareScheme?.minSharesCount || 1}
                  max={activeShareScheme?.maxSharesCount || undefined}
                  placeholder={activeShareScheme ? `उदा. ${activeShareScheme.minSharesCount || 1}` : 'उदा. 10'}
                  className={`${inputClass} font-bold font-mono text-right text-primary`}
                  value={numberOfShares}
                  onChange={(e) => {
                    const val = e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value) || 0);
                    setNumberOfShares(val);
                  }}
                  required
                />
                <span className="text-[10px] text-slate-500 font-semibold">(@ ₹{faceValue}/शेअर)</span>
              </div>

              <div>
                <label className={labelClass}>प्रति शेअर दर (Rate ₹)</label>
                <input
                  type="number"
                  readOnly
                  value={faceValue}
                  className={`${inputClass} font-mono text-right bg-slate-50 cursor-not-allowed`}
                />
              </div>

              <div>
                <label className={labelClass}>शेअर्स रक्कम (Share Capital ₹)</label>
                <input
                  type="text"
                  readOnly
                  value={`₹ ${shareCapitalAmount.toLocaleString('en-IN')}`}
                  className={`${inputClass} font-mono font-bold text-emerald-800 bg-emerald-50 text-right cursor-not-allowed border-emerald-300`}
                />
              </div>
            </div>

            {/* Row 2: Auto-Calculated Share Range & Certificate No */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
              <div>
                <label className={labelClass}>
                  <span>शेअर्स नं. पासून (From Share No)</span>
                  <span className="text-[10px] text-[#B44814] font-bold ml-1">[Auto]</span>
                </label>
                <input
                  type="text"
                  readOnly
                  value={hasShares ? autoFromShareNo : '-'}
                  className={`${inputClass} font-mono font-bold bg-slate-50 text-slate-800 text-center cursor-not-allowed border-slate-300`}
                />
              </div>

              <div>
                <label className={labelClass}>
                  <span>शेअर्स नं. पर्यंत (To Share No)</span>
                  <span className="text-[10px] text-[#B44814] font-bold ml-1">[Auto]</span>
                </label>
                <input
                  type="text"
                  readOnly
                  value={hasShares ? autoToShareNo : '-'}
                  className={`${inputClass} font-mono font-bold bg-slate-50 text-slate-800 text-center cursor-not-allowed border-slate-300`}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <label className={labelClass}>
                    <span>सर्टिफिकेट क्र. (Cert No)</span>
                  </label>
                  <div className="flex items-center gap-1">
                    <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded ${
                      isCustomCertNo ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-slate-100 text-slate-600 border border-slate-200'
                    }`}>
                      {isCustomCertNo ? 'कस्टम' : 'ऑटो'}
                    </span>
                    {isCustomCertNo && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomCertNo(nextCertNo);
                          setIsCustomCertNo(false);
                        }}
                        className="text-[9px] text-primary hover:underline font-bold cursor-pointer"
                        title="सिस्टीमने जनरेट केलेल्या क्रमांकावर परत जा"
                      >
                        ↺ रीसेट
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="text"
                  value={isCustomCertNo ? customCertNo : (hasShares ? (customCertNo || autoCertificateNo) : '-')}
                  onChange={(e) => {
                    setCustomCertNo(e.target.value);
                    setIsCustomCertNo(true);
                  }}
                  placeholder="उदा. CERT-2026-00001"
                  className={`${inputClass} font-mono font-bold text-primary ${
                    isCustomCertNo ? 'border-amber-400 bg-amber-50/30' : 'bg-white'
                  }`}
                  disabled={isPassing}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <label className="text-[11px] font-bold text-gray-700">
                    <span>जुना शेअर खाते / नोंद क्र. (Legacy No)</span>
                  </label>
                  <span className="text-[9px] bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.2 rounded font-bold">
                    ⚡ स्वयं-सुचवलेला (Auto) | बदल करता येईल
                  </span>
                </div>
                <input
                  type="text"
                  value={legacyAccountNo}
                  onChange={(e) => setLegacyAccountNo(e.target.value)}
                  placeholder="उदा. 1 / OLD-SH-102"
                  className={`${inputClass} font-mono font-bold`}
                  disabled={isPassing}
                />
              </div>
            </div>
          </div>

          {/* Section 2: Payment Details */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1.5">
              <CreditCard className="w-4 h-4 text-primary" />
              <h2 className="text-xs font-bold text-primary">२. पेमेंट प्रकार व खातावणी तपशील (Payment & Accounting)</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              <div>
                <label className={labelClass}>पेमेंट प्रकार (Payment Mode) <span className="text-red-500">*</span></label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value as any)}
                  className={inputClass}
                >
                  <option value="Cash">💵 रोख जमा (Cash)</option>
                  <option value="Transfer">🔄 बचत खात्यातून वर्ग (Saving Transfer)</option>
                  <option value="Bank">🏦 बँक / चेक / RTGS (Bank Transfer)</option>
                  <option value="LedgerTransfer">📑 इतर लेजरमधून वर्ग (Ledger Transfer)</option>
                </select>
              </div>

              {/* Dynamic Payment Inputs */}
              {paymentMode === 'Transfer' && (
                <div>
                  <label className={labelClass}>बचत खाते निवडा <span className="text-red-500">*</span></label>
                  {memberSavingAccounts.length > 0 ? (
                    <select
                      value={selectedSavingAccountId}
                      onChange={(e) => setSelectedSavingAccountId(e.target.value === '' ? '' : parseInt(e.target.value))}
                      className={inputClass}
                      required
                    >
                      {memberSavingAccounts.map((acc: any) => {
                        const curBal = Number(acc.currentBalance ?? 0);
                        const minBal = Number(acc.minimumBalance ?? 0);
                        const lienAmt = Number(acc.lienAmount ?? 0);
                        const availBal = Math.max(0, curBal - lienAmt - minBal);
                        return (
                          <option key={acc.savingAccountID} value={acc.savingAccountID}>
                            {acc.accountNo} (शिल्लक: ₹{curBal.toFixed(2)} | वर्गपात्र: ₹{availBal.toFixed(2)} | किमान: ₹{minBal.toFixed(0)})
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <div className="text-[10px] text-rose-600 font-bold bg-rose-50 p-1.5 rounded border border-rose-200">
                      ⚠️ या सभासदाचे सक्रिय बचत खाते नाही.
                    </div>
                  )}
                </div>
              )}

              {paymentMode === 'Bank' && (
                <>
                  <div>
                    <BankLedgerSelect
                      ledgers={allLedgers}
                      value={selectedBankLedgerId}
                      onChange={(id) => setSelectedBankLedgerId(id || '')}
                      disabled={isPassing}
                      showCountBadge
                    />
                  </div>
                  <div>
                    <label className={labelClass}>चेक / UTR संदर्भ क्र.</label>
                    <input 
                      type="text" 
                      placeholder="उदा. CHQ123456" 
                      value={chequeNo}
                      onChange={(e) => setChequeNo(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                </>
              )}

              {paymentMode === 'LedgerTransfer' && (
                <div>
                  <label className={labelClass}>रक्कम वर्ग करण्यासाठी लेजर <span className="text-red-500">*</span></label>
                  <SearchableSelect 
                    options={allLedgers.map(l => ({ 
                      value: l.ledgerID.toString(), 
                      label: l.ledgerCode ? `${l.ledgerName} (${l.ledgerCode})` : l.ledgerName 
                    }))}
                    value={selectedSourceLedgerId ? selectedSourceLedgerId.toString() : ''}
                    onChange={(e: any) => {
                      const val = e?.target ? e.target.value : e;
                      setSelectedSourceLedgerId(val ? parseInt(String(val), 10) : '');
                    }}
                    placeholder="लेजर निवडा..."
                  />
                </div>
              )}

              <div>
                <label className={labelClass}>तपशील / शेरा (Narration)</label>
                <input 
                  type="text" 
                  className={inputClass}
                  placeholder="उदा. भाग भांडवल वाटप"
                  value={narration}
                  onChange={(e) => setNarration(e.target.value)}
                />
              </div>
            </div>
          </div>
          </fieldset>

          {/* Form Action Buttons */}
          {!isPassing ? (
            <div className="pt-2 flex justify-end gap-2 border-t border-gray-200">
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>रद्द करा (Reset)</span>
              </button>

              <button
                type="submit"
                disabled={loading}
                className="px-6 py-2 bg-primary hover:opacity-90 text-white font-bold rounded-sm text-xs shadow-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-all"
              >
                <Save className="w-4 h-4" />
                <span>
                  {loading 
                    ? 'प्रक्रिया सुरू आहे...' 
                    : (!shareAccount || shareAccount.totalShareCount === 0)
                    ? '💾 प्रथम शेअर्स वाटप करा व व्हाऊचर तयार करा (Initial Allotment)'
                    : '➕ अतिरिक्त शेअर्स वाटप करा व व्हाऊचर तयार करा (Allot Additional Shares)'}
                </span>
              </button>
            </div>
          ) : (
            <div className="mt-4 p-3 bg-slate-900 rounded-lg shadow-xl border border-amber-500/30 flex items-center justify-between z-40">
              <button
                type="button"
                onClick={() => onNavigate ? onNavigate('voucher-posting') : window.location.href = '/?tab=voucher-posting'}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded border border-slate-600 flex items-center gap-2 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>↩️ पासिंग यादीवर परत जा</span>
              </button>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => { setRejectReason(''); setRejectModalOpen(true); }}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded shadow flex items-center gap-1.5 cursor-pointer"
                >
                  <XCircle className="w-4 h-4" />
                  <span>❌ नामंजूर / रद्द करा</span>
                </button>
                <button
                  type="button"
                  onClick={handleDirectPass}
                  disabled={actionLoading}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded shadow flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle className="w-4 h-4" />
                  <span>{actionLoading ? 'पास होत आहे...' : '✅ मंजूर व पास करा (Authorize)'}</span>
                </button>
              </div>
            </div>
          )}

        </form>
      </div>

      {/* ========================================================================= */}
      {/* 4. MEMBER CERTIFICATES & PASSBOOK HISTORY (SHOWN WHEN MEMBER SELECTED)     */}
      {/* ========================================================================= */}
      {selectedMember && (
        <div className="mt-3 bg-white p-3.5 rounded-sm shadow-xs border border-gray-200 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-bold text-gray-900">
                {selectedMember.firstName} {selectedMember.lastName} - खातावणी व प्रमाणपत्रे
              </h2>
            </div>

            <div className="flex gap-1 bg-slate-100 p-0.5 rounded border border-slate-200">
              <button
                type="button"
                onClick={() => setMemberHistoryTab('certificates')}
                className={`px-3 py-1 rounded-sm text-[10px] font-bold transition cursor-pointer flex items-center gap-1 ${
                  memberHistoryTab === 'certificates' ? 'bg-primary text-white shadow-2xs' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Printer className="w-3 h-3" />
                <span>शेअर प्रमाणपत्रे ({certificates.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setMemberHistoryTab('ledger')}
                className={`px-3 py-1 rounded-sm text-[10px] font-bold transition cursor-pointer flex items-center gap-1 ${
                  memberHistoryTab === 'ledger' ? 'bg-primary text-white shadow-2xs' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <BookOpen className="w-3 h-3" />
                <span>खातावणी व व्यवहार ({memberTransactions.length})</span>
              </button>
            </div>
          </div>

          {/* Tab 1: Certificates View */}
          {memberHistoryTab === 'certificates' && (
            <div className="overflow-x-auto border border-gray-200 rounded-sm">
              <table className="w-full border-collapse text-[11px] leading-tight">
                <thead className="bg-[#5A1A14] text-amber-50 font-bold border-b border-amber-400/30">
                  <tr>
                    <th className="border-r border-amber-400/25 p-1.5 text-left whitespace-nowrap">सर्टिफिकेट क्र.</th>
                    <th className="border-r border-amber-400/25 p-1.5 text-left whitespace-nowrap">दिनांक</th>
                    <th className="border-r border-amber-400/25 p-1.5 text-right whitespace-nowrap">शेअर्स संख्या</th>
                    <th className="border-r border-amber-400/25 p-1.5 text-right whitespace-nowrap">रक्कम (₹)</th>
                    <th className="border-r border-amber-400/25 p-1.5 text-center whitespace-nowrap">स्थिती</th>
                    <th className="p-1.5 text-center w-28 whitespace-nowrap">कृती</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100 text-[11px] bg-white">
                  {certificates.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-gray-400 font-bold">
                        कोणतेही शेअर प्रमाणपत्र उपलब्ध नाही.
                      </td>
                    </tr>
                  ) : (
                    certificates.map((cert) => (
                      <tr key={cert.certificateId} className={`hover:bg-primary/5 transition-colors ${cert.status === 'Cancelled' ? 'bg-red-50 text-red-800 line-through opacity-70' : ''}`}>
                        <td className="p-1.5 border-r border-gray-200 font-bold font-mono text-primary align-middle">{cert.certificateNo}</td>
                        <td className="p-1.5 border-r border-gray-200 font-mono align-middle">{cert.issueDate}</td>
                        <td className="p-1.5 border-r border-gray-200 text-right font-bold text-gray-900 align-middle">{cert.numberOfShares}</td>
                        <td className="p-1.5 border-r border-gray-200 text-right font-bold text-emerald-700 align-middle">₹{cert.totalAmount.toFixed(2)}</td>
                        <td className="p-1.5 border-r border-gray-200 text-center align-middle">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            cert.status === 'Active' || cert.status === 'Issued' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-red-100 text-red-800 border border-red-300'
                          }`}>
                            {cert.status}
                          </span>
                        </td>
                        <td className="p-1.5 text-center space-x-1 whitespace-nowrap align-middle">
                          <button 
                            type="button"
                            onClick={() => setPreviewCertificate(cert)}
                            className="bg-primary/10 hover:bg-primary text-primary hover:text-white border border-primary/20 px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors"
                          >
                            🖨️ प्रिंट
                          </button>
                          {cert.status === 'Active' && (
                            <button 
                              type="button"
                              onClick={() => handleCancelCertificate(cert)}
                              className="bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors"
                            >
                              ❌ रद्द
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Tab 2: Passbook Ledger View */}
          {memberHistoryTab === 'ledger' && (
            <div className="overflow-x-auto border border-gray-200 rounded-sm">
              <table className="w-full border-collapse text-[11px] leading-tight">
                <thead className="bg-[#5A1A14] text-amber-50 font-bold border-b border-amber-400/30">
                  <tr>
                    <th className="border-r border-amber-400/25 p-1.5 text-left whitespace-nowrap">दिनांक</th>
                    <th className="border-r border-amber-400/25 p-1.5 text-center whitespace-nowrap">प्रकार</th>
                    <th className="border-r border-amber-400/25 p-1.5 text-right whitespace-nowrap">शेअर्स</th>
                    <th className="border-r border-amber-400/25 p-1.5 text-right whitespace-nowrap">रक्कम (₹)</th>
                    <th className="border-r border-amber-400/25 p-1.5 text-center whitespace-nowrap">व्हाउचर</th>
                    <th className="p-1.5 text-center w-24 whitespace-nowrap">कृती</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100 text-[11px] bg-white">
                  {memberTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-gray-400 font-bold">
                        कोणताही व्यवहार आढळला नाही.
                      </td>
                    </tr>
                  ) : (
                    memberTransactions.map((t) => {
                      const isAllotment = t.transactionType === 'Allotment';
                      return (
                        <tr key={t.transactionId} className="hover:bg-primary/5 transition-colors">
                          <td className="p-1.5 border-r border-gray-200 font-mono align-middle">{t.transactionDate ? t.transactionDate.split('T')[0] : '-'}</td>
                          <td className="p-1.5 border-r border-gray-200 text-center align-middle">
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
                              {t.transactionType}
                            </span>
                          </td>
                          <td className="p-1.5 border-r border-gray-200 text-right font-bold font-mono text-emerald-800 align-middle">+{t.numberOfShares}</td>
                          <td className="p-1.5 border-r border-gray-200 text-right font-bold font-mono text-primary align-middle">₹{t.amount.toFixed(2)}</td>
                          <td className="p-1.5 border-r border-gray-200 text-center font-mono text-[10px] text-gray-700 align-middle">{t.voucherNo || '-'}</td>
                          <td className="p-1.5 text-center space-x-1 whitespace-nowrap align-middle">
                            <button
                              type="button"
                              onClick={() => handleOpenEditTxn(t)}
                              className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded text-[10px] font-bold border border-amber-300 cursor-pointer transition-colors"
                              title="शेरा व तारीख संपादन करा"
                            >
                              ✏️
                            </button>
                            {t.voucherId && (
                              <button
                                type="button"
                                onClick={() => setPrintingVoucherId(t.voucherId ?? null)}
                                className="px-1.5 py-0.5 bg-orange-50 hover:bg-orange-100 text-[#7C2418] rounded text-[10px] font-bold border border-amber-300 cursor-pointer transition-colors"
                                title="जमा पावती / व्हाउचर प्रिंट करा"
                              >
                                🖨️
                              </button>
                            )}
                            {isAllotment && (
                              <button
                                type="button"
                                onClick={() => handleOpenCancelAllot(t)}
                                className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-800 rounded text-[10px] font-bold border border-rose-300 cursor-pointer transition-colors"
                                title="वाटप रद्द व रिव्हर्स करा"
                              >
                                ❌
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* POP-UP MODAL: ALL TRANSACTIONS LIST                                       */}
      {/* ========================================================================= */}
      {showAllTxnModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-[97vw] xl:max-w-[1460px] w-full max-h-[92vh] flex flex-col overflow-hidden">
            
            {/* Modal Header */}
            <div className="bg-primary text-white px-4 py-2.5 flex justify-between items-center shrink-0 border-b border-primary/20">
              <div className="flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-white" />
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span>संस्थेतील सर्व शेअर वाटप व व्यवहार इतिहास (All Share Transactions)</span>
                  <span className="bg-white/20 text-white text-[10px] px-2 py-0.5 rounded-full font-mono">
                    {filteredAllTransactions.length} नोंदी
                  </span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAllTxnModal(false)}
                className="text-white/80 hover:text-white hover:bg-white/10 p-1 rounded-sm transition-colors cursor-pointer"
                title="बंद करा (Close)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Filter Toolbar */}
            <div className="p-2.5 bg-slate-50 border-b border-gray-200 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2" />
                <input 
                  type="text" 
                  placeholder="सभासदाचे नाव, कोड, व्हाउचरने शोधा..." 
                  value={allTxnSearch}
                  onChange={(e) => setAllTxnSearch(e.target.value)}
                  className="pl-8 pr-6 py-1 border border-gray-300 rounded-sm text-xs h-[30px] w-64 lg:w-80 focus:outline-none focus:border-primary bg-white shadow-2xs"
                />
                {allTxnSearch && (
                  <button 
                    onClick={() => setAllTxnSearch('')} 
                    className="absolute right-2.5 top-1.5 text-gray-400 hover:text-gray-600 text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleExportAllTxnExcel}
                disabled={filteredAllTransactions.length === 0}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1 rounded-sm text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer"
                title="एक्सेल फाइल डाउनलोड करा"
              >
                <FileSpreadsheet size={13} />
                <span>एक्सेल एक्सपोर्ट</span>
              </button>
            </div>

            {/* Modal Table Content */}
            <div className="flex-1 overflow-auto p-2 bg-slate-100">
              <div className="bg-white rounded-sm shadow-xs border border-gray-200 overflow-hidden">
                <table className="w-full text-left border-collapse text-[11px] leading-tight">
                  <thead className="bg-[#5A1A14] sticky top-0 shadow-2xs text-amber-50 font-bold border-b border-amber-400/30">
                    <tr>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-center w-10 whitespace-nowrap">अ.क्र.</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-left w-24 whitespace-nowrap">दिनांक</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">सभासदाचे नाव</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-center w-28 whitespace-nowrap">प्रकार</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-right w-20 whitespace-nowrap">शेअर्स</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-right w-24 whitespace-nowrap">रक्कम (₹)</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-center w-36 whitespace-nowrap">व्हाउचर क्र.</th>
                      <th className="px-2 py-1.5 border-r border-amber-400/25 text-left whitespace-nowrap">शेरा</th>
                      <th className="px-2 py-1.5 text-center w-20 whitespace-nowrap">कृती</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 text-[11px] bg-white">
                    {filteredAllTransactions.map((t, idx) => (
                      <tr key={t.transactionId} className="hover:bg-primary/5 transition-colors">
                        <td className="px-2 py-1 border-r border-gray-200 text-center text-gray-500 align-middle">{idx + 1}</td>
                        <td className="px-2 py-1 border-r border-gray-200 font-mono align-middle">{t.transactionDate ? t.transactionDate.split('T')[0] : '-'}</td>
                        <td className="px-2 py-1 border-r border-gray-200 font-bold text-gray-900 align-middle">
                          {t.memberName} ({t.memberCode || t.accountNo})
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-center align-middle">
                          <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
                            {t.transactionType}
                          </span>
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-right font-mono font-bold text-emerald-800 align-middle">
                          +{t.numberOfShares}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-right font-mono font-bold text-primary align-middle">
                          ₹{t.amount.toFixed(2)}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-center font-mono text-[10px] text-gray-700 align-middle">
                          {t.voucherNo || '-'}
                        </td>
                        <td className="px-2 py-1 border-r border-gray-200 text-gray-700 text-[11px] align-middle">
                          {t.narration || '-'}
                        </td>
                        <td className="px-2 py-1 text-center space-x-1 whitespace-nowrap align-middle">
                          <button
                            type="button"
                            onClick={() => handleOpenEditTxn(t)}
                            className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded text-[10px] font-bold border border-amber-300 cursor-pointer transition-colors"
                            title="शेरा व तारीख संपादन करा"
                          >
                            ✏️
                          </button>
                          {t.voucherId && (
                            <button
                              type="button"
                              onClick={() => setPrintingVoucherId(t.voucherId ?? null)}
                              className="px-1.5 py-0.5 bg-orange-50 hover:bg-orange-100 text-[#7C2418] rounded text-[10px] font-bold border border-amber-300 cursor-pointer transition-colors"
                              title="जमा पावती / व्हाउचर प्रिंट करा"
                            >
                              🖨️
                            </button>
                          )}
                          {t.transactionType === 'Allotment' && (
                            <button
                              type="button"
                              onClick={() => handleOpenCancelAllot(t)}
                              className="px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-800 rounded text-[10px] font-bold border border-rose-300 cursor-pointer transition-colors"
                              title="वाटप रद्द व रिव्हर्स करा"
                            >
                              ❌
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {filteredAllTransactions.length === 0 && (
                      <tr>
                        <td colSpan={9} className="px-6 py-10 text-center text-gray-400 font-bold">
                          कोणताही व्यवहार सापडला नाही.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-2.5 bg-slate-50 border-t border-gray-200 flex justify-end items-center text-xs shrink-0">
              <button
                type="button"
                onClick={() => setShowAllTxnModal(false)}
                className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-sm text-xs font-bold transition-all cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ✏️ ACTION MODAL 1: EDIT TRANSACTION REMARKS & DATE */}
      {editTxnModal.open && editTxnModal.txn && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 animate-in fade-in">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 w-full max-w-lg overflow-hidden">
            <div className="bg-primary text-white px-4 py-2.5 flex justify-between items-center">
              <h3 className="text-xs font-bold flex items-center gap-1.5">
                <Edit2 className="w-4 h-4" />
                <span>व्यवहार शेरा व तारीख संपादन (Edit Narration & Date)</span>
              </h3>
              <button 
                onClick={() => setEditTxnModal({ open: false, txn: null })}
                className="text-white/80 hover:text-white font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-3.5">
              {/* Context Summary Card (Read-Only) */}
              <div className="bg-slate-50 border border-slate-200 rounded-sm p-3 text-xs space-y-2">
                <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
                  <span className="font-bold text-gray-900 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-primary" />
                    {editTxnModal.txn.memberName || (selectedMember ? `${selectedMember.firstName} ${selectedMember.lastName}` : 'खातेदार')}
                  </span>
                  <span className="font-mono text-[10px] font-bold bg-primary/10 text-primary border border-primary/20 px-1.5 py-0.5 rounded">
                    {editTxnModal.txn.memberCode || selectedMember?.memberCode || editTxnModal.txn.accountNo || `Acc #${editTxnModal.txn.shareAccountId}`}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <div className="text-[10px] text-gray-500 font-semibold">व्यवहार प्रकार</div>
                    <div className="font-bold text-primary">{editTxnModal.txn.transactionType}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-gray-500 font-semibold">शेअर्स संख्या</div>
                    <div className="font-mono font-bold text-emerald-800">+{editTxnModal.txn.numberOfShares} शेअर्स</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-gray-500 font-semibold">रक्कम</div>
                    <div className="font-mono font-bold text-gray-900">₹{editTxnModal.txn.amount.toFixed(2)}</div>
                  </div>
                </div>

                {editTxnModal.txn.voucherNo && (
                  <div className="text-[10px] text-gray-600 font-mono bg-white px-2 py-1 rounded border border-slate-200 flex items-center justify-between">
                    <span>व्हाउचर क्र.: <b>{editTxnModal.txn.voucherNo}</b></span>
                    <span className="text-emerald-700 font-bold">लेखा व्हाउचर लिंक आहे</span>
                  </div>
                )}
              </div>

              <div className="p-2 bg-amber-50 text-amber-900 border border-amber-200 rounded-sm text-[10.5px] leading-tight flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <b>लेखा सुरक्षा सूचना:</b> बँकिंग नियमांनुसार शेअर्स संख्या व रक्कम अपरिवर्तनीय आहेत. येथे बदललेली तारीख आणि शेरा संबंधित लेजर व्हाउचरवरही आपोआप अद्ययावत होईल.
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                <div>
                  <label className={labelClass}>व्यवहार तारीख (Date) <span className="text-red-500">*</span></label>
                  <CbsDateInput
                    value={editTxnDate}
                    onChange={(e) => setEditTxnDate(e.target.value)}
                    className={inputClass}
                  />
                  <p className="text-[9.5px] text-gray-400 mt-0.5">व्हाउचरची तारीखही यानुसार अद्ययावत केली जाईल.</p>
                </div>

                <div>
                  <label className={labelClass}>शेरा / तपशील (Narration)</label>
                  <textarea
                    rows={2}
                    value={editTxnNarration}
                    onChange={(e) => setEditTxnNarration(e.target.value)}
                    placeholder="उदा. भाग भांडवल वाटप, ठराव क्र. १५ नुसार..."
                    className="w-full border border-gray-300 p-2 rounded-sm text-xs font-medium focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none"
                  />
                </div>

                <div>
                  <label className={labelClass}>दुरुस्तीचे कारण (Reason for Edit - Audit Trail)</label>
                  <input
                    type="text"
                    value={editTxnReason}
                    onChange={(e) => setEditTxnReason(e.target.value)}
                    placeholder="उदा. पावतीनुसार तारीख दुरुस्ती / संचालक मंडळ ठराव नोंद..."
                    className={inputClass}
                  />
                  <p className="text-[9.5px] text-gray-400 mt-0.5">ऑडिट पडताळणीसाठी दुरुस्तीचे कारण नोंदवले जाईल.</p>
                </div>
              </div>

              <div className="pt-2.5 flex justify-end gap-2 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => setEditTxnModal({ open: false, txn: null })}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-sm text-xs font-bold cursor-pointer transition-colors"
                >
                  रद्द करा
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleSaveEditTxn}
                  className="px-4 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-bold cursor-pointer shadow-xs transition-opacity"
                >
                  {loading ? 'जतन होत आहे...' : '💾 बदल जतन करा'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ❌ ACTION MODAL 2: CANCEL & REVERSE ALLOTMENT */}
      {cancelAllotModal.open && cancelAllotModal.txn && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 animate-in fade-in">
          <div className="bg-white rounded-md shadow-2xl border border-rose-300 w-full max-w-md overflow-hidden">
            <div className="bg-rose-700 text-white px-4 py-2.5 flex justify-between items-center">
              <h3 className="text-xs font-bold flex items-center gap-1.5">
                <RotateCcw className="w-4 h-4" />
                <span>शेअर वाटप रद्दीकरण (Cancel & Reverse)</span>
              </h3>
              <button 
                onClick={() => setCancelAllotModal({ open: false, txn: null })}
                className="text-white/80 hover:text-white font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-4 space-y-3">
              <p className="text-xs text-rose-950 bg-rose-50 p-2.5 rounded-sm border border-rose-200">
                सावधान: या कृतीमुळे <b>{cancelAllotModal.txn.numberOfShares} शेअर्स (₹{cancelAllotModal.txn.amount.toFixed(2)})</b> खात्यातून वजा होऊन व्हाउचर आपोआप रद्द होईल.
              </p>

              <div>
                <label className={labelClass}>
                  रद्दीकरणाचे कारण (Reason) <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={cancellationReason}
                  onChange={(e) => setCancellationReason(e.target.value)}
                  placeholder="उदा. चुकीचे वाटप किंवा विनंती..."
                  className={inputClass}
                />
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => setCancelAllotModal({ open: false, txn: null })}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-sm text-xs font-bold cursor-pointer"
                >
                  मागे जा
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleConfirmCancelAllot}
                  className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-sm text-xs font-bold cursor-pointer flex items-center gap-1 shadow-xs"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{loading ? 'रद्द करत आहे...' : 'वाटप रद्द करा'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🖨️ MODAL 3: SHARE CERTIFICATE PRINT */}
      {previewCertificate && (
        <ShareCertificatePreview 
          certificate={previewCertificate} 
          onClose={() => {
            setPreviewCertificate(null);
            if (selectedMemberId) loadShareData(selectedMemberId as number);
          }} 
        />
      )}

      {/* 🖨️ MODAL 4: VOUCHER / RECEIPT PRINT */}
      {printingVoucherId && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in">
          <div className="bg-white rounded-md shadow-2xl border border-gray-300 max-w-[97vw] xl:max-w-[1460px] w-full max-h-[92vh] overflow-y-auto relative">
            <VoucherPrint voucherId={printingVoucherId} onBack={() => setPrintingVoucherId(null)} />
          </div>
        </div>
      )}

      {/* 📋 MODAL 4: PENDING MEMBERSHIP APPLICATIONS LIST FOR 1-CLICK ALLOTMENT */}
      {showPendingModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in">
          <div className="bg-white rounded shadow-2xl max-w-[97vw] xl:max-w-[1460px] w-full h-[85vh] flex flex-col overflow-hidden border border-slate-300">
            {/* Top Ribbon */}
            <div className="px-4 py-2.5 bg-amber-600 text-white flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-amber-200" />
                <div>
                  <h3 className="font-bold text-sm">
                    नवीन सभासद अर्ज यादी - शेअर्स वाटपासाठी प्रलंबित ({pendingMembers.length})
                  </h3>
                  <p className="text-[10px] text-amber-100 font-normal">
                    सभासदत्व अर्ज नोंदणी पूर्ण झालेले, परंतु अद्याप भाग भांडवल (Share Allotment) वाटप न झालेले नवीन सभासद
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setShowPendingModal(false)}
                className="text-white/80 hover:text-white font-bold p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search & Actions Bar */}
            <div className="p-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap justify-between items-center gap-2 shrink-0">
              <div className="relative flex-1 min-w-[260px] max-w-md">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={pendingSearch}
                  onChange={(e) => setPendingSearch(e.target.value)}
                  placeholder="सभासद कोड, नाव, CIF, मोबाईल किंवा गावाने शोधा..."
                  className="w-full pl-8 pr-3 py-1 border border-slate-300 rounded text-[11px] focus:ring-1 focus:ring-primary focus:border-primary outline-none h-[28px] bg-white"
                />
              </div>

              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={fetchPendingMembers}
                  className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 rounded text-[11px] font-bold text-slate-700 flex items-center gap-1 cursor-pointer shadow-2xs"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>रिफ्रेश करा</span>
                </button>
                <span className="font-bold text-slate-600">
                  प्रलंबित अर्ज: <span className="text-amber-700 font-black">{pendingMembers.length}</span>
                </span>
              </div>
            </div>

            {/* Applicants Table */}
            <div className="flex-1 overflow-auto p-2">
              {(() => {
                const q = pendingSearch.toLowerCase().trim();
                const filtered = pendingMembers.filter(m => {
                  if (!q) return true;
                  const name = (m.fullName || `${m.firstName} ${m.lastName}`).toLowerCase();
                  const code = (m.memberCode || '').toLowerCase();
                  const cif = (m.cifNo || '').toLowerCase();
                  const mob = (m.mobileNo || '').toLowerCase();
                  const vil = (m.village || '').toLowerCase();
                  return name.includes(q) || code.includes(q) || cif.includes(q) || mob.includes(q) || vil.includes(q);
                });

                if (filtered.length === 0) {
                  return (
                    <div className="py-16 text-center text-slate-400">
                      <CheckCircle className="w-10 h-10 mx-auto mb-2 text-emerald-500 opacity-60" />
                      <p className="font-bold text-slate-700 text-xs">
                        {pendingMembers.length === 0 
                          ? 'अभिनंदन! शेअर्स वाटपासाठी कोणताही प्रलंबित सभासद अर्ज नाही.'
                          : 'शोध निकषांनुसार कोणताही अर्ज सापडला नाही.'}
                      </p>
                      <p className="text-[10px] text-slate-500 mt-1">
                        सर्व नोंदणीकृत सभासदांना शेअर्स वाटप पूर्ण झालेले आहे.
                      </p>
                    </div>
                  );
                }

                return (
                  <table className="w-full text-left border-collapse text-[11px] leading-tight">
                    <thead>
                      <tr className="bg-[#5A1A14] text-amber-50 border-b border-amber-400/30 sticky top-0 font-bold z-10">
                        <th className="px-2 py-1.5 whitespace-nowrap">सभासद क्र.</th>
                        <th className="px-2 py-1.5 whitespace-nowrap">CIF कोड</th>
                        <th className="px-2 py-1.5 whitespace-nowrap">सभासदाचे पूर्ण नाव</th>
                        <th className="px-2 py-1.5 whitespace-nowrap">शाखा</th>
                        <th className="px-2 py-1.5 whitespace-nowrap">मोबाईल</th>
                        <th className="px-2 py-1.5 whitespace-nowrap">गाव</th>
                        <th className="px-2 py-1.5 whitespace-nowrap">अर्ज / नोंदणी दिनांक</th>
                        <th className="px-2 py-1.5 text-center whitespace-nowrap">कृती</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100">
                      {filtered.map((m) => (
                        <tr key={m.memberID} className="odd:bg-white even:bg-[#FFFBF7] hover:bg-amber-50/80 transition-colors">
                          <td className="px-2 py-1 font-mono font-bold text-[#7C2418] whitespace-nowrap align-middle">
                            <div className="inline-flex items-center gap-1">
                              <Sparkles className="w-3 h-3 text-amber-500 shrink-0" />
                              <span>{m.memberCode}</span>
                            </div>
                          </td>
                          <td className="px-2 py-1 font-mono font-semibold text-slate-600 whitespace-nowrap align-middle">{m.cifNo || '-'}</td>
                          <td className="px-2 py-1 font-bold text-[#4A1410] max-w-[220px] truncate align-middle" title={m.fullName || `${m.firstName} ${m.lastName}`}>{m.fullName || `${m.firstName} ${m.lastName}`}</td>
                          <td className="px-2 py-1 text-slate-600 whitespace-nowrap align-middle">{m.branchName || '-'}</td>
                          <td className="px-2 py-1 font-mono text-slate-700 whitespace-nowrap align-middle">{m.mobileNo || '-'}</td>
                          <td className="px-2 py-1 text-slate-600 max-w-[130px] truncate align-middle" title={m.village || '-'}>{m.village || '-'}</td>
                          <td className="px-2 py-1 font-mono text-slate-600 whitespace-nowrap align-middle">
                            {m.joiningDate ? m.joiningDate.split('T')[0] : '-'}
                          </td>
                          <td className="px-2 py-1 text-center whitespace-nowrap align-middle">
                            <button
                              type="button"
                              onClick={() => {
                                selectMemberById(m.memberID);
                                setNumberOfShares(10);
                                setShowPendingModal(false);
                                if (formContainerRef.current) {
                                  formContainerRef.current.scrollIntoView({ behavior: 'smooth' });
                                }
                              }}
                              className="px-3 py-1 bg-primary hover:opacity-90 text-white rounded font-bold text-[11px] shadow-2xs cursor-pointer flex items-center justify-center gap-1 mx-auto transition-all"
                            >
                              <span>👉 शेअर्स वाटप करा</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })()}
            </div>

            {/* Modal Footer */}
            <div className="p-2.5 bg-slate-100 border-t border-slate-200 flex justify-between items-center text-xs text-slate-600 shrink-0">
              <span className="font-medium">
                टीप: कोणत्याही अर्जावर 'शेअर्स वाटप करा' क्लिक केल्यास ती नोंद फॉर्ममध्ये आपोआप लोड होईल.
              </span>
              <button
                type="button"
                onClick={() => setShowPendingModal(false)}
                className="px-3 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded font-bold cursor-pointer text-xs"
              >
                बंद करा
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Certificate Cancellation Modal */}
      {cancelCertModal.open && cancelCertModal.cert && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg shadow-2xl max-w-md w-full p-5 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h3 className="text-sm font-bold text-rose-700 flex items-center gap-2">
                <XCircle className="w-5 h-5" />
                शेअर प्रमाणपत्र रद्द व परतावा (Cancel Certificate)
              </h3>
              <button
                type="button"
                onClick={() => setCancelCertModal({ open: false, cert: null })}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-rose-50 border border-rose-200 rounded p-2.5 text-xs text-rose-950 space-y-1">
              <div className="flex justify-between">
                <span className="font-semibold">प्रमाणपत्र क्र.:</span>
                <span className="font-mono font-bold">{cancelCertModal.cert.certificateNo}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-semibold">शेअर्स व परतावा रक्कम:</span>
                <span className="font-bold">
                  {cancelCertModal.cert.numberOfShares} शेअर्स (₹{(cancelCertModal.cert.totalAmount || cancelCertModal.cert.numberOfShares * cancelCertModal.cert.faceValue).toFixed(2)})
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                परतावा पेमेंट पद्धत (Refund Payment Mode) <span className="text-rose-500">*</span>
              </label>
              <select
                value={certCancelPaymentMode}
                onChange={(e) => setCertCancelPaymentMode(e.target.value as 'Cash' | 'Transfer' | 'Bank')}
                className={inputClass}
              >
                <option value="Cash">💵 रोख (Cash)</option>
                <option value="Transfer">🔄 बचत खात्यात वर्ग (Saving Transfer)</option>
                <option value="Bank">🏦 बँक ट्रान्सफर / चेक (Bank Account)</option>
              </select>
            </div>

            {certCancelPaymentMode === 'Transfer' && (
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  बचत खाते निवडा <span className="text-rose-500">*</span>
                </label>
                {memberSavingAccounts.length > 0 ? (
                  <select
                    value={certCancelSavingAccountId}
                    onChange={(e) => setCertCancelSavingAccountId(e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                    className={inputClass}
                  >
                    {memberSavingAccounts.map((acc: any) => (
                      <option key={acc.savingAccountID} value={acc.savingAccountID}>
                        {acc.accountNo} (शिल्लक: ₹{(acc.currentBalance || 0).toFixed(2)})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="text-[10px] text-rose-600 font-bold bg-rose-50 p-1.5 rounded border border-rose-200">
                    ⚠️ या सभासदाचे सक्रिय बचत खाते उपलब्ध नाही.
                  </div>
                )}
              </div>
            )}

            {certCancelPaymentMode === 'Bank' && (
              <div>
                <BankLedgerSelect
                  ledgers={allLedgers}
                  value={certCancelBankLedgerId}
                  onChange={(id) => setCertCancelBankLedgerId(id)}
                  showCountBadge
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                रद्दीकरणाचे कारण (Cancellation Reason) <span className="text-rose-500">*</span>
              </label>
              <textarea
                value={certCancelReason}
                onChange={(e) => setCertCancelReason(e.target.value)}
                placeholder="उदा. सभासद विनंतीनुसार / चुकीची नोंद दुरुस्ती..."
                className="w-full h-20 p-2 text-xs border border-slate-300 rounded focus:ring-1 focus:ring-rose-500 focus:outline-none"
              />
            </div>

            <div className="pt-2 flex justify-end gap-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setCancelCertModal({ open: false, cert: null })}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded cursor-pointer"
              >
                मागे (Cancel)
              </button>
              <button
                type="button"
                onClick={handleConfirmCancelCertificate}
                disabled={loading || !certCancelReason.trim() || (certCancelPaymentMode === 'Bank' && certCancelBankLedgerId <= 0) || (certCancelPaymentMode === 'Transfer' && !certCancelSavingAccountId)}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded shadow cursor-pointer disabled:opacity-50"
              >
                {loading ? 'प्रक्रिया सुरू आहे...' : 'प्रमाणपत्र रद्द करा'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rejection Modal */}
      {rejectModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg shadow-2xl max-w-md w-full p-5 border border-slate-200">
            <h3 className="text-base font-bold text-rose-600 flex items-center gap-2">
              <XCircle className="w-5 h-5" />
              व्हाउचर नामंजूर / रद्द करा (Reject Voucher)
            </h3>
            <p className="text-xs text-slate-600 mt-1">
              व्हाउचर क्र: <span className="font-mono font-bold text-slate-900">{passingVoucherData?.voucher?.voucherNo || effectiveVoucherId}</span>
            </p>
            <div className="mt-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                नामंजूर करण्याचे कारण प्रविष्ट करा (Reason) <span className="text-rose-500">*</span>:
              </label>
              <textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="उदा. चुकीचे शेअर्स वाटप / अपूर्ण कागदपत्रे..."
                className="w-full h-24 p-2 text-xs border border-slate-300 rounded focus:ring-1 focus:ring-rose-500 focus:outline-none"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded cursor-pointer"
              >
                रद्द करा (Back)
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                disabled={actionLoading || !rejectReason.trim()}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded shadow cursor-pointer disabled:opacity-50"
              >
                {actionLoading ? 'प्रक्रिया सुरू आहे...' : 'नामंजूर करा (Reject)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🌟 CBS SHARE ALLOTMENT SUCCESS CONFIRMATION MODAL */}
      {successModalData && successModalData.open && (
        <div className="fixed inset-0 bg-slate-950/75 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs animate-in fade-in duration-200 overflow-y-auto">
          <div className="bg-white rounded-lg shadow-2xl max-w-xl w-full overflow-hidden border border-slate-300 animate-in zoom-in-95 duration-200 my-8">
            
            {/* Header */}
            <div className="bg-gradient-to-r from-emerald-600 via-teal-700 to-emerald-800 text-white px-5 py-4 flex justify-between items-center shadow-xs">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-white/20 rounded-full backdrop-blur-xs shadow-inner">
                  <CheckCircle className="w-6 h-6 text-white" />
                </div>
                <div>
                  <h3 className="font-black text-base tracking-wide">भाग वाटप अर्ज यशस्वी! (Share Allotment Successful)</h3>
                  <p className="text-xs text-emerald-100 font-medium">नोंद प्रणालीमध्ये जतन झाली असून व्हाउचर मंजुरी रांगेत दाखल झाले आहे</p>
                </div>
              </div>
              <button
                onClick={() => setSuccessModalData(null)}
                className="text-white/80 hover:text-white cursor-pointer font-bold p-1 rounded hover:bg-white/10 transition-colors"
                title="बंद करा"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              
              {/* ⚠️ CBS Maker-Checker Pending Passing Callout Banner */}
              <div className="bg-gradient-to-r from-amber-50 to-amber-100/60 border-2 border-amber-300 rounded-md p-3.5 flex items-start gap-3 shadow-xs">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-950 leading-relaxed">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-amber-900">व्हाउचर सद्यस्थिती (Voucher Status):</span>
                    <span className="px-2.5 py-0.5 bg-amber-200 text-amber-950 rounded-full font-black text-[11px] uppercase tracking-wider border border-amber-400">
                      🟡 व्यवस्थापक मंजुरीसाठी प्रलंबित (Pending for Passing)
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-amber-800 font-medium">
                    कोअर बँकिंग मानकांनुसार हे व्हाउचर जोपर्यंत शाखा व्यवस्थापक/चेकर मंजूर (Pass) करत नाहीत, तोपर्यंत ते अंतिम रोजकीर्दीला (Day Book) पोस्ट होणार नाही व भाग दाखला अधिकृत होणार नाही.
                  </div>
                </div>
              </div>

              {/* Core Information Grid */}
              <div className="bg-slate-50 border border-slate-200 rounded-md divide-y divide-slate-200 text-xs">
                
                <div className="grid grid-cols-2 divide-x divide-slate-200">
                  <div className="p-2.5">
                    <span className="text-[10px] text-slate-500 font-bold uppercase block">सभासद कोड (Member Code)</span>
                    <strong className="text-primary font-black text-base font-mono">{successModalData.memberCode}</strong>
                  </div>
                  <div className="p-2.5">
                    <span className="text-[10px] text-slate-500 font-bold uppercase block">भाग खाते क्र. (Share Account)</span>
                    <strong className="text-slate-800 font-bold font-mono">{successModalData.accountNo || '-'}</strong>
                  </div>
                </div>

                <div className="p-2.5 flex justify-between items-center">
                  <span className="text-slate-500 font-bold">सभासदाचे नाव (Member Name):</span>
                  <span className="font-black text-slate-900 text-xs">{successModalData.memberName}</span>
                </div>

                <div className="p-2.5 flex justify-between items-center bg-white/70">
                  <span className="text-slate-500 font-bold">वाटप शेअर्स (Shares Allotted):</span>
                  <span className="font-black text-emerald-800">
                    {successModalData.numberOfShares} शेअर्स (दाखला क्र: {successModalData.certificateNo})
                  </span>
                </div>

                <div className="grid grid-cols-2 divide-x divide-slate-200 bg-white/70">
                  <div className="p-2.5">
                    <span className="text-[10px] text-slate-500 font-bold uppercase block">शेअर्स नंबर श्रेणी (Share Numbers)</span>
                    <span className="font-mono font-bold text-slate-800">{successModalData.fromShareNo} ते {successModalData.toShareNo}</span>
                  </div>
                  <div className="p-2.5">
                    <span className="text-[10px] text-slate-500 font-bold uppercase block">पेमेंट पद्धत (Payment Mode)</span>
                    <span className="font-bold text-slate-800">{successModalData.paymentMode}</span>
                  </div>
                </div>

                {successModalData.voucherNo && (
                  <div className="p-2.5 bg-emerald-50/80 flex flex-wrap items-center justify-between gap-1 border-t border-emerald-200">
                    <div>
                      <span className="text-[10px] text-emerald-700 font-bold uppercase block">व्हाउचर क्रमांक (Voucher No)</span>
                      <span className="font-mono font-bold text-emerald-900 text-xs">{successModalData.voucherNo}</span>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-emerald-700 font-bold uppercase block">एकूण भांडवल रक्कम</span>
                      <strong className="text-emerald-900 text-sm font-black">
                        ₹{successModalData.amount?.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </strong>
                    </div>
                  </div>
                )}
              </div>

            </div>

            {/* Actions Footer */}
            <div className="bg-slate-100 p-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              
              <div className="flex items-center gap-2">
                {successModalData.voucherId ? (
                  <button
                    type="button"
                    onClick={() => {
                      const vId = successModalData.voucherId || null;
                      setSuccessModalData(null);
                      setPrintingVoucherId(vId);
                    }}
                    className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded font-bold text-xs shadow-2xs flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Printer className="w-4 h-4 text-slate-600" />
                    <span>पावती प्रिंट (Print Slip)</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => {
                    setSuccessModalData(null);
                    window.location.href = `/?tab=voucher-posting&filterDate=${activeBusinessDate}`;
                  }}
                  className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded font-bold text-xs shadow-2xs flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <CheckCircle className="w-4 h-4" />
                  <span>व्हाउचर पासिंगकडे जा</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSuccessModalData(null)}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded font-bold text-xs cursor-pointer shadow-xs transition-colors"
              >
                पुढील वाटप करा (Done)
              </button>

            </div>

          </div>
        </div>
      )}

    </div>
  );
}
