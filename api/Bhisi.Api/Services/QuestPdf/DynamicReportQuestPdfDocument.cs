using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Bhisi.Api.Services.ReportBuilder;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    /// <summary>
    /// Universal QuestPDF document renderer for the Drag &amp; Drop Custom Report Builder.
    /// Dynamically adapts fonts, column weights, grouping/subtotals, grand totals, Marathi digits,
    /// paper size (A4 Portrait / A4 Landscape / Legal Landscape), and signature tiers.
    /// </summary>
    public class DynamicReportQuestPdfDocument : IDocument
    {
        private readonly ReportExecuteResponseDto _data;
        private readonly ReportDefinitionDto _definition;
        private readonly string _reportTitleMr;
        private readonly string? _reportSubtitle;
        private readonly string _branchName;
        private readonly string _periodText;
        private readonly string _sansthaName;
        private readonly string _sansthaAddress;
        private readonly string _regNo;
        private readonly string _regDate;

        public DynamicReportQuestPdfDocument(
            ReportExecuteResponseDto data,
            ReportDefinitionDto definition,
            string reportTitleMr,
            string? reportSubtitle,
            string branchName,
            string periodText,
            string sansthaName,
            string sansthaAddress,
            string regNo,
            string regDate)
        {
            _data = data;
            _definition = definition;
            _reportTitleMr = string.IsNullOrWhiteSpace(reportTitleMr) ? data.ModuleLabelMr : reportTitleMr.Trim();
            _reportSubtitle = reportSubtitle;
            _branchName = string.IsNullOrWhiteSpace(branchName) ? "मुख्य शाखा" : branchName.Trim();
            _periodText = string.IsNullOrWhiteSpace(periodText) ? "-" : periodText.Trim();
            _sansthaName = string.IsNullOrWhiteSpace(sansthaName) ? "सहकारी पतसंस्था मर्या." : sansthaName.Trim();
            _sansthaAddress = sansthaAddress ?? string.Empty;
            _regNo = regNo ?? "-";
            _regDate = regDate ?? "-";
        }

        public DocumentMetadata GetMetadata()
        {
            return new DocumentMetadata
            {
                Title = _reportTitleMr,
                Author = _sansthaName,
                Subject = _reportSubtitle ?? _data.ModuleLabelMr
            };
        }

        public void Compose(IDocumentContainer container)
        {
            QuestPdfFontHelper.EnsureInitialized();

            bool marathi = _definition.MarathiDigits;
            bool showSr = _definition.ShowRowNumbers;
            bool showGrandTotal = _definition.ShowGrandTotal && _data.GrandTotals.Count > 0;

            PageSize pageSize = (_definition.PaperSize ?? "a4-landscape").Trim().ToLowerInvariant() switch
            {
                "a4-portrait" => PageSizes.A4.Portrait(),
                "legal-landscape" => PageSizes.Legal.Landscape(),
                _ => PageSizes.A4.Landscape()
            };

            int totalCols = _data.Columns.Count + (showSr ? 1 : 0);
            float bodyFontSize = totalCols <= 6 ? 8.8f : totalCols <= 9 ? 8.0f : totalCols <= 12 ? 7.2f : 6.4f;
            float headerFontSize = bodyFontSize + 0.3f;
            float padH = totalCols <= 9 ? 3.5f : 2.2f;
            float padV = totalCols <= 9 ? 2.4f : 1.8f;

            string printDateDisplay = marathi
                ? CbsQuestPdfComponents.ToMarathiDigits(DateTime.Now.ToString("dd/MM/yyyy"))
                : DateTime.Now.ToString("dd/MM/yyyy");

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(16);
                page.MarginVertical(14);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bodyFontSize).FontColor(CbsQuestPdfComponents.TextPrimary));

                // Executive Letterhead Header
                page.Header().PaddingBottom(4).Element(h =>
                {
                    CbsQuestPdfComponents.ComposeExecutiveHeader(
                        h,
                        _sansthaName,
                        _sansthaAddress,
                        _regNo,
                        _regDate,
                        _branchName,
                        _reportTitleMr,
                        "मॉड्यूल",
                        _data.ModuleLabelMr,
                        "कालावधी",
                        marathi ? CbsQuestPdfComponents.ToMarathiDigits(_periodText) : _periodText);
                });

                // Main Table + Closing Banner + Signatures
                page.Content().PaddingTop(4).Column(col =>
                {
                    if (!string.IsNullOrWhiteSpace(_reportSubtitle))
                    {
                        col.Item().PaddingBottom(3).AlignCenter()
                            .Text(QuestPdfFontHelper.SanitizePdfText(_reportSubtitle))
                            .FontSize(bodyFontSize + 0.2f).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted);
                    }

                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            if (showSr) cols.ConstantColumn(28);
                            foreach (var c in _data.Columns)
                            {
                                cols.RelativeColumn(GetColumnWeight(c));
                            }
                        });

                        // Repeating Table Header
                        table.Header(header =>
                        {
                            int idx = 0;
                            if (showSr)
                            {
                                float srRightW = _data.Columns.Count > 0 ? 0.45f : 0f;
                                CbsQuestPdfComponents.StyledCell(
                                    header.Cell(),
                                    0f, CbsQuestPdfComponents.ColDividerColor,
                                    1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                    cell => cell.AlignCenter().Text("अ.क्र.").Bold().FontSize(headerFontSize).FontColor(CbsQuestPdfComponents.TextDark),
                                    bg: CbsQuestPdfComponents.SuperHeaderBg,
                                    padH: padH, padV: padV + 1f,
                                    rightWidth: srRightW, rightColor: CbsQuestPdfComponents.ColDividerColor);
                                idx++;
                            }

                            for (int ci = 0; ci < _data.Columns.Count; ci++)
                            {
                                var c = _data.Columns[ci];
                                float leftW = idx == 0 ? 0f : 0.45f;
                                float rightW = ci == _data.Columns.Count - 1 ? 0f : 0.45f;
                                string align = c.Align;
                                CbsQuestPdfComponents.StyledCell(
                                    header.Cell(),
                                    leftW, CbsQuestPdfComponents.ColDividerColor,
                                    1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                    cell => ApplyAlignment(cell, align)
                                        .Text(QuestPdfFontHelper.SanitizePdfText(c.LabelMr))
                                        .Bold().FontSize(headerFontSize).FontColor(CbsQuestPdfComponents.TextDark),
                                    bg: CbsQuestPdfComponents.SuperHeaderBg,
                                    padH: padH, padV: padV + 1f,
                                    rightWidth: rightW, rightColor: CbsQuestPdfComponents.ColDividerColor);
                                idx++;
                            }
                        });

                        // Empty State
                        if (_data.ReturnedRowCount == 0)
                        {
                            table.Cell().ColumnSpan((uint)Math.Max(1, totalCols))
                                .Padding(18).AlignCenter()
                                .Text("निवडलेल्या निकषांनुसार कोणतीही नोंद आढळली नाही.")
                                .SemiBold().FontSize(bodyFontSize + 1f).FontColor(CbsQuestPdfComponents.TextMuted);
                        }
                        else if (_data.Groups.Count > 0)
                        {
                            // Grouped Mode with Group Banners & Subtotals
                            int runningSr = 1;
                            foreach (var group in _data.Groups)
                            {
                                string countText = marathi
                                    ? CbsQuestPdfComponents.ToMarathiDigits(group.RowCount.ToString())
                                    : group.RowCount.ToString();
                                string groupTitle = $"{_data.GroupByLabelMr ?? "गट"} : {QuestPdfFontHelper.SanitizePdfText(group.GroupValue)}   ({countText} नोंदी)";

                                table.Cell().ColumnSpan((uint)Math.Max(1, totalCols)).Layers(layers =>
                                {
                                    layers.PrimaryLayer()
                                        .Background(CbsQuestPdfComponents.GroupBg)
                                        .PaddingHorizontal(6).PaddingVertical(2.8f)
                                        .Text(groupTitle).Bold().FontSize(bodyFontSize + 0.3f).FontColor(CbsQuestPdfComponents.SlateDark);
                                    layers.Layer().BorderTop(0.8f).BorderColor(CbsQuestPdfComponents.GroupTopBorderColor);
                                    layers.Layer().BorderBottom(0.6f).BorderColor(CbsQuestPdfComponents.GroupBottomBorderColor);
                                });

                                int rowIdxInGroup = 0;
                                foreach (var row in group.Rows)
                                {
                                    string rowBg = rowIdxInGroup % 2 == 1 ? "#F8FAFC" : "#FFFFFF";
                                    RenderDataRow(table, row, runningSr++, rowBg, showSr, marathi, bodyFontSize, padH, padV);
                                    rowIdxInGroup++;
                                }

                                if (group.Subtotals.Count > 0)
                                {
                                    RenderSummaryRow(table, "उपबेरीज (Subtotal)", group.Subtotals, CbsQuestPdfComponents.TotalSubBg, 0.7f, 0.8f, showSr, marathi, bodyFontSize, padH, padV);
                                }
                            }
                        }
                        else
                        {
                            // Flat Mode
                            int sr = 1;
                            foreach (var row in _data.Rows)
                            {
                                string rowBg = (sr - 1) % 2 == 1 ? "#F8FAFC" : "#FFFFFF";
                                RenderDataRow(table, row, sr++, rowBg, showSr, marathi, bodyFontSize, padH, padV);
                            }
                        }

                        // Grand Total Row
                        if (_data.ReturnedRowCount > 0 && showGrandTotal)
                        {
                            RenderSummaryRow(table, "एकूण (Grand Total)", _data.GrandTotals, CbsQuestPdfComponents.TotalGrandBg, 1.1f, 0f, showSr, marathi, bodyFontSize + 0.2f, padH, padV + 0.6f);
                        }
                    });

                    // Closing Banner & Signatures
                    col.Item().PaddingTop(8).ShowEntire().Column(footerBlock =>
                    {
                        string totalCountStr = marathi
                            ? CbsQuestPdfComponents.ToMarathiDigits(_data.TotalRowCount.ToString("N0", CbsQuestPdfComponents.IndianCulture))
                            : _data.TotalRowCount.ToString("N0", CbsQuestPdfComponents.IndianCulture);
                        string bannerText = _data.IsTruncated
                            ? $"एकूण नोंदी : {totalCountStr} (सुरक्षित मर्यादेमुळे पहिल्या {_data.ReturnedRowCount} नोंदी दर्शविल्या आहेत)"
                            : $"एकूण नोंदी : {totalCountStr}";

                        CbsQuestPdfComponents.ComposeClosingBanner(footerBlock.Item(), bannerText, showTally: false);

                        if (!string.Equals(_definition.SignatureTier, "none", StringComparison.OrdinalIgnoreCase))
                        {
                            CbsQuestPdfComponents.ComposeSignatureBlock(footerBlock.Item(), _definition.SignatureTier ?? "3-tier");
                        }
                    });
                });

                // Standard Footer with Native Page X / Y
                page.Footer().Element(f =>
                {
                    CbsQuestPdfComponents.ComposeStandardFooter(
                        f,
                        $"कस्टम अहवाल (Smart Banking) • प्रिंट दिनांक: {printDateDisplay}");
                });
            });
        }

        private void RenderDataRow(
            TableDescriptor table,
            Dictionary<string, object?> row,
            int srNo,
            string bg,
            bool showSr,
            bool marathi,
            float fontSize,
            float padH,
            float padV)
        {
            int idx = 0;
            if (showSr)
            {
                float srRightW = _data.Columns.Count > 0 ? 0.45f : 0f;
                string srText = marathi ? CbsQuestPdfComponents.ToMarathiDigits(srNo.ToString()) : srNo.ToString();
                CbsQuestPdfComponents.StyledCell(
                    table.Cell(),
                    0f, CbsQuestPdfComponents.ColDividerColor,
                    0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                    cell => cell.AlignCenter().Text(srText).Style(QuestPdfFontHelper.NumericStyle(fontSize).FontColor(CbsQuestPdfComponents.TextMuted)),
                    topWidth: 0.30f, topColor: CbsQuestPdfComponents.DetailHairlineColor,
                    bg: bg, padH: padH, padV: padV,
                    rightWidth: srRightW, rightColor: CbsQuestPdfComponents.ColDividerColor);
                idx++;
            }

            for (int ci = 0; ci < _data.Columns.Count; ci++)
            {
                var col = _data.Columns[ci];
                float leftW = idx == 0 ? 0f : 0.45f;
                float rightW = ci == _data.Columns.Count - 1 ? 0f : 0.45f;
                row.TryGetValue(col.FieldKey, out var rawVal);
                string formatted = FormatCellValue(rawVal, col.DataType, marathi);
                bool isNumeric = col.DataType is "currency" or "number" or "date";

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(),
                    leftW, CbsQuestPdfComponents.ColDividerColor,
                    0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                    cell =>
                    {
                        var aligned = ApplyAlignment(cell, col.Align);
                        if (isNumeric)
                        {
                            aligned.Text(formatted).Style(QuestPdfFontHelper.NumericStyle(fontSize).FontColor(CbsQuestPdfComponents.TextPrimary));
                        }
                        else
                        {
                            aligned.Text(formatted).FontSize(fontSize).FontColor(CbsQuestPdfComponents.TextPrimary);
                        }
                    },
                    topWidth: 0.30f, topColor: CbsQuestPdfComponents.DetailHairlineColor,
                    bg: bg, padH: padH, padV: padV,
                    rightWidth: rightW, rightColor: CbsQuestPdfComponents.ColDividerColor);
                idx++;
            }
        }

        private void RenderSummaryRow(
            TableDescriptor table,
            string label,
            Dictionary<string, decimal> totals,
            string bg,
            float topW,
            float bottomW,
            bool showSr,
            bool marathi,
            float fontSize,
            float padH,
            float padV)
        {
            int labelSpan = 0;
            if (showSr) labelSpan++;

            int firstSumIdx = _data.Columns.FindIndex(c => c.ShowTotal);
            if (firstSumIdx < 0)
            {
                return;
            }

            labelSpan += firstSumIdx;

            if (labelSpan > 0)
            {
                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan((uint)labelSpan),
                    0f, CbsQuestPdfComponents.ColDividerColor,
                    bottomW, CbsQuestPdfComponents.GroupBottomBorderColor,
                    cell => cell.AlignRight().Text(label).Bold().FontSize(fontSize).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: topW, topColor: CbsQuestPdfComponents.OuterBorderColor,
                    bg: bg, padH: padH, padV: padV,
                    rightWidth: 0.45f, rightColor: CbsQuestPdfComponents.ColDividerColor);
            }

            for (int i = firstSumIdx; i < _data.Columns.Count; i++)
            {
                var col = _data.Columns[i];
                float leftW = (i == 0 && !showSr) ? 0f : 0.45f;
                float rightW = i == _data.Columns.Count - 1 ? 0f : 0.45f;
                bool hasVal = col.ShowTotal && totals.TryGetValue(col.FieldKey, out var sumVal);
                string text = string.Empty;
                if (hasVal)
                {
                    totals.TryGetValue(col.FieldKey, out var val);
                    text = col.DataType == "currency"
                        ? CbsQuestPdfComponents.FmtAmt(val, marathi, allowNegative: true)
                        : (marathi
                            ? CbsQuestPdfComponents.ToMarathiDigits(val.ToString("0.##", CultureInfo.InvariantCulture))
                            : val.ToString("0.##", CultureInfo.InvariantCulture));
                }

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(),
                    leftW, CbsQuestPdfComponents.ColDividerColor,
                    bottomW, CbsQuestPdfComponents.GroupBottomBorderColor,
                    cell => ApplyAlignment(cell, col.Align)
                        .Text(text)
                        .Style(QuestPdfFontHelper.NumericStyle(fontSize).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                    topWidth: topW, topColor: CbsQuestPdfComponents.OuterBorderColor,
                    bg: bg, padH: padH, padV: padV,
                    rightWidth: rightW, rightColor: CbsQuestPdfComponents.ColDividerColor);
            }
        }

        private static string FormatCellValue(object? rawVal, string dataType, bool marathi)
        {
            if (rawVal == null) return "-";

            switch (dataType)
            {
                case "currency":
                    if (TryToDecimal(rawVal, out decimal cur))
                        return CbsQuestPdfComponents.FmtAmt(cur, marathi, allowNegative: true);
                    return "-";

                case "number":
                    if (TryToDecimal(rawVal, out decimal num))
                    {
                        string numStr = num % 1 == 0
                            ? num.ToString("N0", CbsQuestPdfComponents.IndianCulture)
                            : num.ToString("0.###", CultureInfo.InvariantCulture);
                        return marathi ? CbsQuestPdfComponents.ToMarathiDigits(numStr) : numStr;
                    }
                    return "-";

                case "date":
                    string dStr = CbsQuestPdfComponents.FmtDate(Convert.ToString(rawVal));
                    return marathi ? CbsQuestPdfComponents.ToMarathiDigits(dStr) : dStr;

                case "boolean":
                    bool flag = rawVal is bool b
                        ? b
                        : string.Equals(Convert.ToString(rawVal), "true", StringComparison.OrdinalIgnoreCase);
                    return flag ? "होय" : "नाही";

                default:
                    string s = QuestPdfFontHelper.SanitizePdfText(Convert.ToString(rawVal));
                    if (string.IsNullOrWhiteSpace(s)) return "-";
                    return marathi ? CbsQuestPdfComponents.ToMarathiDigits(s) : s;
            }
        }

        private static bool TryToDecimal(object raw, out decimal result)
        {
            if (raw is decimal d) { result = d; return true; }
            if (raw is int i) { result = i; return true; }
            if (raw is long l) { result = l; return true; }
            if (raw is double db) { result = (decimal)db; return true; }
            return decimal.TryParse(Convert.ToString(raw), NumberStyles.Any, CultureInfo.InvariantCulture, out result);
        }

        private static IContainer ApplyAlignment(IContainer cell, string align)
        {
            return (align ?? "left").ToLowerInvariant() switch
            {
                "right" => cell.AlignRight(),
                "center" => cell.AlignCenter(),
                _ => cell.AlignLeft()
            };
        }

        private static float GetColumnWeight(ReportExecuteColumnDto col)
        {
            string k = (col.FieldKey ?? string.Empty).ToLowerInvariant();
            if (k is "narration" or "address" or "securitydetails") return 2.2f;
            if (k is "fullname" or "customername" or "ledgername" or "employername" or "schemename" or "loantype" or "branchname") return 1.7f;
            if (col.DataType == "currency") return 1.25f;
            if (col.DataType is "date" or "status" or "boolean") return 1.0f;
            if (col.DataType == "number") return 0.95f;
            return 1.2f;
        }
    }
}
