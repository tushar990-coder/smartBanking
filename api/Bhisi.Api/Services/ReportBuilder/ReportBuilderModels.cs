using System;
using System.Collections.Generic;

namespace Bhisi.Api.Services.ReportBuilder
{
    public class ReportModuleMetadata
    {
        public string ModuleKey { get; set; } = string.Empty;
        public string LabelMr { get; set; } = string.Empty;
        public string LabelEn { get; set; } = string.Empty;
        public string DescriptionMr { get; set; } = string.Empty;
        public string Category { get; set; } = "Account"; // Master | Account | Transaction
        public string? DefaultDateFieldKey { get; set; }
        public string DefaultSortFieldKey { get; set; } = string.Empty;
        public string DefaultSortDirection { get; set; } = "asc"; // asc | desc
        public List<ReportFieldMetadata> Fields { get; set; } = new();
    }

    public class ReportFieldMetadata
    {
        public string Key { get; set; } = string.Empty;
        public string LabelMr { get; set; } = string.Empty;
        public string LabelEn { get; set; } = string.Empty;
        public string CategoryMr { get; set; } = string.Empty;
        public string DataType { get; set; } = "text"; // text | number | currency | date | status | boolean
        public string DefaultAlign { get; set; } = "left"; // left | right | center
        public bool AllowSum { get; set; } = false;
        public bool AllowGroupBy { get; set; } = false;
        public bool AllowFilter { get; set; } = true;
        public bool AllowSort { get; set; } = true;
        public bool DefaultSelected { get; set; } = false;
        public List<string>? FilterOptions { get; set; }
    }

    public class ReportColumnConfig
    {
        public string FieldKey { get; set; } = string.Empty;
        public string? CustomLabelMr { get; set; }
        public string? Align { get; set; } // left | right | center
        public bool ShowTotal { get; set; } = false;
        public decimal? WidthWeight { get; set; }
    }

    public class ReportFilterCondition
    {
        public string FieldKey { get; set; } = string.Empty;
        public string Operator { get; set; } = "eq"; // eq | neq | contains | gt | gte | lt | lte | between | in
        public string? Value { get; set; }
        public string? ValueTo { get; set; }
        public List<string>? Values { get; set; }
    }

    public class ReportDefinitionDto
    {
        public string ModuleKey { get; set; } = string.Empty;
        public List<ReportColumnConfig> Columns { get; set; } = new();
        public List<ReportFilterCondition> Filters { get; set; } = new();
        public string? GroupByFieldKey { get; set; }
        public string? SortByFieldKey { get; set; }
        public string SortDirection { get; set; } = "asc"; // asc | desc
        public string PaperSize { get; set; } = "a4-landscape"; // a4-portrait | a4-landscape | legal-landscape
        public string SignatureTier { get; set; } = "3-tier"; // 3-tier | 4-tier | none
        public bool MarathiDigits { get; set; } = true;
        public bool ShowRowNumbers { get; set; } = true;
        public bool ShowGrandTotal { get; set; } = true;
        public string? DateFrom { get; set; }
        public string? DateTo { get; set; }
        public string? DateFieldKey { get; set; }
    }

    public class ReportExecuteRequestDto
    {
        public string ModuleKey { get; set; } = string.Empty;
        public int? BranchID { get; set; }
        public bool IsPreview { get; set; } = false;
        public int PreviewLimit { get; set; } = 25;
        public ReportDefinitionDto Definition { get; set; } = new();
    }

    public class ReportExecuteColumnDto
    {
        public string FieldKey { get; set; } = string.Empty;
        public string LabelMr { get; set; } = string.Empty;
        public string DataType { get; set; } = "text";
        public string Align { get; set; } = "left";
        public bool ShowTotal { get; set; } = false;
    }

    public class ReportGroupSummaryDto
    {
        public string GroupValue { get; set; } = string.Empty;
        public int RowCount { get; set; }
        public List<Dictionary<string, object?>> Rows { get; set; } = new();
        public Dictionary<string, decimal> Subtotals { get; set; } = new();
    }

    public class ReportExecuteResponseDto
    {
        public string ModuleKey { get; set; } = string.Empty;
        public string ModuleLabelMr { get; set; } = string.Empty;
        public DateTime ExecutedAt { get; set; } = DateTime.UtcNow;
        public int TotalRowCount { get; set; }
        public int ReturnedRowCount { get; set; }
        public bool IsTruncated { get; set; }
        public List<ReportExecuteColumnDto> Columns { get; set; } = new();
        public string? GroupByFieldKey { get; set; }
        public string? GroupByLabelMr { get; set; }
        public List<Dictionary<string, object?>> Rows { get; set; } = new();
        public List<ReportGroupSummaryDto> Groups { get; set; } = new();
        public Dictionary<string, decimal> GrandTotals { get; set; } = new();
    }

    public class SaveReportTemplateRequestDto
    {
        public string ReportNameMr { get; set; } = string.Empty;
        public string? ReportSubtitle { get; set; }
        public string ModuleKey { get; set; } = string.Empty;
        public string Visibility { get; set; } = "Shared"; // Shared | Private
        public int? BranchID { get; set; }
        public ReportDefinitionDto Definition { get; set; } = new();
    }

    public class CustomReportTemplateDto
    {
        public int TemplateID { get; set; }
        public string ReportNameMr { get; set; } = string.Empty;
        public string? ReportSubtitle { get; set; }
        public string ModuleKey { get; set; } = string.Empty;
        public string ModuleLabelMr { get; set; } = string.Empty;
        public string Visibility { get; set; } = "Shared";
        public int? BranchID { get; set; }
        public int CreatedByUserID { get; set; }
        public string? CreatedByName { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? UpdatedAt { get; set; }
        public bool IsSystemStarter { get; set; }
        public bool CanEdit { get; set; }
        public ReportDefinitionDto Definition { get; set; } = new();
    }

    public class ReportExportPdfRequestDto
    {
        public string? ReportTitleMr { get; set; }
        public string? ReportSubtitle { get; set; }
        public string ModuleKey { get; set; } = string.Empty;
        public int? BranchID { get; set; }
        public string? PeriodText { get; set; }
        public ReportDefinitionDto Definition { get; set; } = new();
    }
}
