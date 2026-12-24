using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class SavingKhatavaniPdfTxDto
    {
        public string? DateText { get; set; }
        public string? Particulars { get; set; }
        public string? PassingStatus { get; set; }
        public bool IsOpeningRow { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
    }

    public class SavingKhatavaniPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public string? AccountNo { get; set; }
        public string? OldAccountNo { get; set; }
        public string? CustomerName { get; set; }
        public string? CifNo { get; set; }
        public string? SchemeName { get; set; }
        public decimal InterestRate { get; set; }
        public decimal MinimumBalance { get; set; }
        public decimal LienAmount { get; set; }
        public decimal CurrentBalance { get; set; }
        public decimal AvailableBalance { get; set; }
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public List<SavingKhatavaniPdfTxDto> Transactions { get; set; } = new();
        public string? ClosingBannerText { get; set; }
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";
    }

    /// <summary>
    /// Executive banking QuestPDF document for Saving Account Ledger (बचत ठेव खतावणी).
    /// Strictly uses soft printer-friendly pastel shades, BorderLeft in QuestPDF Layers,
    /// and QuestPdfFontHelper.SanitizePdfText for emoji/symbol safety.
    /// </summary>
    public class SavingKhatavaniQuestPdfDocument : IDocument
    {
        private readonly SavingKhatavaniPdfRequestDto _req;

        private const string OpeningTintBg = "#FFFBEB";
        private const string PositiveCardBg = "#F0FDF4";
        private const string WarnTextColor = "#92400E";

        public SavingKhatavaniQuestPdfDocument(SavingKhatavaniPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string San(string? val) => QuestPdfFontHelper.SanitizePdfText(val);

        private static string FmtCellAmt(decimal val) =>
            val == 0m ? "-" : CbsQuestPdfComponents.FmtAmt(val);

        private static bool LooksLikeOpeningRow(SavingKhatavaniPdfTxDto tx)
        {
            if (tx.IsOpeningRow) return true;
            string p = tx.Particulars ?? string.Empty;
            return p.IndexOf("Opening Balance", StringComparison.OrdinalIgnoreCase) >= 0
                || p.Contains("आरंभीची शिल्लक")
                || p.Contains("सुरुवातीची शिल्लक");
        }

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isLandscape = string.Equals(_req.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = !isLandscape;

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 11f : 13f;
            float marginV = 10f;

            float headerFont = isPortrait ? 8.9f : 9.2f;
            float bodyFont = isPortrait ? 8.7f : 9.0f;
            float numFont = isPortrait ? 8.4f : 8.6f;

            string periodText = $"{CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)}";
            string accountNo = CbsQuestPdfComponents.CleanMeta(_req.AccountNo);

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
                        CbsQuestPdfComponents.CleanMeta(_req.SansthaName),
                        San(_req.AddressLine),
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "मुख्य शाखा",
                        "बचत ठेव खतावणी (SAVING LEDGER)",
                        "खाते क्र.",
                        accountNo,
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(4f).Column(col =>
                {
                    col.Item().Element(c => ComposeAccountSummaryCard(c, bodyFont, numFont));

                    if (_req.LienAmount > 0m)
                    {
                        col.Item().PaddingTop(3f).Element(w => ComposeLienWarningStrip(w, bodyFont));
                    }

                    col.Item().PaddingTop(4f).Element(t => ComposeTransactionsTable(t, headerFont, bodyFont, numFont));

                    if (!string.IsNullOrWhiteSpace(_req.ClosingBannerText))
                    {
                        col.Item().PaddingTop(4f).Element(cb =>
                            CbsQuestPdfComponents.ComposeClosingBanner(cb, San(_req.ClosingBannerText)));
                    }

                    col.Item().Element(ComposeSignatureBlock);
                });

                page.Footer().Element(f =>
                {
                    CbsQuestPdfComponents.ComposeStandardFooter(
                        f,
                        San($"बचत ठेव खतावणी - {accountNo} | {periodText}"));
                });
            });
        }

        private void ComposeAccountSummaryCard(IContainer container, float bodyFont, float numFont)
        {
            float labelFont = Math.Max(7.0f, bodyFont - 1.3f);
            float valFont = bodyFont - 0.1f;
            float valNumFont = numFont;

            string schemeDisplay = CbsQuestPdfComponents.CleanMeta(_req.SchemeName);
            if (_req.InterestRate > 0m)
            {
                schemeDisplay = $"{schemeDisplay} ({_req.InterestRate.ToString("0.##", CbsQuestPdfComponents.IndianCulture)}%)";
            }

            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
            {
                t.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(1.25f);
                    c.RelativeColumn(1.65f);
                    c.RelativeColumn(1.30f);
                    c.RelativeColumn(0.95f);
                    c.RelativeColumn(1.15f);
                });

                // 1. Account No + Old No
                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("बचत खाते क्र.").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(CbsQuestPdfComponents.CleanMeta(_req.AccountNo))
                            .Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        if (!string.IsNullOrWhiteSpace(_req.OldAccountNo))
                        {
                            col.Item().Text($"(जुने: {San(_req.OldAccountNo)})")
                                .Style(QuestPdfFontHelper.NumericStyle(labelFont).Bold().FontColor(WarnTextColor));
                        }
                    }),
                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.5f);

                // 2. Customer Name + CIF
                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("खातेदाराचे नाव").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(CbsQuestPdfComponents.CleanMeta(_req.CustomerName))
                            .Bold().FontSize(valFont).FontColor(CbsQuestPdfComponents.TextDark);
                        if (!string.IsNullOrWhiteSpace(_req.CifNo))
                        {
                            col.Item().Text($"CIF: {San(_req.CifNo)}")
                                .Style(QuestPdfFontHelper.NumericStyle(labelFont).FontColor(CbsQuestPdfComponents.TextMuted));
                        }
                    }),
                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.5f);

                // 3. Scheme / Rate
                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("योजना / व्याजदर").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(schemeDisplay)
                            .Bold().FontSize(valFont).FontColor(CbsQuestPdfComponents.TextDark);
                    }),
                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.5f);

                // 4. Minimum Balance
                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Column(col =>
                    {
                        col.Item().AlignRight().Text("किमान शिल्लक मर्यादा").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.MinimumBalance)}")
                            .Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                    }),
                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.5f);

                // 5. Current / Available Balance
                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Column(col =>
                    {
                        col.Item().AlignRight().Text("सध्याची / उपलब्ध बाकी").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.CurrentBalance)}")
                            .Style(QuestPdfFontHelper.NumericStyle(valNumFont + 0.6f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                        col.Item().AlignRight().Text($"उपलब्ध: ₹ {CbsQuestPdfComponents.FmtAmt(_req.AvailableBalance)}")
                            .Style(QuestPdfFontHelper.NumericStyle(labelFont).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                    }),
                    bg: PositiveCardBg, padH: 4f, padV: 2.5f);
            });
        }

        private void ComposeLienWarningStrip(IContainer container, float bodyFont)
        {
            container.Border(0.75f).BorderColor("#F59E0B")
                .Background(OpeningTintBg)
                .PaddingHorizontal(6f).PaddingVertical(2.5f)
                .Text($"तारण बोजा (Lien Marked): ₹ {CbsQuestPdfComponents.FmtAmt(_req.LienAmount)}  |  उपलब्ध काढता येणारी रक्कम: ₹ {CbsQuestPdfComponents.FmtAmt(_req.AvailableBalance)}")
                .Bold().FontSize(Math.Max(7.5f, bodyFont - 0.5f)).FontColor(WarnTextColor);
        }

        private void ComposeTransactionsTable(IContainer container, float hFont, float bFont, float nFont)
        {
            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(1.25f); // दिनांक
                    c.RelativeColumn(4.35f); // तपशील
                    c.RelativeColumn(1.45f); // नावे (Dr)
                    c.RelativeColumn(1.45f); // जमा (Cr)
                    c.RelativeColumn(1.50f); // शिल्लक
                });

                table.Header(hdr =>
                {
                    string[] headers = { "दिनांक", "तपशील (Particulars)", "नावे रक्कम (Dr ₹)", "जमा रक्कम (Cr ₹)", "शिल्लक रक्कम (₹)" };
                    string[] aligns = { "center", "left", "right", "right", "right" };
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
                                box.Text(title).Bold().FontSize(hFont).FontColor(CbsQuestPdfComponents.TextDark);
                            },
                            bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 3.5f, padV: 1.8f);
                    }
                });

                var txs = _req.Transactions ?? new List<SavingKhatavaniPdfTxDto>();
                if (txs.Count == 0)
                {
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(5), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignCenter().Text("या कालावधीत कोणतेही बचत व्यवहार आढळले नाहीत.")
                            .SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                        padH: 4f, padV: 10f);
                }
                else
                {
                    for (int i = 0; i < txs.Count; i++)
                    {
                        var tx = txs[i];
                        bool isOpening = LooksLikeOpeningRow(tx);
                        string? bg = isOpening ? OpeningTintBg : (i % 2 == 1 ? "#FAFBFC" : null);

                        // Date
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(tx.DateText))
                                .Style(isOpening
                                    ? QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)
                                    : QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 3f, padV: 1.0f);

                        // Particulars + optional PassingStatus badge text
                        string normStatus = (tx.PassingStatus ?? string.Empty).Trim();
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignLeft().Text(t =>
                            {
                                var mainSpan = t.Span(CbsQuestPdfComponents.CleanMeta(tx.Particulars))
                                    .FontSize(bFont)
                                    .FontColor(isOpening ? CbsQuestPdfComponents.TextDark : CbsQuestPdfComponents.TextPrimary);
                                if (isOpening) mainSpan.Bold();

                                if (!string.IsNullOrEmpty(normStatus))
                                {
                                    bool isPending = string.Equals(normStatus, "Pending", StringComparison.OrdinalIgnoreCase);
                                    t.Span(isPending ? " [प्रलंबित]" : " [मंजूर]")
                                        .Bold()
                                        .FontSize(Math.Max(6.8f, bFont - 1.2f))
                                        .FontColor(isPending ? WarnTextColor : CbsQuestPdfComponents.ReceiptHeaderText);
                                }
                            }),
                            bg: bg, padH: 3.5f, padV: 1.0f);

                        // Debit (Dr)
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(FmtCellAmt(tx.Debit))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont)
                                    .FontColor(tx.Debit > 0m ? CbsQuestPdfComponents.PaymentHeaderText : CbsQuestPdfComponents.TextDash)
                                    .Bold()),
                            bg: bg, padH: 3.5f, padV: 1.0f);

                        // Credit (Cr)
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(FmtCellAmt(tx.Credit))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont)
                                    .FontColor(tx.Credit > 0m ? CbsQuestPdfComponents.ReceiptHeaderText : CbsQuestPdfComponents.TextDash)
                                    .Bold()),
                            bg: bg, padH: 3.5f, padV: 1.0f);

                        // Balance
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(tx.Balance))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            bg: bg, padH: 3.5f, padV: 1.0f);
                    }
                }

                // Grand Totals Row
                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan(2), 0f, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text("एकूण व्यवहार / अखेर शिल्लक :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDebit)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.PaymentHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCredit)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont + 0.3f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 3.5f, padV: 1.8f);
            });
        }

        private static void ComposeSignatureBlock(IContainer container)
        {
            string[] labels =
            {
                "लिपिक / खतावणी लेखक",
                "लेखापाल / तपासनीस",
                "शाखा व्यवस्थापक / मानद सचिव"
            };

            container.PaddingTop(22f).PaddingHorizontal(20f).Row(r =>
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
