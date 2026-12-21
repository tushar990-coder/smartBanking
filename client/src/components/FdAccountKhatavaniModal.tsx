import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { X, BookOpen, Printer, Loader2, AlertCircle } from 'lucide-react';

interface FdKhatavaniTx {
  fdTransactionID: number;
  transactionDate: string;
  transactionType?: string;
  debitCredit: string;
  debit: number;
  credit: number;
  balance: number;
  amount: number;
  voucherNo?: string;
  passingStatus?: string;
  narration: string;
  isInterestPosting?: boolean;
  isCapitalizedInterest?: boolean;
  interestCredit?: number;
  interestDebit?: number;
  principalBalance?: number;
  interestBalance?: number;
}

interface FdKhatavaniResponse {
  account: {
    fdAccountID: number;
    schemeName: string;
    customerName: string;
    cifNo: string;
    accountNo: string;
    legacyAccountNumber?: string;
    openingDate: string;
    maturityDate: string;
    depositAmount: number;
    interestRate: number;
    maturityAmount: number;
    status: string;
    durationValue: number;
    durationType: string;
    nomineeName?: string;
    transactions: FdKhatavaniTx[];
  };
  interestPostingMethod: string;
  interestType: string;
  isOnInterest: boolean;
  totalInterestPosted: number;
  totalInterestPaid: number;
  closingPrincipalBalance: number;
  closingInterestBalance: number;
  closingCombinedBalance: number;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  fdAccountId: number;
}

const fmt = (n: number | undefined | null) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtDate = (iso?: string) => {
  if (!iso) return '-';
  const clean = iso.split('T')[0];
  const parts = clean.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : clean;
};

export const FdAccountKhatavaniModal: React.FC<Props> = ({ isOpen, onClose, fdAccountId }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<FdKhatavaniResponse | null>(null);

  useEffect(() => {
    if (!isOpen || !fdAccountId) return;
    let active = true;
    setLoading(true);
    setError('');
    axios
      .get(`/api/Reports/FdAccountKhatavani/${fdAccountId}`)
      .then((res) => {
        if (active) setData(res.data);
      })
      .catch((err) => {
        if (active) {
          setError(err?.response?.data?.message || 'मुदत ठेव खातावणी लोड करताना त्रुटी आली.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, fdAccountId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const acc = data?.account;
  const isOnInterest = Boolean(data?.isOnInterest);
  const txs = acc?.transactions || [];

  const handlePrint = () => {
    const printEl = document.getElementById('fd-settlement-khatavani-print-area');
    if (!printEl) return;
    const win = window.open('', '_blank', 'width=1100,height=750');
    if (!win) return;
    win.document.write(`
      <html>
        <head>
          <title>मुदत ठेव खातावणी - ${acc?.accountNo || ''}</title>
          <style>
            @page { size: A4 landscape; margin: 10mm; }
            body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; color: #1e293b; }
            table { width: 100%; border-collapse: collapse; margin-top: 8px; }
            th, td { border: 1px solid #94a3b8; padding: 4px 6px; }
            th { background: #5A1A14; color: #fff; text-align: left; font-size: 10.5px; }
            .num { text-align: right; font-family: monospace; white-space: nowrap; }
            .ctr { text-align: center; }
            .hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #5A1A14; padding-bottom: 6px; margin-bottom: 8px; }
            .badge { display: inline-block; padding: 2px 6px; border: 1px solid #94a3b8; border-radius: 3px; font-weight: bold; font-size: 10px; }
          </style>
        </head>
        <body>${printEl.innerHTML}</body>
      </html>
    `);
    win.document.close();
    win.focus();
    setTimeout(() => {
      win.print();
      win.close();
    }, 250);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-6xl max-h-[88vh] rounded-md shadow-2xl border border-slate-300 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-2.5 bg-[#1E3A8A] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="w-4 h-4 text-amber-300 shrink-0" />
            <h2 className="text-sm font-extrabold truncate">
              मुदत ठेव खातावणी (FD Account Khatavani)
              {acc?.accountNo ? ` — ${acc.accountNo}` : ''}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {data && (
              <button
                type="button"
                onClick={handlePrint}
                className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-900 border border-slate-300 rounded text-xs font-bold flex items-center gap-1 cursor-pointer shadow-2xs"
              >
                <Printer className="w-3.5 h-3.5 text-slate-700" />
                <span>प्रिंट (A4 लँडस्केप)</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs font-bold flex items-center gap-1 cursor-pointer shadow-2xs"
              title="बंद करा (Esc)"
            >
              <X className="w-3.5 h-3.5" />
              <span>बंद करा</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto p-3.5 space-y-3">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center text-[#5A1A14] gap-2">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span className="text-xs font-bold">मुदत ठेव खातावणी लोड होत आहे...</span>
            </div>
          ) : error ? (
            <div className="p-4 bg-rose-50 border border-rose-300 text-rose-800 rounded flex items-center gap-2 text-xs font-bold">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : acc && data ? (
            <div id="fd-settlement-khatavani-print-area" className="space-y-3">
              {/* FD Metadata & Scheme Setting Strip */}
              <div className="hdr p-2.5 bg-amber-50/70 border border-amber-200 rounded-sm flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-[#4A1410] text-xs">{acc.customerName}</span>
                    {acc.cifNo && (
                      <span className="badge px-1.5 py-0.5 bg-white border border-amber-300 text-[#5A1A14] font-mono text-[10px] font-bold rounded">
                        CIF: {acc.cifNo}
                      </span>
                    )}
                    <span className="badge px-1.5 py-0.5 bg-white border border-slate-300 text-slate-800 font-mono text-[10px] font-bold rounded">
                      ठेव क्र.: {acc.accountNo}
                    </span>
                    {acc.legacyAccountNumber && (
                      <span className="badge px-1.5 py-0.5 bg-purple-50 border border-purple-200 text-purple-900 font-mono text-[10px] font-bold rounded">
                        जुनी पावती: {acc.legacyAccountNumber}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-slate-700 font-medium">
                    <span>योजना: <strong className="text-[#5A1A14]">{acc.schemeName}</strong></span>
                    <span>ठेव दि.: <strong className="font-mono">{fmtDate(acc.openingDate)}</strong></span>
                    <span>मुदतपूर्ती दि.: <strong className="font-mono">{fmtDate(acc.maturityDate)}</strong></span>
                    <span>व्याजदर: <strong className="font-mono">{acc.interestRate}%</strong></span>
                    <span>मुद्दल: <strong className="font-mono">₹{fmt(acc.depositAmount)}</strong></span>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1">
                  <span
                    className={`badge px-2.5 py-0.5 rounded font-bold text-[10.5px] border ${
                      isOnInterest
                        ? 'bg-orange-100 text-orange-950 border-orange-300'
                        : 'bg-emerald-100 text-emerald-950 border-emerald-300'
                    }`}
                  >
                    {isOnInterest
                      ? '⚙️ सेटिंग: व्याजावर व्याज (On Interest — कॅपिटलाइझ्ड)'
                      : '⚙️ सेटिंग: मुद्दलावर व्याज (On Principal — स्वतंत्र देणे व्याज)'}
                  </span>
                  <div className="text-[10.5px] font-mono font-bold text-slate-700">
                    {isOnInterest ? (
                      <>
                        मुद्दल ₹{fmt(data.closingPrincipalBalance)} + कॅप व्याज ₹{fmt(data.closingInterestBalance)} ={' '}
                        <span className="text-[#5A1A14]">एकूण ₹{fmt(data.closingCombinedBalance)}</span>
                      </>
                    ) : (
                      <>
                        मुद्दल शिल्लक ₹{fmt(data.closingPrincipalBalance)} | देणे व्याज शिल्लक{' '}
                        <span className="text-emerald-800">₹{fmt(data.closingInterestBalance)}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Scheme-Aware Khatavani Table */}
              <div className="border border-slate-300 rounded-sm overflow-x-auto">
                <table className="w-full border-collapse text-[11px] leading-tight">
                  <thead className="bg-[#5A1A14] text-amber-50 font-bold whitespace-nowrap">
                    {isOnInterest ? (
                      <tr>
                        <th className="px-2 py-1.5 text-center border-r border-amber-400/20 w-9">#</th>
                        <th className="px-2 py-1.5 text-center border-r border-amber-400/20 w-24">दिनांक</th>
                        <th className="px-2 py-1.5 border-r border-amber-400/20 w-40">व्हाउचर क्र.</th>
                        <th className="px-2 py-1.5 border-r border-amber-400/20">तपशील (Narration)</th>
                        <th className="px-2 py-1.5 text-right border-r border-amber-400/20 w-28">नावे (Dr ₹)</th>
                        <th className="px-2 py-1.5 text-right border-r border-amber-400/20 w-28">मुद्दल जमा (Cr ₹)</th>
                        <th className="px-2 py-1.5 text-right border-r border-amber-400/20 w-32 bg-orange-900/40">
                          व्याज पोस्टिंग (+कॅप Cr)
                        </th>
                        <th className="px-2 py-1.5 text-right w-32">एकूण ठेव शिल्लक (₹)</th>
                      </tr>
                    ) : (
                      <tr>
                        <th className="px-2 py-1.5 text-center border-r border-amber-400/20 w-9">#</th>
                        <th className="px-2 py-1.5 text-center border-r border-amber-400/20 w-24">दिनांक</th>
                        <th className="px-2 py-1.5 border-r border-amber-400/20 w-36">व्हाउचर क्र.</th>
                        <th className="px-2 py-1.5 border-r border-amber-400/20">तपशील (Narration)</th>
                        <th className="px-2 py-1.5 text-right border-r border-amber-400/20 w-24">मुद्दल नावे (Dr)</th>
                        <th className="px-2 py-1.5 text-right border-r border-amber-400/20 w-24">मुद्दल जमा (Cr)</th>
                        <th className="px-2 py-1.5 text-right border-r border-amber-400/20 w-28">मुद्दल शिल्लक (₹)</th>
                        <th className="px-2 py-1.5 text-right border-r border-amber-400/20 w-28 bg-emerald-900/40">
                          व्याज पोस्टिंग (Cr)
                        </th>
                        <th className="px-2 py-1.5 text-right border-r border-amber-400/20 w-24 bg-rose-900/30">
                          व्याज अदा (Dr)
                        </th>
                        <th className="px-2 py-1.5 text-right w-28 bg-emerald-950/40">देणे व्याज शिल्लक</th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {txs.length === 0 ? (
                      <tr>
                        <td colSpan={isOnInterest ? 8 : 10} className="py-8 text-center text-slate-500 font-semibold">
                          या मुदत ठेव पावतीवर अद्याप कोणतीही खातावणी नोंद नाही.
                        </td>
                      </tr>
                    ) : (
                      txs.map((tx, idx) => {
                        const isIntRow = Boolean(tx.isInterestPosting || (tx.interestCredit || 0) > 0 || (tx.interestDebit || 0) > 0);
                        return (
                          <tr
                            key={`${tx.fdTransactionID}-${idx}`}
                            className={
                              tx.isInterestPosting
                                ? isOnInterest
                                  ? 'bg-orange-50/50 hover:bg-orange-50'
                                  : 'bg-emerald-50/50 hover:bg-emerald-50'
                                : 'bg-white hover:bg-amber-50/40'
                            }
                          >
                            <td className="ctr px-2 py-1.5 text-center font-mono text-slate-500 border-r border-slate-200">
                              {idx + 1}
                            </td>
                            <td className="ctr px-2 py-1.5 text-center font-mono whitespace-nowrap border-r border-slate-200">
                              {fmtDate(tx.transactionDate)}
                            </td>
                            <td className="px-2 py-1.5 font-mono text-[10px] text-[#5A1A14] whitespace-nowrap border-r border-slate-200">
                              {tx.voucherNo || '-'}
                            </td>
                            <td className="px-2 py-1.5 border-r border-slate-200">
                              <span className="font-medium text-slate-800">{tx.narration}</span>
                              {tx.isInterestPosting && (
                                <span
                                  className={`ml-1.5 inline-block px-1.5 py-0.2 rounded text-[9.5px] font-bold border ${
                                    isOnInterest
                                      ? 'bg-orange-100 text-orange-900 border-orange-300'
                                      : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                  }`}
                                >
                                  {isOnInterest ? '+कॅप व्याज पोस्टिंग' : 'देणे व्याज पोस्टिंग'}
                                </span>
                              )}
                            </td>

                            {isOnInterest ? (
                              <>
                                <td className="num px-2 py-1.5 text-right font-mono text-rose-700 border-r border-slate-200 whitespace-nowrap">
                                  {tx.debit > 0 ? `₹${fmt(tx.debit)}` : '-'}
                                </td>
                                <td className="num px-2 py-1.5 text-right font-mono text-emerald-800 border-r border-slate-200 whitespace-nowrap">
                                  {!tx.isInterestPosting && tx.credit > 0 ? `₹${fmt(tx.credit)}` : '-'}
                                </td>
                                <td className="num px-2 py-1.5 text-right font-mono font-bold text-orange-800 bg-orange-50/40 border-r border-slate-200 whitespace-nowrap">
                                  {(tx.interestCredit || 0) > 0 ? `+ ₹${fmt(tx.interestCredit)}` : '-'}
                                </td>
                                <td className="num px-2 py-1.5 text-right font-mono font-extrabold text-[#4A1410] whitespace-nowrap">
                                  ₹{fmt(tx.balance)}
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="num px-2 py-1.5 text-right font-mono text-rose-700 border-r border-slate-200 whitespace-nowrap">
                                  {!isIntRow && tx.debit > 0 ? `₹${fmt(tx.debit)}` : '-'}
                                </td>
                                <td className="num px-2 py-1.5 text-right font-mono text-emerald-800 border-r border-slate-200 whitespace-nowrap">
                                  {!isIntRow && tx.credit > 0 ? `₹${fmt(tx.credit)}` : '-'}
                                </td>
                                <td className="num px-2 py-1.5 text-right font-mono font-bold text-slate-900 border-r border-slate-200 whitespace-nowrap">
                                  ₹{fmt(tx.principalBalance)}
                                </td>
                                <td className="num px-2 py-1.5 text-right font-mono font-bold text-emerald-800 bg-emerald-50/40 border-r border-slate-200 whitespace-nowrap">
                                  {(tx.interestCredit || 0) > 0 ? `+ ₹${fmt(tx.interestCredit)}` : '-'}
                                </td>
                                <td className="num px-2 py-1.5 text-right font-mono font-bold text-rose-700 bg-rose-50/30 border-r border-slate-200 whitespace-nowrap">
                                  {(tx.interestDebit || 0) > 0 ? `- ₹${fmt(tx.interestDebit)}` : '-'}
                                </td>
                                <td className="num px-2 py-1.5 text-right font-mono font-extrabold text-emerald-950 bg-emerald-50/30 whitespace-nowrap">
                                  ₹{fmt(tx.interestBalance)}
                                </td>
                              </>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot className="bg-amber-50/90 border-t-2 border-[#5A1A14] font-mono font-extrabold text-[11px] text-[#4A1410]">
                    {isOnInterest ? (
                      <tr>
                        <td colSpan={4} className="px-2 py-2 text-right font-sans">
                          अंतिम शिल्लक सारांश (Closing Summary):
                        </td>
                        <td className="num px-2 py-2 text-right text-rose-700">
                          {data.totalInterestPaid > 0 ? `₹${fmt(data.totalInterestPaid)}` : '-'}
                        </td>
                        <td className="num px-2 py-2 text-right text-emerald-800">
                          ₹{fmt(data.closingPrincipalBalance)}
                        </td>
                        <td className="num px-2 py-2 text-right text-orange-800">
                          + ₹{fmt(data.totalInterestPosted)}
                        </td>
                        <td className="num px-2 py-2 text-right text-[#5A1A14]">
                          ₹{fmt(data.closingCombinedBalance)}
                        </td>
                      </tr>
                    ) : (
                      <tr>
                        <td colSpan={6} className="px-2 py-2 text-right font-sans">
                          अंतिम शिल्लक सारांश (Closing Summary):
                        </td>
                        <td className="num px-2 py-2 text-right text-slate-900">
                          ₹{fmt(data.closingPrincipalBalance)}
                        </td>
                        <td className="num px-2 py-2 text-right text-emerald-800">
                          + ₹{fmt(data.totalInterestPosted)}
                        </td>
                        <td className="num px-2 py-2 text-right text-rose-700">
                          {data.totalInterestPaid > 0 ? `- ₹${fmt(data.totalInterestPaid)}` : '-'}
                        </td>
                        <td className="num px-2 py-2 text-right text-emerald-950">
                          ₹{fmt(data.closingInterestBalance)}
                        </td>
                      </tr>
                    )}
                  </tfoot>
                </table>
              </div>
            </div>
          ) : null}
        </div>

        {/* Modal Footer */}
        <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          {data && (
            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>प्रिंट (A4 लँडस्केप)</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>बंद करा (Close)</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default FdAccountKhatavaniModal;
