import React, { useEffect, useState } from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { Eye, EyeOff, ShieldCheck, RefreshCw, Info, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { canAccessUserManagement } from '../utils/permissionUtils';
import { invalidateApiCache } from '../utils/apiCache';

export default function OpeningBalanceSidebarControl() {
  const { user } = useAuth();
  const canManage = canAccessUserManagement(user?.role);

  const [showInSidebar, setShowInSidebar] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('cbs_show_ob_sidebar');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchCurrentStatus = async () => {
    setLoading(true);
    try {
      const res = await axios.get('/api/SansthaDetails');
      const list = Array.isArray(res.data) ? res.data : (res.data ? [res.data] : []);
      const visible = list[0]?.showOpeningBalanceInSidebar !== false;
      setShowInSidebar(visible);
      try {
        localStorage.setItem('cbs_show_ob_sidebar', String(visible));
      } catch {}
    } catch (err) {
      console.error('Error loading Opening Balance sidebar visibility', err);
      toast.error('सद्य स्थिती लोड करताना त्रुटी आली.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCurrentStatus();
  }, []);

  const handleToggle = async (targetVisible: boolean) => {
    if (!canManage) {
      toast.error('फक्त Admin / Head Office यांना ही सेटिंग बदलण्याचा अधिकार आहे.');
      return;
    }
    setSaving(true);
    try {
      const res = await axios.post('/api/SansthaDetails/opening-balance-menu-visibility', {
        showInSidebar: targetVisible,
      });
      const next = res.data?.showOpeningBalanceInSidebar !== false;
      setShowInSidebar(next);
      invalidateApiCache('/api/sansthadetails');
      try {
        localStorage.setItem('cbs_show_ob_sidebar', String(next));
      } catch {}
      window.dispatchEvent(
        new CustomEvent('cbsSansthaUpdated', {
          detail: { showOpeningBalanceInSidebar: next },
        })
      );
      try {
        const channel = new BroadcastChannel('smart_banking_session_sync');
        channel.postMessage({ type: 'OB_SIDEBAR_VISIBILITY', showOpeningBalanceInSidebar: next });
        channel.close();
      } catch {}
      toast.success(
        res.data?.message ||
          (next
            ? "साईडबारमध्ये 'सुरुवातीची शिल्लक' पर्याय सुरू केला आहे."
            : "साईडबारमधून 'सुरुवातीची शिल्लक' पर्याय लपवला आहे.")
      );
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        (typeof err?.response?.data === 'string' ? err.response.data : null) ||
        'सेटिंग बदलताना त्रुटी आली.';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 text-xs font-sans">
      <div className="bg-white border border-amber-200/80 rounded-lg p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/70 pb-2.5">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-md bg-gradient-to-br from-[#7C2418] via-[#B44814] to-[#D97706] text-white flex items-center justify-center shadow-xs">
              {showInSidebar ? <Eye size={16} /> : <EyeOff size={16} />}
            </div>
            <div>
              <h2 className="text-sm font-black text-[#4A1410]">
                सुरुवातीची शिल्लक मेनू नियंत्रण (Opening Balance Sidebar Control)
              </h2>
              <p className="text-[11px] text-[#6E493C]">
                साईडबारमध्ये 'सुरुवातीची शिल्लक' हा पर्याय दाखवायचा (Show) की लपवायचा (Hide) ते येथून नियंत्रित करा.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={fetchCurrentStatus}
            disabled={loading || saving}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[#7C2418] text-[11px] font-bold cursor-pointer disabled:opacity-60"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            <span>रिफ्रेश</span>
          </button>
        </div>

        {/* Status Card */}
        <div
          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg border ${
            showInSidebar
              ? 'bg-emerald-50/80 border-emerald-300'
              : 'bg-rose-50/80 border-rose-300'
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                  showInSidebar
                    ? 'bg-emerald-600 text-white border-emerald-700'
                    : 'bg-rose-600 text-white border-rose-700'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                {showInSidebar
                  ? 'साईडबारमध्ये सुरू आहे (Visible in Sidebar)'
                  : 'साईडबारमधून लपवलेले आहे (Hidden from Sidebar)'}
              </span>
            </div>
            <p className="text-[11px] text-slate-700 leading-snug">
              {showInSidebar
                ? 'सध्या सर्व शाखांतील युजर्सना (Settings अधिकाराशिवाय) साईडबारमध्ये सुरुवातीची शिल्लक दिसत आहे — प्रत्येक शाखा फक्त स्वतःचाच डेटा भरू शकते.'
                : 'सध्या साईडबारमधून आणि थेट लिंकवरून (/opening-balance) सुरुवातीची शिल्लक विभाग लपवलेला आहे.'}
            </p>
          </div>

          <div className="shrink-0">
            {canManage ? (
              showInSidebar ? (
                <button
                  type="button"
                  onClick={() => handleToggle(false)}
                  disabled={loading || saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs shadow-sm cursor-pointer disabled:opacity-60 transition-all"
                >
                  <EyeOff size={15} />
                  <span>{saving ? 'सेव्ह होत आहे...' : "साईडबारमधून लपवा (Hide)"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleToggle(true)}
                  disabled={loading || saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-sm cursor-pointer disabled:opacity-60 transition-all"
                >
                  <Eye size={15} />
                  <span>{saving ? 'सेव्ह होत आहे...' : "साईडबारमध्ये जोडा (Show)"}</span>
                </button>
              )
            ) : (
              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-slate-100 border border-slate-300 text-slate-600 font-bold text-[11px]">
                <Lock size={13} />
                फक्त Admin अधिकार
              </span>
            )}
          </div>
        </div>

        {/* CBS Guidance Box */}
        <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3 space-y-1.5 text-[11px] text-[#5A1A14]">
          <div className="flex items-center gap-1.5 font-extrabold text-[#7C2418]">
            <Info size={14} />
            <span>महत्त्वाच्या सुरक्षा सूचना (CBS नियम)</span>
          </div>
          <ul className="list-disc pl-5 space-y-1 text-[#6E493C]">
            <li>
              <strong>शाखानिहाय सुरक्षा:</strong> मेनू <strong>Show</strong> असताना प्रत्येक शाखेतील युजर (उदा. शाखा व्यवस्थापक, ऑपरेटर, कॅशियर) फक्त <strong>स्वतःच्याच शाखेची</strong> सुरुवातीची शिल्लक भरू शकतो; दुसऱ्या शाखेचा डेटा पाहू, बदलू किंवा इम्पोर्ट करू शकत नाही.
            </li>
            <li>
              <strong>ग्लोबल लेजर संरक्षण:</strong> रोख, बँक व इतर ग्लोबल लेजर टॅब्स फक्त HO/Admin लाच दिसतात; शाखा युजर्सनी <strong>शाखानिहाय लेजर शिल्लक</strong> मधूनच नोंदणी करावी.
            </li>
            <li>
              <strong>लपवणे (Hide) vs लॉक (Freeze):</strong> येथून <strong>Hide</strong> केल्याने फक्त साईडबार मेनू व थेट URL बंद होतो. ३१/०३ ची शिल्लक कायमची गोठवण्यासाठी <strong>शाखानिहाय लेजर शिल्लक</strong> मधील <strong>Freeze / Lock</strong> बटण वापरा.
            </li>
          </ul>
          <div className="pt-1 flex items-center gap-1.5 text-[10px] font-bold text-emerald-800">
            <ShieldCheck size={13} />
            <span>बदल केल्यावर साईडबार पेज रीलोड न करता लगेच अपडेट होतो.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
