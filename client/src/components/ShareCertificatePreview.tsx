import React, { useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import { Award, Copy, Download, Printer, RefreshCw, X } from 'lucide-react';
import { getStoredAuthToken } from '../utils/authStorage';
import { postQuestPdfBlob } from '../utils/cbsPdfReportUtils';
import { buildShareCertificatePdfPayload } from '../utils/sharesReportsPdfBuilder';

export interface CertificateData {
  certificateId: number;
  certificateNo: string;
  issueDate: string;
  memberId?: number;
  branchId?: number;
  branchName?: string;
  memberName: string;
  memberNameEng?: string;
  memberNo: string;
  legacyMemberNo?: string;
  accountNo?: string;
  cifNo?: string;
  fromShareNo: number;
  toShareNo: number;
  numberOfShares: number;
  faceValue: number;
  totalAmount: number;
  memberAddress?: string;
  village?: string;
  taluka?: string;
  district?: string;
  mobileNo?: string;
  fatherHusbandName?: string;
  occupation?: string;
  age?: number | null;
  nomineeName?: string;
  nomineeRelation?: string;
  status?: string;
  rawStatus?: string;
  printCount?: number;
  cancellationReason?: string;
  jointMemberNames?: string;
  membershipType?: string;
}

interface Props {
  certificate: CertificateData;
  onClose: () => void;
  onPrinted?: (certificateId: number, newPrintCount: number) => void;
}

const PAPER_TINTS = [
  { color: '#FFFFFF', label: 'पांढरा', title: 'शुभ्र पांढरा (Pure White)', dotClass: 'bg-white border-gray-400' },
  { color: '#FFFDF5', label: 'क्रीम', title: 'शाही क्रीम / आयव्हरी (Ivory Cream)', dotClass: 'bg-[#fffdf5] border-amber-300' },
  { color: '#FBF8EE', label: 'पार्चमेंट', title: 'पार्चमेंट गोल्ड (Parchment Gold)', dotClass: 'bg-[#fbf8ee] border-amber-400' },
  { color: '#F4F8FC', label: 'सिल्क ब्ल्यू', title: 'सॉफ्ट सिल्क ब्ल्यू (Soft Silk Blue)', dotClass: 'bg-[#f4f8fc] border-sky-300' },
];

const ShareCertificatePreview: React.FC<Props> = ({ certificate, onClose, onPrinted }) => {
  const [sanstha, setSanstha] = useState<any>(null);
  const [sansthaLoaded, setSansthaLoaded] = useState<boolean>(false);
  const [localPrintCount, setLocalPrintCount] = useState<number>(certificate.printCount || 0);
  const [showDuplicateBadge, setShowDuplicateBadge] = useState<boolean>((certificate.printCount || 0) > 0);
  const [paperBgColor, setPaperBgColor] = useState<string>('#FFFDF5');

  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [loggingPrint, setLoggingPrint] = useState<boolean>(false);

  const pdfUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  useEffect(() => {
    const token = getStoredAuthToken();
    axios
      .get('/api/SansthaDetails', {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      })
      .then((res) => {
        if (Array.isArray(res.data) && res.data.length > 0) {
          setSanstha(res.data[0]);
        } else if (res.data && !Array.isArray(res.data)) {
          setSanstha(res.data);
        }
      })
      .catch((err) => console.error('Failed to fetch SansthaDetails:', err))
      .finally(() => setSansthaLoaded(true));
  }, []);

  const generateCertificatePdf = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = buildShareCertificatePdfPayload({
        sanstha,
        certificate,
        isDuplicate: showDuplicateBadge,
        paperBgColor,
      });
      const token = getStoredAuthToken() || undefined;
      const blob = await postQuestPdfBlob('/api/ReportPdf/ShareCertificate', payload, token);
      const nextUrl = URL.createObjectURL(blob);
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);
    } catch (err: any) {
      console.error('Error generating Share Certificate QuestPDF:', err);
      setError(err?.message || 'अधिकृत शेअर प्रमाणपत्र PDF तयार करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  }, [sanstha, certificate, showDuplicateBadge, paperBgColor]);

  useEffect(() => {
    if (!sansthaLoaded) return;
    generateCertificatePdf();
  }, [sansthaLoaded, generateCertificatePdf]);

  const handleDownloadAndLogPrint = async () => {
    if (!pdfUrl) return;
    setLoggingPrint(true);
    try {
      if (certificate.certificateId && certificate.certificateId > 0) {
        const token = getStoredAuthToken();
        const res = await axios.post(
          `/api/ShareCertificates/${certificate.certificateId}/print`,
          {},
          { headers: token ? { Authorization: `Bearer ${token}` } : undefined }
        );
        const updatedCount = res.data?.printCount ?? localPrintCount + 1;
        setLocalPrintCount(updatedCount);
        onPrinted?.(certificate.certificateId, updatedCount);
      }
    } catch (e) {
      console.error('Failed to log print', e);
    } finally {
      setLoggingPrint(false);
    }

    const safeCert = (certificate.certificateNo || 'ShareCertificate').replace(/[^a-zA-Z0-9_-]/g, '_');
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = `ShareCertificate_${safeCert}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center z-50 p-2 sm:p-4">
      <div className="bg-white text-gray-900 w-full max-w-6xl h-[94vh] flex flex-col rounded-sm shadow-2xl overflow-hidden border border-primary/30">
        {/* Top Action Bar */}
        <div className="bg-primary/10 px-3.5 py-2 flex flex-wrap justify-between items-center border-b border-primary/25 gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-sm bg-primary/15 border border-primary/30 flex items-center justify-center text-primary">
              <Award className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs font-bold text-primary flex flex-wrap items-center gap-1.5">
                <span>अधिकृत शेअर प्रमाणपत्र (QuestPDF Vector)</span>
                <span className="bg-white text-primary border border-primary/30 text-[10px] px-2 py-0.5 rounded-sm font-mono font-bold">
                  {certificate.certificateNo}
                </span>
                <span className="bg-amber-50 text-amber-900 border border-amber-200 text-[10px] px-2 py-0.5 rounded-sm font-bold">
                  प्रिंट संख्या: {localPrintCount}
                </span>
              </h2>
              <p className="text-[10px] text-slate-600 font-medium">
                {certificate.memberName} ({certificate.memberNo}) | {certificate.numberOfShares} शेअर्स | ₹
                {Number(certificate.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Original / Duplicate Toggle */}
            <button
              type="button"
              onClick={() => setShowDuplicateBadge((prev) => !prev)}
              className={`px-2.5 py-1 rounded-sm border text-[10.5px] font-bold flex items-center gap-1 cursor-pointer transition ${
                showDuplicateBadge
                  ? 'bg-amber-100 border-amber-400 text-amber-900'
                  : 'bg-white border-primary/30 text-primary'
              }`}
              title="मूळ प्रत / दुय्यम प्रत"
            >
              <Copy className="w-3 h-3" />
              <span>{showDuplicateBadge ? 'दुय्यम प्रत (Duplicate)' : 'मूळ प्रत (Original)'}</span>
            </button>

            {/* Paper Tint Selector */}
            <div className="flex items-center gap-1 bg-white px-2 py-0.5 rounded-sm border border-gray-300 text-xs shadow-2xs">
              <span className="text-[10px] text-gray-600 font-bold mr-0.5">कागद रंग:</span>
              {PAPER_TINTS.map((tint) => (
                <button
                  key={tint.color}
                  type="button"
                  onClick={() => setPaperBgColor(tint.color)}
                  title={tint.title}
                  className={`px-1.5 py-0.5 rounded-sm text-[10px] font-bold border transition flex items-center gap-1 cursor-pointer ${
                    paperBgColor === tint.color
                      ? 'bg-amber-50 border-amber-500 text-amber-950'
                      : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                  }`}
                >
                  <span className={`w-2.5 h-2.5 rounded-full border ${tint.dotClass}`} />
                  <span>{tint.label}</span>
                </button>
              ))}
            </div>

            {/* Download & Log Print */}
            <button
              type="button"
              onClick={handleDownloadAndLogPrint}
              disabled={!pdfUrl || loading || loggingPrint}
              className="bg-primary hover:opacity-90 disabled:opacity-50 text-white px-3 py-1.5 rounded-sm font-bold shadow-2xs transition-all text-xs flex items-center gap-1.5 cursor-pointer"
              title="PDF डाउनलोड करा व प्रिंट संख्या नोंदवा"
            >
              {loggingPrint ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <Printer className="w-3.5 h-3.5 hidden sm:inline" />
              <span>डाउनलोड व प्रिंट नोंद</span>
            </button>

            {/* Close */}
            <button
              type="button"
              onClick={onClose}
              className="bg-white hover:bg-gray-100 border border-gray-300 text-gray-800 px-2.5 py-1.5 rounded-sm font-bold text-xs flex items-center gap-1 cursor-pointer transition"
              title="बंद करा"
            >
              <X className="w-3.5 h-3.5" />
              <span>बंद करा</span>
            </button>
          </div>
        </div>

        {/* Embedded Vector PDF Viewer */}
        <div className="relative flex-1 bg-slate-200 overflow-hidden">
          {loading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white/80 backdrop-blur-[1px]">
              <div
                className="w-9 h-9 rounded-full border-4 border-gray-200 animate-spin mb-2"
                style={{ borderTopColor: 'var(--color-primary)' }}
              />
              <span className="text-xs font-bold text-gray-800">
                अधिकृत शेअर प्रमाणपत्र (QuestPDF) तयार होत आहे...
              </span>
            </div>
          )}

          {error && !loading && (
            <div className="h-full flex items-center justify-center p-6">
              <div className="bg-white border border-red-200 rounded-lg shadow px-5 py-4 max-w-md text-center space-y-2">
                <div className="text-sm font-bold text-red-700">प्रमाणपत्र लोड होऊ शकले नाही</div>
                <div className="text-xs text-gray-700">{error}</div>
                <button
                  type="button"
                  onClick={generateCertificatePdf}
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
              title={`Share Certificate ${certificate.certificateNo}`}
              className="w-full h-full border-0 bg-slate-200"
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default ShareCertificatePreview;
