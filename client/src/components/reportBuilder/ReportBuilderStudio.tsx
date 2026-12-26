import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  GripVertical,
  Plus,
  X,
  Trash2,
  Save,
  Copy,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Search,
  Sparkles,
  Layers,
  Filter,
  ArrowUpDown,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Sigma,
  FolderOpen,
  Play,
  Check,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  CheckCircle2,
  Settings2,
  Table2
} from 'lucide-react';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isHeadOfficeUser, getLockedBranchId } from '../../utils/branchAccess';
import CbsDateInput from '../common/CbsDateInput';
import CbsFormCloseButton from '../common/CbsFormCloseButton';
import { exportCustomReportToExcel } from '../../utils/customReportExcelExport';
import {
  CustomReportTemplateDto,
  ReportColumnConfig,
  ReportDefinitionDto,
  ReportExecuteColumnDto,
  ReportExecuteResponseDto,
  ReportFieldMetadata,
  ReportFilterCondition,
  ReportModuleMetadata,
  SaveReportTemplateRequestDto
} from '../../utils/reportBuilderTypes';

export interface ReportBuilderStudioProps {
  initialTemplateId?: number | null;
  onOpenRunner?: (templateId: number) => void;
  onClose?: () => void;
}

interface BranchOption {
  branchID: number;
  branchName: string;
}

interface DragPayload {
  type: 'palette' | 'column';
  fieldKey: string;
  fromIndex?: number;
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

function formatPreviewCell(raw: unknown, dataType: ReportExecuteColumnDto['dataType'], marathi: boolean): string {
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

function createDefaultDefinition(mod: ReportModuleMetadata): ReportDefinitionDto {
  const defaultCols: ReportColumnConfig[] = mod.fields
    .filter((f) => f.defaultSelected)
    .map((f) => ({
      fieldKey: f.key,
      customLabelMr: null,
      align: f.defaultAlign,
      showTotal: f.allowSum,
      widthWeight: null
    }));

  return {
    moduleKey: mod.moduleKey,
    columns: defaultCols,
    filters: [],
    groupByFieldKey: null,
    sortByFieldKey: mod.defaultSortFieldKey || (mod.fields[0]?.key ?? null),
    sortDirection: mod.defaultSortDirection || 'asc',
    paperSize: 'a4-landscape',
    signatureTier: '3-tier',
    marathiDigits: true,
    showRowNumbers: true,
    showGrandTotal: true,
    dateFrom: '',
    dateTo: '',
    dateFieldKey: mod.defaultDateFieldKey || null
  };
}

function getTypeBadge(dt: ReportFieldMetadata['dataType']): { text: string; cls: string } {
  switch (dt) {
    case 'currency':
      return { text: '₹', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'number':
      return { text: '#', cls: 'bg-sky-50 text-sky-700 border-sky-200' };
    case 'date':
      return { text: 'दि', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
    case 'boolean':
      return { text: '✓', cls: 'bg-purple-50 text-purple-700 border-purple-200' };
    case 'status':
      return { text: '●', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    default:
      return { text: 'Aa', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
  }
}

function getOperatorsForType(dt: ReportFieldMetadata['dataType']) {
  if (dt === 'currency' || dt === 'number' || dt === 'date') {
    return [
      { value: 'eq', label: 'बरोबर (=)' },
      { value: 'neq', label: 'नसलेले (≠)' },
      { value: 'gt', label: 'पेक्षा जास्त (>)' },
      { value: 'gte', label: 'किमान (>=)' },
      { value: 'lt', label: 'पेक्षा कमी (<)' },
      { value: 'lte', label: 'कमाल (<=)' },
      { value: 'between', label: 'दरम्यान (Between)' }
    ];
  }
  if (dt === 'boolean') {
    return [{ value: 'eq', label: 'बरोबर (=)' }];
  }
  return [
    { value: 'eq', label: 'बरोबर (=)' },
    { value: 'neq', label: 'नसलेले (≠)' },
    { value: 'contains', label: 'समाविष्ट (Contains)' }
  ];
}

export default function ReportBuilderStudio({
  initialTemplateId = null,
  onOpenRunner,
  onClose
}: ReportBuilderStudioProps) {
  const { user, globalBranchId } = useAuth();
  const isHo = isHeadOfficeUser(user);
  const lockedBranchId = getLockedBranchId(user);

  const [catalog, setCatalog] = useState<ReportModuleMetadata[]>([]);
  const [templates, setTemplates] = useState<CustomReportTemplateDto[]>([]);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [sansthaName, setSansthaName] = useState<string>('सहकारी पतसंस्था मर्या.');

  const [activeModuleKey, setActiveModuleKey] = useState<string>('');
  const [definition, setDefinition] = useState<ReportDefinitionDto>({
    moduleKey: '',
    columns: [],
    filters: [],
    groupByFieldKey: null,
    sortByFieldKey: null,
    sortDirection: 'asc',
    paperSize: 'a4-landscape',
    signatureTier: '3-tier',
    marathiDigits: true,
    showRowNumbers: true,
    showGrandTotal: true,
    dateFrom: '',
    dateTo: '',
    dateFieldKey: null
  });

  // Template metadata
  const [editingTemplateId, setEditingTemplateId] = useState<number | null>(null);
  const [reportNameMr, setReportNameMr] = useState<string>('');
  const [reportSubtitle, setReportSubtitle] = useState<string>('');
  const [visibility, setVisibility] = useState<'Shared' | 'Private'>('Shared');
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(() => {
    if (!isHo) return lockedBranchId;
    if (globalBranchId && globalBranchId !== 'all' && /^\d+$/.test(String(globalBranchId))) {
      return Number(globalBranchId);
    }
    return null;
  });

  // UI state
  const [isInitializing, setIsInitializing] = useState<boolean>(true);
  const [fieldSearch, setFieldSearch] = useState<string>('');
  const [selectedColKey, setSelectedColKey] = useState<string | null>(null);
  const [templateFilterMode, setTemplateFilterMode] = useState<'module' | 'all'>('all');
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Drag & Drop state
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [dropColIndex, setDropColIndex] = useState<number | null>(null);
  const [isOverGroupZone, setIsOverGroupZone] = useState<boolean>(false);

  // Preview & Export state
  const [previewData, setPreviewData] = useState<ReportExecuteResponseDto | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);
  const previewReqSeq = useRef<number>(0);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setStatusMsg({ type, text });
  }, []);

  const activeModule = useMemo(
    () => catalog.find((m) => m.moduleKey === activeModuleKey) || null,
    [catalog, activeModuleKey]
  );

  const fieldMap = useMemo(() => {
    const map = new Map<string, ReportFieldMetadata>();
    activeModule?.fields.forEach((f) => map.set(f.key, f));
    return map;
  }, [activeModule]);

  const selectedKeySet = useMemo(
    () => new Set(definition.columns.map((c) => c.fieldKey)),
    [definition.columns]
  );

  const groupedPaletteFields = useMemo(() => {
    if (!activeModule) return [] as Array<{ category: string; fields: ReportFieldMetadata[] }>;
    const q = fieldSearch.trim().toLowerCase();
    const filtered = activeModule.fields.filter((f) => {
      if (!q) return true;
      return (
        f.labelMr.toLowerCase().includes(q) ||
        f.labelEn.toLowerCase().includes(q) ||
        f.categoryMr.toLowerCase().includes(q) ||
        f.key.toLowerCase().includes(q)
      );
    });
    const buckets = new Map<string, ReportFieldMetadata[]>();
    filtered.forEach((f) => {
      const cat = f.categoryMr || 'इतर';
      if (!buckets.has(cat)) buckets.set(cat, []);
      buckets.get(cat)!.push(f);
    });
    return Array.from(buckets.entries()).map(([category, fields]) => ({ category, fields }));
  }, [activeModule, fieldSearch]);

  const dateFields = useMemo(
    () => (activeModule?.fields || []).filter((f) => f.dataType === 'date'),
    [activeModule]
  );

  const groupableFields = useMemo(
    () => (activeModule?.fields || []).filter((f) => f.allowGroupBy),
    [activeModule]
  );

  const filteredTemplates = useMemo(() => {
    if (templateFilterMode === 'module' && activeModuleKey) {
      return templates.filter((t) => t.moduleKey === activeModuleKey);
    }
    return templates;
  }, [templates, templateFilterMode, activeModuleKey]);

  const hydrateFromTemplate = useCallback((tpl: CustomReportTemplateDto) => {
    setEditingTemplateId(tpl.templateID);
    setReportNameMr(tpl.reportNameMr);
    setReportSubtitle(tpl.reportSubtitle || '');
    setVisibility(tpl.visibility === 'Private' ? 'Private' : 'Shared');
    setActiveModuleKey(tpl.moduleKey);
    if (isHo) {
      setSelectedBranchId(tpl.branchID ?? null);
    }
    setDefinition({
      ...tpl.definition,
      moduleKey: tpl.moduleKey,
      columns: tpl.definition.columns || [],
      filters: tpl.definition.filters || [],
      dateFrom: tpl.definition.dateFrom || '',
      dateTo: tpl.definition.dateTo || ''
    });
    setSelectedColKey(tpl.definition.columns?.[0]?.fieldKey || null);
    setStatusMsg(null);
  }, [isHo]);

  const reloadTemplates = useCallback(async () => {
    try {
      const res = await api.get<CustomReportTemplateDto[]>('/ReportBuilder/Templates');
      setTemplates(Array.isArray(res.data) ? res.data : []);
    } catch {
      // keep existing
    }
  }, []);

  // Initial Load
  useEffect(() => {
    let mounted = true;
    (async () => {
      setIsInitializing(true);
      const [catRes, tplRes, brRes, sanRes] = await Promise.allSettled([
        api.get<ReportModuleMetadata[]>('/ReportBuilder/Catalog'),
        api.get<CustomReportTemplateDto[]>('/ReportBuilder/Templates'),
        api.get('/Branches'),
        api.get('/SansthaDetails')
      ]);

      if (!mounted) return;

      let loadedCatalog: ReportModuleMetadata[] = [];
      if (catRes.status === 'fulfilled' && Array.isArray(catRes.value.data)) {
        loadedCatalog = catRes.value.data;
        setCatalog(loadedCatalog);
      } else {
        showToast('error', 'रिपोर्ट कॅटलॉग लोड करता आला नाही. कृपया API सर्व्हर तपासा.');
      }

      let loadedTemplates: CustomReportTemplateDto[] = [];
      if (tplRes.status === 'fulfilled' && Array.isArray(tplRes.value.data)) {
        loadedTemplates = tplRes.value.data;
        setTemplates(loadedTemplates);
      }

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
        const name = Array.isArray(sData) ? sData[0]?.sansthaName : sData?.sansthaName;
        if (name) setSansthaName(String(name));
      }

      if (initialTemplateId) {
        const found = loadedTemplates.find((t) => t.templateID === initialTemplateId);
        if (found) {
          hydrateFromTemplate(found);
        } else {
          try {
            const single = await api.get<CustomReportTemplateDto>(`/ReportBuilder/Templates/${initialTemplateId}`);
            if (mounted && single.data) hydrateFromTemplate(single.data);
          } catch {
            if (loadedCatalog.length > 0) {
              setActiveModuleKey(loadedCatalog[0].moduleKey);
              setDefinition(createDefaultDefinition(loadedCatalog[0]));
            }
          }
        }
      } else if (loadedCatalog.length > 0) {
        setActiveModuleKey(loadedCatalog[0].moduleKey);
        setDefinition(createDefaultDefinition(loadedCatalog[0]));
      }

      setIsInitializing(false);
    })();
    return () => {
      mounted = false;
    };
  }, [initialTemplateId, hydrateFromTemplate, showToast]);

  // Execute Live Preview (debounced)
  const runPreview = useCallback(async () => {
    if (!activeModuleKey || definition.columns.length === 0) {
      setPreviewData(null);
      return;
    }
    const seq = ++previewReqSeq.current;
    setIsPreviewLoading(true);
    try {
      const res = await api.post<ReportExecuteResponseDto>('/ReportBuilder/Execute', {
        moduleKey: activeModuleKey,
        branchID: selectedBranchId,
        isPreview: true,
        previewLimit: 25,
        definition: {
          ...definition,
          moduleKey: activeModuleKey,
          dateFrom: definition.dateFrom || null,
          dateTo: definition.dateTo || null
        }
      });
      if (seq === previewReqSeq.current) {
        setPreviewData(res.data);
      }
    } catch (err: any) {
      if (seq === previewReqSeq.current) {
        setPreviewData(null);
        showToast('error', err?.response?.data?.message || 'प्रीव्ह्यू डेटा आणताना त्रुटी आली.');
      }
    } finally {
      if (seq === previewReqSeq.current) {
        setIsPreviewLoading(false);
      }
    }
  }, [activeModuleKey, definition, selectedBranchId, showToast]);

  useEffect(() => {
    if (isInitializing || !activeModuleKey) return;
    const timer = window.setTimeout(() => {
      runPreview();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [activeModuleKey, definition, selectedBranchId, isInitializing, runPreview]);

  // Module switch
  const handleSelectModule = (mod: ReportModuleMetadata) => {
    if (mod.moduleKey === activeModuleKey && editingTemplateId === null) return;
    setEditingTemplateId(null);
    setReportNameMr('');
    setReportSubtitle('');
    setActiveModuleKey(mod.moduleKey);
    const freshDef = createDefaultDefinition(mod);
    setDefinition(freshDef);
    setSelectedColKey(freshDef.columns[0]?.fieldKey || null);
    setFieldSearch('');
    setStatusMsg(null);
  };

  const handleNewReport = () => {
    if (!activeModule) return;
    setEditingTemplateId(null);
    setReportNameMr('');
    setReportSubtitle('');
    const freshDef = createDefaultDefinition(activeModule);
    setDefinition(freshDef);
    setSelectedColKey(freshDef.columns[0]?.fieldKey || null);
    showToast('success', 'नवीन रिपोर्टसाठी कॅनव्हास तयार आहे.');
  };

  // Column manipulation
  const insertOrMoveColumn = (fieldKey: string, targetIndex: number) => {
    const meta = fieldMap.get(fieldKey);
    if (!meta) return;

    setDefinition((prev) => {
      const next = [...prev.columns];
      const existingIdx = next.findIndex((c) => c.fieldKey === fieldKey);

      if (existingIdx >= 0) {
        const [moved] = next.splice(existingIdx, 1);
        const adjusted = existingIdx < targetIndex ? Math.max(0, targetIndex - 1) : targetIndex;
        next.splice(Math.min(adjusted, next.length), 0, moved);
      } else {
        const newCol: ReportColumnConfig = {
          fieldKey: meta.key,
          customLabelMr: null,
          align: meta.defaultAlign,
          showTotal: meta.allowSum,
          widthWeight: null
        };
        next.splice(Math.min(targetIndex, next.length), 0, newCol);
      }

      return { ...prev, columns: next };
    });
    setSelectedColKey(fieldKey);
  };

  const handleAddFieldClick = (fieldKey: string) => {
    if (selectedKeySet.has(fieldKey)) {
      setSelectedColKey(fieldKey);
      return;
    }
    insertOrMoveColumn(fieldKey, definition.columns.length);
  };

  const handleRemoveColumn = (fieldKey: string) => {
    setDefinition((prev) => ({
      ...prev,
      columns: prev.columns.filter((c) => c.fieldKey !== fieldKey)
    }));
    if (selectedColKey === fieldKey) setSelectedColKey(null);
  };

  const handleMoveColumnStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= definition.columns.length) return;
    setDefinition((prev) => {
      const next = [...prev.columns];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, columns: next };
    });
  };

  const updateSelectedColumn = (patch: Partial<ReportColumnConfig>) => {
    if (!selectedColKey) return;
    setDefinition((prev) => ({
      ...prev,
      columns: prev.columns.map((c) => (c.fieldKey === selectedColKey ? { ...c, ...patch } : c))
    }));
  };

  // Drag handlers
  const handlePaletteDragStart = (e: React.DragEvent, fieldKey: string) => {
    setDragPayload({ type: 'palette', fieldKey });
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('text/plain', fieldKey);
  };

  const handleColumnDragStart = (e: React.DragEvent, fieldKey: string, idx: number) => {
    setDragPayload({ type: 'column', fieldKey, fromIndex: idx });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', fieldKey);
  };

  const handleDropOnColumn = (e: React.DragEvent, targetIdx: number) => {
    e.preventDefault();
    e.stopPropagation();
    const key = dragPayload?.fieldKey || e.dataTransfer.getData('text/plain');
    if (key) insertOrMoveColumn(key, targetIdx);
    setDragPayload(null);
    setDropColIndex(null);
  };

  const handleDropOnGroupZone = (e: React.DragEvent) => {
    e.preventDefault();
    setIsOverGroupZone(false);
    const key = dragPayload?.fieldKey || e.dataTransfer.getData('text/plain');
    const meta = key ? fieldMap.get(key) : null;
    if (meta && meta.allowGroupBy) {
      setDefinition((prev) => ({ ...prev, groupByFieldKey: meta.key }));
    } else if (meta) {
      showToast('error', `“${meta.labelMr}” या फील्डवर गटवारी (Group By) करता येत नाही.`);
    }
    setDragPayload(null);
  };

  // Filter helpers
  const handleAddFilter = () => {
    const firstFilterable = activeModule?.fields.find((f) => f.allowFilter);
    if (!firstFilterable) return;
    const ops = getOperatorsForType(firstFilterable.dataType);
    const nextFilter: ReportFilterCondition = {
      fieldKey: firstFilterable.key,
      operator: ops[0].value as ReportFilterCondition['operator'],
      value: firstFilterable.filterOptions?.[0] || ''
    };
    setDefinition((prev) => ({ ...prev, filters: [...prev.filters, nextFilter] }));
  };

  const updateFilter = (idx: number, patch: Partial<ReportFilterCondition>) => {
    setDefinition((prev) => ({
      ...prev,
      filters: prev.filters.map((f, i) => (i === idx ? { ...f, ...patch } : f))
    }));
  };

  const removeFilter = (idx: number) => {
    setDefinition((prev) => ({
      ...prev,
      filters: prev.filters.filter((_, i) => i !== idx)
    }));
  };

  // Save / Update / Clone / Delete
  const handleSaveTemplate = async (forceCreateNew = false) => {
    const trimmedName = reportNameMr.trim();
    if (!trimmedName) {
      showToast('error', 'कृपया रिपोर्टचे मराठी नाव प्रविष्ट करा.');
      return;
    }
    if (definition.columns.length === 0) {
      showToast('error', 'कृपया किमान एक कॉलम रिपोर्टमध्ये ड्रॅग करून जोडा.');
      return;
    }

    setIsSaving(true);
    try {
      const payload: SaveReportTemplateRequestDto = {
        reportNameMr: trimmedName,
        reportSubtitle: reportSubtitle.trim() || null,
        moduleKey: activeModuleKey,
        visibility,
        branchID: isHo ? selectedBranchId : lockedBranchId,
        definition: {
          ...definition,
          moduleKey: activeModuleKey,
          dateFrom: definition.dateFrom || null,
          dateTo: definition.dateTo || null
        }
      };

      let saved: CustomReportTemplateDto;
      if (editingTemplateId && !forceCreateNew) {
        const res = await api.put<CustomReportTemplateDto>(`/ReportBuilder/Templates/${editingTemplateId}`, payload);
        saved = res.data;
        showToast('success', `“${saved.reportNameMr}” यशस्वीरित्या अपडेट झाले.`);
      } else {
        const res = await api.post<CustomReportTemplateDto>('/ReportBuilder/Templates', payload);
        saved = res.data;
        setEditingTemplateId(saved.templateID);
        showToast('success', `“${saved.reportNameMr}” यशस्वीरित्या सेव्ह झाले.`);
      }
      await reloadTemplates();
    } catch (err: any) {
      showToast('error', err?.response?.data?.message || 'रिपोर्ट सेव्ह करताना त्रुटी आली.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCloneTemplate = async (tpl: CustomReportTemplateDto) => {
    try {
      const res = await api.post<CustomReportTemplateDto>(`/ReportBuilder/Templates/${tpl.templateID}/Clone`);
      await reloadTemplates();
      hydrateFromTemplate(res.data);
      showToast('success', `“${res.data.reportNameMr}” तयार झाले.`);
    } catch (err: any) {
      showToast('error', err?.response?.data?.message || 'प्रत करताना त्रुटी आली.');
    }
  };

  const handleDeleteTemplate = async (tpl: CustomReportTemplateDto) => {
    if (!window.confirm(`“${tpl.reportNameMr}” हा रिपोर्ट काढून टाकायचा आहे का?`)) return;
    try {
      await api.delete(`/ReportBuilder/Templates/${tpl.templateID}`);
      if (editingTemplateId === tpl.templateID) {
        setEditingTemplateId(null);
      }
      await reloadTemplates();
      showToast('success', 'रिपोर्ट टेम्पलेट काढले गेले.');
    } catch (err: any) {
      showToast('error', err?.response?.data?.message || 'टेम्पलेट काढताना त्रुटी आली.');
    }
  };

  // Exports
  const activeBranchName = useMemo(() => {
    if (!selectedBranchId) return 'सर्व शाखा (एकत्रित)';
    return branches.find((b) => b.branchID === selectedBranchId)?.branchName || user?.branchName || 'मुख्य शाखा';
  }, [selectedBranchId, branches, user?.branchName]);

  const handleExportPdf = async () => {
    if (definition.columns.length === 0) {
      showToast('error', 'PDF तयार करण्यासाठी किमान एक कॉलम निवडा.');
      return;
    }
    setIsExportingPdf(true);
    try {
      const res = await api.post(
        '/ReportBuilder/ExportPdf',
        {
          reportTitleMr: reportNameMr.trim() || activeModule?.labelMr || 'कस्टम अहवाल',
          reportSubtitle: reportSubtitle.trim() || null,
          moduleKey: activeModuleKey,
          branchID: selectedBranchId,
          definition: {
            ...definition,
            moduleKey: activeModuleKey,
            dateFrom: definition.dateFrom || null,
            dateTo: definition.dateTo || null
          }
        },
        { responseType: 'blob' }
      );
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err: any) {
      showToast('error', err?.response?.data?.message || 'PDF तयार करताना त्रुटी आली.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportExcel = async () => {
    if (definition.columns.length === 0) {
      showToast('error', 'Excel तयार करण्यासाठी किमान एक कॉलम निवडा.');
      return;
    }
    setIsExportingExcel(true);
    try {
      const res = await api.post<ReportExecuteResponseDto>('/ReportBuilder/Execute', {
        moduleKey: activeModuleKey,
        branchID: selectedBranchId,
        isPreview: false,
        definition: {
          ...definition,
          moduleKey: activeModuleKey,
          dateFrom: definition.dateFrom || null,
          dateTo: definition.dateTo || null
        }
      });
      const periodText =
        definition.dateFrom || definition.dateTo
          ? `${definition.dateFrom || '-'} ते ${definition.dateTo || '-'}`
          : `दिनांक ${new Date().toLocaleDateString('en-GB')} अखेर`;
      await exportCustomReportToExcel({
        data: res.data,
        definition,
        reportTitleMr: reportNameMr.trim() || res.data.moduleLabelMr,
        reportSubtitle: reportSubtitle.trim() || null,
        sansthaName,
        branchName: activeBranchName,
        periodText
      });
      showToast('success', 'Excel (.xlsx) फाईल डाउनलोड झाली.');
    } catch (err: any) {
      showToast('error', err?.response?.data?.message || 'Excel तयार करताना त्रुटी आली.');
    } finally {
      setIsExportingExcel(false);
    }
  };

  const selectedColumnObj = useMemo(
    () => definition.columns.find((c) => c.fieldKey === selectedColKey) || null,
    [definition.columns, selectedColKey]
  );
  const selectedColumnMeta = selectedColKey ? fieldMap.get(selectedColKey) || null : null;

  return (
    <div className="cbs-page-canvas min-h-[calc(100vh-52px)] p-2.5 sm:p-3 font-sans text-slate-800">
      <div className="max-w-[1680px] mx-auto space-y-2.5">
        {/* ================= TOP HEADER BANNER ================= */}
        <div className="cbs-top-banner rounded-xl border border-amber-200/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#5A1A14] via-[#7C2418] to-[#B44814] text-white flex items-center justify-center shadow-sm shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-[#5A1A14] leading-tight truncate">
                कस्टम रिपोर्ट बिल्डर (Drag &amp; Drop Report Studio)
              </h1>
              <p className="text-[11px] font-medium text-slate-600 truncate">
                मॉड्यूल निवडा • फिल्ड्स ड्रॅग व ड्रॉप करा • लाईव्ह प्रीव्ह्यू • PDF व Excel डाउनलोड
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleNewReport}
              className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 text-xs font-bold text-[#7C2418] cursor-pointer flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>नवीन</span>
            </button>
            <button
              type="button"
              onClick={() => handleSaveTemplate(false)}
              disabled={isSaving}
              className="px-3.5 py-1.5 rounded-lg bg-[#7C2418] hover:bg-[#5A1A14] disabled:opacity-60 text-white text-xs font-extrabold cursor-pointer flex items-center gap-1.5 shadow-sm"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSaving ? 'सेव्ह होत आहे...' : editingTemplateId ? 'अपडेट करा' : 'सेव्ह करा'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{isExportingPdf ? 'PDF...' : 'PDF पहा'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={isExportingExcel}
              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{isExportingExcel ? 'Excel...' : 'Excel'}</span>
            </button>
            {onClose && <CbsFormCloseButton onClose={onClose} variant="light" />}
          </div>
        </div>

        {/* Status Toast Banner */}
        {statusMsg && (
          <div
            className={`px-3.5 py-2 rounded-lg border text-xs font-bold flex items-center justify-between gap-2 ${
              statusMsg.type === 'success'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : 'bg-rose-50 border-rose-300 text-rose-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusMsg.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{statusMsg.text}</span>
            </div>
            <button type="button" onClick={() => setStatusMsg(null)} className="p-0.5 hover:bg-black/5 rounded cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* ================= 9-MODULE SELECTOR BAR ================= */}
        <div className="bg-white/95 rounded-xl border border-amber-200/70 p-2 shadow-2xs flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-extrabold text-[#5A1A14] px-2">मॉड्यूल:</span>
          {catalog.map((mod) => {
            const active = mod.moduleKey === activeModuleKey;
            return (
              <button
                key={mod.moduleKey}
                type="button"
                onClick={() => handleSelectModule(mod)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                  active
                    ? 'bg-[#7C2418] text-white border-[#5A1A14] shadow-2xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
                }`}
                title={mod.descriptionMr}
              >
                {mod.labelMr}
              </button>
            );
          })}
        </div>

        {isInitializing ? (
          <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-sm font-bold text-slate-600">
            रिपोर्ट बिल्डर लोड होत आहे...
          </div>
        ) : (
          /* ================= 3-ZONE STUDIO GRID ================= */
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
            {/* ZONE 1: LEFT DRAGGABLE FIELD PALETTE */}
            <div className="xl:col-span-3 cbs-card bg-white rounded-xl border border-amber-200/80 shadow-sm flex flex-col xl:max-h-[calc(100vh-205px)] xl:sticky xl:top-2">
              <div className="px-3 py-2.5 border-b border-amber-100 bg-gradient-to-r from-[#FDF2EE] to-[#FEF3E2] rounded-t-xl space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-[#5A1A14] truncate">
                    १. फिल्ड्स ({activeModule?.fields.length || 0})
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => activeModule && setDefinition(createDefaultDefinition(activeModule))}
                      className="px-2 py-0.5 rounded bg-white border border-amber-300 text-[10px] font-bold text-[#7C2418] hover:bg-amber-50 cursor-pointer"
                    >
                      डीफॉल्ट
                    </button>
                    <button
                      type="button"
                      onClick={() => setDefinition((prev) => ({ ...prev, columns: [] }))}
                      className="px-2 py-0.5 rounded bg-white border border-rose-200 text-[10px] font-bold text-rose-700 hover:bg-rose-50 cursor-pointer"
                    >
                      साफ
                    </button>
                  </div>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={fieldSearch}
                    onChange={(e) => setFieldSearch(e.target.value)}
                    placeholder="फील्ड शोधा (उदा. मोबाईल, गाव...)"
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-[#7C2418]/20 focus:border-[#7C2418]"
                  />
                </div>
              </div>

              <div className="p-2.5 overflow-y-auto custom-scrollbar space-y-3 flex-1">
                {groupedPaletteFields.map((grp) => (
                  <div key={grp.category} className="space-y-1">
                    <div className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wide px-1">
                      {grp.category}
                    </div>
                    {grp.fields.map((field) => {
                      const isAdded = selectedKeySet.has(field.key);
                      const badge = getTypeBadge(field.dataType);
                      return (
                        <div
                          key={field.key}
                          draggable
                          onDragStart={(e) => handlePaletteDragStart(e, field.key)}
                          onDragEnd={() => {
                            setDragPayload(null);
                            setDropColIndex(null);
                            setIsOverGroupZone(false);
                          }}
                          onClick={() => handleAddFieldClick(field.key)}
                          className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-xs cursor-grab active:cursor-grabbing select-none transition-all ${
                            isAdded
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                              : 'bg-white border-slate-200 hover:bg-amber-50 hover:border-amber-300 text-slate-800'
                          }`}
                          title={`${field.labelMr} (${field.labelEn}) — ड्रॅग करा किंवा क्लिक करा`}
                        >
                          <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className={`px-1 py-0.2 rounded border text-[9px] font-extrabold shrink-0 ${badge.cls}`}>
                            {badge.text}
                          </span>
                          <span className="truncate font-semibold flex-1">{field.labelMr}</span>
                          {isAdded ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <Plus className="w-3.5 h-3.5 text-[#7C2418] shrink-0 opacity-70" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            {/* ZONE 2: CENTER CANVAS + CONTROLS + LIVE PREVIEW */}
            <div className="xl:col-span-6 space-y-3 min-w-0">
              {/* 2A: Column Drop Zone */}
              <div className="cbs-card bg-white rounded-xl border border-amber-200/80 shadow-sm p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-[#5A1A14] flex items-center gap-1.5">
                    <Table2 className="w-4 h-4 text-[#7C2418]" />
                    <span>२. कॉलम रचना (डावीकडून ड्रॅग करा किंवा डावी-उजवीकडे फिरवा)</span>
                  </div>
                  <span className="text-[11px] font-bold text-slate-500">
                    {definition.columns.length} कॉलम्स
                  </span>
                </div>

                <div
                  className="min-h-[68px] p-2 rounded-xl border-2 border-dashed border-amber-300/80 bg-amber-50/30 flex flex-wrap gap-1.5 items-center"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleDropOnColumn(e, definition.columns.length)}
                >
                  {definition.columns.length === 0 && (
                    <div className="w-full text-center py-3 text-xs font-semibold text-amber-800/80">
                      डाव्या बाजूची फिल्ड्स येथे ड्रॅग करून सोडा किंवा क्लिक करून जोडा.
                    </div>
                  )}

                  {definition.columns.map((col, idx) => {
                    const meta = fieldMap.get(col.fieldKey);
                    const isSelected = selectedColKey === col.fieldKey;
                    const isDropHere = dropColIndex === idx;
                    return (
                      <div
                        key={col.fieldKey}
                        draggable
                        onDragStart={(e) => handleColumnDragStart(e, col.fieldKey, idx)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDropColIndex(idx);
                        }}
                        onDragLeave={() => {
                          if (dropColIndex === idx) setDropColIndex(null);
                        }}
                        onDrop={(e) => handleDropOnColumn(e, idx)}
                        onDragEnd={() => {
                          setDragPayload(null);
                          setDropColIndex(null);
                        }}
                        onClick={() => setSelectedColKey(col.fieldKey)}
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-grab active:cursor-grabbing select-none transition-all ${
                          isDropHere ? 'border-l-4 border-l-[#7C2418] bg-amber-100' : ''
                        } ${
                          isSelected
                            ? 'bg-[#7C2418] text-white border-[#5A1A14] shadow-sm'
                            : 'bg-white text-slate-800 border-slate-300 hover:border-[#7C2418]/50'
                        }`}
                      >
                        <GripVertical className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-amber-200' : 'text-slate-400'}`} />
                        <span className={`text-[10px] font-black ${isSelected ? 'text-amber-200' : 'text-slate-400'}`}>
                          {idx + 1}.
                        </span>
                        <span className="max-w-[140px] truncate">
                          {col.customLabelMr || meta?.labelMr || col.fieldKey}
                        </span>
                        {col.showTotal && (
                          <span
                            className={`px-1 rounded text-[9px] font-black ${
                              isSelected ? 'bg-amber-300 text-[#5A1A14]' : 'bg-emerald-100 text-emerald-800'
                            }`}
                            title="एकूण बेरीज चालू"
                          >
                            Σ
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveColumn(col.fieldKey);
                          }}
                          className={`p-0.5 rounded hover:bg-black/15 cursor-pointer ${
                            isSelected ? 'text-amber-100' : 'text-slate-400 hover:text-rose-600'
                          }`}
                          title="कॉलम काढा"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Selected Column Inspector */}
                {selectedColumnObj && selectedColumnMeta && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-extrabold text-[#5A1A14] shrink-0">कॉलम सेटिंग:</span>
                    <input
                      type="text"
                      value={selectedColumnObj.customLabelMr ?? ''}
                      onChange={(e) => updateSelectedColumn({ customLabelMr: e.target.value || null })}
                      placeholder={selectedColumnMeta.labelMr}
                      className="flex-1 min-w-[140px] px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold"
                    />
                    <div className="inline-flex bg-white border border-slate-300 rounded overflow-hidden">
                      {(
                        [
                          { v: 'left', icon: <AlignLeft className="w-3.5 h-3.5" /> },
                          { v: 'center', icon: <AlignCenter className="w-3.5 h-3.5" /> },
                          { v: 'right', icon: <AlignRight className="w-3.5 h-3.5" /> }
                        ] as const
                      ).map((a) => (
                        <button
                          key={a.v}
                          type="button"
                          onClick={() => updateSelectedColumn({ align: a.v })}
                          className={`p-1.5 cursor-pointer ${
                            (selectedColumnObj.align || selectedColumnMeta.defaultAlign) === a.v
                              ? 'bg-[#7C2418] text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {a.icon}
                        </button>
                      ))}
                    </div>
                    {selectedColumnMeta.allowSum && (
                      <button
                        type="button"
                        onClick={() => updateSelectedColumn({ showTotal: !selectedColumnObj.showTotal })}
                        className={`px-2 py-1 rounded border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                          selectedColumnObj.showTotal
                            ? 'bg-emerald-700 text-white border-emerald-800'
                            : 'bg-white text-slate-600 border-slate-300'
                        }`}
                      >
                        <Sigma className="w-3 h-3" />
                        <span>बेरीज</span>
                      </button>
                    )}
                    <div className="inline-flex gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          handleMoveColumnStep(
                            definition.columns.findIndex((c) => c.fieldKey === selectedColumnObj.fieldKey),
                            -1
                          )
                        }
                        className="p-1 rounded bg-white border border-slate-300 hover:bg-amber-50 cursor-pointer"
                        title="डावीकडे हलवा"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleMoveColumnStep(
                            definition.columns.findIndex((c) => c.fieldKey === selectedColumnObj.fieldKey),
                            1
                          )
                        }
                        className="p-1 rounded bg-white border border-slate-300 hover:bg-amber-50 cursor-pointer"
                        title="उजवीकडे हलवा"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 2B: Group By, Sort & Date Range */}
              <div className="cbs-card bg-white rounded-xl border border-slate-200 shadow-sm p-3 space-y-2.5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {/* Group By Drop Zone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsOverGroupZone(true);
                    }}
                    onDragLeave={() => setIsOverGroupZone(false)}
                    onDrop={handleDropOnGroupZone}
                    className={`p-2 rounded-lg border-2 border-dashed transition-colors ${
                      isOverGroupZone
                        ? 'border-[#7C2418] bg-amber-100/70'
                        : 'border-slate-300 bg-slate-50/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1">
                        <Layers className="w-3.5 h-3.5 text-[#7C2418]" />
                        गटवारी (Group By)
                      </span>
                      {definition.groupByFieldKey && (
                        <button
                          type="button"
                          onClick={() => setDefinition((prev) => ({ ...prev, groupByFieldKey: null }))}
                          className="text-[10px] font-bold text-rose-600 hover:underline cursor-pointer"
                        >
                          काढा
                        </button>
                      )}
                    </div>
                    <select
                      value={definition.groupByFieldKey || ''}
                      onChange={(e) =>
                        setDefinition((prev) => ({ ...prev, groupByFieldKey: e.target.value || null }))
                      }
                      className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold"
                    >
                      <option value="">-- गटवारी नाही (इथे फील्ड ड्रॅग करा) --</option>
                      {groupableFields.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.labelMr}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Sort Control */}
                  <div className="p-2 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1 mb-1">
                      <ArrowUpDown className="w-3.5 h-3.5 text-[#7C2418]" />
                      क्रमवारी (Sort By)
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={definition.sortByFieldKey || ''}
                        onChange={(e) =>
                          setDefinition((prev) => ({ ...prev, sortByFieldKey: e.target.value || null }))
                        }
                        className="flex-1 px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold"
                      >
                        {(activeModule?.fields || []).map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.labelMr}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setDefinition((prev) => ({
                            ...prev,
                            sortDirection: prev.sortDirection === 'asc' ? 'desc' : 'asc'
                          }))
                        }
                        className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-amber-50 text-xs font-bold shrink-0 cursor-pointer"
                      >
                        {definition.sortDirection === 'asc' ? 'चढता ↑' : 'उतरता ↓'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Date Range Row */}
                {dateFields.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                    <span className="font-bold text-slate-700">दिनांक रेंज:</span>
                    <select
                      value={definition.dateFieldKey || dateFields[0].key}
                      onChange={(e) => setDefinition((prev) => ({ ...prev, dateFieldKey: e.target.value }))}
                      className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold"
                    >
                      {dateFields.map((df) => (
                        <option key={df.key} value={df.key}>
                          {df.labelMr}
                        </option>
                      ))}
                    </select>
                    <CbsDateInput
                      value={definition.dateFrom || ''}
                      onChange={(e) => setDefinition((prev) => ({ ...prev, dateFrom: e.target.value }))}
                      className="border border-slate-300 rounded px-2 py-1 text-xs bg-white h-[30px]"
                    />
                    <span className="text-slate-500 font-bold">ते</span>
                    <CbsDateInput
                      value={definition.dateTo || ''}
                      onChange={(e) => setDefinition((prev) => ({ ...prev, dateTo: e.target.value }))}
                      className="border border-slate-300 rounded px-2 py-1 text-xs bg-white h-[30px]"
                    />
                    {(definition.dateFrom || definition.dateTo) && (
                      <button
                        type="button"
                        onClick={() => setDefinition((prev) => ({ ...prev, dateFrom: '', dateTo: '' }))}
                        className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                      >
                        साफ करा
                      </button>
                    )}
                  </div>
                )}

                {/* Visual Filter Builder */}
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-slate-700 flex items-center gap-1">
                      <Filter className="w-3.5 h-3.5 text-[#7C2418]" />
                      फिल्टर्स ({definition.filters.length})
                    </span>
                    <button
                      type="button"
                      onClick={handleAddFilter}
                      className="px-2.5 py-1 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[11px] font-bold text-[#7C2418] cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>फिल्टर जोडा</span>
                    </button>
                  </div>

                  {definition.filters.map((flt, idx) => {
                    const fMeta = fieldMap.get(flt.fieldKey);
                    const ops = getOperatorsForType(fMeta?.dataType || 'text');
                    return (
                      <div key={idx} className="flex flex-wrap items-center gap-1.5 bg-slate-50 p-1.5 rounded-lg border border-slate-200">
                        <select
                          value={flt.fieldKey}
                          onChange={(e) => {
                            const nextMeta = fieldMap.get(e.target.value);
                            const nextOps = getOperatorsForType(nextMeta?.dataType || 'text');
                            updateFilter(idx, {
                              fieldKey: e.target.value,
                              operator: nextOps[0].value as ReportFilterCondition['operator'],
                              value: nextMeta?.filterOptions?.[0] || '',
                              valueTo: ''
                            });
                          }}
                          className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold min-w-[130px]"
                        >
                          {(activeModule?.fields || []).map((f) => (
                            <option key={f.key} value={f.key}>
                              {f.labelMr}
                            </option>
                          ))}
                        </select>

                        <select
                          value={flt.operator}
                          onChange={(e) =>
                            updateFilter(idx, { operator: e.target.value as ReportFilterCondition['operator'] })
                          }
                          className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold"
                        >
                          {ops.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>

                        {fMeta?.dataType === 'boolean' ? (
                          <select
                            value={flt.value || 'true'}
                            onChange={(e) => updateFilter(idx, { value: e.target.value })}
                            className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold"
                          >
                            <option value="true">होय (Yes)</option>
                            <option value="false">नाही (No)</option>
                          </select>
                        ) : fMeta?.filterOptions && fMeta.filterOptions.length > 0 && flt.operator !== 'contains' ? (
                          <select
                            value={flt.value || ''}
                            onChange={(e) => updateFilter(idx, { value: e.target.value })}
                            className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold flex-1 min-w-[110px]"
                          >
                            <option value="">-- निवडा --</option>
                            {fMeta.filterOptions.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : fMeta?.dataType === 'date' ? (
                          <CbsDateInput
                            value={flt.value || ''}
                            onChange={(e) => updateFilter(idx, { value: e.target.value })}
                            className="border border-slate-300 rounded px-2 py-1 text-xs bg-white h-[28px]"
                          />
                        ) : (
                          <input
                            type={fMeta?.dataType === 'currency' || fMeta?.dataType === 'number' ? 'number' : 'text'}
                            value={flt.value || ''}
                            onChange={(e) => updateFilter(idx, { value: e.target.value })}
                            placeholder="किंमत लिहा..."
                            className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold flex-1 min-w-[110px]"
                          />
                        )}

                        {flt.operator === 'between' &&
                          (fMeta?.dataType === 'date' ? (
                            <CbsDateInput
                              value={flt.valueTo || ''}
                              onChange={(e) => updateFilter(idx, { valueTo: e.target.value })}
                              className="border border-slate-300 rounded px-2 py-1 text-xs bg-white h-[28px]"
                            />
                          ) : (
                            <input
                              type="number"
                              value={flt.valueTo || ''}
                              onChange={(e) => updateFilter(idx, { valueTo: e.target.value })}
                              placeholder="पर्यंत..."
                              className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold w-24"
                            />
                          ))}

                        <button
                          type="button"
                          onClick={() => removeFilter(idx)}
                          className="p-1 rounded text-rose-600 hover:bg-rose-100 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 2C: Live Data Preview Table */}
              <div className="cbs-card bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-3 py-2 bg-gradient-to-r from-[#FDF2EE] to-[#FEF3E2] border-b border-amber-200/70 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-[#5A1A14]">
                    लाईव्ह प्रीव्ह्यू (पहिले २५ रेकॉर्ड्स)
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-bold text-slate-600">
                    {previewData && (
                      <span>
                        एकूण नोंदी: <strong className="text-[#5A1A14]">{toMarathiNum(previewData.totalRowCount, definition.marathiDigits)}</strong>
                        {previewData.isTruncated && ` • प्रीव्ह्यू: ${toMarathiNum(previewData.returnedRowCount, definition.marathiDigits)}`}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={runPreview}
                      disabled={isPreviewLoading}
                      className="px-2 py-0.5 rounded bg-white border border-amber-300 text-[#7C2418] hover:bg-amber-50 cursor-pointer flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 ${isPreviewLoading ? 'animate-spin' : ''}`} />
                      <span>रीफ्रेश</span>
                    </button>
                  </div>
                </div>

                <div className="overflow-auto max-h-[380px]">
                  {isPreviewLoading && !previewData ? (
                    <div className="p-8 text-center text-xs font-bold text-slate-500">डेटा लोड होत आहे...</div>
                  ) : !previewData || previewData.columns.length === 0 ? (
                    <div className="p-8 text-center text-xs font-semibold text-slate-500">
                      कॉलम्स जोडल्यानंतर येथे लाईव्ह डेटा प्रीव्ह्यू दिसेल.
                    </div>
                  ) : (
                    <table className="cbs-list-table w-full text-[11px] border-collapse">
                      <thead className="sticky top-0 z-10">
                        <tr className="bg-[#5A1A14] text-white font-bold">
                          {definition.showRowNumbers && <th className="py-2 px-2 text-center w-10">अ.क्र.</th>}
                          {previewData.columns.map((c) => (
                            <th
                              key={c.fieldKey}
                              className={`py-2 px-2.5 whitespace-nowrap ${
                                c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left'
                              }`}
                            >
                              {c.labelMr}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {previewData.returnedRowCount === 0 ? (
                          <tr>
                            <td
                              colSpan={previewData.columns.length + (definition.showRowNumbers ? 1 : 0)}
                              className="py-8 text-center text-slate-500 font-semibold"
                            >
                              निवडलेल्या निकषांनुसार कोणतीही नोंद आढळली नाही.
                            </td>
                          </tr>
                        ) : previewData.groups.length > 0 ? (
                          (() => {
                            let sr = 1;
                            return previewData.groups.map((grp) => (
                              <React.Fragment key={grp.groupValue}>
                                <tr className="bg-amber-100/80 border-y border-amber-300 font-extrabold text-[#5A1A14]">
                                  <td
                                    colSpan={previewData.columns.length + (definition.showRowNumbers ? 1 : 0)}
                                    className="py-1.5 px-2.5"
                                  >
                                    {previewData.groupByLabelMr}: {grp.groupValue} ({toMarathiNum(grp.rowCount, definition.marathiDigits)} नोंदी)
                                  </td>
                                </tr>
                                {grp.rows.map((r, rIdx) => (
                                  <tr key={`${grp.groupValue}-${rIdx}`} className="border-b border-slate-100 even:bg-slate-50/60">
                                    {definition.showRowNumbers && (
                                      <td className="py-1.5 px-2 text-center text-slate-500">{toMarathiNum(sr++, definition.marathiDigits)}</td>
                                    )}
                                    {previewData.columns.map((c) => (
                                      <td
                                        key={c.fieldKey}
                                        className={`py-1.5 px-2.5 whitespace-nowrap ${
                                          c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left'
                                        }`}
                                      >
                                        {formatPreviewCell(r[c.fieldKey], c.dataType, definition.marathiDigits)}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                                {Object.keys(grp.subtotals || {}).length > 0 && (
                                  <tr className="bg-slate-100 font-bold border-b border-slate-300">
                                    {definition.showRowNumbers && <td className="py-1 px-2" />}
                                    {previewData.columns.map((c, idx) => (
                                      <td
                                        key={c.fieldKey}
                                        className={`py-1 px-2.5 ${c.align === 'right' ? 'text-right' : 'text-left'}`}
                                      >
                                        {idx === 0 && !c.showTotal
                                          ? 'उपबेरीज:'
                                          : c.showTotal && grp.subtotals[c.fieldKey] !== undefined
                                          ? formatPreviewCell(grp.subtotals[c.fieldKey], c.dataType, definition.marathiDigits)
                                          : ''}
                                      </td>
                                    ))}
                                  </tr>
                                )}
                              </React.Fragment>
                            ));
                          })()
                        ) : (
                          previewData.rows.map((r, idx) => (
                            <tr key={idx} className="border-b border-slate-100 even:bg-slate-50/60 hover:bg-amber-50/50">
                              {definition.showRowNumbers && (
                                <td className="py-1.5 px-2 text-center text-slate-500">
                                  {toMarathiNum(idx + 1, definition.marathiDigits)}
                                </td>
                              )}
                              {previewData.columns.map((c) => (
                                <td
                                  key={c.fieldKey}
                                  className={`py-1.5 px-2.5 whitespace-nowrap ${
                                    c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left'
                                  }`}
                                >
                                  {formatPreviewCell(r[c.fieldKey], c.dataType, definition.marathiDigits)}
                                </td>
                              ))}
                            </tr>
                          ))
                        )}
                      </tbody>
                      {definition.showGrandTotal && Object.keys(previewData.grandTotals || {}).length > 0 && previewData.returnedRowCount > 0 && (
                        <tfoot>
                          <tr className="bg-amber-50 border-t-2 border-amber-300 font-black text-[#5A1A14]">
                            {definition.showRowNumbers && <td className="py-2 px-2" />}
                            {previewData.columns.map((c, idx) => (
                              <td
                                key={c.fieldKey}
                                className={`py-2 px-2.5 whitespace-nowrap ${c.align === 'right' ? 'text-right' : 'text-left'}`}
                              >
                                {idx === 0 && !c.showTotal
                                  ? 'एकूण:'
                                  : c.showTotal && previewData.grandTotals[c.fieldKey] !== undefined
                                  ? formatPreviewCell(previewData.grandTotals[c.fieldKey], c.dataType, definition.marathiDigits)
                                  : ''}
                              </td>
                            ))}
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  )}
                </div>
              </div>
            </div>

            {/* ZONE 3: RIGHT SETTINGS, SAVE & SAVED TEMPLATES */}
            <div className="xl:col-span-3 space-y-3">
              {/* Settings & Save Card */}
              <div className="cbs-card bg-white rounded-xl border border-amber-200/80 shadow-sm p-3 space-y-2.5">
                <div className="text-xs font-extrabold text-[#5A1A14] flex items-center gap-1.5 pb-1.5 border-b border-amber-100">
                  <Settings2 className="w-4 h-4 text-[#7C2418]" />
                  <span>३. रिपोर्ट सेटिंग्ज व सेव्ह</span>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">रिपोर्टचे नाव (मराठी) *</label>
                  <input
                    type="text"
                    value={reportNameMr}
                    onChange={(e) => setReportNameMr(e.target.value)}
                    placeholder="उदा. मोबाईल क्र. सह थकीत कर्ज यादी"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#7C2418]/20 focus:border-[#7C2418]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">उपशीर्षक (पर्यायी)</label>
                  <input
                    type="text"
                    value={reportSubtitle}
                    onChange={(e) => setReportSubtitle(e.target.value)}
                    placeholder="उदा. मासिक आढावा बैठक अहवाल"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#7C2418]/20 focus:border-[#7C2418]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">शाखा (Branch)</label>
                  {isHo ? (
                    <select
                      value={selectedBranchId ?? ''}
                      onChange={(e) => setSelectedBranchId(e.target.value ? Number(e.target.value) : null)}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                    >
                      <option value="">सर्व शाखा (एकत्रित)</option>
                      {branches.map((b) => (
                        <option key={b.branchID} value={b.branchID}>
                          {b.branchName}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700">
                      {user?.branchName || 'लॉक केलेली शाखा'}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">कागद आकार</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { v: 'a4-portrait', l: 'A4 उभा' },
                        { v: 'a4-landscape', l: 'A4 आडवा' },
                        { v: 'legal-landscape', l: 'Legal' }
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.v}
                        type="button"
                        onClick={() => setDefinition((prev) => ({ ...prev, paperSize: p.v }))}
                        className={`py-1 rounded border text-[11px] font-bold cursor-pointer ${
                          definition.paperSize === p.v
                            ? 'bg-[#7C2418] text-white border-[#5A1A14]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {p.l}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">स्वाक्षरी</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { v: '3-tier', l: '३-स्तरीय' },
                        { v: '4-tier', l: '४-स्तरीय' },
                        { v: 'none', l: 'नाही' }
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.v}
                        type="button"
                        onClick={() => setDefinition((prev) => ({ ...prev, signatureTier: s.v }))}
                        className={`py-1 rounded border text-[11px] font-bold cursor-pointer ${
                          definition.signatureTier === s.v
                            ? 'bg-[#7C2418] text-white border-[#5A1A14]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {s.l}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 pt-1 text-xs">
                  <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={definition.marathiDigits}
                      onChange={(e) => setDefinition((prev) => ({ ...prev, marathiDigits: e.target.checked }))}
                      className="accent-[#7C2418]"
                    />
                    <span>मराठी अंक (१२३)</span>
                  </label>
                  <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={definition.showRowNumbers}
                      onChange={(e) => setDefinition((prev) => ({ ...prev, showRowNumbers: e.target.checked }))}
                      className="accent-[#7C2418]"
                    />
                    <span>अ.क्र. कॉलम दाखवा</span>
                  </label>
                  <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={definition.showGrandTotal}
                      onChange={(e) => setDefinition((prev) => ({ ...prev, showGrandTotal: e.target.checked }))}
                      className="accent-[#7C2418]"
                    />
                    <span>एकूण बेरीज (Grand Total)</span>
                  </label>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">दृश्यमानता (Sharing)</label>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => setVisibility('Shared')}
                      className={`py-1 rounded border text-[11px] font-bold cursor-pointer ${
                        visibility === 'Shared'
                          ? 'bg-emerald-700 text-white border-emerald-800'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      सर्वांसाठी
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibility('Private')}
                      className={`py-1 rounded border text-[11px] font-bold cursor-pointer ${
                        visibility === 'Private'
                          ? 'bg-slate-800 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      फक्त माझ्यासाठी
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => handleSaveTemplate(false)}
                    disabled={isSaving}
                    className="w-full py-2 rounded-lg bg-[#7C2418] hover:bg-[#5A1A14] disabled:opacity-60 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{editingTemplateId ? 'बदल अपडेट करा' : 'टेम्पलेट सेव्ह करा'}</span>
                  </button>
                  {editingTemplateId && (
                    <button
                      type="button"
                      onClick={() => handleSaveTemplate(true)}
                      disabled={isSaving}
                      className="w-full py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#7C2418] text-xs font-bold cursor-pointer"
                    >
                      नवीन नावाने सेव्ह (Save As)
                    </button>
                  )}
                </div>
              </div>

              {/* Saved Templates Card */}
              <div className="cbs-card bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-[#5A1A14] flex items-center gap-1.5">
                    <FolderOpen className="w-4 h-4 text-[#7C2418]" />
                    <span>सेव्ह रिपोर्ट्स ({filteredTemplates.length})</span>
                  </div>
                  <div className="inline-flex bg-white border border-slate-200 rounded overflow-hidden text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setTemplateFilterMode('module')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        templateFilterMode === 'module' ? 'bg-[#7C2418] text-white' : 'text-slate-600'
                      }`}
                    >
                      हे मॉड्यूल
                    </button>
                    <button
                      type="button"
                      onClick={() => setTemplateFilterMode('all')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        templateFilterMode === 'all' ? 'bg-[#7C2418] text-white' : 'text-slate-600'
                      }`}
                    >
                      सर्व
                    </button>
                  </div>
                </div>

                <div className="p-2 space-y-1.5 max-h-[260px] overflow-y-auto custom-scrollbar">
                  {filteredTemplates.length === 0 ? (
                    <div className="py-5 text-center text-[11px] font-semibold text-slate-400">
                      अजून एकही सेव्ह रिपोर्ट नाही.
                    </div>
                  ) : (
                    filteredTemplates.map((tpl) => {
                      const isActive = editingTemplateId === tpl.templateID;
                      return (
                        <div
                          key={tpl.templateID}
                          className={`p-2 rounded-lg border text-xs transition-colors ${
                            isActive ? 'bg-amber-50 border-[#7C2418]' : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => hydrateFromTemplate(tpl)}
                              className="text-left flex-1 min-w-0 cursor-pointer"
                            >
                              <div className="font-extrabold text-slate-800 truncate">{tpl.reportNameMr}</div>
                              <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px] font-semibold text-slate-500">
                                <span className="px-1.5 py-0.2 rounded bg-amber-100 text-[#7C2418]">
                                  {tpl.moduleLabelMr}
                                </span>
                                {tpl.isSystemStarter && (
                                  <span className="px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 font-bold">
                                    स्टार्टर
                                  </span>
                                )}
                                <span>{tpl.visibility === 'Private' ? 'खाजगी' : 'शेअर'}</span>
                              </div>
                            </button>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {onOpenRunner && (
                                <button
                                  type="button"
                                  onClick={() => onOpenRunner(tpl.templateID)}
                                  className="p-1 rounded hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                                  title="रिपोर्ट चालवा"
                                >
                                  <Play className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleCloneTemplate(tpl)}
                                className="p-1 rounded hover:bg-sky-100 text-sky-700 cursor-pointer"
                                title="प्रत करा (Clone)"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              {tpl.canEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTemplate(tpl)}
                                  className="p-1 rounded hover:bg-rose-100 text-rose-600 cursor-pointer"
                                  title="काढा"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
