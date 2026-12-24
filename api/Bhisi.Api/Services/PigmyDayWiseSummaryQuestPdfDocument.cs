using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class PigmyDayWisePdfRowDto
    {
        public int SrNo { get; set; }
        public string? CollectionDateText { get; set; }
        public int TotalCount { get; set; }
        public string? DepositDateAndModeText { get; set; }
        public string? RemittedText { get; set; }
        public string? PendingText { get; set; }
        public decimal TotalAmount { get; set; }
    }

    public class PigmyDepositDatePdfRowDto
    {
        public int SrNo { get; set; }
        public string? DepositDateText { get; set; }
        public string? CollectionDatesText { get; set; }
        public string? ModesText { get; set; }
        public string? VoucherNosText { get; set; }
        public int ReceiptCount { get; set; }
        public decimal TotalAmount { get; set; }
    }

    public class PigmyDayWiseSummaryPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? AgentFilterLabel { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";

        public int TotalDays { get; set; }
        public int TotalReceipts { get; set; }
        public decimal TotalRemittedAmount { get; set; }
        public decimal TotalPendingAmount { get; set; }
        public decimal TotalCollectionAmount { get; set; }

        public List<PigmyDayWisePdfRowDto> DayWiseRows { get; set; } = new();
        public List<PigmyDepositDatePdfRowDto> DepositDateRows { get; set; } = new();
        public int DepositTotalReceipts { get; set; }
        public decimal DepositTotalAmount { get; set; }

        public string? ClosingBannerText { get; set; }
    }

    /// <summary>
    /// Executive banking QuestPDF document for Pigmy Day-wise Collection &amp; Bank/Sanstha Deposit Summary.
    /// Strictly enforces compact SINGLE-LINE rows (ClampLines(1, "…"), LineHeight 1.12/1.08, padV 0.95f)
    /// and soft printer-friendly pastel shades.
    /// </summary>
    public class PigmyDayWiseSummaryQuestPdfDocument : IDocument
    {
        private readonly PigmyDayWiseSummaryPdfRequestDto _req;

        private const string WarnTextColor = "#92400E";

        public PigmyDayWiseSummaryQuestPdfDocument(PigmyDayWiseSummaryPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string CleanSingle(string? val)
        {
            string s = QuestPdfFontHelper.SanitizePdfText(val);
            if (s.Contains('\n') || s.Contains('\r'))
            {
                s = Regex.Replace(s, @"[\r\n]+", " ").Trim();
                s = Regex.Replace(s, @"\s{2,}", " ");
            }
            return string.IsNullOrWhiteSpace(s) ? "-" : s;
        }

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isLandscape = string.Equals(_req.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = !isLandscape;

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 10f : 12f;
            float marginV = 10f;

            float hFont = isPortrait ? 8.0f : 8.8f;
            float bFont = isPortrait ? 7.8f : 8.5f;
            float nFont = isPortrait ? 7.5f : 8.2f;

            string periodText = $"{CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)}";

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(marginH);
                page.MarginVertical(marginV);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bFont).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Header().Element(h =>
                {
                    CbsQuestPdfComponents.ComposeExecutiveHeader(
                        h,
                        CleanSingle(_req.SansthaName),
                        CleanSingle(_req.AddressLine) == "-" ? string.Empty : CleanSingle(_req.AddressLine),
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "सर्व शाखा",
                        "पिग्मी जमा — दिवसवार बेरीज (DAY-WISE)",
                        "एजंट",
                        CleanSingle(_req.AgentFilterLabel ?? "सर्व एजंट"),
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(4f).Column(col =>
                {
                    // 4-cell compact KPI strip
                    col.Item().PaddingBottom(4f).Border(0.75f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(kt =>
                    {
                        kt.ColumnsDefinition(kc =>
                        {
                            kc.RelativeColumn(1f);
                            kc.RelativeColumn(1f);
                            kc.RelativeColumn(1.2f);
                            kc.RelativeColumn(1.2f);
                        });
                        KpiCell(kt, 0f, "एकूण दिवस", _req.TotalDays.ToString("N0", CbsQuestPdfComponents.IndianCulture), bFont, nFont);
                        KpiCell(kt, CbsQuestPdfComponents.ColDividerW, "एकूण पावत्या", _req.TotalReceipts.ToString("N0", CbsQuestPdfComponents.IndianCulture), bFont, nFont);
                        KpiCell(kt, CbsQuestPdfComponents.ColDividerW, "भरणा रक्कम", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalRemittedAmount)}", bFont, nFont, CbsQuestPdfComponents.ReceiptHeaderText);
                        KpiCell(kt, CbsQuestPdfComponents.ColDividerW, "एकूण जमा", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCollectionAmount)}", bFont, nFont);
                    });

                    // Table 1: Day-wise Collection Summary
                    col.Item().Element(t => ComposeDayWiseTable(t, hFont, bFont, nFont));

                    // Table 2: Deposit Date-wise Summary
                    if (_req.DepositDateRows != null && _req.DepositDateRows.Count > 0)
                    {
                        col.Item().PaddingTop(6f).Element(t => ComposeDepositDateTable(t, hFont, bFont, nFont));
                    }

                    if (!string.IsNullOrWhiteSpace(_req.ClosingBannerText))
                    {
                        col.Item().PaddingTop(5f).Element(cb =>
                            CbsQuestPdfComponents.ComposeClosingBanner(cb, CleanSingle(_req.ClosingBannerText)));
                    }

                    col.Item().Element(ComposeSignatureBlock);
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, CleanSingle($"पिग्मी दिवसवार बेरीज | {periodText}")));
            });
        }

        private static void KpiCell(TableDescriptor kt, float lw, string label, string value, float bFont, float nFont, string? color = null)
        {
            CbsQuestPdfComponents.StyledCell(
                kt.Cell(), lw, CbsQuestPdfComponents.DetailHairlineColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c => c.Column(kc =>
                {
                    kc.Item().Text(label).SemiBold().FontSize(Math.Max(6.5f, bFont - 0.7f)).FontColor(CbsQuestPdfComponents.TextMuted);
                    kc.Item().Text(value).Style(QuestPdfFontHelper.NumericStyle(nFont + 0.8f).Bold().FontColor(color ?? CbsQuestPdfComponents.TextDark));
                }),
                bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 1.8f);
        }

        private void ComposeDayWiseTable(IContainer container, float hFont, float bFont, float nFont)
        {
            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(0.45f); // #
                    c.RelativeColumn(1.10f); // वसुली दि.
                    c.RelativeColumn(0.75f); // पावत्या
                    c.RelativeColumn(2.10f); // भरणा दि. (बँक/संस्था)
                    c.RelativeColumn(1.30f); // भरणा रक्कम
                    c.RelativeColumn(1.25f); // एजंटकडे बाकी
                    c.RelativeColumn(1.25f); // एकूण जमा
                });

                table.Header(hdr =>
                {
                    string[] headers =
                    {
                        "#", "वसुली दि.", "पावत्या", "भरणा दि. (बँक/संस्था)",
                        "भरणा रक्कम (₹)", "एजंटकडे बाकी (₹)", "एकूण जमा (₹)"
                    };
                    string[] aligns = { "center", "center", "center", "center", "right", "right", "right" };
                    for (int i = 0; i < headers.Length; i++)
                    {
                        float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                        string align = aligns[i];
                        string title = headers[i];
                        CbsQuestPdfComponents.StyledCell(
                            hdr.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                            0.9f, CbsQuestPdfComponents.OuterBorderColor,
                            c =>
                            {
                                var box = align == "right" ? c.AlignRight() : c.AlignCenter();
                                box.Text(t =>
                                {
                                    t.ClampLines(1, "…");
                                    t.Span(title).Style(QuestPdfFontHelper.DefaultStyle(hFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                });
                            },
                            bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.2f, padV: 1.8f);
                    }
                });

                var rows = _req.DayWiseRows ?? new List<PigmyDayWisePdfRowDto>();
                if (rows.Count == 0)
                {
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(7), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignCenter().Text("निवडलेल्या कालावधीत कोणतीही पिग्मी जमा नोंद आढळली नाही.")
                            .SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                        padH: 4f, padV: 10f);
                }
                else
                {
                    for (int i = 0; i < rows.Count; i++)
                    {
                        var r = rows[i];
                        string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                        bool isPendingDep = (r.DepositDateAndModeText ?? "").Contains("प्रलंबित");

                        AddSingleCell(table, 0f, (r.SrNo > 0 ? r.SrNo : i + 1).ToString(), "center", true, bFont, nFont, bg, false);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(r.CollectionDateText), "center", true, bFont, nFont, bg, true);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, r.TotalCount.ToString(), "center", true, bFont, nFont, bg, false);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(r.DepositDateAndModeText), "center", false, bFont - 0.1f, nFont, bg, true,
                            isPendingDep ? WarnTextColor : CbsQuestPdfComponents.TextDark);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(r.RemittedText), "right", true, bFont, nFont, bg, false, CbsQuestPdfComponents.ReceiptHeaderText);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(r.PendingText), "right", true, bFont, nFont, bg, false, WarnTextColor);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(r.TotalAmount), "right", true, bFont, nFont, bg, true);
                    }
                }

                // Totals Row
                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan(2), 0f, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"एकूण बेरीज ({_req.TotalDays} दिवस) :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 1.8f);
                AddTotalCell(table, _req.TotalReceipts.ToString(), nFont, "center", CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.TextDark);
                AddTotalCell(table, $"{_req.DepositDateRows?.Count ?? 0} भरणा दि.", bFont - 0.2f, "center", CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.TextMuted);
                AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalRemittedAmount)}", nFont, "right", CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.ReceiptHeaderText);
                AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalPendingAmount)}", nFont, "right", CbsQuestPdfComponents.TotalGrandBg, WarnTextColor);
                AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCollectionAmount)}", nFont + 0.2f, "right", CbsQuestPdfComponents.ReceiptHeaderBg, CbsQuestPdfComponents.ReceiptHeaderText);
            });
        }

        private void ComposeDepositDateTable(IContainer container, float hFont, float bFont, float nFont)
        {
            container.Column(col =>
            {
                col.Item().BorderTop(0.9f).BorderLeft(0.9f).BorderRight(0.9f)
                    .BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Background(CbsQuestPdfComponents.SubHeaderBg)
                    .PaddingHorizontal(5f).PaddingVertical(1.8f)
                    .Row(r =>
                    {
                        r.RelativeItem().Text("बँक / संस्थेत भरणा दिनांकनिहाय सारांश (Deposit Date-wise Summary)")
                            .Bold().FontSize(hFont).FontColor(CbsQuestPdfComponents.TextDark);
                        r.AutoItem().AlignRight().Text($"एकूण भरणा दिवस: {_req.DepositDateRows.Count}")
                            .Style(QuestPdfFontHelper.NumericStyle(hFont - 0.3f).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                    });

                col.Item().Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(0.45f); // #
                        c.RelativeColumn(1.10f); // भरणा दि.
                        c.RelativeColumn(2.15f); // समाविष्ट वसुली दि.
                        c.RelativeColumn(0.90f); // पद्धत
                        c.RelativeColumn(1.55f); // व्हाउचर क्र.
                        c.RelativeColumn(0.75f); // पावत्या
                        c.RelativeColumn(1.30f); // भरणा रक्कम
                    });

                    table.Header(hdr =>
                    {
                        string[] headers = { "#", "भरणा दि.", "समाविष्ट वसुली दि.", "पद्धत", "व्हाउचर क्र.", "पावत्या", "भरणा रक्कम (₹)" };
                        string[] aligns = { "center", "center", "left", "center", "left", "center", "right" };
                        for (int i = 0; i < headers.Length; i++)
                        {
                            float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                            string align = aligns[i];
                            string title = headers[i];
                            CbsQuestPdfComponents.StyledCell(
                                hdr.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                                    box.Text(t =>
                                    {
                                        t.ClampLines(1, "…");
                                        t.Span(title).Style(QuestPdfFontHelper.DefaultStyle(hFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                    });
                                },
                                bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.2f, padV: 1.8f);
                        }
                    });

                    for (int i = 0; i < _req.DepositDateRows.Count; i++)
                    {
                        var d = _req.DepositDateRows[i];
                        string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                        AddSingleCell(table, 0f, (d.SrNo > 0 ? d.SrNo : i + 1).ToString(), "center", true, bFont, nFont, bg, false);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(d.DepositDateText), "center", true, bFont, nFont, bg, true);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(d.CollectionDatesText), "left", true, bFont - 0.2f, nFont - 0.2f, bg, false);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(d.ModesText), "center", false, bFont - 0.1f, nFont, bg, true);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(d.VoucherNosText), "left", true, bFont - 0.2f, nFont - 0.2f, bg, false);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, d.ReceiptCount.ToString(), "center", true, bFont, nFont, bg, false);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(d.TotalAmount), "right", true, bFont, nFont, bg, true, CbsQuestPdfComponents.ReceiptHeaderText);
                    }

                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(5), 0f, CbsQuestPdfComponents.ColDividerColor,
                        0f, CbsQuestPdfComponents.OuterBorderColor,
                        c => c.AlignRight().Text("एकूण बँक / संस्थेत भरणा बेरीज :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                        topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 1.8f);
                    AddTotalCell(table, _req.DepositTotalReceipts.ToString(), nFont, "center", CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.TextDark);
                    AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.DepositTotalAmount)}", nFont + 0.2f, "right", CbsQuestPdfComponents.ReceiptHeaderBg, CbsQuestPdfComponents.ReceiptHeaderText);
                });
            });
        }

        private static void AddSingleCell(
            TableDescriptor table, float lw, string text, string align, bool numeric,
            float bFont, float nFont, string? bg, bool bold, string? color = null)
        {
            var st = numeric ? QuestPdfFontHelper.NumericStyle(nFont) : QuestPdfFontHelper.DefaultStyle(bFont);
            st = st.FontColor(color ?? CbsQuestPdfComponents.TextPrimary);
            if (bold) st = st.Bold();

            CbsQuestPdfComponents.StyledCell(
                table.Cell(), lw, CbsQuestPdfComponents.DetailHairlineColor,
                0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                c =>
                {
                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                    box.Text(t =>
                    {
                        t.ClampLines(1, "…");
                        t.Span(text).Style(st);
                    });
                },
                bg: bg, padH: 2.2f, padV: 0.95f);
        }

        private static void AddTotalCell(TableDescriptor table, string text, float fontSize, string align, string bg, string color)
        {
            CbsQuestPdfComponents.StyledCell(
                table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c =>
                {
                    var box = align == "right" ? c.AlignRight() : c.AlignCenter();
                    box.Text(text).Style(QuestPdfFontHelper.NumericStyle(fontSize).Bold().FontColor(color));
                },
                topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: bg, padH: 2.2f, padV: 1.8f);
        }

        private static void ComposeSignatureBlock(IContainer container)
        {
            string[] labels =
            {
                "पिग्मी एजंट / रोखपाल",
                "लेखापाल / तपासनीस",
                "शाखा व्यवस्थापक / मानद सचिव"
            };

            container.PaddingTop(20f).PaddingHorizontal(20f).Row(r =>
            {
                foreach (var label in labels)
                {
                    r.RelativeItem().PaddingHorizontal(14f).BorderTop(0.9f).BorderColor(CbsQuestPdfComponents.TextMuted)
                        .PaddingTop(3f).AlignCenter().Text(label).Bold().FontSize(9.8f).FontColor(CbsQuestPdfComponents.TextDark);
                }
            });
        }
    }
}
