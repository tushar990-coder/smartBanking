import React, { useState, useEffect } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { getBusinessDateStr } from '../utils/businessDateUtils';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import { 
  Building2, 
  Calendar, 
  RefreshCw, 
  Save, 
  Lock, 
  FileSpreadsheet, 
  Printer, 
  CheckCircle2, 
  AlertCircle, 
  ShieldCheck, 
  TrendingUp, 
  Landmark, 
  Users, 
  Coins, 
  FileText, 
  Check, 
  HelpCircle,
  ExternalLink,
  ChevronRight,
  Info,
  Scale,
  Percent,
  SlidersHorizontal,
  CheckCircle,
  AlertTriangle,
  Eye,
  ArrowLeft,
  X
} from 'lucide-react';
import CbsDateInput from './common/CbsDateInput';
import CbsLoader from './common/CbsLoader';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  formatDateDmy,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface RegulatoryMisReportProps {
  onClose?: () => void;
}

interface SansthaInfo {
  sansthaName: string;
  registrationNo: string;
  registrationDate: string;
  address: string;
  contactNo: string;
  email: string;
}

const fmt = (n: number | null | undefined): string => {
  if (n === null || n === undefined || isNaN(n)) return '0.00';
  return Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const fmtInt = (n: number | null | undefined): string => {
  if (n === null || n === undefined || isNaN(n)) return '0';
  return Math.round(Number(n)).toLocaleString('en-IN');
};

const fmtDate = (dStr?: string | null): string => {
  if (!dStr || dStr === '-') return '-';
  const clean = String(dStr).trim().split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[0]}`;
  }
  return clean;
};

const DEFAULT_SLAB_LABELS: Record<string, string> = {
  slab1: 'रु. १,००,००० पर्यंत',
  slab2: 'रु. १,००,००१ ते २,००,०००',
  slab3: 'रु. २,००,००१ ते ३,००,०००',
  slab4: 'रु. ३,००,००१ ते ४,००,०००',
  slab5: 'रु. ४,००,००१ ते ५,००,०००',
  slab6: 'रु. ५,००,००० पेक्षा जास्त',
};

const normalizeCapitalDeposits = (raw: any): any => {
  if (!raw || typeof raw !== 'object') return raw;
  const rawSlabs = raw.slabs || raw.depositSlabs || {};
  const normalizedSlabs: Record<string, { label: string; count: number; amount: number }> = {};
  ['slab1', 'slab2', 'slab3', 'slab4', 'slab5', 'slab6'].forEach((key) => {
    const entry = rawSlabs?.[key] || {};
    normalizedSlabs[key] = {
      label: entry.label || DEFAULT_SLAB_LABELS[key],
      count: Number(entry.count || 0),
      amount: Number(entry.amount || 0),
    };
  });

  const rawDeps = raw.deposits || {};
  const rawDepTypes = raw.depositTypes || {};
  const fdAmount = Number(rawDeps.fdAmount ?? rawDepTypes.fixedDeposits ?? 0);
  const savingAmount = Number(rawDeps.savingAmount ?? rawDepTypes.savingsDeposits ?? 0);
  const currentAmount = Number(rawDeps.currentAmount ?? rawDepTypes.currentDeposits ?? 0);
  const pigmyAmount = Number(rawDeps.pigmyAmount ?? 0);
  const rdAmount = Number(rawDeps.rdAmount ?? 0);
  const totalDeposits = Number(
    rawDeps.totalDeposits ??
      rawDepTypes.totalDeposits ??
      fdAmount + savingAmount + currentAmount + pigmyAmount + rdAmount
  );

  const rawDepCat = raw.depositors || raw.depositorsCategory || {};
  const paidUpCapital = Number(raw.paidUpCapital ?? 0);
  const reserveFund = Number(raw.reserveFund ?? 0);
  const buildingFund = Number(raw.buildingFund ?? 0);
  const accumulatedLoss = Number(raw.accumulatedLoss ?? 0);
  const externalBorrowings = Number(raw.externalBorrowings ?? 0);
  const svanidhi = Number(
    raw.svanidhi ?? Math.max(0, paidUpCapital + reserveFund + buildingFund - accumulatedLoss)
  );
  const borrowingLimit = Number(raw.borrowingLimit ?? raw.borrowingLimit12x ?? svanidhi * 12);
  const actualLiability = Number(
    raw.actualLiability ?? raw.actualLiabilities ?? totalDeposits + externalBorrowings
  );

  return {
    ...raw,
    paidUpCapital,
    workingCapital: Number(raw.workingCapital ?? 0),
    reserveFund,
    buildingFund,
    bddrFund: Number(raw.bddrFund ?? 0),
    otherFunds: Number(raw.otherFunds ?? 0),
    deposits: {
      fdAmount,
      savingAmount,
      currentAmount,
      pigmyAmount,
      rdAmount,
      totalDeposits,
    },
    depositors: {
      regularDepositorsCount: Number(rawDepCat.regularDepositorsCount ?? rawDepCat.regularCount ?? 0),
      regularDepositorsAmount: Number(rawDepCat.regularDepositorsAmount ?? rawDepCat.regularAmount ?? 0),
      nominalDepositorsCount: Number(rawDepCat.nominalDepositorsCount ?? rawDepCat.nominalCount ?? 0),
      nominalDepositorsAmount: Number(rawDepCat.nominalDepositorsAmount ?? rawDepCat.nominalAmount ?? 0),
      totalDepositorsCount: Number(rawDepCat.totalDepositorsCount ?? rawDepCat.totalCount ?? 0),
      totalDepositorsAmount: Number(rawDepCat.totalDepositorsAmount ?? rawDepCat.totalAmount ?? 0),
    },
    slabs: normalizedSlabs,
    externalBorrowings,
    accumulatedLoss,
    svanidhi,
    borrowingLimit,
    actualLiability,
    isWithinBorrowingLimit:
      raw.isWithinBorrowingLimit !== undefined
        ? Boolean(raw.isWithinBorrowingLimit)
        : actualLiability <= borrowingLimit,
  };
};

const hasNonEmptyDepositSlabs = (capObj: any): boolean => {
  const s = capObj?.slabs || capObj?.depositSlabs;
  if (!s) return false;
  return ['slab1', 'slab2', 'slab3', 'slab4', 'slab5', 'slab6'].some(
    (k) => Number(s[k]?.count || 0) > 0 || Number(s[k]?.amount || 0) > 0
  );
};

const hasNonEmptyInstitutionInvestments = (invObj: any): boolean => {
  const inst = invObj?.institutions;
  if (!inst) return false;
  return (
    Number(inst.mscBank || 0) +
      Number(inst.dccBank || 0) +
      Number(inst.urbanBanks || 0) +
      Number(inst.nationalizedBanks || 0) +
      Number(inst.rrbBanks || 0) +
      Number(inst.privateBanks || 0) +
      Number(inst.otherInstitutions || 0) >
    0
  );
};

export default function RegulatoryMisReport({ onClose }: RegulatoryMisReportProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const effectiveBranch = getEffectiveBranchId(user, globalBranchId);

  const [viewMode, setViewMode] = useState<'pdf' | 'editor'>('pdf');
  const [pdfPreset, setPdfPreset] = useState<CbsPaperPreset>('a4-portrait');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('Regulatory_MIS.pdf');
  const [pdfError, setPdfError] = useState<string | null>(null);
  const pdfUrlRef = React.useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const [branches, setBranches] = useState<Array<{ branchID: number; branchCode?: string; branchName: string }>>([]);
  const [activeTab, setActiveTab] = useState<number>(1);
  const [financialYear, setFinancialYear] = useState<string>('2025-2026');
  const [asOnDate, setAsOnDate] = useState<string>(
    new Date().getFullYear() + '-03-31'
  );
  const [branchId, setBranchId] = useState<number>(
    !isHOUser && lockedBranchId
      ? lockedBranchId
      : (effectiveBranch && effectiveBranch !== 'all' ? Number(effectiveBranch) : 0)
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [reportId, setReportId] = useState<number | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState<boolean>(false);
  const [justSavedBanner, setJustSavedBanner] = useState<boolean>(false);
  const [paperSize, setPaperSize] = useState<'a4-portrait' | 'a4-landscape'>('a4-portrait');

  const [sansthaInfo, setSansthaInfo] = useState<SansthaInfo>({
    sansthaName: 'श्री गणेश नागरी सहकारी पतसंस्था मर्यादित',
    registrationNo: 'BHR/PNA/O-1234/2010',
    registrationDate: '2010-04-15',
    address: 'मुख्य रस्ता, तालुका व जिल्हा - पुणे',
    contactNo: '020-12345678',
    email: 'info@patsanstha.org'
  });

  // 1. General Info
  const [generalInfo, setGeneralInfo] = useState<any>({
    branchCount: 1,
    regularMembers: 0,
    nominalMembers: 0,
    totalMembers: 0,
    kycCount: 0,
    kycPercentage: 100,
    currentManagement: 'संचालक मंडळ',
    chairmanName: '',
    chairmanMobile: '',
    viceChairmanName: '',
    viceChairmanMobile: '',
    managerName: '',
    managerMobile: '',
    authorizedOfficerName: '',
    authorizedOfficerMobile: '',
    electionDate: '2023-06-15',
    auditYear: '2024-25',
    auditClass: 'A',
    officersCount: 2,
    staffCount: 5,
    totalManpower: 7,
    trainedDirectors: 5,
    trainedStaff: 4,
    trainedMembers: 120,
    modelByLawsAccepted: true,
    modelByLawsDate: '2020-04-01',
    isDailyTransactionsComputerized: true,
    isCbsFunctional: true,
    softwareVendorName: 'SmartBanking CBS',
    hasUcid: true
  });

  // 2. Capital & Deposits
  const [capitalDeposits, setCapitalDeposits] = useState<any>({
    paidUpCapital: 0,
    workingCapital: 0,
    reserveFund: 0,
    buildingFund: 0,
    bddrFund: 0,
    otherFunds: 0,
    deposits: {
      fdAmount: 0,
      savingAmount: 0,
      currentAmount: 0,
      pigmyAmount: 0,
      rdAmount: 0,
      totalDeposits: 0
    },
    depositors: {
      regularDepositorsCount: 0,
      regularDepositorsAmount: 0,
      nominalDepositorsCount: 0,
      nominalDepositorsAmount: 0,
      totalDepositorsCount: 0,
      totalDepositorsAmount: 0
    },
    slabs: {
      slab1: { label: 'रु. १,००,००० पर्यंत', count: 0, amount: 0 },
      slab2: { label: 'रु. १,००,००१ ते २,००,०००', count: 0, amount: 0 },
      slab3: { label: 'रु. २,००,००१ ते ३,००,०००', count: 0, amount: 0 },
      slab4: { label: 'रु. ३,००,००१ ते ४,००,०००', count: 0, amount: 0 },
      slab5: { label: 'रु. ४,००,००१ ते ५,००,०००', count: 0, amount: 0 },
      slab6: { label: 'रु. ५,००,००० पेक्षा जास्त', count: 0, amount: 0 }
    },
    externalBorrowings: 0,
    accumulatedLoss: 0,
    svanidhi: 0,
    borrowingLimit: 0,
    actualLiability: 0,
    isWithinBorrowingLimit: true
  });

  // 3. Loans & Recovery
  const [loansRecovery, setLoansRecovery] = useState<any>({
    regularBorrowersCount: 0,
    regularBorrowersAmount: 0,
    nominalBorrowersCount: 0,
    nominalBorrowersAmount: 0,
    totalLoansCount: 0,
    totalLoansAmount: 0,
    overdueAmount: 0,
    overduePercentage: 0,
    sec101: {
      eligibleCount: 0,
      eligibleAmount: 0,
      filedCount: 0,
      filedAmount: 0,
      obtainedCount: 0,
      obtainedAmount: 0
    },
    sec91: {
      eligibleCount: 0,
      eligibleAmount: 0,
      filedCount: 0,
      filedAmount: 0,
      obtainedCount: 0,
      obtainedAmount: 0
    },
    execution: {
      executedCount: 0,
      executedAmount: 0,
      pendingCount: 0,
      pendingAmount: 0
    },
    securedLoansAmount: 0,
    securedLoansPercentage: 0,
    unsecuredLoansAmount: 0,
    unsecuredLoansPercentage: 0
  });

  // 4. Investments
  const [investments, setInvestments] = useState<any>({
    cashInHand: 0,
    bankSavings: 0,
    shortTermDeposits: 0,
    bankOd: 0,
    bankCurrent: 0,
    reserveFundInvestments: 0,
    buildingFundInvestments: 0,
    institutions: {
      mscBank: 0,
      dccBank: 0,
      urbanBanks: 0,
      nationalizedBanks: 0,
      rrbBanks: 0,
      privateBanks: 0,
      otherInstitutions: 0,
      fixedAssets: 0
    }
  });

  // 5. Financial Ratios
  const [financialRatios, setFinancialRatios] = useState<any>({
    crr: 0,
    slr: 0,
    cdRatio: 0,
    crar: 0,
    establishmentCostPercent: 2.15,
    grossNpa: 0,
    netNpa: 0,
    npaProvisionRequired: 0,
    npaProvisionMade: 0,
    maxDepositRate: 9.5,
    securedLoanRate: 12.0,
    unsecuredLoanRate: 14.5,
    netProfitToWorkingCapital: 1.85,
    netProfit: 0,
    netLoss: 0
  });

  // 6. Contribution
  const [contribution, setContribution] = useState<any>({
    financialYear: '2025-26',
    crrValue: 0,
    isCrrEligible: true,
    slrValue: 0,
    isSlrEligible: true,
    auditHistory: [
      { year: '2024-25', isCompleted: true, certificateName: 'Audit_2024-25.pdf' },
      { year: '2023-24', isCompleted: true, certificateName: 'Audit_2023-24.pdf' },
      { year: '2022-23', isCompleted: true, certificateName: 'Audit_2022-23.pdf' }
    ],
    modelByLawsDate: '2020-04-01',
    isEligible: true,
    totalDepositsMarch31: 0,
    ratePerHundred: '१० पैसे प्रति १०० रुपये (०.१%)',
    contributionPayableAmount: 0,
    paymentStatus: 'प्रलंबित (Pending)',
    challanUtrNo: '',
    paymentDate: ''
  });

  // 7. Other Info
  const [other, setOther] = useState<any>({
    otherBusiness: 'काही नाही (केवळ पतसंस्था ठेवी व कर्जवाटप व्यवसाय)',
    tradingDetails: 'लागू नाही',
    unnecessaryProperty: 'काही नाही',
    propertyNature: '-',
    propertyAcquisitionYear: '-',
    isDeclared: false,
    declarationDate: getBusinessDateStr(user?.businessDate),
    signatoryName: '',
    signatoryDesignation: 'मुख्य कार्यकारी अधिकारी / व्यवस्थापक'
  });

  useEffect(() => {
    axios.get('/api/Branches')
      .then(res => setBranches(Array.isArray(res.data) ? res.data : []))
      .catch(() => setBranches([]));
  }, []);

  useEffect(() => {
    if (!isHOUser && lockedBranchId) {
      setBranchId(lockedBranchId);
    } else if (globalBranchId !== undefined && globalBranchId !== null && globalBranchId !== '') {
      setBranchId(globalBranchId === 'all' ? 0 : Number(globalBranchId) || 0);
    }
  }, [globalBranchId, isHOUser, lockedBranchId]);

  // Load Sanstha Details & Report Data when FY or Branch changes
  useEffect(() => {
    fetchSansthaDetails();
    const parts = String(financialYear).split('-');
    const endYr = parts.length === 2 && parts[1].trim().length === 4 ? parts[1].trim() : new Date().getFullYear().toString();
    const targetCutoff = `${endYr}-03-31`;
    setAsOnDate(targetCutoff);
    fetchAutoCompute(false, targetCutoff);
  }, [financialYear, branchId]);

  const fetchSansthaDetails = async () => {
    try {
      const res = await axios.get('/api/SansthaDetails');
      const raw = Array.isArray(res.data) ? res.data[0] : res.data;
      if (raw) {
        const addrParts = [
          raw.address,
          raw.village,
          raw.taluka ? `ता. ${raw.taluka}` : '',
          raw.district ? `जि. ${raw.district}` : '',
          raw.pinCode
        ].filter(Boolean);
        setSansthaInfo({
          sansthaName: raw.sansthaName || raw.name || 'पतसंस्था मर्यादित',
          registrationNo: raw.registrationNo || raw.regNo || '-',
          registrationDate: raw.registrationDate ? String(raw.registrationDate).substring(0, 10) : '',
          address: raw.address || addrParts.join(', ') || '',
          contactNo: raw.contactNo || raw.phone || '',
          email: raw.email || ''
        });
      }
    } catch {
      // Ignore fallback
    }
  };

  const fetchAutoCompute = async (forceFreshFromDb = false, explicitAsOnDate?: string) => {
    if (forceFreshFromDb && isLocked) {
      toast.error('सदर अहवाल लॉक केलेला असल्याने ऑटो-लोड करता येणार नाही.');
      return;
    }

    const effectiveAsOnDate = explicitAsOnDate || asOnDate;
    setLoading(true);
    try {
      // Check existing saved report only on initial load (not when user explicitly clicks Auto Fetch)
      if (!forceFreshFromDb) {
        try {
          const savedRes = await axios.get('/api/RegulatoryMis/SavedReport', {
            params: { financialYear, branchId }
          });
          if (savedRes.data) {
            const report = savedRes.data;
            setReportId(report.misReportID || report.MisReportID);
            setIsLocked(!!(report.isLocked || report.IsLocked));

            if (report.generalInfoJson || report.GeneralInfoJson) {
              const g = JSON.parse(report.generalInfoJson || report.GeneralInfoJson);
              setGeneralInfo((prev: any) => ({
                ...prev,
                ...g,
                kycCount: g.kycCount ?? g.kycCompletedMembers ?? prev.kycCount,
              }));
            }

            let parsedCap: any = null;
            if (report.capitalDepositsJson || report.CapitalDepositsJson) {
              parsedCap = normalizeCapitalDeposits(
                JSON.parse(report.capitalDepositsJson || report.CapitalDepositsJson)
              );
              setCapitalDeposits(parsedCap);
            }
            if (report.loansRecoveryJson || report.LoansRecoveryJson) {
              setLoansRecovery(JSON.parse(report.loansRecoveryJson || report.LoansRecoveryJson));
            }
            let parsedInv: any = null;
            if (report.investmentsJson || report.InvestmentsJson) {
              parsedInv = JSON.parse(report.investmentsJson || report.InvestmentsJson);
              setInvestments(parsedInv);
            }
            if (report.financialRatiosJson || report.FinancialRatiosJson) {
              setFinancialRatios(JSON.parse(report.financialRatiosJson || report.FinancialRatiosJson));
            }
            if (report.contributionJson || report.ContributionJson) {
              setContribution(JSON.parse(report.contributionJson || report.ContributionJson));
            }
            if (report.otherInfoJson || report.OtherInfoJson) {
              setOther(JSON.parse(report.otherInfoJson || report.OtherInfoJson));
            }

            // Backfill empty Deposit Slabs or unpopulated Institution Investments from live CBS database on older drafts
            const needsSlabBackfill = !hasNonEmptyDepositSlabs(parsedCap);
            const needsInvBackfill =
              !hasNonEmptyInstitutionInvestments(parsedInv) ||
              (Number(parsedInv?.bankSavings || 0) === 0 && Number(parsedInv?.bankCurrent || 0) === 0);

            if (needsSlabBackfill || needsInvBackfill) {
              try {
                const liveRes = await axios.get('/api/RegulatoryMis/AutoCompute', {
                  params: { asOnDate: effectiveAsOnDate, branchId }
                });
                if (needsSlabBackfill && liveRes.data?.capitalDeposits) {
                  const liveCap = normalizeCapitalDeposits(liveRes.data.capitalDeposits);
                  if (hasNonEmptyDepositSlabs(liveCap)) {
                    setCapitalDeposits((prev: any) => ({
                      ...prev,
                      slabs: liveCap.slabs,
                      depositors: liveCap.depositors,
                      deposits:
                        Number(prev?.deposits?.totalDeposits || 0) > 0
                          ? prev.deposits
                          : liveCap.deposits,
                    }));
                  }
                }
                if (needsInvBackfill && liveRes.data?.investments) {
                  setInvestments(liveRes.data.investments);
                  if (liveRes.data?.financialRatios?.slr !== undefined) {
                    setFinancialRatios((prev: any) => ({
                      ...prev,
                      slr: liveRes.data.financialRatios.slr,
                      crr: liveRes.data.financialRatios.crr ?? prev.crr,
                    }));
                  }
                }
              } catch {
                // Keep saved draft as-is if live backfill fails
              }
            }

            setLoading(false);
            return;
          }
        } catch {
          // No saved report found for this FY/branch — reset draft ID & lock and auto-compute fresh
          setReportId(null);
          setIsLocked(false);
        }
      }

      // Auto compute fresh from CBS database
      const res = await axios.get('/api/RegulatoryMis/AutoCompute', {
        params: { asOnDate: effectiveAsOnDate, branchId }
      });

      if (res.data) {
        if (res.data.generalInfo) {
          const g = res.data.generalInfo;
          setGeneralInfo((prev: any) => ({
            ...prev,
            ...g,
            kycCount: g.kycCount ?? g.kycCompletedMembers ?? 0,
            modelByLawsAccepted: g.modelByLawsAccepted ?? g.isModelByLawsAdopted ?? true,
            modelByLawsDate: g.modelByLawsDate ?? g.modelByLawsAdoptedDate ?? '2020-04-01',
            isDailyTransactionsComputerized: g.isDailyTransactionsComputerized ?? g.isComputerizedDaily ?? true,
            isCbsFunctional: g.isCbsFunctional ?? g.isCbsOperational ?? true,
            hasUcid: g.hasUcid ?? g.isUcidCompliant ?? true,
            softwareVendorName: g.softwareVendorName || prev.softwareVendorName || 'SmartBanking CBS',
          }));
        }
        if (res.data.capitalDeposits) {
          setCapitalDeposits(normalizeCapitalDeposits(res.data.capitalDeposits));
        }
        if (res.data.loansRecovery) {
          const lr = res.data.loansRecovery;
          setLoansRecovery((prev: any) => ({
            ...prev,
            ...lr,
            sec101: lr.sec101 || {
              eligibleCount: lr.section101?.eligibleCount ?? 0,
              eligibleAmount: lr.section101?.eligibleAmount ?? 0,
              filedCount: lr.section101?.submittedCount ?? 0,
              filedAmount: lr.section101?.submittedAmount ?? 0,
              obtainedCount: lr.section101?.obtainedCount ?? 0,
              obtainedAmount: lr.section101?.obtainedAmount ?? 0,
            },
            sec91: lr.sec91 || {
              eligibleCount: lr.section91?.eligibleCount ?? 0,
              eligibleAmount: lr.section91?.eligibleAmount ?? 0,
              filedCount: lr.section91?.submittedCount ?? 0,
              filedAmount: lr.section91?.submittedAmount ?? 0,
              obtainedCount: lr.section91?.obtainedCount ?? 0,
              obtainedAmount: lr.section91?.obtainedAmount ?? 0,
            },
          }));
        }
        if (res.data.investments) setInvestments(res.data.investments);
        if (res.data.financialRatios) setFinancialRatios(res.data.financialRatios);
        if (res.data.contribution) setContribution((prev: any) => ({ ...prev, ...res.data.contribution }));
        if (res.data.other) setOther((prev: any) => ({ ...prev, ...res.data.other }));

        if (forceFreshFromDb) {
          toast.success('डेटाबेसमधून सर्व ठेवी, स्लॅब वर्गीकरण व आकडेवारी यशस्वीरीत्या फेच झाली!');
        }
      }
    } catch (err: any) {
      console.error(err);
      toast.error('माहिती लोड करताना अडचण आली: ' + (err.response?.data?.message || err.message));
    } finally {
      setLoading(false);
    }
  };

  const handleSaveDraft = async () => {
    if (isLocked) {
      toast.error('सदर अहवाल लॉक केलेला असल्याने बदल सेव्ह करता येणार नाही.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        misReportID: reportId,
        financialYear,
        branchId,
        asOnDate,
        generalInfo,
        capitalDeposits,
        loansRecovery,
        investments,
        financialRatios,
        contribution,
        other,
        isLocked: false
      };

      const res = await axios.post('/api/RegulatoryMis/SaveReport', payload);
      if (res.data && (res.data.misReportId || res.data.misReportID)) {
        setReportId(res.data.misReportId || res.data.misReportID);
      }
      setJustSavedBanner(true);
      toast.success('अहवाल मसुदा यशस्वीरीत्या जतन (Save) झाला! आता प्रिंट प्रिव्ह्यू पाहता येईल.');
    } catch (err: any) {
      console.error(err);
      toast.error('जतन करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    } finally {
      setSaving(false);
    }
  };

  const handleLockReport = async () => {
    if (!reportId) {
      toast.error('कृपया अहवाल लॉक करण्यापूर्वी एकदा सेव्ह करा.');
      return;
    }
    if (!other.isDeclared) {
      toast.error('कृपया टॅब ७ मधील स्वयंघोषणा चेकबॉक्सवर खूण करा.');
      return;
    }
    if (!window.confirm('तुम्हाला खात्री आहे का? अहवाल लॉक केल्यानंतर पोर्टलवर सबमिशनसाठी अंतिम होईल व यात फेरबदल करता येणार नाहीत.')) {
      return;
    }

    try {
      await axios.post(`/api/RegulatoryMis/LockReport/${reportId}`);
      setIsLocked(true);
      toast.success('अहवाल अंतिम लॉक (Locked) झाला!');
    } catch (err: any) {
      toast.error('लॉक करताना त्रुटी: ' + (err.response?.data?.message || err.message));
    }
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    // Summary Sheet
    const summaryData = [
      ['महाराष्ट्र राज्य बिगर कृषी सहकारी पतसंस्था नियामक मंडळ, पुणे'],
      ['पोर्टल: https://www.patsansthaniyamakmandal.in | वार्षिक MIS अहवाल'],
      ['संस्थेचे नाव:', sansthaInfo.sansthaName],
      ['नोंदणी क्रमांक:', sansthaInfo.registrationNo, 'नोंदणी दिनांक:', sansthaInfo.registrationDate],
      ['आर्थिक वर्ष:', financialYear, 'अखेर दिनांक:', asOnDate],
      [''],
      ['विभाग क्रमांक', 'विभागाचे नाव (Section Name)', 'प्रमुख घटक', 'रक्कम / आकडेवारी'],
      ['विभाग १', 'सर्वसाधारण माहिती', 'एकूण सभासद संख्या', generalInfo.totalMembers],
      ['विभाग १', 'सर्वसाधारण माहिती', 'केवायसी पूर्ण प्रमाण (%)', `${generalInfo.kycPercentage}%`],
      ['विभाग १', 'सर्वसाधारण माहिती', 'मागील लेखापरीक्षण वर्ग', generalInfo.auditClass],
      ['विभाग २', 'भांडवल व ठेवी', 'वसूल भागभांडवल (रु.)', capitalDeposits.paidUpCapital],
      ['विभाग २', 'भांडवल व ठेवी', 'राखीव व इमारत निधी (रु.)', capitalDeposits.reserveFund + capitalDeposits.buildingFund],
      ['विभाग २', 'भांडवल व ठेवी', 'स्वनिधी (Owned Funds) (रु.)', capitalDeposits.svanidhi],
      ['विभाग २', 'भांडवल व ठेवी', '१२ पट कमाल उचल मर्यादा (रु.)', capitalDeposits.borrowingLimit],
      ['विभाग २', 'भांडवल व ठेवी', 'एकूण ठेवी (रु.)', capitalDeposits.deposits?.totalDeposits],
      ['विभाग ३', 'कर्ज व वसुली', 'एकूण येणे कर्ज बाकी (रु.)', loansRecovery.totalLoansAmount],
      ['विभाग ३', 'कर्ज व वसुली', 'एकूण थकबाकी (रु.)', loansRecovery.overdueAmount],
      ['विभाग ३', 'कर्ज व वसुली', 'थकबाकी प्रमाण (%)', `${loansRecovery.overduePercentage}%`],
      ['विभाग ४', 'गुंतवणूक', 'रोख शिल्लक (Cash in Hand) (रु.)', investments.cashInHand],
      ['विभाग ४', 'गुंतवणूक', 'बँक चालू/बचत खाती शिल्लक (रु.)', investments.bankSavings + investments.bankCurrent],
      ['विभाग ५', 'आर्थिक मापदंड', 'CRR रोख तरलता प्रमाण (%)', `${financialRatios.crr}%`],
      ['विभाग ५', 'आर्थिक मापदंड', 'SLR वैधानिक तरलता प्रमाण (%)', `${financialRatios.slr}%`],
      ['विभाग ५', 'आर्थिक मापदंड', 'CD Ratio कर्ज-ठेव प्रमाण (%)', `${financialRatios.cdRatio}%`],
      ['विभाग ५', 'आर्थिक मापदंड', 'CRAR भांडवल पर्याप्तता (%)', `${financialRatios.crar}%`],
      ['विभाग ६', 'अंशदान योजना', '३१ मार्च अखेर एकूण ठेवी (रु.)', contribution.totalDepositsMarch31],
      ['विभाग ६', 'अंशदान योजना', 'अंशदान दर', '१० पैसे प्रति १०० रुपये (०.१%)'],
      ['विभाग ६', 'अंशदान योजना', 'देय अंशदान रक्कम (रु.)', contribution.contributionPayableAmount],
      ['विभाग ६', 'अंशदान योजना', 'अंशदान पात्रता स्थिती', contribution.isEligible ? 'पात्र (Eligible)' : 'अपात्र (Ineligible)']
    ];

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(wb, wsSummary, 'MIS_Summary');

    // Deposit Slabs Sheet
    const slabsData = [
      ['ठेवींचे आकारमान स्लॅब वर्गीकरण (Deposit Slabs Classification)'],
      ['स्लॅब तपशील', 'खातेदार संख्या', 'एकूण ठेव रक्कम (रु.)'],
      [capitalDeposits.slabs?.slab1?.label || 'रु. १,००,००० पर्यंत', capitalDeposits.slabs?.slab1?.count || 0, capitalDeposits.slabs?.slab1?.amount || 0],
      [capitalDeposits.slabs?.slab2?.label || 'रु. १,००,००१ ते २,००,०००', capitalDeposits.slabs?.slab2?.count || 0, capitalDeposits.slabs?.slab2?.amount || 0],
      [capitalDeposits.slabs?.slab3?.label || 'रु. २,००,००१ ते ३,००,०००', capitalDeposits.slabs?.slab3?.count || 0, capitalDeposits.slabs?.slab3?.amount || 0],
      [capitalDeposits.slabs?.slab4?.label || 'रु. ३,००,००१ ते ४,००,०००', capitalDeposits.slabs?.slab4?.count || 0, capitalDeposits.slabs?.slab4?.amount || 0],
      [capitalDeposits.slabs?.slab5?.label || 'रु. ४,००,००१ ते ५,००,०००', capitalDeposits.slabs?.slab5?.count || 0, capitalDeposits.slabs?.slab5?.amount || 0],
      [capitalDeposits.slabs?.slab6?.label || 'रु. ५,००,००० पेक्षा जास्त', capitalDeposits.slabs?.slab6?.count || 0, capitalDeposits.slabs?.slab6?.amount || 0]
    ];
    const wsSlabs = XLSX.utils.aoa_to_sheet(slabsData);
    XLSX.utils.book_append_sheet(wb, wsSlabs, 'Deposit_Slabs');

    XLSX.writeFile(wb, `Regulatory_MIS_Report_${financialYear}_patsanstha.xlsx`);
    toast.success('पोर्टल एंट्रीसाठी एक्सेल फाइल यशस्वीरीत्या डाऊनलोड झाली!');
  };

  const handleOpenPreview = () => {
    setViewMode('pdf');
  };

  const handleDirectBrowserPrint = () => {
    window.print();
  };

  // Live auto calculation helpers when user edits numbers
  const recalcCapitalDeposits = (field: string, val: number) => {
    const next = { ...capitalDeposits, [field]: val };
    const svanidhi = (next.paidUpCapital || 0) + (next.reserveFund || 0) + (next.buildingFund || 0) - (next.accumulatedLoss || 0);
    const limit = svanidhi * 12;
    const liability = (next.deposits?.totalDeposits || 0) + (next.externalBorrowings || 0);
    next.svanidhi = Math.max(0, svanidhi);
    next.borrowingLimit = Math.max(0, limit);
    next.actualLiability = liability;
    next.isWithinBorrowingLimit = liability <= limit;
    setCapitalDeposits(next);
  };

  const recalcDeposits = (field: string, val: number) => {
    const nextDeposits = { ...capitalDeposits.deposits, [field]: val };
    const total = (nextDeposits.fdAmount || 0) + (nextDeposits.savingAmount || 0) + (nextDeposits.currentAmount || 0) + (nextDeposits.pigmyAmount || 0) + (nextDeposits.rdAmount || 0);
    nextDeposits.totalDeposits = total;
    
    const nextCap = { ...capitalDeposits, deposits: nextDeposits };
    const liability = total + (nextCap.externalBorrowings || 0);
    nextCap.actualLiability = liability;
    nextCap.isWithinBorrowingLimit = liability <= nextCap.borrowingLimit;
    setCapitalDeposits(nextCap);

    // Also update contribution deposit amount and payable 0.1%
    const contrib = { ...contribution };
    contrib.totalDepositsMarch31 = total;
    contrib.contributionPayableAmount = Math.round(total * 0.001);
    setContribution(contrib);
  };

  const recalcLoans = (field: string, val: number) => {
    const next = { ...loansRecovery, [field]: val };
    const total = (next.regularBorrowersAmount || 0) + (next.nominalBorrowersAmount || 0);
    next.totalLoansAmount = total;
    const overdue = next.overdueAmount || 0;
    next.overduePercentage = total > 0 ? Number(((overdue * 100) / total).toFixed(2)) : 0;
    setLoansRecovery(next);
  };

  const selectedBranchLabel =
    branchId === 0
      ? 'सर्व शाखा एकत्रित (Consolidated)'
      : branches.find((b) => Number(b.branchID) === Number(branchId))?.branchName ||
        user?.branchName ||
        'मुख्य शाखा';

  const totalSlabDepositors = [
    'slab1',
    'slab2',
    'slab3',
    'slab4',
    'slab5',
    'slab6',
  ].reduce((sum, key) => sum + Number(capitalDeposits.slabs?.[key]?.count || 0), 0);

  const totalSlabDepositAmount = [
    'slab1',
    'slab2',
    'slab3',
    'slab4',
    'slab5',
    'slab6',
  ].reduce((sum, key) => sum + Number(capitalDeposits.slabs?.[key]?.amount || 0), 0);

  const totalLiquidCashAndBank =
    Number(investments.cashInHand || 0) +
    Number(investments.bankSavings || 0) +
    Number(investments.bankCurrent || 0);

  const totalInstitutionInvestments =
    Number(investments.institutions?.mscBank || 0) +
    Number(investments.institutions?.dccBank || 0) +
    Number(investments.institutions?.urbanBanks || 0) +
    Number(investments.institutions?.nationalizedBanks || 0) +
    Number(investments.institutions?.privateBanks || 0) +
    Number(investments.institutions?.rrbBanks || 0) +
    Number(investments.institutions?.otherInstitutions || 0);

  useEffect(() => {
    if (viewMode !== 'pdf') return;
    let active = true;
    const renderPdf = async () => {
      setLoading(true);
      setPdfError(null);
      try {
        const { format, orientation } = parsePaperPreset(pdfPreset);
        const sections = [
          {
            sectionTitle: '१. संस्थेची सर्वसाधारण व व्यवस्थापन माहिती (General Info)',
            rows: [
              { label: 'एकूण शाखा संख्या', value: fmtInt(generalInfo.branchCount) },
              { label: 'एकूण सभासद संख्या', value: fmtInt(generalInfo.totalMembers) },
              { label: 'नियमित सभासद', value: fmtInt(generalInfo.regularMembers) },
              { label: 'नाममात्र सभासद', value: fmtInt(generalInfo.nominalMembers) },
              { label: 'KYC पूर्ण संख्या / %', value: `${fmtInt(generalInfo.kycCount)} (${Number(generalInfo.kycPercentage || 0).toFixed(1)}%)` },
              { label: 'ऑडिट वर्ग / वर्ष', value: `${generalInfo.auditClass || '-'} (${generalInfo.auditYear || '-'})` },
              { label: 'अध्यक्ष', value: generalInfo.chairmanName || '-' },
              { label: 'व्यवस्थापक / सचिव', value: generalInfo.managerName || '-' },
              { label: 'अधिकारी / कर्मचारी', value: `${fmtInt(generalInfo.officersCount)} / ${fmtInt(generalInfo.staffCount)}` },
              { label: 'CBS कार्यरत स्थिती', value: generalInfo.isCbsFunctional ? 'होय' : 'नाही' }
            ],
            tableHeaders: [],
            tableRows: []
          },
          {
            sectionTitle: '२. भागभांडवल, निधी व ठेवी (Capital, Funds & Deposits)',
            rows: [
              { label: 'वसूल भागभांडवल', value: `₹ ${fmt(capitalDeposits.paidUpCapital)}` },
              { label: 'खेळते भांडवल', value: `₹ ${fmt(capitalDeposits.workingCapital)}` },
              { label: 'राखीव निधी', value: `₹ ${fmt(capitalDeposits.reserveFund)}` },
              { label: 'इमारत निधी', value: `₹ ${fmt(capitalDeposits.buildingFund)}` },
              { label: 'स्वनिधी (Svanidhi)', value: `₹ ${fmt(capitalDeposits.svanidhi)}` },
              { label: 'कमाल उचल मर्यादा (१२ पट)', value: `₹ ${fmt(capitalDeposits.borrowingLimit)}` },
              { label: 'एकूण ठेवी', value: `₹ ${fmt(capitalDeposits.deposits?.totalDeposits)}` },
              { label: 'प्रत्यक्ष बाह्य देणी', value: `₹ ${fmt(capitalDeposits.actualLiability)}` }
            ],
            tableHeaders: ['ठेव स्लॅब तपशील', 'खातेदार संख्या', 'एकूण ठेव रक्कम (₹)'],
            tableRows: ['slab1', 'slab2', 'slab3', 'slab4', 'slab5', 'slab6'].map((k) => [
              capitalDeposits.slabs?.[k]?.label || DEFAULT_SLAB_LABELS[k],
              fmtInt(capitalDeposits.slabs?.[k]?.count),
              `₹ ${fmt(capitalDeposits.slabs?.[k]?.amount)}`
            ])
          },
          {
            sectionTitle: '३. कर्जवाटप, थकबाकी व कलम १०१ / ९१ वसुली',
            rows: [
              { label: 'एकूण कर्ज खाती', value: fmtInt(loansRecovery.totalLoansCount) },
              { label: 'एकूण कर्ज शिल्लक', value: `₹ ${fmt(loansRecovery.totalLoansAmount)}` },
              { label: 'थकीत कर्ज रक्कम', value: `₹ ${fmt(loansRecovery.overdueAmount)}` },
              { label: 'थकबाकी प्रमाण (%)', value: `${Number(loansRecovery.overduePercentage || 0).toFixed(2)} %` },
              { label: 'सुरक्षित कर्जे', value: `₹ ${fmt(loansRecovery.securedLoansAmount)}` },
              { label: 'विनातारण कर्जे', value: `₹ ${fmt(loansRecovery.unsecuredLoansAmount)}` }
            ],
            tableHeaders: ['वसुली कलम', 'पात्र (संख्या / ₹)', 'दाखल (संख्या / ₹)', 'प्राप्त (संख्या / ₹)'],
            tableRows: [
              [
                'कलम १०१ वसुली',
                `${fmtInt(loansRecovery.sec101?.eligibleCount)} / ₹${fmt(loansRecovery.sec101?.eligibleAmount)}`,
                `${fmtInt(loansRecovery.sec101?.filedCount)} / ₹${fmt(loansRecovery.sec101?.filedAmount)}`,
                `${fmtInt(loansRecovery.sec101?.obtainedCount)} / ₹${fmt(loansRecovery.sec101?.obtainedAmount)}`
              ],
              [
                'कलम ९१ लवाद',
                `${fmtInt(loansRecovery.sec91?.eligibleCount)} / ₹${fmt(loansRecovery.sec91?.eligibleAmount)}`,
                `${fmtInt(loansRecovery.sec91?.filedCount)} / ₹${fmt(loansRecovery.sec91?.filedAmount)}`,
                `${fmtInt(loansRecovery.sec91?.obtainedCount)} / ₹${fmt(loansRecovery.sec91?.obtainedAmount)}`
              ]
            ]
          },
          {
            sectionTitle: '४. रोख, बँक व संस्थेची गुंतवणूक (Investments)',
            rows: [
              { label: 'हातातील रोख शिल्लक', value: `₹ ${fmt(investments.cashInHand)}` },
              { label: 'बँक बचत व चालू शिल्लक', value: `₹ ${fmt(Number(investments.bankSavings || 0) + Number(investments.bankCurrent || 0))}` },
              { label: 'अल्पमुदत ठेवी', value: `₹ ${fmt(investments.shortTermDeposits)}` },
              { label: 'एकूण संस्था गुंतवणूक', value: `₹ ${fmt(totalInstitutionInvestments)}` },
              { label: 'राज्य / जिल्हा मध्यवर्ती बँक', value: `₹ ${fmt(Number(investments.institutions?.mscBank || 0) + Number(investments.institutions?.dccBank || 0))}` },
              { label: 'राष्ट्रीयीकृत / इतर बँका', value: `₹ ${fmt(Number(investments.institutions?.nationalizedBanks || 0) + Number(investments.institutions?.urbanBanks || 0) + Number(investments.institutions?.privateBanks || 0))}` }
            ],
            tableHeaders: [],
            tableRows: []
          },
          {
            sectionTitle: '५. आर्थिक गुणोत्तरे व एनपीए (Financial Ratios & NPA)',
            rows: [
              { label: 'CRR प्रमाण (%)', value: `${Number(financialRatios.crr || 0).toFixed(2)} %` },
              { label: 'SLR प्रमाण (%)', value: `${Number(financialRatios.slr || 0).toFixed(2)} %` },
              { label: 'CD प्रमाण (%)', value: `${Number(financialRatios.cdRatio || 0).toFixed(2)} %` },
              { label: 'CRAR प्रमाण (%)', value: `${Number(financialRatios.crar || 0).toFixed(2)} %` },
              { label: 'ढोबळ NPA (%)', value: `${Number(financialRatios.grossNpa || 0).toFixed(2)} %` },
              { label: 'निव्वळ NPA (%)', value: `${Number(financialRatios.netNpa || 0).toFixed(2)} %` },
              { label: 'NPA आवश्यक तरतूद', value: `₹ ${fmt(financialRatios.npaProvisionRequired)}` },
              { label: 'NPA केलेली तरतूद', value: `₹ ${fmt(financialRatios.npaProvisionMade)}` },
              { label: 'निव्वळ नफा', value: `₹ ${fmt(financialRatios.netProfit)}` },
              { label: 'निव्वळ तोटा', value: `₹ ${fmt(financialRatios.netLoss)}` }
            ],
            tableHeaders: [],
            tableRows: []
          },
          {
            sectionTitle: '६. नियामक मंडळ अंशदान पात्रता (Contribution)',
            rows: [
              { label: '३१ मार्च अखेर ठेवी', value: `₹ ${fmt(contribution.totalDepositsMarch31)}` },
              { label: 'अंशदान दर', value: contribution.ratePerHundred || '-' },
              { label: 'देय अंशदान रक्कम', value: `₹ ${fmt(contribution.contributionPayableAmount)}` },
              { label: 'भरणा स्थिती', value: contribution.paymentStatus || '-' },
              { label: 'पात्रता स्थिती', value: contribution.isEligible ? 'पात्र' : 'अपात्र' },
              { label: 'चलन / UTR क्र.', value: contribution.challanUtrNo || '-' }
            ],
            tableHeaders: [],
            tableRows: []
          },
          {
            sectionTitle: '७. इतर वैधानिक माहिती (Other Statutory Info)',
            rows: [
              { label: 'इतर व्यवसाय', value: other.otherBusiness || '-' },
              { label: 'व्यापारी तपशील', value: other.tradingDetails || '-' },
              { label: 'अनावश्यक मालमत्ता', value: other.unnecessaryProperty || '-' },
              { label: 'घोषणा दिनांक', value: fmtDate(other.declarationDate) }
            ],
            tableHeaders: [],
            tableRows: []
          }
        ];

        const payload = {
          sansthaName: sansthaInfo.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: sansthaInfo.address || '',
          regNo: sansthaInfo.registrationNo || '-',
          regDate: sansthaInfo.registrationDate ? formatDateDmy(sansthaInfo.registrationDate) : '-',
          branchName: selectedBranchLabel,
          financialYear,
          asOnDate,
          isLocked,
          sections,
          declarationText: 'आम्ही प्रमाणित करतो की वरील सर्व माहिती संस्थेच्या मूळ हिशोबपुस्तकांनुसार आणि लेखापरीक्षित कागदपत्रांनुसार सत्य व अचूक आहे.',
          signatoryName: other.signatoryName || generalInfo.managerName || '-',
          signatoryDesignation: other.signatoryDesignation || 'मुख्य कार्यकारी अधिकारी / व्यवस्थापक',
          declarationDate: other.declarationDate || asOnDate,
          format,
          orientation
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/RegulatoryMis', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        setPdfFilename(`Regulatory_MIS_${format}_${orientTag}_${asOnDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setPdfError(err.message);
          toast.error(err.message);
        } else {
          setPdfError(err?.message || 'वैधानिक एम.आय.एस. PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    renderPdf();
    return () => { active = false; };
  }, [viewMode, pdfPreset, financialYear, asOnDate, branchId, isLocked, generalInfo, capitalDeposits, loansRecovery, investments, financialRatios, contribution, other, sansthaInfo]);

  if (viewMode === 'pdf') {
    const pdfToolbar = (
      <>
        <select
          value={financialYear}
          onChange={(e) => setFinancialYear(e.target.value)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-24 shrink-0"
        >
          <option value="2026-2027">2026-2027</option>
          <option value="2025-2026">2025-2026</option>
          <option value="2024-2025">2024-2025</option>
          <option value="2023-2024">2023-2024</option>
        </select>

        <select
          value={String(branchId)}
          disabled={!isHOUser}
          onChange={(e) => setBranchId(Number(e.target.value) || 0)}
          className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 disabled:bg-slate-100 disabled:text-slate-600 shrink-0"
        >
          {isHOUser && <option value="0">सर्व शाखा</option>}
          {(isHOUser || !lockedBranchId ? branches : branches.filter((b) => Number(b.branchID) === Number(lockedBranchId))).map((b) => (
            <option key={b.branchID} value={String(b.branchID)}>
              {b.branchName}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
          <CbsDateInput
            maxToday
            value={asOnDate}
            onChange={(e) => setAsOnDate(e.target.value)}
            className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[92px]"
          />
        </div>

        <select
          value={pdfPreset}
          onChange={(e) => setPdfPreset(e.target.value as CbsPaperPreset)}
          className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
        >
          <option value="a4-portrait">A4 पोर्ट्रेट</option>
          <option value="legal-portrait">Legal पोर्ट्रेट</option>
          <option value="a4-landscape">A4 लँडस्केप</option>
          <option value="legal-landscape">Legal लँडस्केप</option>
        </select>
      </>
    );

    return (
      <CbsQuestPdfReportViewer
        title="वैधानिक एम.आय.एस. (MIS)"
        pdfUrl={pdfUrl}
        filename={pdfFilename}
        loading={loading}
        loadingText="वैधानिक एम.आय.एस. QuestPDF तयार होत आहे..."
        error={pdfError}
        onView={() => fetchAutoCompute(false, asOnDate)}
        onExportExcel={handleExportExcel}
        hasData={true}
        onClose={onClose}
        toolbarControls={pdfToolbar}
        extraRightControls={
          <button
            type="button"
            onClick={() => setViewMode('editor')}
            className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/40 text-[11px] font-semibold cursor-pointer shrink-0"
          >
            संपादन / सेव्ह (७ विभाग)
          </button>
        }
      />
    );
  }

  return (
    <div className="relative p-2 sm:p-3 max-w-7xl mx-auto min-h-screen flex flex-col bg-slate-50 text-[11px] font-sans print:p-0 print:bg-white text-gray-800">
      <div className="mb-2 flex justify-end no-print">
        <button
          type="button"
          onClick={() => setViewMode('pdf')}
          className="px-3 py-1 rounded bg-primary text-white text-xs font-bold cursor-pointer"
        >
          ← PDF अहवाल पहा
        </button>
      </div>
      {loading && <CbsLoader variant="overlay" />}
      {/* Print Specific CSS */}
      <style>
        {`
          @media print {
            @page {
              size: ${paperSize === 'a4-landscape' ? 'A4 landscape' : 'A4 portrait'};
              margin: 8mm 10mm;
            }
            body * {
              visibility: hidden;
            }
            .print-area, .print-area * {
              visibility: visible;
            }
            .print-area {
              position: absolute !important;
              left: 0 !important;
              top: 0 !important;
              width: 100% !important;
              max-width: 100% !important;
              padding: 0 !important;
              margin: 0 auto !important;
              box-shadow: none !important;
              border: none !important;
              background: white !important;
              overflow: visible !important;
              display: block !important;
            }
            .no-print {
              display: none !important;
            }
            table {
              page-break-inside: auto !important;
              break-inside: auto !important;
            }
            tr {
              page-break-inside: avoid !important;
              break-inside: avoid !important;
            }
            thead {
              display: table-header-group !important;
            }
            .mis-print-section {
              page-break-inside: avoid;
              break-inside: avoid;
            }
          }
        `}
      </style>

      {/* Top Sleek CBS Header Banner */}
      <div className="bg-white px-3.5 py-2.5 rounded-sm shadow-xs border border-slate-300 border-b-2 border-primary mb-3 flex flex-wrap justify-between items-center gap-2 no-print">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-sm bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-2xs shrink-0">
            <Building2 size={18} className="stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-gray-900 tracking-tight flex items-center gap-2">
              <span>महाराष्ट्र राज्य पतसंस्था नियामक मंडळ, पुणे — वार्षिक MIS अहवाल</span>
              <span className="text-[10px] bg-primary/10 text-primary font-bold px-2 py-0.5 rounded-sm border border-primary/20 font-mono">
                {financialYear}
              </span>
              {isLocked && (
                <span className="text-[10px] bg-rose-50 text-rose-700 font-bold px-2 py-0.5 rounded-sm border border-rose-300 flex items-center gap-1">
                  <Lock className="w-3 h-3" /> अंतिम लॉक (Locked)
                </span>
              )}
            </h1>
            <p className="text-[11px] text-gray-500 font-medium flex items-center gap-1.5 mt-0.5">
              <span>सहकार आयुक्त व निबंधक, सहकारी संस्था, महाराष्ट्र राज्य मार्गदर्शक नमुन्यांनुसार ७ अधिकृत टॅब्स</span>
              <span className="inline-block w-1 h-1 rounded-full bg-slate-400"></span>
              <a 
                href="https://www.patsansthaniyamakmandal.in" 
                target="_blank" 
                rel="noreferrer"
                className="text-primary hover:underline flex items-center gap-0.5 font-bold"
              >
                patsansthaniyamakmandal.in <ExternalLink className="w-3 h-3" />
              </a>
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fetchAutoCompute(true)}
            disabled={loading || isLocked}
            className="px-3 py-1 bg-primary hover:opacity-90 text-white font-bold rounded-sm text-[11px] flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50 h-[30px]"
            title="सिस्टीममधील सर्व मॉड्यूल्स स्कॅन करून डेटा आपोआप भरा"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'कॅल्क्युलेट होत आहे...' : 'ऑटो-लोड (Auto Fetch)'}</span>
          </button>

          <button
            onClick={handleSaveDraft}
            disabled={saving || isLocked}
            className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-sm text-[11px] flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50 h-[30px]"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'जतन होत आहे...' : 'मसुदा सेव्ह (Save)'}</span>
          </button>

          <button
            onClick={handleExportExcel}
            className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer h-[30px]"
            title="पोर्टलवर कॉपी/पेस्ट करण्यासाठी सुलभ एक्सेल"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>एक्सेल (XLSX)</span>
          </button>

          <button
            type="button"
            onClick={() => (isPreviewOpen ? setIsPreviewOpen(false) : handleOpenPreview())}
            className={`px-2.5 py-1 text-white border text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer h-[30px] ${
              isPreviewOpen
                ? 'bg-primary border-primary hover:opacity-90'
                : 'bg-slate-800 hover:bg-slate-900 border-slate-700'
            }`}
            title="थेट प्रिंट न पाठवता आधी स्क्रीनवर संपूर्ण अहवालाचा प्रिंट प्रिव्ह्यू पहा"
          >
            {isPreviewOpen ? <ArrowLeft className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{isPreviewOpen ? 'फॉर्म संपादनाकडे जा' : 'प्रिंट प्रिव्ह्यू पहा'}</span>
          </button>

          <button
            onClick={handleLockReport}
            disabled={isLocked}
            className={`px-2.5 py-1 text-white text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer h-[30px] disabled:opacity-50 ${
              isLocked 
                ? 'bg-slate-400 cursor-not-allowed' 
                : 'bg-rose-700 hover:bg-rose-800'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{isLocked ? 'अहवाल लॉक आहे' : 'फायनल लॉक'}</span>
          </button>
        </div>
      </div>

      {/* CBS Filter & Parameters Bar (Screen Only) */}
      <div className="bg-white px-3.5 py-2 rounded-sm border border-slate-300 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-[11px] mb-3 no-print">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-primary" />
            <label className="font-bold text-gray-700">आर्थिक वर्ष:</label>
            <select 
              value={financialYear} 
              onChange={(e) => setFinancialYear(e.target.value)}
              className="px-2.5 py-1 border border-primary/30 rounded-sm focus:ring-1 focus:ring-primary focus:border-primary font-bold text-primary bg-primary/5 h-[30px]"
            >
              <option value="2025-2026">२०२५ - २०२६</option>
              <option value="2024-2025">२०२४ - २०२५</option>
              <option value="2026-2027">२०२६ - २०२७</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label className="font-bold text-gray-700">अखेर दिनांक:</label>
            <CbsDateInput 
              maxToday
              value={asOnDate} 
              onChange={(e) => setAsOnDate(e.target.value)}
              className="px-2.5 py-1 border border-gray-300 rounded-sm focus:ring-1 focus:ring-primary focus:border-primary font-medium text-gray-800 bg-white h-[30px]"
            />
          </div>

          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-primary" />
            <label className="font-bold text-gray-700">शाखा:</label>
            <select
              value={branchId}
              onChange={(e) => setBranchId(Number(e.target.value))}
              disabled={!isHOUser && !!lockedBranchId}
              className="px-2.5 py-1 border border-gray-300 rounded-sm focus:ring-1 focus:ring-primary focus:border-primary font-bold text-gray-800 bg-white h-[30px] disabled:bg-slate-100 disabled:cursor-not-allowed"
            >
              {isHOUser && <option value={0}>सर्व शाखा (Consolidated)</option>}
              {(isHOUser || !lockedBranchId
                ? branches
                : branches.filter(b => Number(b.branchID) === Number(lockedBranchId))
              ).map(b => (
                <option key={b.branchID} value={b.branchID}>
                  {b.branchCode ? `${b.branchCode} - ` : ''}{b.branchName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="text-[10.5px] text-gray-600 font-medium">
          संस्था: <strong className="text-gray-900">{sansthaInfo.sansthaName}</strong> | नोंदणी: <strong className="text-primary font-mono">{sansthaInfo.registrationNo}</strong>
        </div>
      </div>

      {/* Saved Confirmation + Instant Print Preview Banner */}
      {justSavedBanner && !isPreviewOpen && (
        <div className="mb-3 bg-emerald-50 border border-emerald-300 text-emerald-900 px-3.5 py-2 rounded-sm text-[11px] flex flex-wrap items-center justify-between gap-2 shadow-2xs no-print">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              अहवाल मसुदा यशस्वीरीत्या जतन (Save) झाला आहे. आपण आता संपूर्ण ७ विभागांचा एकत्रित अहवाल स्क्रीनवर पाहू शकता.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleOpenPreview}
              className="px-3 py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-sm text-[11px] flex items-center gap-1.5 shadow-2xs cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>प्रिंट प्रिव्ह्यू पहा (View Report)</span>
            </button>
            <button
              type="button"
              onClick={() => setJustSavedBanner(false)}
              className="p-1 text-emerald-700 hover:bg-emerald-100 rounded-sm cursor-pointer"
              title="बंद करा"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Lock Warning Banner */}
      {isLocked && !isPreviewOpen && (
        <div className="mb-3 bg-rose-50 border border-rose-300 text-rose-800 px-3 py-2 rounded-sm text-[11px] flex items-center gap-2 shadow-2xs no-print font-medium">
          <Lock className="w-4 h-4 text-rose-700 shrink-0" />
          <span>
            <strong>सूचना:</strong> हा अहवाल फायनल लॉक (Final Locked) झालेला आहे. यात आता कोणतेही फेरबदल करता येणार नाहीत.
          </span>
        </div>
      )}

      {/* 7 Tabs Horizontal CBS Segmented Switcher (Screen Only) */}
      {!isPreviewOpen && (
      <div className="bg-slate-100 p-0.5 rounded-sm border border-slate-300 flex overflow-x-auto items-center gap-1 text-[11px] font-semibold mb-3 no-print">
        {[
          { id: 1, name: '१. सर्वसाधारण माहिती', sub: 'शाखा, सभासद, केवायसी' },
          { id: 2, name: '२. भांडवल व ठेवी', sub: 'स्वनिधी, १२ पट, स्लॅब्स' },
          { id: 3, name: '३. कर्ज व वसुली', sub: 'बाकी, थकबाकी, कलम १०१/९१' },
          { id: 4, name: '४. गुंतवणूक', sub: 'रोख, बँक शिल्लक, संस्था' },
          { id: 5, name: '५. आर्थिक मापदंड', sub: 'CRR, SLR, CD, CRAR, NPA%' },
          { id: 6, name: '६. अंशदान योजना', sub: 'पात्रता व ०.१% भरणा' },
          { id: 7, name: '७. इतर व स्वयंघोषणा', sub: 'व्यवसाय व अंतिम घोषणा' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 rounded-sm shrink-0 flex items-center gap-1.5 transition-all cursor-pointer ${
              activeTab === tab.id
                ? 'bg-white text-primary shadow-2xs border border-gray-300 font-bold'
                : 'text-gray-600 hover:text-gray-900 font-medium'
            }`}
          >
            <span>{tab.name}</span>
            <span className="text-[10px] text-gray-400 hidden xl:inline">({tab.sub})</span>
          </button>
        ))}
      </div>
      )}

      {/* ========================================================================= */}
      {/* 7 TABS WORKSPACE CONTENT                                                  */}
      {/* ========================================================================= */}

      {/* TAB 1: सर्वसाधारण माहिती */}
      {!isPreviewOpen && activeTab === 1 && (
        <div className="bg-white border border-slate-300 rounded-sm shadow-2xs p-3.5 mb-3 no-print">
          <div className="border-b border-slate-300 pb-2 mb-3 flex items-center justify-between">
            <h2 className="text-xs font-bold text-gray-900 flex items-center gap-2">
              <span className="w-5 h-5 rounded-sm bg-primary/10 border border-primary/20 text-primary flex items-center justify-center text-[10px] font-bold">१</span>
              <span>सर्वसाधारण माहिती (General Information)</span>
            </h2>
            <span className="text-[10.5px] font-mono text-gray-500 font-semibold print:hidden">पोर्टल रकाना १ ते १८</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-[11px]">
            {/* Sanstha Core Details */}
            <div className="bg-slate-50 border border-slate-300 p-3 rounded-sm">
              <div className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-200">शाखा व प्रशासकीय स्थिती</div>
              <div className="space-y-2">
                <div>
                  <label className="text-gray-600 block font-semibold mb-0.5">सक्रिय शाखा संख्या:</label>
                  <input
                    type="number"
                    disabled={isLocked}
                    value={generalInfo.branchCount}
                    onChange={(e) => setGeneralInfo({ ...generalInfo, branchCount: Number(e.target.value) })}
                    className="w-full border border-gray-300 rounded-sm px-2 py-1 font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
                  />
                </div>
                <div>
                  <label className="text-gray-600 block font-semibold mb-0.5">सध्या कार्यरत प्रशासन:</label>
                  <select
                    disabled={isLocked}
                    value={generalInfo.currentManagement}
                    onChange={(e) => setGeneralInfo({ ...generalInfo, currentManagement: e.target.value })}
                    className="w-full border border-gray-300 rounded-sm px-2 py-1 font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
                  >
                    <option value="संचालक मंडळ">संचालक मंडळ (Board of Directors)</option>
                    <option value="प्राधिकृत अधिकारी">प्राधिकृत अधिकारी (Authorized Officer)</option>
                    <option value="प्रशासक">प्रशासक (Administrator)</option>
                  </select>
                </div>
                <div>
                  <label className="text-gray-600 block font-semibold mb-0.5">निवडणूक / पदभार दिनांक:</label>
                  <CbsDateInput
                    disabled={isLocked}
                    value={generalInfo.electionDate}
                    onChange={(e) => setGeneralInfo({ ...generalInfo, electionDate: e.target.value })}
                    className="w-full border border-gray-300 rounded-sm px-2 py-1 font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
                  />
                </div>
                <div>
                  <label className="text-gray-600 block font-semibold mb-0.5">मागील लेखापरीक्षण वर्ग (Audit Class):</label>
                  <select
                    disabled={isLocked}
                    value={generalInfo.auditClass}
                    onChange={(e) => setGeneralInfo({ ...generalInfo, auditClass: e.target.value })}
                    className="w-full border border-gray-300 rounded-sm px-2 py-1 font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
                  >
                    <option value="A">वर्ग 'A' (अ वर्ग)</option>
                    <option value="B">वर्ग 'B' (ब वर्ग)</option>
                    <option value="C">वर्ग 'C' (क वर्ग)</option>
                    <option value="D">वर्ग 'D' (ड वर्ग)</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Member & KYC Statistics */}
            <div className="bg-slate-50 border border-slate-300 p-3 rounded-sm">
              <div className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-200">सभासद व केवायसी आकडेवारी</div>
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-gray-600 font-medium">मूळ सभासद (Regular 'A'):</span>
                  <input
                    type="number"
                    disabled={isLocked}
                    value={generalInfo.regularMembers}
                    onChange={(e) => {
                      const reg = Number(e.target.value);
                      const tot = reg + Number(generalInfo.nominalMembers || 0);
                      const kycP = tot > 0 ? Number(((Number(generalInfo.kycCount) * 100) / tot).toFixed(2)) : 100;
                      setGeneralInfo({ ...generalInfo, regularMembers: reg, totalMembers: tot, kycPercentage: kycP });
                    }}
                    className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-600 font-medium">नाममात्र सभासद (Nominal 'B'):</span>
                  <input
                    type="number"
                    disabled={isLocked}
                    value={generalInfo.nominalMembers}
                    onChange={(e) => {
                      const nom = Number(e.target.value);
                      const tot = Number(generalInfo.regularMembers || 0) + nom;
                      const kycP = tot > 0 ? Number(((Number(generalInfo.kycCount) * 100) / tot).toFixed(2)) : 100;
                      setGeneralInfo({ ...generalInfo, nominalMembers: nom, totalMembers: tot, kycPercentage: kycP });
                    }}
                    className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
                <div className="flex justify-between items-center font-bold text-gray-900 pt-1 border-t border-slate-200">
                  <span>एकूण सभासद संख्या:</span>
                  <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-sm font-mono border border-primary/20">{fmtInt(generalInfo.totalMembers)}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-600 font-medium">केवायसी पूर्ण सभासद:</span>
                  <input
                    type="number"
                    disabled={isLocked}
                    value={generalInfo.kycCount}
                    onChange={(e) => {
                      const kyc = Number(e.target.value);
                      const tot = Number(generalInfo.totalMembers) || 1;
                      setGeneralInfo({ ...generalInfo, kycCount: kyc, kycPercentage: Number(((kyc * 100) / tot).toFixed(2)) });
                    }}
                    className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
                <div className="flex justify-between items-center font-bold">
                  <span className="text-gray-600">केवायसी प्रमाण (%):</span>
                  <span className={`px-2 py-0.5 rounded-sm border ${generalInfo.kycPercentage >= 85 ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-amber-50 text-amber-800 border-amber-300'}`}>
                    {generalInfo.kycPercentage}%
                  </span>
                </div>
              </div>
            </div>

            {/* Manpower & IT Infrastructure */}
            <div className="bg-slate-50 border border-slate-300 p-3 rounded-sm">
              <div className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-200">मनुष्यबळ व आयटी (CBS) प्रणाली</div>
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-gray-600 font-medium">अधिकारी संख्या:</span>
                  <input
                    type="number"
                    disabled={isLocked}
                    value={generalInfo.officersCount}
                    onChange={(e) => setGeneralInfo({ ...generalInfo, officersCount: Number(e.target.value), totalManpower: Number(e.target.value) + Number(generalInfo.staffCount || 0) })}
                    className="w-20 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-600 font-medium">कर्मचारी संख्या:</span>
                  <input
                    type="number"
                    disabled={isLocked}
                    value={generalInfo.staffCount}
                    onChange={(e) => setGeneralInfo({ ...generalInfo, staffCount: Number(e.target.value), totalManpower: Number(generalInfo.officersCount || 0) + Number(e.target.value) })}
                    className="w-20 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
                <div className="flex justify-between items-center font-semibold pt-1 border-t border-slate-200">
                  <span className="text-gray-700">एकूण मनुष्यबळ:</span>
                  <span className="bg-slate-200 text-gray-800 px-2 py-0.5 rounded-sm font-mono">{generalInfo.totalManpower}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-600 font-medium">CBS प्रणाली कार्यरत आहे का?</span>
                  <span className="bg-emerald-50 text-emerald-800 font-bold px-2 py-0.5 rounded-sm border border-emerald-300">होय (Yes)</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-600 font-medium">Unique CIF/UCID लागू आहे का?</span>
                  <span className="bg-emerald-50 text-emerald-800 font-bold px-2 py-0.5 rounded-sm border border-emerald-300">होय (Yes)</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-600 font-medium">सॉफ्टवेअर व्हेंडर नाव:</span>
                  <input
                    type="text"
                    disabled={isLocked}
                    value={generalInfo.softwareVendorName}
                    onChange={(e) => setGeneralInfo({ ...generalInfo, softwareVendorName: e.target.value })}
                    className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-medium text-[10.5px] text-right focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: भांडवल व ठेवी */}
      {!isPreviewOpen && activeTab === 2 && (
        <div className="bg-white border border-slate-300 rounded-sm shadow-2xs p-3.5 mb-3 no-print">
          <div className="border-b border-slate-300 pb-2 mb-3 flex items-center justify-between">
            <h2 className="text-xs font-bold text-gray-900 flex items-center gap-2">
              <span className="w-5 h-5 rounded-sm bg-primary/10 border border-primary/20 text-primary flex items-center justify-center text-[10px] font-bold">२</span>
              <span>भांडवल व ठेवी (Capital, Funds & Deposits)</span>
            </h2>
            <span className="text-[10.5px] font-mono text-gray-500 font-semibold print:hidden">पोर्टल रकाना १९ ते ४२</span>
          </div>

          {/* Svanidhi & 12x Limit Banner */}
          <div className={`p-3 rounded-sm border mb-3 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-2xs ${
            capitalDeposits.isWithinBorrowingLimit 
              ? 'bg-emerald-50/70 border-emerald-300 text-emerald-900' 
              : 'bg-rose-50/70 border-rose-300 text-rose-900'
          }`}>
            <div className="space-y-1">
              <div className="text-[10.5px] font-bold uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                <span>नियम ३५: स्वनिधी व १२ पट कमाल उचल मर्यादा स्थिती</span>
              </div>
              <div className="text-[11px]">
                <span>स्वनिधी (Owned Funds): </span>
                <strong className="text-xs font-bold font-mono">₹ {fmt(capitalDeposits.svanidhi)}</strong>
                <span className="mx-2 text-slate-400">|</span>
                <span>१२ पट कमाल मर्यादा (12x Limit): </span>
                <strong className="text-xs font-bold font-mono">₹ {fmt(capitalDeposits.borrowingLimit)}</strong>
                <span className="mx-2 text-slate-400">|</span>
                <span>प्रत्यक्ष देयता (ठेवी + बाहेरील कर्जे): </span>
                <strong className="font-mono">₹ {fmt(capitalDeposits.actualLiability)}</strong>
              </div>
            </div>
            <div>
              <span className={`px-2.5 py-1 rounded-sm text-[10.5px] font-bold uppercase flex items-center gap-1 shadow-2xs border ${
                capitalDeposits.isWithinBorrowingLimit 
                  ? 'bg-emerald-700 text-white border-emerald-800' 
                  : 'bg-rose-700 text-white border-rose-800'
              }`}>
                {capitalDeposits.isWithinBorrowingLimit ? <Check className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                <span>{capitalDeposits.isWithinBorrowingLimit ? 'सुरक्षित (ठेवी मर्यादेत)' : 'मर्यादा ओलांडली (Alert)'}</span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
            {/* Capital & Funds */}
            <div className="border border-slate-300 rounded-sm p-3 bg-slate-50/60">
              <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">अ) भागभांडवल व निधी (Capital & Funds)</h3>
              <table className="w-full border-collapse border border-slate-300 text-[11px]">
                <tbody className="divide-y divide-slate-200">
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">१. वसूल भागभांडवल (Paid-up Capital):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.paidUpCapital}
                        onChange={(e) => recalcCapitalDeposits('paidUpCapital', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">२. राखीव निधी (Statutory Reserve Fund):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.reserveFund}
                        onChange={(e) => recalcCapitalDeposits('reserveFund', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">३. इमारत निधी (Building Fund):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.buildingFund}
                        onChange={(e) => recalcCapitalDeposits('buildingFund', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">४. संशयित व बुडीत कर्ज निधी (BDDR):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.bddrFund}
                        onChange={(e) => setCapitalDeposits({ ...capitalDeposits, bddrFund: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">५. इतर सर्व निधी (Other Funds):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.otherFunds}
                        onChange={(e) => setCapitalDeposits({ ...capitalDeposits, otherFunds: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">६. संचित तोटा (Accumulated Loss - असल्यास):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.accumulatedLoss}
                        onChange={(e) => recalcCapitalDeposits('accumulatedLoss', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono text-rose-600 focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="bg-primary/10 font-bold border-t-2 border-primary/30">
                    <td className="py-1.5 px-2 text-primary border border-slate-300">स्वनिधी (Owned Funds) = (१+२+३ - ६):</td>
                    <td className="py-1.5 px-2 text-right text-primary font-bold font-mono border border-slate-300">₹ {fmt(capitalDeposits.svanidhi)}</td>
                  </tr>
                  <tr className="bg-emerald-50 font-bold border-t border-emerald-300">
                    <td className="py-1.5 px-2 text-emerald-900 border border-slate-300">कमाल उचल मर्यादा (१२ पट):</td>
                    <td className="py-1.5 px-2 text-right text-emerald-900 font-bold font-mono border border-slate-300">₹ {fmt(capitalDeposits.borrowingLimit)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Deposits Breakdown */}
            <div className="border border-slate-300 rounded-sm p-3 bg-slate-50/60">
              <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">ब) ठेवींचे प्रकार (Deposit Types)</h3>
              <table className="w-full border-collapse border border-slate-300 text-[11px]">
                <tbody className="divide-y divide-slate-200">
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">१. मुदत ठेवी (Fixed Deposits - FD):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.deposits?.fdAmount || 0}
                        onChange={(e) => recalcDeposits('fdAmount', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">२. बचत खात्यातील ठेवी (Saving Deposits):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.deposits?.savingAmount || 0}
                        onChange={(e) => recalcDeposits('savingAmount', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">३. आवर्ती ठेव (Recurring Deposits - RD):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.deposits?.rdAmount || 0}
                        onChange={(e) => recalcDeposits('rdAmount', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">४. दैनिक / पिग्मी ठेव (Pigmy Deposits):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.deposits?.pigmyAmount || 0}
                        onChange={(e) => recalcDeposits('pigmyAmount', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">५. चालू खाते व इतर ठेवी (Current/Other):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.deposits?.currentAmount || 0}
                        onChange={(e) => recalcDeposits('currentAmount', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="bg-primary/10 font-bold border-t-2 border-primary/30">
                    <td className="py-1.5 px-2 text-primary border border-slate-300">एकूण सर्व प्रकारच्या ठेवी (Total Deposits):</td>
                    <td className="py-1.5 px-2 text-right text-primary font-bold font-mono border border-slate-300">₹ {fmt(capitalDeposits.deposits?.totalDeposits)}</td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">बाहेरील कर्ज रक्कम (DCCB / Banks):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={capitalDeposits.externalBorrowings}
                        onChange={(e) => recalcCapitalDeposits('externalBorrowings', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Slabs Section */}
          <div className="mt-3 border border-slate-300 rounded-sm p-3 bg-slate-50/60">
            <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">क) ठेवींचे आकारमान स्लॅब वर्गीकरण (Deposit Slabs Breakdown)</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-slate-100 text-gray-800 font-bold border-b border-slate-300">
                    <th className="py-1.5 px-2 text-left border border-slate-300">अ.क्र.</th>
                    <th className="py-1.5 px-2 text-left border border-slate-300">ठेवींचा स्लॅब</th>
                    <th className="py-1.5 px-2 text-right border border-slate-300">खातेदार संख्या</th>
                    <th className="py-1.5 px-2 text-right border border-slate-300">एकूण ठेव रक्कम (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { key: 'slab1', label: 'रु. १,००,००० पर्यंत' },
                    { key: 'slab2', label: 'रु. १,००,००१ ते २,००,०००' },
                    { key: 'slab3', label: 'रु. २,००,००१ ते ३,००,०००' },
                    { key: 'slab4', label: 'रु. ३,००,००१ ते ४,००,०००' },
                    { key: 'slab5', label: 'रु. ४,००,००१ ते ५,००,०००' },
                    { key: 'slab6', label: 'रु. ५,००,००० पेक्षा जास्त' },
                  ].map((s, idx) => (
                    <tr key={s.key} className="hover:bg-primary/5 transition-colors">
                      <td className="py-1.5 px-2 font-semibold border border-slate-200">{idx + 1}</td>
                      <td className="py-1.5 px-2 font-medium text-gray-800 border border-slate-200">{s.label}</td>
                      <td className="py-1.5 px-2 text-right border border-slate-200">
                        <input
                          type="number"
                          disabled={isLocked}
                          value={capitalDeposits.slabs?.[s.key]?.count || 0}
                          onChange={(e) => {
                            const nextSlabs = { ...capitalDeposits.slabs };
                            nextSlabs[s.key] = { ...nextSlabs[s.key], count: Number(e.target.value) };
                            setCapitalDeposits({ ...capitalDeposits, slabs: nextSlabs });
                          }}
                          className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                        />
                      </td>
                      <td className="py-1.5 px-2 text-right border border-slate-200">
                        <input
                          type="number"
                          disabled={isLocked}
                          value={capitalDeposits.slabs?.[s.key]?.amount || 0}
                          onChange={(e) => {
                            const nextSlabs = { ...capitalDeposits.slabs };
                            nextSlabs[s.key] = { ...nextSlabs[s.key], amount: Number(e.target.value) };
                            setCapitalDeposits({ ...capitalDeposits, slabs: nextSlabs });
                          }}
                          className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-primary/10 font-bold border-t-2 border-primary/30 text-primary">
                    <td colSpan={2} className="py-1.5 px-2 text-right border border-slate-300">
                      स्लॅब एकूण बेरीज (Total Depositors &amp; Deposit Amount):
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono border border-slate-300">
                      {fmtInt(totalSlabDepositors)}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono border border-slate-300">
                      ₹ {fmt(totalSlabDepositAmount)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: कर्ज व वसुली */}
      {!isPreviewOpen && activeTab === 3 && (
        <div className="bg-white border border-slate-300 rounded-sm shadow-2xs p-3.5 mb-3 no-print">
          <div className="border-b border-slate-300 pb-2 mb-3 flex items-center justify-between">
            <h2 className="text-xs font-bold text-gray-900 flex items-center gap-2">
              <span className="w-5 h-5 rounded-sm bg-primary/10 border border-primary/20 text-primary flex items-center justify-center text-[10px] font-bold">३</span>
              <span>कर्ज व वसुली (Loans, Overdue & Legal Action)</span>
            </h2>
            <span className="text-[10.5px] font-mono text-gray-500 font-semibold print:hidden">पोर्टल रकाना ४३ ते ६१</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
            {/* Outstanding & Overdue */}
            <div className="border border-slate-300 rounded-sm p-3 bg-slate-50/60">
              <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">अ) येणे कर्ज व थकबाकी (Outstanding & Overdue)</h3>
              <table className="w-full border-collapse border border-slate-300 text-[11px]">
                <tbody className="divide-y divide-slate-200">
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">१. मूळ सभासदांकडून येणे कर्ज:</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.regularBorrowersAmount}
                        onChange={(e) => recalcLoans('regularBorrowersAmount', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">२. नाममात्र सभासदांकडून येणे कर्ज:</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.nominalBorrowersAmount}
                        onChange={(e) => recalcLoans('nominalBorrowersAmount', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="bg-primary/10 font-bold border-t-2 border-primary/30">
                    <td className="py-1.5 px-2 text-primary border border-slate-300">एकूण येणे कर्ज बाकी (Total Loans):</td>
                    <td className="py-1.5 px-2 text-right text-primary font-bold font-mono border border-slate-300">₹ {fmt(loansRecovery.totalLoansAmount)}</td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 font-medium border border-slate-200">एकूण थकबाकी रक्कम (Total Overdue):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.overdueAmount}
                        onChange={(e) => recalcLoans('overdueAmount', Number(e.target.value))}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono text-rose-600 focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="bg-rose-50/70 font-bold border-t border-rose-300">
                    <td className="py-1.5 px-2 text-rose-900 border border-slate-300">थकबाकी टक्केवारी (Overdue %):</td>
                    <td className="py-1.5 px-2 text-right text-rose-900 font-bold font-mono border border-slate-300">{loansRecovery.overduePercentage}%</td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">तारणी कर्ज रक्कम (Secured Loans):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.securedLoansAmount}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, securedLoansAmount: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">विनातारणी कर्ज रक्कम (Unsecured Loans):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.unsecuredLoansAmount}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, unsecuredLoansAmount: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Legal Actions Section 101 & 91 */}
            <div className="border border-slate-300 rounded-sm p-3 bg-slate-50/60">
              <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">ब) कायदेशीर कारवाई (कलम १०१ व कलम ९१)</h3>
              <table className="w-full border-collapse border border-slate-300 text-[11px]">
                <thead>
                  <tr className="bg-slate-100 text-gray-800 font-bold border-b border-slate-300">
                    <th className="py-1.5 px-2 text-left border border-slate-300">तपशील</th>
                    <th className="py-1.5 px-2 text-right border border-slate-300">प्रस्ताव संख्या</th>
                    <th className="py-1.5 px-2 text-right border border-slate-300">रक्कम (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-800 font-medium border border-slate-200">कलम १०१ दाखल प्रस्ताव:</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.sec101?.filedCount || 0}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, sec101: { ...loansRecovery.sec101, filedCount: Number(e.target.value) } })}
                        className="w-16 border border-gray-300 rounded-sm px-1.5 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.sec101?.filedAmount || 0}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, sec101: { ...loansRecovery.sec101, filedAmount: Number(e.target.value) } })}
                        className="w-28 border border-gray-300 rounded-sm px-1.5 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-800 font-medium border border-slate-200">कलम १०१ मिळालेले दाखले:</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.sec101?.obtainedCount || 0}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, sec101: { ...loansRecovery.sec101, obtainedCount: Number(e.target.value) } })}
                        className="w-16 border border-gray-300 rounded-sm px-1.5 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.sec101?.obtainedAmount || 0}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, sec101: { ...loansRecovery.sec101, obtainedAmount: Number(e.target.value) } })}
                        className="w-28 border border-gray-300 rounded-sm px-1.5 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-800 font-medium border border-slate-200">कलम ९१ दाखल दावे (सहकार न्यायालय):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.sec91?.filedCount || 0}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, sec91: { ...loansRecovery.sec91, filedCount: Number(e.target.value) } })}
                        className="w-16 border border-gray-300 rounded-sm px-1.5 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.sec91?.filedAmount || 0}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, sec91: { ...loansRecovery.sec91, filedAmount: Number(e.target.value) } })}
                        className="w-28 border border-gray-300 rounded-sm px-1.5 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-800 font-medium border border-slate-200">जप्ती व अंमलबजावणी झालेले दाखले:</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.execution?.executedCount || 0}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, execution: { ...loansRecovery.execution, executedCount: Number(e.target.value) } })}
                        className="w-16 border border-gray-300 rounded-sm px-1.5 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={loansRecovery.execution?.executedAmount || 0}
                        onChange={(e) => setLoansRecovery({ ...loansRecovery, execution: { ...loansRecovery.execution, executedAmount: Number(e.target.value) } })}
                        className="w-28 border border-gray-300 rounded-sm px-1.5 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: गुंतवणूक */}
      {!isPreviewOpen && activeTab === 4 && (
        <div className="bg-white border border-slate-300 rounded-sm shadow-2xs p-3.5 mb-3 no-print">
          <div className="border-b border-slate-300 pb-2 mb-3 flex items-center justify-between">
            <h2 className="text-xs font-bold text-gray-900 flex items-center gap-2">
              <span className="w-5 h-5 rounded-sm bg-primary/10 border border-primary/20 text-primary flex items-center justify-center text-[10px] font-bold">४</span>
              <span>गुंतवणूक (Investments & Liquid Assets)</span>
            </h2>
            <span className="text-[10.5px] font-mono text-gray-500 font-semibold print:hidden">पोर्टल रकाना ६२ ते ७२</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
            {/* Liquid Cash & Bank Balances */}
            <div className="border border-slate-300 rounded-sm p-3 bg-slate-50/60">
              <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">अ) रोख व तरल शिल्लक (Cash & Bank Balances)</h3>
              <table className="w-full border-collapse border border-slate-300 text-[11px]">
                <tbody className="divide-y divide-slate-200">
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">१. प्रत्यक्ष रोख शिल्लक (Cash in Hand):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.cashInHand}
                        onChange={(e) => setInvestments({ ...investments, cashInHand: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">२. बँकांमधील बचत खाती (Bank Savings):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.bankSavings}
                        onChange={(e) => setInvestments({ ...investments, bankSavings: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">३. बँकांमधील चालू खाती (Bank Current):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.bankCurrent}
                        onChange={(e) => setInvestments({ ...investments, bankCurrent: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">४. राखीव निधीची स्वतंत्र गुंतवणूक:</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.reserveFundInvestments}
                        onChange={(e) => setInvestments({ ...investments, reserveFundInvestments: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">५. इमारत निधीची स्वतंत्र गुंतवणूक:</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.buildingFundInvestments}
                        onChange={(e) => setInvestments({ ...investments, buildingFundInvestments: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">६. बँक अधिकर्ष / कॅश क्रेडिट (Bank OD / CC):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.bankOd || 0}
                        onChange={(e) => setInvestments({ ...investments, bankOd: Number(e.target.value) })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="bg-primary/10 font-bold border-t-2 border-primary/30">
                    <td className="py-1.5 px-2 text-primary border border-slate-300">एकूण रोख व बँक तरल शिल्लक (१+२+३):</td>
                    <td className="py-1.5 px-2 text-right text-primary font-bold font-mono border border-slate-300">
                      ₹ {fmt(totalLiquidCashAndBank)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Institution-wise Breakdown */}
            <div className="border border-slate-300 rounded-sm p-3 bg-slate-50/60">
              <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">ब) संस्थानिहाय गुंतवणूक (Institution-wise)</h3>
              <table className="w-full border-collapse border border-slate-300 text-[11px]">
                <tbody className="divide-y divide-slate-200">
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">१. महाराष्ट्र राज्य सहकारी बँक (MSC Bank):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.institutions?.mscBank || 0}
                        onChange={(e) => setInvestments({ ...investments, institutions: { ...investments.institutions, mscBank: Number(e.target.value) } })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">२. जिल्हा मध्यवर्ती सहकारी बँक (DCCB):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.institutions?.dccBank || 0}
                        onChange={(e) => setInvestments({ ...investments, institutions: { ...investments.institutions, dccBank: Number(e.target.value) } })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">३. नागरी सहकारी बँका (Urban Co-op Banks):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.institutions?.urbanBanks || 0}
                        onChange={(e) => setInvestments({ ...investments, institutions: { ...investments.institutions, urbanBanks: Number(e.target.value) } })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">४. राष्ट्रीयकृत बँका (Nationalized Banks):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.institutions?.nationalizedBanks || 0}
                        onChange={(e) => setInvestments({ ...investments, institutions: { ...investments.institutions, nationalizedBanks: Number(e.target.value) } })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">५. खाजगी बँका (Private Banks):</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={investments.institutions?.privateBanks || 0}
                        onChange={(e) => setInvestments({ ...investments, institutions: { ...investments.institutions, privateBanks: Number(e.target.value) } })}
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td className="py-1.5 px-2 text-gray-700 border border-slate-200">६. ग्रामीण बँका / शासकीय रोखे / इतर संस्था:</td>
                    <td className="py-1.5 px-2 text-right border border-slate-200">
                      <input
                        type="number"
                        disabled={isLocked}
                        value={Number(investments.institutions?.rrbBanks || 0) + Number(investments.institutions?.otherInstitutions || 0)}
                        onChange={(e) =>
                          setInvestments({
                            ...investments,
                            institutions: {
                              ...investments.institutions,
                              rrbBanks: 0,
                              otherInstitutions: Number(e.target.value),
                            },
                          })
                        }
                        className="w-36 border border-gray-300 rounded-sm px-2 py-0.5 font-semibold text-right font-mono focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                      />
                    </td>
                  </tr>
                  <tr className="bg-emerald-50 font-bold border-t-2 border-emerald-300">
                    <td className="py-1.5 px-2 text-emerald-900 border border-slate-300">एकूण संस्थानिहाय गुंतवणूक (Total Investments):</td>
                    <td className="py-1.5 px-2 text-right text-emerald-900 font-bold font-mono border border-slate-300">
                      ₹ {fmt(totalInstitutionInvestments)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: आर्थिक मापदंड व गुणोत्तरे */}
      {!isPreviewOpen && activeTab === 5 && (
        <div className="bg-white border border-slate-300 rounded-sm shadow-2xs p-3.5 mb-3 no-print">
          <div className="border-b border-slate-300 pb-2 mb-3 flex items-center justify-between">
            <h2 className="text-xs font-bold text-gray-900 flex items-center gap-2">
              <span className="w-5 h-5 rounded-sm bg-primary/10 border border-primary/20 text-primary flex items-center justify-center text-[10px] font-bold">५</span>
              <span>आर्थिक मापदंड व गुणोत्तरे (Financial Ratios & Standards)</span>
            </h2>
            <span className="text-[10.5px] font-mono text-gray-500 font-semibold print:hidden">पोर्टल रकाना ७३ ते ८५</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 mb-3">
            {/* CRR Card */}
            <div className={`p-3 rounded-sm border border-slate-300 border-l-4 shadow-2xs flex items-center gap-3 ${
              financialRatios.crr >= 1 && financialRatios.crr <= 5 
                ? 'bg-white border-l-emerald-600' 
                : 'bg-amber-50/20 border-l-amber-500'
            }`}>
              <div className={`p-2 rounded-sm shrink-0 ${
                financialRatios.crr >= 1 && financialRatios.crr <= 5 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
              }`}>
                <TrendingUp className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider truncate">C.R.R. (रोख तरलता)</div>
                <div className="text-base font-bold text-gray-900 font-mono my-0.5">{financialRatios.crr}%</div>
                <div className="text-[9.5px] text-gray-500 font-medium">विहित निकष: १% ते ५%</div>
                <div className="mt-1">
                  <span className={`px-1.5 py-0.5 rounded-xs text-[9.5px] font-bold border inline-flex items-center gap-1 ${
                    financialRatios.crr >= 1 && financialRatios.crr <= 5 ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-amber-50 text-amber-800 border-amber-300'
                  }`}>
                    {financialRatios.crr >= 1 && financialRatios.crr <= 5 ? '✔ निकष पूर्ण' : '⚠️ पुनरावलोकन'}
                  </span>
                </div>
              </div>
            </div>

            {/* SLR Card */}
            <div className={`p-3 rounded-sm border border-slate-300 border-l-4 shadow-2xs flex items-center gap-3 ${
              financialRatios.slr >= 25 && financialRatios.slr <= 40 
                ? 'bg-white border-l-emerald-600' 
                : 'bg-amber-50/20 border-l-amber-500'
            }`}>
              <div className={`p-2 rounded-sm shrink-0 ${
                financialRatios.slr >= 25 && financialRatios.slr <= 40 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
              }`}>
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider truncate">S.L.R. (वैधानिक तरलता)</div>
                <div className="text-base font-bold text-gray-900 font-mono my-0.5">{financialRatios.slr}%</div>
                <div className="text-[9.5px] text-gray-500 font-medium">विहित निकष: २५% ते ४०%</div>
                <div className="mt-1">
                  <span className={`px-1.5 py-0.5 rounded-xs text-[9.5px] font-bold border inline-flex items-center gap-1 ${
                    financialRatios.slr >= 25 && financialRatios.slr <= 40 ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-amber-50 text-amber-800 border-amber-300'
                  }`}>
                    {financialRatios.slr >= 25 && financialRatios.slr <= 40 ? '✔ निकष पूर्ण' : '⚠️ पुनरावलोकन'}
                  </span>
                </div>
              </div>
            </div>

            {/* CD Ratio Card */}
            <div className={`p-3 rounded-sm border border-slate-300 border-l-4 shadow-2xs flex items-center gap-3 ${
              financialRatios.cdRatio <= 70 ? 'bg-white border-l-primary' : 'bg-rose-50/20 border-l-rose-600'
            }`}>
              <div className={`p-2 rounded-sm shrink-0 ${
                financialRatios.cdRatio <= 70 ? 'bg-primary/10 text-primary' : 'bg-rose-50 text-rose-700'
              }`}>
                <Scale className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider truncate">C.D. Ratio (कर्ज-ठेव)</div>
                <div className="text-base font-bold text-gray-900 font-mono my-0.5">{financialRatios.cdRatio}%</div>
                <div className="text-[9.5px] text-gray-500 font-medium">विहित कमाल निकष: ७०%</div>
                <div className="mt-1">
                  <span className={`px-1.5 py-0.5 rounded-xs text-[9.5px] font-bold border inline-flex items-center gap-1 ${
                    financialRatios.cdRatio <= 70 ? 'bg-primary/10 text-primary border-primary/20' : 'bg-rose-50 text-rose-800 border-rose-300'
                  }`}>
                    {financialRatios.cdRatio <= 70 ? '✔ योग्य (Optimal)' : '⚠️ ओलांडले'}
                  </span>
                </div>
              </div>
            </div>

            {/* CRAR Card */}
            <div className={`p-3 rounded-sm border border-slate-300 border-l-4 shadow-2xs flex items-center gap-3 ${
              financialRatios.crar >= 9 ? 'bg-white border-l-emerald-600' : 'bg-rose-50/20 border-l-rose-600'
            }`}>
              <div className={`p-2 rounded-sm shrink-0 ${
                financialRatios.crar >= 9 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
              }`}>
                <Coins className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[10px] text-gray-500 font-bold uppercase tracking-wider truncate">C.R.A.R. (भांडवल पर्याप्तता)</div>
                <div className="text-base font-bold text-gray-900 font-mono my-0.5">{financialRatios.crar}%</div>
                <div className="text-[9.5px] text-gray-500 font-medium">किमान निकष: ९% / १२%</div>
                <div className="mt-1">
                  <span className={`px-1.5 py-0.5 rounded-xs text-[9.5px] font-bold border inline-flex items-center gap-1 ${
                    financialRatios.crar >= 9 ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-rose-50 text-rose-800 border-rose-300'
                  }`}>
                    {financialRatios.crar >= 9 ? '✔ मजबूत (Strong)' : '⚠️ अपुरे भांडवल'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Details Table */}
          <div className="border border-slate-300 rounded-sm p-3 bg-slate-50/60 text-[11px]">
            <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">एन.पी.ए., आस्थापना खर्च व व्याजदर तपशील</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-gray-700 font-medium">ढोबळ एन.पी.ए. (Gross NPA %):</span>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isLocked}
                    value={financialRatios.grossNpa}
                    onChange={(e) => setFinancialRatios({ ...financialRatios, grossNpa: Number(e.target.value) })}
                    className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-700 font-medium">निव्वळ एन.पी.ए. (Net NPA %):</span>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isLocked}
                    value={financialRatios.netNpa}
                    onChange={(e) => setFinancialRatios({ ...financialRatios, netNpa: Number(e.target.value) })}
                    className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-700 font-medium">आस्थापना खर्च प्रमाण (कमाल ३%):</span>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isLocked}
                    value={financialRatios.establishmentCostPercent}
                    onChange={(e) => setFinancialRatios({ ...financialRatios, establishmentCostPercent: Number(e.target.value) })}
                    className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-gray-700 font-medium">ठेवींचा महत्तम व्याजदर (%):</span>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isLocked}
                    value={financialRatios.maxDepositRate}
                    onChange={(e) => setFinancialRatios({ ...financialRatios, maxDepositRate: Number(e.target.value) })}
                    className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-700 font-medium">तारणी कर्जाचा व्याजदर (%):</span>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isLocked}
                    value={financialRatios.securedLoanRate}
                    onChange={(e) => setFinancialRatios({ ...financialRatios, securedLoanRate: Number(e.target.value) })}
                    className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-700 font-medium">विनातारणी कर्जाचा व्याजदर (%):</span>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isLocked}
                    value={financialRatios.unsecuredLoanRate}
                    onChange={(e) => setFinancialRatios({ ...financialRatios, unsecuredLoanRate: Number(e.target.value) })}
                    className="w-24 border border-gray-300 rounded-sm px-2 py-0.5 text-right font-mono font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: अंशदान योजना */}
      {!isPreviewOpen && activeTab === 6 && (
        <div className="bg-white border border-slate-300 rounded-sm shadow-2xs p-3.5 mb-3 no-print">
          <div className="border-b border-slate-300 pb-2 mb-3 flex items-center justify-between">
            <h2 className="text-xs font-bold text-gray-900 flex items-center gap-2">
              <span className="w-5 h-5 rounded-sm bg-primary/10 border border-primary/20 text-primary flex items-center justify-center text-[10px] font-bold">६</span>
              <span>अंशदान योजना (Regulatory Board Contribution Scheme)</span>
            </h2>
            <span className="text-[10.5px] font-mono text-gray-500 font-semibold print:hidden">पोर्टल रकाना ८६ ते ९०</span>
          </div>

          {/* Scheme Eligibility Banner */}
          <div className={`p-3 rounded-sm border mb-3 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-2xs ${
            contribution.isEligible ? 'bg-emerald-50/70 border-emerald-300' : 'bg-amber-50/70 border-amber-300'
          }`}>
            <div>
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-gray-600 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>नियामक मंडळ अंशदान योजना पात्रता निष्कर्ष</span>
              </div>
              <div className="text-xs font-bold text-gray-900 mt-1">
                {contribution.isEligible 
                  ? '🟢 सदर पतसंस्था अंशदान योजनेच्या सर्व वैधानिक निकषांनुसार पूर्णपणे पात्र (Eligible) आहे.' 
                  : '🔴 सदर पतसंस्था अंशदान योजनेच्या काही निकषांची पूर्तता करत नाही.'}
              </div>
            </div>
            <div className="bg-white border border-slate-300 px-3.5 py-1.5 rounded-sm text-center shadow-2xs">
              <div className="text-[10px] text-gray-500 font-semibold">देय वार्षिक अंशदान रक्कम</div>
              <div className="text-base font-bold text-emerald-800 font-mono">₹ {fmt(contribution.contributionPayableAmount)}</div>
              <div className="text-[9.5px] text-gray-400 font-medium">१० पैसे प्रति १०० रु. ठेवी (०.१%)</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
            {/* Criteria Checklist */}
            <div className="border border-slate-300 rounded-sm p-3 bg-slate-50/60">
              <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">अ) वैधानिक पात्रता निकष पडताळणी</h3>
              <div className="space-y-2">
                <div className="flex items-center justify-between p-2 rounded-sm bg-white border border-slate-300">
                  <div>
                    <div className="font-semibold text-gray-800">१. C.R.R. चे प्रमाण (१% ते ५% दरम्यान)</div>
                    <div className="text-[10px] text-gray-500">प्रत्यक्ष CRR: {financialRatios.crr}%</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-xs text-[10px] font-bold border ${
                    financialRatios.crr >= 1 && financialRatios.crr <= 5 ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-rose-50 text-rose-800 border-rose-300'
                  }`}>
                    {financialRatios.crr >= 1 && financialRatios.crr <= 5 ? '✔ पात्र (हिरवा)' : '✖ अपात्र (लाल)'}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-sm bg-white border border-slate-300">
                  <div>
                    <div className="font-semibold text-gray-800">२. S.L.R. चे प्रमाण (२५% ते ४०% दरम्यान)</div>
                    <div className="text-[10px] text-gray-500">प्रत्यक्ष SLR: {financialRatios.slr}%</div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-xs text-[10px] font-bold border ${
                    financialRatios.slr >= 25 && financialRatios.slr <= 40 ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-rose-50 text-rose-800 border-rose-300'
                  }`}>
                    {financialRatios.slr >= 25 && financialRatios.slr <= 40 ? '✔ पात्र (हिरवा)' : '✖ अपात्र (लाल)'}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-sm bg-white border border-slate-300">
                  <div>
                    <div className="font-semibold text-gray-800">३. मागील ३ वर्षांचे सलग वैधानिक लेखापरीक्षण</div>
                    <div className="text-[10px] text-gray-500">वर्ष २०२४-२५, २०२३-२४, २०२२-२३ लेखापरीक्षित</div>
                  </div>
                  <span className="px-2 py-0.5 rounded-xs text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">
                    ✔ पूर्ण (हिरवा)
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-sm bg-white border border-slate-300">
                  <div>
                    <div className="font-semibold text-gray-800">४. आदर्श उपविधी स्वीकारल्याचा दिनांक</div>
                    <div className="text-[10px] text-gray-500">{generalInfo.modelByLawsDate}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded-xs text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">
                    ✔ स्वीकारली
                  </span>
                </div>
              </div>
            </div>

            {/* Contribution Calculation & Deposit Base */}
            <div className="border border-slate-300 rounded-sm p-3 bg-slate-50/60">
              <h3 className="font-bold text-gray-800 text-[11px] mb-2 pb-1 border-b border-slate-300">ब) अंशदान रक्कम गणन सूत्र (Calculation)</h3>
              <div className="space-y-2.5">
                <div className="p-2.5 bg-primary/10 border border-primary/20 rounded-sm">
                  <div className="text-gray-600 font-medium">३१ मार्च अखेर सर्व प्रकारच्या एकूण ठेवी:</div>
                  <div className="text-base font-bold text-primary font-mono mt-0.5">₹ {fmt(contribution.totalDepositsMarch31)}</div>
                </div>

                <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-sm">
                  <div className="text-gray-600 font-medium">अंशदान दर:</div>
                  <div className="text-xs font-bold text-amber-900 mt-0.5">दर १०० रुपये ठेवीस १० पैसे (०.१% / ०.००१ पट)</div>
                </div>

                <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-sm">
                  <div className="text-gray-600 font-medium">वार्षिक अंशदान देय रक्कम = (एकूण ठेवी × ०.००१):</div>
                  <div className="text-lg font-bold text-emerald-800 font-mono mt-0.5">₹ {fmt(contribution.contributionPayableAmount)}</div>
                </div>

                <div className="pt-2 border-t border-slate-300 space-y-1">
                  <div>
                    <label className="text-gray-600 block font-semibold mb-0.5">चलान / UTR क्रमांक (भरणा केल्यास):</label>
                    <input
                      type="text"
                      disabled={isLocked}
                      placeholder="उदा. UTR123456789 किंवा चलान क्र."
                      value={contribution.challanUtrNo || ''}
                      onChange={(e) => setContribution({ ...contribution, challanUtrNo: e.target.value })}
                      className="w-full border border-gray-300 rounded-sm px-2 py-1 font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: इतर माहिती व स्वयंघोषणा */}
      {!isPreviewOpen && activeTab === 7 && (
        <div className="bg-white border border-slate-300 rounded-sm shadow-2xs p-3.5 mb-3 no-print">
          <div className="border-b border-slate-300 pb-2 mb-3 flex items-center justify-between">
            <h2 className="text-xs font-bold text-gray-900 flex items-center gap-2">
              <span className="w-5 h-5 rounded-sm bg-primary/10 border border-primary/20 text-primary flex items-center justify-center text-[10px] font-bold">७</span>
              <span>इतर माहिती व स्वयंघोषणा (Other Info & Declaration)</span>
            </h2>
            <span className="text-[10.5px] font-mono text-gray-500 font-semibold print:hidden">पोर्टल रकाना ९१ ते ९६</span>
          </div>

          <div className="space-y-3 text-[11px]">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-gray-700 font-semibold block mb-1">ठेवी व कर्जव्यतिरिक्त इतर व्यवसाय असल्यास तपशील:</label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={other.otherBusiness}
                  onChange={(e) => setOther({ ...other, otherBusiness: e.target.value })}
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
                />
              </div>
              <div>
                <label className="text-gray-700 font-semibold block mb-1">खरेदी-विक्री किंवा व्यापाराची माहिती (Trading details):</label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={other.tradingDetails}
                  onChange={(e) => setOther({ ...other, tradingDetails: e.target.value })}
                  className="w-full border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
                />
              </div>
            </div>

            <div>
              <label className="text-gray-700 font-semibold block mb-1">वापरासाठी नसलेली अनावश्यक स्थावर मालमत्ता असल्यास तपशील:</label>
              <input
                type="text"
                disabled={isLocked}
                value={other.unnecessaryProperty}
                onChange={(e) => setOther({ ...other, unnecessaryProperty: e.target.value })}
                className="w-full border border-gray-300 rounded-sm px-2 py-1 focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
              />
            </div>

            {/* Self Declaration Box */}
            <div className="bg-amber-50/60 border border-amber-300 p-3.5 rounded-sm mt-4 shadow-2xs">
              <h3 className="font-bold text-amber-900 text-xs mb-2 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-amber-800" />
                <span>स्वयंघोषणा (Self-Declaration)</span>
              </h3>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isLocked}
                  checked={other.isDeclared}
                  onChange={(e) => setOther({ ...other, isDeclared: e.target.checked })}
                  className="mt-0.5 w-4 h-4 text-primary border-gray-300 rounded-sm focus:ring-primary cursor-pointer"
                />
                <span className="text-[11px] text-gray-800 leading-relaxed font-medium">
                  मी याद्वारे प्रमाणित करतो/करते की, वरील सर्व ७ विभागांमध्ये दिलेली माहिती आमच्या संस्थेच्या अधिकृत ताळेबंद, नफा-तोटा पत्रक, वैधानिक लेखापरीक्षण अहवाल व सीबीएस (CBS) सिस्टीममधील अधिकृत नोंदींवरून तंतोतंत बरोबर व अचूक भरलेली आहे. यामध्ये कोणतीही असत्य माहिती दिलेली नाही.
                </span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 pt-2.5 border-t border-amber-200">
                <div>
                  <span className="text-gray-700 block font-semibold mb-0.5">घोषणा दिनांक:</span>
                  <CbsDateInput
                    disabled={isLocked}
                    value={other.declarationDate}
                    onChange={(e) => setOther({ ...other, declarationDate: e.target.value })}
                    className="border border-gray-300 rounded-sm px-2 py-1 font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
                  />
                </div>
                <div>
                  <span className="text-gray-700 block font-semibold mb-0.5">स्वाक्षरीकर्ता पदनाम व नाव:</span>
                  <input
                    type="text"
                    disabled={isLocked}
                    value={other.signatoryDesignation}
                    onChange={(e) => setOther({ ...other, signatoryDesignation: e.target.value })}
                    className="w-full border border-gray-300 rounded-sm px-2 py-1 font-semibold focus:ring-1 focus:ring-primary focus:border-primary bg-white h-[28px]"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* ON-SCREEN PRINT PREVIEW TOOLBAR (Visible in Preview Mode, Hidden on Print) */}
      {/* ========================================================================= */}
      {isPreviewOpen && (
        <div className="bg-white px-3.5 py-2 rounded-sm border border-amber-300 border-b-2 border-b-[#B44814] shadow-xs mb-3 flex flex-wrap items-center justify-between gap-2 no-print sticky top-0 z-20">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsPreviewOpen(false)}
              className="px-3 py-1 bg-amber-50 hover:bg-amber-100 text-[#7C2418] border border-amber-300 font-bold rounded-sm text-[11px] flex items-center gap-1.5 cursor-pointer h-[30px]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>फॉर्म संपादनाकडे परत जा (Back to Form)</span>
            </button>
            <span className="text-xs font-extrabold text-[#4A1410] hidden sm:inline">
              प्रिंट प्रिव्ह्यू — वार्षिक MIS अहवाल ({financialYear}) • सर्व ७ विभाग एकत्रित
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-[#FFF8F1] p-0.5 rounded border border-amber-200 text-[10.5px]">
              <button
                type="button"
                onClick={() => setPaperSize('a4-portrait')}
                className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                  paperSize === 'a4-portrait'
                    ? 'bg-[#9A3412] text-white font-bold shadow-2xs'
                    : 'text-[#6E493C] hover:text-[#4A1410]'
                }`}
              >
                A4 पोर्ट्रेट
              </button>
              <button
                type="button"
                onClick={() => setPaperSize('a4-landscape')}
                className={`px-2 py-0.5 rounded font-semibold cursor-pointer transition-colors ${
                  paperSize === 'a4-landscape'
                    ? 'bg-[#9A3412] text-white font-bold shadow-2xs'
                    : 'text-[#6E493C] hover:text-[#4A1410]'
                }`}
              >
                A4 लँडस्केप
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportExcel}
              className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-2xs cursor-pointer h-[30px]"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>एक्सेल</span>
            </button>

            <button
              type="button"
              onClick={handleDirectBrowserPrint}
              className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold rounded-sm flex items-center gap-1.5 shadow-xs cursor-pointer h-[30px]"
              title="प्रिंटरवर छापा किंवा PDF म्हणून सेव्ह करा"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>प्रिंट काढा (Print)</span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* CONSOLIDATED A4 CBS REPORT SHEET (Preview on Screen + Official Print)     */}
      {/* ========================================================================= */}
      <div
        className={`${
          isPreviewOpen
            ? `block mx-auto bg-white border border-slate-300 shadow-[0_6px_24px_rgba(15,23,42,0.12)] p-5 sm:p-7 mb-8 w-full ${
                paperSize === 'a4-landscape' ? 'max-w-[297mm]' : 'max-w-[210mm]'
              }`
            : 'hidden print:block'
        } print-area text-gray-900 text-[10.5px] leading-snug`}
      >
        {/* Official Boxed Sanstha Header */}
        <div className="border border-slate-800 p-2.5 mb-2.5">
          <div className="flex justify-between items-center text-[10px] text-gray-700 font-semibold border-b border-slate-300 pb-1 mb-1.5">
            <span>रजि. नं.: {sansthaInfo.registrationNo || '-'}</span>
            <span>शाखा: {selectedBranchLabel}</span>
            <span>रजि. दि.: {fmtDate(sansthaInfo.registrationDate)}</span>
          </div>
          <div className="text-center">
            <h1 className="text-base sm:text-lg font-black text-gray-950 tracking-tight">
              {sansthaInfo.sansthaName}
            </h1>
            {sansthaInfo.address && (
              <p className="text-[10px] text-gray-700 font-medium mt-0.5">{sansthaInfo.address}</p>
            )}
          </div>
          <div className="mt-2 pt-1.5 border-t border-slate-800 flex flex-wrap justify-between items-center gap-2 bg-slate-100 px-2 py-1 font-bold text-[10.5px]">
            <span>महाराष्ट्र राज्य बिगर कृषी सहकारी पतसंस्था नियामक मंडळ, पुणे — वार्षिक MIS अहवाल</span>
            <span>
              आर्थिक वर्ष: {financialYear} • अखेर दि.: {fmtDate(asOnDate)} •{' '}
              {isLocked ? 'अंतिम लॉक प्रत' : 'मसुदा प्रत'}
            </span>
          </div>
        </div>

        {/* SECTION 1: सर्वसाधारण माहिती */}
        <div className="mis-print-section mb-3">
          <div className="bg-slate-800 text-white font-bold px-2 py-1 text-[10.5px] flex justify-between items-center">
            <span>विभाग १ : सर्वसाधारण माहिती (General Information)</span>
            <span className="font-mono text-[9.5px] opacity-90">रकाना १ ते १८</span>
          </div>
          <table className="w-full border-collapse border border-slate-700 text-[10px]">
            <tbody>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50 w-[26%]">सक्रिय शाखा संख्या</td>
                <td className="border border-slate-700 px-2 py-1 font-bold w-[24%]">{fmtInt(generalInfo.branchCount)}</td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50 w-[26%]">सध्या कार्यरत प्रशासन</td>
                <td className="border border-slate-700 px-2 py-1 font-bold w-[24%]">{generalInfo.currentManagement || '-'}</td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">निवडणूक / पदभार दिनांक</td>
                <td className="border border-slate-700 px-2 py-1 font-mono">{fmtDate(generalInfo.electionDate)}</td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">मागील लेखापरीक्षण वर्ग (Audit Class)</td>
                <td className="border border-slate-700 px-2 py-1 font-bold">वर्ग '{generalInfo.auditClass || '-'}'</td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">मूळ सभासद संख्या ('A' वर्ग)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono text-right">{fmtInt(generalInfo.regularMembers)}</td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">नाममात्र सभासद संख्या ('B' वर्ग)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono text-right">{fmtInt(generalInfo.nominalMembers)}</td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-bold bg-slate-100">एकूण सभासद संख्या</td>
                <td className="border border-slate-700 px-2 py-1 font-mono font-bold text-right bg-slate-100">{fmtInt(generalInfo.totalMembers)}</td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">केवायसी पूर्ण सभासद व प्रमाण (%)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono font-bold text-right">
                  {fmtInt(generalInfo.kycCount)} ({generalInfo.kycPercentage}%)
                </td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">अधिकारी / कर्मचारी / एकूण मनुष्यबळ</td>
                <td className="border border-slate-700 px-2 py-1 font-mono">
                  अधिकारी: {fmtInt(generalInfo.officersCount)} | कर्मचारी: {fmtInt(generalInfo.staffCount)} | एकूण: <strong>{fmtInt(generalInfo.totalManpower)}</strong>
                </td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">आदर्श उपविधी स्वीकार दिनांक</td>
                <td className="border border-slate-700 px-2 py-1 font-mono">
                  {generalInfo.modelByLawsAccepted ? `होय (${fmtDate(generalInfo.modelByLawsDate)})` : 'नाही'}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">CBS प्रणाली व Unique CIF/UCID</td>
                <td className="border border-slate-700 px-2 py-1 font-bold">
                  CBS: {generalInfo.isCbsFunctional ? 'होय' : 'नाही'} | UCID: {generalInfo.hasUcid ? 'होय' : 'नाही'}
                </td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">सॉफ्टवेअर व्हेंडर नाव</td>
                <td className="border border-slate-700 px-2 py-1 font-semibold">{generalInfo.softwareVendorName || '-'}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* SECTION 2: भांडवल, निधी व ठेवी */}
        <div className="mis-print-section mb-3">
          <div className="bg-slate-800 text-white font-bold px-2 py-1 text-[10.5px] flex justify-between items-center">
            <span>विभाग २ : भांडवल, निधी व ठेवी (Capital, Funds & Deposits)</span>
            <span className="font-mono text-[9.5px] opacity-90">रकाना १९ ते ४२</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1.5">
            {/* 2A: Capital & Funds */}
            <table className="w-full border-collapse border border-slate-700 text-[10px]">
              <thead>
                <tr className="bg-slate-100 font-bold">
                  <th className="border border-slate-700 px-2 py-1 text-left">अ) भागभांडवल व निधी तपशील</th>
                  <th className="border border-slate-700 px-2 py-1 text-right w-32">रक्कम (₹)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">१. वसूल भागभांडवल (Paid-up Capital)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.paidUpCapital)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">२. राखीव निधी (Statutory Reserve Fund)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.reserveFund)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">३. इमारत निधी (Building Fund)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.buildingFund)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">४. संशयित व बुडीत कर्ज निधी (BDDR)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.bddrFund)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">५. इतर सर्व निधी (Other Funds)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.otherFunds)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">६. संचित तोटा (Accumulated Loss)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.accumulatedLoss)}</td>
                </tr>
                <tr className="bg-slate-100 font-bold">
                  <td className="border border-slate-700 px-2 py-1">स्वनिधी (Owned Funds = १+२+३ - ६)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.svanidhi)}</td>
                </tr>
                <tr className="bg-slate-100 font-bold">
                  <td className="border border-slate-700 px-2 py-1">नियम ३५ कमाल उचल मर्यादा (१२ पट)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.borrowingLimit)}</td>
                </tr>
              </tbody>
            </table>

            {/* 2B: Deposits Breakdown */}
            <table className="w-full border-collapse border border-slate-700 text-[10px]">
              <thead>
                <tr className="bg-slate-100 font-bold">
                  <th className="border border-slate-700 px-2 py-1 text-left">ब) ठेवींचे प्रकार व बाहेरील कर्जे</th>
                  <th className="border border-slate-700 px-2 py-1 text-right w-32">रक्कम (₹)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">१. मुदत ठेवी (Fixed Deposits - FD)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.deposits?.fdAmount)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">२. बचत खात्यातील ठेवी (Saving Deposits)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.deposits?.savingAmount)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">३. आवर्ती ठेव (Recurring Deposits - RD)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.deposits?.rdAmount)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">४. दैनिक / पिग्मी ठेव (Pigmy Deposits)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.deposits?.pigmyAmount)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">५. चालू खाते व इतर ठेवी (Current/Other)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.deposits?.currentAmount)}</td>
                </tr>
                <tr className="bg-slate-100 font-bold">
                  <td className="border border-slate-700 px-2 py-1">एकूण सर्व प्रकारच्या ठेवी (Total Deposits)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.deposits?.totalDeposits)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">बाहेरील कर्ज रक्कम (DCCB / इतर बँका)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.externalBorrowings)}</td>
                </tr>
                <tr className="bg-slate-100 font-bold">
                  <td className="border border-slate-700 px-2 py-1">
                    प्रत्यक्ष एकूण देयता ({capitalDeposits.isWithinBorrowingLimit ? 'मर्यादेत सुरक्षित' : 'मर्यादा ओलांडली'})
                  </td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(capitalDeposits.actualLiability)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* 2C: Deposit Slabs */}
          <table className="w-full border-collapse border border-slate-700 text-[10px] mt-1.5">
            <thead>
              <tr className="bg-slate-100 font-bold">
                <th className="border border-slate-700 px-2 py-1 text-center w-12">अ.क्र.</th>
                <th className="border border-slate-700 px-2 py-1 text-left">क) ठेवींचे आकारमान स्लॅब वर्गीकरण</th>
                <th className="border border-slate-700 px-2 py-1 text-right w-32">खातेदार संख्या</th>
                <th className="border border-slate-700 px-2 py-1 text-right w-40">एकूण ठेव रक्कम (₹)</th>
              </tr>
            </thead>
            <tbody>
              {[
                { key: 'slab1', label: 'रु. १,००,००० पर्यंत' },
                { key: 'slab2', label: 'रु. १,००,००१ ते २,००,०००' },
                { key: 'slab3', label: 'रु. २,००,००१ ते ३,००,०००' },
                { key: 'slab4', label: 'रु. ३,००,००१ ते ४,००,०००' },
                { key: 'slab5', label: 'रु. ४,००,००१ ते ५,००,०००' },
                { key: 'slab6', label: 'रु. ५,००,००० पेक्षा जास्त' },
              ].map((s, idx) => (
                <tr key={s.key}>
                  <td className="border border-slate-700 px-2 py-0.5 text-center font-mono">{idx + 1}</td>
                  <td className="border border-slate-700 px-2 py-0.5">{s.label}</td>
                  <td className="border border-slate-700 px-2 py-0.5 text-right font-mono">{fmtInt(capitalDeposits.slabs?.[s.key]?.count || 0)}</td>
                  <td className="border border-slate-700 px-2 py-0.5 text-right font-mono">{fmt(capitalDeposits.slabs?.[s.key]?.amount || 0)}</td>
                </tr>
              ))}
              <tr className="bg-slate-100 font-bold">
                <td colSpan={2} className="border border-slate-700 px-2 py-1 text-right">स्लॅब एकूण बेरीज</td>
                <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmtInt(totalSlabDepositors)}</td>
                <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(totalSlabDepositAmount)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* SECTION 3: कर्ज व वसुली */}
        <div className="mis-print-section mb-3">
          <div className="bg-slate-800 text-white font-bold px-2 py-1 text-[10.5px] flex justify-between items-center">
            <span>विभाग ३ : कर्ज व वसुली (Loans, Overdue & Legal Action)</span>
            <span className="font-mono text-[9.5px] opacity-90">रकाना ४३ ते ६१</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1.5">
            <table className="w-full border-collapse border border-slate-700 text-[10px]">
              <thead>
                <tr className="bg-slate-100 font-bold">
                  <th className="border border-slate-700 px-2 py-1 text-left">अ) येणे कर्ज व थकबाकी तपशील</th>
                  <th className="border border-slate-700 px-2 py-1 text-right w-32">रक्कम (₹) / %</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">१. मूळ सभासदांकडून येणे कर्ज</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.regularBorrowersAmount)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">२. नाममात्र सभासदांकडून येणे कर्ज</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.nominalBorrowersAmount)}</td>
                </tr>
                <tr className="bg-slate-100 font-bold">
                  <td className="border border-slate-700 px-2 py-1">एकूण येणे कर्ज बाकी (Total Loans)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.totalLoansAmount)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">एकूण थकबाकी रक्कम (Total Overdue)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.overdueAmount)}</td>
                </tr>
                <tr className="bg-slate-100 font-bold">
                  <td className="border border-slate-700 px-2 py-1">थकबाकी टक्केवारी (Overdue %)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{loansRecovery.overduePercentage}%</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">तारणी कर्ज रक्कम (Secured Loans)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.securedLoansAmount)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">विनातारणी कर्ज रक्कम (Unsecured Loans)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.unsecuredLoansAmount)}</td>
                </tr>
              </tbody>
            </table>

            <table className="w-full border-collapse border border-slate-700 text-[10px]">
              <thead>
                <tr className="bg-slate-100 font-bold">
                  <th className="border border-slate-700 px-2 py-1 text-left">ब) कायदेशीर कारवाई (कलम १०१ व ९१)</th>
                  <th className="border border-slate-700 px-2 py-1 text-right w-16">संख्या</th>
                  <th className="border border-slate-700 px-2 py-1 text-right w-28">रक्कम (₹)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">कलम १०१ दाखल प्रस्ताव</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmtInt(loansRecovery.sec101?.filedCount || 0)}</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.sec101?.filedAmount || 0)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">कलम १०१ मिळालेले दाखले</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmtInt(loansRecovery.sec101?.obtainedCount || 0)}</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.sec101?.obtainedAmount || 0)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">कलम ९१ दाखल दावे (सहकार न्यायालय)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmtInt(loansRecovery.sec91?.filedCount || 0)}</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.sec91?.filedAmount || 0)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">जप्ती व अंमलबजावणी झालेले दाखले</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmtInt(loansRecovery.execution?.executedCount || 0)}</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(loansRecovery.execution?.executedAmount || 0)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* SECTION 4: गुंतवणूक */}
        <div className="mis-print-section mb-3">
          <div className="bg-slate-800 text-white font-bold px-2 py-1 text-[10.5px] flex justify-between items-center">
            <span>विभाग ४ : गुंतवणूक व तरल मालमत्ता (Investments & Liquid Assets)</span>
            <span className="font-mono text-[9.5px] opacity-90">रकाना ६२ ते ७२</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1.5">
            <table className="w-full border-collapse border border-slate-700 text-[10px]">
              <thead>
                <tr className="bg-slate-100 font-bold">
                  <th className="border border-slate-700 px-2 py-1 text-left">अ) रोख व तरल शिल्लक</th>
                  <th className="border border-slate-700 px-2 py-1 text-right w-32">रक्कम (₹)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">१. प्रत्यक्ष रोख शिल्लक (Cash in Hand)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.cashInHand)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">२. बँकांमधील बचत खाती (Bank Savings)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.bankSavings)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">३. बँकांमधील चालू खाती (Bank Current)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.bankCurrent)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">४. राखीव निधीची स्वतंत्र गुंतवणूक</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.reserveFundInvestments)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">५. इमारत निधीची स्वतंत्र गुंतवणूक</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.buildingFundInvestments)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">६. बँक अधिकर्ष / कॅश क्रेडिट (Bank OD / CC)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.bankOd || 0)}</td>
                </tr>
                <tr className="bg-slate-100 font-bold">
                  <td className="border border-slate-700 px-2 py-1">एकूण रोख व बँक तरल शिल्लक (१+२+३)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(totalLiquidCashAndBank)}</td>
                </tr>
              </tbody>
            </table>

            <table className="w-full border-collapse border border-slate-700 text-[10px]">
              <thead>
                <tr className="bg-slate-100 font-bold">
                  <th className="border border-slate-700 px-2 py-1 text-left">ब) संस्थानिहाय गुंतवणूक</th>
                  <th className="border border-slate-700 px-2 py-1 text-right w-32">रक्कम (₹)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">१. महाराष्ट्र राज्य सहकारी बँक (MSC Bank)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.institutions?.mscBank || 0)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">२. जिल्हा मध्यवर्ती सहकारी बँक (DCCB)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.institutions?.dccBank || 0)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">३. नागरी सहकारी बँका (Urban Co-op Banks)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.institutions?.urbanBanks || 0)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">४. राष्ट्रीयकृत बँका (Nationalized Banks)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.institutions?.nationalizedBanks || 0)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">५. खाजगी बँका (Private Banks)</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(investments.institutions?.privateBanks || 0)}</td>
                </tr>
                <tr>
                  <td className="border border-slate-700 px-2 py-1">६. ग्रामीण बँका / शासकीय रोखे / इतर संस्था</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">
                    {fmt(Number(investments.institutions?.rrbBanks || 0) + Number(investments.institutions?.otherInstitutions || 0))}
                  </td>
                </tr>
                <tr className="bg-slate-100 font-bold">
                  <td className="border border-slate-700 px-2 py-1">एकूण संस्थानिहाय गुंतवणूक</td>
                  <td className="border border-slate-700 px-2 py-1 text-right font-mono">{fmt(totalInstitutionInvestments)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* SECTION 5: आर्थिक मापदंड व गुणोत्तरे */}
        <div className="mis-print-section mb-3">
          <div className="bg-slate-800 text-white font-bold px-2 py-1 text-[10.5px] flex justify-between items-center">
            <span>विभाग ५ : आर्थिक मापदंड व गुणोत्तरे (Financial Ratios & Standards)</span>
            <span className="font-mono text-[9.5px] opacity-90">रकाना ७३ ते ८५</span>
          </div>
          <table className="w-full border-collapse border border-slate-700 text-[10px]">
            <tbody>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50 w-[28%]">C.R.R. रोख तरलता (विहित १%–५%)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono font-bold w-[22%]">
                  {financialRatios.crr}% ({financialRatios.crr >= 1 && financialRatios.crr <= 5 ? 'निकष पूर्ण' : 'पुनरावलोकन'})
                </td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50 w-[28%]">S.L.R. वैधानिक तरलता (विहित २५%–४०%)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono font-bold w-[22%]">
                  {financialRatios.slr}% ({financialRatios.slr >= 25 && financialRatios.slr <= 40 ? 'निकष पूर्ण' : 'पुनरावलोकन'})
                </td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">C.D. Ratio कर्ज-ठेव प्रमाण (कमाल ७०%)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono font-bold">
                  {financialRatios.cdRatio}% ({financialRatios.cdRatio <= 70 ? 'योग्य' : 'ओलांडले'})
                </td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">C.R.A.R. भांडवल पर्याप्तता (किमान ९%)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono font-bold">
                  {financialRatios.crar}% ({financialRatios.crar >= 9 ? 'मजबूत' : 'अपुरे'})
                </td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">ढोबळ एन.पी.ए. (Gross NPA %)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono">{financialRatios.grossNpa}%</td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">निव्वळ एन.पी.ए. (Net NPA %)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono">{financialRatios.netNpa}%</td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">आस्थापना खर्च प्रमाण (कमाल ३%)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono">{financialRatios.establishmentCostPercent}%</td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">ठेवींचा महत्तम व्याजदर (%)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono">{financialRatios.maxDepositRate}%</td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">तारणी कर्जाचा व्याजदर (%)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono">{financialRatios.securedLoanRate}%</td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">विनातारणी कर्जाचा व्याजदर (%)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono">{financialRatios.unsecuredLoanRate}%</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* SECTION 6: अंशदान योजना */}
        <div className="mis-print-section mb-3">
          <div className="bg-slate-800 text-white font-bold px-2 py-1 text-[10.5px] flex justify-between items-center">
            <span>विभाग ६ : नियामक मंडळ अंशदान योजना (Regulatory Board Contribution Scheme)</span>
            <span className="font-mono text-[9.5px] opacity-90">रकाना ८६ ते ९०</span>
          </div>
          <table className="w-full border-collapse border border-slate-700 text-[10px]">
            <tbody>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50 w-[28%]">अंशदान योजना पात्रता निष्कर्ष</td>
                <td className="border border-slate-700 px-2 py-1 font-bold w-[22%]">
                  {contribution.isEligible ? '✔ पात्र (Eligible)' : '✖ अपात्र (Ineligible)'}
                </td>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50 w-[28%]">३१ मार्च अखेर एकूण ठेवी (₹)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono font-bold text-right w-[22%]">
                  {fmt(contribution.totalDepositsMarch31)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">अंशदान दर</td>
                <td className="border border-slate-700 px-2 py-1">१० पैसे प्रति १०० रु. ठेवी (०.१%)</td>
                <td className="border border-slate-700 px-2 py-1 font-bold bg-slate-100">वार्षिक देय अंशदान रक्कम (₹)</td>
                <td className="border border-slate-700 px-2 py-1 font-mono font-bold text-right bg-slate-100">
                  {fmt(contribution.contributionPayableAmount)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">चलान / UTR क्रमांक (भरणा केल्यास)</td>
                <td colSpan={3} className="border border-slate-700 px-2 py-1 font-mono">
                  {contribution.challanUtrNo || '-'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* SECTION 7: इतर माहिती व स्वयंघोषणा */}
        <div className="mis-print-section mb-4">
          <div className="bg-slate-800 text-white font-bold px-2 py-1 text-[10.5px] flex justify-between items-center">
            <span>विभाग ७ : इतर माहिती व स्वयंघोषणा (Other Information & Self-Declaration)</span>
            <span className="font-mono text-[9.5px] opacity-90">रकाना ९१ ते ९६</span>
          </div>
          <table className="w-full border-collapse border border-slate-700 text-[10px]">
            <tbody>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50 w-[34%]">ठेवी व कर्जव्यतिरिक्त इतर व्यवसाय तपशील</td>
                <td className="border border-slate-700 px-2 py-1">{other.otherBusiness || '-'}</td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">खरेदी-विक्री किंवा व्यापाराची माहिती</td>
                <td className="border border-slate-700 px-2 py-1">{other.tradingDetails || '-'}</td>
              </tr>
              <tr>
                <td className="border border-slate-700 px-2 py-1 font-semibold bg-slate-50">वापरासाठी नसलेली अनावश्यक स्थावर मालमत्ता</td>
                <td className="border border-slate-700 px-2 py-1">{other.unnecessaryProperty || '-'}</td>
              </tr>
              <tr>
                <td colSpan={2} className="border border-slate-700 px-2.5 py-2 bg-slate-50/70">
                  <div className="font-bold text-gray-900 mb-1">
                    स्वयंघोषणा प्रमाणपत्र ({other.isDeclared ? '✔ प्रमाणित व मान्य' : 'प्रलंबित'}):
                  </div>
                  <p className="text-[10px] leading-relaxed text-gray-800">
                    मी याद्वारे प्रमाणित करतो/करते की, वरील सर्व ७ विभागांमध्ये दिलेली माहिती आमच्या संस्थेच्या अधिकृत ताळेबंद, नफा-तोटा पत्रक, वैधानिक लेखापरीक्षण अहवाल व सीबीएस (CBS) सिस्टीममधील अधिकृत नोंदींवरून तंतोतंत बरोबर व अचूक भरलेली आहे. यामध्ये कोणतीही असत्य माहिती दिलेली नाही.
                  </p>
                  <div className="flex flex-wrap justify-between items-center gap-2 mt-2 pt-1.5 border-t border-slate-300 font-semibold">
                    <span>घोषणा दिनांक: {fmtDate(other.declarationDate)}</span>
                    <span>स्वाक्षरीकर्ता पदनाम: {other.signatoryDesignation || '-'}</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Print Signatures Block (Official CBS 4-Tier) */}
        <div className="mis-print-section mt-10 pt-3 text-[10.5px]">
          <div className="grid grid-cols-4 gap-4 text-center">
            <div>
              <div className="h-11"></div>
              <div className="font-bold border-t border-slate-800 pt-1">अध्यक्ष</div>
              <div className="text-[9.5px] text-gray-600">{sansthaInfo.sansthaName}</div>
            </div>
            <div>
              <div className="h-11"></div>
              <div className="font-bold border-t border-slate-800 pt-1">उपाध्यक्ष</div>
              <div className="text-[9.5px] text-gray-600">{sansthaInfo.sansthaName}</div>
            </div>
            <div>
              <div className="h-11"></div>
              <div className="font-bold border-t border-slate-800 pt-1">मानद सचिव / संचालक</div>
              <div className="text-[9.5px] text-gray-600">{sansthaInfo.sansthaName}</div>
            </div>
            <div>
              <div className="h-11"></div>
              <div className="font-bold border-t border-slate-800 pt-1">मुख्य कार्यकारी अधिकारी / व्यवस्थापक</div>
              <div className="text-[9.5px] text-gray-600">{sansthaInfo.sansthaName}</div>
            </div>
          </div>
          <div className="text-[9px] text-gray-500 text-center mt-5 border-t border-dashed border-slate-300 pt-1.5">
            हा अहवाल SmartBanking Core Banking System द्वारे दिनांक {new Date().toLocaleDateString('en-GB')} रोजी तयार करण्यात आला असून संगणकीय अधिकृत प्रत आहे.
          </div>
        </div>
      </div>
    </div>
  );
}
