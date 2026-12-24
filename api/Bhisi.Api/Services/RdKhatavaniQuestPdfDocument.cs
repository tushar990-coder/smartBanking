using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class RdKhatavaniPdfTxDto
    {
        public string? SrNoText { get; set; }
        public string? DateText { get; set; }
        public string? VoucherNo { get; set; }
        public string? PassingStatus { get; set; }
        public string? InstallmentNoText { get; set; }
        public string? TransactionType { get; set; } // "Opening" | "InterestCapitalized" | "Accrual" | normal
        public string? Particulars { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
    }

    public class RdKhatavaniPdfScheduleDto
    {
        public int InstallmentNo { get; set; }
        public string? DueDateText { get; set; }
        public decimal ExpectedAmount { get; set; }
        public string? PaidDateText { get; set; }
        public decimal PaidAmount { get; set; }
        public int OverdueDays { get; set; }
        public decimal PenaltyCharged { get; set; }
        public string? VoucherNo { get; set; }
        public string? PassingStatus { get; set; }
        public string? Status { get; set; } // "Paid" | "Overdue" | "Pending"
    }

    public class RdKhatavaniPdfRequestDto
    {
        // Society
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }

        // Mode & Page
        public string ReportView { get; set; } = "ledger"; // "ledger" | "schedule"
        public string Format { get; set; } = "A4"; // "A4" | "Legal"
        public string Orientation { get; set; } = "portrait"; // "portrait" | "landscape"

        // Account Summary
        public string? AccountNo { get; set; }
        public string? OldAccountNo { get; set; }
        public string? CustomerName { get; set; }
        public string? CifNo { get; set; }
        public string? SchemeName { get; set; }
        public decimal InterestRate { get; set; }
        public string? InterestMethod { get; set; }
        public string? InterestPostingMethod { get; set; }
        public decimal InstallmentAmount { get; set; }
        public int DurationMonths { get; set; }
        public string? MaturityDateText { get; set; }
        public decimal MaturityAmount { get; set; }
        public int TotalPaidInstallments { get; set; }
        public string? StatusText { get; set; }
        public decimal TotalProvisionedInterest { get; set; }
        public decimal TotalCapitalizedInterest { get; set; }
        public decimal ClosingBalance { get; set; }

        // Ledger Data
        public List<RdKhatavaniPdfTxDto> Transactions { get; set; } = new();
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }

        // Schedule Data
        public List<RdKhatavaniPdfScheduleDto> Schedules { get; set; } = new();
        public decimal TotalExpected { get; set; }
        public decimal TotalPaid { get; set; }
        public decimal TotalPenalty { get; set; }

        public string? ClosingBannerText { get; set; }
    }

    /// <summary>
    /// Executive banking QuestPDF document for Recurring Deposit Khatavani / Ledger
    /// and Installment Due &amp; Recovery Schedule.
    /// Strictly uses soft printer-friendly pastel shades, BorderLeft in QuestPDF Layers,
    /// and QuestPdfFontHelper.SanitizePdfText for emoji/symbol safety.
    /// </summary>
    public class RdKhatavaniQuestPdfDocument : IDocument
    {
        private readonly RdKhatavaniPdfRequestDto _req;

        private const string OpeningTintBg = "#FFFBEB";
        private const string CapIntTintBg = "#ECFDF5";
        private const string PositiveCardBg = "#F0FDF4";
        private const string WarnTextColor = "#92400E";
        private const string OverdueTextColor = "#B91C1C";

        public RdKhatavaniQuestPdfDocument(RdKhatavaniPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string San(string? val) => QuestPdfFontHelper.SanitizePdfText(val);

        private static string FmtCellAmt(decimal val) =>
            val == 0m ? "-" : CbsQuestPdfComponents.FmtAmt(val);

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isLandscape = string.Equals(_req.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = !isLandscape;
            bool isSchedule = string.Equals(_req.ReportView?.Trim(), "schedule", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 10f : 12f;
            float marginV = 10f;

            float headerFont = isPortrait ? 8.0f : 8.8f;
            float bodyFont = isPortrait ? 7.8f : 8.6f;
            float numFont = isPortrait ? 7.5f : 8.3f;

            string periodText = $"{CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)}";
            string accountNo = CbsQuestPdfComponents.CleanMeta(_req.AccountNo);
            string reportTitle = isSchedule
                ? "आरडी हप्ता वेळापत्रक (RD SCHEDULE)"
                : "आवर्ती ठेव खतावणी (RD LEDGER)";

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
                        reportTitle,
                        "खाते क्र.",
                        accountNo,
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(4f).Column(col =>
                {
                    col.Item().Element(c => ComposeAccountSummaryCard(c, bodyFont, numFont));

                    col.Item().PaddingTop(4f).Element(t =>
                    {
                        if (isSchedule)
                            ComposeScheduleTable(t, headerFont, bodyFont, numFont);
                        else
                            ComposeLedgerTable(t, headerFont, bodyFont, numFont);
                    });

                    if (!string.IsNullOrWhiteSpace(_req.ClosingBannerText))
                    {
                        col.Item().PaddingTop(4f).Element(cb =>
                            CbsQuestPdfComponents.ComposeClosingBanner(cb, San(_req.ClosingBannerText)));
                    }

                    col.Item().Element(ComposeSignatureBlock);
                });

                page.Footer().Element(f =>
                {
                    string footerLeft = isSchedule
                        ? $"आरडी हप्ता वेळापत्रक - {accountNo} | {periodText}"
                        : $"आवर्ती ठेव खतावणी - {accountNo} | {periodText}";
                    CbsQuestPdfComponents.ComposeStandardFooter(f, San(footerLeft));
                });
            });
        }

        private void ComposeAccountSummaryCard(IContainer container, float bodyFont, float numFont)
        {
            float labelFont = Math.Max(6.5f, bodyFont - 1.2f);
            float valFont = bodyFont;
            float valNumFont = numFont + 0.1f;

            string schemeDisplay = CbsQuestPdfComponents.CleanMeta(_req.SchemeName ?? "आवर्ती ठेव");
            if (_req.InterestRate > 0m)
            {
                string method = string.IsNullOrWhiteSpace(_req.InterestMethod) ? "Flat" : San(_req.InterestMethod);
                schemeDisplay = $"{schemeDisplay} ({_req.InterestRate.ToString("0.##", CbsQuestPdfComponents.IndianCulture)}% {method})";
            }

            bool isCapitalize = string.Equals(_req.InterestPostingMethod?.Trim(), "CapitalizeToPrincipal", StringComparison.OrdinalIgnoreCase);
            bool hasIntRow = _req.TotalProvisionedInterest > 0m || _req.TotalCapitalizedInterest > 0m;

            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Column(box =>
            {
                box.Item().Table(t =>
                {
                    t.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(1.15f);
                        c.RelativeColumn(1.35f);
                        c.RelativeColumn(1.35f);
                        c.RelativeColumn(1.10f);
                    });

                    // Row 1 Cell 1: RD Account No + Old No
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("आरडी खाते क्र.").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text(CbsQuestPdfComponents.CleanMeta(_req.AccountNo))
                                .Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                            if (!string.IsNullOrWhiteSpace(_req.OldAccountNo))
                            {
                                col.Item().Text($"(जुने: {San(_req.OldAccountNo)})")
                                    .Style(QuestPdfFontHelper.NumericStyle(labelFont).Bold().FontColor(WarnTextColor));
                            }
                        }),
                        bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.2f);

                    // Row 1 Cell 2: Customer Name + CIF
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                        0.5f, CbsQuestPdfComponents.DetailHairlineColor,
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
                        bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.2f);

                    // Row 1 Cell 3: Scheme / Rate + Posting Method badge text
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                        0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("योजना / व्याजदर").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text(txt =>
                            {
                                txt.Span(schemeDisplay).Bold().FontSize(valFont - 0.1f).FontColor(CbsQuestPdfComponents.TextDark);
                                txt.Span(isCapitalize ? " [मुद्दलात जमा]" : " [देणे व्याज तरतूद]")
                                    .Bold()
                                    .FontSize(Math.Max(6.0f, labelFont - 0.2f))
                                    .FontColor(isCapitalize ? CbsQuestPdfComponents.ReceiptHeaderText : WarnTextColor);
                            });
                        }),
                        bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.2f);

                    // Row 1 Cell 4: Closing RD Balance
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                        0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignRight().Column(col =>
                        {
                            col.Item().AlignRight().Text("सध्याची आरडी ठेव बाकी").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}")
                                .Style(QuestPdfFontHelper.NumericStyle(valNumFont + 0.7f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                        }),
                        bg: PositiveCardBg, padH: 4f, padV: 2.2f);

                    // Row 2 Cell 1: Installment Amount
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("मासिक हप्ता").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.InstallmentAmount)}")
                                .Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        }), padH: 4f, padV: 2.2f);

                    // Row 2 Cell 2: Duration / Maturity Date
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                        0f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("कालावधी / मुदतपूर्ती").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text($"{_req.DurationMonths} महिने (मुदत: {CbsQuestPdfComponents.FmtDate(_req.MaturityDateText)})")
                                .Style(QuestPdfFontHelper.NumericStyle(valNumFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        }), padH: 4f, padV: 2.2f);

                    // Row 2 Cell 3: Maturity Amount
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                        0f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("परिपक्वता देय रक्कम").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.MaturityAmount)}")
                                .Style(QuestPdfFontHelper.NumericStyle(valNumFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        }), padH: 4f, padV: 2.2f);

                    // Row 2 Cell 4: Installments Paid / Status
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                        0f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignRight().Column(col =>
                        {
                            col.Item().AlignRight().Text("हप्ते भरणा / स्थिती").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().AlignRight().Text($"{_req.TotalPaidInstallments} / {_req.DurationMonths} ({CbsQuestPdfComponents.CleanMeta(_req.StatusText ?? "सुरू")})")
                                .Style(QuestPdfFontHelper.NumericStyle(valNumFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        }), padH: 4f, padV: 2.2f);
                });

                if (hasIntRow)
                {
                    box.Item().BorderTop(0.6f).BorderColor(CbsQuestPdfComponents.DetailHairlineColor)
                        .Background(CbsQuestPdfComponents.TotalSubBg)
                        .PaddingHorizontal(5f).PaddingVertical(2.0f)
                        .Row(r =>
                        {
                            r.RelativeItem().Text(t =>
                            {
                                t.Span("एकूण देणे व्याज तरतूद : ").SemiBold().FontSize(labelFont + 0.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                                t.Span($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalProvisionedInterest)}")
                                    .Style(QuestPdfFontHelper.NumericStyle(valNumFont - 0.1f).Bold().FontColor(WarnTextColor));
                            });
                            r.RelativeItem().AlignRight().Text(t =>
                            {
                                t.Span("एकूण मुद्दलात जमा व्याज : ").SemiBold().FontSize(labelFont + 0.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                                t.Span($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCapitalizedInterest)}")
                                    .Style(QuestPdfFontHelper.NumericStyle(valNumFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                            });
                        });
                }
            });
        }

        private void ComposeLedgerTable(IContainer container, float hFont, float bFont, float nFont)
        {
            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(0.45f); // अ.क्र.
                    c.RelativeColumn(1.10f); // दिनांक
                    c.RelativeColumn(1.45f); // व्हाउचर क्र.
                    c.RelativeColumn(0.80f); // हप्ता क्र.
                    c.RelativeColumn(2.70f); // तपशील
                    c.RelativeColumn(1.10f); // नावे
                    c.RelativeColumn(1.10f); // जमा
                    c.RelativeColumn(1.20f); // शिल्लक
                });

                table.Header(hdr =>
                {
                    string[] headers =
                    {
                        "अ.क्र.", "दिनांक", "व्हाउचर क्र.", "हप्ता क्र.",
                        "तपशील (Particulars)", "नावे (Dr ₹)", "जमा (Cr ₹)", "शिल्लक (₹)"
                    };
                    string[] aligns = { "center", "center", "center", "center", "left", "right", "right", "right" };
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
                            bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.5f, padV: 1.8f);
                    }
                });

                var txs = _req.Transactions ?? new List<RdKhatavaniPdfTxDto>();
                if (txs.Count == 0)
                {
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(8), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignCenter().Text("या कालावधीत कोणतेही आवर्ती ठेव व्यवहार आढळले नाहीत.")
                            .SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                        padH: 4f, padV: 10f);
                }
                else
                {
                    for (int i = 0; i < txs.Count; i++)
                    {
                        var tx = txs[i];
                        string tType = (tx.TransactionType ?? string.Empty).Trim();
                        bool isOpening = string.Equals(tType, "Opening", StringComparison.OrdinalIgnoreCase);
                        bool isCapInt = string.Equals(tType, "InterestCapitalized", StringComparison.OrdinalIgnoreCase);
                        bool isProvInt = string.Equals(tType, "Accrual", StringComparison.OrdinalIgnoreCase);

                        string? bg = isOpening || isProvInt ? OpeningTintBg : isCapInt ? CapIntTintBg : (i % 2 == 1 ? "#FAFBFC" : null);

                        // Sr No
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(isOpening ? "-" : (string.IsNullOrWhiteSpace(tx.SrNoText) ? (i + 1).ToString() : San(tx.SrNoText)))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 2f, padV: 1.0f);

                        // Date
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(tx.DateText))
                                .Style(isOpening
                                    ? QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)
                                    : QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 2f, padV: 1.0f);

                        // Voucher No + passing status (inline single line)
                        string normStatus = (tx.PassingStatus ?? string.Empty).Trim();
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(t =>
                            {
                                t.ClampLines(1, "…");
                                t.Span(CbsQuestPdfComponents.CleanMeta(tx.VoucherNo))
                                    .Style(QuestPdfFontHelper.NumericStyle(Math.Max(6.4f, nFont - 0.3f)).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                if (!string.IsNullOrEmpty(normStatus))
                                {
                                    bool isPending = string.Equals(normStatus, "Pending", StringComparison.OrdinalIgnoreCase);
                                    t.Span(isPending ? " [प्रलंबित]" : " [मंजूर]")
                                        .Style(QuestPdfFontHelper.DefaultStyle(Math.Max(5.9f, bFont - 1.5f)).Bold()
                                            .FontColor(isPending ? WarnTextColor : CbsQuestPdfComponents.ReceiptHeaderText));
                                }
                            }),
                            bg: bg, padH: 2f, padV: 1.0f);

                        // Installment No
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(tx.InstallmentNoText))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont - 0.2f).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 2f, padV: 1.0f);

                        // Particulars + optional tags
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignLeft().Text(t =>
                            {
                                t.ClampLines(1, "…");
                                if (isCapInt)
                                {
                                    t.Span("[मुद्दलात जमा] ").Style(QuestPdfFontHelper.DefaultStyle(Math.Max(6.2f, bFont - 1.1f)).Bold()
                                        .FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                                }
                                else if (isProvInt)
                                {
                                    t.Span("[व्याज तरतूद] ").Style(QuestPdfFontHelper.DefaultStyle(Math.Max(6.2f, bFont - 1.1f)).Bold()
                                        .FontColor(WarnTextColor));
                                }
                                var main = t.Span(CbsQuestPdfComponents.CleanMeta(tx.Particulars))
                                    .Style(QuestPdfFontHelper.DefaultStyle(bFont).FontColor(isOpening ? CbsQuestPdfComponents.TextDark : CbsQuestPdfComponents.TextPrimary));
                                if (isOpening) main.Bold();
                            }),
                            bg: bg, padH: 3f, padV: 1.0f);

                        // Debit
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(FmtCellAmt(tx.Debit))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold()
                                    .FontColor(tx.Debit > 0m ? CbsQuestPdfComponents.PaymentHeaderText : CbsQuestPdfComponents.TextDash)),
                            bg: bg, padH: 2.5f, padV: 1.0f);

                        // Credit
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(FmtCellAmt(tx.Credit))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold()
                                    .FontColor(tx.Credit > 0m ? CbsQuestPdfComponents.ReceiptHeaderText : CbsQuestPdfComponents.TextDash)),
                            bg: bg, padH: 2.5f, padV: 1.0f);

                        // Balance
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(tx.Balance))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            bg: bg, padH: 2.5f, padV: 1.0f);
                    }
                }

                // Totals Row
                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan(5), 0f, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text("एकूण व्यवहार / अखेर शिल्लक :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDebit)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.PaymentHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCredit)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont + 0.3f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 2.5f, padV: 1.8f);
            });
        }

        private void ComposeScheduleTable(IContainer container, float hFont, float bFont, float nFont)
        {
            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(0.65f); // हप्ता क्र.
                    c.RelativeColumn(1.15f); // देय दिनांक
                    c.RelativeColumn(1.15f); // अपेक्षित हप्ता
                    c.RelativeColumn(1.15f); // भरणा दिनांक
                    c.RelativeColumn(1.15f); // भरलेली रक्कम
                    c.RelativeColumn(0.90f); // विलंब दिवस
                    c.RelativeColumn(1.00f); // दंड
                    c.RelativeColumn(2.15f); // व्हाउचर क्र. व स्थिती
                });

                table.Header(hdr =>
                {
                    string[] headers =
                    {
                        "हप्ता क्र.", "देय दिनांक", "अपेक्षित हप्ता (₹)", "भरणा दिनांक",
                        "भरलेली रक्कम (₹)", "विलंब दिवस", "दंड (₹)", "व्हाउचर क्र. व स्थिती"
                    };
                    string[] aligns = { "center", "center", "right", "center", "right", "center", "right", "center" };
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
                                box.Text(title).Bold().FontSize(hFont).FontColor(CbsQuestPdfComponents.TextDark);
                            },
                            bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.5f, padV: 1.8f);
                    }
                });

                var rows = _req.Schedules ?? new List<RdKhatavaniPdfScheduleDto>();
                if (rows.Count == 0)
                {
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(8), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignCenter().Text("हप्ता वेळापत्रक माहिती उपलब्ध नाही.")
                            .SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                        padH: 4f, padV: 10f);
                }
                else
                {
                    for (int i = 0; i < rows.Count; i++)
                    {
                        var s = rows[i];
                        bool isPaid = string.Equals(s.Status, "Paid", StringComparison.OrdinalIgnoreCase);
                        bool isOverdue = string.Equals(s.Status, "Overdue", StringComparison.OrdinalIgnoreCase);
                        string? bg = isOverdue ? "#FEF2F2" : (i % 2 == 1 ? "#FAFBFC" : null);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text($"#{s.InstallmentNo}")
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            bg: bg, padH: 2f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(s.DueDateText))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 2f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(s.ExpectedAmount))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 2.5f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(s.PaidDateText))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 2f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(FmtCellAmt(s.PaidAmount))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold()
                                    .FontColor(s.PaidAmount > 0m ? CbsQuestPdfComponents.ReceiptHeaderText : CbsQuestPdfComponents.TextDash)),
                            bg: bg, padH: 2.5f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(s.OverdueDays > 0 ? $"{s.OverdueDays} दिवस" : "-")
                                .Style(QuestPdfFontHelper.NumericStyle(nFont - 0.1f)
                                    .FontColor(s.OverdueDays > 0 ? OverdueTextColor : CbsQuestPdfComponents.TextDash)
                                    .Bold()),
                            bg: bg, padH: 2f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(FmtCellAmt(s.PenaltyCharged))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold()
                                    .FontColor(s.PenaltyCharged > 0m ? OverdueTextColor : CbsQuestPdfComponents.TextDash)),
                            bg: bg, padH: 2.5f, padV: 1.0f);

                        string statusLabel = isPaid ? "(जमा)" : isOverdue ? "(थकीत)" : "(प्रलंबित)";
                        string statusColor = isPaid ? CbsQuestPdfComponents.ReceiptHeaderText : isOverdue ? OverdueTextColor : CbsQuestPdfComponents.TextMuted;
                        string normPass = (s.PassingStatus ?? string.Empty).Trim();

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(t =>
                            {
                                t.ClampLines(1, "…");
                                string vch = CbsQuestPdfComponents.CleanMeta(s.VoucherNo);
                                if (vch != "-")
                                {
                                    t.Span(vch)
                                        .Style(QuestPdfFontHelper.NumericStyle(Math.Max(6.4f, nFont - 0.3f)).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                    if (!string.IsNullOrEmpty(normPass) && string.Equals(normPass, "Pending", StringComparison.OrdinalIgnoreCase))
                                    {
                                        t.Span(" [प्रलंबित]")
                                            .Style(QuestPdfFontHelper.DefaultStyle(Math.Max(5.9f, bFont - 1.5f)).Bold().FontColor(WarnTextColor));
                                    }
                                    t.Span(" ");
                                }
                                t.Span(statusLabel)
                                    .Style(QuestPdfFontHelper.DefaultStyle(Math.Max(6.2f, bFont - 1.0f)).Bold().FontColor(statusColor));
                            }),
                            bg: bg, padH: 2f, padV: 1.0f);
                    }
                }

                // Schedule Totals Row
                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan(2), 0f, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text("एकूण बेरीज :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalExpected)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignCenter().Text("-").Style(QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextDash)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalPaid)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 2.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignCenter().Text("-").Style(QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextDash)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text(_req.TotalPenalty > 0m ? $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalPenalty)}" : "-")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold()
                            .FontColor(_req.TotalPenalty > 0m ? OverdueTextColor : CbsQuestPdfComponents.TextDash)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignCenter().Text("-").Style(QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextDash)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2f, padV: 1.8f);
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
