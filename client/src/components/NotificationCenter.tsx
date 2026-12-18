import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import {
  Bell,
  CheckCircle,
  X,
  CreditCard,
  Building2,
  Calendar,
  UserCheck,
  FileText,
  Wallet,
  AlertTriangle,
  Moon,
  ChevronRight,
  Filter,
  RefreshCw,
  Info,
  TrendingUp,
  Lock
} from 'lucide-react';

interface NotificationItem {
  notificationID: number;
  branchID: number;
  moduleName: string;
  notificationType: string;
  title: string;
  description: string;
  priority: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  targetTab: string;
  entityName?: string;
  entityID?: string;
  amount?: number;
  dueDate?: string;
  status: string;
  createdOn: string;
}

interface NotificationCenterProps {
  onNavigate?: (tab: string, params?: any) => void;
  branchId?: number;
}

export default function NotificationCenter({ onNavigate, branchId = 1 }: NotificationCenterProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [selectedModule, setSelectedModule] = useState<string>('ALL');
  const [selectedPriority, setSelectedPriority] = useState<string>('ALL');
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);

  const fetchNotifications = async () => {
    try {
      setLoading(true);
      const [listRes, countRes] = await Promise.all([
        axios.get(`/api/Notification`, {
          params: { branchId, module: selectedModule, priority: selectedPriority, status: 'Active' }
        }).catch(() => ({ data: [] })),
        axios.get(`/api/Notification/module-counts`, { params: { branchId } }).catch(() => ({ data: {} }))
      ]);
      setNotifications(Array.isArray(listRes.data) ? listRes.data : []);
      setCounts(typeof countRes.data === 'object' && countRes.data !== null ? countRes.data : {});
    } catch (err) {
      console.error("Error loading notifications:", err);
    } finally {
      setLoading(false);
    }
  };

  // Lazy-load notifications ONLY when user opens the Notification drawer (zero load on login/navigation)
  useEffect(() => {
    if (!isOpen) return;
    fetchNotifications();
  }, [isOpen, branchId, selectedModule, selectedPriority]);

  const handleGenerateAuto = async () => {
    try {
      setGenerating(true);
      await axios.post(`/api/Notification/generate?branchId=${branchId}&force=true`);
      await fetchNotifications();
    } catch (err) {
      console.error("Error generating notifications:", err);
    } finally {
      setGenerating(false);
    }
  };

  const handleComplete = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    try {
      await axios.post(`/api/Notification/${id}/complete`);
      setNotifications(prev => prev.filter(n => n.notificationID !== id));
      fetchNotifications();
    } catch (err) {
      console.error("Error completing notification:", err);
    }
  };

  const handleNotificationClick = (item: NotificationItem) => {
    setIsOpen(false);
    if (onNavigate && item.targetTab) {
      const params = item.entityID
        ? {
            entityId: item.entityID,
            id: item.entityID,
            ...(item.targetTab.startsWith('inv-') ? { investmentAccountId: item.entityID } : {})
          }
        : undefined;
      onNavigate(item.targetTab, params);
    }
  };

  const getModuleIcon = (moduleName: string) => {
    switch (moduleName) {
      case 'Loans': return CreditCard;
      case 'FD': return Building2;
      case 'RD': return Calendar;
      case 'Shares': return UserCheck;
      case 'Vouchers': return FileText;
      case 'Pigmy': return Wallet;
      case 'NPA': return AlertTriangle;
      case 'Investments': return TrendingUp;
      case 'Locker': return Lock;
      default: return Moon;
    }
  };

  const getPriorityBadge = (priority: string) => {
    if (priority === 'URGENT') {
      return <span className="bg-rose-700 text-white text-[10px] font-bold px-2 py-0.5 rounded-full animate-pulse">अति तातडीचे (Urgent)</span>;
    }
    if (priority === 'HIGH') {
      return <span className="bg-red-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">महत्त्वाचे (High)</span>;
    }
    if (priority === 'MEDIUM') {
      return <span className="bg-amber-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">नियमित (Medium)</span>;
    }
    return <span className="bg-[#9A3412] text-white text-[10px] font-bold px-2 py-0.5 rounded-full">सामान्य (Low)</span>;
  };

  const totalActive = counts['ALL'] || 0;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  return (
    <div className="relative inline-block text-left">
      {/* Top Bar Notification Bell Trigger */}
      <button
        onClick={() => setIsOpen((prev) => !prev)}
        className="relative p-1.5 text-[#7C2418] hover:text-[#4A1410] hover:bg-amber-100/70 rounded-lg transition-all border border-amber-200/80 shadow-2xs focus:outline-none cursor-pointer"
        title="सूचना केंद्र (Notification Center)"
      >
        <Bell className="w-4 h-4" />
        {totalActive > 0 && (
          <span className="absolute -top-1 -right-1 bg-rose-600 text-white text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center border border-white shadow-xs animate-bounce">
            {totalActive > 99 ? '99+' : totalActive}
          </span>
        )}
      </button>

      {/* Dropdown Popover Drawer (Rendered via Portal on document.body so header backdrop-blur never clips or traps it) */}
      {isOpen && typeof document !== 'undefined' && createPortal(
        <div
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 z-[9999] overflow-hidden bg-stone-950/45 backdrop-blur-[2px] flex justify-end"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white h-full shadow-2xl border-l border-amber-200/90 flex flex-col animate-slide-in-right"
          >
            {/* Drawer Header */}
            <div className="cbs-top-banner p-4 pt-4.5 flex justify-between items-center border-b border-amber-200/80">
              <div className="flex items-center gap-2.5">
                <div className="p-2 cbs-btn-primary rounded-xl">
                  <Bell className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-[#4A1410]">सूचना केंद्र (Notification Engine)</h3>
                  <p className="text-[11px] text-[#7A5243]">प्रलंबित कामे व स्वयंचलित सूचना अलार्म</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleGenerateAuto}
                  disabled={generating}
                  className="p-1.5 rounded-lg bg-white/85 hover:bg-amber-50 text-[#7C2418] border border-amber-200 transition text-xs flex items-center gap-1 cursor-pointer"
                  title="ऑटो जनरेट करा"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
                </button>
                <button
                  onClick={() => setIsOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-amber-100/80 text-[#7C2418] hover:text-[#4A1410] transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Filter Tabs */}
            <div className="p-3 bg-[#FFFBF7] border-b border-amber-200/70 space-y-2">
              {/* Priority Filters */}
              <div className="flex gap-1 overflow-x-auto text-[11px] font-medium pb-1">
                <button
                  onClick={() => setSelectedPriority('ALL')}
                  className={`px-2.5 py-1 rounded-lg border whitespace-nowrap cursor-pointer ${
                    selectedPriority === 'ALL' ? 'bg-[#7C2418] text-white border-[#7C2418]' : 'bg-white text-[#5C3A2E] border-amber-200'
                  }`}
                >
                  सर्व (All)
                </button>
                <button
                  onClick={() => setSelectedPriority('HIGH')}
                  className={`px-2.5 py-1 rounded-lg border whitespace-nowrap ${
                    selectedPriority === 'HIGH' ? 'bg-red-600 text-white border-red-600' : 'bg-white text-red-700 border-red-200'
                  }`}
                >
                  🔴 तातडीचे
                </button>
                <button
                  onClick={() => setSelectedPriority('MEDIUM')}
                  className={`px-2.5 py-1 rounded-lg border whitespace-nowrap ${
                    selectedPriority === 'MEDIUM' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-amber-800 border-amber-200'
                  }`}
                >
                  🟡 महत्त्वाचे
                </button>
              </div>

              {/* Module Filter Pills */}
              <div className="flex gap-1.5 overflow-x-auto text-[10px] font-semibold">
                {['ALL', 'Loans', 'FD', 'RD', 'Investments', 'Vouchers', 'NPA', 'Locker', 'System'].map(mod => (
                  <button
                    key={mod}
                    onClick={() => setSelectedModule(mod)}
                    className={`px-2 py-0.5 rounded-md transition whitespace-nowrap cursor-pointer ${
                      selectedModule === mod
                        ? 'bg-primary text-white font-bold'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {mod === 'Investments' ? 'गुंतवणूक' : mod} {counts[mod] ? `(${counts[mod]})` : ''}
                  </button>
                ))}
              </div>
            </div>

            {/* Notification List Body */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {loading ? (
                <div className="flex items-center justify-center p-8 text-xs text-slate-500">
                  <RefreshCw className="w-4 h-4 animate-spin mr-2 text-primary" />
                  सूचना लोड होत आहेत...
                </div>
              ) : notifications.length === 0 ? (
                <div className="text-center p-8 text-slate-500 text-xs">
                  <CheckCircle className="w-8 h-8 text-emerald-500 mx-auto mb-2 opacity-80" />
                  <p className="font-bold text-slate-700">कोणतीही प्रलंबित सूचना नाही.</p>
                  <p className="text-[11px] text-slate-400 mt-1">सर्व कामे पूर्ण झालेली आहेत.</p>
                </div>
              ) : (
                notifications.map(item => {
                  const Icon = getModuleIcon(item.moduleName);
                  return (
                    <div
                      key={item.notificationID}
                      onClick={() => handleNotificationClick(item)}
                      className="p-3 bg-white rounded-2xl border border-slate-200 hover:border-primary hover:shadow-md transition-all cursor-pointer group flex flex-col justify-between"
                    >
                      <div className="flex items-start justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2">
                          <div className="p-1.5 bg-slate-100 rounded-xl group-hover:bg-primary/10 group-hover:text-primary transition-colors text-slate-700">
                            <Icon className="w-4 h-4" />
                          </div>
                          <span className="font-bold text-xs text-slate-900 group-hover:text-primary transition-colors">
                            {item.title}
                          </span>
                        </div>
                        {getPriorityBadge(item.priority)}
                      </div>

                      <p className="text-xs text-slate-600 mb-2 pl-7 leading-relaxed">
                        {item.description}
                      </p>

                      <div className="flex justify-between items-center pl-7 pt-1 border-t border-slate-100 text-[11px]">
                        {item.amount && (
                          <span className="font-bold text-slate-900">
                            ₹{item.amount.toLocaleString('en-IN')}
                          </span>
                        )}
                        <div className="flex items-center gap-2 ml-auto">
                          <button
                            onClick={(e) => handleComplete(e, item.notificationID)}
                            className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 rounded-lg font-semibold text-[10px] transition-all flex items-center gap-1"
                          >
                            <CheckCircle className="w-3 h-3" />
                            पूर्ण झाले (Done)
                          </button>
                          <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-between items-center text-xs text-slate-500">
              <span>एकूण प्रलंबित: <strong>{totalActive}</strong></span>
              <button
                onClick={() => setIsOpen(false)}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-xl text-xs cursor-pointer"
              >
                बंद करा (Close)
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
