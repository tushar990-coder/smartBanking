using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class SharesKhatavaniPdfTxDto
    {
        public string? SrNoText { get; set; }
        public string? DateText { get; set; }
        public string? VoucherNo { get; set; }
        public string? Particulars { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
        public bool IsOpening { get; set; }
    }

    public class SharesKhatavaniPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";

        public string? MemberNo { get; set; }
        public string? LegacyMemberNo { get; set; }
        public string? CifNo { get; set; }
        public string? MemberName { get; set; }
        public string? LedgerName { get; set; }

        public decimal OpeningBalance { get; set; }
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }

        public List<SharesKhatavaniPdfTxDto> Transactions { get; set; } = new();
        public string? ClosingBannerText { get; set; }
    }

    /// <summary>
    /// Executive banking QuestPDF document for Shares Khatavani (शेअर्स खतावणी).
    /// Strictly enforces compact SINGLE-LINE rows (ClampLines(1, "…"), LineHeight 1.12/1.08, padV 0.95f),
    /// soft printer-friendly pastel shades, BorderLeft in Layers, and SanitizePdfText.
    /// </summary>
    public class SharesKhatavaniQuestPdfDocument : IDocument
    {
        private readonly SharesKhatavaniPdfRequestDto _req;

        private const string OpeningTintBg = "#FFFBEB";
        private const string PositiveCardBg = "#F0FDF4";
        private const string GrandTotalBg = "#EFF6FF";
        private const string WarnTextColor = "#92400E";

        public SharesKhatavaniQuestPdfDocument(SharesKhatavaniPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string San(string? val)
        {
            string s = QuestPdfFontHelper.SanitizePdfText(val);
            if (s.Contains('\n') || s.Contains('\r'))
            {
                s = Regex.Replace(s, @"[\r\n]+", " ").Trim();
                s = Regex.Replace(s, @"\s{2,}", " ");
            }
            return s;
        }

        private static string CleanSingle(string? val)
        {
            string s = San(val);
            return string.IsNullOrWhiteSpace(s) ? "-" : s;
        }

        private static string FmtCellAmt(decimal val) =>
            val == 0m ? "-" : CbsQuestPdfComponents.FmtAmt(val);

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isLandscape = string.Equals(_req.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = !isLandscape;

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            var txs = _req.Transactions ?? new List<SharesKhatavaniPdfTxDto>();
            int txCount = 0;
            foreach (var tx in txs)
            {
                if (!tx.IsOpening) txCount++;
            }

            float marginH = isPortrait ? 10f : 12f;
            float marginV = 9f;

            float headerFont = isPortrait ? 7.9f : 8.8f;
            float bodyFont = isPortrait ? 7.7f : 8.6f;
            float numFont = isPortrait ? 7.5f : 8.3f;

            string periodText = $"{CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)}";
            string ledgerName = CleanSingle(_req.LedgerName);
            string memberNo = CleanSingle(_req.MemberNo);

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(marginH);
                page.MarginVertical(marginV);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bodyFont).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Header().Element(h =>
                {
                    CbsQuestPdfComponents.ComposeExecutiveHeader(
                        h,
                        CleanSingle(_req.SansthaName),
                        San(_req.AddressLine),
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "मुख्य शाखा",
                        "शेअर्स खतावणी (SHARES KHATAVANI)",
                        "लेजर",
                        ledgerName,
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(3.5f).Column(col =>
                {
                    col.Item().Element(c => ComposeSummaryCard(c, bodyFont, numFont, txCount));
                    col.Item().PaddingTop(3.5f).Element(t => ComposeLedgerTable(t, txs, headerFont, bodyFont, numFont));

                    if (!string.IsNullOrWhiteSpace(_req.ClosingBannerText))
                    {
                        col.Item().PaddingTop(4f).Element(cb =>
                            CbsQuestPdfComponents.ComposeClosingBanner(cb, San(_req.ClosingBannerText)));
                    }

                    col.Item().Element(ComposeSignatureBlock);
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, San($"शेअर्स खतावणी - {memberNo} | {periodText}")));
            });
        }

        private void ComposeSummaryCard(IContainer container, float bodyFont, float numFont, int txCount)
        {
            float labelFont = Math.Max(6.3f, bodyFont - 1.1f);
            float valFont = bodyFont;
            float valNumFont = numFont + 0.1f;

            string memberCodeDisplay = CleanSingle(_req.MemberNo);
            if (!string.IsNullOrWhiteSpace(_req.LegacyMemberNo))
                memberCodeDisplay = $"{memberCodeDisplay} (जुना: {San(_req.LegacyMemberNo)})";

            string memberNameDisplay = CleanSingle(_req.MemberName);
            if (!string.IsNullOrWhiteSpace(_req.CifNo))
                memberNameDisplay = $"{memberNameDisplay} [{San(_req.CifNo)}]";

            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
            {
                t.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(1.25f);
                    c.RelativeColumn(1.55f);
                    c.RelativeColumn(1.25f);
                    c.RelativeColumn(1.10f);
                });

                // Row 1
                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("सभासद क्र. / जुना क्र.").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(txt =>
                        {
                            txt.ClampLines(1, "…");
                            txt.Span(memberCodeDisplay).Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        });
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.7f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("सभासदाचे नाव").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(txt =>
                        {
                            txt.ClampLines(1, "…");
                            txt.Span(memberNameDisplay).Style(QuestPdfFontHelper.DefaultStyle(valFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        });
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.7f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("लेजर खाते").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(txt =>
                        {
                            txt.ClampLines(1, "…");
                            txt.Span(CleanSingle(_req.LedgerName)).Style(QuestPdfFontHelper.DefaultStyle(valFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        });
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.7f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.AlignRight().Column(col =>
                    {
                        col.Item().AlignRight().Text("आरंभी शिल्लक (₹)").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.OpeningBalance)}")
                            .Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(WarnTextColor));
                    }), bg: OpeningTintBg, padH: 3.5f, padV: 1.7f);

                // Row 2
                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(txt =>
                    {
                        txt.ClampLines(1, "…");
                        txt.Span("कालावधी नावे (Dr): ").Style(QuestPdfFontHelper.DefaultStyle(labelFont).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                        txt.Span($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDebit)}").Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.PaymentHeaderText));
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.6f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(txt =>
                    {
                        txt.ClampLines(1, "…");
                        txt.Span("कालावधी जमा (Cr): ").Style(QuestPdfFontHelper.DefaultStyle(labelFont).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                        txt.Span($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCredit)}").Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.6f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(txt =>
                    {
                        txt.ClampLines(1, "…");
                        txt.Span("एकूण व्यवहार: ").Style(QuestPdfFontHelper.DefaultStyle(labelFont).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                        txt.Span(txCount.ToString("N0", CbsQuestPdfComponents.IndianCulture)).Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.6f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.AlignRight().Column(col =>
                    {
                        col.Item().AlignRight().Text("अखेरची शेअर्स बाकी (₹)").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}")
                            .Style(QuestPdfFontHelper.NumericStyle(valNumFont + 0.5f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                    }), bg: PositiveCardBg, padH: 3.5f, padV: 1.6f);
            });
        }

        private void ComposeLedgerTable(
            IContainer container,
            List<SharesKhatavaniPdfTxDto> txs,
            float hFont,
            float bFont,
            float nFont)
        {
            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(0.50f); // अ.क्र.
                    c.RelativeColumn(1.05f); // दिनांक
                    c.RelativeColumn(1.20f); // व्हाउचर क्र.
                    c.RelativeColumn(3.25f); // तपशील
                    c.RelativeColumn(1.20f); // नावे
                    c.RelativeColumn(1.20f); // जमा
                    c.RelativeColumn(1.30f); // शिल्लक
                });

                table.Header(hdr =>
                {
                    var headers = new (string Label, string Align)[]
                    {
                        ("अ.क्र.", "center"),
                        ("दिनांक", "center"),
                        ("व्हाउचर क्र.", "center"),
                        ("तपशील (Particulars)", "left"),
                        ("नावे (₹)", "right"),
                        ("जमा (₹)", "right"),
                        ("शिल्लक (₹)", "right")
                    };

                    for (int i = 0; i < headers.Length; i++)
                    {
                        float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                        string align = headers[i].Align;
                        string title = headers[i].Label;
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
                            bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.5f, padV: 1.8f);
                    }
                });

                if (txs.Count == 0)
                {
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(7), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignCenter().Text("निवडलेल्या कालावधीत कोणतेही शेअर्स व्यवहार आढळले नाहीत.")
                            .SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                        padH: 4f, padV: 10f);
                }
                else
                {
                    int seq = 0;
                    for (int i = 0; i < txs.Count; i++)
                    {
                        var tx = txs[i];
                        bool isOpening = tx.IsOpening;
                        string? bg = isOpening ? OpeningTintBg : (i % 2 == 1 ? "#F8FAFC" : null);
                        string sr = isOpening ? "-" : (!string.IsNullOrWhiteSpace(tx.SrNoText) ? San(tx.SrNoText) : (++seq).ToString());

                        AddSingleCell(table, 0f, sr, "center", true, bFont, nFont, bg, isOpening);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(tx.DateText), "center", true, bFont, nFont, bg, isOpening);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, isOpening ? "-" : CleanSingle(tx.VoucherNo), "center", true, bFont - 0.1f, nFont - 0.1f, bg, !isOpening && !string.IsNullOrWhiteSpace(tx.VoucherNo));
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(tx.Particulars), "left", false, bFont, nFont, bg, isOpening,
                            isOpening ? WarnTextColor : CbsQuestPdfComponents.TextPrimary);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, isOpening ? "-" : FmtCellAmt(tx.Debit), "right", true, bFont, nFont, bg, tx.Debit > 0m,
                            tx.Debit > 0m ? CbsQuestPdfComponents.PaymentHeaderText : CbsQuestPdfComponents.TextDash);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, isOpening ? "-" : FmtCellAmt(tx.Credit), "right", true, bFont, nFont, bg, tx.Credit > 0m,
                            tx.Credit > 0m ? CbsQuestPdfComponents.ReceiptHeaderText : CbsQuestPdfComponents.TextDash);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(tx.Balance), "right", true, bFont, nFont, bg, true);
                    }
                }

                // Grand Total Row
                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan(4), 0f, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text(t =>
                    {
                        t.ClampLines(1, "…");
                        t.Span("एकूण / अखेर शिल्लक :").Style(QuestPdfFontHelper.DefaultStyle(bFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                    }),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: GrandTotalBg, padH: 3f, padV: 1.8f);

                AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDebit)}", nFont, GrandTotalBg, CbsQuestPdfComponents.PaymentHeaderText);
                AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCredit)}", nFont, GrandTotalBg, CbsQuestPdfComponents.ReceiptHeaderText);
                AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}", nFont + 0.2f, CbsQuestPdfComponents.ReceiptHeaderBg, CbsQuestPdfComponents.ReceiptHeaderText);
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
                bg: bg, padH: 2.3f, padV: 0.95f);
        }

        private static void AddTotalCell(TableDescriptor table, string text, float nFont, string bg, string color)
        {
            CbsQuestPdfComponents.StyledCell(
                table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c => c.AlignRight().Text(t =>
                {
                    t.ClampLines(1, "…");
                    t.Span(text).Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(color));
                }),
                topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: bg, padH: 2.3f, padV: 1.8f);
        }

        private static void ComposeSignatureBlock(IContainer container)
        {
            string[] labels =
            {
                "लिपिक / तयार करणार",
                "लेखापाल / तपासनीस",
                "व्यवस्थापक / शाखाधिकारी"
            };

            container.PaddingTop(20f).PaddingHorizontal(20f).Row(r =>
            {
                foreach (var label in labels)
                {
                    r.RelativeItem().PaddingHorizontal(14f).BorderTop(0.9f).BorderColor(CbsQuestPdfComponents.TextMuted)
                        .PaddingTop(3f).AlignCenter().Text(label).Bold().FontSize(9.5f).FontColor(CbsQuestPdfComponents.TextDark);
                }
            });
        }
    }
}
