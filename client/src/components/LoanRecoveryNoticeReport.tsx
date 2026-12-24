import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import { useAuth, useBusinessDate } from '../context/AuthContext';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  formatDateDmy,
  getPdfAuthHeaders,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface LoanRecoveryNoticeReportProps {
  onClose?: () => void;
}

interface SansthaDetails {
  sansthaID?: number;
  sansthaName?: string;
  address?: string;
  village?: string;
  taluka?: string;
  district?: string;
  pinCode?: string;
  registrationNo?: string;
  registrationDate?: string;
  phoneNo?: string;
  contactNo?: string;
}

const unitsMarathi = ['', 'एक', 'दोन', 'तीन', 'चार', 'पाच', 'सहा', 'सात', 'आठ', 'नऊ', 'दहा',
  'अकरा', 'बारा', 'तेरा', 'चौदा', 'पंधरा', 'सोळा', 'सतरा', 'अठरा', 'एकोणीस'];

const tensMarathi: { [key: number]: string } = {
  20: 'वीस', 21: 'एकवीस', 22: 'बावीस', 23: 'तेवीस', 24: 'चोवीस', 25: 'पंचवीस', 26: 'सव्व्हीस', 27: 'सत्तावीस', 28: 'अठ्ठावीस', 29: 'एकोणतीस',
  30: 'तीस', 31: 'एकतीस', 32: 'बत्तीस', 33: 'तेत्तीस', 34: 'चौतीस', 35: 'पस्तीस', 36: 'छत्तीस', 37: 'सदतीस', 38: 'अडतीस', 39: 'एकोणचाळीस',
  40: 'चाळीस', 41: 'एकचाळीस', 42: 'बेचाळीस', 43: 'त्रेचाळीस', 44: 'चौचाळीस', 45: 'पंचेचाळीस', 46: 'शेचाळीस', 47: 'सतचाळीस', 48: 'अडचाळीस', 49: 'एकोणपन्नास',
  50: 'पन्नास', 51: 'एकपन्न', 52: 'बावन्न', 53: 'त्रेपन्न', 54: 'चौपन्न', 55: 'पंचावन्न', 56: 'छप्पन्न', 57: 'सत्तावन्न', 58: 'अठ्ठावन्न', 59: 'एकोणसाठ',
  60: 'साठ', 61: 'एकसाठ', 62: 'बासाठ', 63: 'त्रेसष्ट', 64: 'चौसष्ट', 65: 'पाचसष्ट', 66: 'सहसष्ट', 67: 'सदुसष्ट', 68: 'अडुसष्ट', 69: 'एकोणत्तर',
  70: 'सत्तर', 71: 'एकहत्तर', 72: 'बाहत्तर', 73: 'त्र्याहत्तर', 74: 'चौऱ्याहत्तर', 75: 'पंच्याहत्तर', 76: 'शहात्तर', 77: 'सतहत्तर', 78: 'अठ्ठ्याहत्तर', 79: 'एकोणऐंशी',
  80: 'ऐंशी', 81: 'एक्याऐंशी', 82: 'ब्याऐंशी', 83: 'त्र्याऐंशी', 84: 'चौऱ्याऐंशी', 85: 'पंच्याऐंशी', 86: 'शहाऐंशी', 87: 'सत्त्याऐंशी', 88: 'अठ्ठ्याऐंशी', 89: 'एकॉण्णवऊ',
  90: 'नव्वद', 91: 'एक्याण्णव', 92: 'ब्याण्णव', 93: 'त्र्याण्णव', 94: 'चौऱ्याण्णव', 95: 'पंच्याण्णव', 96: 'शहाण्णव', 97: 'सत्त्याण्णव', 98: 'अठ्ठ्याण्णव', 99: 'नव्व्याण्णव'
};

function numToMarathiWordsLessThanThousand(n: number): string {
  let str = '';
  if (n >= 100) {
    const hundredDigit = Math.floor(n / 100);
    str += (unitsMarathi[hundredDigit] || '') + ' शे ';
    n %= 100;
  }
  if (n > 0) {
    if (n < 20) {
      str += unitsMarathi[n];
    } else {
      str += tensMarathi[n] || (unitsMarathi[Math.floor(n / 10) * 10] + ' ' + unitsMarathi[n % 10]);
    }
  }
  return str.trim();
}

function amountToMarathiWords(num: number): string {
  if (!num || num === 0) return 'शून्य रुपये फक्त';
  let n = Math.floor(num);
  let result = '';
  if (n >= 10000000) {
    const crore = Math.floor(n / 10000000);
    result += numToMarathiWordsLessThanThousand(crore) + ' कोटी ';
    n %= 10000000;
  }
  if (n >= 100000) {
    const lakh = Math.floor(n / 100000);
    result += numToMarathiWordsLessThanThousand(lakh) + ' लाख ';
    n %= 100000;
  }
  if (n >= 1000) {
    const thousand = Math.floor(n / 1000);
    result += numToMarathiWordsLessThanThousand(thousand) + ' हजार ';
    n %= 1000;
  }
  if (n > 0) {
    result += numToMarathiWordsLessThanThousand(n);
  }
  return 'अक्षरी रुपये ' + result.trim() + ' फक्त';
}

const getPersonAddress = (person: any): string => {
  if (!person) return '';
  const m = person.customer || person.member || person;
  const parts: string[] = [];
  if (m.address) parts.push(m.address.trim());
  if (m.village && !m.address?.toLowerCase().includes(m.village.toLowerCase())) parts.push(m.village.trim());
  if (m.taluka && !m.address?.toLowerCase().includes(m.taluka.toLowerCase())) parts.push(`ता. ${m.taluka.trim()}`);
  if (m.district && !m.address?.toLowerCase().includes(m.district.toLowerCase())) parts.push(`जि. ${m.district.trim()}`);
  return parts.join(', ');
};

const getPersonFullName = (person: any): string => {
  if (!person) return '';
  return `${person.firstName || person.name || ''} ${person.middleName ? person.middleName + ' ' : ''}${person.lastName || ''}`.trim();
};

export default function LoanRecoveryNoticeReport({ onClose }: LoanRecoveryNoticeReportProps = {}) {
  const { user } = useAuth();
  const businessDate = useBusinessDate();

  const [sanstha, setSanstha] = useState<SansthaDetails | null>(null);
  const [loanAccounts, setLoanAccounts] = useState<any[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [selectedAccount, setSelectedAccount] = useState<any>(null);
  const [guarantors, setGuarantors] = useState<any[]>([]);

  // Notice Form Inputs
  const [noticeDate, setNoticeDate] = useState<string>(businessDate);
  const [customInterest, setCustomInterest] = useState<string>('');
  const [otherExpenses, setOtherExpenses] = useState<number>(500);
  const [deadlineDays, setDeadlineDays] = useState<number>(7);
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');

  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('LoanRecoveryNotice.pdf');
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (businessDate) setNoticeDate(businessDate);
  }, [businessDate]);

  useEffect(() => {
    fetchSansthaDetails();
    fetchLoanAccounts();
  }, []);

  const fetchSansthaDetails = async () => {
    try {
      const res = await axios.get('/api/SansthaDetails', { headers: getPdfAuthHeaders(user?.token) });
      if (res.data && Array.isArray(res.data) && res.data.length > 0) {
        setSanstha(res.data[0]);
      } else if (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
        setSanstha(res.data);
      }
    } catch (err) {
      console.error('Failed to fetch sanstha details', err);
    }
  };

  const fetchLoanAccounts = async () => {
    try {
      const res = await axios.get('/api/LoanAccounts?ignoreSessionCutoff=true', {
        headers: getPdfAuthHeaders(user?.token)
      });
      if (Array.isArray(res.data)) setLoanAccounts(res.data);
    } catch (err) {
      console.error('Error fetching loan accounts', err);
    }
  };

  const handleAccountSelect = async (accIdStr: string) => {
    setSelectedAccountId(accIdStr);
    setCustomInterest('');
    if (!accIdStr) {
      setSelectedAccount(null);
      setGuarantors([]);
      return;
    }

    const accId = parseInt(accIdStr, 10);
    const acc = loanAccounts.find((a: any) => a.loanAccountID === accId);
    setSelectedAccount(acc || null);

    if (acc) {
      try {
        const detailsRes = await axios.get(`/api/LoanAccounts/${accId}/AccountDetailsAndSchedule`, {
          headers: getPdfAuthHeaders(user?.token)
        });
        if (detailsRes.data) {
          setSelectedAccount((prev: any) => ({ ...prev, ...detailsRes.data }));
        }
      } catch (err) {
        console.error('Failed to fetch detailed account info', err);
      }

      try {
        const appId = acc.loanApplicationID || acc.applicationID;
        if (appId) {
          const gRes = await axios.get(`/api/LoanApplications/${appId}`, {
            headers: getPdfAuthHeaders(user?.token)
          });
          setGuarantors(gRes.data?.guarantors || []);
        } else {
          setGuarantors([]);
        }
      } catch (err) {
        console.error('Failed to fetch guarantors', err);
      }
    }
  };

  const overdueLoanAccounts = loanAccounts.filter((a: any) => {
    const pBal = a.principalBalance ?? a.sanctionedAmount ?? 0;
    const iBal = a.interestBalance ?? a.overdueInterestBalance ?? 0;
    const totalDue = pBal + iBal;
    const isClosed = a.status === 'Closed' || a.status === 'Nil' || a.status === 'Paid' || a.isClosed === true;
    return !isClosed && totalDue > 0;
  });

  const principalDue = selectedAccount?.currentPrincipalBalance ?? selectedAccount?.principalBalance ?? selectedAccount?.sanctionedAmount ?? 0;

  const getAutoCalculatedInterest = (): number => {
    if (!selectedAccount) return 0;
    const directInt =
      selectedAccount.currentInterestBalance ??
      selectedAccount.interestBalance ??
      selectedAccount.currentOverdueInterestBalance ??
      selectedAccount.overdueInterestBalance ??
      selectedAccount.outstandingInterest ??
      selectedAccount.interestDue ??
      0;
    if (directInt > 0) return directInt;

    if (Array.isArray(selectedAccount.schedule) && selectedAccount.schedule.length > 0) {
      const noticeD = new Date(noticeDate);
      const scheduleInt = selectedAccount.schedule.reduce((sum: number, s: any) => {
        const dStr = s.dueDate || s.date;
        if (dStr && new Date(dStr) <= noticeD) return sum + (s.interestAmount || s.interest || 0);
        return sum;
      }, 0);
      if (scheduleInt > 0) return Math.round(scheduleInt);
    }

    const p = principalDue;
    const rate = selectedAccount.loanRate?.interestRate ?? selectedAccount.interestRate ?? 0;
    const startDateStr = selectedAccount.loanDisbursementDate || selectedAccount.openingDate;
    if (p > 0 && rate > 0 && startDateStr) {
      const startDate = new Date(startDateStr);
      const noticeD = new Date(noticeDate);
      const diffTime = Math.max(0, noticeD.getTime() - startDate.getTime());
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      if (diffDays > 0) return Math.round((p * rate * diffDays) / (365 * 100));
    }
    return 0;
  };

  const autoInterest = getAutoCalculatedInterest();
  const interestDue = customInterest !== '' ? (parseFloat(customInterest) || 0) : autoInterest;
  const totalPayable = principalDue + interestDue + (otherExpenses || 0);

  const getCleanSansthaAddress = () => {
    if (!sanstha) return '';
    const parts: string[] = [];
    if (sanstha.address) parts.push(sanstha.address.trim());
    if (sanstha.village && !sanstha.address?.toLowerCase().includes(sanstha.village.toLowerCase())) parts.push(sanstha.village.trim());
    if (sanstha.taluka && !sanstha.address?.toLowerCase().includes(sanstha.taluka.toLowerCase())) parts.push(`ता. ${sanstha.taluka.trim()}`);
    if (sanstha.district && !sanstha.address?.toLowerCase().includes(sanstha.district.toLowerCase())) parts.push(`जि. ${sanstha.district.trim()}`);
    let fullAddr = parts.join(', ');
    if (sanstha.pinCode) fullAddr += ` - ${sanstha.pinCode}`;
    const phone = sanstha.contactNo || sanstha.phoneNo;
    if (phone) fullAddr += ` | संपर्क: ${phone}`;
    return fullAddr;
  };

  useEffect(() => {
    if (!selectedAccount) {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = null;
      }
      setPdfUrl(null);
      return;
    }

    let active = true;
    const renderPdf = async () => {
      setPdfLoading(true);
      setPdfError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const borrower = selectedAccount.customer || selectedAccount.member;
        const guarantor1 = guarantors.length > 0 ? (guarantors[0]?.customer || guarantors[0]?.member || guarantors[0]) : (selectedAccount.guarantor1Customer || null);
        const guarantor2 = guarantors.length > 1 ? (guarantors[1]?.customer || guarantors[1]?.member || guarantors[1]) : (selectedAccount.guarantor2Customer || null);
        const coBorrower = selectedAccount.coCustomer || selectedAccount.coCustomer2 || selectedAccount.coMember || selectedAccount.coBorrower || null;

        const payload = {
          sansthaName: sanstha?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          sansthaAddressLine: getCleanSansthaAddress(),
          regNo: sanstha?.registrationNo || '-',
          regDate: sanstha?.registrationDate ? formatDateDmy(sanstha.registrationDate) : '-',
          headerTaluka: sanstha?.taluka ? `ता. ${sanstha.taluka}` : '',
          headerDistrict: sanstha?.district ? `जि. ${sanstha.district}` : '',
          noticeDate,
          loanAccountNo: selectedAccount.loanAccountNo || '-',
          loanSchemeName: selectedAccount.loanRate?.shortName || selectedAccount.loanRate?.loanType || 'कर्ज',
          disbursementDate: selectedAccount.loanDisbursementDate || selectedAccount.openingDate || '',
          sanctionedAmount: selectedAccount.sanctionedAmount || 0,
          principalDue,
          interestDue,
          otherExpenses: otherExpenses || 0,
          totalPayable,
          totalPayableInWords: amountToMarathiWords(totalPayable),
          deadlineDays: deadlineDays || 7,
          borrowerName: getPersonFullName(borrower) || '-',
          borrowerShortName: borrower ? `${borrower.firstName || ''} ${borrower.lastName || ''}`.trim() : '',
          borrowerAddress: borrower
            ? `${borrower.address || ''}${borrower.village ? `, रा. ${borrower.village}` : ''}${borrower.taluka ? `, ता. ${borrower.taluka}` : ''}${borrower.district ? `, जि. ${borrower.district}` : ''}`.replace(/^,\s*/, '')
            : '',
          guarantor1Name: getPersonFullName(guarantor1),
          guarantor1Address: getPersonAddress(guarantor1),
          guarantor2Name: getPersonFullName(guarantor2),
          guarantor2Address: getPersonAddress(guarantor2),
          coBorrowerName: getPersonFullName(coBorrower),
          coBorrowerAddress: getPersonAddress(coBorrower),
          format,
          orientation
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/LoanRecoveryNotice', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        setPdfFilename(`LoanRecoveryNotice_${selectedAccount.loanAccountNo || 'Notice'}_${format}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setPdfError(err.message);
          toast.error(err.message);
        } else {
          setPdfError(err?.message || 'कर्ज वसुली नोटीस PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setPdfLoading(false);
      }
    };

    renderPdf();
    return () => { active = false; };
  }, [selectedAccount, guarantors, noticeDate, customInterest, otherExpenses, deadlineDays, paperPreset, sanstha, reloadTick]);

  const toolbarControls = (
    <>
      <select
        value={selectedAccountId}
        onChange={(e) => handleAccountSelect(e.target.value)}
        className="h-6 w-64 border border-white/40 rounded px-1.5 text-[11px] font-semibold bg-white text-slate-900 focus:outline-none shrink-0"
        title="थकीत कर्ज खाते निवडा"
      >
        <option value="">-- कर्ज खाते / सभासद निवडा --</option>
        {overdueLoanAccounts.map((a: any) => {
          const pBal = a.principalBalance ?? a.sanctionedAmount ?? 0;
          const iBal = a.interestBalance ?? a.overdueInterestBalance ?? 0;
          const tot = pBal + iBal;
          const b = a.customer || a.member;
          const name = b ? `${b.firstName || ''} ${b.lastName || ''}`.trim() : 'खातेदार';
          const cif = a.customer?.cifNo ? `[${a.customer.cifNo}] ` : '';
          return (
            <option key={a.loanAccountID} value={String(a.loanAccountID)}>
              {a.loanAccountNo} - {cif}{name} (₹{tot.toLocaleString('en-IN')})
            </option>
          );
        })}
      </select>

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0" title="नोटीस दिनांक">
        <span className="text-[10px] text-slate-600 font-bold">दि.</span>
        <CbsDateInput
          maxToday
          value={noticeDate}
          onChange={(e) => setNoticeDate(e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]"
        />
      </div>

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1.5 h-6 shrink-0" title="व्याज रक्कम (रु.)">
        <span className="text-[10px] text-slate-600 font-bold">व्याज</span>
        <input
          type="number"
          value={customInterest !== '' ? customInterest : (autoInterest || '')}
          onChange={(e) => setCustomInterest(e.target.value)}
          placeholder={autoInterest ? String(autoInterest) : '0'}
          className="h-5 w-16 text-[11px] font-bold text-amber-800 bg-transparent focus:outline-none"
        />
      </div>

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1.5 h-6 shrink-0" title="इतर नोटीस खर्च (रु.)">
        <span className="text-[10px] text-slate-600 font-bold">खर्च</span>
        <input
          type="number"
          value={otherExpenses}
          onChange={(e) => setOtherExpenses(parseFloat(e.target.value) || 0)}
          className="h-5 w-14 text-[11px] font-bold text-slate-900 bg-transparent focus:outline-none"
        />
      </div>

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1.5 h-6 shrink-0" title="फेड मुदत (दिवस)">
        <span className="text-[10px] text-slate-600 font-bold">मुदत</span>
        <input
          type="number"
          value={deadlineDays}
          onChange={(e) => setDeadlineDays(parseInt(e.target.value, 10) || 7)}
          min={1}
          max={90}
          className="h-5 w-10 text-[11px] font-bold text-slate-900 bg-transparent focus:outline-none"
        />
      </div>

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="legal-portrait">Legal पोर्ट्रेट</option>
      </select>
    </>
  );

  return (
    <CbsQuestPdfReportViewer
      title="लवादपूर्व कर्ज फेडीची नोटीस"
      pdfUrl={pdfUrl}
      filename={pdfFilename}
      loading={pdfLoading}
      loadingText="कर्ज वसुली नोटीस QuestPDF तयार होत आहे..."
      error={pdfError}
      onView={() => setReloadTick((t) => t + 1)}
      hasData={Boolean(selectedAccount)}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
