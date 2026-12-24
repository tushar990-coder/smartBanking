using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class PigmyKhatavaniPdfTxDto
    {
        public string? SrNoText { get; set; }
        public string? TransactionDateText { get; set; }
        public string? ValueDateText { get; set; }
        public string? ReferenceId { get; set; }
        public string? PassingStatus { get; set; }
        public string? TransactionType { get; set; }
        public bool IsInterest { get; set; }
        public string? Particulars { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
    }

    public class PigmyKhatavaniPdfRequestDto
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

        public string? AccountNo { get; set; }
        public string? OldAccountNo { get; set; }
        public string? CustomerName { get; set; }
        public string? CifNo { get; set; }
        public string? AgentName { get; set; }
        public string? AgentCode { get; set; }
        public decimal DailyDepositAmount { get; set; }
        public string? SchemeName { get; set; }
        public decimal InterestRate { get; set; }
        public string? InterestPostingMethod { get; set; }
        public string? OpeningDateText { get; set; }
        public string? MaturityDateText { get; set; }
        public string? StatusText { get; set; }

        public string? TotalInterestLabel { get; set; }
        public decimal TotalInterestAmount { get; set; }
        public string? PeriodInterestLabel { get; set; }
        public decimal PeriodInterestAmount { get; set; }
        public decimal PeriodCollectionDeposits { get; set; }
        public decimal PeriodTotalDebit { get; set; }
        public decimal ClosingBalance { get; set; }

        public List<PigmyKhatavaniPdfTxDto> Transactions { get; set; } = new();
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public string? ClosingBannerText { get; set; }
    }

    /// <summary>
    /// Executive banking QuestPDF document for Pigmy Deposit Khatavani / Ledger.
    /// Strictly enforces compact SINGLE-LINE rows (ClampLines(1, "…"), LineHeight 1.12/1.08, padV 0.95f),
    /// soft printer-friendly pastel shades, BorderLeft in Layers, and SanitizePdfText.
    /// </summary>
    public class PigmyKhatavaniQuestPdfDocument : IDocument
    {
        private readonly PigmyKhatavaniPdfRequestDto _req;

        private const string OpeningTintBg = "#FFFBEB";
        private const string InterestTintBg = "#ECFDF5";
        private const string PositiveCardBg = "#F0FDF4";
        private const string WarnTextColor = "#92400E";

        public PigmyKhatavaniQuestPdfDocument(PigmyKhatavaniPdfRequestDto req)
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

            var txs = _req.Transactions ?? new List<PigmyKhatavaniPdfTxDto>();
            bool hasPassingCol = txs.Any(t => !string.IsNullOrWhiteSpace(t.PassingStatus));

            float marginH = isPortrait ? 9.5f : 12f;
            float marginV = 9f;

            float headerFont = isPortrait ? (hasPassingCol ? 7.4f : 7.7f) : 8.7f;
            float bodyFont = isPortrait ? (hasPassingCol ? 7.2f : 7.5f) : 8.5f;
            float numFont = isPortrait ? (hasPassingCol ? 7.0f : 7.2f) : 8.2f;

            string periodText = $"{CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)}";
            string accountNo = CleanSingle(_req.AccountNo);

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
                        "पिग्मी ठेव खतावणी (PIGMY LEDGER)",
                        "खाते क्र.",
                        accountNo,
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(3.5f).Column(col =>
                {
                    col.Item().Element(c => ComposeSummaryCard(c, bodyFont, numFont));
                    col.Item().PaddingTop(3.5f).Element(t => ComposeLedgerTable(t, txs, hasPassingCol, headerFont, bodyFont, numFont));

                    if (!string.IsNullOrWhiteSpace(_req.ClosingBannerText))
                    {
                        col.Item().PaddingTop(4f).Element(cb =>
                            CbsQuestPdfComponents.ComposeClosingBanner(cb, San(_req.ClosingBannerText)));
                    }

                    col.Item().Element(ComposeSignatureBlock);
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, San($"पिग्मी ठेव खतावणी - {accountNo} | {periodText}")));
            });
        }

        private void ComposeSummaryCard(IContainer container, float bodyFont, float numFont)
        {
            float labelFont = Math.Max(6.2f, bodyFont - 1.1f);
            float valFont = bodyFont;
            float valNumFont = numFont + 0.1f;

            string agentDisplay = CleanSingle(_req.AgentName);
            if (!string.IsNullOrWhiteSpace(_req.AgentCode))
                agentDisplay = $"{agentDisplay} ({San(_req.AgentCode)})";

            string schemeDisplay = CleanSingle(_req.SchemeName ?? "पिग्मी ठेव");
            if (_req.InterestRate > 0m)
                schemeDisplay = $"{schemeDisplay} ({_req.InterestRate.ToString("0.##", CbsQuestPdfComponents.IndianCulture)}%)";
            bool isProvision = string.Equals(_req.InterestPostingMethod?.Trim(), "ProvisionToPayable", StringComparison.OrdinalIgnoreCase);

            string openMatDisplay = CbsQuestPdfComponents.FmtDate(_req.OpeningDateText);
            if (!string.IsNullOrWhiteSpace(_req.MaturityDateText) && _req.MaturityDateText != "-")
                openMatDisplay = $"{openMatDisplay} ({CbsQuestPdfComponents.FmtDate(_req.MaturityDateText)})";

            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
            {
                t.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(1.15f);
                    c.RelativeColumn(1.40f);
                    c.RelativeColumn(1.30f);
                    c.RelativeColumn(1.10f);
                });

                // Row 1
                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("पिग्मी खाते क्र.").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(txt =>
                        {
                            txt.ClampLines(1, "…");
                            txt.Span(CleanSingle(_req.AccountNo)).Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                            if (!string.IsNullOrWhiteSpace(_req.OldAccountNo))
                                txt.Span($" (जुने: {San(_req.OldAccountNo)})").Style(QuestPdfFontHelper.NumericStyle(labelFont).Bold().FontColor(WarnTextColor));
                        });
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.7f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("खातेदाराचे नाव").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(txt =>
                        {
                            txt.ClampLines(1, "…");
                            txt.Span(CleanSingle(_req.CustomerName)).Style(QuestPdfFontHelper.DefaultStyle(valFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                            if (!string.IsNullOrWhiteSpace(_req.CifNo))
                                txt.Span($" [{San(_req.CifNo)}]").Style(QuestPdfFontHelper.NumericStyle(labelFont).FontColor(CbsQuestPdfComponents.TextMuted));
                        });
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.7f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("प्रतिनिधी (Agent)").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(txt =>
                        {
                            txt.ClampLines(1, "…");
                            txt.Span(agentDisplay).Style(QuestPdfFontHelper.DefaultStyle(valFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        });
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.7f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.AlignRight().Column(col =>
                    {
                        col.Item().AlignRight().Text("सध्याची पिग्मी ठेव बाकी").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}")
                            .Style(QuestPdfFontHelper.NumericStyle(valNumFont + 0.6f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                    }), bg: PositiveCardBg, padH: 3.5f, padV: 1.7f);

                // Row 2
                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("दैनिक ठेव हप्ता").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.DailyDepositAmount)}")
                            .Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                    }), padH: 3.5f, padV: 1.6f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("योजना / व्याजदर").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(txt =>
                        {
                            txt.ClampLines(1, "…");
                            txt.Span(schemeDisplay).Style(QuestPdfFontHelper.DefaultStyle(valFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                            txt.Span(isProvision ? " [व्याज तरतूद]" : " [मुद्दलात जमा]")
                                .Style(QuestPdfFontHelper.DefaultStyle(Math.Max(5.8f, labelFont - 0.2f)).Bold()
                                    .FontColor(isProvision ? WarnTextColor : CbsQuestPdfComponents.ReceiptHeaderText));
                        });
                    }), padH: 3.5f, padV: 1.6f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("सुरू दि. / मुदत").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(txt =>
                        {
                            txt.ClampLines(1, "…");
                            txt.Span(openMatDisplay).Style(QuestPdfFontHelper.NumericStyle(valNumFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        });
                    }), padH: 3.5f, padV: 1.6f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.AlignRight().Column(col =>
                    {
                        col.Item().AlignRight().Text("खाते स्थिती").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().AlignRight().Text(CleanSingle(_req.StatusText ?? "सुरू"))
                            .Bold().FontSize(valFont - 0.1f).FontColor(CbsQuestPdfComponents.ReceiptHeaderText);
                    }), padH: 3.5f, padV: 1.6f);

                // Row 3 (Interest & Collection Strip)
                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(txt =>
                    {
                        txt.ClampLines(1, "…");
                        txt.Span($"{CleanSingle(_req.TotalInterestLabel ?? "एकूण व्याज")}: ").Style(QuestPdfFontHelper.DefaultStyle(labelFont).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                        txt.Span($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalInterestAmount)}").Style(QuestPdfFontHelper.NumericStyle(valNumFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.5f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(txt =>
                    {
                        txt.ClampLines(1, "…");
                        txt.Span($"{CleanSingle(_req.PeriodInterestLabel ?? "कालावधीतील व्याज")}: ").Style(QuestPdfFontHelper.DefaultStyle(labelFont).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                        txt.Span($"₹ {CbsQuestPdfComponents.FmtAmt(_req.PeriodInterestAmount)}").Style(QuestPdfFontHelper.NumericStyle(valNumFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.5f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(txt =>
                    {
                        txt.ClampLines(1, "…");
                        txt.Span("संकलन ठेवी: ").Style(QuestPdfFontHelper.DefaultStyle(labelFont).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                        txt.Span($"₹ {CbsQuestPdfComponents.FmtAmt(_req.PeriodCollectionDeposits)}").Style(QuestPdfFontHelper.NumericStyle(valNumFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.5f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.AlignRight().Text(txt =>
                    {
                        txt.ClampLines(1, "…");
                        txt.Span("एकूण उचल (Dr): ").Style(QuestPdfFontHelper.DefaultStyle(labelFont).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                        txt.Span($"₹ {CbsQuestPdfComponents.FmtAmt(_req.PeriodTotalDebit)}").Style(QuestPdfFontHelper.NumericStyle(valNumFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.PaymentHeaderText));
                    }), bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 1.5f);
            });
        }

        private void ComposeLedgerTable(
            IContainer container,
            List<PigmyKhatavaniPdfTxDto> txs,
            bool hasPassingCol,
            float hFont,
            float bFont,
            float nFont)
        {
            uint totalCols = (uint)(hasPassingCol ? 9 : 8);
            uint leadSpan = totalCols - 3;

            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(0.42f); // अ.क्र.
                    c.RelativeColumn(0.98f); // व्यवहार दि.
                    c.RelativeColumn(0.98f); // वसुली दि.
                    c.RelativeColumn(1.18f); // संदर्भ / पावती क्र.
                    if (hasPassingCol)
                        c.RelativeColumn(0.68f); // स्थिती
                    c.RelativeColumn(2.65f); // तपशील
                    c.RelativeColumn(1.00f); // नावे
                    c.RelativeColumn(1.00f); // जमा
                    c.RelativeColumn(1.10f); // शिल्लक
                });

                table.Header(hdr =>
                {
                    var headers = new List<(string Label, string Align)>
                    {
                        ("अ.क्र.", "center"),
                        ("व्यवहार दि.", "center"),
                        ("वसुली दि.", "center"),
                        ("संदर्भ / पावती क्र.", "center")
                    };
                    if (hasPassingCol) headers.Add(("स्थिती", "center"));
                    headers.Add(("तपशील (Particulars)", "left"));
                    headers.Add(("नावे (Dr ₹)", "right"));
                    headers.Add(("जमा (Cr ₹)", "right"));
                    headers.Add(("शिल्लक (₹)", "right"));

                    for (int i = 0; i < headers.Count; i++)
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
                            bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.2f, padV: 1.8f);
                    }
                });

                if (txs.Count == 0)
                {
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(totalCols), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignCenter().Text("या कालावधीत कोणतेही पिग्मी व्यवहार आढळले नाहीत.")
                            .SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                        padH: 4f, padV: 10f);
                }
                else
                {
                    int seq = 0;
                    for (int i = 0; i < txs.Count; i++)
                    {
                        var tx = txs[i];
                        string tType = (tx.TransactionType ?? string.Empty).Trim();
                        bool isOpening = string.Equals(tType, "OPENING_BALANCE", StringComparison.OrdinalIgnoreCase)
                                         || string.Equals(tType, "Opening", StringComparison.OrdinalIgnoreCase);
                        bool isInterest = tx.IsInterest || string.Equals(tType, "INTEREST", StringComparison.OrdinalIgnoreCase);
                        bool isProvision = string.Equals(tType, "INTEREST_PROVISION", StringComparison.OrdinalIgnoreCase);

                        string? bg = isOpening ? OpeningTintBg : isInterest ? InterestTintBg : isProvision ? OpeningTintBg : (i % 2 == 1 ? "#FAFBFC" : null);
                        string sr = isOpening ? "-" : (!string.IsNullOrWhiteSpace(tx.SrNoText) ? San(tx.SrNoText) : (++seq).ToString());

                        AddSingleCell(table, 0f, sr, "center", true, bFont, nFont, bg, isOpening);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(tx.TransactionDateText), "center", true, bFont, nFont, bg, isOpening);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, isOpening ? "-" : CleanSingle(tx.ValueDateText), "center", true, bFont, nFont, bg, isOpening);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CleanSingle(tx.ReferenceId), "center", true, bFont - 0.1f, nFont - 0.2f, bg, true);

                        if (hasPassingCol)
                        {
                            string ps = (tx.PassingStatus ?? string.Empty).Trim();
                            string psText = string.IsNullOrEmpty(ps) ? "-" : (string.Equals(ps, "Pending", StringComparison.OrdinalIgnoreCase) ? "प्रलंबित" : "मंजूर");
                            string psColor = string.IsNullOrEmpty(ps) ? CbsQuestPdfComponents.TextDash : (string.Equals(ps, "Pending", StringComparison.OrdinalIgnoreCase) ? WarnTextColor : CbsQuestPdfComponents.ReceiptHeaderText);
                            AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, psText, "center", false, Math.Max(6.1f, bFont - 0.7f), nFont, bg, !string.IsNullOrEmpty(ps), psColor);
                        }

                        // Particulars with inline tag
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignLeft().Text(t =>
                            {
                                t.ClampLines(1, "…");
                                if (isInterest)
                                    t.Span("[व्याज जमा] ").Style(QuestPdfFontHelper.DefaultStyle(Math.Max(6.0f, bFont - 0.8f)).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                                else if (isProvision)
                                    t.Span("[व्याज तरतूद] ").Style(QuestPdfFontHelper.DefaultStyle(Math.Max(6.0f, bFont - 0.8f)).Bold().FontColor(WarnTextColor));

                                var st = QuestPdfFontHelper.DefaultStyle(bFont).FontColor(isOpening ? CbsQuestPdfComponents.TextDark : CbsQuestPdfComponents.TextPrimary);
                                t.Span(CleanSingle(tx.Particulars)).Style(isOpening ? st.Bold() : st);
                            }),
                            bg: bg, padH: 2.5f, padV: 0.95f);

                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, FmtCellAmt(tx.Debit), "right", true, bFont, nFont, bg, tx.Debit > 0m,
                            tx.Debit > 0m ? CbsQuestPdfComponents.PaymentHeaderText : CbsQuestPdfComponents.TextDash);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, FmtCellAmt(tx.Credit), "right", true, bFont, nFont, bg, tx.Credit > 0m,
                            tx.Credit > 0m ? CbsQuestPdfComponents.ReceiptHeaderText : CbsQuestPdfComponents.TextDash);
                        AddSingleCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(tx.Balance), "right", true, bFont, nFont, bg, true);
                    }
                }

                // Totals Row
                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan(leadSpan), 0f, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text("एकूण व्यवहार / अखेर शिल्लक :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 1.8f);

                AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDebit)}", nFont, CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.PaymentHeaderText);
                AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCredit)}", nFont, CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.ReceiptHeaderText);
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
                bg: bg, padH: 2.2f, padV: 0.95f);
        }

        private static void AddTotalCell(TableDescriptor table, string text, float nFont, string bg, string color)
        {
            CbsQuestPdfComponents.StyledCell(
                table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c => c.AlignRight().Text(text).Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(color)),
                topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: bg, padH: 2.2f, padV: 1.8f);
        }

        private static void ComposeSignatureBlock(IContainer container)
        {
            string[] labels =
            {
                "लिपिक / खतावणी लेखक",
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
