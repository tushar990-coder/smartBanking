using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class CrrLedgerItemPdfDto
    {
        public string? LedgerName { get; set; }
        public string? AccountType { get; set; }
        public decimal Balance { get; set; }
    }

    public class CrrDailyRowPdfDto
    {
        public string? DisplayDate { get; set; }
        public string? DayOfWeek { get; set; }
        public decimal TotalDeposits { get; set; }
        public decimal CashInHand { get; set; }
        public decimal BankCurrent { get; set; }
        public decimal TotalLiquidCash { get; set; }
        public decimal CrrPercent { get; set; }
        public decimal RequiredAmount { get; set; }
        public decimal SurplusDeficit { get; set; }
        public string? StatusBadge { get; set; }
    }

    public class CrrBranchRetentionPdfDto
    {
        public string? BranchName { get; set; }
        public decimal ApprovedCashLimit { get; set; }
        public decimal ActualCashBalance { get; set; }
        public decimal Variance { get; set; }
        public decimal InsuranceLimit { get; set; }
        public bool IsBreached { get; set; }
        public string? StatusBadge { get; set; }
    }

    public class CrrPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? AsOnDate { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public string Scope { get; set; } = "full"; // "full" | "summary" | "daily" | "branch"
        public decimal TargetCrrPercent { get; set; } = 3m;
        public decimal StatutoryMinPercent { get; set; } = 3m;
        public decimal StatutoryMaxPercent { get; set; } = 6m;
        public decimal TotalDeposits { get; set; }
        public decimal FixedDeposits { get; set; }
        public decimal SavingDeposits { get; set; }
        public decimal RecurringDeposits { get; set; }
        public decimal PigmyDeposits { get; set; }
        public decimal CashInHand { get; set; }
        public decimal BankCurrentBalances { get; set; }
        public decimal TotalLiquidCash { get; set; }
        public decimal ActualCrrPercent { get; set; }
        public decimal RequiredCrrAmount { get; set; }
        public decimal SurplusDeficitAmount { get; set; }
        public string? ComplianceStatus { get; set; }
        public string? StatusTextMarathi { get; set; }
        public bool IsEligibleForContribution { get; set; }
        public List<CrrLedgerItemPdfDto> CashDetails { get; set; } = new();
        public List<CrrLedgerItemPdfDto> BankCurrentDetails { get; set; } = new();
        public decimal AverageCrrPercent { get; set; }
        public int DeficitDaysCount { get; set; }
        public List<CrrDailyRowPdfDto> DailyRows { get; set; } = new();
        public List<CrrBranchRetentionPdfDto> BranchRows { get; set; } = new();
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";
    }

    /// <summary>
    /// Executive QuestPDF document for CRR (रोख राखीव प्रमाण व तरलता अहवाल).
    /// </summary>
    public class CrrQuestPdfDocument : IDocument
    {
        private readonly CrrPdfRequestDto _req;

        public CrrQuestPdfDocument(CrrPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
            string scope = (_req.Scope ?? "full").Trim().ToLowerInvariant();
            bool showSummary = scope == "full" || scope == "summary";
            bool showDaily = (scope == "full" || scope == "daily") && _req.DailyRows.Count > 0;
            bool showBranch = (scope == "full" || scope == "branch") && _req.BranchRows.Count > 0;

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 15f : 18f;
            float headerFont = isPortrait ? 8.4f : 9.0f;
            float bodyFont = isPortrait ? 8.3f : 8.9f;
            float numFont = isPortrait ? 7.9f : 8.5f;

            string asOn = CbsQuestPdfComponents.FmtDate(_req.AsOnDate);
            bool isComplied = !string.Equals(_req.ComplianceStatus, "Deficit", StringComparison.OrdinalIgnoreCase);

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(marginH);
                page.MarginVertical(15f);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bodyFont).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Header().Element(h =>
                {
                    CbsQuestPdfComponents.ComposeExecutiveHeader(
                        h,
                        CbsQuestPdfComponents.CleanMeta(_req.SansthaName),
                        _req.AddressLine ?? string.Empty,
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "सर्व शाखा एकत्रित",
                        "रोख राखीव प्रमाण व तरलता अहवाल (CRR REPORT)",
                        "लक्ष्य CRR",
                        $"{_req.TargetCrrPercent:0.00}% (किमान {_req.StatutoryMinPercent:0.##}%)",
                        "अखेर दिनांक",
                        asOn
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    if (showSummary)
                    {
                        col.Item().PaddingBottom(2.5f).Text("भाग १ : CRR सारांश व ठेवी दायित्व (NDTL Summary)")
                            .Bold().FontSize(bodyFont + 0.5f).FontColor(CbsQuestPdfComponents.SlateDark);

                        col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
                        {
                            t.ColumnsDefinition(c =>
                            {
                                c.RelativeColumn(2.4f);
                                c.RelativeColumn(1.3f);
                                c.RelativeColumn(2.4f);
                                c.RelativeColumn(1.3f);
                            });

                            void Kv(float lw, string lbl, string val, bool boldVal = false, string? bg = null)
                            {
                                CbsQuestPdfComponents.StyledCell(t.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignLeft().Text(lbl).Medium().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextPrimary), bg: bg, padH: 3.5f, padV: 2.2f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c =>
                                    {
                                        var st = QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDark);
                                        c.AlignRight().Text(val).Style(boldVal ? st.Bold() : st);
                                    }, bg: bg, padH: 3.5f, padV: 2.2f);
                            }

                            Kv(0f, "एकूण ठेवी दायित्व (NDTL)", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDeposits)}", true, CbsQuestPdfComponents.GroupBg);
                            Kv(CbsQuestPdfComponents.ColDividerW, "प्रत्यक्ष रोख शिल्लक (Cash)", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.CashInHand)}", true, CbsQuestPdfComponents.GroupBg);

                            Kv(0f, "मुदत ठेवी (FD)", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.FixedDeposits)}");
                            Kv(CbsQuestPdfComponents.ColDividerW, "बँक चालू व बचत तरल खाती", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.BankCurrentBalances)}");

                            Kv(0f, "बचत ठेवी (Saving)", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.SavingDeposits)}");
                            Kv(CbsQuestPdfComponents.ColDividerW, "एकूण उपलब्ध तरल रोख", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalLiquidCash)}", true);

                            Kv(0f, "आवर्ती ठेवी (RD)", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.RecurringDeposits)}");
                            Kv(CbsQuestPdfComponents.ColDividerW, "प्रत्यक्ष राखलेले CRR (%)", $"{_req.ActualCrrPercent:0.00}%", true);

                            Kv(0f, "पिग्मी / दैनिक ठेवी", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.PigmyDeposits)}");
                            Kv(CbsQuestPdfComponents.ColDividerW, "आवश्यक किमान CRR रक्कम", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.RequiredCrrAmount)}", true);

                            Kv(0f, "अनुपालन स्थिती", _req.StatusTextMarathi ?? "-", true, CbsQuestPdfComponents.TotalGrandBg);
                            Kv(CbsQuestPdfComponents.ColDividerW, "अधिशेष (+) / तुटवडा (-)",
                                $"{(_req.SurplusDeficitAmount >= 0 ? "+" : "-")}₹ {CbsQuestPdfComponents.FmtAmt(_req.SurplusDeficitAmount)}", true, CbsQuestPdfComponents.TotalGrandBg);
                        });

                        if (_req.CashDetails.Count > 0 || _req.BankCurrentDetails.Count > 0)
                        {
                            col.Item().PaddingTop(6).PaddingBottom(2).Text("लेजरनिहाय रोख व तरल बँक शिल्लक तपशील")
                                .Bold().FontSize(bodyFont + 0.2f).FontColor(CbsQuestPdfComponents.SlateDark);

                            col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
                            {
                                t.ColumnsDefinition(c =>
                                {
                                    c.RelativeColumn(4.0f);
                                    c.RelativeColumn(1.6f);
                                    c.RelativeColumn(1.6f);
                                });
                                t.Header(h =>
                                {
                                    CbsQuestPdfComponents.StyledCell(h.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, 0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                        c => c.AlignLeft().Text("लेजर नाव").Bold().FontSize(headerFont), bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3.5f, padV: 2.5f);
                                    CbsQuestPdfComponents.StyledCell(h.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                        c => c.AlignCenter().Text("प्रकार").Bold().FontSize(headerFont), bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3f, padV: 2.5f);
                                    CbsQuestPdfComponents.StyledCell(h.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                        c => c.AlignRight().Text("शिल्लक रक्कम (₹)").Bold().FontSize(headerFont), bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3.5f, padV: 2.5f);
                                });

                                foreach (var cItem in _req.CashDetails)
                                {
                                    CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(cItem.LedgerName)).Medium().FontSize(bodyFont - 0.1f), padH: 3.5f, padV: 1.9f);
                                    CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        c => c.AlignCenter().Text("रोख (Cash)").Medium().FontSize(bodyFont - 0.2f), padH: 3f, padV: 1.9f);
                                    CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(cItem.Balance)).Style(QuestPdfFontHelper.NumericStyle(numFont)), padH: 3.5f, padV: 1.9f);
                                }
                                foreach (var bItem in _req.BankCurrentDetails)
                                {
                                    CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(bItem.LedgerName)).Medium().FontSize(bodyFont - 0.1f), padH: 3.5f, padV: 1.9f);
                                    CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(bItem.AccountType)).Medium().FontSize(bodyFont - 0.2f), padH: 3f, padV: 1.9f);
                                    CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(bItem.Balance)).Style(QuestPdfFontHelper.NumericStyle(numFont)), padH: 3.5f, padV: 1.9f);
                                }
                            });
                        }
                    }

                    if (showDaily)
                    {
                        col.Item().PaddingTop(8).PaddingBottom(2.5f).Text($"भाग २ : दैनिक CRR कल नोंदवही ({CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)} | सरासरी {_req.AverageCrrPercent:0.00}% | तूट दिवस: {_req.DeficitDaysCount})")
                            .Bold().FontSize(bodyFont + 0.3f).FontColor(CbsQuestPdfComponents.SlateDark);

                        col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
                        {
                            t.ColumnsDefinition(c =>
                            {
                                c.RelativeColumn(1.1f);
                                c.RelativeColumn(1.3f);
                                c.RelativeColumn(1.1f);
                                c.RelativeColumn(1.1f);
                                c.RelativeColumn(1.15f);
                                c.RelativeColumn(0.8f);
                                c.RelativeColumn(1.15f);
                                c.RelativeColumn(1.15f);
                                c.RelativeColumn(0.95f);
                            });

                            t.Header(h =>
                            {
                                void HCell(float lw, string txt, bool right = true, bool center = false)
                                {
                                    CbsQuestPdfComponents.StyledCell(h.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, 0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                        c => (center ? c.AlignCenter() : (right ? c.AlignRight() : c.AlignLeft())).Text(txt).Bold().FontSize(headerFont - 0.5f),
                                        bg: CbsQuestPdfComponents.SubHeaderBg, padH: 2.5f, padV: 2.5f);
                                }
                                HCell(0f, "तारीख", false, true);
                                HCell(CbsQuestPdfComponents.ColDividerW, "एकूण ठेवी");
                                HCell(CbsQuestPdfComponents.ColDividerW, "रोख");
                                HCell(CbsQuestPdfComponents.ColDividerW, "बँक तरल");
                                HCell(CbsQuestPdfComponents.ColDividerW, "एकूण तरल");
                                HCell(CbsQuestPdfComponents.ColDividerW, "CRR %");
                                HCell(CbsQuestPdfComponents.ColDividerW, "आवश्यक ₹");
                                HCell(CbsQuestPdfComponents.ColDividerW, "अधिशेष/तूट");
                                HCell(CbsQuestPdfComponents.ColDividerW, "स्थिती", false, true);
                            });

                            for (int i = 0; i < _req.DailyRows.Count; i++)
                            {
                                var r = _req.DailyRows[i];
                                string? bg = i % 2 == 1 ? CbsQuestPdfComponents.TotalSubBg : null;
                                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(r.DisplayDate)).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f)), bg: bg, padH: 2f, padV: 1.9f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(r.TotalDeposits)).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f)), bg: bg, padH: 2.2f, padV: 1.9f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(r.CashInHand)).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f)), bg: bg, padH: 2.2f, padV: 1.9f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(r.BankCurrent)).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f)), bg: bg, padH: 2.2f, padV: 1.9f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(r.TotalLiquidCash)).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f).Bold()), bg: bg, padH: 2.2f, padV: 1.9f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text($"{r.CrrPercent:0.00}%").Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f).Bold()), bg: bg, padH: 2.2f, padV: 1.9f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(r.RequiredAmount)).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f)), bg: bg, padH: 2.2f, padV: 1.9f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text($"{(r.SurplusDeficit >= 0 ? "+" : "-")}{CbsQuestPdfComponents.FmtAmt(r.SurplusDeficit)}")
                                        .Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f).Bold().FontColor(r.SurplusDeficit >= 0 ? CbsQuestPdfComponents.TallyOkColor : CbsQuestPdfComponents.TallyErrColor)), bg: bg, padH: 2.2f, padV: 1.9f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(r.StatusBadge)).Medium().FontSize(bodyFont - 0.5f), bg: bg, padH: 2f, padV: 1.9f);
                            }
                        });
                    }

                    if (showBranch)
                    {
                        col.Item().PaddingTop(8).PaddingBottom(2.5f).Text("भाग ३ : शाखानिहाय रोख धारणा मर्यादा व तिजोरी विमा सुरक्षा")
                            .Bold().FontSize(bodyFont + 0.3f).FontColor(CbsQuestPdfComponents.SlateDark);

                        col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
                        {
                            t.ColumnsDefinition(c =>
                            {
                                c.RelativeColumn(2.4f);
                                c.RelativeColumn(1.4f);
                                c.RelativeColumn(1.4f);
                                c.RelativeColumn(1.3f);
                                c.RelativeColumn(1.4f);
                                c.RelativeColumn(1.2f);
                            });

                            t.Header(h =>
                            {
                                void HCell(float lw, string txt, bool right = true, bool center = false)
                                {
                                    CbsQuestPdfComponents.StyledCell(h.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, 0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                        c => (center ? c.AlignCenter() : (right ? c.AlignRight() : c.AlignLeft())).Text(txt).Bold().FontSize(headerFont - 0.2f),
                                        bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3f, padV: 2.5f);
                                }
                                HCell(0f, "शाखा", false, false);
                                HCell(CbsQuestPdfComponents.ColDividerW, "मंजूर मर्यादा ₹");
                                HCell(CbsQuestPdfComponents.ColDividerW, "प्रत्यक्ष रोख ₹");
                                HCell(CbsQuestPdfComponents.ColDividerW, "फरक ₹");
                                HCell(CbsQuestPdfComponents.ColDividerW, "तिजोरी विमा ₹");
                                HCell(CbsQuestPdfComponents.ColDividerW, "स्थिती", false, true);
                            });

                            foreach (var b in _req.BranchRows)
                            {
                                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(b.BranchName)).Medium().FontSize(bodyFont), padH: 3.5f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(b.ApprovedCashLimit)).Style(QuestPdfFontHelper.NumericStyle(numFont)), padH: 3f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(b.ActualCashBalance)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold()), padH: 3f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text($"{(b.Variance >= 0 ? "+" : "-")}{CbsQuestPdfComponents.FmtAmt(b.Variance)}").Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(b.IsBreached ? CbsQuestPdfComponents.TallyErrColor : CbsQuestPdfComponents.TallyOkColor)), padH: 3f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(b.InsuranceLimit)).Style(QuestPdfFontHelper.NumericStyle(numFont)), padH: 3f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(b.StatusBadge)).Bold().FontSize(bodyFont - 0.3f).FontColor(b.IsBreached ? CbsQuestPdfComponents.TallyErrColor : CbsQuestPdfComponents.TallyOkColor), padH: 2.5f, padV: 2.1f);
                            }
                        });
                    }

                    col.Item().PaddingTop(8).Element(b =>
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            b,
                            $"प्रत्यक्ष CRR : {_req.ActualCrrPercent:0.00}%   |   आवश्यक : ₹ {CbsQuestPdfComponents.FmtAmt(_req.RequiredCrrAmount)}   |   स्थिती : {(_req.IsEligibleForContribution ? "अंशदानास पात्र" : "तूट / निरीक्षण आवश्यक")}",
                            showTally: true,
                            isTallied: isComplied,
                            diffAmount: isComplied ? 0m : Math.Abs(_req.SurplusDeficitAmount)
                        ));

                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, "3-tier"));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"CRR अहवाल | दिनांक {asOn} अखेर"));
            });
        }
    }
}
