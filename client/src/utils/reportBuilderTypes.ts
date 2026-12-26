export interface ReportFieldMetadata {
  key: string;
  labelMr: string;
  labelEn: string;
  categoryMr: string;
  dataType: 'text' | 'number' | 'currency' | 'date' | 'status' | 'boolean';
  defaultAlign: 'left' | 'right' | 'center';
  allowSum: boolean;
  allowGroupBy: boolean;
  allowFilter: boolean;
  allowSort: boolean;
  defaultSelected: boolean;
  filterOptions?: string[] | null;
}

export interface ReportModuleMetadata {
  moduleKey: string;
  labelMr: string;
  labelEn: string;
  descriptionMr: string;
  category: 'Master' | 'Account' | 'Transaction';
  defaultDateFieldKey?: string | null;
  defaultSortFieldKey: string;
  defaultSortDirection: 'asc' | 'desc';
  fields: ReportFieldMetadata[];
}

export interface ReportColumnConfig {
  fieldKey: string;
  customLabelMr?: string | null;
  align?: 'left' | 'right' | 'center';
  showTotal: boolean;
  widthWeight?: number | null;
}

export interface ReportFilterCondition {
  fieldKey: string;
  operator: 'eq' | 'neq' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'in';
  value?: string | null;
  valueTo?: string | null;
  values?: string[] | null;
}

export interface ReportDefinitionDto {
  moduleKey: string;
  columns: ReportColumnConfig[];
  filters: ReportFilterCondition[];
  groupByFieldKey?: string | null;
  sortByFieldKey?: string | null;
  sortDirection: 'asc' | 'desc';
  paperSize: 'a4-portrait' | 'a4-landscape' | 'legal-landscape';
  signatureTier: '3-tier' | '4-tier' | 'none';
  marathiDigits: boolean;
  showRowNumbers: boolean;
  showGrandTotal: boolean;
  dateFrom?: string | null;
  dateTo?: string | null;
  dateFieldKey?: string | null;
}

export interface ReportExecuteRequestDto {
  moduleKey: string;
  branchID?: number | null;
  isPreview: boolean;
  previewLimit?: number;
  definition: ReportDefinitionDto;
}

export interface ReportExecuteColumnDto {
  fieldKey: string;
  labelMr: string;
  dataType: 'text' | 'number' | 'currency' | 'date' | 'status' | 'boolean';
  align: 'left' | 'right' | 'center';
  showTotal: boolean;
}

export interface ReportGroupSummaryDto {
  groupValue: string;
  rowCount: number;
  rows: Record<string, unknown>[];
  subtotals: Record<string, number>;
}

export interface ReportExecuteResponseDto {
  moduleKey: string;
  moduleLabelMr: string;
  executedAt: string;
  totalRowCount: number;
  returnedRowCount: number;
  isTruncated: boolean;
  columns: ReportExecuteColumnDto[];
  groupByFieldKey?: string | null;
  groupByLabelMr?: string | null;
  rows: Record<string, unknown>[];
  groups: ReportGroupSummaryDto[];
  grandTotals: Record<string, number>;
}

export interface SaveReportTemplateRequestDto {
  reportNameMr: string;
  reportSubtitle?: string | null;
  moduleKey: string;
  visibility: 'Shared' | 'Private';
  branchID?: number | null;
  definition: ReportDefinitionDto;
}

export interface CustomReportTemplateDto {
  templateID: number;
  reportNameMr: string;
  reportSubtitle?: string | null;
  moduleKey: string;
  moduleLabelMr: string;
  visibility: 'Shared' | 'Private';
  branchID?: number | null;
  createdByUserID: number;
  createdByName?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  isSystemStarter: boolean;
  canEdit: boolean;
  definition: ReportDefinitionDto;
}

export interface ReportExportPdfRequestDto {
  reportTitleMr?: string;
  reportSubtitle?: string | null;
  moduleKey: string;
  branchID?: number | null;
  periodText?: string | null;
  definition: ReportDefinitionDto;
}
