import React, { useState, useEffect, useRef, Suspense } from 'react';
import axios from 'axios';
import { FileText, Award, Banknote, ChevronRight } from 'lucide-react';
import CbsFormCloseButton from './common/CbsFormCloseButton';
const LoanApplicationMaster = React.lazy(() => import('./LoanApplicationMaster'));
const LoanSanctionMaster = React.lazy(() => import('./LoanSanctionMaster'));
const LoanDisbursementMaster = React.lazy(() => import('./LoanDisbursementMaster'));

interface LoanProcessMasterProps {
    onNavigate?: (tab: string, params?: any) => void;
    onClose?: () => void;
}

const LoanProcessMaster: React.FC<LoanProcessMasterProps> = ({ onNavigate, onClose }) => {
    const [activeTab, setActiveTab] = useState(() => {
        const params = new URLSearchParams(window.location.search);
        const subTab = params.get('subTab');
        const isPass = params.get('passingMode') === 'true' && Boolean(params.get('voucherId'));
        if (isPass) {
            if (subTab === '1') return 1;
            return 3;
        }
        if (subTab) {
            const parsed = parseInt(subTab, 10);
            if (parsed >= 1 && parsed <= 3) return parsed;
        }
        return 1;
    });

    const [sanctionTargetApp, setSanctionTargetApp] = useState<any>(null);
    const [draftApplication, setDraftApplication] = useState<any>(null);
    const [editingApplicationId, setEditingApplicationId] = useState<number | undefined>(() => {
        const params = new URLSearchParams(window.location.search);
        const appId = params.get('applicationId');
        return appId && !params.get('subTab') ? parseInt(appId, 10) : undefined;
    });
    const [editingDisbursement, setEditingDisbursement] = useState<any>(null);
    const [applicationKey, setApplicationKey] = useState<number>(0);
    const [hasVisitedSanctionTab, setHasVisitedSanctionTab] = useState<boolean>(() => activeTab === 2);
    const [hasVisitedDisbursementTab, setHasVisitedDisbursementTab] = useState<boolean>(() => activeTab === 3);
    const [disbursementSuccessBanner, setDisbursementSuccessBanner] = useState<string | undefined>(undefined);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const [lastGoldDisbursement, setLastGoldDisbursement] = useState<{
        loanAccountID: number;
        loanAccountNo: string;
        goldPacketNumber?: string;
    } | null>(null);

    const queryParams = new URLSearchParams(window.location.search);
    const voucherIdParam = queryParams.get('voucherId');
    const isPassingMode = queryParams.get('passingMode') === 'true' && Boolean(voucherIdParam);
    const [passingDisbursement, setPassingDisbursement] = useState<any>(null);

    useEffect(() => {
        if (activeTab === 2 || sanctionTargetApp || isPassingMode) {
            setHasVisitedSanctionTab(true);
        }
    }, [activeTab, sanctionTargetApp, isPassingMode]);

    useEffect(() => {
        if (activeTab === 3 || draftApplication || editingDisbursement || isPassingMode) {
            setHasVisitedDisbursementTab(true);
        }
    }, [activeTab, draftApplication, editingDisbursement, isPassingMode]);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const subTab = params.get('subTab');
        if (isPassingMode) {
            if (subTab === '1') setActiveTab(1);
            else if (subTab === '2' && params.get('explicitSanctionView') === 'true') setActiveTab(2);
            else setActiveTab(3);
        } else if (subTab) {
            const parsed = parseInt(subTab, 10);
            if (parsed >= 1 && parsed <= 3) setActiveTab(parsed);
        }

        if (isPassingMode && voucherIdParam) {
            axios.get(`/api/LoanDisbursements/by-voucher/${voucherIdParam}`)
                .then(res => {
                    if (res.data) setPassingDisbursement(res.data);
                })
                .catch(err => console.error('LoanProcessMaster failed to load passing disbursement:', err));
        }
    }, [isPassingMode, voucherIdParam]);

    const passingApplicationId =
        passingDisbursement?.loanAccount?.loanApplicationID ||
        passingDisbursement?.loanAccount?.loanApplicationId ||
        passingDisbursement?.loanAccount?.LoanApplicationID ||
        passingDisbursement?.loanAccount?.loanApplication?.loanApplicationID ||
        passingDisbursement?.loanAccount?.loanApplication?.loanApplicationId;

    // Stage 1 -> Stage 2 (Application saved -> open in Loan Sanction)
    const handleApplicationNext = (appData: any) => {
        if (isPassingMode) {
            setHasVisitedSanctionTab(true);
            setActiveTab(2);
            return;
        }
        setSanctionTargetApp({ ...appData });
        setHasVisitedSanctionTab(true);
        setActiveTab(2);
    };

    // Stage 2 -> Stage 1 (Back to edit application)
    const handleBackToApplication = (appData?: any) => {
        const appId = appData?.loanApplicationID || appData?.loanApplicationId;
        if (appId) {
            setEditingApplicationId(Number(appId));
        }
        setActiveTab(1);
    };

    // Stage 2 -> Stage 3 (Sanctioned -> open in Loan Disbursement)
    const handleProceedToDisbursement = (sanctionedApp: any) => {
        if (isPassingMode) {
            setHasVisitedDisbursementTab(true);
            setActiveTab(3);
            return;
        }
        setDraftApplication({ ...sanctionedApp });
        if (sanctionedApp?.sanctionStatus === 'Sanctioned') {
            setDisbursementSuccessBanner(
                `कर्ज अर्ज #${sanctionedApp.applicationNo || '-'} (मंजुरी क्र. ${sanctionedApp.sanctionNo || '-'}) ₹${Number(sanctionedApp.sanctionedAmount || 0).toLocaleString('en-IN')} रकमेस यशस्वीरीत्या मंजूर झाला — आता कर्ज वितरण तपशील तपासून वाटप जतन करा.`
            );
        } else {
            setDisbursementSuccessBanner(undefined);
        }
        setHasVisitedDisbursementTab(true);
        setActiveTab(3);
        setTimeout(() => {
            scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        }, 50);
    };

    const handleRequestEditApplication = (disbursement: any) => {
        setEditingDisbursement(disbursement);
        setActiveTab(1);
    };

    const handleDisbursementSaved = (savedInfo?: {
        loanAccountID?: number;
        loanAccountNo?: string;
        isGoldLoan?: boolean;
        goldPacketNumber?: string;
    }) => {
        if (savedInfo?.isGoldLoan && savedInfo?.loanAccountID) {
            setLastGoldDisbursement({
                loanAccountID: savedInfo.loanAccountID,
                loanAccountNo: savedInfo.loanAccountNo || '',
                goldPacketNumber: savedInfo.goldPacketNumber
            });
        } else {
            setLastGoldDisbursement(null);
        }
        setDraftApplication(null);
        setDisbursementSuccessBanner(undefined);
        setSanctionTargetApp(null);
        setEditingApplicationId(undefined);
        setEditingDisbursement(null);
        setApplicationKey(prev => prev + 1);
        setActiveTab(1);
    };

    return (
        <div className="flex flex-col h-full bg-slate-50 font-sans">
            {/* Top Modern 3-Stage CBS Workflow Tab Navigation */}
            <div className="bg-white shadow-2xs border-b border-gray-200 z-10 flex flex-wrap px-3 pt-2 gap-1.5 text-xs font-semibold">
                <button
                    type="button"
                    onClick={() => setActiveTab(1)}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3.5 rounded-t-sm border-t-2 transition-all cursor-pointer ${
                        activeTab === 1
                            ? 'border-t-primary border-x border-b-0 border-gray-200 text-primary bg-white font-bold shadow-2xs'
                            : 'border-t-transparent text-gray-500 hover:text-gray-800 hover:bg-gray-50'
                    }`}
                >
                    <FileText size={15} className={activeTab === 1 ? 'text-primary' : 'text-gray-400'} />
                    <span>१. कर्ज मागणी / अर्ज (Loan Application)</span>
                    {isPassingMode && (
                        <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[9.5px] px-1.5 py-0.2 rounded-full font-bold">
                            वाचन
                        </span>
                    )}
                </button>

                <button
                    type="button"
                    onClick={() => {
                        setHasVisitedSanctionTab(true);
                        setActiveTab(2);
                    }}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3.5 rounded-t-sm border-t-2 transition-all cursor-pointer ${
                        activeTab === 2
                            ? 'border-t-primary border-x border-b-0 border-gray-200 text-primary bg-white font-bold shadow-2xs'
                            : 'border-t-transparent text-gray-500 hover:text-gray-800 hover:bg-gray-50'
                    }`}
                >
                    <Award size={15} className={activeTab === 2 ? 'text-primary' : 'text-gray-400'} />
                    <span>२. कर्ज मंजुरी (Loan Sanction)</span>
                    {isPassingMode && (
                        <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[9.5px] px-1.5 py-0.2 rounded-full font-bold">
                            वाचन
                        </span>
                    )}
                </button>

                <button
                    type="button"
                    onClick={() => {
                        setHasVisitedDisbursementTab(true);
                        setActiveTab(3);
                    }}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3.5 rounded-t-sm border-t-2 transition-all cursor-pointer ${
                        activeTab === 3
                            ? 'border-t-primary border-x border-b-0 border-gray-200 text-primary bg-white font-bold shadow-2xs'
                            : 'border-t-transparent text-gray-500 hover:text-gray-800 hover:bg-gray-50'
                    }`}
                >
                    <Banknote size={15} className={activeTab === 3 ? 'text-primary' : 'text-gray-400'} />
                    <span>३. कर्ज वितरण / वाटप (Loan Disbursement)</span>
                    {isPassingMode && (
                        <span className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[9.5px] px-1.5 py-0.2 rounded-full font-bold">
                            पासिंग मोड
                        </span>
                    )}
                </button>

                {onClose && (
                    <div className="ml-auto flex items-center pb-1">
                        <CbsFormCloseButton onClose={onClose} variant="light" className="w-7 h-7 rounded-sm" />
                    </div>
                )}
            </div>

            {lastGoldDisbursement && (
                <div className="mx-3 mt-2 bg-amber-50 border border-amber-300 border-l-4 border-l-amber-600 px-3 py-2 rounded-sm shadow-2xs flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="text-amber-950">
                        <span className="font-bold">🏅 सोने तारण दागिने कस्टडी:</span>{' '}
                        कर्ज खाते क्र. <b className="font-mono">{lastGoldDisbursement.loanAccountNo}</b> (पाकीट क्र.{' '}
                        <b className="font-mono">{lastGoldDisbursement.goldPacketNumber || 'PKT'}</b>) चे दागिने शाखेच्या तिजोरीत प्राथमिकरीत्या नोंदवले आहेत. लॉकर किंवा बँक लॉकर निवडण्यासाठी खालील बटण दाबा:
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => {
                                const targetId = lastGoldDisbursement.loanAccountID;
                                sessionStorage.setItem('cbs_target_collateral_loan_id', String(targetId));
                                setLastGoldDisbursement(null);
                                if (onNavigate) onNavigate('loan-documents', { loanAccountId: targetId });
                                else window.location.href = `/?tab=loan-documents&loanAccountId=${targetId}`;
                            }}
                            className="px-3 py-1.5 rounded-sm bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-2xs flex items-center gap-1 cursor-pointer"
                        >
                            <span>🏅 दागिन्यांचे पाकीट व लॉकर ठिकाण नोंदवा</span>
                            <ChevronRight size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setLastGoldDisbursement(null)}
                            className="text-amber-800 hover:text-amber-950 font-bold px-1.5 cursor-pointer"
                            title="बंद करा"
                        >
                            ✕
                        </button>
                    </div>
                </div>
            )}

            <div ref={scrollContainerRef} className="flex-1 overflow-y-auto relative">
                <Suspense fallback={
                    <div className="flex items-center justify-center p-12 text-slate-500 text-xs font-semibold gap-2">
                        <span className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin"></span>
                        <span>कर्ज फॉर्म लोड होत आहे...</span>
                    </div>
                }>
                    <div className={`${activeTab === 1 ? 'block' : 'hidden'}`}>
                        <LoanApplicationMaster
                            onNext={handleApplicationNext}
                            editingApplicationId={passingApplicationId || editingDisbursement?.loanAccount?.loanApplicationID || editingApplicationId}
                            isReadOnly={isPassingMode}
                            onNavigate={onNavigate}
                            resetTrigger={applicationKey}
                            initialSuccessMessage={applicationKey > 0 ? '✅ मागील कर्ज वाटप नोंद यशस्वीरीत्या पूर्ण झाली आहे. नवीन कर्ज अर्जासाठी कोरा फॉर्म तयार आहे.' : undefined}
                        />
                    </div>

                    {hasVisitedSanctionTab && (
                        <div className={`${activeTab === 2 ? 'block' : 'hidden'}`}>
                            <LoanSanctionMaster
                                draftApplication={sanctionTargetApp}
                                passingApplicationId={passingApplicationId}
                                isReadOnly={isPassingMode}
                                onProceedToDisbursement={handleProceedToDisbursement}
                                onBackToApplication={handleBackToApplication}
                                onNavigate={onNavigate}
                            />
                        </div>
                    )}

                    {hasVisitedDisbursementTab && (
                        <div className={`${activeTab === 3 ? 'block' : 'hidden'}`}>
                            <LoanDisbursementMaster
                                draftApplication={draftApplication}
                                editingDisbursement={editingDisbursement}
                                onRequestEditApplication={handleRequestEditApplication}
                                onSaveSuccess={handleDisbursementSaved}
                                onNavigate={onNavigate}
                                initialSuccessMessage={disbursementSuccessBanner}
                            />
                        </div>
                    )}
                </Suspense>
            </div>
        </div>
    );
};

export default LoanProcessMaster;
