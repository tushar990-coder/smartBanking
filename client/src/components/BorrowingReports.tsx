import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { toast } from 'react-hot-toast';
import { BookOpen, Calendar, Building2, Printer, Download, Scale, RefreshCw } from 'lucide-react';
import SearchableSelect, { SearchableSelectOption } from './SearchableSelect';
import { useAuth } from '../context/AuthContext';
import { getBusinessDateStr } from '../utils/businessDateUtils';
import CbsDateInput from './common/CbsDateInput';
import CbsFormCloseButton from './common/CbsFormCloseButton';

interface BorrowingReportsProps {
  onNavigate?: (tab: string, params?: any) => void;
  onClose?: () => void;
}

const fmtAmt = (n?: number | null) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtWt = (n?: number | null) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

const fmtDate = (d?: string | null) => {
  if (!d) return '—';
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('en-IN');
};

export default function BorrowingReports({ onNavigate, onClose }: BorrowingReportsProps) {
  const { user } = useAuth();
  const activeBizDate = getBusinessDateStr(user?.businessDate);
  const searchParams = new URLSearchParams(window.location.search);
  const urlBorrowingId = Number(searchParams.get('borrowingId') || 0);
  const initialTab = (searchParams.get('subTab') as 'ledger' | 'emis' | 'register' | 'reconciliation') || 'ledger';

  const [activeSubTab, setActiveSubTab] = useState<'ledger' | 'emis' | 'register' | 'reconciliation'>(initialTab);
  const [sansthaName, setSansthaName] = useState('पतसंस्था मर्यादित');
  const [borrowings, setBorrowings] = useState<any[]>([]);
  const [selectedBorrowingId, setSelectedBorrowingId] = useState<number>(urlBorrowingId);
  const [ledgerStatement, setLedgerStatement] = useState<any | null>(null);
  const [ledgerFromDate, setLedgerFromDate] = useState<string>('');
  const [ledgerToDate, setLedgerToDate] = useState<string>(activeBizDate);
  const [registerAsOnDate, setRegisterAsOnDate] = useState<string>(activeBizDate);
  const [glReconData, setGlReconData] = useState<any | null>(null);
  const [upcomingEmis, setUpcomingEmis] = useState<any[]>([]);
  const [emiHorizonDays, setEmiHorizonDays] = useState<number>(30);
  const [regStatusFilter, setRegStatusFilter] = useState<string>('all');
  const [regTypeFilter, setRegTypeFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    axios
      .get('/api/SansthaDetails')
      .then((r) => {
        const row = Array.isArray(r.data) ? r.data[0] : r.data;
        if (row?.sansthaName) setSansthaName(row.sansthaName);
      })
      .catch(() => {});

    loadBaseBorrowings();
  }, []);

  useEffect(() => {
    if (activeSubTab === 'emis') {
      loadUpcomingEmis(emiHorizonDays);
    } else if (activeSubTab === 'reconciliation') {
      loadGlReconciliation(registerAsOnDate);
    }
  }, [activeSubTab, emiHorizonDays, registerAsOnDate]);

  const loadBaseBorrowings = async (asOnOverride?: string) => {
    setLoading(true);
    try {
      const targetAsOn = asOnOverride || registerAsOnDate;
      const res = await axios.get('/api/Borrowings', {
        params: { status: 'all', asOnDate: targetAsOn || undefined }
      });
      const items = res.data?.items || [];
      setBorrowings(items);
      const defaultId = selectedBorrowingId || urlBorrowingId || items[0]?.borrowingID || 0;
      if (defaultId > 0) {
        setSelectedBorrowingId(defaultId);
        await loadLedger(defaultId, ledgerFromDate, ledgerToDate);
      }
    } catch (err) {
      toast.error('बाह्य कर्ज अहवाल माहिती लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  const loadLedger = async (id: number, fromDt?: string, toDt?: string) => {
    if (!id) return;
    try {
      const res = await axios.get(`/api/Borrowings/${id}/ledger`, {
        params: {
          fromDate: fromDt || undefined,
          toDate: toDt || undefined
        }
      });
      setLedgerStatement(res.data);
    } catch (err) {
      toast.error('खाते खतावणी लोड करताना त्रुटी आली.');
    }
  };

  const loadGlReconciliation = async (asOnDt?: string) => {
    try {
      const res = await axios.get('/api/Borrowings/gl-reconciliation', {
        params: { asOnDate: asOnDt || undefined }
      });
      setGlReconData(res.data);
    } catch (err) {
      toast.error('GL vs SL ताळमेळ लोड करताना त्रुटी आली.');
    }
  };

  const handleSyncObFromReports = async () => {
    try {
      const res = await axios.post('/api/Borrowings/sync-opening-balances');
      toast.success(res.data?.message || 'आरंभिक शिल्लक सिंक झाली!');
      await loadGlReconciliation(registerAsOnDate);
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.response?.data || 'सिंक त्रुटी.';
      toast.error(typeof msg === 'string' ? msg : 'सिंक त्रुटी.');
    }
  };

  const loadUpcomingEmis = async (days: number) => {
    try {
      const res = await axios.get('/api/Borrowings/upcoming-emis', { params: { days } });
      setUpcomingEmis(res.data?.items || []);
    } catch (err) {
      toast.error('देय हप्ते कॅलेंडर लोड करताना त्रुटी आली.');
    }
  };

  const accountOptions = useMemo<SearchableSelectOption[]>(() => {
    return borrowings.map((b) => ({
      value: String(b.borrowingID),
      label: `${b.borrowingNo} — ${b.lenderName}${b.externalLoanAccountNo ? ` (A/c: ${b.externalLoanAccountNo})` : ''}`,
      subLabel: `स्थिती: ${b.status} • उचल: ₹${fmtAmt(b.disbursedAmount)} • येणे बाकी: ₹${fmtAmt(b.outstandingPrincipal)}`,
      badge: b.status
    }));
  }, [borrowings]);

  const filteredRegister = useMemo(() => {
    return borrowings.filter((b) => {
      if (regStatusFilter !== 'all' && b.status !== regStatusFilter) return false;
      if (regTypeFilter !== 'all' && b.borrowingType !== regTypeFilter) return false;
      return true;
    });
  }, [borrowings, regStatusFilter, regTypeFilter]);

  const exportEmisCsv = () => {
    const headers = [
      'BorrowingNo',
      'LenderName',
      'ExternalAccountNo',
      'InstallmentNo',
      'DueDate',
      'PrincipalDue',
      'InterestDue',
      'TotalDue',
      'Status'
    ];
    const rows = upcomingEmis.map((r) => [
      r.borrowingNo,
      `"${(r.lenderName || '').replace(/"/g, '""')}"`,
      r.externalLoanAccountNo || '',
      r.installmentNo,
      fmtDate(r.dueDate),
      r.principalDue,
      r.interestDue,
      r.totalDue,
      r.status
    ]);
    const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Borrowing_Due_EMIs_${emiHorizonDays}Days.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportRegisterCsv = () => {
    const headers = [
      'BorrowingNo',
      'LenderName',
      'ExternalAccountNo',
      'BorrowingType',
      'SanctionedAmount',
      'DisbursedAmount',
      'OutstandingPrincipal',
      'TotalInterestPaid',
      'InterestRate',
      'PledgedNetWeightGrams',
      'Status'
    ];
    const rows = filteredRegister.map((b) => [
      b.borrowingNo,
      `"${(b.lenderName || '').replace(/"/g, '""')}"`,
      b.externalLoanAccountNo || '',
      b.borrowingType,
      b.sanctionedAmount,
      b.disbursedAmount,
      b.outstandingPrincipal,
      b.totalInterestPaid,
      b.borrowingInterestRate,
      b.totalPledgedNetWeight || 0,
      b.status
    ]);
    const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Borrowing_Register_AsOn_${registerAsOnDate || 'Today'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-3 max-w-7xl mx-auto space-y-3 font-sans text-xs">
      {/* Top Bar */}
      <div className="bg-primary px-3.5 py-2.5 text-white rounded-sm shadow-sm flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded bg-white/15">
            <BookOpen size={18} />
          </div>
          <div>
            <h1 className="text-sm md:text-base font-bold">
              ५. बाह्य कर्ज खतावणी, देय हप्ते कॅलेंडर, रजिस्टर व GL ताळमेळ (Borrowing Reports)
            </h1>
            <p className="text-[10.5px] text-amber-100">
              संपूर्ण पासबुक स्टेटमेंट, हप्त्यांचे देय कॅलेंडर, बँकनिहाय कर्ज रजिस्टर व General Ledger vs Sub-Ledger ताळमेळ
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-2.5 py-1 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Printer size={13} /> A4 प्रिंट करा
          </button>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('borrowing-dashboard')}
              className="px-2.5 py-1 bg-white/15 hover:bg-white/25 text-white rounded text-xs font-bold cursor-pointer"
            >
              ← डॅशबोर्ड
            </button>
          )}
          {onClose && <CbsFormCloseButton onClose={onClose} variant="dark" />}
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-1.5 print:hidden">
        {[
          { id: 'ledger', label: '📖 १. बाह्य कर्ज खाते खतावणी (Account Khatavani)', icon: BookOpen },
          { id: 'emis', label: '📅 २. देय व थकीत हप्ते कॅलेंडर (Due EMIs Calendar)', icon: Calendar },
          { id: 'register', label: '🏛️ ३. बँकनिहाय रजिस्टर (Borrowing Register)', icon: Building2 },
          { id: 'reconciliation', label: '⚖️ ४. GL vs SL ताळमेळ (GL Reconciliation)', icon: Scale }
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveSubTab(t.id as any)}
            className={`px-3 py-1.5 rounded text-xs font-bold border transition cursor-pointer ${
              activeSubTab === t.id
                ? 'bg-[#B44814] text-white border-[#7C2418] shadow-2xs'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* =====================================================================
          SUB-TAB 1: ACCOUNT KHATAVANI & SCHEDULE
         ===================================================================== */}
      {activeSubTab === 'ledger' && (
        <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end print:hidden">
            <div className="md:col-span-6">
              <label className="block text-xs font-bold text-slate-700 mb-1">बाह्य कर्ज खाते निवडा</label>
              <SearchableSelect
                options={accountOptions}
                value={selectedBorrowingId ? String(selectedBorrowingId) : ''}
                onChange={(e) => {
                  const id = Number(e?.target ? e.target.value : e);
                  setSelectedBorrowingId(id);
                  if (id > 0) loadLedger(id, ledgerFromDate, ledgerToDate);
                }}
                placeholder="कर्ज क्र. किंवा बँक नावाने शोधा..."
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1">पासून दिनांक (From)</label>
              <CbsDateInput
                value={ledgerFromDate}
                maxToday
                onChange={(e) => {
                  const v = e.target.value;
                  setLedgerFromDate(v);
                  if (selectedBorrowingId > 0) loadLedger(selectedBorrowingId, v, ledgerToDate);
                }}
                className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono text-xs"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1">पर्यंत दिनांक (To)</label>
              <CbsDateInput
                value={ledgerToDate}
                maxToday
                onChange={(e) => {
                  const v = e.target.value;
                  setLedgerToDate(v);
                  if (selectedBorrowingId > 0) loadLedger(selectedBorrowingId, ledgerFromDate, v);
                }}
                className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono text-xs"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="button"
                onClick={() => {
                  setLedgerFromDate('');
                  setLedgerToDate(activeBizDate);
                  if (selectedBorrowingId > 0) loadLedger(selectedBorrowingId, '', activeBizDate);
                }}
                className="w-full py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded font-bold text-xs cursor-pointer"
              >
                सर्व कालावधी
              </button>
            </div>
          </div>

          {ledgerStatement?.account && (
            <div className="space-y-4">
              <div className="text-center border-b border-slate-300 pb-3">
                <div className="text-base font-black text-slate-900">{sansthaName}</div>
                <div className="text-xs font-bold text-slate-600">
                  बाह्य कर्ज खाते खतावणी व हप्ता विवरणपत्र (External Borrowing Account Ledger)
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200 text-xs">
                <div>
                  <span className="text-slate-500">संस्था कर्ज क्र.:</span>{' '}
                  <strong>{ledgerStatement.account.borrowingNo}</strong>
                </div>
                <div>
                  <span className="text-slate-500">बँक / पतसंस्था:</span>{' '}
                  <strong>{ledgerStatement.account.lenderName}</strong>
                </div>
                <div>
                  <span className="text-slate-500">बाह्य खाते क्र.:</span>{' '}
                  <strong>{ledgerStatement.account.externalLoanAccountNo || '—'}</strong>
                </div>
                <div>
                  <span className="text-slate-500">स्थिती:</span>{' '}
                  <strong>{ledgerStatement.account.status}</strong>
                </div>
                <div>
                  <span className="text-slate-500">मंजूर मर्यादा:</span>{' '}
                  <strong>₹{fmtAmt(ledgerStatement.account.sanctionedAmount)}</strong>
                </div>
                <div>
                  <span className="text-slate-500">एकूण उचल:</span>{' '}
                  <strong>₹{fmtAmt(ledgerStatement.account.disbursedAmount)}</strong>
                </div>
                <div>
                  <span className="text-slate-500">सध्या येणे मुद्दल:</span>{' '}
                  <strong className="text-rose-700">₹{fmtAmt(ledgerStatement.account.outstandingPrincipal)}</strong>
                </div>
                <div>
                  <span className="text-slate-500">व्याजदर व हप्ता:</span>{' '}
                  <strong>
                    {ledgerStatement.account.borrowingInterestRate}% • ₹{fmtAmt(ledgerStatement.account.installmentAmount)}
                  </strong>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-bold text-slate-800 mb-2">१. कालक्रमानुसार व्यवहार पासबुक (Passbook Entries)</h3>
                <table className="w-full text-xs border border-slate-200">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-2.5 py-2 text-left border">अ.क्र.</th>
                      <th className="px-2.5 py-2 text-left border">तारीख</th>
                      <th className="px-2.5 py-2 text-left border">संदर्भ व तपशील</th>
                      <th className="px-2.5 py-2 text-right border">कर्ज उचल जमा (Cr ₹)</th>
                      <th className="px-2.5 py-2 text-right border">मुद्दल परतफेड (Dr ₹)</th>
                      <th className="px-2.5 py-2 text-right border">दिलेले व्याज/शुल्क (₹)</th>
                      <th className="px-2.5 py-2 text-right border">येणे मुद्दल बाकी (₹)</th>
                      <th className="px-2.5 py-2 text-left border">व्हाउचर क्र.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(ledgerStatement.entries || []).map((e: any) => (
                      <tr key={e.srNo} className="hover:bg-slate-50">
                        <td className="px-2.5 py-1.5 border">{e.srNo}</td>
                        <td className="px-2.5 py-1.5 border">{fmtDate(e.date)}</td>
                        <td className="px-2.5 py-1.5 border">
                          <span className="font-semibold">{e.refNo}</span> — {e.particulars}
                        </td>
                        <td className="px-2.5 py-1.5 border text-right font-semibold text-[#9A3412]">
                          {e.creditBorrowed > 0 ? fmtAmt(e.creditBorrowed) : '—'}
                        </td>
                        <td className="px-2.5 py-1.5 border text-right font-semibold text-emerald-700">
                          {e.debitPrincipalPaid > 0 ? fmtAmt(e.debitPrincipalPaid) : '—'}
                        </td>
                        <td className="px-2.5 py-1.5 border text-right">
                          {e.interestAndChargesPaid > 0 ? fmtAmt(e.interestAndChargesPaid) : '—'}
                        </td>
                        <td className="px-2.5 py-1.5 border text-right font-bold text-slate-900">
                          ₹{fmtAmt(e.runningPrincipalBalance)}
                        </td>
                        <td className="px-2.5 py-1.5 border text-[11px]">{e.voucherNo}</td>
                      </tr>
                    ))}
                    {(ledgerStatement.entries || []).length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                          अद्याप कोणताही उचल किंवा परतफेड व्यवहार नोंदवलेला नाही.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* EMI Schedule Summary in Khatavani & Print */}
              {(ledgerStatement.schedules || []).length > 0 && (
                <div>
                  <h3 className="text-xs font-bold text-slate-800 mb-1.5">२. हप्ता वेळापत्रक स्थिती (Installment Schedule)</h3>
                  <table className="w-full text-[11px] border border-slate-300 border-collapse leading-tight">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-2 py-1 text-center border">#</th>
                        <th className="px-2 py-1 text-center border">देय तारीख</th>
                        <th className="px-2 py-1 text-right border">देय मुद्दल</th>
                        <th className="px-2 py-1 text-right border">देय व्याज</th>
                        <th className="px-2 py-1 text-right border">एकूण EMI</th>
                        <th className="px-2 py-1 text-right border">भरलेले मुद्दल</th>
                        <th className="px-2 py-1 text-right border">भरलेले व्याज</th>
                        <th className="px-2 py-1 text-center border">स्थिती</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerStatement.schedules.map((s: any) => (
                        <tr key={s.installmentNo}>
                          <td className="px-2 py-1 text-center border font-mono font-bold">{s.installmentNo}</td>
                          <td className="px-2 py-1 text-center border font-mono">{fmtDate(s.dueDate)}</td>
                          <td className="px-2 py-1 text-right border font-mono">₹{fmtAmt(s.principalDue)}</td>
                          <td className="px-2 py-1 text-right border font-mono">₹{fmtAmt(s.interestDue)}</td>
                          <td className="px-2 py-1 text-right border font-mono font-bold">₹{fmtAmt(s.totalInstallmentAmount)}</td>
                          <td className="px-2 py-1 text-right border font-mono text-emerald-700">₹{fmtAmt(s.principalPaid)}</td>
                          <td className="px-2 py-1 text-right border font-mono text-emerald-700">₹{fmtAmt(s.interestPaid)}</td>
                          <td className="px-2 py-1 text-center border font-bold">{s.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Re-pledged Gold Packets Summary in Khatavani & Print */}
              {(ledgerStatement.goldPledges || []).length > 0 && (
                <div>
                  <h3 className="text-xs font-bold text-slate-800 mb-1.5">३. संलग्न पुनर्गहाण सोने पाकिटे ({ledgerStatement.goldPledges.length})</h3>
                  <table className="w-full text-[11px] border border-slate-300 border-collapse leading-tight">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="px-2 py-1 text-left border">पाकीट क्र.</th>
                        <th className="px-2 py-1 text-left border">मूळ कर्जदार व कर्ज खाते</th>
                        <th className="px-2 py-1 text-right border">निव्वळ वजन</th>
                        <th className="px-2 py-1 text-right border">वाटप रक्कम</th>
                        <th className="px-2 py-1 text-center border">स्थिती</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerStatement.goldPledges.map((gp: any) => (
                        <tr key={gp.borrowingGoldPledgeID}>
                          <td className="px-2 py-1 border font-mono font-bold">{gp.packetNumber}</td>
                          <td className="px-2 py-1 border">{gp.borrowerName} ({gp.loanAccountNo})</td>
                          <td className="px-2 py-1 text-right border font-mono">{fmtWt(gp.netWeight)} g</td>
                          <td className="px-2 py-1 text-right border font-mono">₹{fmtAmt(gp.allocatedBorrowedAmount)}</td>
                          <td className="px-2 py-1 text-center border font-bold">
                            {gp.pledgeStatus} {gp.releasedDate ? `(${fmtDate(gp.releasedDate)})` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 2: UPCOMING & OVERDUE EMIS CALENDAR
         ===================================================================== */}
      {activeSubTab === 'emis' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-700">कालावधी निवडा:</span>
              {[7, 15, 30, 90, 365].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setEmiHorizonDays(d)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold border ${
                    emiHorizonDays === d
                      ? 'bg-[#B44814] text-white border-[#7C2418]'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  पुढील {d} दिवस (व सर्व थकीत)
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={exportEmisCsv}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Excel / CSV डाउनलोड
            </button>
          </div>

          <table className="w-full text-xs border border-slate-200">
            <thead className="bg-slate-100 text-slate-700">
              <tr>
                <th className="px-3 py-2 text-left border">देय तारीख</th>
                <th className="px-3 py-2 text-left border">बँक / पतसंस्था व खाते</th>
                <th className="px-3 py-2 text-center border">हप्ता #</th>
                <th className="px-3 py-2 text-right border">देय मुद्दल (₹)</th>
                <th className="px-3 py-2 text-right border">देय व्याज (₹)</th>
                <th className="px-3 py-2 text-right border">एकूण देय (₹)</th>
                <th className="px-3 py-2 text-center border">स्थिती</th>
                <th className="px-3 py-2 text-center border print:hidden">कृती</th>
              </tr>
            </thead>
            <tbody>
              {upcomingEmis.map((r, idx) => (
                <tr key={idx} className={r.isOverdue ? 'bg-rose-50/60' : 'hover:bg-slate-50'}>
                  <td className="px-3 py-2 border font-bold">{fmtDate(r.dueDate)}</td>
                  <td className="px-3 py-2 border">
                    <div className="font-bold text-slate-900">{r.lenderName}</div>
                    <div className="text-[11px] text-slate-500">
                      {r.borrowingNo} {r.externalLoanAccountNo ? `• A/c: ${r.externalLoanAccountNo}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2 border text-center font-bold">#{r.installmentNo}</td>
                  <td className="px-3 py-2 border text-right">₹{fmtAmt(r.principalDue)}</td>
                  <td className="px-3 py-2 border text-right">₹{fmtAmt(r.interestDue)}</td>
                  <td className="px-3 py-2 border text-right font-black text-rose-800">₹{fmtAmt(r.totalDue)}</td>
                  <td className="px-3 py-2 border text-center">
                    {r.isOverdue ? (
                      <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold">
                        {r.overdueDays} दिवस थकीत
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                        {r.daysRemaining === 0 ? 'आज देय' : `${r.daysRemaining} दिवसांत`}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 border text-center print:hidden">
                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => onNavigate('borrowing-repayment', { borrowingId: r.borrowingID })}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-bold"
                      >
                        हप्ता भरा →
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {upcomingEmis.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    निवडलेल्या कालावधीत कोणताही थकीत किंवा येणारा बाह्य कर्ज हप्ता नाही.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 3: LENDER-WISE MASTER REGISTER
         ===================================================================== */}
      {activeSubTab === 'register' && (
        <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-4 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2.5 print:hidden">
            <div className="flex flex-wrap items-end gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">अखेर दिनांक (As-On Date)</label>
                <CbsDateInput
                  value={registerAsOnDate}
                  maxToday
                  onChange={(e) => {
                    const dt = e.target.value;
                    setRegisterAsOnDate(dt);
                    if (dt) loadBaseBorrowings(dt);
                  }}
                  className="border border-slate-300 rounded px-2.5 py-1 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">स्थिती फिल्टर</label>
                <select
                  value={regStatusFilter}
                  onChange={(e) => setRegStatusFilter(e.target.value)}
                  className="border border-slate-300 rounded px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="all">सर्व स्थिती (All Status)</option>
                  <option value="Sanctioned">Sanctioned (मंजूर)</option>
                  <option value="Active">Active (सक्रिय)</option>
                  <option value="Closed">Closed (बंद)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">कर्ज प्रकार</label>
                <select
                  value={regTypeFilter}
                  onChange={(e) => setRegTypeFilter(e.target.value)}
                  className="border border-slate-300 rounded px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="all">सर्व कर्ज प्रकार (All Types)</option>
                  <option value="GOLD_REPLEDGE">सोने पुनर्गहाण (Gold Re-pledge)</option>
                  <option value="TERM_LOAN">सामान्य मुदत कर्ज (Term Loan)</option>
                  <option value="CASH_CREDIT_OD">कॅश क्रेडिट / OD</option>
                  <option value="FD_AGAINST_LOAN">FD तारण कर्ज</option>
                </select>
              </div>
            </div>
            <button
              type="button"
              onClick={exportRegisterCsv}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download size={13} /> रजिस्टर CSV डाउनलोड
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border border-slate-200">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th className="px-2.5 py-2 text-left border">कर्ज क्र.</th>
                  <th className="px-2.5 py-2 text-left border">बँक / पतसंस्था</th>
                  <th className="px-2.5 py-2 text-left border">प्रकार</th>
                  <th className="px-2.5 py-2 text-right border">मंजूर (₹)</th>
                  <th className="px-2.5 py-2 text-right border">उचल (₹)</th>
                  <th className="px-2.5 py-2 text-right border">येणे बाकी (₹)</th>
                  <th className="px-2.5 py-2 text-right border">दिलेले व्याज (₹)</th>
                  <th className="px-2.5 py-2 text-center border">दर %</th>
                  <th className="px-2.5 py-2 text-right border">गहाण सोने (ग्रॅम)</th>
                  <th className="px-2.5 py-2 text-center border">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                {filteredRegister.map((b) => (
                  <tr key={b.borrowingID} className="hover:bg-slate-50">
                    <td className="px-2.5 py-1.5 border font-bold">{b.borrowingNo}</td>
                    <td className="px-2.5 py-1.5 border">
                      <div className="font-semibold">{b.lenderName}</div>
                      {b.externalLoanAccountNo && (
                        <div className="text-[10px] text-slate-500">A/c: {b.externalLoanAccountNo}</div>
                      )}
                    </td>
                    <td className="px-2.5 py-1.5 border text-[11px]">{b.borrowingType}</td>
                    <td className="px-2.5 py-1.5 border text-right">{fmtAmt(b.sanctionedAmount)}</td>
                    <td className="px-2.5 py-1.5 border text-right">{fmtAmt(b.disbursedAmount)}</td>
                    <td className="px-2.5 py-1.5 border text-right font-bold text-rose-700">
                      {fmtAmt(b.outstandingPrincipal)}
                    </td>
                    <td className="px-2.5 py-1.5 border text-right">{fmtAmt(b.totalInterestPaid)}</td>
                    <td className="px-2.5 py-1.5 border text-center">{b.borrowingInterestRate}%</td>
                    <td className="px-2.5 py-1.5 border text-right">
                      {b.totalPledgedNetWeight > 0 ? `${fmtWt(b.totalPledgedNetWeight)} g` : '—'}
                    </td>
                    <td className="px-2.5 py-1.5 border text-center font-bold">{b.status}</td>
                  </tr>
                ))}
                {filteredRegister.length > 0 && (
                  <tr className="bg-slate-100 font-black">
                    <td colSpan={3} className="px-2.5 py-2 border text-right">एकूण (Total):</td>
                    <td className="px-2.5 py-2 border text-right">
                      ₹{fmtAmt(filteredRegister.reduce((s, x) => s + Number(x.sanctionedAmount || 0), 0))}
                    </td>
                    <td className="px-2.5 py-2 border text-right">
                      ₹{fmtAmt(filteredRegister.reduce((s, x) => s + Number(x.disbursedAmount || 0), 0))}
                    </td>
                    <td className="px-2.5 py-2 border text-right text-rose-800">
                      ₹{fmtAmt(filteredRegister.reduce((s, x) => s + Number(x.outstandingPrincipal || 0), 0))}
                    </td>
                    <td className="px-2.5 py-2 border text-right">
                      ₹{fmtAmt(filteredRegister.reduce((s, x) => s + Number(x.totalInterestPaid || 0), 0))}
                    </td>
                    <td className="px-2.5 py-2 border"></td>
                    <td className="px-2.5 py-2 border text-right">
                      {fmtWt(filteredRegister.reduce((s, x) => s + Number(x.totalPledgedNetWeight || 0), 0))} g
                    </td>
                    <td className="px-2.5 py-2 border"></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 4: GL vs SL RECONCILIATION
         ===================================================================== */}
      {activeSubTab === 'reconciliation' && (
        <div className="bg-white rounded-sm border border-slate-300 shadow-2xs p-4 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2.5 print:hidden">
            <div className="flex items-end gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-0.5">ताळमेळ अखेर दिनांक (As-On Date)</label>
                <CbsDateInput
                  value={registerAsOnDate}
                  maxToday
                  onChange={(e) => setRegisterAsOnDate(e.target.value)}
                  className="border border-slate-300 rounded px-2.5 py-1 text-xs font-mono"
                />
              </div>
              <button
                type="button"
                onClick={() => loadGlReconciliation(registerAsOnDate)}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw size={12} /> ताळमेळ तपासा
              </button>
            </div>
            <button
              type="button"
              onClick={handleSyncObFromReports}
              className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 rounded text-xs font-bold cursor-pointer"
            >
              🔄 आरंभिक शिल्लक (OB) GL सोबत सिंक करा
            </button>
          </div>

          {glReconData && (
            <div className="space-y-3">
              <div className={`p-3 rounded border flex items-center justify-between font-bold ${
                glReconData.isReconciled
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}>
                <span>
                  {glReconData.isReconciled
                    ? '✓ बाह्य कर्ज उप-खाती (Sub-Ledger) आणि जनरल लेजर (GL) १००% तंतोतंत जुळले आहेत!'
                    : `⚠ बाह्य कर्ज GL व उप-खात्यांमध्ये ₹${fmtAmt(Math.abs(glReconData.totalDifference || 0))} चा फरक आढळला आहे.`}
                </span>
                <span className="font-mono">
                  SL: ₹{fmtAmt(glReconData.totalSubLedgerApprovedPrincipal)} | GL (Cr): ₹{fmtAmt(glReconData.totalGlCreditBalance)}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border border-slate-300 border-collapse">
                  <thead className="bg-[#5A1A14] text-amber-50">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left border">देणे कर्ज GL लेजर नाव</th>
                      <th className="px-2.5 py-1.5 text-center border">सक्रिय खाती</th>
                      <th className="px-2.5 py-1.5 text-right border">उप-खाते मंजूर बाकी (SL ₹)</th>
                      <th className="px-2.5 py-1.5 text-right border">जनरल लेजर जमा बाकी (GL Cr ₹)</th>
                      <th className="px-2.5 py-1.5 text-right border">फरक (₹)</th>
                      <th className="px-2.5 py-1.5 text-right border">प्रलंबित उचल/परतफेड</th>
                      <th className="px-2.5 py-1.5 text-center border">स्थिती</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(glReconData.ledgers || []).map((row: any) => (
                      <tr key={row.ledgerId} className="hover:bg-slate-50">
                        <td className="px-2.5 py-1.5 border font-bold">{row.ledgerName}</td>
                        <td className="px-2.5 py-1.5 border text-center font-mono">{row.activeAccountsCount}</td>
                        <td className="px-2.5 py-1.5 border text-right font-mono font-bold">₹{fmtAmt(row.subLedgerApprovedPrincipal)}</td>
                        <td className="px-2.5 py-1.5 border text-right font-mono font-bold">₹{fmtAmt(row.glCreditBalance)}</td>
                        <td className={`px-2.5 py-1.5 border text-right font-mono font-bold ${Math.abs(row.difference) < 0.01 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          ₹{fmtAmt(row.difference)}
                        </td>
                        <td className="px-2.5 py-1.5 border text-right font-mono text-[11px] text-amber-800">
                          {row.pendingDisbursementAmount > 0 || row.pendingRepaymentAmount > 0
                            ? `उचल: ₹${fmtAmt(row.pendingDisbursementAmount)} | परतफेड: ₹${fmtAmt(row.pendingRepaymentAmount)}`
                            : '—'}
                        </td>
                        <td className="px-2.5 py-1.5 border text-center">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            row.status === 'Reconciled' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}>
                            {row.status === 'Reconciled' ? 'जुळले ✓' : 'तफावत!'}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {(glReconData.ledgers || []).length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                          या तारखेपर्यंत कोणतेही बाह्य कर्ज खाते आढळले नाही.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
