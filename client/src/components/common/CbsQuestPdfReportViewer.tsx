import React from 'react';
import { Download, Eye, FileSpreadsheet, X } from 'lucide-react';
import { isStandaloneReportMode } from '../../utils/cbsPdfReportUtils';

export const CBS_REPORT_VIEW_BTN_CLASS =
  'h-7.5 px-5 rounded-md bg-gradient-to-r from-amber-300 via-yellow-200 to-amber-400 hover:from-amber-400 hover:via-yellow-300 hover:to-amber-500 text-[#4A1410] border border-amber-600 ring-1 ring-white/50 text-[12.5px] font-extrabold shadow-md inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-all shrink-0 whitespace-nowrap';

export interface CbsQuestPdfReportViewerProps {
  title: string;
  pdfUrl: string | null;
  filename: string;
  loading: boolean;
  loadingText?: string;
  error: string | null;
  onView: () => void;
  onExportExcel?: () => void;
  hasData?: boolean;
  onClose?: () => void;
  toolbarControls: React.ReactNode;
  extraRightControls?: React.ReactNode;
  viewButtonClassName?: string;
}

/**
 * Shared full-screen live QuestPDF viewer shell for all Accounting & Statutory reports.
 * Uses the application's active CSS theme gradient, single-row compact toolbar, 100% zoom PDF iframe,
 * preserved Excel export button, download button, and safe standalone close behavior.
 */
export default function CbsQuestPdfReportViewer({
  title,
  pdfUrl,
  filename,
  loading,
  loadingText = 'QuestPDF अहवाल तयार होत आहे...',
  error,
  onView,
  onExportExcel,
  hasData = false,
  onClose,
  toolbarControls,
  extraRightControls,
  viewButtonClassName,
}: CbsQuestPdfReportViewerProps) {
  const isStandalone = isStandaloneReportMode();

  const handleDownload = () => {
    if (!pdfUrl) return;
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleClose = () => {
    if (isStandalone) {
      window.close();
      setTimeout(() => {
        if (!window.closed) onClose?.();
      }, 150);
      return;
    }
    onClose?.();
  };

  return (
    <div className={`flex flex-col ${isStandalone ? 'h-screen' : 'h-[calc(100vh-56px)]'} w-full overflow-hidden bg-gray-200`}>
      {/* Compact single-row filter bar styled with live software theme */}
      <div
        style={{ background: 'var(--cbs-brand-gradient)' }}
        className="flex flex-nowrap items-center gap-1.5 px-2.5 py-1 text-white shadow-md shrink-0 z-10 overflow-x-auto whitespace-nowrap"
      >
        <div className="font-bold text-xs tracking-tight shrink-0 mr-1">
          {title}
        </div>

        {toolbarControls}

        {/* Primary View Button */}
        <button
          type="button"
          onClick={onView}
          disabled={loading}
          className={viewButtonClassName || CBS_REPORT_VIEW_BTN_CLASS}
        >
          <Eye size={14} className="shrink-0" />
          <span>{loading ? 'लोड होत आहे...' : 'पहा'}</span>
        </button>

        <div className="flex-1 min-w-[4px]" />

        {extraRightControls}

        {/* Preserved Excel Export */}
        {onExportExcel && (
          <button
            type="button"
            onClick={onExportExcel}
            disabled={!hasData || loading}
            className="h-6 px-2 rounded bg-emerald-600/90 hover:bg-emerald-600 text-white border border-white/30 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
            title="एक्सेल डाउनलोड करा"
          >
            <FileSpreadsheet size={13} />
            <span className="hidden xl:inline">एक्सेल</span>
          </button>
        )}

        {/* Vector PDF Download */}
        <button
          type="button"
          onClick={handleDownload}
          disabled={!pdfUrl || loading}
          className="h-6 px-2 rounded bg-white/20 hover:bg-white/30 text-white border border-white/40 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-45 shrink-0"
          title="PDF डाउनलोड करा"
        >
          <Download size={13} />
          <span className="hidden xl:inline">डाउनलोड</span>
        </button>

        {/* Close */}
        <button
          type="button"
          onClick={handleClose}
          className="w-6 h-6 rounded bg-white/20 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer shrink-0"
          title="बंद करा"
        >
          <X size={14} />
        </button>
      </div>

      {/* Live Embedded QuestPDF Viewer Area */}
      <div className="relative flex-1 w-full bg-gray-300 overflow-hidden">
        {loading && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/75 backdrop-blur-[1px]">
            <div
              className="w-9 h-9 rounded-full border-4 border-gray-200 animate-spin mb-2"
              style={{ borderTopColor: 'var(--color-primary)' }}
            />
            <span className="text-xs font-bold text-gray-800">{loadingText}</span>
          </div>
        )}

        {error && !loading && (
          <div className="p-6 flex items-center justify-center h-full">
            <div className="bg-white border border-red-200 rounded-lg shadow px-5 py-4 max-w-md text-center space-y-2">
              <div className="text-sm font-bold text-red-700">अहवाल लोड होऊ शकला नाही</div>
              <div className="text-xs text-gray-700">{error}</div>
              <button
                type="button"
                onClick={onView}
                className="px-3 py-1 rounded text-xs font-bold text-white cursor-pointer"
                style={{ background: 'var(--color-primary)' }}
              >
                पुन्हा प्रयत्न करा
              </button>
            </div>
          </div>
        )}

        {!error && pdfUrl && (
          <iframe
            src={`${pdfUrl}#zoom=100`}
            title={title}
            className="w-full h-full border-0 bg-gray-200"
          />
        )}

        {!error && !pdfUrl && !loading && (
          <div className="flex items-center justify-center h-full text-xs font-semibold text-gray-600">
            अहवाल पाहण्यासाठी वरून &apos;पहा&apos; बटणावर क्लिक करा.
          </div>
        )}
      </div>
    </div>
  );
}
