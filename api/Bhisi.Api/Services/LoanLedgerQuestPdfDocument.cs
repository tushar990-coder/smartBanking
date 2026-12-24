using System;
using System.Collections.Generic;
using System.Linq;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class LoanLedgerPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public bool IsConsolidated { get; set; }
        public bool ShowInstallmentChart { get; set; }
        public string SignatureMode { get; set; } = "3-tier";
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "landscape";
        public List<LoanLedgerPdfLoanBlockDto> Loans { get; set; } = new();
        public List<LoanLedgerPdfEndSummaryRowDto> EndSummaryRows { get; set; } = new();
        public string? SingleLoanInterestNote { get; set; }
        public string? ClosingBannerText { get; set; }
    }

    public class LoanLedgerPdfLoanBlockDto
    {
        public string? LoanType { get; set; }
        public string? LoanAccountNo { get; set; }
        public string? LegacyAccountNumber { get; set; }
        public string? StatusText { get; set; }
        public string? MemberName { get; set; }
        public string? CifNo { get; set; }
        public string? LegacyCustomerNo { get; set; }
        public string? MobileNo { get; set; }
        public string? AadhaarNo { get; set; }
        public string? PanNo { get; set; }
        public decimal SanctionedAmount { get; set; }
        public decimal InterestRate { get; set; }
        public string? DisbursementDate { get; set; }
        public string? MaturityDate { get; set; }
        public int DurationMonths { get; set; }
        public decimal InstallmentAmount { get; set; }
        public string? InstallmentFrequency { get; set; }
        public string? InterestCalculationMethod { get; set; }
        public string? LoanInstallmentType { get; set; }
        public decimal ClosingBalance { get; set; }
        public decimal CapitalizedRecoveryCharges { get; set; }
        public decimal UnpaidRecoveryExpenses { get; set; }
        public int OverdueInstallmentCount { get; set; }
        public decimal OverduePrincipal { get; set; }
        public decimal OverdueAmount { get; set; }
        public string? GuarantorsText { get; set; }
        public string? SecurityDetails { get; set; }
        public bool IsDepositBackedLoan { get; set; }
        public List<LoanLedgerPdfCollateralDto> DepositCollaterals { get; set; } = new();
        public decimal TotalCollateralBalance { get; set; }
        public decimal TotalCollateralLien { get; set; }
        public List<LoanLedgerPdfTxDto> Transactions { get; set; } = new();
        public decimal TotalDisbursed { get; set; }
        public decimal TotalPrincipalCr { get; set; }
        public decimal TotalInterest { get; set; }
        public decimal TotalPenal { get; set; }
        public decimal TotalReceivable { get; set; }
        public decimal TotalCharges { get; set; }
        public decimal TotalOtherFees { get; set; }
        public decimal TotalReceived { get; set; }
        public List<LoanLedgerPdfScheduleDto> InstallmentChart { get; set; } = new();
        public decimal ScheduleTotalPrincipal { get; set; }
        public decimal ScheduleTotalInterest { get; set; }
        public decimal ScheduleTotalAmount { get; set; }
    }

    public class LoanLedgerPdfCollateralDto
    {
        public string? DepositTypeLabel { get; set; }
        public string? SchemeName { get; set; }
        public string? DepositAccountNo { get; set; }
        public string? LegacyDepositAccountNo { get; set; }
        public string? HolderName { get; set; }
        public string? OpeningDate { get; set; }
        public string? MaturityDate { get; set; }
        public decimal InterestRate { get; set; }
        public decimal DisplayBalance { get; set; }
        public decimal LienAmount { get; set; }
        public string? LienStatusText { get; set; }
    }

    public class LoanLedgerPdfTxDto
    {
        public string? SrNoText { get; set; }
        public string? DateText { get; set; }
        public string? ReceiptNo { get; set; }
        public bool IsPending { get; set; }
        public string? Particulars { get; set; }
        public bool IsOpeningRow { get; set; }
        public decimal Disbursement { get; set; }
        public decimal PrincipalDeposit { get; set; }
        public decimal Interest { get; set; }
        public decimal PenalInterest { get; set; }
        public decimal ReceivableInterest { get; set; }
        public decimal RecoveryCharges { get; set; }
        public decimal OtherFees { get; set; }
        public decimal Total { get; set; }
        public int Days { get; set; }
        public decimal Balance { get; set; }
    }

    public class LoanLedgerPdfScheduleDto
    {
        public int No { get; set; }
        public string? DateText { get; set; }
        public decimal Principal { get; set; }
        public decimal Interest { get; set; }
        public decimal Total { get; set; }
        public decimal Balance { get; set; }
    }

    public class LoanLedgerPdfEndSummaryRowDto
    {
        public string? LoanTypeLabel { get; set; }
        public decimal LoanAmt { get; set; }
        public decimal LoanBaki { get; set; }
        public decimal Vasulpatra { get; set; }
        public decimal ThakBaki { get; set; }
        public decimal YeneVyaj { get; set; }
        public decimal EkunYene { get; set; }
        public string? ThakBakiDate { get; set; }
    }

    /// <summary>
    /// Executive banking QuestPDF document for single &amp; consolidated Loan Ledger Statements (कर्ज खतावणी पत्रक).
    /// Strictly uses soft printer-friendly pastel shades, BorderLeft in QuestPDF Layers,
    /// and QuestPdfFontHelper.SanitizePdfText for emoji/symbol safety.
    /// </summary>
    public class LoanLedgerQuestPdfDocument : IDocument
    {
        private readonly LoanLedgerPdfRequestDto _req;

        private const string OpeningTintBg = "#FFFBEB";
        private const string PositiveCardBg = "#F0FDF4";
        private const string OverdueTextColor = "#B91C1C";
        private const string ChargeTextColor = "#92400E";
        private const string FeeTextColor = "#5B21B6";

        public LoanLedgerQuestPdfDocument(LoanLedgerPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string San(string? val) => QuestPdfFontHelper.SanitizePdfText(val);

        private static string FmtCellAmt(decimal val) =>
            val == 0m ? "-" : CbsQuestPdfComponents.FmtAmt(val);

        private static string FmtDateSafe(string? val) =>
            CbsQuestPdfComponents.FmtDate(val);

        private static string FmtRate(decimal rate)
        {
            string s = rate.ToString("0.##", CbsQuestPdfComponents.IndianCulture);
            return $"{s}%";
        }

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 9f : 11f;
            float marginV = 8f;

            // Dynamic typography tuned for 14-column loan ledger table
            float txHeaderFont = isPortrait ? 6.3f : 7.6f;
            float txBodyFont = isPortrait ? 6.1f : 7.4f;
            float txNumFont = isPortrait ? 5.9f : 7.1f;
            float txPadH = isPortrait ? 1.3f : 1.9f;
            float txPadV = isPortrait ? 1.25f : 1.05f;

            float subHeaderFont = isPortrait ? 7.2f : 8.3f;
            float subBodyFont = isPortrait ? 7.0f : 8.0f;
            float subNumFont = isPortrait ? 6.8f : 7.8f;

            bool isMulti = _req.IsConsolidated || _req.Loans.Count > 1;
            string reportTitle = isMulti
                ? "एकत्रित कर्ज खतावणी पत्रक (LOAN LEDGER)"
                : "कर्ज खतावणी पत्रक (LOAN LEDGER)";

            var firstLoan = _req.Loans.FirstOrDefault();
            string leftLabel = isMulti ? "एकूण कर्जे" : "खातेदार";
            string leftValue = isMulti
                ? $"{_req.Loans.Count} ({CbsQuestPdfComponents.CleanMeta(firstLoan?.MemberName)})"
                : CbsQuestPdfComponents.CleanMeta(firstLoan?.MemberName);
            string periodText = $"{FmtDateSafe(_req.FromDate)} ते {FmtDateSafe(_req.ToDate)}";

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(marginH);
                page.MarginVertical(marginV);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(subBodyFont).FontColor(CbsQuestPdfComponents.TextPrimary));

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
                        leftLabel,
                        leftValue,
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(3f).Column(col =>
                {
                    for (int loanIdx = 0; loanIdx < _req.Loans.Count; loanIdx++)
                    {
                        var loan = _req.Loans[loanIdx];

                        if (isMulti)
                        {
                            if (loanIdx > 0)
                                col.Item().PaddingTop(6f);

                            col.Item().Element(b => ComposeLoanBlockBanner(b, loan, loanIdx, _req.Loans.Count, subHeaderFont));
                        }

                        col.Item().PaddingTop(isMulti ? 2f : 0f)
                            .Element(info => ComposeAccountInfoBox(info, loan, isPortrait));

                        bool hasCollateralSection = loan.IsDepositBackedLoan || (loan.DepositCollaterals != null && loan.DepositCollaterals.Count > 0);
                        if (hasCollateralSection)
                        {
                            col.Item().PaddingTop(2.5f)
                                .Element(c => ComposeCollateralTable(c, loan, subHeaderFont, subBodyFont, subNumFont));
                        }

                        col.Item().PaddingTop(2.5f)
                            .Element(t => ComposeTransactionsTable(t, loan, loanIdx, isMulti, txHeaderFont, txBodyFont, txNumFont, txPadH, txPadV));

                        if (_req.ShowInstallmentChart && loan.InstallmentChart != null && loan.InstallmentChart.Count > 0)
                        {
                            col.Item().PaddingTop(2.5f)
                                .Element(sc => ComposeScheduleTable(sc, loan, subHeaderFont, subBodyFont, subNumFont));
                        }
                    }

                    if (_req.EndSummaryRows != null && _req.EndSummaryRows.Count > 0)
                    {
                        col.Item().PaddingTop(3f).Element(sum => ComposeEndSummaryTable(sum, subHeaderFont, subBodyFont, subNumFont));
                    }

                    if (!string.IsNullOrWhiteSpace(_req.ClosingBannerText))
                    {
                        col.Item().PaddingTop(3f).Element(cb =>
                            CbsQuestPdfComponents.ComposeClosingBanner(cb, San(_req.ClosingBannerText)));
                    }

                    col.Item().Element(s => ComposeCompactSignatureBlock(s, _req.SignatureMode));
                });

                page.Footer().Element(f =>
                {
                    string footerLeft = isMulti
                        ? $"एकत्रित कर्ज खतावणी पत्रक | {periodText}"
                        : $"कर्ज खतावणी पत्रक - {CbsQuestPdfComponents.CleanMeta(firstLoan?.LoanAccountNo)} | {periodText}";
                    CbsQuestPdfComponents.ComposeStandardFooter(f, San(footerLeft));
                });
            });
        }

        private static void ComposeLoanBlockBanner(IContainer container, LoanLedgerPdfLoanBlockDto loan, int idx, int total, float fontSize)
        {
            string legacyPart = !string.IsNullOrWhiteSpace(loan.LegacyAccountNumber)
                ? $" (जुना क्र.: {San(loan.LegacyAccountNumber)})"
                : string.Empty;

            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                .Background(CbsQuestPdfComponents.SuperHeaderBg)
                .PaddingHorizontal(6f).PaddingVertical(3f)
                .Row(r =>
                {
                    r.RelativeItem().AlignMiddle().Text(t =>
                    {
                        t.Span($"कर्ज क्र. {idx + 1} (पैकी {total}) — ").Bold().FontSize(fontSize + 0.4f).FontColor(CbsQuestPdfComponents.TextDark);
                        t.Span($"{CbsQuestPdfComponents.CleanMeta(loan.LoanType)} — खाते क्र.: ").SemiBold().FontSize(fontSize + 0.3f).FontColor(CbsQuestPdfComponents.TextDark);
                        t.Span($"{CbsQuestPdfComponents.CleanMeta(loan.LoanAccountNo)}{legacyPart}")
                            .Style(QuestPdfFontHelper.NumericStyle(fontSize + 0.3f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                    });

                    r.ConstantItem(175f).AlignRight().AlignMiddle().Text(t =>
                    {
                        t.Span("सद्य मुद्दल बाकी : ").SemiBold().FontSize(fontSize).FontColor(CbsQuestPdfComponents.TextMuted);
                        t.Span($"₹ {CbsQuestPdfComponents.FmtAmt(loan.ClosingBalance)}")
                            .Style(QuestPdfFontHelper.NumericStyle(fontSize + 0.5f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                    });
                });
        }

        private static void ComposeAccountInfoBox(IContainer container, LoanLedgerPdfLoanBlockDto loan, bool isPortrait)
        {
            float labelFont = isPortrait ? 6.3f : 7.0f;
            float valFont = isPortrait ? 7.3f : 8.2f;
            float numValFont = isPortrait ? 7.2f : 8.0f;
            float stripFont = isPortrait ? 6.6f : 7.4f;
            float padH = isPortrait ? 3.2f : 4.5f;
            float padV = isPortrait ? 1.35f : 1.35f;

            bool hasOverdue = loan.OverdueInstallmentCount > 0 || loan.OverduePrincipal > 0m || loan.OverdueAmount > 0m;

            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Column(box =>
            {
                box.Item().Table(t =>
                {
                    t.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(1.0f);
                        c.RelativeColumn(1.15f);
                        c.RelativeColumn(1.0f);
                        c.RelativeColumn(0.95f);
                    });

                    // Row 1 Cell 1: Loan Account No + Legacy
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("कर्ज खाते क्र.").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text(txt =>
                            {
                                txt.Span(CbsQuestPdfComponents.CleanMeta(loan.LoanAccountNo))
                                    .Style(QuestPdfFontHelper.NumericStyle(numValFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                if (!string.IsNullOrWhiteSpace(loan.LegacyAccountNumber))
                                {
                                    txt.Span($"  (जुना: {San(loan.LegacyAccountNumber)})")
                                        .Style(QuestPdfFontHelper.NumericStyle(labelFont + 0.1f).Bold().FontColor(ChargeTextColor));
                                }
                            });
                        }), padH: padH, padV: padV);

                    // Row 1 Cell 2: Borrower Name & CIF
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("कर्जदाराचे नाव व CIF").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text(CbsQuestPdfComponents.CleanMeta(loan.MemberName)).Bold().FontSize(valFont).FontColor(CbsQuestPdfComponents.TextDark);
                            var metaParts = new List<string>();
                            if (!string.IsNullOrWhiteSpace(loan.CifNo)) metaParts.Add($"CIF: {San(loan.CifNo)}");
                            if (!string.IsNullOrWhiteSpace(loan.LegacyCustomerNo)) metaParts.Add($"जुना: {San(loan.LegacyCustomerNo)}");
                            if (metaParts.Count > 0)
                            {
                                col.Item().Text(string.Join(" | ", metaParts))
                                    .Style(QuestPdfFontHelper.NumericStyle(labelFont).FontColor(CbsQuestPdfComponents.TextMuted));
                            }
                        }), padH: padH, padV: padV);

                    // Row 1 Cell 3: Loan Scheme & Status
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("कर्ज प्रकार व स्थिती").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text(txt =>
                            {
                                txt.Span(CbsQuestPdfComponents.CleanMeta(loan.LoanType)).Bold().FontSize(valFont).FontColor(CbsQuestPdfComponents.TextDark);
                                if (!string.IsNullOrWhiteSpace(loan.StatusText))
                                {
                                    txt.Span($"  [{San(loan.StatusText)}]").SemiBold().FontSize(labelFont + 0.1f).FontColor(CbsQuestPdfComponents.TextMuted);
                                }
                                if (loan.IsDepositBackedLoan)
                                {
                                    txt.Span("  [ठेव तारण]").Bold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.ReceiptHeaderText);
                                }
                            });
                        }), padH: padH, padV: padV);

                    // Row 1 Cell 4: Closing Principal Balance
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignRight().Column(col =>
                        {
                            col.Item().AlignRight().Text("अखेर मुद्दल बाकी").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(loan.ClosingBalance)}")
                                .Style(QuestPdfFontHelper.NumericStyle(numValFont + 0.9f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                            if (loan.CapitalizedRecoveryCharges > 0m)
                            {
                                col.Item().AlignRight().Text($"(पैकी वसूली खर्च: ₹ {CbsQuestPdfComponents.FmtAmt(loan.CapitalizedRecoveryCharges)})")
                                    .Style(QuestPdfFontHelper.NumericStyle(labelFont - 0.2f).SemiBold().FontColor(ChargeTextColor));
                            }
                            if (loan.UnpaidRecoveryExpenses > 0m)
                            {
                                col.Item().AlignRight().Text($"(+ येणे खर्च: ₹ {CbsQuestPdfComponents.FmtAmt(loan.UnpaidRecoveryExpenses)})")
                                    .Style(QuestPdfFontHelper.NumericStyle(labelFont - 0.2f).SemiBold().FontColor(OverdueTextColor));
                            }
                        }), bg: PositiveCardBg, padH: padH, padV: padV);

                    // Row 2 Cell 1: Sanctioned Amount & Interest Rate
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("मंजूर रक्कम व व्याजदर").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text($"₹ {CbsQuestPdfComponents.FmtAmt(loan.SanctionedAmount)}  @ {FmtRate(loan.InterestRate)}")
                                .Style(QuestPdfFontHelper.NumericStyle(numValFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        }), padH: padH, padV: padV);

                    // Row 2 Cell 2: Disbursement to Maturity
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        0f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("वाटप दि. ते मुदतपूर्ती दि.").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().Text($"{FmtDateSafe(loan.DisbursementDate)} ते {FmtDateSafe(loan.MaturityDate)} ({loan.DurationMonths} म.)")
                                .Style(QuestPdfFontHelper.NumericStyle(numValFont - 0.2f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        }), padH: padH, padV: padV);

                    // Row 2 Cell 3: Installment Amount & Frequency
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        0f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.Column(col =>
                        {
                            col.Item().Text("हप्ता रक्कम व प्रकार").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            string freq = !string.IsNullOrWhiteSpace(loan.InstallmentFrequency) ? $" ({San(loan.InstallmentFrequency)})" : string.Empty;
                            col.Item().Text($"₹ {CbsQuestPdfComponents.FmtAmt(loan.InstallmentAmount)}{freq}")
                                .Style(QuestPdfFontHelper.NumericStyle(numValFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        }), padH: padH, padV: padV);

                    // Row 2 Cell 4: Overdue Installments & Principal
                    CbsQuestPdfComponents.StyledCell(
                        t.Cell(), 0.5f, CbsQuestPdfComponents.DetailHairlineColor,
                        0f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignRight().Column(col =>
                        {
                            col.Item().AlignRight().Text("थकीत हप्ते / थक बाकी मुद्दल").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().AlignRight().Text($"{loan.OverdueInstallmentCount} हप्ते / ₹ {CbsQuestPdfComponents.FmtAmt(Math.Max(0m, loan.OverduePrincipal))}")
                                .Style(QuestPdfFontHelper.NumericStyle(numValFont).Bold()
                                    .FontColor(hasOverdue ? OverdueTextColor : CbsQuestPdfComponents.TextMuted));
                        }), padH: padH, padV: padV);
                });

                // Bottom Strip: Guarantors, Security & KYC
                var rightParts = new List<string>();
                if (!string.IsNullOrWhiteSpace(loan.SecurityDetails)) rightParts.Add($"तारण: {San(loan.SecurityDetails)}");
                if (!string.IsNullOrWhiteSpace(loan.MobileNo)) rightParts.Add($"मो: {San(loan.MobileNo)}");
                if (!string.IsNullOrWhiteSpace(loan.AadhaarNo)) rightParts.Add($"आधार: {San(loan.AadhaarNo)}");
                if (!string.IsNullOrWhiteSpace(loan.PanNo)) rightParts.Add($"PAN: {San(loan.PanNo)}");

                string guarantors = string.IsNullOrWhiteSpace(loan.GuarantorsText) ? "नोंद नाही" : San(loan.GuarantorsText);

                box.Item().BorderTop(0.6f).BorderColor(CbsQuestPdfComponents.DetailHairlineColor)
                    .Background(CbsQuestPdfComponents.TotalSubBg)
                    .PaddingHorizontal(padH).PaddingVertical(1.8f)
                    .Row(r =>
                    {
                        r.RelativeItem().Text(t =>
                        {
                            t.Span("जामीनदार : ").Bold().FontSize(stripFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            t.Span(guarantors).SemiBold().FontSize(stripFont).FontColor(CbsQuestPdfComponents.TextDark);
                        });
                        if (rightParts.Count > 0)
                        {
                            r.RelativeItem().AlignRight().Text(string.Join("  |  ", rightParts))
                                .Style(QuestPdfFontHelper.NumericStyle(stripFont).FontColor(CbsQuestPdfComponents.TextDark));
                        }
                    });
            });
        }

        private static void ComposeSectionStrip(IContainer container, string title, string? rightText, float fontSize)
        {
            container.BorderTop(0.9f).BorderLeft(0.9f).BorderRight(0.9f)
                .BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                .Background(CbsQuestPdfComponents.SuperHeaderBg)
                .PaddingHorizontal(5f).PaddingVertical(1.5f)
                .Row(r =>
                {
                    r.RelativeItem().Text(San(title)).Bold().FontSize(fontSize).FontColor(CbsQuestPdfComponents.TextDark);
                    if (!string.IsNullOrWhiteSpace(rightText))
                    {
                        r.AutoItem().AlignRight().Text(San(rightText))
                            .Style(QuestPdfFontHelper.NumericStyle(fontSize - 0.3f).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                    }
                });
        }

        private static void ComposeCollateralTable(IContainer container, LoanLedgerPdfLoanBlockDto loan, float hFont, float bFont, float nFont)
        {
            int count = loan.DepositCollaterals?.Count ?? 0;
            container.Column(col =>
            {
                col.Item().Element(s => ComposeSectionStrip(
                    s,
                    "तारण ठेवलेल्या ठेवींचा सविस्तर तपशील (Pledged Deposit Collateral Details)",
                    $"एकूण तारण ठेवी: {count}",
                    hFont));

                col.Item().Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(0.45f); // अ.क्र.
                        c.RelativeColumn(1.55f); // ठेव प्रकार व योजना
                        c.RelativeColumn(1.20f); // ठेव खाते क्र.
                        c.RelativeColumn(1.10f); // जुना ठेव खाते क्र.
                        c.RelativeColumn(1.70f); // ठेव खातेदाराचे नाव
                        c.RelativeColumn(0.90f); // ठेव दि.
                        c.RelativeColumn(0.90f); // मुदतपूर्ती दि.
                        c.RelativeColumn(0.60f); // व्याज %
                        c.RelativeColumn(1.00f); // ठेव/शिल्लक
                        c.RelativeColumn(0.95f); // तारण बोजा
                        c.RelativeColumn(0.75f); // स्थिती
                    });

                    table.Header(hdr =>
                    {
                        string[] headers =
                        {
                            "अ.क्र.", "ठेव प्रकार व योजना", "ठेव खाते क्र.", "जुना ठेव खाते क्र.",
                            "ठेव खातेदाराचे नाव", "ठेव दि.", "मुदतपूर्ती दि.", "व्याज %",
                            "ठेव/शिल्लक ₹", "तारण बोजा ₹", "स्थिती"
                        };
                        string[] aligns = { "center", "left", "center", "center", "left", "center", "center", "center", "right", "right", "center" };
                        for (int i = 0; i < headers.Length; i++)
                        {
                            float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                            string align = aligns[i];
                            string title = headers[i];
                            CbsQuestPdfComponents.StyledCell(
                                hdr.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                                    box.Text(title).Bold().FontSize(hFont - 0.3f).FontColor(CbsQuestPdfComponents.TextDark);
                                },
                                bg: CbsQuestPdfComponents.SubHeaderBg, padH: 2.2f, padV: 1.5f);
                        }
                    });

                    if (count > 0)
                    {
                        var collaterals = loan.DepositCollaterals!;
                        for (int i = 0; i < count; i++)
                        {
                            var colItem = collaterals[i];
                            string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                            string typeLabel = CbsQuestPdfComponents.CleanMeta(colItem.DepositTypeLabel);
                            if (!string.IsNullOrWhiteSpace(colItem.SchemeName) && !string.Equals(colItem.SchemeName, colItem.DepositTypeLabel, StringComparison.OrdinalIgnoreCase))
                            {
                                typeLabel = $"{typeLabel}\n{San(colItem.SchemeName)}";
                            }

                            AddCell(table, 0f, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                (i + 1).ToString(), "center", true, bFont, nFont, bg, false, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                typeLabel, "left", false, bFont, nFont, bg, false, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                CbsQuestPdfComponents.CleanMeta(colItem.DepositAccountNo), "center", true, bFont, nFont, bg, true, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                CbsQuestPdfComponents.CleanMeta(colItem.LegacyDepositAccountNo), "center", true, bFont, nFont, bg, true, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                CbsQuestPdfComponents.CleanMeta(colItem.HolderName ?? loan.MemberName), "left", false, bFont, nFont, bg, false, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                FmtDateSafe(colItem.OpeningDate), "center", true, bFont, nFont, bg, false, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                FmtDateSafe(colItem.MaturityDate), "center", true, bFont, nFont, bg, false, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                colItem.InterestRate > 0 ? FmtRate(colItem.InterestRate) : "-", "center", true, bFont, nFont, bg, false, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                CbsQuestPdfComponents.FmtAmt(colItem.DisplayBalance), "right", true, bFont, nFont, bg, false, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                CbsQuestPdfComponents.FmtAmt(colItem.LienAmount), "right", true, bFont, nFont, bg, true, 2f, 1.15f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                                CbsQuestPdfComponents.CleanMeta(colItem.LienStatusText), "center", false, bFont, nFont, bg, false, 2f, 1.15f);
                        }

                        // Totals Row
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell().ColumnSpan(8), 0f, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text("एकूण तारण ठेव रक्कम व तारण बोजा :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                            topWidth: 0.9f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 2.2f);
                        AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            $"₹ {CbsQuestPdfComponents.FmtAmt(loan.TotalCollateralBalance)}", "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, 2.2f, 2.2f, topW: 0.9f);
                        AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            $"₹ {CbsQuestPdfComponents.FmtAmt(loan.TotalCollateralLien)}", "right", true, bFont, nFont, CbsQuestPdfComponents.ReceiptHeaderBg, true, 2.2f, 2.2f, topW: 0.9f, textColor: CbsQuestPdfComponents.ReceiptHeaderText);
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            _ => { },
                            topWidth: 0.9f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2f, padV: 2.2f);
                    }
                    else
                    {
                        string secNote = !string.IsNullOrWhiteSpace(loan.SecurityDetails)
                            ? $" (नोंदवलेला तारण तपशील: {San(loan.SecurityDetails)})"
                            : string.Empty;
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell().ColumnSpan(11), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignCenter().Text($"हे खाते ठेव तारण कर्ज प्रकारातील आहे; स्वतंत्र तारण ठेव खाते लिंक केलेले नाही{secNote}.")
                                .Italic().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                            padH: 4f, padV: 4f);
                    }
                });
            });
        }

        private static void ComposeTransactionsTable(
            IContainer container,
            LoanLedgerPdfLoanBlockDto loan,
            int loanIdx,
            bool isMulti,
            float hFont,
            float bFont,
            float nFont,
            float padH,
            float padV)
        {
            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(0.42f); // अ.क्र.
                    c.RelativeColumn(0.95f); // दिनांक
                    c.RelativeColumn(1.00f); // पावती क्र.
                    c.RelativeColumn(2.10f); // तपशील
                    c.RelativeColumn(1.00f); // वाटप (Dr)
                    c.RelativeColumn(1.00f); // मुद्दल जमा (Cr)
                    c.RelativeColumn(0.85f); // व्याज
                    c.RelativeColumn(0.75f); // दंड व्याज
                    c.RelativeColumn(0.80f); // येणे व्याज
                    c.RelativeColumn(0.70f); // खर्च
                    c.RelativeColumn(0.70f); // इतर फी
                    c.RelativeColumn(0.95f); // एकूण जमा
                    c.RelativeColumn(0.45f); // दिवस
                    c.RelativeColumn(1.05f); // शिल्लक ₹
                });

                table.Header(hdr =>
                {
                    string[] headers =
                    {
                        "अ.क्र.", "दिनांक", "पावती क्र.", "तपशील",
                        "वाटप (Dr)", "मुद्दल जमा (Cr)", "व्याज", "दंड व्याज",
                        "येणे व्याज", "खर्च", "इतर फी", "एकूण जमा",
                        "दिवस", "शिल्लक ₹"
                    };
                    string[] aligns =
                    {
                        "center", "center", "center", "left",
                        "right", "right", "right", "right",
                        "right", "right", "right", "right",
                        "center", "right"
                    };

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
                            bg: CbsQuestPdfComponents.SuperHeaderBg, padH: padH, padV: 2.0f);
                    }
                });

                var txs = loan.Transactions ?? new List<LoanLedgerPdfTxDto>();
                if (txs.Count == 0)
                {
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(14), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignCenter().Text("निवडलेल्या कालावधीत कोणतेही कर्ज व्यवहार आढळले नाहीत.")
                            .SemiBold().FontSize(bFont + 0.3f).FontColor(CbsQuestPdfComponents.TextMuted),
                        padH: 4f, padV: 8f);
                }
                else
                {
                    for (int i = 0; i < txs.Count; i++)
                    {
                        var tx = txs[i];
                        string? bg = tx.IsOpeningRow ? OpeningTintBg : (i % 2 == 1 ? "#FAFBFC" : null);
                        string receiptText = CbsQuestPdfComponents.CleanMeta(tx.ReceiptNo);
                        if (tx.IsPending) receiptText = $"{receiptText} (प्रलंबित)";

                        AddCell(table, 0f, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            tx.IsOpeningRow ? "-" : (string.IsNullOrWhiteSpace(tx.SrNoText) ? "-" : San(tx.SrNoText)),
                            "center", true, bFont, nFont, bg, tx.IsOpeningRow, padH, padV);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.CleanMeta(tx.DateText),
                            "center", true, bFont, nFont, bg, tx.IsOpeningRow, padH, padV);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            receiptText,
                            "center", !tx.IsPending, bFont, nFont, bg, true, padH, padV,
                            textColor: tx.IsPending ? ChargeTextColor : CbsQuestPdfComponents.TextDark);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.CleanMeta(tx.Particulars),
                            "left", false, bFont, nFont, bg, tx.IsOpeningRow, padH, padV);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(tx.Disbursement),
                            "right", true, bFont, nFont, bg, tx.Disbursement > 0m, padH, padV,
                            textColor: tx.Disbursement > 0m ? CbsQuestPdfComponents.PaymentHeaderText : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(tx.PrincipalDeposit),
                            "right", true, bFont, nFont, bg, tx.PrincipalDeposit > 0m, padH, padV,
                            textColor: tx.PrincipalDeposit > 0m ? CbsQuestPdfComponents.ReceiptHeaderText : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(tx.Interest),
                            "right", true, bFont, nFont, bg, false, padH, padV,
                            textColor: tx.Interest > 0m ? CbsQuestPdfComponents.TextPrimary : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(tx.PenalInterest),
                            "right", true, bFont, nFont, bg, false, padH, padV,
                            textColor: tx.PenalInterest > 0m ? CbsQuestPdfComponents.TextPrimary : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(tx.ReceivableInterest),
                            "right", true, bFont, nFont, bg, false, padH, padV,
                            textColor: tx.ReceivableInterest > 0m ? CbsQuestPdfComponents.TextPrimary : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(tx.RecoveryCharges),
                            "right", true, bFont, nFont, bg, false, padH, padV,
                            textColor: tx.RecoveryCharges > 0m ? CbsQuestPdfComponents.TextPrimary : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(tx.OtherFees),
                            "right", true, bFont, nFont, bg, false, padH, padV,
                            textColor: tx.OtherFees > 0m ? FeeTextColor : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(tx.Total),
                            "right", true, bFont, nFont, bg, tx.Total > 0m, padH, padV);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            tx.Days > 0 ? tx.Days.ToString() : "-",
                            "center", true, bFont, nFont, bg, false, padH, padV,
                            textColor: tx.Days > 0 ? CbsQuestPdfComponents.TextPrimary : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.FmtAmt(tx.Balance),
                            "right", true, bFont, nFont, bg, true, padH, padV);
                    }
                }

                // Totals Row
                string totalLabel = isMulti
                    ? $"एकूण व्यवहार / अखेर शिल्लक (कर्ज क्र. {loanIdx + 1}) :"
                    : "एकूण व्यवहार / अखेर शिल्लक :";

                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan(4), 0f, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text(totalLabel).Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: padH + 1f, padV: 2.0f);

                AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    FmtCellAmt(loan.TotalDisbursed), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, padH, 2.0f, topW: 1.0f, textColor: CbsQuestPdfComponents.PaymentHeaderText);
                AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    FmtCellAmt(loan.TotalPrincipalCr), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, padH, 2.0f, topW: 1.0f, textColor: CbsQuestPdfComponents.ReceiptHeaderText);
                AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    FmtCellAmt(loan.TotalInterest), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, padH, 2.0f, topW: 1.0f);
                AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    FmtCellAmt(loan.TotalPenal), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, padH, 2.0f, topW: 1.0f);
                AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    FmtCellAmt(loan.TotalReceivable), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, padH, 2.0f, topW: 1.0f);
                AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    FmtCellAmt(loan.TotalCharges), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, padH, 2.0f, topW: 1.0f);
                AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    FmtCellAmt(loan.TotalOtherFees), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, padH, 2.0f, topW: 1.0f, textColor: FeeTextColor);
                AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    FmtCellAmt(loan.TotalReceived), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, padH, 2.0f, topW: 1.0f);
                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    _ => { },
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: padH, padV: 2.0f);
                AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    $"₹ {CbsQuestPdfComponents.FmtAmt(loan.ClosingBalance)}", "right", true, bFont, nFont, CbsQuestPdfComponents.ReceiptHeaderBg, true, padH, 2.0f, topW: 1.0f, textColor: CbsQuestPdfComponents.ReceiptHeaderText);
            });
        }

        private static void ComposeScheduleTable(IContainer container, LoanLedgerPdfLoanBlockDto loan, float hFont, float bFont, float nFont)
        {
            var methodParts = new List<string>();
            if (!string.IsNullOrWhiteSpace(loan.InterestCalculationMethod)) methodParts.Add(San(loan.InterestCalculationMethod));
            if (!string.IsNullOrWhiteSpace(loan.LoanInstallmentType)) methodParts.Add(San(loan.LoanInstallmentType));
            string? methodText = methodParts.Count > 0 ? $"पद्धत: {string.Join(" | ", methodParts)}" : null;

            container.Column(col =>
            {
                col.Item().Element(s => ComposeSectionStrip(
                    s,
                    "कर्ज हप्ता परतफेड वेळापत्रक (Loan Installment Schedule)",
                    methodText,
                    hFont));

                col.Item().Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(0.7f);
                        c.RelativeColumn(1.3f);
                        c.RelativeColumn(1.5f);
                        c.RelativeColumn(1.5f);
                        c.RelativeColumn(1.6f);
                        c.RelativeColumn(1.6f);
                    });

                    table.Header(hdr =>
                    {
                        string[] headers = { "हप्ता क्र.", "देय दिनांक", "मुद्दल रक्कम (₹)", "व्याज रक्कम (₹)", "एकूण हप्ता (₹)", "शिल्लक मुद्दल (₹)" };
                        string[] aligns = { "center", "center", "right", "right", "right", "right" };
                        for (int i = 0; i < headers.Length; i++)
                        {
                            float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                            string align = aligns[i];
                            string title = headers[i];
                            CbsQuestPdfComponents.StyledCell(
                                hdr.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    var box = align == "right" ? c.AlignRight() : c.AlignCenter();
                                    box.Text(title).Bold().FontSize(hFont).FontColor(CbsQuestPdfComponents.TextDark);
                                },
                                bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3f, padV: 1.5f);
                        }
                    });

                    for (int i = 0; i < loan.InstallmentChart.Count; i++)
                    {
                        var row = loan.InstallmentChart[i];
                        string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                        AddCell(table, 0f, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            (row.No > 0 ? row.No : i + 1).ToString(), "center", true, bFont, nFont, bg, false, 3f, 1.15f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.CleanMeta(row.DateText), "center", true, bFont, nFont, bg, false, 3f, 1.15f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.FmtAmt(row.Principal), "right", true, bFont, nFont, bg, false, 3f, 1.15f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.FmtAmt(row.Interest), "right", true, bFont, nFont, bg, false, 3f, 1.15f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.FmtAmt(row.Total), "right", true, bFont, nFont, bg, true, 3f, 1.15f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.FmtAmt(row.Balance), "right", true, bFont, nFont, bg, false, 3f, 1.15f, textColor: CbsQuestPdfComponents.TextMuted);
                    }

                    // Schedule Totals
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(2), 0f, CbsQuestPdfComponents.ColDividerColor,
                        0f, CbsQuestPdfComponents.OuterBorderColor,
                        c => c.AlignRight().Text("एकूण वेळापत्रक बेरीज :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                        topWidth: 0.9f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 2.2f);
                    AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                        $"₹ {CbsQuestPdfComponents.FmtAmt(loan.ScheduleTotalPrincipal)}", "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, 3f, 2.2f, topW: 0.9f);
                    AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                        $"₹ {CbsQuestPdfComponents.FmtAmt(loan.ScheduleTotalInterest)}", "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, 3f, 2.2f, topW: 0.9f);
                    AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                        $"₹ {CbsQuestPdfComponents.FmtAmt(loan.ScheduleTotalAmount)}", "right", true, bFont, nFont, CbsQuestPdfComponents.ReceiptHeaderBg, true, 3f, 2.2f, topW: 0.9f, textColor: CbsQuestPdfComponents.ReceiptHeaderText);
                    AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                        "-", "center", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, false, 3f, 2.2f, topW: 0.9f);
                });
            });
        }

        private void ComposeEndSummaryTable(IContainer container, float hFont, float bFont, float nFont)
        {
            string stripTitle = $"दिनांक {FmtDateSafe(_req.ToDate)} अखेर कर्ज बाकी व येणे व्याज गोषवारा";
            container.ShowEntire().Column(col =>
            {
                col.Item().Element(s => ComposeSectionStrip(s, stripTitle, _req.SingleLoanInterestNote, hFont));

                col.Item().Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(2.2f);
                        c.RelativeColumn(1.15f);
                        c.RelativeColumn(1.15f);
                        c.RelativeColumn(1.15f);
                        c.RelativeColumn(1.05f);
                        c.RelativeColumn(1.1f);
                        c.RelativeColumn(1.15f);
                        c.RelativeColumn(1.05f);
                    });

                    table.Header(hdr =>
                    {
                        string[] headers =
                        {
                            "कर्ज प्रकार", "मंजूर रक्कम ₹", "कर्ज बाकी ₹", "वसूलपात्र ₹",
                            "थक बाकी ₹", "येणे व्याज ₹", "एकूण येणे ₹", "थकबाकी दि."
                        };
                        string[] aligns = { "left", "right", "right", "right", "right", "right", "right", "center" };
                        for (int i = 0; i < headers.Length; i++)
                        {
                            float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                            string align = aligns[i];
                            string title = headers[i];
                            CbsQuestPdfComponents.StyledCell(
                                hdr.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                                    box.Text(title).Bold().FontSize(hFont).FontColor(CbsQuestPdfComponents.TextDark);
                                },
                                bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3f, padV: 1.5f);
                        }
                    });

                    for (int i = 0; i < _req.EndSummaryRows.Count; i++)
                    {
                        var r = _req.EndSummaryRows[i];
                        string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                        AddCell(table, 0f, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.CleanMeta(r.LoanTypeLabel), "left", false, bFont, nFont, bg, true, 3f, 2f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.FmtAmt(r.LoanAmt), "right", true, bFont, nFont, bg, false, 3f, 2f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.FmtAmt(r.LoanBaki), "right", true, bFont, nFont, bg, true, 3f, 2f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.FmtAmt(r.Vasulpatra), "right", true, bFont, nFont, bg, false, 3f, 2f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(r.ThakBaki), "right", true, bFont, nFont, bg, r.ThakBaki > 0m, 3f, 2f,
                            textColor: r.ThakBaki > 0m ? OverdueTextColor : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            FmtCellAmt(r.YeneVyaj), "right", true, bFont, nFont, bg, false, 3f, 2f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.FmtAmt(r.EkunYene), "right", true, bFont, nFont, PositiveCardBg, true, 3f, 2f,
                            textColor: CbsQuestPdfComponents.ReceiptHeaderText);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, 0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            CbsQuestPdfComponents.CleanMeta(r.ThakBakiDate), "center", true, bFont, nFont, bg, false, 3f, 2f);
                    }

                    if (_req.EndSummaryRows.Count > 1)
                    {
                        decimal sumAmt = _req.EndSummaryRows.Sum(x => x.LoanAmt);
                        decimal sumBaki = _req.EndSummaryRows.Sum(x => x.LoanBaki);
                        decimal sumVasul = _req.EndSummaryRows.Sum(x => x.Vasulpatra);
                        decimal sumThak = _req.EndSummaryRows.Sum(x => x.ThakBaki);
                        decimal sumVyaj = _req.EndSummaryRows.Sum(x => x.YeneVyaj);
                        decimal sumEkun = _req.EndSummaryRows.Sum(x => x.EkunYene);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text("एकूण बेरीज :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                            topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 2.4f);
                        AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            CbsQuestPdfComponents.FmtAmt(sumAmt), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, 3f, 2.4f, topW: 1.0f);
                        AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            CbsQuestPdfComponents.FmtAmt(sumBaki), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, 3f, 2.4f, topW: 1.0f);
                        AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            CbsQuestPdfComponents.FmtAmt(sumVasul), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, 3f, 2.4f, topW: 1.0f);
                        AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            FmtCellAmt(sumThak), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, 3f, 2.4f, topW: 1.0f,
                            textColor: sumThak > 0m ? OverdueTextColor : CbsQuestPdfComponents.TextDash);
                        AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            FmtCellAmt(sumVyaj), "right", true, bFont, nFont, CbsQuestPdfComponents.TotalGrandBg, true, 3f, 2.4f, topW: 1.0f);
                        AddCell(table, CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            $"₹ {CbsQuestPdfComponents.FmtAmt(sumEkun)}", "right", true, bFont, nFont, CbsQuestPdfComponents.ReceiptHeaderBg, true, 3f, 2.4f, topW: 1.0f,
                            textColor: CbsQuestPdfComponents.ReceiptHeaderText);
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            _ => { },
                            topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 2.4f);
                    }
                });
            });
        }

        private static void ComposeCompactSignatureBlock(IContainer container, string signatureMode = "3-tier")
        {
            string[] labels = signatureMode switch
            {
                "statutory-auditor" => new[]
                {
                    "कॅशियर / क्लार्क",
                    "सचिव / व्यवस्थापक",
                    "अध्यक्ष / चेअरमन",
                    "वैधानिक लेखापरीक्षक"
                },
                "form-n-statutory" => new[]
                {
                    "मानद सचिव / व्यवस्थापक",
                    "अध्यक्ष / चेअरमन",
                    "संचालक",
                    "वैधानिक लेखापरीक्षक"
                },
                "4-tier" => new[]
                {
                    "कॅशियर / क्लार्क",
                    "लेखापाल / तपासनीस",
                    "सचिव / व्यवस्थापक",
                    "अध्यक्ष / चेअरमन"
                },
                "voucher-3-tier" => new[]
                {
                    "तयार करणार (Prepared By)",
                    "तपासणार / व्यवस्थापक (Checked By)",
                    "मंजूर करणार / अध्यक्ष (Approved By)"
                },
                _ => new[]
                {
                    "कॅशियर / क्लार्क",
                    "सचिव / व्यवस्थापक",
                    "अध्यक्ष / चेअरमन"
                }
            };

            container.PaddingTop(10f).PaddingHorizontal(20f).Row(r =>
            {
                foreach (var label in labels)
                {
                    r.RelativeItem().PaddingHorizontal(14f).BorderTop(0.9f).BorderColor(CbsQuestPdfComponents.TextMuted)
                        .PaddingTop(3f).AlignCenter().Text(label).Bold().FontSize(9.8f).FontColor(CbsQuestPdfComponents.TextDark);
                }
            });
        }

        private static void AddCell(
            TableDescriptor table,
            float leftWidth,
            string leftColor,
            float bottomWidth,
            string bottomColor,
            string text,
            string align,
            bool isNumeric,
            float bodyFont,
            float numFont,
            string? bg,
            bool bold,
            float padH,
            float padV,
            float topW = 0f,
            string? textColor = null)
        {
            string color = textColor ?? CbsQuestPdfComponents.TextPrimary;
            var baseStyle = isNumeric ? QuestPdfFontHelper.NumericStyle(numFont) : QuestPdfFontHelper.DefaultStyle(bodyFont);
            var styled = bold ? baseStyle.Bold().FontColor(color) : baseStyle.FontColor(color);

            CbsQuestPdfComponents.StyledCell(
                table.Cell(), leftWidth, leftColor, bottomWidth, bottomColor,
                c =>
                {
                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                    box.Text(text).Style(styled);
                },
                topWidth: topW,
                topColor: CbsQuestPdfComponents.OuterBorderColor,
                bg: bg,
                padH: padH,
                padV: padV);
        }
    }
}
