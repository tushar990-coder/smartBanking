import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Calculator,
  Calendar,
  Percent,
  IndianRupee,
  Plus,
  Trash2,
  Printer,
  RotateCcw,
  Sparkles,
  TrendingUp,
  PiggyBank,
  Landmark,
  History,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Delete,
  Undo2,
  Table2,
  X,
  CheckCircle2
} from 'lucide-react';
import CbsDateInput from './common/CbsDateInput';
import CbsFormCloseButton from './common/CbsFormCloseButton';
import { useAuth } from '../context/AuthContext';

type CalcTab = 'reducing' | 'loan' | 'deposit' | 'standard';

interface ReducingRow {
  id: string;
  srNo: number;
  fromDate: string;
  toDate: string;
  days: number;
  principal: number;
  rate: number;
  product: number;
  interest: number;
  recovery: number;
  interestPaid: number;
}

interface CalcHistoryItem {
  id: string;
  expr: string;
  result: string;
}

interface AmortizationRow {
  month: number;
  emi: number;
  principalPart: number;
  interestPart: number;
  balance: number;
}

const MARATHI_DIGITS: Record<string, string> = {
  '0': '०',
  '1': '१',
  '2': '२',
  '3': '३',
  '4': '४',
  '5': '५',
  '6': '६',
  '7': '७',
  '8': '८',
  '9': '९'
};

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function resolveInitialDate(businessDate?: string): string {
  if (!businessDate) return getLocalTodayIso();
  const trimmed = businessDate.trim();
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const dmyMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (dmyMatch) return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
  return getLocalTodayIso();
}

function addDaysUtc(isoDate: string, days: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return dt.toISOString().slice(0, 10);
}

function addMonthsUtc(isoDate: string, months: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const [y, m, d] = parts;
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  // Clamp month-end overflow (e.g. Jan 31 + 1 month -> Feb 28/29)
  const expectedMonth = ((m - 1 + months) % 12 + 12) % 12;
  if (dt.getUTCMonth() !== expectedMonth) {
    dt.setUTCDate(0);
  }
  return dt.toISOString().slice(0, 10);
}

function calcDayDiff(fDate: string, tDate: string, both: boolean): number {
  if (!fDate || !tDate) return 0;
  const [y1, m1, d1] = fDate.split('-').map(Number);
  const [y2, m2, d2] = tDate.split('-').map(Number);
  if ([y1, m1, d1, y2, m2, d2].some(Number.isNaN)) return 0;
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  const diff = Math.floor((utc2 - utc1) / (1000 * 60 * 60 * 24));
  if (diff < 0) return 0;
  return both ? diff + 1 : diff;
}

function cleanNumber(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(10));
}

export default function InterestCalculator({ onClose }: { onClose?: () => void } = {}) {
  const { user } = useAuth();
  const defaultBizDate = useMemo(() => resolveInitialDate(user?.businessDate), [user?.businessDate]);

  const [activeTab, setActiveTab] = useState<CalcTab>('reducing');
  const [marathiDigits, setMarathiDigits] = useState<boolean>(true);

  const toMarathi = useCallback(
    (val: string | number | null | undefined): string => {
      if (val === null || val === undefined || val === '') return marathiDigits ? '०' : '0';
      const str = String(val);
      if (!marathiDigits) return str;
      return str.replace(/[0-9]/g, (d) => MARATHI_DIGITS[d] || d);
    },
    [marathiDigits]
  );

  const formatINR = useCallback(
    (num: number, decimals = 0): string => {
      const safe = Number.isFinite(num) ? num : 0;
      const formatted = safe.toLocaleString('en-IN', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      });
      return toMarathi(formatted);
    },
    [toMarathi]
  );

  const formatDateDisplay = useCallback(
    (dateStr: string): string => {
      if (!dateStr) return '-';
      const parts = dateStr.split('-');
      if (parts.length === 3) {
        return toMarathi(`${parts[2]}/${parts[1]}/${parts[0]}`);
      }
      return toMarathi(dateStr);
    },
    [toMarathi]
  );

  // =========================================================================
  // TAB 1: Reducing Interest (Product Method)
  // =========================================================================
  const [rows, setRows] = useState<ReducingRow[]>([]);
  const [rFromDate, setRFromDate] = useState<string>(defaultBizDate);
  const [rToDate, setRToDate] = useState<string>(defaultBizDate);
  const [countBothDays, setCountBothDays] = useState<boolean>(false);
  const [rPrincipal, setRPrincipal] = useState<number | ''>(50000);
  const [rRate, setRRate] = useState<number | ''>(12);
  const [rRecovery, setRRecovery] = useState<number | ''>(0);
  const [rInterestPaid, setRInterestPaid] = useState<number | ''>(0);
  const [rError, setRError] = useState<string>('');

  const rDays = useMemo(() => calcDayDiff(rFromDate, rToDate, countBothDays), [rFromDate, rToDate, countBothDays]);
  const rProduct = useMemo(() => (Number(rPrincipal) || 0) * rDays, [rPrincipal, rDays]);
  const rInterest = useMemo(() => Math.round((rProduct * (Number(rRate) || 0)) / 36500), [rProduct, rRate]);
  const isDateReversed = useMemo(() => {
    if (!rFromDate || !rToDate) return false;
    return rToDate < rFromDate;
  }, [rFromDate, rToDate]);

  const handleQuickPeriod = (months: number) => {
    if (!rFromDate) return;
    setRError('');
    setRToDate(addMonthsUtc(rFromDate, months));
  };

  const handleAddRow = () => {
    const p = Number(rPrincipal);
    const r = Number(rRate);
    if (!p || p <= 0) {
      setRError('कृपया वैध मुद्दल रक्कम प्रविष्ट करा (० पेक्षा जास्त).');
      return;
    }
    if (!r || r <= 0) {
      setRError('कृपया वैध व्याज दर प्रविष्ट करा (० पेक्षा जास्त).');
      return;
    }
    if (!rFromDate || !rToDate || rToDate < rFromDate) {
      setRError('वसूल / अखेर दिनांक हा कर्ज / सुरू दिनांकाच्या बरोबर किंवा नंतरचा असावा.');
      return;
    }

    setRError('');
    const rec = Math.max(0, Number(rRecovery) || 0);
    const intPaid = Math.max(0, Number(rInterestPaid) || 0);

    const newRow: ReducingRow = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      srNo: rows.length + 1,
      fromDate: rFromDate,
      toDate: rToDate,
      days: rDays,
      principal: p,
      rate: r,
      product: rProduct,
      interest: rInterest,
      recovery: rec,
      interestPaid: intPaid
    };

    setRows((prev) => [...prev, newRow]);

    // Auto prepare next slice (UTC-safe)
    const nextStartStr = addDaysUtc(rToDate, 1);
    setRFromDate(nextStartStr);
    setRToDate(nextStartStr);
    setRPrincipal(Math.max(0, p - rec));
    setRRecovery(0);
    setRInterestPaid(0);
  };

  const handleDeleteRow = (id: string) => {
    setRows((prev) => prev.filter((item) => item.id !== id).map((item, idx) => ({ ...item, srNo: idx + 1 })));
  };

  const handleRemoveLastRow = () => {
    if (rows.length === 0) return;
    const removed = rows[rows.length - 1];
    setRows((prev) => prev.slice(0, -1));
    setRFromDate(removed.fromDate);
    setRToDate(removed.toDate);
    setRPrincipal(removed.principal);
    setRRate(removed.rate);
    setRRecovery(removed.recovery);
    setRInterestPaid(removed.interestPaid);
    setRError('');
  };

  const handleResetInputs = () => {
    setRPrincipal(50000);
    setRRate(12);
    setRRecovery(0);
    setRInterestPaid(0);
    setRError('');
  };

  const handleClearAll = () => {
    if (rows.length > 0 && !window.confirm('घटत्या व्याजाच्या सर्व नोंदी साफ करायच्या आहेत का?')) return;
    setRows([]);
    setRFromDate(defaultBizDate);
    setRToDate(defaultBizDate);
    setRPrincipal(50000);
    setRRate(12);
    setRRecovery(0);
    setRInterestPaid(0);
    setRError('');
  };

  const handleLoadSampleData = () => {
    const sampleRows: ReducingRow[] = [
      {
        id: 'sample-1',
        srNo: 1,
        fromDate: '2025-02-28',
        toDate: '2026-03-28',
        days: 393,
        principal: 50000,
        rate: 9,
        product: 19650000,
        interest: 4845,
        recovery: 15000,
        interestPaid: 2000
      },
      {
        id: 'sample-2',
        srNo: 2,
        fromDate: '2026-03-29',
        toDate: '2026-04-01',
        days: 3,
        principal: 35000,
        rate: 12,
        product: 105000,
        interest: 35,
        recovery: 0,
        interestPaid: 0
      }
    ];
    setRows(sampleRows);
    setRFromDate('2026-04-02');
    setRToDate('2026-04-02');
    setRPrincipal(35000);
    setRRate(12);
    setRRecovery(0);
    setRInterestPaid(0);
    setRError('');
  };

  const reducingTotals = useMemo(() => {
    const totalDays = rows.reduce((sum, r) => sum + r.days, 0);
    const totalProduct = rows.reduce((sum, r) => sum + r.product, 0);
    const totalInterest = rows.reduce((sum, r) => sum + r.interest, 0);
    const totalRecovery = rows.reduce((sum, r) => sum + r.recovery, 0);
    const totalInterestPaid = rows.reduce((sum, r) => sum + r.interestPaid, 0);
    const balanceInterest = totalInterest - totalInterestPaid;
    const latestClosingPrincipal =
      rows.length > 0
        ? Math.max(0, rows[rows.length - 1].principal - rows[rows.length - 1].recovery)
        : Number(rPrincipal) || 0;
    const totalPayable = latestClosingPrincipal + Math.max(0, balanceInterest);
    return {
      totalDays,
      totalProduct,
      totalInterest,
      totalRecovery,
      totalInterestPaid,
      balanceInterest,
      latestClosingPrincipal,
      totalPayable
    };
  }, [rows, rPrincipal]);

  // =========================================================================
  // TAB 2: Loan EMI & Flat Interest
  // =========================================================================
  const [loanMode, setLoanMode] = useState<'emi' | 'flat'>('emi');
  const [lPrincipal, setLPrincipal] = useState<number>(100000);
  const [lRate, setLRate] = useState<number>(12);
  const [lTenure, setLTenure] = useState<number>(24);
  const [lUnit, setLUnit] = useState<'months' | 'years' | 'days'>('months');
  const [showSchedule, setShowSchedule] = useState<boolean>(false);

  const handleLoanModeSwitch = (mode: 'emi' | 'flat') => {
    setLoanMode(mode);
    if (mode === 'emi' && lUnit === 'days') {
      setLUnit('months');
      setLTenure(12);
    }
  };

  const loanCalc = useMemo(() => {
    const p = Math.max(0, Number(lPrincipal) || 0);
    const r = Math.max(0, Number(lRate) || 0);
    const t = Math.max(1, Number(lTenure) || 1);

    if (loanMode === 'emi') {
      const months = Math.max(1, Math.round(lUnit === 'years' ? t * 12 : t));
      const monthlyRate = r / 1200;
      const emi =
        monthlyRate === 0
          ? p / months
          : (p * monthlyRate * Math.pow(1 + monthlyRate, months)) / (Math.pow(1 + monthlyRate, months) - 1);
      const totalPayable = emi * months;
      const totalInterest = Math.max(0, totalPayable - p);
      return {
        months,
        emi,
        totalInterest,
        totalPayable,
        dailyInterest: 0,
        principalPct: totalPayable > 0 ? Math.min(100, (p / totalPayable) * 100) : 100,
        interestPct: totalPayable > 0 ? Math.max(0, (totalInterest / totalPayable) * 100) : 0
      };
    } else {
      let calcInterest = 0;
      if (lUnit === 'months') calcInterest = (p * r * t) / 1200;
      else if (lUnit === 'years') calcInterest = (p * r * t) / 100;
      else calcInterest = (p * r * t) / 36500;
      const totalPayable = p + calcInterest;
      const months = lUnit === 'months' ? t : lUnit === 'years' ? t * 12 : 0;
      const emi = months > 0 ? totalPayable / months : 0;
      const dailyInterest = (p * r) / 36500;
      return {
        months,
        emi,
        totalInterest: calcInterest,
        totalPayable,
        dailyInterest,
        principalPct: totalPayable > 0 ? Math.min(100, (p / totalPayable) * 100) : 100,
        interestPct: totalPayable > 0 ? Math.max(0, (calcInterest / totalPayable) * 100) : 0
      };
    }
  }, [loanMode, lPrincipal, lRate, lTenure, lUnit]);

  const emiSchedule = useMemo<AmortizationRow[]>(() => {
    if (loanMode !== 'emi' || !showSchedule) return [];
    const p = Math.max(0, Number(lPrincipal) || 0);
    const r = Math.max(0, Number(lRate) || 0);
    const months = Math.min(360, loanCalc.months);
    const monthlyRate = r / 1200;
    const emi = loanCalc.emi;
    let balance = p;
    const list: AmortizationRow[] = [];

    for (let m = 1; m <= months; m++) {
      const interestPart = monthlyRate === 0 ? 0 : balance * monthlyRate;
      let principalPart = emi - interestPart;
      if (m === months || principalPart > balance) {
        principalPart = balance;
      }
      balance = Math.max(0, balance - principalPart);
      list.push({
        month: m,
        emi: principalPart + interestPart,
        principalPart,
        interestPart,
        balance
      });
    }
    return list;
  }, [loanMode, showSchedule, lPrincipal, lRate, loanCalc]);

  // =========================================================================
  // TAB 3: Deposit Calculator (FD / RD)
  // =========================================================================
  const [depMode, setDepMode] = useState<'fd' | 'rd'>('fd');
  const [fdPrincipal, setFdPrincipal] = useState<number>(100000);
  const [fdRate, setFdRate] = useState<number>(8.5);
  const [fdTenure, setFdTenure] = useState<number>(12);
  const [fdUnit, setFdUnit] = useState<'months' | 'years' | 'days'>('months');
  const [fdCompounding, setFdCompounding] = useState<'quarterly' | 'monthly' | 'yearly' | 'simple'>('quarterly');

  const [rdMonthly, setRdMonthly] = useState<number>(2000);
  const [rdRate, setRdRate] = useState<number>(8);
  const [rdMonths, setRdMonths] = useState<number>(24);

  const depositCalc = useMemo(() => {
    if (depMode === 'fd') {
      const p = Math.max(0, Number(fdPrincipal) || 0);
      const r = Math.max(0, Number(fdRate) || 0);
      const t = Math.max(0, Number(fdTenure) || 0);
      const years = fdUnit === 'years' ? t : fdUnit === 'months' ? t / 12 : t / 365;
      let maturity = p;
      if (fdCompounding === 'simple') {
        maturity = p + (p * r * years) / 100;
      } else {
        const n = fdCompounding === 'quarterly' ? 4 : fdCompounding === 'monthly' ? 12 : 1;
        maturity = p * Math.pow(1 + r / (100 * n), n * years);
      }
      const interestEarned = Math.max(0, maturity - p);
      const misMonthly = (p * r) / 1200;
      return {
        invested: p,
        interestEarned,
        maturity,
        misMonthly,
        investedPct: maturity > 0 ? Math.min(100, (p / maturity) * 100) : 100,
        interestPct: maturity > 0 ? Math.max(0, (interestEarned / maturity) * 100) : 0
      };
    } else {
      const m = Math.max(0, Number(rdMonthly) || 0);
      const r = Math.max(0, Number(rdRate) || 0);
      const months = Math.max(1, Math.min(240, Math.round(Number(rdMonths) || 1)));
      const invested = m * months;
      // Indian banking quarterly compounding formula for RD
      let maturity = 0;
      for (let k = 1; k <= months; k++) {
        maturity += m * Math.pow(1 + r / 400, (4 * k) / 12);
      }
      const interestEarned = Math.max(0, maturity - invested);
      return {
        invested,
        interestEarned,
        maturity,
        misMonthly: 0,
        investedPct: maturity > 0 ? Math.min(100, (invested / maturity) * 100) : 100,
        interestPct: maturity > 0 ? Math.max(0, (interestEarned / maturity) * 100) : 0
      };
    }
  }, [depMode, fdPrincipal, fdRate, fdTenure, fdUnit, fdCompounding, rdMonthly, rdRate, rdMonths]);

  // =========================================================================
  // TAB 4: Standard Calculator (+ Keyboard Support & History Tape)
  // =========================================================================
  const [calcDisplay, setCalcDisplay] = useState<string>('0');
  const [calcPrev, setCalcPrev] = useState<number | null>(null);
  const [calcOp, setCalcOp] = useState<string | null>(null);
  const [calcWaiting, setCalcWaiting] = useState<boolean>(false);
  const [calcMemory, setCalcMemory] = useState<number>(0);
  const [calcHistory, setCalcHistory] = useState<CalcHistoryItem[]>([]);

  const computeOp = useCallback((a: number, b: number, op: string): number => {
    switch (op) {
      case '+':
        return cleanNumber(a + b);
      case '-':
        return cleanNumber(a - b);
      case '×':
        return cleanNumber(a * b);
      case '÷':
        return b === 0 ? 0 : cleanNumber(a / b);
      default:
        return b;
    }
  }, []);

  const handleCalcNumber = useCallback(
    (num: string) => {
      if (calcWaiting) {
        setCalcDisplay(num);
        setCalcWaiting(false);
      } else {
        setCalcDisplay((prev) => (prev === '0' ? num : prev.length >= 16 ? prev : prev + num));
      }
    },
    [calcWaiting]
  );

  const handleCalcOp = useCallback(
    (op: string) => {
      const current = parseFloat(calcDisplay) || 0;
      if (calcOp && !calcWaiting && calcPrev !== null) {
        const result = computeOp(calcPrev, current, calcOp);
        setCalcDisplay(String(result));
        setCalcPrev(result);
      } else {
        setCalcPrev(current);
      }
      setCalcOp(op);
      setCalcWaiting(true);
    },
    [calcDisplay, calcOp, calcPrev, calcWaiting, computeOp]
  );

  const handleCalcEqual = useCallback(() => {
    if (calcOp && calcPrev !== null) {
      const current = parseFloat(calcDisplay) || 0;
      const result = computeOp(calcPrev, current, calcOp);
      const expr = `${calcPrev} ${calcOp} ${current}`;
      setCalcDisplay(String(result));
      setCalcHistory((prev) =>
        [{ id: `${Date.now()}-${Math.random()}`, expr, result: String(result) }, ...prev].slice(0, 15)
      );
      setCalcPrev(null);
      setCalcOp(null);
      setCalcWaiting(true);
    }
  }, [calcDisplay, calcOp, calcPrev, computeOp]);

  const handleCalcSpecial = useCallback(
    (type: string) => {
      const current = parseFloat(calcDisplay) || 0;
      switch (type) {
        case 'C':
          setCalcDisplay('0');
          setCalcPrev(null);
          setCalcOp(null);
          setCalcWaiting(false);
          break;
        case 'CE':
          setCalcDisplay('0');
          setCalcWaiting(false);
          break;
        case 'backspace':
          if (!calcWaiting) {
            setCalcDisplay((prev) => (prev.length > 1 ? prev.slice(0, -1) : '0'));
          }
          break;
        case '+/-':
          setCalcDisplay(String(cleanNumber(current * -1)));
          break;
        case '.':
          if (calcWaiting) {
            setCalcDisplay('0.');
            setCalcWaiting(false);
          } else if (!calcDisplay.includes('.')) {
            setCalcDisplay((prev) => prev + '.');
          }
          break;
        case '1/x':
          setCalcDisplay(current === 0 ? '0' : String(cleanNumber(1 / current)));
          setCalcWaiting(true);
          break;
        case 'x²':
          setCalcDisplay(String(cleanNumber(current * current)));
          setCalcWaiting(true);
          break;
        case '√x':
          setCalcDisplay(current < 0 ? '0' : String(cleanNumber(Math.sqrt(current))));
          setCalcWaiting(true);
          break;
        case '%':
          if (calcPrev !== null && calcOp) {
            setCalcDisplay(String(cleanNumber((calcPrev * current) / 100)));
          } else {
            setCalcDisplay(String(cleanNumber(current / 100)));
          }
          break;
      }
    },
    [calcDisplay, calcOp, calcPrev, calcWaiting]
  );

  // Keyboard support strictly scoped to activeTab === 'standard'
  useEffect(() => {
    if (activeTab !== 'standard') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleCalcNumber(e.key);
      } else if (e.key === '.') {
        e.preventDefault();
        handleCalcSpecial('.');
      } else if (e.key === '+') {
        e.preventDefault();
        handleCalcOp('+');
      } else if (e.key === '-') {
        e.preventDefault();
        handleCalcOp('-');
      } else if (e.key === '*') {
        e.preventDefault();
        handleCalcOp('×');
      } else if (e.key === '/') {
        e.preventDefault();
        handleCalcOp('÷');
      } else if (e.key === '%') {
        e.preventDefault();
        handleCalcSpecial('%');
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        handleCalcEqual();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleCalcSpecial('backspace');
      } else if (e.key === 'Escape' || e.key === 'Delete') {
        e.preventDefault();
        handleCalcSpecial('C');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, handleCalcNumber, handleCalcOp, handleCalcEqual, handleCalcSpecial]);

  const tabItems: Array<{ id: CalcTab; title: string; subtitle: string; icon: React.ReactNode }> = [
    {
      id: 'reducing',
      title: 'घटते व्याज (Product)',
      subtitle: 'तारीखनिहाय / पतसंस्था पद्धत',
      icon: <Calendar className="w-4 h-4" />
    },
    {
      id: 'loan',
      title: 'कर्ज EMI व सपाट व्याज',
      subtitle: 'मासिक हप्ता व वेळापत्रक',
      icon: <Landmark className="w-4 h-4" />
    },
    {
      id: 'deposit',
      title: 'ठेव कॅल्क्युलेटर (FD / RD)',
      subtitle: 'मुदतपूर्ती व व्याज हिशोब',
      icon: <PiggyBank className="w-4 h-4" />
    },
    {
      id: 'standard',
      title: 'साधा कॅल्क्युलेटर',
      subtitle: 'कीबोर्ड + हिशोब इतिहास',
      icon: <Calculator className="w-4 h-4" />
    }
  ];

  const stdDisplayFormatted = useMemo(() => {
    const num = Number(calcDisplay);
    if (!calcDisplay.endsWith('.') && Number.isFinite(num) && !calcDisplay.includes('e')) {
      const decimals = calcDisplay.includes('.') ? calcDisplay.split('.')[1].length : 0;
      return toMarathi(
        num.toLocaleString('en-IN', {
          minimumFractionDigits: Math.min(decimals, 8),
          maximumFractionDigits: 8
        })
      );
    }
    return toMarathi(calcDisplay);
  }, [calcDisplay, toMarathi]);

  return (
    <div className="cbs-page-canvas min-h-[calc(100vh-52px)] p-2.5 sm:p-3.5 font-sans text-slate-800 print:p-0 print:bg-white">
      <div className="max-w-7xl mx-auto">
        {/* ================= EXECUTIVE CBS TOP BANNER ================= */}
        <div className="cbs-top-banner rounded-xl border border-amber-200/80 px-3.5 py-2.5 mb-3 flex flex-wrap items-center justify-between gap-2.5 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#5A1A14] via-[#7C2418] to-[#B44814] text-white flex items-center justify-center shadow-sm shrink-0">
              <Calculator className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-[#5A1A14] leading-tight truncate">
                व्याज व हप्ता कॅल्क्युलेटर (Interest Calculator)
              </h1>
              <p className="text-[11px] sm:text-xs font-medium text-slate-600 truncate">
                घटते व्याज (Product) • कर्ज EMI व सपाट व्याज • ठेव (FD/RD) • साधा कॅल्क्युलेटर
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Marathi / English Digit Toggle */}
            <button
              type="button"
              onClick={() => setMarathiDigits((prev) => !prev)}
              className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white/90 hover:bg-amber-50 text-xs font-bold text-[#7C2418] shadow-2xs transition-all cursor-pointer flex items-center gap-1.5"
              title="अंक भाषा बदला (मराठी / English)"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>{marathiDigits ? 'मराठी अंक (१२३)' : 'English (123)'}</span>
            </button>

            {activeTab !== 'standard' && (
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 shadow-2xs transition-all cursor-pointer flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>प्रिंट</span>
              </button>
            )}

            {onClose && <CbsFormCloseButton onClose={onClose} variant="light" />}
          </div>
        </div>

        {/* ================= 4-TAB SEGMENTED NAVIGATION ================= */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 bg-white/90 p-1.5 rounded-xl border border-amber-200/70 shadow-sm mb-3 print:hidden">
          {tabItems.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-left transition-all cursor-pointer border ${
                  isActive
                    ? 'bg-[#7C2418] text-white border-[#5A1A14] shadow-sm'
                    : 'bg-transparent text-slate-700 border-transparent hover:bg-amber-50/90 hover:border-amber-200/70'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    isActive ? 'bg-white/20 text-white' : 'bg-amber-100/80 text-[#7C2418]'
                  }`}
                >
                  {tab.icon}
                </div>
                <div className="min-w-0">
                  <div className={`text-xs font-extrabold leading-tight truncate ${isActive ? 'text-white' : 'text-slate-800'}`}>
                    {tab.title}
                  </div>
                  <div className={`text-[10px] leading-tight mt-0.5 truncate ${isActive ? 'text-amber-100' : 'text-slate-500'}`}>
                    {tab.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* ================================================================= */}
        {/* TAB 1: REDUCING INTEREST (PRODUCT METHOD)                         */}
        {/* ================================================================= */}
        {activeTab === 'reducing' && (
          <div className="space-y-3">
            {/* Print-Only Header */}
            <div className="hidden print:block border-b-2 border-slate-800 pb-2 mb-3 text-center">
              <h2 className="text-lg font-extrabold text-slate-900">घटते व्याज हिशोब पत्रक (Product Method)</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                प्रिंट दिनांक: {formatDateDisplay(defaultBizDate)} • सूत्र: (मुद्दल × दिवस × दर) ÷ ३६,५००
              </p>
            </div>

            {/* Clean Input Card */}
            <div className="cbs-card bg-white rounded-xl border border-amber-200/70 shadow-sm overflow-hidden print:hidden">
              <div className="cbs-card-header px-3.5 py-2 border-b border-amber-100 bg-gradient-to-r from-[#FDF2EE] via-[#FFFBF7] to-[#FEF3E2] flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-[#5A1A14] flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#7C2418]" />
                  <span>नवीन व्याज टप्पा नोंद (Add Interest Slice)</span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-600 font-semibold">
                  <span>सूत्र: (मुद्दल × दिवस × दर) ÷ ३६,५००</span>
                </div>
              </div>

              <div className="p-3.5 space-y-3.5">
                {rError && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{rError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRError('')}
                      className="p-0.5 hover:bg-rose-100 rounded cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Step 1: Date Range & Days */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end bg-amber-50/40 border border-amber-200/60 rounded-xl p-3">
                  <div className="lg:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      १. कर्ज / सुरू दिनांक
                    </label>
                    <CbsDateInput
                      value={rFromDate}
                      onChange={(e) => {
                        setRFromDate(e.target.value);
                        setRError('');
                      }}
                      className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#7C2418]/25 focus:border-[#7C2418] font-semibold h-[36px]"
                    />
                  </div>

                  <div className="lg:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      २. वसूल / अखेर दिनांक
                    </label>
                    <CbsDateInput
                      value={rToDate}
                      onChange={(e) => {
                        setRToDate(e.target.value);
                        setRError('');
                      }}
                      className={`w-full border rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-900 focus:outline-none focus:ring-2 font-semibold h-[36px] ${
                        isDateReversed
                          ? 'border-rose-400 focus:ring-rose-200 focus:border-rose-500'
                          : 'border-slate-300 focus:ring-[#7C2418]/25 focus:border-[#7C2418]'
                      }`}
                    />
                  </div>

                  <div className="lg:col-span-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-600">झटपट कालावधी निवडा:</span>
                      <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={countBothDays}
                          onChange={(e) => setCountBothDays(e.target.checked)}
                          className="w-3.5 h-3.5 accent-[#7C2418] cursor-pointer"
                        />
                        <span>दोन्ही दिवस (+१)</span>
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: '+१ म.', m: 1 },
                        { label: '+३ म.', m: 3 },
                        { label: '+६ म.', m: 6 },
                        { label: '+१ वर्ष', m: 12 }
                      ].map((q) => (
                        <button
                          key={q.m}
                          type="button"
                          onClick={() => handleQuickPeriod(q.m)}
                          className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-white border border-amber-300 text-[#7C2418] hover:bg-[#7C2418] hover:text-white transition-colors cursor-pointer"
                        >
                          {q.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-2">
                    <div
                      className={`rounded-lg border px-3 py-1.5 text-center ${
                        isDateReversed
                          ? 'bg-rose-50 border-rose-300 text-rose-700'
                          : 'bg-[#7C2418]/10 border-[#7C2418]/25 text-[#5A1A14]'
                      }`}
                    >
                      <div className="text-[10px] font-bold uppercase tracking-wide opacity-80">एकूण दिवस</div>
                      <div className="text-lg font-black leading-tight">{toMarathi(rDays)}</div>
                    </div>
                  </div>
                </div>

                {/* Step 2: Principal, Rate, Recovery, Interest Paid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* Principal */}
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1 text-[11px] font-bold text-slate-700">
                      <IndianRupee className="w-3.5 h-3.5 text-[#7C2418]" />
                      <span>मुद्दल रक्कम (₹)</span>
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={rPrincipal}
                      onChange={(e) => {
                        setRPrincipal(e.target.value === '' ? '' : parseFloat(e.target.value));
                        setRError('');
                      }}
                      className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-extrabold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#7C2418]/25 focus:border-[#7C2418] h-[38px]"
                      placeholder="50000"
                    />
                    <div className="flex flex-wrap gap-1">
                      {[
                        { l: '₹२५K', v: 25000 },
                        { l: '₹५०K', v: 50000 },
                        { l: '₹१L', v: 100000 },
                        { l: '₹५L', v: 500000 }
                      ].map((chip) => (
                        <button
                          key={chip.v}
                          type="button"
                          onClick={() => setRPrincipal(chip.v)}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer transition-colors ${
                            Number(rPrincipal) === chip.v
                              ? 'bg-[#7C2418] text-white border-[#7C2418]'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
                          }`}
                        >
                          {chip.l}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Rate */}
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1 text-[11px] font-bold text-slate-700">
                      <Percent className="w-3.5 h-3.5 text-[#7C2418]" />
                      <span>व्याज दर (% वार्षिक)</span>
                    </label>
                    <input
                      type="number"
                      step="0.25"
                      min={0}
                      value={rRate}
                      onChange={(e) => {
                        setRRate(e.target.value === '' ? '' : parseFloat(e.target.value));
                        setRError('');
                      }}
                      className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-extrabold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#7C2418]/25 focus:border-[#7C2418] h-[38px]"
                      placeholder="12"
                    />
                    <div className="flex flex-wrap gap-1">
                      {[8, 9, 12, 14, 15].map((rateVal) => (
                        <button
                          key={rateVal}
                          type="button"
                          onClick={() => setRRate(rateVal)}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer transition-colors ${
                            Number(rRate) === rateVal
                              ? 'bg-[#7C2418] text-white border-[#7C2418]'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
                          }`}
                        >
                          {toMarathi(rateVal)}%
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Recovery */}
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-bold text-slate-700">
                      आलेली मुद्दल वसुली (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={rRecovery}
                      onChange={(e) => setRRecovery(e.target.value === '' ? '' : parseFloat(e.target.value))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-extrabold text-emerald-700 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-600 h-[38px]"
                      placeholder="0"
                    />
                    <p className="text-[10px] text-slate-500">पुढील टप्प्यात ही रक्कम मुद्दलामधून आपोआप वजा होईल.</p>
                  </div>

                  {/* Interest Paid */}
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-bold text-slate-700">
                      जमा झालेले व्याज (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={rInterestPaid}
                      onChange={(e) => setRInterestPaid(e.target.value === '' ? '' : parseFloat(e.target.value))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-extrabold text-sky-700 bg-white focus:outline-none focus:ring-2 focus:ring-sky-200 focus:border-sky-600 h-[38px]"
                      placeholder="0"
                    />
                    <p className="text-[10px] text-slate-500">आतापर्यंत भरलेले व्याज (शिल्लक व्याजातून वजा).</p>
                  </div>
                </div>

                {/* Live Slice Preview & Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs">
                      <span className="text-slate-500 font-semibold">कच्चे (Product): </span>
                      <span className="font-extrabold text-slate-800">{formatINR(rProduct)}</span>
                    </div>
                    <div className="px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-xs">
                      <span className="text-rose-600 font-semibold">ह्या टप्प्याचे व्याज: </span>
                      <span className="font-black text-rose-700">₹ {formatINR(rInterest)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddRow}
                      className="px-4 py-2 rounded-lg bg-[#7C2418] hover:bg-[#5A1A14] text-white text-xs font-extrabold shadow-sm transition-all active:scale-95 cursor-pointer flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4 stroke-[2.5]" />
                      <span>यादीत जोडा</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoveLastRow}
                      disabled={rows.length === 0}
                      className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
                      title="शेवटची नोंद परत इनपुटमध्ये घ्या"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>मागील परत घ्या</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLoadSampleData}
                      className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-800 hover:bg-amber-100 text-xs font-bold transition-colors cursor-pointer"
                    >
                      नमुना पहा
                    </button>
                    <button
                      type="button"
                      onClick={handleResetInputs}
                      className="px-3 py-2 rounded-lg bg-slate-100 border border-slate-200 text-slate-600 hover:bg-slate-200 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>रीसेट</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>सर्व साफ</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* 4 Executive KPI Summary Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="bg-white rounded-xl border border-slate-200/90 p-3 shadow-2xs">
                <div className="text-[11px] font-bold text-slate-500">एकूण कालावधी</div>
                <div className="text-xl font-black text-slate-900 mt-0.5">{toMarathi(reducingTotals.totalDays)} दिवस</div>
                <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                  {toMarathi(rows.length)} टप्पे • अखेरची मुद्दल ₹{formatINR(reducingTotals.latestClosingPrincipal)}
                </div>
              </div>

              <div className="bg-amber-50/70 rounded-xl border border-amber-200/90 p-3 shadow-2xs">
                <div className="text-[11px] font-bold text-amber-800">एकूण आकारलेले व्याज</div>
                <div className="text-xl font-black text-[#7C2418] mt-0.5">₹ {formatINR(reducingTotals.totalInterest)}</div>
                <div className="text-[10px] font-semibold text-amber-700/80 mt-0.5">
                  एकूण कच्चे: {formatINR(reducingTotals.totalProduct)}
                </div>
              </div>

              <div className="bg-emerald-50/70 rounded-xl border border-emerald-200/90 p-3 shadow-2xs">
                <div className="text-[11px] font-bold text-emerald-800">जमा झालेले व्याज</div>
                <div className="text-xl font-black text-emerald-700 mt-0.5">₹ {formatINR(reducingTotals.totalInterestPaid)}</div>
                <div className="text-[10px] font-semibold text-emerald-700/80 mt-0.5">
                  वसूल मुद्दल: ₹ {formatINR(reducingTotals.totalRecovery)}
                </div>
              </div>

              <div
                className={`rounded-xl border p-3 shadow-2xs ${
                  reducingTotals.balanceInterest > 0
                    ? 'bg-rose-50/80 border-rose-200/90'
                    : 'bg-emerald-50/80 border-emerald-200/90'
                }`}
              >
                <div
                  className={`text-[11px] font-bold ${
                    reducingTotals.balanceInterest > 0 ? 'text-rose-800' : 'text-emerald-800'
                  }`}
                >
                  शिल्लक देय व्याज
                </div>
                <div
                  className={`text-xl font-black mt-0.5 ${
                    reducingTotals.balanceInterest > 0 ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  ₹ {formatINR(reducingTotals.balanceInterest)}
                </div>
                <div className="text-[10px] font-bold text-slate-700 mt-0.5">
                  एकूण देय (मुद्दल + व्याज): ₹ {formatINR(reducingTotals.totalPayable)}
                </div>
              </div>
            </div>

            {/* Clean Multi-Row Ledger Table */}
            <div className="cbs-card bg-white rounded-xl border border-slate-200/90 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="cbs-list-table w-full text-xs border-collapse min-w-[860px]">
                  <thead>
                    <tr className="bg-[#5A1A14] text-white text-center font-bold">
                      <th className="py-2.5 px-2 w-12">अ.क्र.</th>
                      <th className="py-2.5 px-2">पासून दिनांक</th>
                      <th className="py-2.5 px-2">पर्यंत दिनांक</th>
                      <th className="py-2.5 px-2">दिवस</th>
                      <th className="py-2.5 px-2 text-right">मुद्दल (₹)</th>
                      <th className="py-2.5 px-2">दर (%)</th>
                      <th className="py-2.5 px-2 text-right">कच्चे (Product)</th>
                      <th className="py-2.5 px-2 text-right">व्याज (₹)</th>
                      <th className="py-2.5 px-2 text-right">मुद्दल वसुली (₹)</th>
                      <th className="py-2.5 px-2 text-right">जमा व्याज (₹)</th>
                      <th className="py-2.5 px-2 w-12 print:hidden">कृती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="py-10 px-4 text-center bg-slate-50/50">
                          <div className="flex flex-col items-center gap-2">
                            <div className="w-11 h-11 rounded-full bg-amber-100/80 text-[#7C2418] flex items-center justify-center">
                              <Table2 className="w-5 h-5" />
                            </div>
                            <p className="text-sm font-bold text-slate-700">अजून एकही व्याज टप्पा जोडलेला नाही</p>
                            <p className="text-xs text-slate-500 max-w-md">
                              वरील फॉर्ममध्ये तारीख, मुद्दल व व्याज दर तपासून <strong>“यादीत जोडा”</strong> वर क्लिक करा किंवा नमुना हिशोब पहा.
                            </p>
                            <button
                              type="button"
                              onClick={handleLoadSampleData}
                              className="mt-1 px-4 py-1.5 rounded-lg bg-[#7C2418] hover:bg-[#5A1A14] text-white text-xs font-bold cursor-pointer transition-colors print:hidden"
                            >
                              नमुना डेटा लोड करा
                            </button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      rows.map((row) => (
                        <tr
                          key={row.id}
                          className="border-b border-slate-100 even:bg-amber-50/25 hover:bg-amber-50/70 transition-colors"
                        >
                          <td className="py-2 px-2 text-center font-bold text-slate-600">{toMarathi(row.srNo)}</td>
                          <td className="py-2 px-2 text-center font-medium">{formatDateDisplay(row.fromDate)}</td>
                          <td className="py-2 px-2 text-center font-medium">{formatDateDisplay(row.toDate)}</td>
                          <td className="py-2 px-2 text-center font-extrabold text-[#7C2418]">{toMarathi(row.days)}</td>
                          <td className="py-2 px-2 text-right font-bold">{formatINR(row.principal)}</td>
                          <td className="py-2 px-2 text-center font-semibold">{toMarathi(row.rate)}%</td>
                          <td className="py-2 px-2 text-right text-slate-700 font-medium">{formatINR(row.product)}</td>
                          <td className="py-2 px-2 text-right font-extrabold text-rose-700">{formatINR(row.interest)}</td>
                          <td className="py-2 px-2 text-right font-bold text-emerald-700">{formatINR(row.recovery)}</td>
                          <td className="py-2 px-2 text-right font-bold text-sky-700">{formatINR(row.interestPaid)}</td>
                          <td className="py-2 px-2 text-center print:hidden">
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(row.id)}
                              className="p-1 rounded hover:bg-rose-100 text-rose-600 transition-colors cursor-pointer"
                              title="ही ओळ काढा"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {rows.length > 0 && (
                    <tfoot>
                      <tr className="bg-amber-50 border-t-2 border-amber-300 font-black text-slate-900 text-xs">
                        <td colSpan={3} className="py-2.5 px-3 text-right text-[#5A1A14]">
                          एकूण (Grand Total):
                        </td>
                        <td className="py-2.5 px-2 text-center text-[#5A1A14]">{toMarathi(reducingTotals.totalDays)}</td>
                        <td className="py-2.5 px-2 text-right">-</td>
                        <td className="py-2.5 px-2 text-center">-</td>
                        <td className="py-2.5 px-2 text-right">{formatINR(reducingTotals.totalProduct)}</td>
                        <td className="py-2.5 px-2 text-right text-rose-700">₹ {formatINR(reducingTotals.totalInterest)}</td>
                        <td className="py-2.5 px-2 text-right text-emerald-700">₹ {formatINR(reducingTotals.totalRecovery)}</td>
                        <td className="py-2.5 px-2 text-right text-sky-700">₹ {formatINR(reducingTotals.totalInterestPaid)}</td>
                        <td className="print:hidden" />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 2: LOAN EMI & FLAT INTEREST                                   */}
        {/* ================================================================= */}
        {activeTab === 'loan' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
              {/* Left: Inputs Card */}
              <div className="lg:col-span-7 cbs-card bg-white rounded-xl border border-amber-200/70 shadow-sm p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-[#5A1A14]">
                    <TrendingUp className="w-4 h-4 text-[#7C2418]" />
                    <span>कर्ज तपशील भरा</span>
                  </div>
                  <div className="inline-flex bg-slate-100 p-1 rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => handleLoanModeSwitch('emi')}
                      className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-all ${
                        loanMode === 'emi' ? 'bg-[#7C2418] text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      घटता हप्ता (Reducing EMI)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleLoanModeSwitch('flat')}
                      className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-all ${
                        loanMode === 'flat' ? 'bg-[#7C2418] text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      सपाट व्याज (Flat)
                    </button>
                  </div>
                </div>

                {/* Principal Slider */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-xs font-bold text-slate-700">कर्ज रक्कम (Principal ₹)</label>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      value={lPrincipal}
                      onChange={(e) => setLPrincipal(Math.max(0, Number(e.target.value) || 0))}
                      className="w-36 text-right border border-slate-300 rounded-lg px-2.5 py-1 text-sm font-extrabold text-[#5A1A14] focus:outline-none focus:ring-2 focus:ring-[#7C2418]/25 focus:border-[#7C2418]"
                    />
                  </div>
                  <input
                    type="range"
                    min={10000}
                    max={2500000}
                    step={5000}
                    value={Math.min(2500000, Math.max(10000, lPrincipal))}
                    onChange={(e) => setLPrincipal(Number(e.target.value))}
                    className="w-full accent-[#7C2418] cursor-pointer"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { l: '₹५०K', v: 50000 },
                      { l: '₹१L', v: 100000 },
                      { l: '₹२L', v: 200000 },
                      { l: '₹५L', v: 500000 },
                      { l: '₹१०L', v: 1000000 }
                    ].map((chip) => (
                      <button
                        key={chip.v}
                        type="button"
                        onClick={() => setLPrincipal(chip.v)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
                          lPrincipal === chip.v
                            ? 'bg-[#7C2418] text-white border-[#7C2418]'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
                        }`}
                      >
                        {chip.l}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Interest Rate Slider */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-xs font-bold text-slate-700">व्याज दर (% द.सा.द.शे.)</label>
                    <input
                      type="number"
                      min={0}
                      max={48}
                      step={0.25}
                      value={lRate}
                      onChange={(e) => setLRate(Math.max(0, Number(e.target.value) || 0))}
                      className="w-28 text-right border border-slate-300 rounded-lg px-2.5 py-1 text-sm font-extrabold text-[#5A1A14] focus:outline-none focus:ring-2 focus:ring-[#7C2418]/25 focus:border-[#7C2418]"
                    />
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={24}
                    step={0.25}
                    value={Math.min(24, Math.max(1, lRate))}
                    onChange={(e) => setLRate(Number(e.target.value))}
                    className="w-full accent-[#7C2418] cursor-pointer"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {[9, 11, 12, 14, 15, 18].map((rateVal) => (
                      <button
                        key={rateVal}
                        type="button"
                        onClick={() => setLRate(rateVal)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
                          lRate === rateVal
                            ? 'bg-[#7C2418] text-white border-[#7C2418]'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
                        }`}
                      >
                        {toMarathi(rateVal)}%
                      </button>
                    ))}
                  </div>
                </div>

                {/* Tenure Slider */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold text-slate-700">मुदत (कालावधी)</label>
                    <div className="flex items-center gap-2">
                      <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                        {(loanMode === 'emi'
                          ? (['months', 'years'] as const)
                          : (['months', 'years', 'days'] as const)
                        ).map((u) => (
                          <button
                            key={u}
                            type="button"
                            onClick={() => {
                              setLUnit(u);
                              if (u === 'years' && lTenure > 30) setLTenure(3);
                              if (u === 'months' && lTenure < 6) setLTenure(lTenure * 12);
                            }}
                            className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                              lUnit === u ? 'bg-white text-[#7C2418] shadow-2xs' : 'text-slate-600'
                            }`}
                          >
                            {u === 'months' ? 'महिने' : u === 'years' ? 'वर्षे' : 'दिवस'}
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        min={1}
                        value={lTenure}
                        onChange={(e) => setLTenure(Math.max(1, Number(e.target.value) || 1))}
                        className="w-24 text-right border border-slate-300 rounded-lg px-2.5 py-1 text-sm font-extrabold text-[#5A1A14] focus:outline-none focus:ring-2 focus:ring-[#7C2418]/25 focus:border-[#7C2418]"
                      />
                    </div>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={lUnit === 'years' ? 20 : lUnit === 'days' ? 365 : 120}
                    step={1}
                    value={Math.min(lUnit === 'years' ? 20 : lUnit === 'days' ? 365 : 120, Math.max(1, lTenure))}
                    onChange={(e) => setLTenure(Number(e.target.value))}
                    className="w-full accent-[#7C2418] cursor-pointer"
                  />
                  {lUnit === 'months' && (
                    <div className="flex flex-wrap gap-1.5">
                      {[12, 24, 36, 48, 60].map((mVal) => (
                        <button
                          key={mVal}
                          type="button"
                          onClick={() => setLTenure(mVal)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
                            lTenure === mVal
                              ? 'bg-[#7C2418] text-white border-[#7C2418]'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
                          }`}
                        >
                          {toMarathi(mVal)} म.
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Hero Result Card */}
              <div className="lg:col-span-5 flex flex-col gap-3">
                <div className="rounded-xl bg-gradient-to-br from-[#5A1A14] via-[#7C2418] to-[#9A3412] text-white p-5 shadow-md">
                  <div className="text-xs font-bold text-amber-200 uppercase tracking-wide">
                    {loanMode === 'emi'
                      ? 'मासिक हप्ता (Monthly EMI)'
                      : lUnit === 'days'
                      ? 'एकूण सरळ व्याज (Total Flat Interest)'
                      : 'अंदाजे मासिक हप्ता (Flat Monthly)'}
                  </div>
                  <div className="text-3xl sm:text-4xl font-black mt-1 tracking-tight">
                    ₹ {formatINR(loanMode === 'flat' && lUnit === 'days' ? loanCalc.totalInterest : loanCalc.emi, 0)}
                  </div>
                  <div className="text-xs text-amber-100/90 mt-1.5 font-medium">
                    {loanMode === 'emi'
                      ? `${toMarathi(loanCalc.months)} महिन्यांसाठी • ${toMarathi(lRate)}% घटते व्याज`
                      : lUnit === 'days'
                      ? `दैनिक व्याज अंदाजे: ₹ ${formatINR(loanCalc.dailyInterest, 2)} / दिवस`
                      : `${toMarathi(loanCalc.months)} महिन्यांसाठी • ${toMarathi(lRate)}% सपाट व्याज`}
                  </div>
                </div>

                <div className="cbs-card bg-white rounded-xl border border-slate-200/90 p-4 shadow-sm space-y-3 flex-1">
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                      <span className="font-semibold text-slate-600 flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#7C2418]" />
                        कर्ज मुद्दल (Principal)
                      </span>
                      <span className="font-extrabold text-slate-900">₹ {formatINR(lPrincipal)}</span>
                    </div>
                    <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                      <span className="font-semibold text-slate-600 flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                        एकूण व्याज (Total Interest)
                      </span>
                      <span className="font-extrabold text-amber-700">₹ {formatINR(loanCalc.totalInterest)}</span>
                    </div>
                    <div className="flex items-center justify-between py-1.5 bg-amber-50/70 rounded-lg px-2.5">
                      <span className="font-extrabold text-[#5A1A14]">एकूण परतफेड (Total Payable)</span>
                      <span className="font-black text-sm text-[#5A1A14]">₹ {formatINR(loanCalc.totalPayable)}</span>
                    </div>
                  </div>

                  {/* Pure CSS Ratio Bar */}
                  <div className="pt-1 space-y-1.5">
                    <div className="flex justify-between text-[11px] font-bold text-slate-600">
                      <span>मुद्दल {toMarathi(loanCalc.principalPct.toFixed(1))}%</span>
                      <span>व्याज {toMarathi(loanCalc.interestPct.toFixed(1))}%</span>
                    </div>
                    <div className="h-3.5 w-full rounded-full overflow-hidden bg-slate-100 flex">
                      <div
                        className="bg-[#7C2418] h-full transition-all duration-300"
                        style={{ width: `${loanCalc.principalPct}%` }}
                      />
                      <div
                        className="bg-amber-500 h-full transition-all duration-300"
                        style={{ width: `${loanCalc.interestPct}%` }}
                      />
                    </div>
                  </div>

                  {loanMode === 'emi' && (
                    <button
                      type="button"
                      onClick={() => setShowSchedule((prev) => !prev)}
                      className="w-full mt-2 py-2 px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[#5A1A14] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors print:hidden"
                    >
                      {showSchedule ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      <span>
                        {showSchedule
                          ? 'मासिक हप्ता वेळापत्रक लपवा'
                          : `मासिक हप्ता वेळापत्रक पहा (${toMarathi(Math.min(360, loanCalc.months))} हप्ते)`}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Collapsible Amortization Table */}
            {loanMode === 'emi' && showSchedule && emiSchedule.length > 0 && (
              <div className="cbs-card bg-white rounded-xl border border-slate-200/90 shadow-sm overflow-hidden">
                <div className="px-4 py-2.5 bg-amber-50/70 border-b border-amber-200/70 flex items-center justify-between">
                  <span className="text-xs font-extrabold text-[#5A1A14]">
                    मासिक कर्ज परतफेड वेळापत्रक (EMI Amortization Schedule)
                  </span>
                  <span className="text-[11px] font-semibold text-slate-600">
                    एकूण {toMarathi(emiSchedule.length)} हप्ते
                  </span>
                </div>
                <div className="max-h-[380px] overflow-auto">
                  <table className="cbs-list-table w-full text-xs border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-[#5A1A14] text-white font-bold">
                        <th className="py-2 px-3 text-center w-20">हप्ता क्र.</th>
                        <th className="py-2 px-3 text-right">हप्ता (EMI ₹)</th>
                        <th className="py-2 px-3 text-right">मुद्दल भाग (₹)</th>
                        <th className="py-2 px-3 text-right">व्याज भाग (₹)</th>
                        <th className="py-2 px-3 text-right">शिल्लक कर्ज (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {emiSchedule.map((row) => (
                        <tr
                          key={row.month}
                          className="border-b border-slate-100 even:bg-amber-50/20 hover:bg-amber-50/60"
                        >
                          <td className="py-1.5 px-3 text-center font-bold text-slate-600">{toMarathi(row.month)}</td>
                          <td className="py-1.5 px-3 text-right font-extrabold text-slate-900">{formatINR(row.emi, 0)}</td>
                          <td className="py-1.5 px-3 text-right font-semibold text-emerald-700">
                            {formatINR(row.principalPart, 0)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-semibold text-amber-700">
                            {formatINR(row.interestPart, 0)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-bold text-[#7C2418]">{formatINR(row.balance, 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 3: DEPOSIT CALCULATOR (FD / RD)                               */}
        {/* ================================================================= */}
        {activeTab === 'deposit' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
            {/* Left: Inputs Card */}
            <div className="lg:col-span-7 cbs-card bg-white rounded-xl border border-amber-200/70 shadow-sm p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2 text-sm font-extrabold text-[#5A1A14]">
                  <PiggyBank className="w-4 h-4 text-[#7C2418]" />
                  <span>ठेव योजना व तपशील</span>
                </div>
                <div className="inline-flex bg-slate-100 p-1 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setDepMode('fd')}
                    className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-all ${
                      depMode === 'fd' ? 'bg-emerald-700 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    मुदत ठेव (FD)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepMode('rd')}
                    className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer transition-all ${
                      depMode === 'rd' ? 'bg-emerald-700 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    आवर्ती ठेव (RD)
                  </button>
                </div>
              </div>

              {depMode === 'fd' ? (
                <>
                  {/* FD Principal */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <label className="text-xs font-bold text-slate-700">ठेव रक्कम (FD Amount ₹)</label>
                      <input
                        type="number"
                        min={0}
                        step={1000}
                        value={fdPrincipal}
                        onChange={(e) => setFdPrincipal(Math.max(0, Number(e.target.value) || 0))}
                        className="w-36 text-right border border-slate-300 rounded-lg px-2.5 py-1 text-sm font-extrabold text-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-600"
                      />
                    </div>
                    <input
                      type="range"
                      min={5000}
                      max={2500000}
                      step={5000}
                      value={Math.min(2500000, Math.max(5000, fdPrincipal))}
                      onChange={(e) => setFdPrincipal(Number(e.target.value))}
                      className="w-full accent-emerald-700 cursor-pointer"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { l: '₹२५K', v: 25000 },
                        { l: '₹५०K', v: 50000 },
                        { l: '₹१L', v: 100000 },
                        { l: '₹५L', v: 500000 },
                        { l: '₹१०L', v: 1000000 }
                      ].map((chip) => (
                        <button
                          key={chip.v}
                          type="button"
                          onClick={() => setFdPrincipal(chip.v)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
                            fdPrincipal === chip.v
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300'
                          }`}
                        >
                          {chip.l}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* FD Rate */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <label className="text-xs font-bold text-slate-700">व्याज दर (% द.सा.द.शे.)</label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        step={0.1}
                        value={fdRate}
                        onChange={(e) => setFdRate(Math.max(0, Number(e.target.value) || 0))}
                        className="w-28 text-right border border-slate-300 rounded-lg px-2.5 py-1 text-sm font-extrabold text-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-600"
                      />
                    </div>
                    <input
                      type="range"
                      min={3}
                      max={15}
                      step={0.1}
                      value={Math.min(15, Math.max(3, fdRate))}
                      onChange={(e) => setFdRate(Number(e.target.value))}
                      className="w-full accent-emerald-700 cursor-pointer"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[6.5, 7.5, 8, 8.5, 9, 10].map((rv) => (
                        <button
                          key={rv}
                          type="button"
                          onClick={() => setFdRate(rv)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
                            fdRate === rv
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300'
                          }`}
                        >
                          {toMarathi(rv)}%
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* FD Tenure & Compounding */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-700">मुदत</label>
                        <div className="inline-flex bg-slate-100 p-0.5 rounded-md border border-slate-200">
                          {(['months', 'years', 'days'] as const).map((u) => (
                            <button
                              key={u}
                              type="button"
                              onClick={() => setFdUnit(u)}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                                fdUnit === u ? 'bg-white text-emerald-700 shadow-2xs' : 'text-slate-600'
                              }`}
                            >
                              {u === 'months' ? 'महिने' : u === 'years' ? 'वर्षे' : 'दिवस'}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={1}
                        value={fdTenure}
                        onChange={(e) => setFdTenure(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-extrabold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-600"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-slate-700">व्याज गणना पद्धत</label>
                      <select
                        value={fdCompounding}
                        onChange={(e) => setFdCompounding(e.target.value as 'quarterly' | 'monthly' | 'yearly' | 'simple')}
                        className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 bg-white h-[38px] focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-600"
                      >
                        <option value="quarterly">तिमाही चक्रवाढ (Quarterly)</option>
                        <option value="monthly">मासिक चक्रवाढ (Monthly)</option>
                        <option value="yearly">वार्षिक चक्रवाढ (Yearly)</option>
                        <option value="simple">सरळ व्याज (Simple Interest)</option>
                      </select>
                    </div>
                  </div>

                  {fdUnit === 'months' && (
                    <div className="flex flex-wrap gap-1.5">
                      {[12, 24, 36, 48, 60].map((mVal) => (
                        <button
                          key={mVal}
                          type="button"
                          onClick={() => setFdTenure(mVal)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
                            fdTenure === mVal
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300'
                          }`}
                        >
                          {toMarathi(mVal)} म.
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {/* RD Monthly Installment */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <label className="text-xs font-bold text-slate-700">मासिक हप्ता रक्कम (RD Monthly ₹)</label>
                      <input
                        type="number"
                        min={100}
                        step={500}
                        value={rdMonthly}
                        onChange={(e) => setRdMonthly(Math.max(0, Number(e.target.value) || 0))}
                        className="w-36 text-right border border-slate-300 rounded-lg px-2.5 py-1 text-sm font-extrabold text-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-600"
                      />
                    </div>
                    <input
                      type="range"
                      min={500}
                      max={50000}
                      step={500}
                      value={Math.min(50000, Math.max(500, rdMonthly))}
                      onChange={(e) => setRdMonthly(Number(e.target.value))}
                      className="w-full accent-emerald-700 cursor-pointer"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[1000, 2000, 5000, 10000, 25000].map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setRdMonthly(val)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
                            rdMonthly === val
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300'
                          }`}
                        >
                          ₹ {formatINR(val)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* RD Rate */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <label className="text-xs font-bold text-slate-700">व्याज दर (% द.सा.द.शे.)</label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        step={0.1}
                        value={rdRate}
                        onChange={(e) => setRdRate(Math.max(0, Number(e.target.value) || 0))}
                        className="w-28 text-right border border-slate-300 rounded-lg px-2.5 py-1 text-sm font-extrabold text-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-600"
                      />
                    </div>
                    <input
                      type="range"
                      min={3}
                      max={15}
                      step={0.1}
                      value={Math.min(15, Math.max(3, rdRate))}
                      onChange={(e) => setRdRate(Number(e.target.value))}
                      className="w-full accent-emerald-700 cursor-pointer"
                    />
                  </div>

                  {/* RD Tenure */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <label className="text-xs font-bold text-slate-700">मुदत (महिने)</label>
                      <input
                        type="number"
                        min={3}
                        max={240}
                        value={rdMonths}
                        onChange={(e) => setRdMonths(Math.max(1, Number(e.target.value) || 1))}
                        className="w-28 text-right border border-slate-300 rounded-lg px-2.5 py-1 text-sm font-extrabold text-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-200 focus:border-emerald-600"
                      />
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={120}
                      step={3}
                      value={Math.min(120, Math.max(6, rdMonths))}
                      onChange={(e) => setRdMonths(Number(e.target.value))}
                      className="w-full accent-emerald-700 cursor-pointer"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[12, 24, 36, 48, 60].map((mVal) => (
                        <button
                          key={mVal}
                          type="button"
                          onClick={() => setRdMonths(mVal)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-colors ${
                            rdMonths === mVal
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300'
                          }`}
                        >
                          {toMarathi(mVal)} म.
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Right: Maturity Hero Card */}
            <div className="lg:col-span-5 flex flex-col gap-3">
              <div className="rounded-xl bg-gradient-to-br from-emerald-900 via-emerald-700 to-teal-600 text-white p-5 shadow-md">
                <div className="text-xs font-bold text-emerald-100 uppercase tracking-wide">
                  मुदतपूर्ती रक्कम (Estimated Maturity Value)
                </div>
                <div className="text-3xl sm:text-4xl font-black mt-1 tracking-tight">
                  ₹ {formatINR(Math.round(depositCalc.maturity))}
                </div>
                <div className="text-xs text-emerald-100/90 mt-1.5 font-medium">
                  {depMode === 'fd'
                    ? `${toMarathi(fdTenure)} ${fdUnit === 'months' ? 'महिने' : fdUnit === 'years' ? 'वर्षे' : 'दिवस'} • ${toMarathi(fdRate)}% वार्षिक`
                    : `${toMarathi(rdMonths)} महिने • तिमाही चक्रवाढ • ${toMarathi(rdRate)}% वार्षिक`}
                </div>
              </div>

              <div className="cbs-card bg-white rounded-xl border border-slate-200/90 p-4 shadow-sm space-y-3 flex-1">
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                    <span className="font-semibold text-slate-600 flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-700" />
                      एकूण गुंतवणूक (Total Invested)
                    </span>
                    <span className="font-extrabold text-slate-900">₹ {formatINR(depositCalc.invested)}</span>
                  </div>
                  <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                    <span className="font-semibold text-slate-600 flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                      मिळणारे व्याज (Interest Earned)
                    </span>
                    <span className="font-extrabold text-amber-700">₹ {formatINR(Math.round(depositCalc.interestEarned))}</span>
                  </div>
                  <div className="flex items-center justify-between py-1.5 bg-emerald-50/80 rounded-lg px-2.5">
                    <span className="font-extrabold text-emerald-900">अंतिम देय रक्कम</span>
                    <span className="font-black text-sm text-emerald-800">₹ {formatINR(Math.round(depositCalc.maturity))}</span>
                  </div>
                </div>

                {/* Ratio Bar */}
                <div className="pt-1 space-y-1.5">
                  <div className="flex justify-between text-[11px] font-bold text-slate-600">
                    <span>गुंतवणूक {toMarathi(depositCalc.investedPct.toFixed(1))}%</span>
                    <span>व्याज {toMarathi(depositCalc.interestPct.toFixed(1))}%</span>
                  </div>
                  <div className="h-3.5 w-full rounded-full overflow-hidden bg-slate-100 flex">
                    <div
                      className="bg-emerald-700 h-full transition-all duration-300"
                      style={{ width: `${depositCalc.investedPct}%` }}
                    />
                    <div
                      className="bg-amber-500 h-full transition-all duration-300"
                      style={{ width: `${depositCalc.interestPct}%` }}
                    />
                  </div>
                </div>

                {depMode === 'fd' && (
                  <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50/70 border border-amber-200/80 text-[11px] text-amber-900 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span>
                      मासिक व्याज (MIS) अंदाजे: <strong>₹ {formatINR(depositCalc.misMonthly, 0)} / महिना</strong>
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 4: STANDARD CALCULATOR (+ KEYBOARD & HISTORY TAPE)            */}
        {/* ================================================================= */}
        {activeTab === 'standard' && (
          <div className="max-w-3xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Calculator Body */}
            <div className="md:col-span-7 bg-white rounded-2xl border border-amber-200/80 shadow-md p-3.5 space-y-3">
              {/* High-contrast Dark Display */}
              <div className="rounded-xl bg-gradient-to-br from-slate-900 via-slate-800 to-[#3d120e] text-white px-4 py-3 text-right shadow-inner min-h-[92px] flex flex-col justify-between">
                <div className="flex items-center justify-between text-[11px] text-amber-300/90 font-semibold">
                  <span>{calcMemory !== 0 ? `M: ${toMarathi(cleanNumber(calcMemory))}` : ''}</span>
                  <span className="truncate">
                    {calcPrev !== null && calcOp ? `${toMarathi(calcPrev)} ${calcOp}` : '\u00A0'}
                  </span>
                </div>
                <div className="text-3xl font-black tracking-tight truncate">{stdDisplayFormatted}</div>
              </div>

              {/* Memory Bar */}
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { label: 'MC', act: () => setCalcMemory(0) },
                  {
                    label: 'MR',
                    act: () => {
                      setCalcDisplay(String(cleanNumber(calcMemory)));
                      setCalcWaiting(true);
                    }
                  },
                  {
                    label: 'M+',
                    act: () => setCalcMemory((prev) => cleanNumber(prev + (parseFloat(calcDisplay) || 0)))
                  },
                  {
                    label: 'M-',
                    act: () => setCalcMemory((prev) => cleanNumber(prev - (parseFloat(calcDisplay) || 0)))
                  }
                ].map((mBtn) => (
                  <button
                    key={mBtn.label}
                    type="button"
                    onClick={mBtn.act}
                    className="py-1.5 rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-700 text-xs font-extrabold cursor-pointer transition-colors"
                  >
                    {mBtn.label}
                  </button>
                ))}
              </div>

              {/* Main Keypad */}
              <div className="grid grid-cols-4 gap-2">
                {[
                  { l: '%', t: 'fn', a: () => handleCalcSpecial('%') },
                  { l: 'CE', t: 'fn', a: () => handleCalcSpecial('CE') },
                  { l: 'C', t: 'danger', a: () => handleCalcSpecial('C') },
                  { l: '⌫', t: 'fn', a: () => handleCalcSpecial('backspace'), icon: <Delete className="w-4 h-4 mx-auto" /> },

                  { l: '1/x', t: 'fn', a: () => handleCalcSpecial('1/x') },
                  { l: 'x²', t: 'fn', a: () => handleCalcSpecial('x²') },
                  { l: '√x', t: 'fn', a: () => handleCalcSpecial('√x') },
                  { l: '÷', t: 'op', a: () => handleCalcOp('÷') },

                  { l: '7', t: 'num', a: () => handleCalcNumber('7') },
                  { l: '8', t: 'num', a: () => handleCalcNumber('8') },
                  { l: '9', t: 'num', a: () => handleCalcNumber('9') },
                  { l: '×', t: 'op', a: () => handleCalcOp('×') },

                  { l: '4', t: 'num', a: () => handleCalcNumber('4') },
                  { l: '5', t: 'num', a: () => handleCalcNumber('5') },
                  { l: '6', t: 'num', a: () => handleCalcNumber('6') },
                  { l: '-', t: 'op', a: () => handleCalcOp('-') },

                  { l: '1', t: 'num', a: () => handleCalcNumber('1') },
                  { l: '2', t: 'num', a: () => handleCalcNumber('2') },
                  { l: '3', t: 'num', a: () => handleCalcNumber('3') },
                  { l: '+', t: 'op', a: () => handleCalcOp('+') },

                  { l: '+/-', t: 'fn', a: () => handleCalcSpecial('+/-') },
                  { l: '0', t: 'num', a: () => handleCalcNumber('0') },
                  { l: '.', t: 'fn', a: () => handleCalcSpecial('.') },
                  { l: '=', t: 'eq', a: handleCalcEqual }
                ].map((btn) => {
                  const styleClass =
                    btn.t === 'eq'
                      ? 'bg-[#7C2418] hover:bg-[#5A1A14] text-white shadow-sm'
                      : btn.t === 'op'
                      ? 'bg-amber-100 hover:bg-amber-200 text-[#7C2418] border border-amber-300/80'
                      : btn.t === 'danger'
                      ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                      : btn.t === 'fn'
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      : 'bg-white hover:bg-amber-50 text-slate-900 border border-slate-200 shadow-2xs';
                  return (
                    <button
                      key={btn.l}
                      type="button"
                      onClick={btn.a}
                      className={`h-11 rounded-xl text-sm font-extrabold transition-all active:scale-95 cursor-pointer ${styleClass}`}
                    >
                      {btn.icon ? btn.icon : btn.t === 'num' ? toMarathi(btn.l) : btn.l}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* History Tape */}
            <div className="md:col-span-5 bg-white rounded-2xl border border-amber-200/80 shadow-md flex flex-col overflow-hidden">
              <div className="px-4 py-2.5 bg-gradient-to-r from-[#FDF2EE] to-[#FEF3E2] border-b border-amber-200/70 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#5A1A14]">
                  <History className="w-4 h-4 text-[#7C2418]" />
                  <span>हिशोब इतिहास</span>
                </div>
                {calcHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCalcHistory([])}
                    className="text-[11px] font-bold text-rose-600 hover:text-rose-800 cursor-pointer"
                  >
                    साफ करा
                  </button>
                )}
              </div>

              <div className="flex-1 p-3 space-y-2 max-h-[340px] overflow-y-auto custom-scrollbar">
                {calcHistory.length === 0 ? (
                  <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center text-slate-400 px-3">
                    <History className="w-8 h-8 mb-2 opacity-40" />
                    <p className="text-xs font-bold text-slate-500">इतिहास रिकामा आहे</p>
                    <p className="text-[11px] mt-1">‘=’ दाबल्यानंतर प्रत्येक हिशोब येथे आपोआप साठवला जाईल.</p>
                  </div>
                ) : (
                  calcHistory.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setCalcDisplay(item.result);
                        setCalcWaiting(true);
                      }}
                      className="w-full text-right p-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 hover:bg-amber-50 hover:border-amber-300 transition-colors cursor-pointer"
                      title="हा आकडा पुन्हा वापरण्यासाठी क्लिक करा"
                    >
                      <div className="text-[11px] text-slate-500 font-semibold">{toMarathi(item.expr)} =</div>
                      <div className="text-base font-black text-[#5A1A14]">{toMarathi(item.result)}</div>
                    </button>
                  ))
                )}
              </div>

              <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200/80 text-[10px] text-slate-500 font-semibold leading-relaxed">
                कीबोर्ड शॉर्टकट: <span className="font-bold text-slate-700">0-9</span> अंक •{' '}
                <span className="font-bold text-slate-700">+ - * /</span> चिन्हे •{' '}
                <span className="font-bold text-slate-700">Enter</span> उत्तर •{' '}
                <span className="font-bold text-slate-700">Esc</span> साफ
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
