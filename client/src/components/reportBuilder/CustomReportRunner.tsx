import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { RefreshCw, Pencil, Sparkles, AlertCircle } from 'lucide-react';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isHeadOfficeUser, getLockedBranchId } from '../../utils/branchAccess';
import CbsReportLayout, { SansthaDetails } from '../common/CbsReportLayout';
import CbsDateInput from '../common/CbsDateInput';
import { exportCustomReportToExcel } from '../../utils/customReportExcelExport';
import {
  CustomReportTemplateDto,
  ReportExecuteColumnDto,
  ReportExecuteResponseDto
} from '../../utils/reportBuilderTypes';

export interface CustomReportRunnerProps {
  templateId?: number | null;
  onEdit?: (templateId: number) => void;
  onClose?: () => void;
}

interface BranchOption {
  branchID: number;
  branchName: string;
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

function toMarathiNum(val: string | number, enabled: boolean): string {
  const s = String(val);
  if (!enabled) return s;
  return s.replace(/[0-9]/g, (d) => MARATHI_DIGITS[d] || d);
}

function formatCell(raw: unknown, dataType: ReportExecuteColumnDto['dataType'], marathi: boolean): string {
  if (raw === null || raw === undefined || raw === '') return '-';
  if (dataType === 'currency') {
    const n = Number(raw);
    if (!Number.isFinite(n)) return '-';
    return toMarathiNum(n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), marathi);
  }
  if (dataType === 'number') {
    const n = Number(raw);
    if (!Number.isFinite(n)) return '-';
    const s = Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toFixed(2);
    return toMarathiNum(s, marathi);
  }
  if (dataType === 'date') {
    const clean = String(raw).split('T')[0].trim();
    const parts = clean.split('-');
    const disp = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : clean;
    return toMarathiNum(disp, marathi);
  }
  if (dataType === 'boolean') {
    const flag = raw === true || String(raw).toLowerCase() === 'true';
    return flag ? 'होय' : 'नाही';
  }
  return toMarathiNum(String(raw), marathi);
}

function formatPeriodDate(iso?: string | null): string {
  if (!iso) return '-';
  const clean = iso.split('T')[0].trim();
  const parts = clean.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : clean;
}

export default function CustomReportRunner({
  templateId = null,
  onEdit,
  onClose
}: CustomReportRunnerProps) {
  const { user, globalBranchId } = useAuth();
  const isHo = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const effectiveTemplateId = useMemo(() => {
    if (templateId && templateId > 0) return templateId;
    try {
      const fromUrl = Number(new URLSearchParams(window.location.search).get('templateId'));
      return Number.isFinite(fromUrl) && fromUrl > 0 ? fromUrl : null;
    } catch {
      return null;
    }
  }, [templateId]);

  const [template, setTemplate] = useState<CustomReportTemplateDto | null>(null);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [sansthaInfo, setSansthaInfo] = useState<SansthaDetails | null>(null);
  const [reportData, setReportData] = useState<ReportExecuteResponseDto | null>(null);

  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(() => {
    if (!isHo) return lockedBranchId;
    if (globalBranchId && globalBranchId !== 'all' && /^\d+$/.test(String(globalBranchId))) {
      return Number(globalBranchId);
    }
    return null;
  });
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [marathiDigits, setMarathiDigits] = useState<boolean>(true);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isPdfDownloading, setIsPdfDownloading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const executeReport = useCallback(
    async (
      tpl: CustomReportTemplateDto,
      branchId: number | null,
      dFrom: string,
      dTo: string
    ) => {
      setIsLoading(true);
      setErrorMsg('');
      try {
        const res = await api.post<ReportExecuteResponseDto>('/ReportBuilder/Execute', {
          moduleKey: tpl.moduleKey,
          branchID: isHo ? branchId : lockedBranchId,
          isPreview: false,
          definition: {
            ...tpl.definition,
            moduleKey: tpl.moduleKey,
            dateFrom: dFrom || null,
            dateTo: dTo || null
          }
        });
        setReportData(res.data);
      } catch (err: any) {
        setReportData(null);
        setErrorMsg(err?.response?.data?.message || 'अहवाल लोड करताना त्रुटी आली.');
      } finally {
        setIsLoading(false);
      }
    },
    [isHo, lockedBranchId]
  );

  useEffect(() => {
    if (!effectiveTemplateId) {
      setIsLoading(false);
      setErrorMsg('रिपोर्ट टेम्पलेट क्र. (templateId) दिलेला नाही.');
      return;
    }

    let mounted = true;
    (async () => {
      setIsLoading(true);
      setErrorMsg('');
      const [tplRes, brRes, sanRes] = await Promise.allSettled([
        api.get<CustomReportTemplateDto>(`/ReportBuilder/Templates/${effectiveTemplateId}`),
        api.get('/Branches'),
        api.get('/SansthaDetails')
      ]);

      if (!mounted) return;

      if (brRes.status === 'fulfilled') {
        const raw = brRes.value.data;
        const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
        setBranches(
          arr
            .map((b: any) => ({
              branchID: Number(b.branchID ?? b.BranchID ?? 0),
              branchName: String(b.branchName ?? b.BranchName ?? '')
            }))
            .filter((b: BranchOption) => b.branchID > 0 && b.branchName)
        );
      }

      if (sanRes.status === 'fulfilled') {
        const sData = sanRes.value.data;
        setSansthaInfo(Array.isArray(sData) ? sData[0] || null : sData || null);
      }

      if (tplRes.status === 'fulfilled' && tplRes.value.data) {
        const tpl = tplRes.value.data;
        setTemplate(tpl);
        const initBranch = isHo ? (tpl.branchID ?? selectedBranchId) : lockedBranchId;
        const initFrom = tpl.definition?.dateFrom || '';
        const initTo = tpl.definition?.dateTo || '';
        setSelectedBranchId(initBranch);
        setDateFrom(initFrom);
        setDateTo(initTo);
        setMarathiDigits(tpl.definition?.marathiDigits !== false);
        document.title = `${tpl.reportNameMr} | SMART BANKING`;
        await executeReport(tpl, initBranch, initFrom, initTo);
      } else {
        setTemplate(null);
        setIsLoading(false);
        setErrorMsg('निवडलेला कस्टम रिपोर्ट सापडला नाही किंवा पाहण्याची परवानगी नाही.');
      }
    })();

    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveTemplateId]);

  const activeBranchName = useMemo(() => {
    if (!isHo) return user?.branchName || 'लॉक केलेली शाखा';
    if (!selectedBranchId) return 'सर्व शाखा (एकत्रित)';
    return branches.find((b) => b.branchID === selectedBranchId)?.branchName || 'सर्व शाखा (एकत्रित)';
  }, [isHo, selectedBranchId, branches, user?.branchName]);

  const computedPeriodText = useMemo(() => {
    if (dateFrom || dateTo) {
      return `${formatPeriodDate(dateFrom)} ते ${formatPeriodDate(dateTo)}`;
    }
    return `दिनांक ${new Date().toLocaleDateString('en-GB')} अखेर`;
  }, [dateFrom, dateTo]);

  const handleDownloadPdf = async () => {
    if (!template) return;
    setIsPdfDownloading(true);
    try {
      const res = await api.post(
        '/ReportBuilder/ExportPdf',
        {
          reportTitleMr: template.reportNameMr,
          reportSubtitle: template.reportSubtitle || null,
          moduleKey: template.moduleKey,
          branchID: isHo ? selectedBranchId : lockedBranchId,
          periodText: computedPeriodText,
          definition: {
            ...template.definition,
            moduleKey: template.moduleKey,
            marathiDigits,
            dateFrom: dateFrom || null,
            dateTo: dateTo || null
          }
        },
        { responseType: 'blob' }
      );
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || 'PDF तयार करताना त्रुटी आली.');
    } finally {
      setIsPdfDownloading(false);
    }
  };

  const handleExportExcel = async () => {
    if (!template || !reportData) return;
    await exportCustomReportToExcel({
      data: reportData,
      definition: { ...template.definition, marathiDigits },
      reportTitleMr: template.reportNameMr,
      reportSubtitle: template.reportSubtitle || null,
      sansthaName: sansthaInfo?.sansthaName,
      branchName: activeBranchName,
      periodText: computedPeriodText
    });
  };

  if (!template && !isLoading) {
    return (
      <div className="p-6 max-w-xl mx-auto mt-12 bg-white border border-rose-200 rounded-xl text-center shadow-sm space-y-3">
        <AlertCircle className="w-8 h-8 text-rose-600 mx-auto" />
        <div className="text-base font-extrabold text-slate-800">कस्टम रिपोर्ट उघडता आला नाही</div>
        <p className="text-xs text-slate-600">{errorMsg || 'अवैध रिपोर्ट टेम्पलेट.'}</p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#7C2418] text-white text-xs font-bold cursor-pointer"
          >
            परत जा
          </button>
        )}
      </div>
    );
  }

  const showSr = template?.definition?.showRowNumbers !== false;
  const showGrandTotal = template?.definition?.showGrandTotal !== false;
  const hasDateField = Boolean(template?.definition?.dateFieldKey);

  return (
    <CbsReportLayout
      defaultPaperSize={template?.definition?.paperSize || 'a4-landscape'}
      reportTitle={template?.reportNameMr || 'कस्टम अहवाल'}
      reportSubtitle={template?.reportSubtitle || template?.moduleLabelMr}
      periodText={computedPeriodText}
      branchName={activeBranchName}
      sansthaInfo={sansthaInfo}
      signatureTier={template?.definition?.signatureTier || '3-tier'}
      isLoading={isLoading || isPdfDownloading}
      hasData={Boolean(reportData && reportData.returnedRowCount > 0)}
      onExportExcel={reportData ? handleExportExcel : undefined}
      onDownloadPdf={template ? handleDownloadPdf : undefined}
      onClose={onClose}
      extraToolbarControls={
        <div className="flex flex-wrap items-center gap-1.5">
          {isHo ? (
            <select
              value={selectedBranchId ?? ''}
              onChange={(e) => setSelectedBranchId(e.target.value ? Number(e.target.value) : null)}
              className="h-[28px] px-2 rounded border border-slate-300 bg-white text-[11px] font-semibold"
            >
              <option value="">सर्व शाखा (एकत्रित)</option>
              {branches.map((b) => (
                <option key={b.branchID} value={b.branchID}>
                  {b.branchName}
                </option>
              ))}
            </select>
          ) : (
            <span className="h-[28px] inline-flex items-center px-2 rounded bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700">
              {user?.branchName}
            </span>
          )}

          {hasDateField && (
            <>
              <CbsDateInput
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-[28px] px-1.5 rounded border border-slate-300 bg-white text-[11px]"
              />
              <span className="text-[11px] font-bold text-slate-500">ते</span>
              <CbsDateInput
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-[28px] px-1.5 rounded border border-slate-300 bg-white text-[11px]"
              />
            </>
          )}

          <button
            type="button"
            onClick={() => setMarathiDigits((prev) => !prev)}
            className="h-[28px] px-2 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-bold text-[#7C2418] cursor-pointer flex items-center gap-1"
          >
            <Sparkles className="w-3 h-3" />
            <span>{marathiDigits ? '१२३' : '123'}</span>
          </button>

          <button
            type="button"
            onClick={() => template && executeReport(template, selectedBranchId, dateFrom, dateTo)}
            className="h-[28px] px-3 rounded bg-[#7C2418] hover:bg-[#5A1A14] text-white text-[11px] font-bold cursor-pointer flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            <span>पहा</span>
          </button>

          {template?.canEdit && onEdit && (
            <button
              type="button"
              onClick={() => onEdit(template.templateID)}
              className="h-[28px] px-2.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer flex items-center gap-1 print:hidden"
            >
              <Pencil className="w-3 h-3" />
              <span>डिझाइन एडिट</span>
            </button>
          )}
        </div>
      }
      emptyState={
        <div className="py-12 text-center text-sm font-semibold text-slate-500">
          {errorMsg || 'निवडलेल्या निकषांनुसार कोणतीही नोंद आढळली नाही.'}
        </div>
      }
    >
      {reportData && (
        <div className="space-y-2">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[11px] border border-slate-800">
              <thead>
                <tr className="bg-slate-200 text-slate-900 font-bold border-b border-slate-800">
                  {showSr && <th className="py-1.5 px-2 border-r border-slate-700 text-center w-10">अ.क्र.</th>}
                  {reportData.columns.map((c) => (
                    <th
                      key={c.fieldKey}
                      className={`py-1.5 px-2 border-r border-slate-700 last:border-r-0 ${
                        c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left'
                      }`}
                    >
                      {c.labelMr}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {reportData.groups && reportData.groups.length > 0 ? (
                  (() => {
                    let sr = 1;
                    return reportData.groups.map((grp) => (
                      <React.Fragment key={grp.groupValue}>
                        <tr className="bg-slate-100 border-y border-slate-700 font-extrabold text-slate-900">
                          <td
                            colSpan={reportData.columns.length + (showSr ? 1 : 0)}
                            className="py-1.5 px-2.5"
                          >
                            {reportData.groupByLabelMr} : {grp.groupValue} ({toMarathiNum(grp.rowCount, marathiDigits)} नोंदी)
                          </td>
                        </tr>
                        {grp.rows.map((row, idx) => (
                          <tr key={`${grp.groupValue}-${idx}`} className="border-b border-slate-300 even:bg-slate-50/70">
                            {showSr && (
                              <td className="py-1 px-2 border-r border-slate-400 text-center">
                                {toMarathiNum(sr++, marathiDigits)}
                              </td>
                            )}
                            {reportData.columns.map((c) => (
                              <td
                                key={c.fieldKey}
                                className={`py-1 px-2 border-r border-slate-400 last:border-r-0 ${
                                  c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left'
                                }`}
                              >
                                {formatCell(row[c.fieldKey], c.dataType, marathiDigits)}
                              </td>
                            ))}
                          </tr>
                        ))}
                        {Object.keys(grp.subtotals || {}).length > 0 && (
                          <tr className="bg-slate-100 border-b border-slate-700 font-bold">
                            {showSr && <td className="py-1 px-2 border-r border-slate-500" />}
                            {reportData.columns.map((c, idx) => (
                              <td
                                key={c.fieldKey}
                                className={`py-1 px-2 border-r border-slate-500 last:border-r-0 ${
                                  c.align === 'right' ? 'text-right' : 'text-left'
                                }`}
                              >
                                {idx === 0 && !c.showTotal
                                  ? 'उपबेरीज:'
                                  : c.showTotal && grp.subtotals[c.fieldKey] !== undefined
                                  ? formatCell(grp.subtotals[c.fieldKey], c.dataType, marathiDigits)
                                  : ''}
                              </td>
                            ))}
                          </tr>
                        )}
                      </React.Fragment>
                    ));
                  })()
                ) : (
                  reportData.rows.map((row, idx) => (
                    <tr key={idx} className="border-b border-slate-300 even:bg-slate-50/70">
                      {showSr && (
                        <td className="py-1 px-2 border-r border-slate-400 text-center">
                          {toMarathiNum(idx + 1, marathiDigits)}
                        </td>
                      )}
                      {reportData.columns.map((c) => (
                        <td
                          key={c.fieldKey}
                          className={`py-1 px-2 border-r border-slate-400 last:border-r-0 ${
                            c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left'
                          }`}
                        >
                          {formatCell(row[c.fieldKey], c.dataType, marathiDigits)}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
              {showGrandTotal && Object.keys(reportData.grandTotals || {}).length > 0 && (
                <tfoot>
                  <tr className="bg-slate-200 border-t-2 border-slate-800 font-black text-slate-900">
                    {showSr && <td className="py-1.5 px-2 border-r border-slate-700" />}
                    {reportData.columns.map((c, idx) => (
                      <td
                        key={c.fieldKey}
                        className={`py-1.5 px-2 border-r border-slate-700 last:border-r-0 ${
                          c.align === 'right' ? 'text-right' : 'text-left'
                        }`}
                      >
                        {idx === 0 && !c.showTotal
                          ? 'एकूण:'
                          : c.showTotal && reportData.grandTotals[c.fieldKey] !== undefined
                          ? formatCell(reportData.grandTotals[c.fieldKey], c.dataType, marathiDigits)
                          : ''}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <div className="text-[11px] font-bold text-slate-700 px-1 pt-1">
            एकूण नोंदी: {toMarathiNum(reportData.totalRowCount.toLocaleString('en-IN'), marathiDigits)}
            {reportData.isTruncated &&
              ` (सुरक्षित मर्यादेमुळे पहिल्या ${toMarathiNum(reportData.returnedRowCount, marathiDigits)} नोंदी दर्शविल्या आहेत)`}
          </div>
        </div>
      )}
    </CbsReportLayout>
  );
}
