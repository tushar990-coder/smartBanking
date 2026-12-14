import React, { useState, useEffect, useRef, useMemo } from 'react';
import { getStoredAuthToken } from '../utils/authStorage';
import { 
  Users, Search, X, Edit2, Trash2, UserPlus, UserCheck, MapPin, FileText, Camera, 
  Check, Eye, RefreshCw, UserCheck2, ShieldAlert, Download, CreditCard, Sparkles, 
  Inbox, CheckCircle2, Clock, XCircle, AlertCircle, Plus, Phone, Calendar, 
  Layers, UploadCloud, Maximize2, ShieldCheck, FileBadge, Award, Coins, IndianRupee,
  Scale, BookOpen, Printer, Building2, CheckSquare, Filter, Landmark, RotateCcw,
  CheckCircle, Percent, ArrowRight, ExternalLink
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatLocalYmd } from '../utils/businessDateUtils';
import { getLockedBranchId, isHeadOfficeUser, resolveWriteBranchId } from '../utils/branchAccess';
import { getCachedMasterData, invalidateApiCache } from '../utils/apiCache';
import CustomerSearchSelect, { CustomerOption } from './common/CustomerSearchSelect';
import BankLedgerSelect from './common/BankLedgerSelect';
import DeceasedClaimSettlementModal from './DeceasedClaimSettlementModal';
import ShareCertificatePreview from './ShareCertificatePreview';
import VoucherPrint from './VoucherPrint';
import CbsDateInput from './common/CbsDateInput';

interface Customer extends CustomerOption {
  customerID: number;
  cifNo: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  nickName?: string;
  firstNameEng?: string;
  middleNameEng?: string;
  lastNameEng?: string;
  address?: string;
  addressEng?: string;
  village?: string;
  taluka?: string;
  district?: string;
  mobileNo: string;
  aadhaarNo: string;
  panNo?: string;
  gender?: string;
  birthDate?: string;
  occupation?: string;
  casteCategory?: string;
  caste?: string;
  email?: string;
  photoPath?: string;
  signaturePath?: string;
  nomineeName?: string;
  nomineeRelation?: string;
  nomineeAddress?: string;
  memberCode?: string;
  branchID?: number;
}

interface Member {
  memberID: number;
  customerID?: number;
  branchID: number;
  branch?: {
    branchName: string;
    branchCode: string;
  };
  memberCode: string;
  oldMemberCode?: string;
  cifNo?: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  nickName?: string;
  firstNameEng?: string;
  middleNameEng?: string;
  lastNameEng?: string;
  address?: string;
  village?: string;
  taluka?: string;
  district?: string;
  mobileNo: string;
  aadhaarNo: string;
  panNo?: string;
  joiningDate: string;
  status: string;
  membershipType: string;
  isDeleted?: boolean;
  gender?: string;
  birthDate?: string;
  occupation?: string;
  casteCategory?: string;
  caste?: string;
  email?: string;
  photoPath?: string;
  signaturePath?: string;
  nomineeName?: string;
  nomineeRelation?: string;
  nomineeAddress?: string;
  legacyMemberNo?: string;
  // Enriched Share Details
  totalShareCount?: number;
  totalShareAmount?: number;
  latestCertificateNo?: string;
}

interface Branch {
  branchID: number;
  branchCode: string;
  branchName: string;
}

interface MemberMasterProps {
  onNavigate?: (tab: string, params?: any) => void;
}

export default function MemberMaster({ onNavigate }: MemberMasterProps = {}) {
  const { user } = useAuth();
  const [customers, setCustomers] = useState<Customer[]>(() => getCachedMasterData<Customer[]>('/api/Customers') || []);
  const [members, setMembers] = useState<Member[]>(() => getCachedMasterData<Member[]>('/api/Members') || []);
  const [branches, setBranches] = useState<Branch[]>(() => getCachedMasterData<Branch[]>('/api/Branches') || []);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [isListModalOpen, setIsListModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [deletingMemberId, setDeletingMemberId] = useState<number | null>(null);
  const [listModalNotice, setListModalNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const cbsDate = useMemo(() => {
    if (user?.businessDate) {
      return user.businessDate.split('T')[0];
    }
    return formatLocalYmd();
  }, [user?.businessDate]);

  // 🌟 CBS Summary modal after saving new member displaying Member & Share Details
  const [newRegisteredMember, setNewRegisteredMember] = useState<{
    memberId: number;
    memberCode: string;
    memberName: string;
    cifNo?: string;
    branchName?: string;
    voucherNo?: string;
    voucherId?: number;
    feeAmount?: number;
    sharesCount?: number;
    shareAmount?: number;
    admissionFee?: number;
    buildingFund?: number;
    paymentMode?: string;
    fromShareNo?: number | string;
    toShareNo?: number | string;
    certNo?: string;
    status?: string;
  } | null>(null);

  const [printingVoucherId, setPrintingVoucherId] = useState<number | null>(null);

  // List Modal Filter States
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>('All');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<string>('All');

  // Selected Customer for New Member Application
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | ''>('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);

  // Share Schemes Master (Dynamic Face Value, Entrance Fee, Building Fund, Min/Max Shares)
  const [shareSchemes, setShareSchemes] = useState<any[]>([]);
  const [selectedShareSchemeId, setSelectedShareSchemeId] = useState<number | ''>('');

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

  const resolveShareSchemeForType = (schemesList: any[], mType?: string) => {
    if (!Array.isArray(schemesList) || schemesList.length === 0) return null;
    const activeOnly = schemesList.filter(s => s?.isActive);
    const pool = activeOnly.length > 0 ? activeOnly : schemesList;
    const sorted = [...pool].sort((a, b) => Number(b.shareSchemeId || 0) - Number(a.shareSchemeId || 0));
    if (mType) {
      const exact = sorted.find(s => (s.memberType || '').toLowerCase() === mType.toLowerCase());
      if (exact) return exact;
    }
    return sorted[0] || null;
  };

  // Share Allotment & Admission Fees Configuration
  const [shareConfig, setShareConfig] = useState<{
    allotmentDate: string;
    numberOfShares: number | '';
    faceValue: number;
    admissionFee: number;
    buildingFund: number;
    paymentMode: 'Cash' | 'Transfer' | 'Bank';
    savingAccountId: number | '';
    bankLedgerId: number;
  }>({
    allotmentDate: user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0],
    numberOfShares: '',
    faceValue: 100,
    admissionFee: 10,
    buildingFund: 0,
    paymentMode: 'Cash', // Cash, Transfer, or Bank
    savingAccountId: '',
    bankLedgerId: 0
  });

  const [nextShareConfig, setNextShareConfig] = useState<{
    nextCertificateNo: string;
    nextFromShareNo: number;
    lastLegacyMemberNo?: string;
    nextLegacyMemberNo?: string;
  }>({
    nextCertificateNo: '',
    nextFromShareNo: 1,
    lastLegacyMemberNo: '0',
    nextLegacyMemberNo: '1'
  });

  const [memberSortDir, setMemberSortDir] = useState<'asc' | 'desc'>('asc');
  const [memberPage, setMemberPage] = useState<number>(1);
  const [memberPageSize, setMemberPageSize] = useState<number>(200);

  const [customerSavingAccounts, setCustomerSavingAccounts] = useState<any[]>([]);
  const [loadingSavingAccounts, setLoadingSavingAccounts] = useState(false);

  // Board Approval & Resolution Details (MCS Act Compliance)
  const [resolutionData, setResolutionData] = useState({
    applicationDate: user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0],
    resolutionNo: '',
    resolutionDate: user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0],
    joiningDate: user?.businessDate ? user.businessDate.split('T')[0] : new Date().toISOString().split('T')[0],
    proposerMemberID: '',
    seconderMemberID: ''
  });

  // Member Core Form State
  const [formData, setFormData] = useState({
    branchID: resolveWriteBranchId(user, localStorage.getItem('globalBranchId')),
    memberCode: '',
    legacyMemberNo: '',
    cifNo: '',
    membershipType: 'Regular', // Regular, Associate, Nominal, Sympathizer
    status: 'Active',
    // Customer KYC / Demographics mirrored
    firstName: '',
    middleName: '',
    lastName: '',
    nickName: '',
    firstNameEng: '',
    middleNameEng: '',
    lastNameEng: '',
    address: '',
    village: '',
    taluka: '',
    district: '',
    mobileNo: '',
    email: '',
    aadhaarNo: '',
    panNo: '',
    gender: 'Male',
    birthDate: '',
    occupation: '',
    casteCategory: '',
    caste: '',
    nomineeName: '',
    nomineeRelation: '',
    nomineeAddress: '',
    photoPath: '',
    signaturePath: ''
  });

  // Certificate Preview Modal
  const [previewCertModal, setPreviewCertModal] = useState<{ 
    isOpen: boolean; 
    memberId: number; 
    memberName: string;
    certNo?: string;
    shares?: number;
    amount?: number;
  } | null>(null);
  const [isDeceasedModalOpen, setIsDeceasedModalOpen] = useState(false);
  const [selectedDeceasedMemberId, setSelectedDeceasedMemberId] = useState<number>(0);

  const formContainerRef = useRef<HTMLDivElement>(null);
  const isMountedRef = useRef(true);

  const API_URL = '/api/Members';
  const CUSTOMER_API_URL = '/api/Customers';
  const BRANCH_API_URL = '/api/Branches';

  const getAuthHeaders = (): Record<string, string> => {
    const token = user?.token || getStoredAuthToken();
    return token ? { 'Authorization': `Bearer ${token}` } : {};
  };

  useEffect(() => {
    isMountedRef.current = true;
    fetchNextMemberCode();
    fetchShareSchemes();
    fetchNextShareConfig();
    fetchBranches();
    const timer = setTimeout(() => {
      if (!isMountedRef.current) return;
      fetchCustomers();
      fetchMembers();
    }, 40);

    return () => {
      isMountedRef.current = false;
      clearTimeout(timer);
    };
  }, []);

  // Synchronize dates with CBS Business Date
  useEffect(() => {
    if (cbsDate) {
      setShareConfig(prev => ({
        ...prev,
        allotmentDate: cbsDate
      }));
      setResolutionData(prev => ({
        ...prev,
        applicationDate: prev.applicationDate === new Date().toISOString().split('T')[0] ? cbsDate : (prev.applicationDate || cbsDate),
        resolutionDate: prev.resolutionDate === new Date().toISOString().split('T')[0] ? cbsDate : (prev.resolutionDate || cbsDate),
        joiningDate: prev.joiningDate === new Date().toISOString().split('T')[0] ? cbsDate : (prev.joiningDate || cbsDate)
      }));
    }
  }, [cbsDate]);

  const applyShareScheme = (scheme: any) => {
    if (!scheme) return;
    setSelectedShareSchemeId(Number(scheme.shareSchemeId));
    setShareConfig(prev => ({
      ...prev,
      faceValue: Number(scheme.shareFaceValue) > 0 ? Number(scheme.shareFaceValue) : 100,
      admissionFee: scheme.entranceFee != null ? Number(scheme.entranceFee) : prev.admissionFee,
      buildingFund: scheme.buildingFund != null ? Number(scheme.buildingFund) : prev.buildingFund
    }));
  };

  const fetchShareSchemes = async () => {
    try {
      const response = await fetch('/api/ShareSchemes', { headers: getAuthHeaders() });
      if (response.ok && isMountedRef.current) {
        const raw = await response.json();
        const list = Array.isArray(raw) ? raw : (raw?.value || []);
        setShareSchemes(list);
        const defaultScheme = resolveShareSchemeForType(list, formData.membershipType);
        if (defaultScheme) {
          applyShareScheme(defaultScheme);
        }
      }
    } catch (e) {
      console.error("Error fetching share schemes:", e);
    }
  };

  const fetchNextShareConfig = async (schemeId?: number, memberType?: string) => {
    try {
      const params = new URLSearchParams();
      if (schemeId) params.set('shareSchemeId', String(schemeId));
      if (memberType) params.set('memberType', memberType);
      const qs = params.toString();
      const response = await fetch(`/api/ShareAccounts/NextShareConfig${qs ? `?${qs}` : ''}`, { headers: getAuthHeaders() });
      if (response.ok && isMountedRef.current) {
        const data = await response.json();
        if (data && isMountedRef.current) {
          const nextLegacy = data.nextLegacyMemberNo ? String(data.nextLegacyMemberNo) : '';
          setNextShareConfig(prev => ({
            ...prev,
            nextCertificateNo: data.nextCertificateNo || prev.nextCertificateNo || '',
            nextFromShareNo: data.nextFromShareNo || prev.nextFromShareNo || 1,
            nextLegacyMemberNo: nextLegacy || prev.nextLegacyMemberNo || '1'
          }));
          if (!editingId) {
            if (data.shareSchemeId && !selectedShareSchemeId) {
              setSelectedShareSchemeId(Number(data.shareSchemeId));
            }
            setShareConfig(prev => ({
              ...prev,
              faceValue: Number(data.faceValue) > 0 ? Number(data.faceValue) : prev.faceValue,
              admissionFee: data.entranceFee != null ? Number(data.entranceFee) : prev.admissionFee,
              buildingFund: data.buildingFund != null ? Number(data.buildingFund) : prev.buildingFund
            }));
          }
          setFormData(prev => ({
            ...prev,
            legacyMemberNo: (!editingId && !prev.legacyMemberNo) ? (nextLegacy || prev.legacyMemberNo || '1') : prev.legacyMemberNo
          }));
        }
      }
    } catch (e) {
      console.error("Error fetching next share config:", e);
    }
  };

  const fetchNextMemberCode = async () => {
    try {
      const response = await fetch(`${API_URL}/next-code?includeLegacy=true`, { headers: getAuthHeaders() });
      if (response.ok && isMountedRef.current) {
        const text = await response.text();
        let cleaned = text.replace(/^"|"$/g, '').trim();
        let nextLegacy = '';
        let lastLegacy = '';
        try {
          const parsed = JSON.parse(text);
          if (parsed && typeof parsed === 'object') {
            cleaned = parsed.memberCode || cleaned;
            nextLegacy = parsed.nextLegacyMemberNo ? String(parsed.nextLegacyMemberNo) : '';
            lastLegacy = parsed.lastLegacyMemberNo ? String(parsed.lastLegacyMemberNo) : '';
          }
        } catch {
          // plain text fallback
        }
        if (nextLegacy) {
          const parsedNext = parseInt(nextLegacy, 10);
          const computedLast = lastLegacy || (!isNaN(parsedNext) && parsedNext > 1 ? String(parsedNext - 1) : '0');
          setNextShareConfig(prev => ({
            ...prev,
            lastLegacyMemberNo: computedLast,
            nextLegacyMemberNo: nextLegacy
          }));
        }
        if (cleaned && isMountedRef.current) {
          setFormData(prev => ({
            ...prev,
            memberCode: cleaned,
            legacyMemberNo: !editingId ? (nextLegacy || prev.legacyMemberNo || '1') : prev.legacyMemberNo
          }));
        }
      }
    } catch (e) {
      console.error("Error fetching next member code:", e);
    }
  };

  const fetchCustomers = async (existingMembers?: Member[]) => {
    try {
      const res = await fetch(CUSTOMER_API_URL, { headers: getAuthHeaders(), cache: 'no-store' });
      if (res.ok && isMountedRef.current) {
        const data = await res.json();
        const rawCusts = Array.isArray(data) ? data : [];
        const hasFreshMemberList = Array.isArray(existingMembers);
        const memList = existingMembers || members;
        
        const enriched = rawCusts.map((c: any) => {
          const matched = memList.find(m => m.customerID && m.customerID === c.customerID)
                       || (c.cifNo && c.cifNo.trim() ? memList.find(m => m.cifNo && m.cifNo.trim().toLowerCase() === c.cifNo.trim().toLowerCase()) : undefined);
          return {
            ...c,
            // When fresh /api/Members list was fetched, trust it as SSOT so stale /api/Customers cache never locks a deleted member!
            memberCode: hasFreshMemberList
              ? (matched?.memberCode || '')
              : (matched?.memberCode || c.memberProfile?.memberCode || c.memberCode || '')
          };
        });

        if (isMountedRef.current) {
          setCustomers(enriched);
        }
      }
    } catch (e) {
      console.error("Error fetching customers", e);
    }
  };

  const fetchMembers = async () => {
    try {
      const res = await fetch(`${API_URL}?membersOnly=true`, { headers: getAuthHeaders(), cache: 'no-store' });
      let memberList: Member[] = [];
      if (res.ok && isMountedRef.current) {
        const data = await res.json();
        memberList = Array.isArray(data) ? data : [];
      }

      try {
        const shRes = await fetch('/api/ShareAccounts/Shareholders', { headers: getAuthHeaders(), cache: 'no-store' });
        if (shRes.ok && isMountedRef.current) {
          const shData = await shRes.json();
          if (Array.isArray(shData)) {
            const shMap = new Map<number, any>();
            shData.forEach(s => shMap.set(s.memberId || s.MemberId, s));

            memberList = memberList.map(m => {
              const sh = shMap.get(m.memberID);
              return {
                ...m,
                totalShareCount: sh ? sh.totalShareCount : (m.totalShareCount || 0),
                totalShareAmount: sh ? sh.totalShareAmount : (m.totalShareAmount || 0),
                latestCertificateNo: sh ? sh.latestCertificateNo : (m.latestCertificateNo || '')
              };
            });
          }
        }
      } catch (shErr) {
        console.error("Error fetching shareholder details", shErr);
      }

      if (!isMountedRef.current) return;

      const strictlyMembers = memberList.filter(m => 
        !m.isDeleted &&
        m.memberCode && 
        m.memberCode.trim() !== '' && 
        !m.memberCode.startsWith('TEMP') &&
        Boolean((m.firstName && m.firstName.trim()) || (m.lastName && m.lastName.trim()) || ((m as any).fullName && String((m as any).fullName).trim()))
      );

      const getMemberNumericCode = (code?: string, id?: number) => {
        if (code) {
          const digits = code.replace(/\D/g, '');
          const num = parseInt(digits, 10);
          if (!isNaN(num) && num > 0) return num;
        }
        return id || 0;
      };

      strictlyMembers.sort((a, b) => getMemberNumericCode(a.memberCode, a.memberID) - getMemberNumericCode(b.memberCode, b.memberID));

      if (isMountedRef.current) {
        setMembers(strictlyMembers);
        fetchCustomers(strictlyMembers);
      }
    } catch (e) {
      console.error("Error fetching members", e);
    }
  };

  const fetchBranches = async () => {
    try {
      const res = await fetch(BRANCH_API_URL, { headers: getAuthHeaders() });
      if (res.ok && isMountedRef.current) {
        const data = await res.json();
        setBranches(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      console.error("Error fetching branches", e);
    }
  };

  const fetchCustomerSavingAccounts = async (customerId: number) => {
    if (!customerId) {
      setCustomerSavingAccounts([]);
      setShareConfig(prev => ({ ...prev, savingAccountId: '' }));
      return;
    }
    setLoadingSavingAccounts(true);
    try {
      const res = await fetch(`/api/SavingAccounts?customerId=${customerId}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data) ? data : [];
        const activeAccounts = list.filter((a: any) => a.status !== 'Closed' && a.status !== 'Frozen');
        setCustomerSavingAccounts(activeAccounts);
        if (activeAccounts.length > 0) {
          setShareConfig(prev => {
            const exists = activeAccounts.some((a: any) => a.savingAccountID === prev.savingAccountId);
            return {
              ...prev,
              savingAccountId: exists ? prev.savingAccountId : activeAccounts[0].savingAccountID
            };
          });
        } else {
          setShareConfig(prev => ({ ...prev, savingAccountId: '' }));
        }
      } else {
        setCustomerSavingAccounts([]);
        setShareConfig(prev => ({ ...prev, savingAccountId: '' }));
      }
    } catch (err) {
      console.error("Error fetching customer saving accounts", err);
      setCustomerSavingAccounts([]);
      setShareConfig(prev => ({ ...prev, savingAccountId: '' }));
    } finally {
      setLoadingSavingAccounts(false);
    }
  };

  const handleCustomerSelect = (customerId: number | '') => {
    setSelectedCustomerId(customerId);
    if (!customerId) {
      setSelectedCustomer(null);
      setCustomerSavingAccounts([]);
      setShareConfig(prev => ({ ...prev, savingAccountId: '' }));
      fetchNextMemberCode();
      return;
    }

    // Fetch saving accounts for the selected customer
    fetchCustomerSavingAccounts(Number(customerId));

    const cust = customers.find(c => c.customerID === customerId);
    if (cust) {
      setSelectedCustomer(cust);

      // Find if this customer is already a registered member (strictly match CustomerID first, then non-empty CIF)
      const matchedMember = members.find(m => m.customerID && m.customerID === customerId)
        || (cust.cifNo && cust.cifNo.trim() ? members.find(m => m.cifNo && m.cifNo.trim().toLowerCase() === cust.cifNo.trim().toLowerCase()) : undefined);

      const isRegistered = Boolean(
        (cust.memberCode && !cust.memberCode.startsWith('TEMP')) ||
        (matchedMember && matchedMember.memberCode && !matchedMember.memberCode.startsWith('TEMP'))
      );

      const memCode = matchedMember?.memberCode || cust.memberCode || '';

      setFormData(prev => ({
        ...prev,
        branchID: matchedMember?.branchID || cust.branchID || prev.branchID,
        memberCode: isRegistered ? memCode : (prev.memberCode && !members.some(m => m.memberCode === prev.memberCode) ? prev.memberCode : ''),
        legacyMemberNo: matchedMember?.legacyMemberNo || (matchedMember as any)?.oldMemberCode || (!isRegistered ? (nextShareConfig.nextLegacyMemberNo || '1') : ''),
        cifNo: cust.cifNo || matchedMember?.cifNo || '',
        membershipType: matchedMember?.membershipType || 'Regular',
        status: matchedMember?.status || 'Active',
        firstName: cust.firstName || matchedMember?.firstName || '',
        middleName: cust.middleName || matchedMember?.middleName || '',
        lastName: cust.lastName || matchedMember?.lastName || '',
        nickName: cust.nickName || matchedMember?.nickName || '',
        firstNameEng: cust.firstNameEng || matchedMember?.firstNameEng || '',
        middleNameEng: cust.middleNameEng || matchedMember?.middleNameEng || '',
        lastNameEng: cust.lastNameEng || matchedMember?.lastNameEng || '',
        address: cust.address || matchedMember?.address || '',
        village: cust.village || matchedMember?.village || '',
        taluka: cust.taluka || matchedMember?.taluka || '',
        district: cust.district || matchedMember?.district || '',
        mobileNo: cust.mobileNo || matchedMember?.mobileNo || '',
        email: cust.email || matchedMember?.email || '',
        aadhaarNo: cust.aadhaarNo || matchedMember?.aadhaarNo || '',
        panNo: cust.panNo || matchedMember?.panNo || '',
        gender: cust.gender || matchedMember?.gender || 'Male',
        birthDate: cust.birthDate ? cust.birthDate.split('T')[0] : (matchedMember?.birthDate ? matchedMember.birthDate.split('T')[0] : ''),
        occupation: cust.occupation || matchedMember?.occupation || '',
        casteCategory: cust.casteCategory || matchedMember?.casteCategory || '',
        caste: cust.caste || matchedMember?.caste || '',
        nomineeName: cust.nomineeName || matchedMember?.nomineeName || '',
        nomineeRelation: cust.nomineeRelation || matchedMember?.nomineeRelation || '',
        nomineeAddress: cust.nomineeAddress || matchedMember?.nomineeAddress || '',
        photoPath: cust.photoPath || matchedMember?.photoPath || '',
        signaturePath: cust.signaturePath || matchedMember?.signaturePath || ''
      }));

      if (isRegistered && matchedMember) {
        // Populate existing member resolution details
        setResolutionData(prev => ({
          ...prev,
          applicationDate: (matchedMember as any).applicationDate ? (matchedMember as any).applicationDate.split('T')[0] : (matchedMember.joiningDate ? matchedMember.joiningDate.split('T')[0] : prev.applicationDate),
          resolutionNo: (matchedMember as any).resolutionNo || '',
          resolutionDate: (matchedMember as any).resolutionDate ? (matchedMember as any).resolutionDate.split('T')[0] : (matchedMember.joiningDate ? matchedMember.joiningDate.split('T')[0] : prev.resolutionDate),
          joiningDate: matchedMember.joiningDate ? matchedMember.joiningDate.split('T')[0] : prev.joiningDate,
          proposerMemberID: (matchedMember as any).proposerMemberID ? String((matchedMember as any).proposerMemberID) : '',
          seconderMemberID: (matchedMember as any).seconderMemberID ? String((matchedMember as any).seconderMemberID) : ''
        }));
      } else {
        // If not already a member, ensure fresh next codes are active
        fetchNextMemberCode();
      }
    }
  };

  const isExistingMember = !editingId && Boolean(
    selectedCustomer?.memberCode && 
    selectedCustomer.memberCode.trim() !== '' && 
    !selectedCustomer.memberCode.startsWith('TEMP')
  );

  const duplicateLegacyMember = useMemo(() => {
    const trimmed = (formData.legacyMemberNo || '').trim().toLowerCase();
    if (!trimmed || isExistingMember) return null;
    return members.find(m => {
      if (editingId !== null && m.memberID === editingId) return false;
      if (!editingId && selectedCustomerId && m.customerID === Number(selectedCustomerId)) return false;
      const mLegacy = String(m.legacyMemberNo || m.oldMemberCode || '').trim().toLowerCase();
      return mLegacy === trimmed;
    }) || null;
  }, [formData.legacyMemberNo, members, editingId, selectedCustomerId, isExistingMember]);

  const shareCapitalAmount = (Number(shareConfig.numberOfShares) || 0) * (shareConfig.faceValue || 100);
  const totalPayable = shareCapitalAmount + (shareConfig.admissionFee || 0) + (shareConfig.buildingFund || 0);

  const autoFromShareNo = nextShareConfig.nextFromShareNo || 1;
  const hasShares = shareConfig.numberOfShares !== '' && Number(shareConfig.numberOfShares) > 0;
  const autoToShareNo = hasShares 
    ? autoFromShareNo + Number(shareConfig.numberOfShares) - 1 
    : 0;
  const autoCertificateNo = hasShares 
    ? (nextShareConfig.nextCertificateNo || `CERT-${new Date().getFullYear()}-00001`) 
    : '-';

  const handleApplicationDateChange = (val: string) => {
    setResolutionData(prev => {
      const updated = { ...prev, applicationDate: val };
      if (prev.resolutionDate && val > prev.resolutionDate) {
        updated.resolutionDate = val;
      }
      if (prev.joiningDate && val > prev.joiningDate) {
        updated.joiningDate = val;
      }
      return updated;
    });
    setShareConfig(prev => {
      if (prev.allotmentDate && val > prev.allotmentDate) {
        return { ...prev, allotmentDate: val };
      }
      return prev;
    });
  };

  const handleResolutionDateChange = (val: string) => {
    if (resolutionData.applicationDate && val < resolutionData.applicationDate) {
      setError("ठराव दिनांक (Resolution Date) हा अर्ज दिनांकापेक्षा (Application Date) आधीचा असू शकत नाही.");
      return;
    }
    setError("");
    setResolutionData(prev => {
      const updated = { ...prev, resolutionDate: val };
      if (prev.joiningDate && val > prev.joiningDate) {
        updated.joiningDate = val;
      }
      return updated;
    });
    setShareConfig(prev => {
      if (prev.allotmentDate && val > prev.allotmentDate) {
        return { ...prev, allotmentDate: val };
      }
      return prev;
    });
  };

  const handleAllotmentDateChange = (val: string) => {
    if (resolutionData.applicationDate && val < resolutionData.applicationDate) {
      setError("शेअर्स वाटप तारीख (Allotment Date) ही अर्ज दिनांकापेक्षा (Application Date) आधीची असू शकत नाही.");
      return;
    }
    if (resolutionData.resolutionDate && val < resolutionData.resolutionDate) {
      setError("शेअर्स वाटप तारीख (Allotment Date) ही ठराव दिनांकापेक्षा (Resolution Date) आधीची असू शकत नाही.");
      return;
    }
    setError("");
    setShareConfig(prev => ({ ...prev, allotmentDate: val }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    // Mandatory Share Quantity Validation
    if (shareConfig.numberOfShares === '' || Number(shareConfig.numberOfShares) <= 0) {
      setError("कृपया शेअर्स संख्या (Qty) भरा. शेअर्स संख्या प्रविष्ट केल्याशिवाय अर्ज जतन करता येणार नाही.");
      return;
    }

    // Date validations (MCS Act compliance)
    if (resolutionData.applicationDate && resolutionData.resolutionDate) {
      if (resolutionData.resolutionDate < resolutionData.applicationDate) {
        setError("ठराव दिनांक (Resolution Date) हा अर्ज दिनांकापेक्षा (Application Date) आधीचा असू शकत नाही.");
        return;
      }
    }
    if (hasShares && shareConfig.allotmentDate) {
      if (resolutionData.applicationDate && shareConfig.allotmentDate < resolutionData.applicationDate) {
        setError("शेअर्स वाटप तारीख (Allotment Date) ही अर्ज दिनांकापेक्षा (Application Date) आधीची असू शकत नाही.");
        return;
      }
      if (resolutionData.resolutionDate && shareConfig.allotmentDate < resolutionData.resolutionDate) {
        setError("शेअर्स वाटप तारीख (Allotment Date) ही ठराव दिनांकापेक्षा (Resolution Date) आधीची असू शकत नाही.");
        return;
      }
    }

    if (!editingId && !selectedCustomerId) {
      setError("कृपया प्रथम खातेदार (Customer) निवडा किंवा खातेदार नोंदणी करा.");
      return;
    }

    if (shareConfig.paymentMode === 'Transfer') {
      if (!selectedCustomerId) {
        setError("कृपया प्रथम खातेदार (Customer) निवडा.");
        return;
      }
      if (customerSavingAccounts.length === 0) {
        setError("या खातेदाराचे कोणतेही सक्रिय बचत खाते उपलब्ध नसल्याने 'बचत खात्यातून वर्ग' करता येणार नाही. कृपया 'रोख भरणा' निवडा किंवा आधी बचत खाते उघडा.");
        return;
      }
      if (!shareConfig.savingAccountId) {
        setError("कृपया भरणा करण्यासाठी खातेदाराचे बचत खाते निवडा.");
        return;
      }
      const selAcc = customerSavingAccounts.find((a: any) => a.savingAccountID === Number(shareConfig.savingAccountId));
      const availBal = selAcc ? ((selAcc.currentBalance || 0) - (selAcc.lienAmount || 0) - (selAcc.minimumBalance || 0)) : 0;
      if (totalPayable > 0 && availBal < totalPayable) {
        setError(`निवडलेल्या बचत खात्यामध्ये अपुरी शिल्लक आहे. (उपलब्ध: ₹${availBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}, आवश्यक: ₹${totalPayable.toLocaleString('en-IN', { minimumFractionDigits: 2 })})`);
        return;
      }
    }

    if (!editingId && totalPayable > 0 && shareConfig.paymentMode === 'Bank' && (!shareConfig.bankLedgerId || shareConfig.bankLedgerId <= 0)) {
      setError("बँक भरणा पर्यायासाठी कृपया वैध बँक खाते लेजर निवडा.");
      return;
    }

    if (!formData.memberCode?.trim()) {
      setError("कृपया सभासद क्रमांक (Member Code) भरा.");
      return;
    }

    if (duplicateLegacyMember) {
      const dupMsg = `⚠️ हा जुना सभासद क्र. आधीच सभासद '${duplicateLegacyMember.firstName} ${duplicateLegacyMember.lastName}' (${duplicateLegacyMember.memberCode}) साठी नोंदवलेला आहे!`;
      setError(dupMsg);
      alert(dupMsg);
      return;
    }

    if (!formData.firstName?.trim() || !formData.lastName?.trim()) {
      setError("सभासदाचे पहिले नाव आणि आडनाव आवश्यक आहे.");
      return;
    }

    setSaving(true);
    try {
      const editingMember = editingId !== null ? members.find(m => m.memberID === editingId) : undefined;
      const resolvedCustomerID = selectedCustomerId ? Number(selectedCustomerId) : (editingMember?.customerID || null);
      const payload: any = {
        ...formData,
        memberID: editingId !== null ? Number(editingId) : 0,
        customerID: resolvedCustomerID,
        branchID: Number(formData.branchID),
        joiningDate: resolutionData.joiningDate ? new Date(resolutionData.joiningDate).toISOString() : new Date().toISOString(),
        birthDate: formData.birthDate ? new Date(formData.birthDate).toISOString() : null,
        membershipType: formData.membershipType || 'Regular',
        status: formData.status || 'Active',
        shareSchemeId: selectedShareSchemeId ? Number(selectedShareSchemeId) : (activeShareScheme?.shareSchemeId ? Number(activeShareScheme.shareSchemeId) : null),
        numberOfShares: Number(shareConfig.numberOfShares) || 0,
        shareFaceValue: Number(shareConfig.faceValue) || Number(activeShareScheme?.shareFaceValue) || 100,
        allotmentDate: shareConfig.allotmentDate ? new Date(shareConfig.allotmentDate).toISOString() : null,
        admissionFee: Number(shareConfig.admissionFee) || 0,
        buildingFund: Number(shareConfig.buildingFund) || 0,
        paymentMode: shareConfig.paymentMode || 'Cash',
        savingAccountId: shareConfig.paymentMode === 'Transfer' && shareConfig.savingAccountId ? Number(shareConfig.savingAccountId) : null,
        bankLedgerId: shareConfig.paymentMode === 'Bank' && shareConfig.bankLedgerId > 0 ? Number(shareConfig.bankLedgerId) : null
      };

      let response;
      if (editingId !== null) {
        response = await fetch(`${API_URL}/${editingId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify(payload)
        });
      } else {
        response = await fetch(API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify(payload)
        });
      }

      if (response.ok) {
        let savedMember: any = {};
        try {
          savedMember = await response.json();
        } catch {
          savedMember = {};
        }
        const targetMemberId = (editingId !== null) ? editingId : savedMember.memberID;
        const targetMemberCode = savedMember.memberCode || formData.memberCode;
        const vchNo = savedMember.generatedVoucherNo || savedMember.voucherNo || '';
        const vchId = savedMember.generatedVoucherId || savedMember.voucherId;
        const vchStatus = savedMember.voucherStatus || 'Pending';
        const branchObj = branches.find(b => b.branchID === Number(formData.branchID));
        const branchDisplayName = branchObj ? `${branchObj.branchName} (${branchObj.branchCode})` : (savedMember.branchName || `शाखा क्र. ${formData.branchID}`);

        if (editingId === null) {
          // 🌟 OPEN STATE-OF-THE-ART CONFIRMATION POPUP MODAL!
          setNewRegisteredMember({
            memberId: targetMemberId,
            memberCode: targetMemberCode,
            memberName: `${formData.firstName} ${formData.lastName}`.trim(),
            cifNo: selectedCustomer?.cifNo || formData.cifNo || '',
            branchName: branchDisplayName,
            voucherNo: vchNo,
            voucherId: vchId,
            feeAmount: totalPayable,
            sharesCount: Number(shareConfig.numberOfShares) || 0,
            shareAmount: shareCapitalAmount,
            admissionFee: shareConfig.admissionFee || 0,
            buildingFund: shareConfig.buildingFund || 0,
            paymentMode: shareConfig.paymentMode || 'Cash',
            fromShareNo: autoFromShareNo,
            toShareNo: autoToShareNo,
            certNo: autoCertificateNo,
            status: vchStatus
          });

          setSuccess(`नवीन सभासद नोंदणी व भाग वाटप यशस्वी! पावती व्हाउचर क्र. ${vchNo || 'तयार झाले'} (रक्कम: ₹${totalPayable.toLocaleString('en-IN')}) व्यवस्थापक मंजुरीसाठी (Voucher Passing) प्रलंबित आहे.`);
        } else {
          setSuccess("सभासद माहिती यशस्वीरित्या अद्ययावत केली!");
        }

        resetForm();
        fetchMembers();
      } else {
        let errorMsg = 'सभासद अर्ज सेव्ह करता आला नाही.';
        try {
          const text = await response.text();
          try {
            const err = JSON.parse(text);
            errorMsg = err.message || err.title || (typeof err === 'string' ? err : text);
          } catch {
            errorMsg = text || response.statusText;
          }
        } catch {
          errorMsg = response.statusText;
        }
        setError(`त्रुटी: ${errorMsg}`);
      }
    } catch (err: any) {
      console.error("Submit error:", err);
      setError(`सर्व्हरशी संपर्क साधताना एरर आली: ${err?.message || err}`);
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (member: Member) => {
    setEditingId(member.memberID);
    setSelectedCustomerId(member.customerID || '');
    if (member.customerID) {
      fetchCustomerSavingAccounts(member.customerID);
    }
    setFormData({
      branchID: member.branchID || 1,
      memberCode: member.memberCode || '',
      legacyMemberNo: member.legacyMemberNo || (member as any).oldMemberCode || '',
      cifNo: member.cifNo || '',
      membershipType: member.membershipType || 'Regular',
      status: member.status || 'Active',
      firstName: member.firstName || '',
      middleName: member.middleName || '',
      lastName: member.lastName || '',
      nickName: member.nickName || '',
      firstNameEng: member.firstNameEng || '',
      middleNameEng: member.middleNameEng || '',
      lastNameEng: member.lastNameEng || '',
      address: member.address || '',
      village: member.village || '',
      taluka: member.taluka || '',
      district: member.district || '',
      mobileNo: member.mobileNo || '',
      email: member.email || '',
      aadhaarNo: member.aadhaarNo || '',
      panNo: member.panNo || '',
      gender: member.gender || 'Male',
      birthDate: member.birthDate ? member.birthDate.split('T')[0] : '',
      occupation: member.occupation || '',
      casteCategory: member.casteCategory || '',
      caste: member.caste || '',
      nomineeName: member.nomineeName || '',
      nomineeRelation: member.nomineeRelation || '',
      nomineeAddress: member.nomineeAddress || '',
      photoPath: member.photoPath || '',
      signaturePath: member.signaturePath || ''
    });

    setError('');
    setSuccess('');
    setIsListModalOpen(false);
    if (formContainerRef.current) {
      formContainerRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleDelete = async (member: Member) => {
    if (deletingMemberId !== null) return;
    const fullName = `${member.firstName || ''} ${member.middleName || ''} ${member.lastName || ''}`.trim() || member.memberCode || `ID-${member.memberID}`;
    const codeLabel = member.memberCode || `M-${member.memberID}`;
    const confirmed = window.confirm(
      `तुम्हाला खात्री आहे का की सभासद '${fullName}' (${codeLabel}) कायमचा हार्ड-डिलीट करायचा आहे?\n\nसंलग्न प्रलंबित (Pending) व्हाउचर असल्यास ते 'व्हाउचर पासिंग' मधूनही कायमचे डिलीट होईल.`
    );
    if (!confirmed) return;

    setDeletingMemberId(member.memberID);
    setListModalNotice(null);
    setError('');
    setSuccess('');

    try {
      const response = await fetch(`${API_URL}/${member.memberID}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      if (response.ok) {
        let msg = `सभासद (${codeLabel}) यशस्वीरित्या कायमचा डिलीट केला.`;
        try {
          const data = await response.json();
          msg = data.message || msg;
        } catch {}
        invalidateApiCache('/api/members');
        invalidateApiCache('/api/customers');
        invalidateApiCache('/api/shareaccounts');
        invalidateApiCache('/api/vouchers');
        setSuccess(msg);
        setListModalNotice({ type: 'success', text: msg });
        await fetchMembers();
        await fetchNextMemberCode();
        if (editingId === member.memberID || Number(selectedCustomerId) === Number(member.customerID)) {
          resetForm();
        }
      } else {
        let errorMsg = 'सभासद डिलीट करता आले नाही.';
        try {
          const text = await response.text();
          try {
            const err = JSON.parse(text);
            errorMsg = err.message || err.title || (typeof err === 'string' ? err : text);
          } catch {
            errorMsg = text || response.statusText;
          }
        } catch {
          errorMsg = response.statusText;
        }
        setError(`त्रुटी: ${errorMsg}`);
        setListModalNotice({ type: 'error', text: errorMsg });
      }
    } catch (e: any) {
      console.error("Delete member error:", e);
      const errText = `सर्व्हर एरर: ${e?.message || e}`;
      setError(errText);
      setListModalNotice({ type: 'error', text: errText });
    } finally {
      setDeletingMemberId(null);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setSelectedCustomerId('');
    setSelectedCustomer(null);
    const defaultScheme = resolveShareSchemeForType(shareSchemes, 'Regular');
    setSelectedShareSchemeId(defaultScheme?.shareSchemeId ? Number(defaultScheme.shareSchemeId) : '');
    setShareConfig({
      allotmentDate: cbsDate,
      numberOfShares: '',
      faceValue: Number(defaultScheme?.shareFaceValue) > 0 ? Number(defaultScheme.shareFaceValue) : 100,
      admissionFee: defaultScheme?.entranceFee != null ? Number(defaultScheme.entranceFee) : 10,
      buildingFund: defaultScheme?.buildingFund != null ? Number(defaultScheme.buildingFund) : 0,
      paymentMode: 'Cash',
      savingAccountId: '',
      bankLedgerId: 0
    });
    setResolutionData({
      applicationDate: cbsDate,
      resolutionNo: '',
      resolutionDate: cbsDate,
      joiningDate: cbsDate,
      proposerMemberID: '',
      seconderMemberID: ''
    });
    setFormData({
      branchID: resolveWriteBranchId(user, localStorage.getItem('globalBranchId')),
      memberCode: '',
      legacyMemberNo: '',
      cifNo: '',
      membershipType: 'Regular',
      status: 'Active',
      firstName: '',
      middleName: '',
      lastName: '',
      nickName: '',
      firstNameEng: '',
      middleNameEng: '',
      lastNameEng: '',
      address: '',
      village: '',
      taluka: '',
      district: '',
      mobileNo: '',
      email: '',
      aadhaarNo: '',
      panNo: '',
      gender: 'Male',
      birthDate: '',
      occupation: '',
      casteCategory: '',
      caste: '',
      nomineeName: '',
      nomineeRelation: '',
      nomineeAddress: '',
      photoPath: '',
      signaturePath: ''
    });
    fetchNextMemberCode();
    fetchNextShareConfig();
    setError('');
    setSuccess('');
  };

  // Strictly Filter Genuine Registered Members
  const filteredMembers = members.filter(m => {
    if (!m.memberCode || m.memberCode.trim() === '' || m.memberCode.startsWith('TEMP')) {
      return false;
    }

    if (selectedTypeFilter !== 'All' && m.membershipType !== selectedTypeFilter) {
      return false;
    }

    if (selectedStatusFilter !== 'All' && m.status !== selectedStatusFilter) {
      return false;
    }

    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    const name = `${m.firstName} ${m.middleName || ''} ${m.lastName}`.toLowerCase();
    const code = (m.memberCode || '').toLowerCase();
    const cif = (m.cifNo || '').toLowerCase();
    const mobile = (m.mobileNo || '').toLowerCase();
    const village = (m.village || '').toLowerCase();
    const aadhaar = (m.aadhaarNo || '').toLowerCase();

    return name.includes(q) || code.includes(q) || cif.includes(q) || mobile.includes(q) || village.includes(q) || aadhaar.includes(q);
  }).sort((a, b) => {
    const getNum = (code?: string, id?: number) => {
      if (code) {
        const digits = code.replace(/\D/g, '');
        const num = parseInt(digits, 10);
        if (!isNaN(num) && num > 0) return num;
      }
      return id || 0;
    };
    const diff = getNum(a.memberCode, a.memberID) - getNum(b.memberCode, b.memberID);
    return memberSortDir === 'desc' ? -diff : diff;
  });

  const totalMemberPages = memberPageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredMembers.length / memberPageSize));
  const safeMemberPage = Math.min(memberPage, totalMemberPages);
  const paginatedMembers = memberPageSize === 0
    ? filteredMembers
    : filteredMembers.slice((safeMemberPage - 1) * memberPageSize, safeMemberPage * memberPageSize);

  // KPI Calculations
  const totalMembersCount = members.length;
  const totalCapitalAllMembers = members.reduce((acc, curr) => acc + (curr.totalShareAmount || 0), 0);
  const totalSharesAllMembers = members.reduce((acc, curr) => acc + (curr.totalShareCount || 0), 0);
  const activeMembersCount = members.filter(m => m.status === 'Active').length;

  const labelClass = 'block text-[11px] font-bold text-gray-700 mb-0.5';
  const inputClass = 'w-full text-[11px] border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none bg-white text-gray-900 font-medium transition duration-150 h-[28px]';

  return (
    <div className="p-2 sm:p-3 max-w-6xl mx-auto min-h-screen flex flex-col bg-slate-50 text-[11px] font-sans">
      
      {/* 🌟 Top Sleek CBS Header Banner (Matching FD Opening Balance Migration) */}
      <div className="bg-white px-3.5 py-2.5 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary mb-3 flex flex-wrap justify-between items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-2xs">
            <Award size={18} className="stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-gray-900 tracking-tight flex items-center gap-2">
              <span>सभासदत्व नोंदणी अर्ज</span>
              <span className="text-[10px] font-semibold text-primary font-mono hidden sm:inline">(Member Registration Application)</span>
              {editingId !== null && (
                <span className="bg-amber-100 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  ✏️ संपादन चालू (#{formData.memberCode})
                </span>
              )}
            </h1>
            <p className="text-[10.5px] text-gray-500">
              महाराष्ट्र सहकारी संस्था अधिनियम १९६० नियम ३२ व संस्था उपविधीनुसार अधिकृत सभासद नोंदणी व भाग वाटप प्रणाली
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          {editingId !== null && (
            <button
              type="button"
              onClick={resetForm}
              className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-sm text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
              title="संपादन रद्द करा"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>संपादन रद्द करा</span>
            </button>
          )}

          <button
            type="button"
            onClick={resetForm}
            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-sm text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
            title="नवीन फॉर्म रिकामा करा"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>नवीन नोंद</span>
          </button>

          {/* VIEW LIST BUTTON -> Opens Pop-up List Modal */}
          <button
            type="button"
            onClick={() => {
              fetchMembers();
              setIsListModalOpen(true);
            }}
            className="px-3.5 py-1.5 bg-primary hover:opacity-90 text-white rounded-sm text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
            title="सर्व नोंदणीकृत सभासद यादी पॉप-अप मध्ये पहा"
          >
            <Layers className="w-4 h-4" />
            <span>📋 नोंदणीकृत सभासद यादी ({members.length})</span>
          </button>
        </div>
      </div>

      {/* 📊 Summary KPI Cards (Matching Theme) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-primary/10 text-primary border border-primary/20 rounded">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">एकूण सभासद</div>
            <div className="text-sm font-black text-gray-900">{totalMembersCount}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
            <IndianRupee className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">एकूण भाग भांडवल (₹)</div>
            <div className="text-sm font-black text-emerald-800">₹{totalCapitalAllMembers.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-orange-50 text-[#9A3412] border border-amber-200 rounded">
            <Coins className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">एकूण वाटप शेअर्स</div>
            <div className="text-sm font-black text-[#4A1410]">{totalSharesAllMembers.toLocaleString('en-IN')} भाग</div>
          </div>
        </div>

        <div className="bg-white p-2.5 rounded-sm border border-slate-200 shadow-xs flex items-center gap-2.5">
          <div className="p-2 bg-amber-50 text-amber-700 border border-amber-200 rounded">
            <UserCheck className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">सक्रिय सभासद</div>
            <div className="text-sm font-black text-amber-800">{activeMembersCount} / {totalMembersCount}</div>
          </div>
        </div>
      </div>

      {/* Alert Messages */}
      {error && (
        <div className="mb-3 p-2 bg-rose-50 border border-rose-300 text-rose-800 rounded-sm flex items-center gap-2 text-xs font-bold shadow-2xs">
          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="font-bold text-gray-400 hover:text-gray-600 text-sm cursor-pointer">×</button>
        </div>
      )}

      {success && (
        <div className="mb-3 p-2 bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-sm flex items-center gap-2 text-xs font-bold shadow-2xs">
          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="flex-1">{success}</span>
          <button onClick={() => setSuccess('')} className="font-bold text-gray-400 hover:text-gray-600 text-sm cursor-pointer">×</button>
        </div>
      )}

      {/* 📝 MAIN SINGLE UNIFIED APPLICATION FORM */}
      <div 
        ref={formContainerRef}
        className={`bg-white p-3.5 sm:p-4 rounded-sm shadow-xs border space-y-3 transition-all duration-300 ${
          editingId ? 'border-primary ring-2 ring-primary/20 bg-amber-50/20' : 'border-gray-200'
        }`}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          
          {/* Section 1: Customer Linkage & Branch */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
              <div className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-primary" />
                <h2 className="text-xs font-bold text-primary">१. खातेदार निवड व शाखा (Customer Linkage & Branch)</h2>
              </div>
              <span className="text-[10px] text-gray-500 font-medium">आधी खातेदार नोंदणी झाली असल्यास थेट शोधा व निवडा</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
              <div className="sm:col-span-2">
                <label className={labelClass}>
                  नोंदणीकृत खातेदार निवडा (Search Customer by CIF / Name / Mobile / Aadhaar) <span className="text-red-500">*</span>
                </label>
                <CustomerSearchSelect
                  customers={customers}
                  value={selectedCustomerId}
                  onChange={handleCustomerSelect}
                  isDisabled={!!editingId}
                  placeholder="-- खातेदार शोधा व निवडा (उदा. CIF001066 / तुषार / 9876...) --"
                />
              </div>

              <div>
                <label className={labelClass}>शाखा (Branch) <span className="text-red-500">*</span></label>
                <select 
                  value={formData.branchID} 
                  onChange={e => setFormData(prev => ({ ...prev, branchID: Number(e.target.value) }))}
                  required
                  disabled={!isHeadOfficeUser(user)}
                  className={`${inputClass} ${!isHeadOfficeUser(user) ? 'bg-gray-100 cursor-not-allowed' : ''}`}
                >
                  {(getLockedBranchId(user) ? branches.filter(b => b.branchID === getLockedBranchId(user)) : branches).map(b => (
                    <option key={b.branchID} value={b.branchID}>{b.branchName} ({b.branchCode})</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Verified Customer 360 Badge Preview Card */}
            {selectedCustomer && (
              <div className="mt-2.5 p-2.5 bg-primary/5 rounded border border-primary/20 flex flex-wrap items-center justify-between gap-3 animate-in fade-in">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded bg-slate-100 border border-slate-300 overflow-hidden flex items-center justify-center shrink-0">
                    {selectedCustomer.photoPath ? (
                      <img src={selectedCustomer.photoPath} alt="Photo" className="w-full h-full object-cover" />
                    ) : (
                      <Users className="w-5 h-5 text-slate-400" />
                    )}
                  </div>
                  <div>
                    <h3 className="font-bold text-xs text-slate-900 flex items-center gap-1.5 flex-wrap">
                      <span>{selectedCustomer.firstName} {selectedCustomer.middleName} {selectedCustomer.lastName}</span>
                      <span className="text-[10px] bg-emerald-100 text-emerald-900 px-1.5 py-0.2 rounded font-black border border-emerald-300">
                        CIF: {selectedCustomer.cifNo}
                      </span>
                      {selectedCustomer.memberCode && !selectedCustomer.memberCode.startsWith('TEMP') && (
                        <span className="text-[10px] bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.2 rounded font-black flex items-center gap-1 shadow-2xs">
                          👑 विद्यमान सभासद क्र.: {selectedCustomer.memberCode}
                        </span>
                      )}
                    </h3>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      📱 {selectedCustomer.mobileNo || 'मोबाईल नाही'} | 🪪 आधार: {selectedCustomer.aadhaarNo || '-'} | 💳 पॅन: {selectedCustomer.panNo || '-'}
                    </p>
                    <p className="text-[10px] text-slate-600 font-medium truncate max-w-md">
                      📍 {selectedCustomer.address || selectedCustomer.village || '-'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 px-2 py-1 rounded flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    केवायसी पडताळणी पूर्ण (KYC Verified)
                  </span>
                </div>
              </div>
            )}

            {/* Existing Member Alert Banner */}
            {isExistingMember && (
              <div className="mt-2.5 p-3 bg-amber-50 border-2 border-amber-400 rounded-sm flex items-start gap-2.5 shadow-2xs animate-in fade-in">
                <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <h4 className="text-xs font-bold text-amber-900 flex items-center gap-2">
                    <span>सदर खातेदार आधीच अधिकृत नोंदणीकृत सभासद आहेत (सभासद क्र.: {selectedCustomer?.memberCode})</span>
                    <span className="bg-amber-200 text-amber-900 px-2 py-0.5 rounded text-[10px] font-black border border-amber-400">
                      👑 विद्यमान सभासद (Existing Member)
                    </span>
                  </h4>
                  <p className="text-[11px] text-amber-800 mt-1">
                    या खातेदाराचे सभासदत्व आणि भाग भांडवल वाटप (Share Allotment) आधीच मंजूर व पूर्ण झालेले आहे. खाली त्यांची विद्यमान नोंद केवळ पाहण्यासाठी (Read-only) दर्शविली आहे. नवीन सभासद अर्ज भरण्याची किंवा शेअर्स वाटप करण्याची आवश्यकता नाही.
                  </p>
                </div>
              </div>
            )}
          </div>

          <fieldset disabled={isExistingMember} className="space-y-3 disabled:opacity-85 border-0 p-0 m-0 min-w-0">

          {/* Section 2: Membership Classification */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
              <div className="flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-primary" />
                <h2 className="text-xs font-bold text-primary">२. सभासदत्व तपशील व वर्गीकरण (Membership Classification - MCS Act Sec 24)</h2>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
              <div>
                <label className={labelClass}>
                  सभासद क्रमांक (Member Code) <span className="text-red-500">*</span>
                  {editingId !== null && <span className="text-amber-700 text-[9.5px] ml-1 font-semibold">(कायमस्वरूपी लॉक)</span>}
                </label>
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={formData.memberCode}
                    onChange={e => setFormData(prev => ({ ...prev, memberCode: e.target.value }))}
                    readOnly={editingId !== null}
                    required
                    placeholder="उदा. MEM001050"
                    className={`${inputClass} font-mono font-bold ${editingId !== null ? 'bg-slate-100 text-slate-700 cursor-not-allowed border-slate-300' : 'text-primary'}`}
                  />
                  {editingId === null && (
                    <button
                      type="button"
                      onClick={fetchNextMemberCode}
                      title="पुढील कोड रिफ्रेश करा"
                      className="px-2 py-1 bg-slate-100 hover:bg-slate-200 border border-gray-300 rounded-sm cursor-pointer shadow-2xs flex items-center justify-center h-[28px]"
                    >
                      <RefreshCw className="w-3 h-3 text-slate-700" />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className={labelClass}>सभासद प्रकार (Membership Type - Sec 24) <span className="text-red-500">*</span></label>
                <select
                  value={formData.membershipType}
                  onChange={e => {
                    const mType = e.target.value;
                    setFormData(prev => ({ ...prev, membershipType: mType }));
                    const matchedScheme = resolveShareSchemeForType(shareSchemes, mType);
                    if (matchedScheme) {
                      applyShareScheme(matchedScheme);
                    }
                    if (mType === 'Nominal') {
                      setShareConfig(prev => ({ ...prev, numberOfShares: 0 }));
                    } else if (shareConfig.numberOfShares === 0) {
                      setShareConfig(prev => ({ ...prev, numberOfShares: matchedScheme?.minSharesCount || 1 }));
                    }
                  }}
                  required
                  className={`${inputClass} font-bold text-primary`}
                >
                  <option value="Regular">नियमित सभासद (Regular Member - वर्ग 'अ')</option>
                  <option value="Associate">सह-सभासद (Associate Member - Sec 24(2))</option>
                  <option value="Nominal">नाममात्र सभासद (Nominal Member - Sec 24(1))</option>
                  <option value="Sympathizer">सहानुभूतीदार (Sympathizer)</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-0.5 gap-1 flex-wrap">
                  <label className="text-[11px] font-bold text-gray-700">जुना / लेगसी सभासद क्र. (LF No)</label>
                  <span className="text-[9.5px] bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.2 rounded font-bold font-mono">
                    शेवटचा: {nextShareConfig.lastLegacyMemberNo || '0'} | पुढील: {nextShareConfig.nextLegacyMemberNo || '1'}
                  </span>
                </div>
                <input
                  type="text"
                  value={formData.legacyMemberNo}
                  onChange={e => setFormData(prev => ({ ...prev, legacyMemberNo: e.target.value }))}
                  placeholder="उदा. 1 / LF-1234"
                  className={`${inputClass} font-mono font-bold ${
                    duplicateLegacyMember ? 'border-rose-500 bg-rose-50 text-rose-900' : ''
                  }`}
                />
                {duplicateLegacyMember && (
                  <p className="text-[10px] text-rose-600 font-bold mt-0.5">
                    ⚠️ हा जुना सभासद क्र. आधीच सभासद '{duplicateLegacyMember.firstName} {duplicateLegacyMember.lastName}' ({duplicateLegacyMember.memberCode}) साठी नोंदवलेला आहे!
                  </p>
                )}
              </div>

              <div>
                <label className={labelClass}>सभासद स्थिती (Status) <span className="text-red-500">*</span></label>
                <select
                  value={formData.status}
                  onChange={e => setFormData(prev => ({ ...prev, status: e.target.value }))}
                  className={`${inputClass} font-bold`}
                >
                  <option value="Active">🟢 सक्रिय (Active)</option>
                  <option value="Inactive">🟡 निष्क्रिय (Inactive)</option>
                  <option value="Mayat">🔴 मयत (Deceased)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 3: Board Resolution & Approval */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
              <div className="flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-primary" />
                <h2 className="text-xs font-bold text-primary">३. संचालक मंडळ ठराव व मंजुरी (Board Resolution Details - MCS Act Compliance)</h2>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
              <div>
                <label className={labelClass}>अर्ज दिनांक (Application Date) <span className="text-red-500">*</span></label>
                <CbsDateInput
                  value={resolutionData.applicationDate}
                  max={cbsDate}
                  onChange={e => handleApplicationDateChange(e.target.value)}
                  required
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass}>ठराव क्रमांक (Resolution No) <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  value={resolutionData.resolutionNo}
                  onChange={e => setResolutionData(prev => ({ ...prev, resolutionNo: e.target.value }))}
                  placeholder="उदा. ठराव क्र. 4/12"
                  className={`${inputClass} font-bold`}
                />
              </div>

              <div>
                <label className={labelClass}>ठराव दिनांक (Resolution Date) <span className="text-red-500">*</span></label>
                <CbsDateInput
                  value={resolutionData.resolutionDate}
                  min={resolutionData.applicationDate}
                  max={cbsDate}
                  onChange={e => handleResolutionDateChange(e.target.value)}
                  required
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass}>सभासदत्व सुरू दिनांक (Joining Date) <span className="text-red-500">*</span></label>
                <CbsDateInput
                  value={resolutionData.joiningDate}
                  min={resolutionData.resolutionDate || resolutionData.applicationDate}
                  max={cbsDate}
                  onChange={e => setResolutionData(prev => ({ ...prev, joiningDate: e.target.value }))}
                  required
                  className={`${inputClass} font-bold text-primary`}
                />
              </div>
            </div>
          </div>

          {/* Section 4: Share Allotment, Fees & Payment Method */}
          <div className="bg-white p-3.5 rounded-sm border border-gray-200 border-t-2 border-primary space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-1.5">
              <div className="flex items-center gap-1.5">
                <IndianRupee className="w-4 h-4 text-primary" />
                <h2 className="text-xs font-bold text-primary">४. भाग भांडवल वाटप, प्रवेश शुल्क व भरणा तपशील (Share Allotment, Admission Fees & Payment Method)</h2>
              </div>
              {shareSchemes.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <label className="text-[10.5px] font-bold text-slate-600 whitespace-nowrap">शेअर योजना (Scheme):</label>
                  <select
                    value={selectedShareSchemeId}
                    disabled={!!editingId}
                    onChange={e => {
                      const sId = Number(e.target.value);
                      const matched = shareSchemes.find(s => Number(s.shareSchemeId) === sId);
                      if (matched) {
                        applyShareScheme(matched);
                        if (matched.memberType && ['Regular', 'Associate', 'Nominal', 'Sympathizer'].includes(matched.memberType)) {
                          setFormData(prev => ({ ...prev, membershipType: matched.memberType }));
                        }
                      } else {
                        setSelectedShareSchemeId('');
                      }
                    }}
                    className="text-[11px] border border-primary/40 rounded-sm px-2 py-0.5 bg-amber-50/40 text-primary font-bold focus:outline-none focus:ring-1 focus:ring-primary h-[26px]"
                  >
                    {(shareSchemes.some(s => s?.isActive) ? shareSchemes.filter(s => s?.isActive) : shareSchemes).map(s => (
                      <option key={s.shareSchemeId} value={s.shareSchemeId}>
                        {s.schemeCode} - {s.schemeName} (₹{Number(s.shareFaceValue || 0).toLocaleString('en-IN')}/शेअर)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
              {/* Row 1: Share Basic Allotment */}
              <div>
                <label className={labelClass}>वाटप तारीख (Date) <span className="text-red-500">*</span></label>
                <CbsDateInput
                  required
                  readOnly={true}
                  disabled={true}
                  value={shareConfig.allotmentDate}
                  className={`${inputClass} font-mono font-bold bg-slate-100 text-slate-800 cursor-not-allowed select-none`}
                />
              </div>

              <div>
                <label className={labelClass}>शेअर्स संख्या (Qty) <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  min={formData.membershipType === 'Nominal' ? 0 : (activeShareScheme?.minSharesCount || 1)}
                  max={activeShareScheme?.maxSharesCount || undefined}
                  required
                  placeholder={activeShareScheme ? `उदा. ${activeShareScheme.minSharesCount || 1}` : 'उदा. 10'}
                  value={shareConfig.numberOfShares}
                  onChange={e => {
                    const val = e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value) || 0);
                    setShareConfig(prev => ({ ...prev, numberOfShares: val }));
                  }}
                  className={`${inputClass} font-mono font-bold text-right text-primary`}
                />
                <span className="text-[10px] text-slate-500 font-semibold">
                  (@ ₹{shareConfig.faceValue}/शेअर{activeShareScheme ? ` | किमान ${activeShareScheme.minSharesCount ?? 1} - कमाल ${activeShareScheme.maxSharesCount ?? 1000}` : ''})
                </span>
              </div>

              <div>
                <label className={labelClass}>प्रति शेअर दर (Rate ₹)</label>
                <input
                  type="number"
                  readOnly
                  value={shareConfig.faceValue}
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

              {/* Row 2: Auto-Calculated Share Range & Certificate No */}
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

              <div className="sm:col-span-2">
                <label className={labelClass}>
                  <span>सर्टिफिकेट नं. (Certificate No)</span>
                  <span className="text-[10px] text-[#B44814] font-bold ml-1">[Auto]</span>
                </label>
                <input
                  type="text"
                  readOnly
                  value={hasShares ? autoCertificateNo : '-'}
                  className={`${inputClass} font-mono font-bold bg-slate-50 text-primary text-center cursor-not-allowed border-slate-300`}
                />
              </div>

              {/* Row 3: Fees & Total Amount */}
              <div>
                <label className={labelClass}>प्रवेश शुल्क (Admission Fee ₹) <span className="text-red-500">*</span></label>
                <input
                  type="number"
                  min="0"
                  value={shareConfig.admissionFee}
                  onChange={e => setShareConfig(prev => ({ ...prev, admissionFee: parseFloat(e.target.value) || 0 }))}
                  className={`${inputClass} font-mono text-right`}
                />
              </div>

              <div>
                <label className={labelClass}>इमारत / कल्याण निधी (Fund ₹)</label>
                <input
                  type="number"
                  min="0"
                  value={shareConfig.buildingFund}
                  onChange={e => setShareConfig(prev => ({ ...prev, buildingFund: parseFloat(e.target.value) || 0 }))}
                  className={`${inputClass} font-mono text-right`}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelClass}>एकूण देय रक्कम (Total Amount ₹)</label>
                <input
                  type="text"
                  readOnly
                  value={`₹ ${totalPayable.toLocaleString('en-IN')}`}
                  className={`${inputClass} font-mono font-bold text-primary bg-primary/10 text-right cursor-not-allowed border-primary/30 text-sm`}
                />
              </div>

              {/* Row 4: Payment Mode */}
              <div className={shareConfig.paymentMode === 'Bank' ? 'sm:col-span-2 md:col-span-2' : 'sm:col-span-2 md:col-span-4'}>
                <label className={labelClass}>भरणा प्रकार (Payment Mode) <span className="text-red-500">*</span></label>
                <select
                  value={shareConfig.paymentMode}
                  onChange={e => {
                    const newMode = e.target.value as 'Cash' | 'Transfer' | 'Bank';
                    setShareConfig(prev => ({
                      ...prev,
                      paymentMode: newMode,
                      bankLedgerId: newMode === 'Bank' ? prev.bankLedgerId : 0
                    }));
                    if (newMode === 'Transfer' && selectedCustomerId && customerSavingAccounts.length === 0 && !loadingSavingAccounts) {
                      fetchCustomerSavingAccounts(Number(selectedCustomerId));
                    }
                  }}
                  className={`${inputClass} font-bold max-w-sm`}
                >
                  <option value="Cash">💵 रोख भरणा (Cash Deposit)</option>
                  <option value="Transfer">🔄 बचत खात्यातून वर्ग (Transfer)</option>
                  <option value="Bank">🏦 बँक ट्रान्सफर (Bank Transfer)</option>
                </select>
              </div>

              {shareConfig.paymentMode === 'Bank' && (
                <div className="sm:col-span-2 md:col-span-2">
                  <BankLedgerSelect
                    value={shareConfig.bankLedgerId}
                    onChange={(id) => setShareConfig(prev => ({ ...prev, bankLedgerId: id }))}
                    disabled={isExistingMember}
                    showCountBadge
                  />
                </div>
              )}

              {/* Dynamic Customer Saving Account Dropdown when Transfer is selected */}
              {shareConfig.paymentMode === 'Transfer' && (
                <div className="sm:col-span-2 md:col-span-4 mt-1 p-2.5 bg-amber-50/60 rounded border border-amber-200 animate-in fade-in duration-200">
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 items-end">
                    <div className="sm:col-span-2">
                      <label className={labelClass}>
                        खातेदाराचे बचत खाते निवडा (Select Customer's Saving Account) <span className="text-red-500">*</span>
                      </label>
                      {loadingSavingAccounts ? (
                        <div className="p-2 text-slate-500 text-xs font-semibold flex items-center gap-1.5">
                          <span className="w-3.5 h-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin"></span>
                          बचत खाती लोड होत आहेत...
                        </div>
                      ) : !selectedCustomerId ? (
                        <div className="p-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded font-medium">
                          ℹ️ बचत खाते निवडण्यासाठी कृपया आधी खातेदार (Customer) निवडा.
                        </div>
                      ) : customerSavingAccounts.length > 0 ? (
                        <select
                          value={shareConfig.savingAccountId}
                          onChange={e => setShareConfig(prev => ({ ...prev, savingAccountId: e.target.value === '' ? '' : Number(e.target.value) }))}
                          required
                          className={`${inputClass} font-bold text-[#5A1A14] bg-white`}
                        >
                          <option value="">-- बचत खाते निवडा (Select Account) --</option>
                          {customerSavingAccounts.map((acc: any) => {
                            const availBal = (acc.currentBalance || 0) - (acc.lienAmount || 0) - (acc.minimumBalance || 0);
                            return (
                              <option key={acc.savingAccountID} value={acc.savingAccountID}>
                                🏦 {acc.accountNo} - {acc.ledgerName || 'बचत ठेव'} | उपलब्ध शिल्लक: ₹{availBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })} ({acc.status || 'Active'})
                              </option>
                            );
                          })}
                        </select>
                      ) : (
                        <div className="p-2 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded font-bold flex items-center gap-1.5">
                          <span>⚠️ या खातेदाराचे कोणतेही सक्रिय बचत खाते आढळले नाही. कृपया आधी खातेदाराचे बचत खाते उघडा किंवा '💵 रोख भरणा' पर्याय निवडा.</span>
                        </div>
                      )}
                    </div>

                    {/* Selected Account Balance Preview Badge */}
                    {shareConfig.savingAccountId && (
                      <div>
                        {(() => {
                          const selAcc = customerSavingAccounts.find((a: any) => a.savingAccountID === Number(shareConfig.savingAccountId));
                          if (!selAcc) return null;
                          const availBal = (selAcc.currentBalance || 0) - (selAcc.lienAmount || 0) - (selAcc.minimumBalance || 0);
                          const isShort = totalPayable > 0 && availBal < totalPayable;
                          return (
                            <div className={`p-2 rounded border text-xs ${isShort ? 'bg-rose-50 border-rose-300 text-rose-900' : 'bg-emerald-50 border-emerald-300 text-emerald-900'}`}>
                              <div className="flex justify-between items-center font-bold">
                                <span>उपलब्ध शिल्लक:</span>
                                <span className="font-mono text-sm">₹{availBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                              </div>
                              {isShort && (
                                <div className="text-[10px] font-bold text-rose-700 mt-0.5">
                                  ⚠️ अपुरी शिल्लक! देय: ₹{totalPayable.toLocaleString('en-IN')}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Section 5: Proposer & Seconder */}
          <div className="bg-primary/5 p-3.5 rounded-sm border border-primary/20 space-y-2.5">
            <div className="flex items-center justify-between border-b border-primary/20 pb-1.5">
              <div className="flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-primary" />
                <h2 className="text-xs font-bold text-primary">५. सुचक व अनुमोदक सभासद (Proposer & Seconder)</h2>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div>
                <label className={labelClass}>सुचक सभासद (Proposer Member)</label>
                <select
                  value={resolutionData.proposerMemberID}
                  onChange={e => setResolutionData(prev => ({ ...prev, proposerMemberID: e.target.value }))}
                  className={inputClass}
                >
                  <option value="">-- विद्यमान सुचक सभासद निवडा --</option>
                  {members.map(m => (
                    <option key={m.memberID} value={m.memberID}>
                      [{m.memberCode}] {m.firstName} {m.lastName} ({m.village || '-'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelClass}>अनुमोदक सभासद (Seconder Member)</label>
                <select
                  value={resolutionData.seconderMemberID}
                  onChange={e => setResolutionData(prev => ({ ...prev, seconderMemberID: e.target.value }))}
                  className={inputClass}
                >
                  <option value="">-- विद्यमान अनुमोदक सभासद निवडा --</option>
                  {members.map(m => (
                    <option key={m.memberID} value={m.memberID}>
                      [{m.memberCode}] {m.firstName} {m.lastName} ({m.village || '-'})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          </fieldset>

          {/* Form Action Buttons (Matching CBS Layout) */}
          <div className="pt-2 flex justify-end gap-2 border-t border-gray-200">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-sm text-xs border border-slate-300 cursor-pointer shadow-2xs flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{editingId !== null ? 'संपादन रद्द करा' : 'नवीन फॉर्म (Reset)'}</span>
            </button>

            {isExistingMember ? (
              <div className="px-4 py-2 bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-sm font-bold text-xs flex items-center gap-1.5 shadow-2xs">
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                <span>👑 विद्यमान सभासद - अर्ज व भाग वाटप आधीच मंजूर आहे</span>
              </div>
            ) : (
              <button
                type="submit"
                disabled={saving}
                className={`px-6 py-2 ${
                  editingId !== null ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:opacity-90'
                } text-white font-bold rounded-sm text-xs cursor-pointer shadow-xs flex items-center gap-1.5 transition-all`}
              >
                <CheckSquare className="w-4 h-4" />
                <span>{saving ? 'जतन होत आहे...' : (editingId !== null ? '✏️ सभासद माहिती अपडेट करा' : '💾 सभासदत्व अर्ज जतन करा')}</span>
              </button>
            )}
          </div>

        </form>
      </div>

      {/* 👥 REGISTERED SHAREHOLDER MEMBERS LIST MODAL */}
      {isListModalOpen && (
        <div className="fixed inset-0 bg-[#3B0F0B]/55 z-50 flex items-center justify-center p-2 sm:p-3 backdrop-blur-xs">
          <div className="bg-[#FFFBF7] rounded-xl shadow-2xl max-w-[97vw] xl:max-w-[1460px] w-full h-[90vh] flex flex-col overflow-hidden border border-amber-300/80">
            
            {/* Modal Top Ribbon (Faint Pastel Maroon-Ivory-Gold) */}
            <div className="cbs-top-banner px-4 py-2 flex justify-between items-center shrink-0 border-b border-amber-200/80">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg cbs-btn-primary flex items-center justify-center shrink-0">
                  <Award className="w-4 h-4 text-amber-100" />
                </div>
                <div>
                  <span className="font-extrabold text-sm text-[#4A1410]">नोंदणीकृत सभासद यादी (Registered Shareholder Members: {members.length})</span>
                  <p className="text-[10px] text-[#7C4A3A] font-medium">संस्थेचे अधिकृत भागधारक सभासद व शेअर्स तपशील (Form 'I' / Register of Members)</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setListModalNotice(null);
                  setIsListModalOpen(false);
                }}
                className="text-[#7C2418] hover:text-[#4A1410] hover:bg-amber-100/80 rounded-lg p-1.5 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Filter & Search Bar */}
            <div className="px-3 py-2 bg-amber-50/50 border-b border-amber-200/75 flex flex-wrap justify-between items-center gap-2 shrink-0">
              
              {/* Type Tabs */}
              <div className="flex items-center gap-1 bg-white border border-amber-200/90 p-0.5 rounded-lg text-[11px]">
                <button
                  type="button"
                  onClick={() => { setSelectedTypeFilter('All'); setMemberPage(1); }}
                  className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer ${selectedTypeFilter === 'All' ? 'cbs-btn-primary text-white shadow-2xs' : 'text-[#6E493C] hover:bg-amber-50'}`}
                >
                  सर्व सभासद ({members.length})
                </button>
                <button
                  type="button"
                  onClick={() => { setSelectedTypeFilter('Regular'); setMemberPage(1); }}
                  className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer ${selectedTypeFilter === 'Regular' ? 'cbs-btn-primary text-white shadow-2xs' : 'text-[#6E493C] hover:bg-amber-50'}`}
                >
                  नियमित ('अ')
                </button>
                <button
                  type="button"
                  onClick={() => { setSelectedTypeFilter('Associate'); setMemberPage(1); }}
                  className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer ${selectedTypeFilter === 'Associate' ? 'cbs-btn-primary text-white shadow-2xs' : 'text-[#6E493C] hover:bg-amber-50'}`}
                >
                  सह-सभासद ('ब')
                </button>
                <button
                  type="button"
                  onClick={() => { setSelectedTypeFilter('Nominal'); setMemberPage(1); }}
                  className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer ${selectedTypeFilter === 'Nominal' ? 'cbs-btn-primary text-white shadow-2xs' : 'text-[#6E493C] hover:bg-amber-50'}`}
                >
                  नाममात्र ('क')
                </button>
              </div>

              {/* Status Select, Sort, PageSize & Search */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMemberSortDir(prev => (prev === 'asc' ? 'desc' : 'asc'));
                    setMemberPage(1);
                  }}
                  className="border border-amber-300 rounded-md px-2.5 py-1 text-[11px] bg-white hover:bg-amber-50 font-bold text-[#7C2418] cursor-pointer h-[28px] flex items-center gap-1"
                  title="यादीची क्रमवारी बदला (१ पासून किंवा शेवटून)"
                >
                  {memberSortDir === 'asc' ? '⬆️ १ पासून (1, 2, 3...)' : '⬇️ शेवटून (शेवटचे आधी)'}
                </button>

                <select
                  value={selectedStatusFilter}
                  onChange={e => {
                    setSelectedStatusFilter(e.target.value);
                    setMemberPage(1);
                  }}
                  className="border border-amber-300 rounded-md px-2 py-1 text-[11px] bg-white font-bold text-[#4A1410] outline-none h-[28px]"
                >
                  <option value="All">सर्व स्थिती (All Status)</option>
                  <option value="Active">🟢 सक्रिय (Active)</option>
                  <option value="Inactive">🟡 निष्क्रिय (Inactive)</option>
                  <option value="Mayat">🔴 मयत (Deceased)</option>
                </select>

                <div className="flex items-center gap-1 text-[11px]">
                  <span className="font-bold text-[#6E493C]">प्रति पान:</span>
                  <select
                    value={memberPageSize}
                    onChange={e => {
                      setMemberPageSize(Number(e.target.value));
                      setMemberPage(1);
                    }}
                    className="border border-amber-300 rounded-md px-2 py-1 text-[11px] bg-white font-bold text-[#7C2418] outline-none h-[28px]"
                  >
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                    <option value={200}>200</option>
                    <option value={500}>500</option>
                    <option value={0}>सर्व ({filteredMembers.length})</option>
                  </select>
                </div>

                {/* Instant Search Box */}
                <div className="relative min-w-[210px]">
                  <Search className="w-3.5 h-3.5 text-[#9A6852] absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => {
                      setSearchQuery(e.target.value);
                      setMemberPage(1);
                    }}
                    placeholder="सभासद कोड, CIF, जुना क्र., नाव, मोबाईल..."
                    className="w-full pl-8 pr-2.5 py-1 border border-amber-300 rounded-md text-[11px] bg-white text-[#4A1410] focus:ring-1 focus:ring-[#B44814] focus:border-[#B44814] outline-none h-[28px]"
                  />
                </div>
              </div>

            </div>

            {/* Modal-Internal Delete Feedback Banner (Success / Approved-Unpass Guidance Error) */}
            {listModalNotice && (
              <div
                className={`px-3 py-2 text-xs font-bold flex items-center justify-between gap-2 border-b shrink-0 ${
                  listModalNotice.type === 'success'
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                    : 'bg-rose-50 text-rose-900 border-rose-200'
                }`}
              >
                <div className="flex items-center gap-2">
                  {listModalNotice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  <span>{listModalNotice.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setListModalNotice(null)}
                  className="p-0.5 rounded hover:bg-black/5 cursor-pointer shrink-0"
                  title="बंद करा"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Table Content — Compact Single-Line ERP Grid */}
            <div className="flex-1 overflow-auto bg-white custom-scrollbar">
              <table className="w-full text-left border-collapse text-[11px] leading-tight">
                <thead>
                  <tr className="bg-[#5A1A14] text-amber-50 sticky top-0 font-bold z-10 border-b border-amber-400/40">
                    <th className="px-2 py-1.5 text-center whitespace-nowrap w-9">अ.क्र.</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">सभासद क्र.</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">जुना क्र. (LF)</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">CIF कोड</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">सभासदाचे पूर्ण नाव</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">प्रकार</th>
                    <th className="px-2 py-1.5 text-right whitespace-nowrap">शेअर्स</th>
                    <th className="px-2 py-1.5 text-right whitespace-nowrap">भाग भांडवल (₹)</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">मोबाईल</th>
                    <th className="px-2 py-1.5 whitespace-nowrap">गाव / पत्ता</th>
                    <th className="px-2 py-1.5 text-center whitespace-nowrap">स्थिती</th>
                    <th className="px-2 py-1.5 text-center whitespace-nowrap">कृती</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100">
                  {paginatedMembers.map((m, idx) => {
                    const rowSr = memberPageSize === 0 ? idx + 1 : (safeMemberPage - 1) * memberPageSize + idx + 1;
                    const fullName = `${m.firstName || ''} ${m.middleName || ''} ${m.lastName || ''}`.trim();
                    const addrText = m.village || m.address || '-';
                    return (
                      <tr
                        key={m.memberID}
                        onDoubleClick={() => handleEdit(m)}
                        className="odd:bg-white even:bg-[#FFFBF7] hover:bg-amber-50/90 transition-colors"
                      >
                        <td className="px-2 py-1 text-center font-mono text-[10px] text-[#7C4A3A] whitespace-nowrap align-middle">
                          {rowSr}
                        </td>
                        <td className="px-2 py-1 whitespace-nowrap align-middle">
                          <div className="inline-flex items-center gap-1 font-extrabold text-[#7C2418]">
                            <Award className="w-3 h-3 text-amber-600 shrink-0" />
                            <span>{m.memberCode}</span>
                          </div>
                        </td>
                        <td className="px-2 py-1 font-mono font-bold text-[#9A3412] whitespace-nowrap align-middle">
                          {m.legacyMemberNo || '-'}
                        </td>
                        <td className="px-2 py-1 font-mono font-semibold text-[#5A1A14] whitespace-nowrap align-middle">
                          {m.cifNo || '-'}
                        </td>
                        <td className="px-2 py-1 font-bold text-[#4A1410] max-w-[230px] align-middle" title={`${fullName}${m.nickName ? ` (${m.nickName})` : ''}`}>
                          <div className="truncate">
                            <span>{fullName}</span>
                            {m.nickName && <span className="text-[10px] text-[#9A6852] font-normal ml-1">({m.nickName})</span>}
                          </div>
                        </td>
                        <td className="px-2 py-1 whitespace-nowrap align-middle">
                          <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${
                            m.membershipType === 'Regular' 
                              ? 'bg-amber-50 text-[#5A1A14] border-amber-200' 
                              : m.membershipType === 'Associate'
                              ? 'bg-purple-50 text-purple-900 border-purple-200'
                              : 'bg-slate-50 text-slate-800 border-slate-200'
                          }`}>
                            {m.membershipType === 'Regular' ? 'नियमित (अ)' : (m.membershipType === 'Associate' ? 'सह-सभासद (ब)' : (m.membershipType === 'Nominal' ? 'नाममात्र (क)' : m.membershipType))}
                          </span>
                        </td>
                        <td className="px-2 py-1 text-right font-extrabold text-emerald-800 whitespace-nowrap tabular-nums align-middle">
                          {m.totalShareCount || 0}
                        </td>
                        <td className="px-2 py-1 text-right font-extrabold text-[#4A1410] whitespace-nowrap tabular-nums align-middle">
                          ₹{(m.totalShareAmount || 0).toLocaleString('en-IN')}
                        </td>
                        <td className="px-2 py-1 font-mono text-[#5A1A14] whitespace-nowrap align-middle">
                          {m.mobileNo || '-'}
                        </td>
                        <td className="px-2 py-1 text-[#6E493C] max-w-[140px] align-middle" title={addrText}>
                          <div className="truncate">{addrText}</div>
                        </td>
                        <td className="px-2 py-1 text-center whitespace-nowrap align-middle">
                          <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                            m.status === 'Active' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}>
                            {m.status === 'Active' ? 'सक्रिय' : m.status === 'Inactive' ? 'निष्क्रिय' : m.status === 'Mayat' ? 'मयत' : m.status}
                          </span>
                        </td>
                        <td className="px-2 py-1 text-center whitespace-nowrap align-middle">
                          <div className="inline-flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleEdit(m)}
                              disabled={deletingMemberId === m.memberID}
                              className="px-2 py-0.5 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 rounded text-[10px] font-bold transition cursor-pointer disabled:opacity-50"
                              title="सभासद माहिती उघडा / एडिट करा"
                            >
                              ✏️ पहा
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDelete(m);
                              }}
                              disabled={deletingMemberId !== null}
                              className="px-2 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 rounded text-[10px] font-bold transition cursor-pointer disabled:opacity-50"
                              title="सभासद व संलग्न प्रलंबित व्हाउचर कायमचे हार्ड-डिलीट करा"
                            >
                              {deletingMemberId === m.memberID ? '⏳...' : '🗑️ डिलीट'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {paginatedMembers.length === 0 && (
                    <tr>
                      <td colSpan={12} className="p-10 text-center text-[#9A6852]">
                        <Award className="w-8 h-8 mx-auto mb-2 opacity-30 text-amber-600" />
                        <p className="font-semibold">कोणताही नोंदणीकृत सभासद सापडला नाही.</p>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Modal Bottom Summary & Pagination Bar */}
            <div className="px-3 py-2 bg-[#FCEAE4]/55 border-t border-amber-200/80 flex flex-wrap justify-between items-center gap-2 text-xs text-[#6E493C] shrink-0">
              <div className="flex flex-wrap items-center gap-4">
                <span className="font-bold">
                  दाखवत आहे:{' '}
                  <strong className="text-[#4A1410]">
                    {filteredMembers.length === 0
                      ? 0
                      : memberPageSize === 0
                        ? `1 ते ${filteredMembers.length}`
                        : `${(safeMemberPage - 1) * memberPageSize + 1} ते ${Math.min(safeMemberPage * memberPageSize, filteredMembers.length)}`}
                  </strong>{' '}
                  (एकूण सभासद: <strong className="text-[#9A3412]">{filteredMembers.length}</strong>)
                </span>
                <span className="font-bold text-[#7C2418]">
                  एकूण भाग भांडवल: ₹{filteredMembers.reduce((acc, curr) => acc + (curr.totalShareAmount || 0), 0).toLocaleString('en-IN')}
                </span>
              </div>

              {memberPageSize > 0 && totalMemberPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeMemberPage <= 1}
                    onClick={() => setMemberPage(1)}
                    className="px-2 py-1 bg-white border border-amber-300 rounded font-bold text-[#4A1410] hover:bg-amber-50 disabled:opacity-40 cursor-pointer"
                  >
                    ⏮️ पहिले
                  </button>
                  <button
                    type="button"
                    disabled={safeMemberPage <= 1}
                    onClick={() => setMemberPage(p => Math.max(1, p - 1))}
                    className="px-2.5 py-1 bg-white border border-amber-300 rounded font-bold text-[#4A1410] hover:bg-amber-50 disabled:opacity-40 cursor-pointer"
                  >
                    ⬅️ मागील पान
                  </button>
                  <span className="px-2.5 py-1 cbs-btn-primary text-white rounded font-bold font-mono">
                    पान {safeMemberPage} / {totalMemberPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeMemberPage >= totalMemberPages}
                    onClick={() => setMemberPage(p => Math.min(totalMemberPages, p + 1))}
                    className="px-2.5 py-1 bg-white border border-amber-300 rounded font-bold text-[#4A1410] hover:bg-amber-50 disabled:opacity-40 cursor-pointer"
                  >
                    पुढील पान ➡️
                  </button>
                  <button
                    type="button"
                    disabled={safeMemberPage >= totalMemberPages}
                    onClick={() => setMemberPage(totalMemberPages)}
                    className="px-2 py-1 bg-white border border-amber-300 rounded font-bold text-[#4A1410] hover:bg-amber-50 disabled:opacity-40 cursor-pointer"
                  >
                    शेवटचे ⏭️
                  </button>
                </div>
              )}
            </div>

          </div>
        </div>
      )}

      {/* SHARE CERTIFICATE PREVIEW MODAL */}
      {previewCertModal?.isOpen && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-3 bg-primary text-white flex justify-between items-center">
              <span className="font-bold text-sm">भाग दाखला प्रिव्ह्यू - {previewCertModal.memberName}</span>
              <button onClick={() => setPreviewCertModal(null)} className="text-white hover:text-red-200 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 flex-1 overflow-auto bg-slate-100 flex items-center justify-center">
              <ShareCertificatePreview 
                certificate={{
                  certificateId: 1,
                  certificateNo: previewCertModal.certNo || 'CERT-AUTO',
                  issueDate: new Date().toISOString(),
                  memberName: previewCertModal.memberName,
                  memberNo: String(previewCertModal.memberId),
                  fromShareNo: 1,
                  toShareNo: previewCertModal.shares || 10,
                  numberOfShares: previewCertModal.shares || 10,
                  faceValue: (previewCertModal.shares && previewCertModal.amount)
                    ? Math.round(previewCertModal.amount / previewCertModal.shares)
                    : (Number(shareConfig.faceValue) || 100),
                  totalAmount: previewCertModal.amount || ((previewCertModal.shares || 10) * (Number(shareConfig.faceValue) || 100)),
                  status: 'Active',
                  printCount: 1
                }}
                onClose={() => setPreviewCertModal(null)}
              />
            </div>
          </div>
        </div>
      )}

      {/* DECEASED CLAIM SETTLEMENT MODAL */}
      {isDeceasedModalOpen && (
        <DeceasedClaimSettlementModal
          isOpen={isDeceasedModalOpen}
          memberId={selectedDeceasedMemberId}
          onClose={() => setIsDeceasedModalOpen(false)}
          onSettled={() => {
            setIsDeceasedModalOpen(false);
            fetchMembers();
          }}
        />
      )}

      {/* 🌟 STATE-OF-THE-ART CBS MEMBER REGISTRATION & SHARE ALLOTMENT SUCCESS CONFIRMATION MODAL */}
      {newRegisteredMember && (
        <div className="fixed inset-0 bg-slate-950/75 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs animate-in fade-in duration-200 overflow-y-auto">
          <div className="bg-white rounded-lg shadow-2xl max-w-xl w-full overflow-hidden border border-slate-300 animate-in zoom-in-95 duration-200 my-8">
            
            {/* Header */}
            <div className="bg-gradient-to-r from-emerald-600 via-teal-700 to-emerald-800 text-white px-5 py-4 flex justify-between items-center shadow-xs">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-white/20 rounded-full backdrop-blur-xs shadow-inner">
                  <CheckCircle2 className="w-6 h-6 text-white" />
                </div>
                <div>
                  <h3 className="font-black text-base tracking-wide">सभासद नोंदणी अर्ज यशस्वी! (Registration Successful)</h3>
                  <p className="text-xs text-emerald-100 font-medium">नोंद प्रणालीमध्ये जतन झाली असून व्हाउचर मंजुरी रांगेत दाखल झाले आहे</p>
                </div>
              </div>
              <button
                onClick={() => setNewRegisteredMember(null)}
                className="text-white/80 hover:text-white cursor-pointer font-bold p-1 rounded hover:bg-white/10 transition-colors"
                title="बंद करा"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              
              {/* Branch & Multi-Branch Badge */}
              {newRegisteredMember.branchName && (
                <div className="flex items-center justify-between bg-slate-100 px-3 py-1.5 rounded text-xs border border-slate-200 text-slate-700">
                  <span className="font-bold flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-primary" />
                    <span>शाखा (Branch):</span>
                  </span>
                  <span className="font-black text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-300">
                    {newRegisteredMember.branchName}
                  </span>
                </div>
              )}

              {/* ⚠️ CBS Maker-Checker Pending Passing Callout Banner */}
              <div className="bg-gradient-to-r from-amber-50 to-amber-100/60 border-2 border-amber-300 rounded-md p-3.5 flex items-start gap-3 shadow-xs">
                <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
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
                    <strong className="text-primary font-black text-base font-mono">{newRegisteredMember.memberCode}</strong>
                  </div>
                  <div className="p-2.5">
                    <span className="text-[10px] text-slate-500 font-bold uppercase block">खातेदार CIF / ID</span>
                    <strong className="text-slate-800 font-bold font-mono">{newRegisteredMember.cifNo || `ID #${newRegisteredMember.memberId}`}</strong>
                  </div>
                </div>

                <div className="p-2.5 flex justify-between items-center">
                  <span className="text-slate-500 font-bold">सभासदाचे नाव (Member Name):</span>
                  <span className="font-black text-slate-900 text-xs">{newRegisteredMember.memberName}</span>
                </div>

                {newRegisteredMember.sharesCount && newRegisteredMember.sharesCount > 0 ? (
                  <>
                    <div className="p-2.5 flex justify-between items-center bg-white/70">
                      <span className="text-slate-500 font-bold">वाटप शेअर्स (Shares Allotted):</span>
                      <span className="font-black text-emerald-800">
                        {newRegisteredMember.sharesCount} शेअर्स (₹{newRegisteredMember.shareAmount?.toLocaleString('en-IN')})
                      </span>
                    </div>

                    <div className="grid grid-cols-2 divide-x divide-slate-200 bg-white/70">
                      <div className="p-2.5">
                        <span className="text-[10px] text-slate-500 font-bold uppercase block">शेअर्स नंबर श्रेणी (Share Numbers)</span>
                        <span className="font-mono font-bold text-slate-800">{newRegisteredMember.fromShareNo} ते {newRegisteredMember.toShareNo}</span>
                      </div>
                      <div className="p-2.5">
                        <span className="text-[10px] text-slate-500 font-bold uppercase block">भाग दाखला क्र. (Certificate No)</span>
                        <span className="font-mono font-bold text-primary">{newRegisteredMember.certNo}</span>
                      </div>
                    </div>
                  </>
                ) : null}

                {newRegisteredMember.voucherNo && (
                  <div className="p-2.5 bg-emerald-50/80 flex flex-wrap items-center justify-between gap-1 border-t border-emerald-200">
                    <div>
                      <span className="text-[10px] text-emerald-700 font-bold uppercase block">व्हाउचर क्रमांक (Voucher No)</span>
                      <span className="font-mono font-bold text-emerald-900 text-xs">{newRegisteredMember.voucherNo}</span>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-emerald-700 font-bold uppercase block">एकूण भरलेली रक्कम ({newRegisteredMember.paymentMode || 'Cash'})</span>
                      <strong className="text-emerald-900 text-sm font-black">
                        ₹{newRegisteredMember.feeAmount?.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </strong>
                    </div>
                  </div>
                )}
              </div>

            </div>

            {/* Actions Footer */}
            <div className="bg-slate-100 p-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              
              <div className="flex items-center gap-2">
                {newRegisteredMember.voucherId ? (
                  <button
                    type="button"
                    onClick={() => setPrintingVoucherId(newRegisteredMember.voucherId || null)}
                    className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded font-bold text-xs shadow-2xs flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Printer className="w-4 h-4 text-slate-600" />
                    <span>पावती प्रिंट (Print Voucher)</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => {
                    setNewRegisteredMember(null);
                    window.location.href = `/?tab=voucher-posting&filterDate=${cbsDate}`;
                  }}
                  className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded font-bold text-xs shadow-2xs flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>व्हाउचर पासिंगकडे जा</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNewRegisteredMember(null);
                    setIsListModalOpen(true);
                  }}
                  className="px-3 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded font-bold text-xs transition-colors cursor-pointer"
                >
                  यादी पहा
                </button>

                <button
                  type="button"
                  onClick={() => setNewRegisteredMember(null)}
                  className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded font-bold text-xs cursor-pointer shadow-xs transition-colors"
                >
                  नवीन अर्ज भरा (New Form)
                </button>
              </div>

            </div>

          </div>
        </div>
      )}

      {/* 🌟 VOUCHER PRINT MODAL */}
      {printingVoucherId && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-md max-w-4xl w-full max-h-[95vh] overflow-y-auto shadow-2xl border border-gray-300">
            <VoucherPrint 
              voucherId={printingVoucherId} 
              onBack={() => setPrintingVoucherId(null)} 
            />
          </div>
        </div>
      )}
    </div>
  );
}
