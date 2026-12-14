import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Fingerprint, Plus, Trash2, ShieldCheck, X, Smartphone, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  BiometricCredentialItem,
  getDefaultDeviceName,
  isBiometricSupported,
  listBiometricCredentials,
  registerFingerprint,
  revokeBiometricCredential
} from '../utils/webauthn';

interface BiometricSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  username?: string;
}

const BiometricSetupModal: React.FC<BiometricSetupModalProps> = ({ isOpen, onClose, username }) => {
  const [supported, setSupported] = useState<boolean>(true);
  const [credentials, setCredentials] = useState<BiometricCredentialItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [registering, setRegistering] = useState<boolean>(false);
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [deviceName, setDeviceName] = useState<string>(() => getDefaultDeviceName());
  const [error, setError] = useState<string>('');
  const [success, setSuccess] = useState<string>('');

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const ok = await isBiometricSupported();
      setSupported(ok);
      const list = await listBiometricCredentials();
      setCredentials(list);
    } catch {
      setCredentials([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSuccess('');
    setError('');
    setDeviceName(getDefaultDeviceName());
    loadData();
  }, [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleRegister = async () => {
    setError('');
    setSuccess('');
    setRegistering(true);
    try {
      const msg = await registerFingerprint(deviceName.trim() || getDefaultDeviceName());
      setSuccess(msg);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'फिंगरप्रिंट नोंदणी अयशस्वी झाली.');
    } finally {
      setRegistering(false);
    }
  };

  const handleRevoke = async (cred: BiometricCredentialItem) => {
    if (!window.confirm(`'${cred.deviceName}' हे फिंगरप्रिंट डिव्हाइस काढून टाकायचे का?`)) return;
    setError('');
    setSuccess('');
    setRevokingId(cred.credentialID);
    try {
      const msg = await revokeBiometricCredential(cred.credentialID);
      setSuccess(msg);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'फिंगरप्रिंट काढताना त्रुटी आली.');
    } finally {
      setRevokingId(null);
    }
  };

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 z-[9999] bg-stone-950/55 backdrop-blur-[2px] flex items-center justify-center p-3"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-xl shadow-2xl border border-amber-200 overflow-hidden"
      >
        {/* Header */}
        <div
          className="px-4 py-3 text-white flex items-center justify-between"
          style={{ background: 'linear-gradient(135deg, #5A1A14 0%, #9A3412 58%, #B44814 100%)' }}
        >
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-white/15 rounded-lg">
              <Fingerprint className="w-4 h-4 text-amber-200" />
            </div>
            <div>
              <h3 className="text-xs font-extrabold tracking-wide">फिंगरप्रिंट लॉगिन सेटअप (Passkey)</h3>
              <p className="text-[10px] text-amber-100/90">
                युजर: <strong>{username || '-'}</strong> • पासवर्डशिवाय सुरक्षित लॉगिन
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-white/15 text-amber-100 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3 text-xs">
          {!supported && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                या डिव्हाइस/ब्राउझरवर Windows Hello किंवा बायोमेट्रिक फिंगरप्रिंट सेन्सर आढळला नाही. कृपया फिंगरप्रिंट सेन्सर असलेला लॅपटॉप किंवा मोबाईल (Chrome/Edge) वापरा.
              </span>
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{success}</span>
            </div>
          )}

          {/* Register New Device */}
          <div className="bg-[#FFFBF7] border border-amber-200/80 rounded-lg p-3 space-y-2">
            <label className="block text-[11px] font-bold text-[#5A1A14]">
              नवीन डिव्हाइस / फिंगरप्रिंट नाव
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="उदा. काउंटर-१ लॅपटॉप"
                className="flex-1 px-2.5 py-1.5 border border-amber-300 rounded-md text-xs font-semibold text-[#4A1410] bg-white focus:outline-none focus:border-[#9A3412]"
              />
              <button
                type="button"
                onClick={handleRegister}
                disabled={registering || !supported}
                className="px-3 py-1.5 bg-[#9A3412] hover:bg-[#7C2418] disabled:opacity-50 text-white rounded-md text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{registering ? 'तपासत आहे...' : 'फिंगरप्रिंट जोडा'}</span>
              </button>
            </div>
            <p className="text-[10px] text-[#7A5045] flex items-center gap-1">
              <ShieldCheck className="w-3 h-3 text-emerald-700 shrink-0" />
              <span>बोटाचा ठसा तुमच्या डिव्हाइसवरच सुरक्षित राहतो; सर्व्हरवर फक्त एन्क्रिप्टेड पब्लिक की सेव्ह होते.</span>
            </p>
          </div>

          {/* Registered Credentials List */}
          <div>
            <div className="text-[11px] font-bold text-slate-700 mb-1.5 flex items-center justify-between">
              <span>नोंदवलेली फिंगरप्रिंट डिव्हाइसेस ({credentials.length}/5)</span>
            </div>

            {loading ? (
              <div className="text-center py-4 text-slate-500 text-[11px]">लोड होत आहे...</div>
            ) : credentials.length === 0 ? (
              <div className="text-center py-4 bg-slate-50 border border-dashed border-slate-300 rounded-lg text-slate-500 text-[11px]">
                अजून कोणतेही फिंगरप्रिंट जोडलेले नाही. वरील बटनावर क्लिक करून जोडा.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {credentials.map((cred) => (
                  <div
                    key={cred.credentialID}
                    className="flex items-center justify-between p-2 bg-white border border-slate-200 rounded-lg hover:border-amber-300 transition"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="p-1.5 bg-amber-50 text-[#9A3412] rounded-md shrink-0">
                        <Smartphone className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{cred.deviceName}</div>
                        <div className="text-[10px] text-slate-500">
                          नोंदणी: {new Date(cred.createdOn).toLocaleDateString('en-GB')}
                          {cred.lastUsedOn && ` • शेवटचा वापर: ${new Date(cred.lastUsedOn).toLocaleDateString('en-GB')}`}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={revokingId === cred.credentialID}
                      onClick={() => handleRevoke(cred)}
                      title="डिव्हाइस काढून टाका (Revoke)"
                      className="p-1.5 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-md cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="bg-slate-50 px-4 py-2.5 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-md text-xs font-bold cursor-pointer"
          >
            बंद करा
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default BiometricSetupModal;
