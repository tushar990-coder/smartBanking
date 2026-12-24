using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class FdLedgerPdfTxDto
    {
        public string? SrNoText { get; set; }
        public string? DateText { get; set; }
        public string? AccountLabel { get; set; }
        public string? VoucherNo { get; set; }
        public bool IsPending { get; set; }
        public string? Narration { get; set; }
        public decimal PrincipalDr { get; set; }
        public decimal PrincipalCr { get; set; }
        public decimal InterestPosted { get; set; }
        public decimal InterestPaid { get; set; }
        public decimal Balance { get; set; }
    }

    public class FdLedgerPdfAccountDto
    {
        public string? AccountNo { get; set; }
        public string? LegacyAccountNumber { get; set; }
        public string? SchemeName { get; set; }
        public string? StatusText { get; set; }
        public string? CustomerName { get; set; }
        public string? CifNo { get; set; }
        public string? OpeningDate { get; set; }
        public string? MaturityDate { get; set; }
        public string? DurationDisplay { get; set; }
        public decimal InterestRate { get; set; }
        public decimal DepositAmount { get; set; }
        public decimal MaturityAmount { get; set; }
        public string? NomineeDisplay { get; set; }
        public int RenewalCount { get; set; }
        public string? OriginalOpeningDate { get; set; }
        public bool IsLienMarked { get; set; }
        public string? LienLoanAccountNo { get; set; }
        public decimal LienAmount { get; set; }
        public decimal OpeningBalance { get; set; }
        public decimal OpeningPrincipalBalance { get; set; }
        public decimal OpeningInterestBalance { get; set; }
        public bool ShowOpeningRow { get; set; }
        public string? OpeningDateText { get; set; }
        public decimal TotalPrincipalDr { get; set; }
        public decimal TotalPrincipalCr { get; set; }
        public decimal TotalInterestPosted { get; set; }
        public decimal TotalInterestPaid { get; set; }
        public decimal ClosingBalance { get; set; }
        public List<FdLedgerPdfTxDto> Transactions { get; set; } = new();
    }

    public class FdLedgerPdfSchemeGroupDto
    {
        public string? SchemeName { get; set; }
        public string? SchemeCode { get; set; }
        public int AccountsCount { get; set; }
        public decimal TotalDepositAmount { get; set; }
        public decimal TotalMaturityAmount { get; set; }
        public decimal PeriodTotalDebit { get; set; }
        public decimal PeriodTotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public List<FdLedgerPdfAccountDto> Accounts { get; set; } = new();

        // Consolidated view fields
        public decimal ConsOpeningBalance { get; set; }
        public decimal ConsOpeningPrincipal { get; set; }
        public decimal ConsOpeningInterest { get; set; }
        public bool ConsShowOpeningRow { get; set; }
        public string? ConsOpeningDateText { get; set; }
        public decimal ConsTotalPrincipalDr { get; set; }
        public decimal ConsTotalPrincipalCr { get; set; }
        public decimal ConsTotalInterestPosted { get; set; }
        public decimal ConsTotalInterestPaid { get; set; }
        public List<FdLedgerPdfTxDto> ConsTransactions { get; set; } = new();
    }

    public class FdLedgerPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? PeriodText { get; set; }
        public string? CustomerHeaderText { get; set; }
        public string? CustomerCifNo { get; set; }
        public string? CustomerMobile { get; set; }
        public string? CustomerAddress { get; set; }
        public bool IsAllCustomers { get; set; }
        public string LedgerViewMode { get; set; } = "single"; // "single" | "consolidated"
        public string SignatureMode { get; set; } = "3-tier";
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "landscape";
        public int TotalAccountsCount { get; set; }
        public decimal TotalPrincipal { get; set; }
        public decimal TotalOpening { get; set; }
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal TotalClosing { get; set; }
        public List<FdLedgerPdfSchemeGroupDto> SchemeGroups { get; set; } = new();
        public string? ClosingBannerText { get; set; }
    }

    /// <summary>
    /// Executive banking QuestPDF document for FD Account Ledger Statements (मुदत ठेव खातावणी विवरणपत्र).
    /// Supports Single (account-wise) and Consolidated (scheme-wise) views, Principal/Interest B/F split,
    /// Lien Warning banner, and soft printer-friendly pastel shades.
    /// </summary>
    public class FdLedgerQuestPdfDocument : IDocument
    {
        private readonly FdLedgerPdfRequestDto _req;

        private const string TealBg = "#F0FDFA";
        private const string TealText = "#115E59";
        private const string AmberBg = "#FFFBEB";
        private const string AmberText = "#78350F";
        private const string LienBg = "#FEF3C7";
        private const string LienBorder = "#D97706";
        private const string LienText = "#92400E";

        public FdLedgerQuestPdfDocument(FdLedgerPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string San(string? val) => QuestPdfFontHelper.SanitizePdfText(val);

        private static string FmtCellAmt(decimal val) =>
            val == 0m ? "-" : CbsQuestPdfComponents.FmtAmt(val);

        private static string FmtRate(decimal rate) =>
            $"{rate.ToString("0.##", CbsQuestPdfComponents.IndianCulture)}%";

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
            bool isConsolidated = string.Equals(_req.LedgerViewMode?.Trim(), "consolidated", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 9f : 11f;
            float hFont = isPortrait ? 7.2f : 8.3f;
            float bFont = isPortrait ? 7.0f : 8.1f;
            float nFont = isPortrait ? 6.8f : 7.8f;
            float padH = isPortrait ? 1.6f : 2.3f;

            string reportTitle = isConsolidated
                ? "एकत्रित मुदत ठेव खातावणी (CONSOLIDATED FD LEDGER)"
                : "मुदत ठेव खातावणी विवरणपत्र (FD ACCOUNT LEDGER)";

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(marginH);
                page.MarginVertical(11f);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bFont).FontColor(CbsQuestPdfComponents.TextPrimary));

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
                        "खातेदार",
                        CbsQuestPdfComponents.CleanMeta(_req.CustomerHeaderText),
                        "कालावधी",
                        CbsQuestPdfComponents.CleanMeta(_req.PeriodText)
                    );
                });

                page.Content().PaddingTop(4f).Column(col =>
                {
                    // 1. 5-Cell Executive KPI Strip
                    col.Item().PaddingBottom(4.5f).Border(0.8f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(kt =>
                    {
                        kt.ColumnsDefinition(kc =>
                        {
                            kc.RelativeColumn(0.75f);
                            kc.RelativeColumn(1.1f);
                            kc.RelativeColumn(1.1f);
                            kc.RelativeColumn(1.35f);
                            kc.RelativeColumn(1.15f);
                        });

                        KpiCell(kt, 0f, "एकूण खाती", _req.TotalAccountsCount.ToString(), bFont);
                        KpiCell(kt, CbsQuestPdfComponents.DetailHairlineW, "एकूण मुद्दल", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalPrincipal)}", bFont);
                        KpiCell(kt, CbsQuestPdfComponents.DetailHairlineW, "आरंभीची शिल्लक", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalOpening)}", bFont);
                        KpiCell(kt, CbsQuestPdfComponents.DetailHairlineW, "एकूण नावे / जमा", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDebit)} / ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCredit)}", bFont);
                        KpiCell(kt, CbsQuestPdfComponents.DetailHairlineW, "अखेर शिल्लक", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalClosing)}", bFont, CbsQuestPdfComponents.ReceiptHeaderText, CbsQuestPdfComponents.ReceiptHeaderBg);
                    });

                    // 2. Scheme Groups
                    var groups = _req.SchemeGroups ?? new List<FdLedgerPdfSchemeGroupDto>();
                    for (int gIdx = 0; gIdx < groups.Count; gIdx++)
                    {
                        var grp = groups[gIdx];
                        if (gIdx > 0) col.Item().PaddingTop(7f);

                        if (groups.Count > 1 || _req.IsAllCustomers || isConsolidated)
                        {
                            col.Item().Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Layers(layers =>
                            {
                                layers.PrimaryLayer()
                                    .Background(CbsQuestPdfComponents.SuperHeaderBg)
                                    .PaddingLeft(8f).PaddingRight(6f).PaddingVertical(2.6f)
                                    .Row(r =>
                                    {
                                        string codeTag = !string.IsNullOrWhiteSpace(grp.SchemeCode) ? $" ({San(grp.SchemeCode)})" : string.Empty;
                                        r.RelativeItem().Text($"ठेव प्रकार : {CbsQuestPdfComponents.CleanMeta(grp.SchemeName)}{codeTag}  —  {grp.AccountsCount} खाती")
                                            .Bold().FontSize(hFont + 0.3f).FontColor(CbsQuestPdfComponents.TextDark);
                                        r.AutoItem().AlignRight().Text(
                                            $"मुद्दल: ₹ {CbsQuestPdfComponents.FmtAmt(grp.TotalDepositAmount)}  |  नावे: ₹ {CbsQuestPdfComponents.FmtAmt(grp.PeriodTotalDebit)}  |  जमा: ₹ {CbsQuestPdfComponents.FmtAmt(grp.PeriodTotalCredit)}  |  अखेर: ₹ {CbsQuestPdfComponents.FmtAmt(grp.ClosingBalance)}")
                                            .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                    });
                                layers.Layer().BorderLeft(3.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor);
                            });
                        }

                        if (isConsolidated)
                        {
                            col.Item().PaddingTop(2.5f).Element(m => ComposeConsolidatedMiniTable(m, grp, hFont, bFont, nFont, padH));
                            col.Item().PaddingTop(3f).Element(t => ComposeConsolidatedTxTable(t, grp, hFont, bFont, nFont, padH));
                        }
                        else
                        {
                            var accounts = grp.Accounts ?? new List<FdLedgerPdfAccountDto>();
                            for (int aIdx = 0; aIdx < accounts.Count; aIdx++)
                            {
                                var acc = accounts[aIdx];
                                col.Item().PaddingTop(aIdx == 0 ? 3f : 6f).Element(a => ComposeSingleAccountBlock(a, acc, hFont, bFont, nFont, padH));
                            }
                        }
                    }

                    if (!string.IsNullOrWhiteSpace(_req.ClosingBannerText))
                    {
                        col.Item().PaddingTop(5f).Element(cb => CbsQuestPdfComponents.ComposeClosingBanner(cb, San(_req.ClosingBannerText)));
                    }

                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, _req.SignatureMode));
                });

                page.Footer().Element(f =>
                {
                    string fLeft = isConsolidated
                        ? $"एकत्रित मुदत ठेव खातावणी | {CbsQuestPdfComponents.CleanMeta(_req.PeriodText)}"
                        : $"मुदत ठेव खातावणी | {CbsQuestPdfComponents.CleanMeta(_req.CustomerHeaderText)}";
                    CbsQuestPdfComponents.ComposeStandardFooter(f, San(fLeft));
                });
            });
        }

        private static void KpiCell(TableDescriptor kt, float lw, string label, string value, float bFont, string? valueColor = null, string? bg = null)
        {
            CbsQuestPdfComponents.StyledCell(
                kt.Cell(), lw, CbsQuestPdfComponents.DetailHairlineColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c => c.Column(col =>
                {
                    col.Item().Text(label).SemiBold().FontSize(bFont - 0.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                    col.Item().Text(value).Style(QuestPdfFontHelper.NumericStyle(bFont + 0.5f).Bold().FontColor(valueColor ?? CbsQuestPdfComponents.TextDark));
                }),
                bg: bg ?? CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 2.2f);
        }

        private void ComposeConsolidatedMiniTable(IContainer container, FdLedgerPdfSchemeGroupDto grp, float hFont, float bFont, float nFont, float padH)
        {
            bool showCust = _req.IsAllCustomers;
            container.Column(col =>
            {
                col.Item().BorderTop(0.8f).BorderLeft(0.8f).BorderRight(0.8f)
                    .BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Background("#F8FAFC").PaddingHorizontal(4f).PaddingVertical(1.8f)
                    .Text("समाविष्ट मुदत ठेव पावत्यांचा गोषवारा (Included FD Receipts):")
                    .Bold().FontSize(hFont - 0.4f).FontColor(CbsQuestPdfComponents.TextDark);

                col.Item().Border(0.8f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(0.38f);
                        c.RelativeColumn(1.25f);
                        c.RelativeColumn(0.75f);
                        if (showCust) c.RelativeColumn(1.6f);
                        c.RelativeColumn(0.82f);
                        c.RelativeColumn(0.82f);
                        c.RelativeColumn(0.55f);
                        c.RelativeColumn(0.95f);
                        c.RelativeColumn(0.90f);
                        c.RelativeColumn(0.95f);
                        c.RelativeColumn(0.68f);
                    });

                    table.Header(hdr =>
                    {
                        var headers = new List<string> { "#", "FD पावती क्र.", "जुनी पावती" };
                        var aligns = new List<string> { "center", "left", "center" };
                        if (showCust) { headers.Add("खातेदार (CIF)"); aligns.Add("left"); }
                        headers.AddRange(new[] { "ठेव दि.", "मुदत दि.", "दर %", "मुद्दल ₹", "आरंभी ₹", "अखेर शिल्लक ₹", "स्थिती" });
                        aligns.AddRange(new[] { "center", "center", "center", "right", "right", "right", "center" });

                        for (int i = 0; i < headers.Count; i++)
                        {
                            float lw = i == 0 ? 0f : CbsQuestPdfComponents.DetailHairlineW;
                            string align = aligns[i];
                            string title = headers[i];
                            CbsQuestPdfComponents.StyledCell(
                                hdr.Cell(), lw, CbsQuestPdfComponents.DetailHairlineColor,
                                0.7f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                                    box.Text(title).Bold().FontSize(hFont - 0.5f).FontColor(CbsQuestPdfComponents.TextDark);
                                },
                                bg: CbsQuestPdfComponents.SubHeaderBg, padH: padH, padV: 1.8f);
                        }
                    });

                    var accs = grp.Accounts ?? new List<FdLedgerPdfAccountDto>();
                    for (int i = 0; i < accs.Count; i++)
                    {
                        var acc = accs[i];
                        string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                        AddCell(table, 0f, (i + 1).ToString(), "center", true, bFont - 0.3f, nFont - 0.3f, bg, false, padH, 1.5f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(acc.AccountNo), "left", true, bFont - 0.3f, nFont - 0.3f, bg, true, padH, 1.5f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(acc.LegacyAccountNumber), "center", true, bFont - 0.3f, nFont - 0.3f, bg, false, padH, 1.5f, AmberText);
                        if (showCust)
                        {
                            string cText = string.IsNullOrWhiteSpace(acc.CifNo) ? CbsQuestPdfComponents.CleanMeta(acc.CustomerName) : $"{CbsQuestPdfComponents.CleanMeta(acc.CustomerName)} ({San(acc.CifNo)})";
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, cText, "left", false, bFont - 0.3f, nFont - 0.3f, bg, false, padH, 1.5f);
                        }
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtDate(acc.OpeningDate), "center", true, bFont - 0.3f, nFont - 0.3f, bg, false, padH, 1.5f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtDate(acc.MaturityDate), "center", true, bFont - 0.3f, nFont - 0.3f, bg, false, padH, 1.5f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, FmtRate(acc.InterestRate), "center", true, bFont - 0.3f, nFont - 0.3f, bg, false, padH, 1.5f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(acc.DepositAmount), "right", true, bFont - 0.3f, nFont - 0.3f, bg, false, padH, 1.5f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(acc.OpeningBalance), "right", true, bFont - 0.3f, nFont - 0.3f, bg, false, padH, 1.5f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(acc.ClosingBalance), "right", true, bFont - 0.3f, nFont - 0.3f, bg, true, padH, 1.5f, CbsQuestPdfComponents.ReceiptHeaderText);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(acc.StatusText), "center", false, bFont - 0.4f, nFont - 0.4f, bg, false, padH, 1.5f);
                    }
                });
            });
        }

        private static void ComposeConsolidatedTxTable(IContainer container, FdLedgerPdfSchemeGroupDto grp, float hFont, float bFont, float nFont, float padH)
        {
            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(0.38f); // #
                    c.RelativeColumn(0.85f); // दिनांक
                    c.RelativeColumn(1.15f); // FD पावती
                    c.RelativeColumn(1.05f); // व्हाउचर क्र.
                    c.RelativeColumn(2.15f); // तपशील
                    c.RelativeColumn(0.95f); // मुद्दल नावे Dr
                    c.RelativeColumn(0.95f); // मुद्दल जमा Cr
                    c.RelativeColumn(0.90f); // व्याज पोस्टिंग
                    c.RelativeColumn(0.90f); // व्याज अदा / MIS
                    c.RelativeColumn(1.02f); // शिल्लक ₹
                });

                string[] headers =
                {
                    "#", "दिनांक", "FD पावती (जुनी)", "व्हाउचर क्र.", "तपशील",
                    "मुद्दल नावे Dr ₹", "मुद्दल जमा Cr ₹", "व्याज पोस्टिंग ₹", "व्याज अदा/MIS ₹", "शिल्लक ₹"
                };
                string[] aligns = { "center", "center", "left", "center", "left", "right", "right", "right", "right", "right" };
                string?[] hBgs =
                {
                    CbsQuestPdfComponents.SubHeaderBg, CbsQuestPdfComponents.SubHeaderBg,
                    CbsQuestPdfComponents.SubHeaderBg, CbsQuestPdfComponents.SubHeaderBg,
                    CbsQuestPdfComponents.SubHeaderBg, CbsQuestPdfComponents.PaymentHeaderBg,
                    CbsQuestPdfComponents.ReceiptHeaderBg, TealBg, AmberBg, CbsQuestPdfComponents.SuperHeaderBg
                };

                table.Header(hdr =>
                {
                    for (int i = 0; i < headers.Length; i++)
                    {
                        float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                        string align = aligns[i];
                        string title = headers[i];
                        string? hbg = hBgs[i];
                        CbsQuestPdfComponents.StyledCell(
                            hdr.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                            0.9f, CbsQuestPdfComponents.OuterBorderColor,
                            c =>
                            {
                                var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                                box.Text(title).Bold().FontSize(hFont - 0.1f).FontColor(CbsQuestPdfComponents.TextDark);
                            },
                            bg: hbg, padH: padH, padV: 1.8f);
                    }
                });

                // Consolidated Opening B/F
                if (grp.ConsShowOpeningRow)
                {
                    bool hasSplit = grp.ConsOpeningInterest > 0.009m;
                    string accCnt = $"{grp.AccountsCount} खाती";
                    if (!hasSplit)
                    {
                        AddOpeningRow(table, true, grp.ConsOpeningDateText, accCnt, "एकत्रित मागील शिल्लक (Opening B/F)", 0m, grp.ConsOpeningBalance, bFont, nFont, padH, "#F1F5F9");
                    }
                    else
                    {
                        AddOpeningRow(table, true, grp.ConsOpeningDateText, accCnt, "एकत्रित मागील मुद्दल शिल्लक (Principal B/F)", 0m, grp.ConsOpeningPrincipal, bFont, nFont, padH, "#F1F5F9");
                        AddOpeningRow(table, true, grp.ConsOpeningDateText, accCnt, "एकत्रित मागील व्याज पोस्टिंग शिल्लक (Interest B/F)", grp.ConsOpeningInterest, grp.ConsOpeningBalance, bFont, nFont, padH, TealBg);
                    }
                }

                var txs = grp.ConsTransactions ?? new List<FdLedgerPdfTxDto>();
                if (txs.Count == 0)
                {
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(10), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignCenter().Text("निवडलेल्या कालावधीत कोणतेही व्यवहार आढळले नाहीत.").SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                        padH: 4f, padV: 6f);
                }
                else
                {
                    for (int i = 0; i < txs.Count; i++)
                    {
                        var tx = txs[i];
                        string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                        string vch = CbsQuestPdfComponents.CleanMeta(tx.VoucherNo);
                        if (tx.IsPending) vch = $"{vch} (प्रलंबित)";

                        AddCell(table, 0f, string.IsNullOrWhiteSpace(tx.SrNoText) ? (i + 1).ToString() : San(tx.SrNoText), "center", true, bFont, nFont, bg, false, padH, 1.0f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(tx.DateText), "center", true, bFont, nFont, bg, false, padH, 1.0f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(tx.AccountLabel), "left", true, bFont - 0.3f, nFont - 0.3f, bg, true, padH, 1.0f);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, vch, "center", !tx.IsPending, bFont - 0.2f, nFont - 0.2f, bg, false, padH, 1.0f, tx.IsPending ? LienText : CbsQuestPdfComponents.TextDark);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(tx.Narration), "left", false, bFont, nFont, bg, false, padH, 1.0f);
                        AddAmtCell(table, tx.PrincipalDr, bFont, nFont, bg, padH, CbsQuestPdfComponents.PaymentHeaderText);
                        AddAmtCell(table, tx.PrincipalCr, bFont, nFont, bg, padH, CbsQuestPdfComponents.ReceiptHeaderText);
                        AddAmtCell(table, tx.InterestPosted, bFont, nFont, bg, padH, TealText);
                        AddAmtCell(table, tx.InterestPaid, bFont, nFont, bg, padH, AmberText);
                        AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(tx.Balance), "right", true, bFont, nFont, bg, true, padH, 1.0f);
                    }
                }

                // Footer totals
                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan(5), 0f, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text("एकूण व्यवहार / अखेर शिल्लक :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: padH + 1f, padV: 1.8f);
                AddTotalCell(table, FmtCellAmt(grp.ConsTotalPrincipalDr), nFont, CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.PaymentHeaderText, padH);
                AddTotalCell(table, FmtCellAmt(grp.ConsTotalPrincipalCr), nFont, CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.ReceiptHeaderText, padH);
                AddTotalCell(table, FmtCellAmt(grp.ConsTotalInterestPosted), nFont, CbsQuestPdfComponents.TotalGrandBg, TealText, padH);
                AddTotalCell(table, FmtCellAmt(grp.ConsTotalInterestPaid), nFont, CbsQuestPdfComponents.TotalGrandBg, AmberText, padH);
                AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(grp.ClosingBalance)}", nFont, CbsQuestPdfComponents.ReceiptHeaderBg, CbsQuestPdfComponents.ReceiptHeaderText, padH);
            });
        }

        private void ComposeSingleAccountBlock(IContainer container, FdLedgerPdfAccountDto acc, float hFont, float bFont, float nFont, float padH)
        {
            container.Column(col =>
            {
                // Account Header Strip
                col.Item().BorderTop(0.9f).BorderLeft(0.9f).BorderRight(0.9f)
                    .BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Background(CbsQuestPdfComponents.SuperHeaderBg)
                    .PaddingHorizontal(5f).PaddingVertical(2.4f)
                    .Row(r =>
                    {
                        r.RelativeItem().Text(t =>
                        {
                            t.Span("FD पावती नं. : ").Bold().FontSize(hFont).FontColor(CbsQuestPdfComponents.TextMuted);
                            t.Span(CbsQuestPdfComponents.CleanMeta(acc.AccountNo)).Style(QuestPdfFontHelper.NumericStyle(hFont + 0.5f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                            if (!string.IsNullOrWhiteSpace(acc.LegacyAccountNumber))
                                t.Span($"  (जुनी: {San(acc.LegacyAccountNumber)})").Style(QuestPdfFontHelper.NumericStyle(hFont - 0.1f).Bold().FontColor(AmberText));
                            if (!string.IsNullOrWhiteSpace(acc.SchemeName))
                                t.Span($"  |  {San(acc.SchemeName)}").SemiBold().FontSize(hFont - 0.2f).FontColor(CbsQuestPdfComponents.TextDark);
                            if (acc.RenewalCount > 0)
                                t.Span($"  [नूतनी.: {acc.RenewalCount}]").Bold().FontSize(hFont - 0.4f).FontColor("#3730A3");
                            if (_req.IsAllCustomers && !string.IsNullOrWhiteSpace(acc.CustomerName))
                                t.Span($"  |  खातेदार: {San(acc.CustomerName)} {(string.IsNullOrWhiteSpace(acc.CifNo) ? "" : $"({San(acc.CifNo)})")}").SemiBold().FontSize(hFont - 0.2f).FontColor(CbsQuestPdfComponents.TextDark);
                        });
                        r.AutoItem().AlignRight().Text(CbsQuestPdfComponents.CleanMeta(acc.StatusText))
                            .Bold().FontSize(hFont - 0.2f).FontColor(CbsQuestPdfComponents.ReceiptHeaderText);
                    });

                // 7-Cell Metadata Grid
                col.Item().BorderTop(0.6f).BorderLeft(0.9f).BorderRight(0.9f)
                    .BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Background("#F8FAFC").Table(mt =>
                    {
                        mt.ColumnsDefinition(c =>
                        {
                            c.RelativeColumn(0.95f);
                            c.RelativeColumn(0.95f);
                            c.RelativeColumn(0.85f);
                            c.RelativeColumn(1.05f);
                            c.RelativeColumn(0.65f);
                            c.RelativeColumn(1.05f);
                            c.RelativeColumn(1.5f);
                        });
                        MetaCell(mt, 0f, "ठेव दिनांक", CbsQuestPdfComponents.FmtDate(acc.OpeningDate), bFont, true);
                        MetaCell(mt, CbsQuestPdfComponents.DetailHairlineW, "मुदतपूर्ती दिनांक", CbsQuestPdfComponents.FmtDate(acc.MaturityDate), bFont, true);
                        MetaCell(mt, CbsQuestPdfComponents.DetailHairlineW, "कालावधी", CbsQuestPdfComponents.CleanMeta(acc.DurationDisplay), bFont, false);
                        MetaCell(mt, CbsQuestPdfComponents.DetailHairlineW, "मुद्दल ठेव रक्कम", $"₹ {CbsQuestPdfComponents.FmtAmt(acc.DepositAmount)}", bFont, true, CbsQuestPdfComponents.ReceiptHeaderText);
                        MetaCell(mt, CbsQuestPdfComponents.DetailHairlineW, "व्याज दर", FmtRate(acc.InterestRate), bFont, true);
                        MetaCell(mt, CbsQuestPdfComponents.DetailHairlineW, "मुदतपूर्ती रक्कम", $"₹ {CbsQuestPdfComponents.FmtAmt(acc.MaturityAmount)}", bFont, true);
                        MetaCell(mt, CbsQuestPdfComponents.DetailHairlineW, "वारसदार (Nominee)", CbsQuestPdfComponents.CleanMeta(acc.NomineeDisplay), bFont, false);
                    });

                // Optional Lien Warning Strip (no emoji for safe glyph rendering)
                if (acc.IsLienMarked)
                {
                    col.Item().BorderTop(0.6f).BorderLeft(0.9f).BorderRight(0.9f)
                        .BorderColor(CbsQuestPdfComponents.OuterBorderColor).Layers(layers =>
                        {
                            layers.PrimaryLayer()
                                .Background(LienBg).PaddingLeft(8f).PaddingRight(6f).PaddingVertical(2.2f)
                                .Row(r =>
                                {
                                    string loanPart = !string.IsNullOrWhiteSpace(acc.LienLoanAccountNo) ? $" | कर्ज खाते क्र.: {San(acc.LienLoanAccountNo)}" : string.Empty;
                                    string amtPart = acc.LienAmount > 0m ? $" | तारण रक्कम: ₹ {CbsQuestPdfComponents.FmtAmt(acc.LienAmount)}" : string.Empty;
                                    r.RelativeItem().Text($"[तारण नोंद / Lien Warning] सदर पावती कर्जासाठी तारण ठेवलेली आहे{loanPart}{amtPart}")
                                        .Bold().FontSize(bFont - 0.1f).FontColor(LienText);
                                    r.AutoItem().AlignRight().Text("कर्ज नील झाल्याशिवाय बंद करू नये")
                                        .Bold().FontSize(bFont - 0.3f).FontColor(LienText);
                                });
                            layers.Layer().BorderLeft(3.0f).BorderColor(LienBorder);
                        });
                }

                // 9-Column Account Ledger Table
                col.Item().Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(0.40f); // #
                        c.RelativeColumn(0.88f); // दिनांक
                        c.RelativeColumn(1.15f); // व्हाउचर क्र.
                        c.RelativeColumn(2.45f); // तपशील
                        c.RelativeColumn(1.00f); // मुद्दल नावे Dr
                        c.RelativeColumn(1.00f); // मुद्दल जमा Cr
                        c.RelativeColumn(0.95f); // व्याज पोस्टिंग
                        c.RelativeColumn(0.95f); // व्याज अदा / MIS
                        c.RelativeColumn(1.08f); // शिल्लक ₹
                    });

                    string[] headers =
                    {
                        "#", "दिनांक", "व्हाउचर क्र.", "तपशील (Narration / Details)",
                        "मुद्दल नावे Dr ₹", "मुद्दल जमा Cr ₹", "व्याज पोस्टिंग ₹", "व्याज अदा/MIS ₹", "शिल्लक ₹"
                    };
                    string[] aligns = { "center", "center", "center", "left", "right", "right", "right", "right", "right" };
                    string?[] hBgs =
                    {
                        CbsQuestPdfComponents.SubHeaderBg, CbsQuestPdfComponents.SubHeaderBg,
                        CbsQuestPdfComponents.SubHeaderBg, CbsQuestPdfComponents.SubHeaderBg,
                        CbsQuestPdfComponents.PaymentHeaderBg, CbsQuestPdfComponents.ReceiptHeaderBg,
                        TealBg, AmberBg, CbsQuestPdfComponents.SuperHeaderBg
                    };

                    table.Header(hdr =>
                    {
                        for (int i = 0; i < headers.Length; i++)
                        {
                            float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                            string align = aligns[i];
                            string title = headers[i];
                            string? hbg = hBgs[i];
                            CbsQuestPdfComponents.StyledCell(
                                hdr.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                                    box.Text(title).Bold().FontSize(hFont - 0.1f).FontColor(CbsQuestPdfComponents.TextDark);
                                },
                                bg: hbg, padH: padH, padV: 1.8f);
                        }
                    });

                    // Opening B/F row(s)
                    if (acc.ShowOpeningRow)
                    {
                        bool hasSplit = acc.OpeningInterestBalance > 0.009m;
                        if (!hasSplit)
                        {
                            AddOpeningRow(table, false, acc.OpeningDateText, null, "मागील शिल्लक (Opening Balance B/F)", 0m, acc.OpeningBalance, bFont, nFont, padH, "#F1F5F9");
                        }
                        else
                        {
                            AddOpeningRow(table, false, acc.OpeningDateText, null, "मागील मुद्दल शिल्लक (Opening Principal B/F)", 0m, acc.OpeningPrincipalBalance, bFont, nFont, padH, "#F1F5F9");
                            AddOpeningRow(table, false, acc.OpeningDateText, null, "मागील व्याज पोस्टिंग शिल्लक (Opening Interest B/F)", acc.OpeningInterestBalance, acc.OpeningBalance, bFont, nFont, padH, TealBg);
                        }
                    }

                    var txs = acc.Transactions ?? new List<FdLedgerPdfTxDto>();
                    if (txs.Count == 0)
                    {
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell().ColumnSpan(9), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                            0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text("निवडलेल्या कालावधीत कोणतेही व्यवहार आढळले नाहीत.").SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                            padH: 4f, padV: 6f);
                    }
                    else
                    {
                        for (int i = 0; i < txs.Count; i++)
                        {
                            var tx = txs[i];
                            string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                            string vch = CbsQuestPdfComponents.CleanMeta(tx.VoucherNo);
                            if (tx.IsPending) vch = $"{vch} (प्रलंबित)";

                            AddCell(table, 0f, string.IsNullOrWhiteSpace(tx.SrNoText) ? (i + 1).ToString() : San(tx.SrNoText), "center", true, bFont, nFont, bg, false, padH, 1.0f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(tx.DateText), "center", true, bFont, nFont, bg, false, padH, 1.0f);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, vch, "center", !tx.IsPending, bFont - 0.1f, nFont - 0.1f, bg, false, padH, 1.0f, tx.IsPending ? LienText : CbsQuestPdfComponents.TextDark);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(tx.Narration), "left", false, bFont, nFont, bg, false, padH, 1.0f);
                            AddAmtCell(table, tx.PrincipalDr, bFont, nFont, bg, padH, CbsQuestPdfComponents.PaymentHeaderText);
                            AddAmtCell(table, tx.PrincipalCr, bFont, nFont, bg, padH, CbsQuestPdfComponents.ReceiptHeaderText);
                            AddAmtCell(table, tx.InterestPosted, bFont, nFont, bg, padH, TealText);
                            AddAmtCell(table, tx.InterestPaid, bFont, nFont, bg, padH, AmberText);
                            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(tx.Balance), "right", true, bFont, nFont, bg, true, padH, 1.0f);
                        }
                    }

                    // Account Footer Totals
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(4), 0f, CbsQuestPdfComponents.ColDividerColor,
                        0f, CbsQuestPdfComponents.OuterBorderColor,
                        c => c.AlignRight().Text("एकूण व्यवहार / अखेर शिल्लक :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                        topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: padH + 1f, padV: 1.8f);
                    AddTotalCell(table, FmtCellAmt(acc.TotalPrincipalDr), nFont, CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.PaymentHeaderText, padH);
                    AddTotalCell(table, FmtCellAmt(acc.TotalPrincipalCr), nFont, CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.ReceiptHeaderText, padH);
                    AddTotalCell(table, FmtCellAmt(acc.TotalInterestPosted), nFont, CbsQuestPdfComponents.TotalGrandBg, TealText, padH);
                    AddTotalCell(table, FmtCellAmt(acc.TotalInterestPaid), nFont, CbsQuestPdfComponents.TotalGrandBg, AmberText, padH);
                    AddTotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(acc.ClosingBalance)}", nFont, CbsQuestPdfComponents.ReceiptHeaderBg, CbsQuestPdfComponents.ReceiptHeaderText, padH);
                });
            });
        }

        private static void MetaCell(TableDescriptor mt, float lw, string label, string value, float bFont, bool numeric, string? color = null)
        {
            CbsQuestPdfComponents.StyledCell(
                mt.Cell(), lw, CbsQuestPdfComponents.DetailHairlineColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c => c.Column(col =>
                {
                    col.Item().Text(label).SemiBold().FontSize(bFont - 0.8f).FontColor(CbsQuestPdfComponents.TextMuted);
                    var st = numeric ? QuestPdfFontHelper.NumericStyle(bFont) : QuestPdfFontHelper.DefaultStyle(bFont);
                    col.Item().Text(value).Style(st.Bold().FontColor(color ?? CbsQuestPdfComponents.TextDark));
                }),
                bg: "#F8FAFC", padH: 3f, padV: 2f);
        }

        private static void AddOpeningRow(
            TableDescriptor table, bool hasAccCol, string? dateText, string? accText, string label,
            decimal intPosted, decimal balance, float bFont, float nFont, float padH, string bg)
        {
            AddCell(table, 0f, "-", "center", true, bFont, nFont, bg, true, padH, 1.0f);
            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(dateText), "center", true, bFont, nFont, bg, true, padH, 1.0f);
            if (hasAccCol)
                AddCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(accText), "left", true, bFont - 0.2f, nFont - 0.2f, bg, true, padH, 1.0f);
            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, "-", "center", true, bFont, nFont, bg, false, padH, 1.0f);
            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, label, "left", false, bFont, nFont, bg, true, padH, 1.0f);
            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, "-", "right", true, bFont, nFont, bg, false, padH, 1.0f, CbsQuestPdfComponents.TextDash);
            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, "-", "right", true, bFont, nFont, bg, false, padH, 1.0f, CbsQuestPdfComponents.TextDash);
            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, intPosted > 0m ? $"₹ {CbsQuestPdfComponents.FmtAmt(intPosted)}" : "-", "right", true, bFont, nFont, bg, intPosted > 0m, padH, 1.0f, intPosted > 0m ? TealText : CbsQuestPdfComponents.TextDash);
            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, "-", "right", true, bFont, nFont, bg, false, padH, 1.0f, CbsQuestPdfComponents.TextDash);
            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, $"₹ {CbsQuestPdfComponents.FmtAmt(balance)}", "right", true, bFont, nFont, bg, true, padH, 1.0f);
        }

        private static void AddAmtCell(TableDescriptor table, decimal amount, float bFont, float nFont, string? bg, float padH, string color)
        {
            bool nonZero = amount != 0m;
            AddCell(table, CbsQuestPdfComponents.DetailHairlineW, FmtCellAmt(amount), "right", true, bFont, nFont, bg, nonZero, padH, 1.0f, nonZero ? color : CbsQuestPdfComponents.TextDash);
        }

        private static void AddTotalCell(TableDescriptor table, string text, float nFont, string bg, string color, float padH)
        {
            CbsQuestPdfComponents.StyledCell(
                table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c => c.AlignRight().Text(text).Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(color)),
                topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: bg, padH: padH, padV: 1.8f);
        }

        private static void AddCell(
            TableDescriptor table, float lw, string text, string align, bool numeric,
            float bFont, float nFont, string? bg, bool bold, float padH, float padV, string? color = null)
        {
            var st = numeric ? QuestPdfFontHelper.NumericStyle(nFont) : QuestPdfFontHelper.DefaultStyle(bFont);
            st = bold ? st.Bold().FontColor(color ?? CbsQuestPdfComponents.TextPrimary) : st.FontColor(color ?? CbsQuestPdfComponents.TextPrimary);

            CbsQuestPdfComponents.StyledCell(
                table.Cell(), lw, CbsQuestPdfComponents.DetailHairlineColor,
                0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                c =>
                {
                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                    box.Text(text).Style(st);
                },
                bg: bg, padH: padH, padV: padV);
        }
    }
}
