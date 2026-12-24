import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { useAuth } from '../context/AuthContext';
import { getEffectiveBranchId, getLockedBranchId, isHeadOfficeUser } from '../utils/branchAccess';
import CbsDateInput from './common/CbsDateInput';
import CbsQuestPdfReportViewer from './common/CbsQuestPdfReportViewer';
import {
  CbsPaperPreset,
  UnauthorizedPdfError,
  buildCleanAddressLine,
  formatDateDmy,
  getPdfAuthHeaders,
  parsePaperPreset,
  postQuestPdfBlob,
} from '../utils/cbsPdfReportUtils';

export interface VoucherBatchPrintProps {
  onClose?: () => void;
}

export default function VoucherBatchPrint({ onClose }: VoucherBatchPrintProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHOUser = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const getBizDateStr = (b?: string) => {
    if (b && b.trim()) return b.split('T')[0];
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  };

  const [startDate, setStartDate] = useState<string>(() => getBizDateStr(user?.businessDate));
  const [endDate, setEndDate] = useState<string>(() => getBizDateStr(user?.businessDate));
  const [voucherType, setVoucherType] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'report-table' | 'voucher-slips'>('report-table');
  const [paperPreset, setPaperPreset] = useState<CbsPaperPreset>('a4-portrait');
  const [signatureTier, setSignatureTier] = useState<'voucher-3-tier' | '4-tier' | '3-tier'>('voucher-3-tier');
  const [digitMode, setDigitMode] = useState<'marathi' | 'english'>('english');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => String(getEffectiveBranchId(user, globalBranchId) ?? 'all'));
  const [branches, setBranches] = useState<any[]>([]);

  const [vouchers, setVouchers] = useState<any[]>([]);
  const [sanstha, setSanstha] = useState<any>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>('VoucherBatch.pdf');

  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (user?.businessDate) {
      const bDate = getBizDateStr(user.businessDate);
      setStartDate(bDate);
      setEndDate(bDate);
    }
  }, [user?.businessDate]);

  useEffect(() => {
    const headers = getPdfAuthHeaders(user?.token);
    axios.get('/api/SansthaDetails', { headers })
      .then((res) => {
        if (res.data) {
          if (Array.isArray(res.data) && res.data.length > 0) setSanstha(res.data[0]);
          else if (!Array.isArray(res.data)) setSanstha(res.data);
        }
      })
      .catch((err) => console.error('Failed to load sanstha details', err));

    axios.get('/api/Branches', { headers })
      .then((res) => {
        if (Array.isArray(res.data)) setBranches(res.data);
      })
      .catch((err) => console.error('Failed to load branches', err));
  }, []);

  const fetchVouchers = async (sDate = startDate, eDate = endDate, vType = voucherType, bId = selectedBranchId) => {
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, any> = {
        startDate: sDate,
        endDate: eDate,
        type: vType
      };
      if (bId && bId !== 'all') params.branchId = Number(bId);
      const res = await axios.get('/api/Vouchers/batch', {
        params,
        headers: getPdfAuthHeaders(user?.token)
      });
      const list = Array.isArray(res.data) ? res.data : [];
      setVouchers(list);
      if (list.length === 0) {
        if (pdfUrlRef.current) {
          URL.revokeObjectURL(pdfUrlRef.current);
          pdfUrlRef.current = null;
        }
        setPdfUrl(null);
        setError('या तारखांमध्ये व निवडलेल्या प्रकारात कोणतेही व्हाउचर आढळले नाहीत.');
        setLoading(false);
      }
    } catch (err: any) {
      console.error('Failed to fetch vouchers:', err);
      setVouchers([]);
      if (err instanceof UnauthorizedPdfError || err?.response?.status === 401) {
        const msg = 'सत्र अद्ययावत आवश्यक — मुख्य टॅबवर लॉगिन केल्यावर पुन्हा प्रयत्न करा.';
        setError(msg);
        toast.error(msg);
      } else {
        setError(err?.response?.data?.message || err?.message || 'व्हाउचर डेटा लोड करताना त्रुटी आली.');
      }
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchVouchers(startDate, endDate, voucherType, selectedBranchId);
  }, []);

  const resolvedBranchName = useMemo(() => {
    if (selectedBranchId === 'all') return 'सर्व शाखा (All Branches)';
    const found = branches.find((b) => String(b.branchID) === String(selectedBranchId));
    return found?.branchName || user?.branchName || 'मुख्य शाखा';
  }, [selectedBranchId, branches, user?.branchName]);

  const getVoucherTypeLabel = (vType?: string) => {
    switch (vType) {
      case 'Receipt': return 'जमा पावती (Receipt)';
      case 'Payment': return 'नावे पावती (Payment)';
      case 'Journal': return 'जर्नल (Journal)';
      case 'Contra': return 'कॉन्ट्रा (Contra)';
      default: return vType || '-';
    }
  };

  const getVoucherPartySummary = (v: any) => {
    const details = Array.isArray(v.voucherDetails) ? v.voucherDetails : [];
    const partyDet =
      details.find((det: any) => det.customer != null || det.member?.customer != null || det.member != null) ||
      details.find((det: any) => det.ledger?.ledgerName !== 'Cash' && !det.ledger?.ledgerName?.includes('रोख')) ||
      details[0];

    const cust = partyDet?.customer || partyDet?.member?.customer;
    const cif = cust?.cifNo || cust?.CIFNo || '';
    const legacyNo = cust?.legacyCustomerNo || cust?.LegacyCustomerNo || '';
    const name = [
      cust?.firstName || cust?.FirstName || partyDet?.member?.firstName || partyDet?.member?.FirstName || '',
      cust?.middleName || cust?.MiddleName || partyDet?.member?.middleName || partyDet?.member?.MiddleName || '',
      cust?.lastName || cust?.LastName || partyDet?.member?.lastName || partyDet?.member?.LastName || ''
    ].filter(Boolean).join(' ').trim();

    const codeStr = cif
      ? `${cif}${legacyNo ? ` (जुना: ${legacyNo})` : ''}`
      : legacyNo ? `जुना खा.नं: ${legacyNo}` : '';

    return codeStr || name
      ? `${codeStr ? `${codeStr} - ` : ''}${name}`.trim()
      : partyDet?.ledger?.ledgerName || '-';
  };

  const filteredVouchers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return vouchers;
    return vouchers.filter((v) => {
      const vNo = String(v.voucherNo || '').toLowerCase();
      const narr = String(v.narration || '').toLowerCase();
      const party = getVoucherPartySummary(v).toLowerCase();
      const ledgerMatch = (v.voucherDetails || []).some((det: any) =>
        String(det.ledger?.ledgerName || '').toLowerCase().includes(q)
      );
      return vNo.includes(q) || narr.includes(q) || party.includes(q) || ledgerMatch;
    });
  }, [vouchers, searchQuery]);

  const metrics = useMemo(() => {
    let totalDr = 0;
    let totalCr = 0;
    filteredVouchers.forEach((v) => {
      (v.voucherDetails || []).forEach((det: any) => {
        const amt = Number(det.amount || 0);
        if (det.drCr === 'Dr') totalDr += amt;
        if (det.drCr === 'Cr') totalCr += amt;
      });
    });
    return { count: filteredVouchers.length, totalDr, totalCr };
  }, [filteredVouchers]);

  useEffect(() => {
    if (vouchers.length === 0) return;
    if (filteredVouchers.length === 0) {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = null;
      }
      setPdfUrl(null);
      setError('शोध शब्दानुसार कोणताही व्हाउचर आढळला नाही.');
      return;
    }

    let active = true;
    const renderPdf = async () => {
      setLoading(true);
      setError(null);
      try {
        const { format, orientation } = parsePaperPreset(paperPreset);
        const mapped = filteredVouchers.map((v) => {
          const details = Array.isArray(v.voucherDetails) ? v.voucherDetails : [];
          const vDr = details.filter((d: any) => d.drCr === 'Dr').reduce((s: number, d: any) => s + Number(d.amount || 0), 0);
          const vCr = details.filter((d: any) => d.drCr === 'Cr').reduce((s: number, d: any) => s + Number(d.amount || 0), 0);
          return {
            voucherDate: v.voucherDate || '',
            voucherNo: v.voucherNo || '-',
            voucherType: v.voucherType || 'Journal',
            voucherTypeLabel: getVoucherTypeLabel(v.voucherType),
            branchName: v?.branch?.branchName || resolvedBranchName,
            partySummary: getVoucherPartySummary(v),
            narration: v.narration || '',
            totalDr: Number(vDr.toFixed(2)),
            totalCr: Number(vCr.toFixed(2)),
            lines: details.map((d: any) => ({
              ledgerName: d.ledger?.ledgerName || '-',
              drCr: d.drCr === 'Cr' ? 'Cr' : 'Dr',
              amount: Number(d.amount || 0)
            }))
          };
        });

        const payload = {
          sansthaName: sanstha?.sansthaName || 'सहकारी पतसंस्था मर्यादित',
          addressLine: buildCleanAddressLine(sanstha),
          regNo: sanstha?.registrationNo || '-',
          regDate: sanstha?.registrationDate ? formatDateDmy(sanstha.registrationDate) : '-',
          branchName: resolvedBranchName,
          startDate,
          endDate,
          voucherTypeFilter: voucherType,
          viewMode,
          signatureMode: signatureTier,
          isMarathiDigits: digitMode === 'marathi',
          preparedBy: user ? `${user.username} (${user.role})` : 'Admin',
          vouchers: mapped,
          totalDr: Number(metrics.totalDr.toFixed(2)),
          totalCr: Number(metrics.totalCr.toFixed(2)),
          format,
          orientation
        };

        const blob = await postQuestPdfBlob('/api/ReportPdf/VoucherBatch', payload, user?.token);
        if (!active) return;
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        const nextUrl = URL.createObjectURL(blob);
        pdfUrlRef.current = nextUrl;
        setPdfUrl(nextUrl);
        const modeTag = viewMode === 'voucher-slips' ? 'Slips' : 'Register';
        const orientTag = orientation === 'portrait' ? 'Portrait' : 'Landscape';
        setFilename(`VoucherBatch_${modeTag}_${format}_${orientTag}_${startDate}_to_${endDate}.pdf`);
      } catch (err: any) {
        if (!active) return;
        if (err instanceof UnauthorizedPdfError) {
          setError(err.message);
          toast.error(err.message);
        } else {
          setError(err?.message || 'व्हाउचर बॅच PDF तयार करताना त्रुटी आली.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    renderPdf();
    return () => { active = false; };
  }, [filteredVouchers, viewMode, paperPreset, signatureTier, digitMode, sanstha, resolvedBranchName]);

  const handleExportExcel = () => {
    if (filteredVouchers.length === 0) {
      toast.error('एक्सपोर्ट करण्यासाठी व्हाउचर उपलब्ध नाहीत.');
      return;
    }
    const excelRows: any[] = [];
    filteredVouchers.forEach((v, idx) => {
      const details = Array.isArray(v.voucherDetails) ? v.voucherDetails : [];
      const vDr = details.filter((det: any) => det.drCr === 'Dr').reduce((s: number, det: any) => s + Number(det.amount || 0), 0);
      const vCr = details.filter((det: any) => det.drCr === 'Cr').reduce((s: number, det: any) => s + Number(det.amount || 0), 0);
      const ledgersText = details
        .map((det: any) => `${det.ledger?.ledgerName || '-'} (${det.drCr}: ₹${Number(det.amount || 0).toFixed(2)})`)
        .join(' | ');

      excelRows.push({
        'अ.क्र.': idx + 1,
        'दिनांक': formatDateDmy(v.voucherDate),
        'व्हाउचर क्र.': v.voucherNo || '-',
        'व्हाउचर प्रकार': getVoucherTypeLabel(v.voucherType),
        'खातेदार / पार्टी': getVoucherPartySummary(v),
        'लेजर तपशील': ledgersText,
        'तपशील (Narration)': v.narration || '-',
        'नावे (Dr ₹)': Number(vDr.toFixed(2)),
        'जमा (Cr ₹)': Number(vCr.toFixed(2))
      });
    });

    excelRows.push({
      'अ.क्र.': '',
      'दिनांक': '',
      'व्हाउचर क्र.': '',
      'व्हाउचर प्रकार': '',
      'खातेदार / पार्टी': '',
      'लेजर तपशील': '',
      'तपशील (Narration)': 'एकूण व्यवहार बेरीज (Grand Total):',
      'नावे (Dr ₹)': Number(metrics.totalDr.toFixed(2)),
      'जमा (Cr ₹)': Number(metrics.totalCr.toFixed(2))
    });

    const ws = XLSX.utils.json_to_sheet(excelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Voucher_Register');
    XLSX.writeFile(wb, `SmartBanking_Voucher_Print_${startDate}_to_${endDate}.xlsx`);
  };

  const toolbarControls = (
    <>
      <select
        value={selectedBranchId}
        disabled={!isHOUser}
        onChange={(e) => setSelectedBranchId(e.target.value)}
        className="h-6 border border-white/40 rounded px-1.5 text-[11px] font-medium bg-white text-slate-900 focus:outline-none w-28 disabled:bg-slate-100 disabled:text-slate-600 shrink-0"
      >
        {isHOUser && <option value="all">सर्व शाखा</option>}
        {(lockedBranchId ? branches.filter((b: any) => b.branchID === lockedBranchId) : branches).map((b: any) => (
          <option key={b.branchID} value={String(b.branchID)}>
            {b.branchName}
          </option>
        ))}
      </select>

      <div className="flex items-center gap-1 bg-white/95 text-slate-900 rounded px-1 h-6 shrink-0">
        <CbsDateInput
          maxToday
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]"
        />
        <span className="text-[10px] text-slate-500 font-bold">ते</span>
        <CbsDateInput
          maxToday
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="h-5 border-0 px-0.5 text-[11px] font-medium bg-transparent focus:outline-none w-[90px]"
        />
      </div>

      <select
        value={voucherType}
        onChange={(e) => setVoucherType(e.target.value)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="All">सर्व प्रकार</option>
        <option value="Receipt">जमा (Receipt)</option>
        <option value="Payment">नावे (Payment)</option>
        <option value="Journal">जर्नल (Journal)</option>
        <option value="Contra">कॉन्ट्रा (Contra)</option>
      </select>

      <input
        type="text"
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        placeholder="शोधा..."
        className="h-6 w-24 border border-white/40 rounded px-1.5 text-[11px] bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none shrink-0"
      />

      <select
        value={viewMode}
        onChange={(e) => setViewMode(e.target.value as 'report-table' | 'voucher-slips')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-bold bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="report-table">अहवाल तक्ता</option>
        <option value="voucher-slips">व्हाउचर स्लिप (2/पान)</option>
      </select>

      <select
        value={digitMode}
        onChange={(e) => setDigitMode(e.target.value as 'marathi' | 'english')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="english">123</option>
        <option value="marathi">मराठी</option>
      </select>

      <select
        value={signatureTier}
        onChange={(e) => setSignatureTier(e.target.value as 'voucher-3-tier' | '4-tier' | '3-tier')}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="voucher-3-tier">३-स्तर</option>
        <option value="4-tier">४-स्तर</option>
      </select>

      <select
        value={paperPreset}
        onChange={(e) => setPaperPreset(e.target.value as CbsPaperPreset)}
        className="h-6 border border-white/40 rounded px-1 text-[11px] font-medium bg-white text-slate-900 focus:outline-none shrink-0"
      >
        <option value="a4-portrait">A4 पोर्ट्रेट</option>
        <option value="a4-landscape">A4 लँडस्केप</option>
        <option value="legal-portrait">Legal पोर्ट्रेट</option>
        <option value="legal-landscape">Legal लँडस्केप</option>
      </select>
    </>
  );

  return (
    <CbsQuestPdfReportViewer
      title="व्हाउचर बॅच प्रिंट"
      pdfUrl={pdfUrl}
      filename={filename}
      loading={loading}
      loadingText="व्हाउचर बॅच QuestPDF तयार होत आहे..."
      error={error}
      onView={() => fetchVouchers(startDate, endDate, voucherType, selectedBranchId)}
      onExportExcel={handleExportExcel}
      hasData={filteredVouchers.length > 0}
      onClose={onClose}
      toolbarControls={toolbarControls}
    />
  );
}
