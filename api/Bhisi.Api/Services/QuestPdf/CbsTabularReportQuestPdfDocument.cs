using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class TabularColumnPdfDto
    {
        public string Header { get; set; } = string.Empty;
        public float WidthWeight { get; set; } = 1f;
        public string Align { get; set; } = "left"; // "left" | "center" | "right"
        public bool IsNumeric { get; set; }
    }

    public class TabularRowPdfDto
    {
        public string RowKind { get; set; } = "data"; // "data" | "group-header" | "subtotal" | "grand-total"
        public string? GroupTitle { get; set; }
        public List<string> Cells { get; set; } = new();
    }

    public class TabularKpiPdfDto
    {
        public string Label { get; set; } = string.Empty;
        public string Value { get; set; } = string.Empty;
    }

    public class TabularReportPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string ReportTitle { get; set; } = "अहवाल (REPORT)";
        public string? LeftMetaLabel { get; set; }
        public string? LeftMetaValue { get; set; }
        public string? RightMetaLabel { get; set; }
        public string? RightMetaValue { get; set; }
        public string? DraftWarningBanner { get; set; }
        public List<TabularKpiPdfDto> Kpis { get; set; } = new();
        public List<TabularColumnPdfDto> Columns { get; set; } = new();
        public List<TabularRowPdfDto> Rows { get; set; } = new();
        public string? EmptyMessage { get; set; }
        public string? ClosingBannerText { get; set; }
        public bool ShowTally { get; set; }
        public bool IsTallied { get; set; } = true;
        public decimal TallyDiffAmount { get; set; }
        public string SignatureMode { get; set; } = "3-tier";
        public string? FooterLeftText { get; set; }
        public string? FilePrefix { get; set; } = "Report";
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "landscape";
        public bool SingleLineRows { get; set; } = true;
        public float? FontSizeBoost { get; set; }
    }

    /// <summary>
    /// Reusable executive banking QuestPDF register engine for tabular CBS reports
    /// (Loan, Saving, FD, RD, Pigmy, Shares, Members, Audit, Assets, etc.).
    /// Strictly uses soft printer-friendly pastel shades, BorderLeft in QuestPDF Layers,
    /// and QuestPdfFontHelper.SanitizePdfText for emoji/symbol safety.
    /// </summary>
    public class CbsTabularReportQuestPdfDocument : IDocument
    {
        private readonly TabularReportPdfRequestDto _req;

        public CbsTabularReportQuestPdfDocument(TabularReportPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            int colCount = Math.Max(1, _req.Columns.Count);
            float marginH = isPortrait ? 10f : 12f;

            // Dynamic typography tuned for crisp readability at 100% zoom and on laser prints
            float headerFont;
            float bodyFont;
            float numFont;
            if (isPortrait)
            {
                if (colCount >= 10) { headerFont = 7.4f; bodyFont = 7.2f; numFont = 7.0f; }
                else if (colCount >= 8) { headerFont = 8.1f; bodyFont = 7.9f; numFont = 7.6f; }
                else { headerFont = 8.9f; bodyFont = 8.7f; numFont = 8.4f; }
            }
            else
            {
                if (colCount >= 14) { headerFont = 6.9f; bodyFont = 6.8f; numFont = 6.6f; }
                else if (colCount >= 12) { headerFont = 7.8f; bodyFont = 7.6f; numFont = 7.4f; }
                else if (colCount >= 10) { headerFont = 8.8f; bodyFont = 8.6f; numFont = 8.3f; }
                else { headerFont = 9.5f; bodyFont = 9.3f; numFont = 8.9f; }
                if (isLegal) { headerFont += 0.60f; bodyFont += 0.60f; numFont += 0.60f; }
            }

            if (_req.FontSizeBoost.HasValue)
            {
                float boost = Math.Clamp(_req.FontSizeBoost.Value, -1.0f, 3.0f);
                headerFont += boost;
                bodyFont += boost;
                numFont += boost;
            }

            string reportTitle = QuestPdfFontHelper.SanitizePdfText(_req.ReportTitle);
            if (string.IsNullOrWhiteSpace(reportTitle)) reportTitle = "अहवाल";

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(marginH);
                page.MarginVertical(14f);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bodyFont).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Header().Element(h =>
                {
                    CbsQuestPdfComponents.ComposeExecutiveHeader(
                        h,
                        CbsQuestPdfComponents.CleanMeta(_req.SansthaName),
                        QuestPdfFontHelper.SanitizePdfText(_req.AddressLine),
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "सर्व शाखा",
                        reportTitle,
                        _req.LeftMetaLabel ?? string.Empty,
                        QuestPdfFontHelper.SanitizePdfText(_req.LeftMetaValue),
                        _req.RightMetaLabel ?? string.Empty,
                        QuestPdfFontHelper.SanitizePdfText(_req.RightMetaValue),
                        _req.DraftWarningBanner
                    );
                });

                page.Content().PaddingTop(5f).Column(col =>
                {
                    // Optional compact KPI strip
                    if (_req.Kpis != null && _req.Kpis.Count > 0)
                    {
                        col.Item().PaddingBottom(4.5f).Border(0.7f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(kt =>
                        {
                            kt.ColumnsDefinition(kc =>
                            {
                                for (int k = 0; k < _req.Kpis.Count; k++)
                                    kc.RelativeColumn(1f);
                            });

                            for (int k = 0; k < _req.Kpis.Count; k++)
                            {
                                var kpi = _req.Kpis[k];
                                float lw = k == 0 ? 0f : 0.45f;
                                float rw = k == _req.Kpis.Count - 1 ? 0f : 0.45f;
                                CbsQuestPdfComponents.StyledCell(
                                    kt.Cell(), lw, CbsQuestPdfComponents.TotalInnerBorderColor,
                                    0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => c.Column(kc =>
                                    {
                                        kc.Item().Text(QuestPdfFontHelper.SanitizePdfText(kpi.Label))
                                            .SemiBold().FontSize(bodyFont - 0.5f).FontColor(CbsQuestPdfComponents.TextMuted);
                                        kc.Item().Text(QuestPdfFontHelper.SanitizePdfText(kpi.Value))
                                            .Style(QuestPdfFontHelper.NumericStyle(numFont + 0.8f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                    }),
                                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 1.8f,
                                    rightWidth: rw, rightColor: CbsQuestPdfComponents.TotalInnerBorderColor
                                );
                            }
                        });
                    }

                    // Main Register Table
                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            for (int c = 0; c < _req.Columns.Count; c++)
                            {
                                float w = _req.Columns[c].WidthWeight > 0f ? _req.Columns[c].WidthWeight : 1f;
                                cols.RelativeColumn(w);
                            }
                        });

                        table.Header(h =>
                        {
                            for (int c = 0; c < _req.Columns.Count; c++)
                            {
                                var colDef = _req.Columns[c];
                                float lw = c == 0 ? 0f : 0.45f;
                                float rw = c == _req.Columns.Count - 1 ? 0f : 0.45f;
                                string hTxt = QuestPdfFontHelper.SanitizePdfText(colDef.Header);
                                string align = (colDef.Align ?? "left").Trim().ToLowerInvariant();

                                CbsQuestPdfComponents.StyledCell(
                                    h.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                    1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                    cellC =>
                                    {
                                        IContainer al = align == "right" ? cellC.AlignRight()
                                            : (align == "center" ? cellC.AlignCenter() : cellC.AlignLeft());
                                        if (_req.SingleLineRows)
                                        {
                                            if (hTxt.Contains('\n') || hTxt.Contains('\r'))
                                            {
                                                hTxt = System.Text.RegularExpressions.Regex.Replace(hTxt, @"[\r\n]+", " ").Trim();
                                            }
                                            al.Text(t =>
                                            {
                                                t.ClampLines(1, "…");
                                                t.Span(hTxt).Style(QuestPdfFontHelper.DefaultStyle(headerFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                            });
                                        }
                                        else
                                        {
                                            al.Text(hTxt).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark);
                                        }
                                    },
                                    bg: CbsQuestPdfComponents.SuperHeaderBg,
                                    padH: colCount >= 14 ? 1.5f : (colCount >= 11 ? 2.2f : 3.0f),
                                    padV: headerFont >= 10.0f ? 3.2f : 2.6f,
                                    rightWidth: rw, rightColor: CbsQuestPdfComponents.ColDividerColor
                                );
                            }
                        });

                        if (_req.Rows == null || _req.Rows.Count == 0)
                        {
                            string emptyMsg = string.IsNullOrWhiteSpace(_req.EmptyMessage)
                                ? "या कालावधीत कोणतीही नोंद आढळली नाही."
                                : QuestPdfFontHelper.SanitizePdfText(_req.EmptyMessage);

                            CbsQuestPdfComponents.StyledCell(
                                table.Cell().ColumnSpan((uint)colCount),
                                0f, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Text(emptyMsg).Medium().FontSize(bodyFont + 0.4f).FontColor(CbsQuestPdfComponents.TextMuted),
                                bg: null, padH: 6f, padV: 12f
                            );
                        }
                        else
                        {
                            int dataRowCounter = 0;
                            foreach (var row in _req.Rows)
                            {
                                string kind = (row.RowKind ?? "data").Trim().ToLowerInvariant();

                                if (kind == "group-header")
                                {
                                    dataRowCounter = 0;
                                    string gTitle = QuestPdfFontHelper.SanitizePdfText(row.GroupTitle ?? (row.Cells.Count > 0 ? row.Cells[0] : "-"));
                                    CbsQuestPdfComponents.StyledCell(
                                        table.Cell().ColumnSpan((uint)colCount),
                                        0f, CbsQuestPdfComponents.ColDividerColor,
                                        0.7f, CbsQuestPdfComponents.GroupBottomBorderColor,
                                        c => c.AlignLeft().Text(gTitle).Bold().FontSize(bodyFont + 0.2f).FontColor(CbsQuestPdfComponents.TextDark),
                                        topWidth: 0.6f, topColor: CbsQuestPdfComponents.GroupTopBorderColor,
                                        bg: CbsQuestPdfComponents.GroupBg, padH: 4f, padV: 1.4f
                                    );
                                    continue;
                                }

                                bool isSub = kind == "subtotal";
                                bool isGrand = kind == "grand-total";
                                bool isGroupStart = kind == "data-group-start";
                                bool isBold = isSub || isGrand;
                                string? bg = isGrand ? CbsQuestPdfComponents.TotalGrandBg
                                    : (isSub ? CbsQuestPdfComponents.TotalSubBg
                                    : (dataRowCounter % 2 == 1 ? "#FAFBFD" : null));
                                float topW = isGrand ? 1.2f : (isSub ? 0.65f : (isGroupStart && dataRowCounter > 0 ? 0.75f : 0.30f));
                                string topC = isGrand ? CbsQuestPdfComponents.OuterBorderColor : (isGroupStart && dataRowCounter > 0 ? "#64748B" : (isSub ? CbsQuestPdfComponents.TotalInnerBorderColor : CbsQuestPdfComponents.DetailHairlineColor));
                                float btmW = isGrand ? 0f : (isSub ? 0.7f : 0.35f);
                                string btmC = isSub ? CbsQuestPdfComponents.GroupBottomBorderColor : CbsQuestPdfComponents.DetailHairlineColor;
                                if (!isSub && !isGrand) dataRowCounter++;

                                for (int c = 0; c < _req.Columns.Count; c++)
                                {
                                    var colDef = _req.Columns[c];
                                    float lw = c == 0 ? 0f : 0.45f;
                                    float rw = c == _req.Columns.Count - 1 ? 0f : 0.45f;
                                    string align = (colDef.Align ?? "left").Trim().ToLowerInvariant();
                                    string rawVal = c < row.Cells.Count ? (row.Cells[c] ?? string.Empty) : string.Empty;
                                    string val = QuestPdfFontHelper.SanitizePdfText(rawVal);
                                    bool clampSingle = !isSub && !isGrand && _req.SingleLineRows;
                                    if (clampSingle && (val.Contains('\n') || val.Contains('\r')))
                                    {
                                        val = System.Text.RegularExpressions.Regex.Replace(val, @"[\r\n]+", " ").Trim();
                                        val = System.Text.RegularExpressions.Regex.Replace(val, @"\s{2,}", " ");
                                    }

                                    CbsQuestPdfComponents.StyledCell(
                                        table.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                        btmW, btmC,
                                        cellC =>
                                        {
                                            IContainer al = align == "right" ? cellC.AlignRight()
                                                : (align == "center" ? cellC.AlignCenter() : cellC.AlignLeft());

                                            if (colDef.IsNumeric)
                                            {
                                                var st = QuestPdfFontHelper.NumericStyle(numFont)
                                                    .FontColor(isBold ? CbsQuestPdfComponents.TextDark : CbsQuestPdfComponents.TextPrimary);
                                                var finalSt = isBold ? st.Bold() : st;
                                                if (clampSingle)
                                                {
                                                    al.Text(t =>
                                                    {
                                                        t.ClampLines(1, "…");
                                                        t.Span(val).Style(finalSt);
                                                    });
                                                }
                                                else
                                                {
                                                    al.Text(val).Style(finalSt);
                                                }
                                            }
                                            else
                                            {
                                                var baseSt = QuestPdfFontHelper.DefaultStyle(bodyFont)
                                                    .FontColor(isBold ? CbsQuestPdfComponents.TextDark : CbsQuestPdfComponents.TextPrimary);
                                                var finalSt = isBold ? baseSt.Bold() : baseSt.Medium();
                                                if (clampSingle)
                                                {
                                                    al.Text(t =>
                                                    {
                                                        t.ClampLines(1, "…");
                                                        t.Span(val).Style(finalSt);
                                                    });
                                                }
                                                else
                                                {
                                                    al.Text(val).Style(finalSt);
                                                }
                                            }
                                        },
                                        topWidth: topW, topColor: topC,
                                        bg: bg,
                                        padH: colCount >= 14 ? 1.5f : (colCount >= 11 ? 2.2f : 2.8f),
                                        padV: isGrand ? 2.8f : (isSub ? 2.2f : (bodyFont >= 9.8f ? 2.5f : (colCount <= 11 ? 2.0f : 1.0f))),
                                        rightWidth: rw, rightColor: CbsQuestPdfComponents.ColDividerColor
                                    );
                                }
                            }
                        }
                    });

                    // Optional Closing Summary Banner
                    if (!string.IsNullOrWhiteSpace(_req.ClosingBannerText))
                    {
                        col.Item().PaddingTop(7f).Element(b =>
                            CbsQuestPdfComponents.ComposeClosingBanner(
                                b,
                                QuestPdfFontHelper.SanitizePdfText(_req.ClosingBannerText),
                                showTally: _req.ShowTally,
                                isTallied: _req.IsTallied,
                                diffAmount: _req.TallyDiffAmount
                            ));
                    }

                    // Signatures
                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, _req.SignatureMode));
                });

                string footerLeft = string.IsNullOrWhiteSpace(_req.FooterLeftText)
                    ? reportTitle
                    : QuestPdfFontHelper.SanitizePdfText(_req.FooterLeftText);
                page.Footer().Element(f => CbsQuestPdfComponents.ComposeStandardFooter(f, footerLeft));
            });
        }
    }
}
