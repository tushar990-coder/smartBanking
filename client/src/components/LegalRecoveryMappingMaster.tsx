import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Scale, Save, CheckCircle, AlertCircle, RefreshCw, Sparkles, X } from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import { useAuth } from '../context/AuthContext';
import { isHeadOfficeUser, getLockedBranchId, resolveWriteBranchId } from '../utils/branchAccess';

interface Ledger {
  ledgerID: number;
  ledgerName: string;
  ledgerNameEnglish?: string;
  accountType?: string;
}

interface Branch {
  branchID: number;
  branchName: string;
  branchCode: string;
}

interface MappingItem {
  mappingId?: number;
  branchId: number | null;
  transactionType: string;
  typeLabel: string;
  description: string;
  debitLedgerId: number;
  creditLedgerId: number;
  isActive: boolean;
  isInheritedGlobal?: boolean;
}

const TRANSACTION_TYPES: { key: string; label: string; defaultDr: string; defaultCr: string; desc: string }[] = [
  {
    key: 'NOTICE_FEE',
    label: '१. नोटीस टपाल व प्रशासकीय फी (Notice Fee)',
    defaultDr: 'येणे कायदेशीर खर्च (मंजुरीनंतर Overdue Ledger)',
    defaultCr: 'नोटीस फी उत्पन्न / टपाल खर्च',
    desc: 'नोटीस १, २ व कलम १०१/९१ अंतिम नोटीस काढताना आकारण्यात येणारी फी'
  },
  {
    key: 'COURT_FEE',
    label: '२. कलम १०१/९१ कोर्ट फी व शासकीय चलन (Court Fee)',
    defaultDr: 'कोर्ट फी येणे / खर्च खाते',
    defaultCr: 'रोख / बँक खाते (Cash/Bank)',
    desc: 'मा. निबंधक किंवा सहकारी न्यायालयात दावा दाखल करताना भरलेली कोर्ट फी'
  },
  {
    key: 'ADVOCATE_FEE',
    label: '३. वकिली फी व कायदेशीर सल्ला (Advocate Fees)',
    defaultDr: 'वकिली फी येणे / खर्च खाते',
    defaultCr: 'रोख / बँक खाते (Cash/Bank)',
    desc: 'कोर्ट सुनावणी व दावा ड्राफ्टिंगसाठी वकिलांना अदा केलेली फी'
  },
  {
    key: 'NEWSPAPER_AD',
    label: '४. वर्तमानपत्र लिलाव जाहीरनामा खर्च (Newspaper Ad)',
    defaultDr: 'लिलाव जाहिरात खर्च येणे खाते',
    defaultCr: 'रोख / बँक खाते (Cash/Bank)',
    desc: 'नियम १०७ अंतर्गत मालमत्ता जप्ती व लिलाव वर्तमानपत्र जाहिरात खर्च'
  },
  {
    key: 'SRO_COMMISSION',
    label: '५. विशेष वसुली अधिकारी फी (SRO Commission)',
    defaultDr: 'SRO वसुली खर्च येणे खाते',
    defaultCr: 'रोख / बँक खाते (Cash/Bank)',
    desc: 'विशेष वसुली अधिकारी (SRO / Sale Officer) मांग पत्रक व जप्ती कमिशन'
  },
  {
    key: 'AUCTION_SUSPENSE',
    label: '६. लिलाव अनामत सस्पेन्स खाते (Auction EMD / Suspense)',
    defaultDr: 'रोख / बँक खाते (Cash/Bank)',
    defaultCr: 'लिलाव सस्पेन्स खाते (Auction Suspense)',
    desc: 'लिलाव बोलीदाराकडून जमा झालेली अनामत व लिलाव विक्री रक्कम'
  },
  {
    key: 'PENAL_INTEREST',
    label: '७. दंडव्याज आकारणी (Penal Interest Income)',
    defaultDr: 'कर्जदार येणे दंडव्याज खाते',
    defaultCr: 'दंडव्याज उत्पन्न खाते (Penal Interest Income)',
    desc: 'थकीत मुदतीवर आकारलेले अतिरिक्त दंडव्याज'
  },
  {
    key: 'OTHER_LEGAL',
    label: '८. इतर कायदेशीर / स्टॅम्प व प्रवास खर्च (Other Legal Expense)',
    defaultDr: 'इतर कायदेशीर खर्च येणे खाते',
    defaultCr: 'रोख / बँक खाते (Cash/Bank)',
    desc: 'पंचनामा, मुल्यांकन, स्टॅम्प पेपर व इतर विविध कायदेशीर खर्च'
  },
  {
    key: 'RECOVERY_EXPENSE',
    label: '९. थकबाकी वसूली खर्च - कर्जात नावे (Recovery Expense)',
    defaultDr: 'कर्ज खाते मुद्दल (Loan Principal GL)',
    defaultCr: 'इतर उत्पन्न / वसूली खर्च उत्पन्न (Dynamic Income GL)',
    desc: 'थकबाकीदार कर्जदाराच्या मुद्दलात वसूली खर्च नावे टाकणे (Dr कर्ज / Cr उत्पन्न - Journal)'
  },
  {
    key: 'POSTAGE_EXPENSE',
    label: '१०. थकबाकी पोसटेज / टपाल खर्च - कर्जात नावे (Postage Expense)',
    defaultDr: 'कर्ज खाते मुद्दल (Loan Principal GL)',
    defaultCr: 'इतर उत्पन्न / पोसटेज खर्च उत्पन्न (Dynamic Income GL)',
    desc: 'थकबाकीदार कर्जदाराच्या मुद्दलात पोसटेज / टपाल खर्च नावे टाकणे (Dr कर्ज / Cr उत्पन्न - Journal)'
  },
  {
    key: 'BORROWER_SURPLUS_PAYABLE',
    label: '११. नियम १०७ लिलाव अतिरिक्त रक्कम देय (Borrower Surplus Payable)',
    defaultDr: 'रोख / बँक खाते (Cash/Bank)',
    defaultCr: 'कर्जदार अतिरिक्त लिलाव देय खाते (Payable)',
    desc: 'लिलाव विक्रीतून सर्व कर्ज व खर्च वजा करून उरणारी रक्कम ठेवण्यासाठी दायित्व खाते'
  }
];

interface LegalRecoveryMappingMasterProps {
  branchId?: number;
  embedded?: boolean;
  onDataChanged?: () => void;
}

export default function LegalRecoveryMappingMaster({ branchId: propBranchId, embedded = false, onDataChanged }: LegalRecoveryMappingMasterProps = {}) {
  const { user, globalBranchId } = useAuth();
  const isHo = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);
  const canEditMapping = ['admin', 'superadmin', 'super admin', 'systemadmin', 'headoffice', 'ho_manager', 'ho manager', 'branchmanager', 'manager']
    .includes((user?.role || '').trim().toLowerCase());

  const [branches, setBranches] = useState<Branch[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [selectedBranchKey, setSelectedBranchKey] = useState<string>(() => {
    if (!isHo && lockedBranchId) return String(lockedBranchId);
    const resolved = propBranchId || resolveWriteBranchId(user, globalBranchId);
    return String(resolved || 'global');
  });
  const [mappings, setMappings] = useState<Record<string, MappingItem>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [showAutoSetupModal, setShowAutoSetupModal] = useState<boolean>(false);
  const [autoPreviewLoading, setAutoPreviewLoading] = useState<boolean>(false);
  const [autoApplying, setAutoApplying] = useState<boolean>(false);
  const [createMissingLedgers, setCreateMissingLedgers] = useState<boolean>(true);
  const [autoPreview, setAutoPreview] = useState<{
    branchId: number | null;
    alreadyMappedCount: number;
    existingMatchedCount: number;
    newLedgersToCreateCount: number;
    newLedgersSummary: Array<{
      blueprintKey: string;
      ledgerName: string;
      ledgerNameEnglish?: string;
      groupName: string;
      natureOfGroup: string;
      openingBalanceType: string;
    }>;
    rows: Array<{
      transactionType: string;
      label: string;
      mappingStatus: 'AlreadyMapped' | 'ReadyExisting' | 'NeedsCreate';
      existingMappingId?: number | null;
      isInheritedGlobal: boolean;
      debit: { status: string; ledgerName: string; groupName: string; natureOfGroup: string; isCashLedger: boolean };
      credit: { status: string; ledgerName: string; groupName: string; natureOfGroup: string; isCashLedger: boolean };
    }>;
  } | null>(null);

  useEffect(() => {
    if (!isHo && lockedBranchId) {
      setSelectedBranchKey(String(lockedBranchId));
    } else if (propBranchId && propBranchId > 0) {
      setSelectedBranchKey(String(propBranchId));
    }
  }, [isHo, lockedBranchId, propBranchId]);

  useEffect(() => {
    fetchInitialData();
  }, []);

  useEffect(() => {
    loadMappingsForBranch(selectedBranchKey);
  }, [selectedBranchKey, ledgers]);

  const fetchInitialData = async () => {
    setLoading(true);
    try {
      const [branchRes, ledgerRes] = await Promise.all([
        axios.get('/api/Branches'),
        axios.get('/api/Ledgers')
      ]);

      if (branchRes.data) setBranches(Array.isArray(branchRes.data) ? branchRes.data : []);
      if (ledgerRes.data) setLedgers(Array.isArray(ledgerRes.data) ? ledgerRes.data : []);
    } catch (e) {
      console.error(e);
      setMessage({ text: 'डेटा लोड करताना त्रुटी आली.', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const loadMappingsForBranch = async (branchKey: string) => {
    try {
      const targetBranchId = branchKey === 'global' ? null : Number(branchKey);
      const url = targetBranchId ? `/api/LegalRecoveryMapping?branchId=${targetBranchId}` : '/api/LegalRecoveryMapping';
      const res = await axios.get(url);
      const serverMappings: any[] = Array.isArray(res.data) ? res.data : [];

      const mapObj: Record<string, MappingItem> = {};
      TRANSACTION_TYPES.forEach((t) => {
        const exactMatch = serverMappings.find((m: any) =>
          m.transactionType === t.key &&
          (targetBranchId === null ? (m.branchId === null || m.branchId === 0) : m.branchId === targetBranchId)
        );
        const globalFallback = targetBranchId !== null
          ? serverMappings.find((m: any) => m.transactionType === t.key && (m.branchId === null || m.branchId === 0))
          : undefined;
        const found = exactMatch || globalFallback;

        mapObj[t.key] = {
          mappingId: exactMatch?.mappingId,
          branchId: targetBranchId,
          transactionType: t.key,
          typeLabel: t.label,
          description: t.desc,
          debitLedgerId: found?.debitLedgerId || 0,
          creditLedgerId: found?.creditLedgerId || 0,
          isActive: found ? found.isActive : true,
          isInheritedGlobal: !exactMatch && Boolean(globalFallback),
        };
      });

      setMappings(mapObj);
    } catch (e) {
      console.error(e);
    }
  };

  const handleLedgerChange = (typeKey: string, field: 'debitLedgerId' | 'creditLedgerId', val: number) => {
    setMappings((prev) => ({
      ...prev,
      [typeKey]: {
        ...prev[typeKey],
        [field]: val,
        isInheritedGlobal: false,
      }
    }));
  };

  const handleSaveAll = async () => {
    if (!canEditMapping) {
      setMessage({ text: 'अधिकृत ब्रांच मॅनेजर किंवा अ‍ॅडमिन यांनाच लेजर मॅपिंग बदलण्याची परवानगी आहे.', type: 'error' });
      return;
    }

    const targetBranchId = selectedBranchKey === 'global' ? null : Number(selectedBranchKey);
    const items = Object.values(mappings);

    const incomplete = items.filter((m) => (m.debitLedgerId > 0) !== (m.creditLedgerId > 0));
    if (incomplete.length > 0) {
      setMessage({
        text: `कृपया '${incomplete[0].typeLabel}' साठी नावे (Debit) आणि जमा (Credit) दोन्ही लेजर निवडा.`,
        type: 'error'
      });
      return;
    }

    const validItems = items.filter((m) => m.debitLedgerId > 0 && m.creditLedgerId > 0);
    if (validItems.length === 0) {
      setMessage({ text: 'सेव्ह करण्यासाठी किमान एक वैध लेजर मॅपिंग निवडा.', type: 'error' });
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const listToSave = validItems.map((m) => ({
        mappingId: m.mappingId || 0,
        branchId: targetBranchId,
        transactionType: m.transactionType,
        debitLedgerId: Number(m.debitLedgerId),
        creditLedgerId: Number(m.creditLedgerId),
        isActive: m.isActive
      }));

      const res = await axios.post('/api/LegalRecoveryMapping/bulk-save', listToSave);

      if (res.status === 200) {
        setMessage({ text: 'सर्व कायदेशीर वसुली लेजर मॅपिंग यशस्वीरीत्या सेव्ह झाले आहेत!', type: 'success' });
        await loadMappingsForBranch(selectedBranchKey);
        if (onDataChanged) onDataChanged();
      } else {
        setMessage({ text: 'मॅपिंग सेव्ह करताना त्रुटी आली.', type: 'error' });
      }
    } catch (e: any) {
      console.error(e);
      setMessage({ text: 'मॅपिंग सेव्ह करताना त्रुटी आली: ' + (e.response?.data?.message || e.message), type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const openAutoSetupPreview = async () => {
    if (!canEditMapping) {
      setMessage({ text: 'अधिकृत ब्रांच मॅनेजर किंवा अ‍ॅडमिन यांनाच लेजर ऑटो-सेटअप करण्याची परवानगी आहे.', type: 'error' });
      return;
    }
    setAutoPreviewLoading(true);
    setMessage(null);
    setShowAutoSetupModal(true);
    setAutoPreview(null);
    try {
      const targetBranchId = selectedBranchKey === 'global' ? null : Number(selectedBranchKey);
      const url = targetBranchId
        ? `/api/LegalRecoveryMapping/auto-setup-preview?branchId=${targetBranchId}`
        : '/api/LegalRecoveryMapping/auto-setup-preview';
      const res = await axios.get(url);
      setAutoPreview(res.data);
    } catch (e: any) {
      console.error(e);
      setShowAutoSetupModal(false);
      setMessage({
        text: 'ऑटो-सेटअप प्रिव्ह्यू लोड करताना त्रुटी आली: ' + (e.response?.data?.message || e.message),
        type: 'error'
      });
    } finally {
      setAutoPreviewLoading(false);
    }
  };

  const handleApplyAutoSetup = async () => {
    if (!canEditMapping || !autoPreview) return;
    setAutoApplying(true);
    setMessage(null);
    try {
      const targetBranchId = selectedBranchKey === 'global' ? null : Number(selectedBranchKey);
      const res = await axios.post('/api/LegalRecoveryMapping/auto-setup-apply', {
        branchId: targetBranchId,
        createMissingLedgers
      });
      setShowAutoSetupModal(false);
      setAutoPreview(null);
      await fetchInitialData();
      await loadMappingsForBranch(selectedBranchKey);
      if (onDataChanged) onDataChanged();
      setMessage({
        text: res.data?.message || 'ऑटो-मॅपिंग व गहाळ लेजर्स यशस्वीरीत्या पूर्ण झाले!',
        type: 'success'
      });
    } catch (e: any) {
      console.error(e);
      setMessage({
        text: 'ऑटो-सेटअप लागू करताना त्रुटी आली: ' + (e.response?.data?.message || e.message),
        type: 'error'
      });
    } finally {
      setAutoApplying(false);
    }
  };

  const renderSideBadge = (side: { status: string; ledgerName: string; groupName: string }) => {
    const badgeClass =
      side.status === 'AlreadyMapped'
        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
        : side.status === 'ExistingMatched'
          ? 'bg-blue-100 text-blue-800 border-blue-300'
          : 'bg-amber-100 text-amber-900 border-amber-300';
    const badgeText =
      side.status === 'AlreadyMapped'
        ? '✓ जतन'
        : side.status === 'ExistingMatched'
          ? '🔗 विद्यमान'
          : '➕ नवीन';

    return (
      <div className="space-y-0.5">
        <div className="flex items-center gap-1 flex-wrap">
          <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap ${badgeClass}`}>
            {badgeText}
          </span>
          <span className="font-semibold text-gray-800 text-[11px]">{side.ledgerName}</span>
        </div>
        {side.groupName && (
          <div className="text-[10px] text-gray-500">ग्रुप: {side.groupName}</div>
        )}
      </div>
    );
  };

  const ledgerOptions = ledgers.map((l) => ({
    value: l.ledgerID,
    label: `${l.ledgerName} (${l.accountType || 'General'})`
  }));

  return (
    <div className={embedded ? 'max-w-full flex flex-col bg-transparent text-[11px] font-sans space-y-2.5' : 'p-2.5 max-w-full h-full flex flex-col bg-transparent text-[11px] font-sans space-y-2.5'}>
      {/* Top Header (Standalone CBS Header vs Embedded Action Strip) */}
      {!embedded ? (
        <div className="bg-white px-3.5 py-2.5 rounded-sm shadow-xs border border-gray-200 border-b-2 border-primary flex flex-col md:flex-row justify-between items-start md:items-center gap-2.5">
          <div>
            <div className="flex items-center gap-2">
              <Scale className="w-5 h-5 text-primary shrink-0" />
              <h1 className="text-sm font-bold text-primary tracking-wide">कायदेशीर वसुली लेजर मॅपिंग (Legal Recovery Dynamic COA Mapping)</h1>
            </div>
            <p className="text-slate-500 text-[10.5px] mt-0.5">
              सहकार कायदा कलम १०१ व ९१ कोर्ट फी, वकिली फी, नोटीस फी व लिलाव खर्चासाठी संस्थेचे डायनॅमिक लेजर्स मॅप करा. (Zero Hardcoding)
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={openAutoSetupPreview}
              disabled={saving || !canEditMapping || loading || autoPreviewLoading}
              className="flex items-center gap-1.5 bg-amber-500 hover:bg-amber-600 text-white px-3.5 py-1.5 rounded-sm font-bold text-xs shadow-xs transition disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              ऑटो-मॅप / लेजर तयार करा
            </button>
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={saving || !canEditMapping || loading}
              className="flex items-center gap-1.5 bg-primary hover:opacity-95 text-white px-4 py-1.5 rounded-sm font-bold text-xs shadow-xs transition disabled:opacity-50"
            >
              {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              सर्व मॅपिंग सेव्ह करा (Save All)
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white px-3 py-2 rounded-sm border border-gray-200 border-t-2 border-t-primary shadow-xs flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            {isHo ? (
              <div className="flex bg-slate-100 p-0.5 rounded-sm border border-gray-200">
                <button
                  type="button"
                  onClick={() => setSelectedBranchKey(String(propBranchId || resolveWriteBranchId(user, globalBranchId) || 1))}
                  className={`px-2.5 py-1 rounded-sm text-[11px] font-bold transition ${
                    selectedBranchKey !== 'global' ? 'bg-primary text-white shadow-xs' : 'text-gray-700 hover:text-primary'
                  }`}
                >
                  सध्याची शाखा
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedBranchKey('global')}
                  className={`px-2.5 py-1 rounded-sm text-[11px] font-bold transition ${
                    selectedBranchKey === 'global' ? 'bg-primary text-white shadow-xs' : 'text-gray-700 hover:text-primary'
                  }`}
                >
                  सर्व शाखा डीफॉल्ट
                </button>
              </div>
            ) : (
              <span className="text-xs font-bold text-gray-700">एकूण {TRANSACTION_TYPES.length} लेजर मॅपिंग</span>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={openAutoSetupPreview}
              disabled={saving || !canEditMapping || loading || autoPreviewLoading}
              className="flex items-center gap-1.5 bg-amber-500 hover:bg-amber-600 text-white px-3 py-1 rounded-sm font-bold text-xs shadow-xs transition disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              ऑटो-मॅप / लेजर तयार करा
            </button>
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={saving || !canEditMapping || loading}
              className="flex items-center gap-1.5 bg-primary hover:opacity-95 text-white px-3.5 py-1 rounded-sm font-bold text-xs shadow-xs transition disabled:opacity-50"
            >
              {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              सर्व मॅपिंग सेव्ह करा (Save All)
            </button>
          </div>
        </div>
      )}

      {/* Branch Selector (Standalone mode) */}
      {!embedded && (
        <div className="bg-white p-2.5 rounded-sm border border-gray-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-gray-700">शाखा निवडा (Select Branch):</label>
            <select
              value={selectedBranchKey}
              disabled={!isHo}
              onChange={(e) => setSelectedBranchKey(e.target.value)}
              className="border border-gray-300 rounded-sm px-2.5 py-1 text-xs font-semibold text-gray-800 bg-white focus:border-primary focus:ring-1 focus:ring-primary outline-none disabled:bg-gray-100"
            >
              {isHo && <option value="global">सर्व शाखांसाठी डीफॉल्ट (Global Default)</option>}
              {branches.map((b) => (
                <option key={b.branchID} value={String(b.branchID)}>
                  {b.branchName} ({b.branchCode})
                </option>
              ))}
            </select>
          </div>
          <span className="text-[11px] text-gray-500 font-medium">
            एकूण {TRANSACTION_TYPES.length} प्रकारच्या कायदेशीर व्यवहारांसाठी लेजर मॅपिंग उपलब्ध
          </span>
        </div>
      )}

      {/* Notification Message */}
      {message && (
        <div
          className={`p-2.5 rounded-sm border flex items-center gap-2 text-xs ${
            message.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold'
              : 'bg-rose-50 border-rose-300 text-rose-800 font-semibold'
          }`}
        >
          {message.type === 'success' ? <CheckCircle className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{message.text}</span>
        </div>
      )}

      {/* Mappings Table */}
      <div className="bg-white rounded-sm border border-gray-200 border-t-2 border-t-primary shadow-xs overflow-hidden">
        <div className="p-2.5 bg-slate-50 border-b border-gray-200">
          <h2 className="text-xs font-bold text-primary border-l-4 border-primary pl-2">कायदेशीर व्यवहार व लेजर कॉन्फिगरेशन</h2>
        </div>

        <div className="divide-y divide-gray-100">
          {TRANSACTION_TYPES.map((t, idx) => {
            const cur = mappings[t.key] || {
              debitLedgerId: 0,
              creditLedgerId: 0,
              isActive: true
            };

            return (
              <div key={t.key} className="p-3 hover:bg-primary/5 transition grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
                {/* Description */}
                <div className="lg:col-span-4 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-bold bg-primary/10 text-primary border border-primary/20 px-1.5 py-0.2 rounded-sm uppercase">
                      व्यवहार {idx + 1}
                    </span>
                    {cur.isInheritedGlobal && (
                      <span className="text-[9px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded-sm">
                        Global Default लागू
                      </span>
                    )}
                  </div>
                  <h3 className="text-xs font-bold text-gray-900">{t.label}</h3>
                  <p className="text-[10px] text-gray-500">{t.desc}</p>
                </div>

                {/* Debit Ledger */}
                <div className="lg:col-span-4 space-y-1">
                  <label className="text-[11px] font-bold text-gray-700 flex items-center gap-1">
                    <span className="text-rose-600 font-black">नावे खाते (Debit Ledger):</span>
                  </label>
                  <SearchableSelect
                    options={ledgerOptions}
                    value={cur.debitLedgerId}
                    onChange={(e) => handleLedgerChange(t.key, 'debitLedgerId', Number(e.target.value))}
                    placeholder={`- नावे लेजर निवडा (उदा. ${t.defaultDr}) -`}
                  />
                  <span className="text-[10px] text-gray-400">डीफॉल्ट: {t.defaultDr}</span>
                </div>

                {/* Credit Ledger */}
                <div className="lg:col-span-4 space-y-1">
                  <label className="text-[11px] font-bold text-gray-700 flex items-center gap-1">
                    <span className="text-emerald-700 font-black">जमा खाते (Credit Ledger):</span>
                  </label>
                  <SearchableSelect
                    options={ledgerOptions}
                    value={cur.creditLedgerId}
                    onChange={(e) => handleLedgerChange(t.key, 'creditLedgerId', Number(e.target.value))}
                    placeholder={`- जमा लेजर निवडा (उदा. ${t.defaultCr}) -`}
                  />
                  <span className="text-[10px] text-gray-400">डीफॉल्ट: {t.defaultCr}</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Save Footer */}
        <div className="p-2.5 bg-slate-50 border-t border-gray-200 flex justify-end gap-2">
          <button
            type="button"
            onClick={handleSaveAll}
            disabled={saving || !canEditMapping || loading}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-sm text-xs font-bold shadow-xs transition disabled:opacity-50 bg-primary hover:opacity-95 text-white"
          >
            {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            बदल सेव्ह करा (Save Changes)
          </button>
        </div>
      </div>

      {/* Auto-Setup Preview Modal */}
      {showAutoSetupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-3">
          <div className="bg-white rounded-md shadow-2xl border border-gray-200 w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 bg-primary text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-300" />
                <div>
                  <h3 className="text-sm font-bold">कायदेशीर वसुली लेजर ऑटो-सेटअप प्रिव्ह्यू (Dry-Run)</h3>
                  <p className="text-[10px] text-white/80">
                    आधीच सेव्ह केलेल्या मॅपिंगला बदल न करता विद्यमान खाती शोधून व गहाळ खाती योग्य ग्रुपखाली तयार करून मॅप केली जातील.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !autoApplying && setShowAutoSetupModal(false)}
                className="p-1 rounded hover:bg-white/15"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {autoPreviewLoading ? (
              <div className="p-10 text-center text-gray-600 flex flex-col items-center gap-2">
                <RefreshCw className="w-6 h-6 animate-spin text-primary" />
                <span className="text-xs font-semibold">संस्थेची विद्यमान खाती व अकाउंट ग्रुप्स तपासले जात आहेत...</span>
              </div>
            ) : autoPreview ? (
              <>
                <div className="px-4 py-2 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded bg-emerald-50 border border-emerald-300 text-emerald-800 font-bold text-[11px]">
                      🟢 आधीच सेव्ह: {autoPreview.alreadyMappedCount}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-blue-50 border border-blue-300 text-blue-800 font-bold text-[11px]">
                      🔵 विद्यमान सापडले: {autoPreview.existingMatchedCount}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-amber-50 border border-amber-300 text-amber-900 font-bold text-[11px]">
                      🟠 नवीन लेजर तयार होतील: {autoPreview.newLedgersToCreateCount}
                    </span>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={createMissingLedgers}
                      onChange={(e) => setCreateMissingLedgers(e.target.checked)}
                      className="rounded border-gray-300 text-primary focus:ring-primary"
                    />
                    गहाळ लेजर्स योग्य ग्रुपखाली आपोआप तयार करा
                  </label>
                </div>

                <div className="flex-1 overflow-y-auto">
                  <table className="w-full text-[11px] border-collapse">
                    <thead className="bg-gray-100 sticky top-0 border-b border-gray-300 text-gray-700 z-10">
                      <tr>
                        <th className="px-3 py-2 text-left font-bold border-r border-gray-200">कायदेशीर व्यवहार</th>
                        <th className="px-3 py-2 text-left font-bold border-r border-gray-200">नावे खाते (Debit Ledger)</th>
                        <th className="px-3 py-2 text-left font-bold">जमा खाते (Credit Ledger)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                      {autoPreview.rows.map((row) => (
                        <tr
                          key={row.transactionType}
                          className={
                            row.mappingStatus === 'AlreadyMapped'
                              ? 'bg-emerald-50/30'
                              : row.mappingStatus === 'ReadyExisting'
                                ? 'bg-blue-50/25'
                                : 'bg-amber-50/30'
                          }
                        >
                          <td className="px-3 py-2 border-r border-gray-200 align-top font-bold text-gray-800">
                            <div>{row.label}</div>
                            {row.isInheritedGlobal && (
                              <span className="inline-block mt-0.5 text-[9.5px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded">
                                सध्या Global Default लागू (शाखा मॅपिंग सेव्ह होईल)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 border-r border-gray-200 align-top">
                            {renderSideBadge(row.debit)}
                          </td>
                          <td className="px-3 py-2 align-top">
                            {renderSideBadge(row.credit)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {createMissingLedgers && autoPreview.newLedgersSummary.length > 0 && (
                  <div className="px-4 py-2 bg-amber-50 border-t border-amber-200 text-[10.5px] text-amber-950">
                    <span className="font-bold">तयार होणारी नवीन खाती ({autoPreview.newLedgersSummary.length}): </span>
                    {autoPreview.newLedgersSummary.map((nl) => `${nl.ledgerName} (${nl.groupName})`).join(' • ')}
                  </div>
                )}

                <div className="px-4 py-2.5 bg-slate-50 border-t border-gray-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={autoApplying}
                    onClick={() => setShowAutoSetupModal(false)}
                    className="px-3.5 py-1.5 rounded-sm border border-gray-300 bg-white hover:bg-gray-100 text-gray-700 text-xs font-bold"
                  >
                    रद्द करा
                  </button>
                  <button
                    type="button"
                    disabled={autoApplying || (autoPreview.alreadyMappedCount === autoPreview.rows.length)}
                    onClick={handleApplyAutoSetup}
                    className="flex items-center gap-1.5 px-4 py-1.5 rounded-sm bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs disabled:opacity-50"
                  >
                    {autoApplying ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {createMissingLedgers
                      ? 'लागू करा व गहाळ लेजर्स तयार करा'
                      : 'फक्त विद्यमान खाती मॅप करा'}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
