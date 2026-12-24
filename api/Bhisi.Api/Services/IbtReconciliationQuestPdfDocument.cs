using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class IbtPairPdfDto
    {
        public string? BranchAName { get; set; }
        public decimal BranchAPosition { get; set; }
        public string? BranchBName { get; set; }
        public decimal BranchBPosition { get; set; }
        public decimal Difference { get; set; }
        public bool IsTallied { get; set; }
        public decimal TotalTurnover { get; set; }
        public int VoucherCount { get; set; }
    }

    public class IbtVoucherPdfDto
    {
        public string? VoucherDate { get; set; }
        public string? VoucherNo { get; set; }
        public string? BranchName { get; set; }
        public string? TargetBranchName { get; set; }
        public string? RelatedVoucherNo { get; set; }
        public string? Module { get; set; }
        public string? IbtDrCr { get; set; }
        public decimal Amount { get; set; }
        public string? Narration { get; set; }
        public string? Status { get; set; }
    }

    public class IbtUnreconciledPdfDto
    {
        public string? VoucherDate { get; set; }
        public string? VoucherNo { get; set; }
        public string? BranchName { get; set; }
        public string? TargetBranchName { get; set; }
        public decimal Amount { get; set; }
        public string? Status { get; set; }
        public string? Reason { get; set; }
    }

    public class IbtReconciliationPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? FinancialYearCode { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public decimal TotalTurnover { get; set; }
        public int TotalVouchersCount { get; set; }
        public decimal TotalDiscrepancy { get; set; }
        public string? OverallStatus { get; set; }
        public List<IbtPairPdfDto> Pairs { get; set; } = new();
        public List<IbtVoucherPdfDto> Vouchers { get; set; } = new();
        public List<IbtUnreconciledPdfDto> UnreconciledItems { get; set; } = new();
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "landscape";
    }

    /// <summary>
    /// Executive QuestPDF document for आंतर-शाखा ताळमेळ अहवाल (IBT Reconciliation Report).
    /// </summary>
    public class IbtReconciliationQuestPdfDocument : IDocument
    {
        private readonly IbtReconciliationPdfRequestDto _req;

        public IbtReconciliationQuestPdfDocument(IbtReconciliationPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string FmtPos(decimal v)
        {
            string tag = v >= 0 ? "येणे/Dr" : "देणे/Cr";
            return $"₹ {CbsQuestPdfComponents.FmtAmt(v)} ({tag})";
        }

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 14f : 18f;
            float headerFont = isPortrait ? 8.4f : 9.0f;
            float bodyFont = isPortrait ? 8.3f : 8.9f;
            float numFont = isPortrait ? 8.0f : 8.6f;

            string fyCode = string.IsNullOrWhiteSpace(_req.FinancialYearCode) ? "-" : _req.FinancialYearCode.Trim();
            string periodText = $"{CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)}";
            bool allTallied = Math.Abs(_req.TotalDiscrepancy) < 0.01m;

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
                        "सर्व शाखा (आंतर-शाखा)",
                        "आंतर-शाखा ताळमेळ अहवाल (IBT RECONCILIATION)",
                        "आर्थिक वर्ष",
                        fyCode,
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    // Part 1: Pairwise Matrix
                    col.Item().PaddingBottom(2.5f).Text("भाग १ : शाखा जोड्यानिहाय ताळमेळ मॅट्रिक्स (Pairwise Reconciliation Matrix)")
                        .Bold().FontSize(bodyFont + 0.5f).FontColor(CbsQuestPdfComponents.SlateDark);

                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            cols.RelativeColumn(1.7f);
                            cols.RelativeColumn(1.6f);
                            cols.RelativeColumn(1.7f);
                            cols.RelativeColumn(1.6f);
                            cols.RelativeColumn(1.15f);
                            cols.RelativeColumn(1.3f);
                            cols.RelativeColumn(1.15f);
                        });

                        table.Header(h =>
                        {
                            void HCell(float lw, string txt, bool right = false, bool center = false)
                            {
                                CbsQuestPdfComponents.StyledCell(
                                    h.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, 1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => (right ? c.AlignRight() : (center ? c.AlignCenter() : c.AlignLeft())).Text(txt).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark),
                                    bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3.5f, padV: 3.0f
                                );
                            }
                            HCell(0f, "शाखा A");
                            HCell(CbsQuestPdfComponents.ColDividerW, "शाखा A स्थिती (₹)", right: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "शाखा B");
                            HCell(CbsQuestPdfComponents.ColDividerW, "शाखा B स्थिती (₹)", right: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "तफावत (₹)", right: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "उलाढाल (₹)", right: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "स्थिती", center: true);
                        });

                        if (_req.Pairs.Count == 0)
                        {
                            CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(7), 0f, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Text("या कालावधीत आंतर-शाखा व्यवहार आढळले नाहीत.").Medium().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextMuted),
                                bg: null, padH: 4f, padV: 8f);
                        }
                        else
                        {
                            for (int i = 0; i < _req.Pairs.Count; i++)
                            {
                                var p = _req.Pairs[i];
                                string? bg = i % 2 == 1 ? CbsQuestPdfComponents.TotalSubBg : null;
                                CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(p.BranchAName)).Medium().FontSize(bodyFont), bg: bg, padH: 3.5f, padV: 2.3f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(FmtPos(p.BranchAPosition)).Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDark)), bg: bg, padH: 3.5f, padV: 2.3f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(p.BranchBName)).Medium().FontSize(bodyFont), bg: bg, padH: 3.5f, padV: 2.3f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(FmtPos(p.BranchBPosition)).Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDark)), bg: bg, padH: 3.5f, padV: 2.3f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(p.Difference)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(p.IsTallied ? CbsQuestPdfComponents.TallyOkColor : CbsQuestPdfComponents.TallyErrColor)), bg: bg, padH: 3.5f, padV: 2.3f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(p.TotalTurnover)).Style(QuestPdfFontHelper.NumericStyle(numFont)), bg: bg, padH: 3.5f, padV: 2.3f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(p.IsTallied ? "जुळले" : "तफावत").Bold().FontSize(bodyFont - 0.3f).FontColor(p.IsTallied ? CbsQuestPdfComponents.TallyOkColor : CbsQuestPdfComponents.TallyErrColor), bg: bg, padH: 3f, padV: 2.3f);
                            }
                        }
                    });

                    // Part 2: Unreconciled Radar
                    if (_req.UnreconciledItems.Count > 0)
                    {
                        col.Item().PaddingTop(8).PaddingBottom(2.5f).Text($"भाग २ : असंगत / न जुळलेले व्हाउचर्स रडार ({_req.UnreconciledItems.Count})")
                            .Bold().FontSize(bodyFont + 0.5f).FontColor("#991B1B");

                        col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                        {
                            table.ColumnsDefinition(cols =>
                            {
                                cols.RelativeColumn(1.05f);
                                cols.RelativeColumn(1.5f);
                                cols.RelativeColumn(2.2f);
                                cols.RelativeColumn(1.2f);
                                cols.RelativeColumn(1.0f);
                                cols.RelativeColumn(3.0f);
                            });

                            table.Header(h =>
                            {
                                void HCell(float lw, string txt, bool right = false, bool center = false)
                                {
                                    CbsQuestPdfComponents.StyledCell(
                                        h.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, 1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                        c => (right ? c.AlignRight() : (center ? c.AlignCenter() : c.AlignLeft())).Text(txt).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark),
                                        bg: "#FEE2E2", padH: 3.2f, padV: 2.8f
                                    );
                                }
                                HCell(0f, "दिनांक", center: true);
                                HCell(CbsQuestPdfComponents.ColDividerW, "व्हाउचर क्र.", center: true);
                                HCell(CbsQuestPdfComponents.ColDividerW, "शाखा → लक्ष्य शाखा");
                                HCell(CbsQuestPdfComponents.ColDividerW, "रक्कम (₹)", right: true);
                                HCell(CbsQuestPdfComponents.ColDividerW, "स्थिती", center: true);
                                HCell(CbsQuestPdfComponents.ColDividerW, "असंगतीचे कारण");
                            });

                            foreach (var u in _req.UnreconciledItems)
                            {
                                CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.FmtDate(u.VoucherDate)).Style(QuestPdfFontHelper.NumericStyle(numFont)), bg: null, padH: 3f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(u.VoucherNo)).Style(QuestPdfFontHelper.NumericStyle(numFont).SemiBold()), bg: null, padH: 3f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignLeft().Text($"{CbsQuestPdfComponents.CleanMeta(u.BranchName)} → {CbsQuestPdfComponents.CleanMeta(u.TargetBranchName)}").Medium().FontSize(bodyFont - 0.2f), bg: null, padH: 3.2f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(u.Amount)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold()), bg: null, padH: 3.2f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(u.Status)).Medium().FontSize(bodyFont - 0.4f), bg: null, padH: 3f, padV: 2.1f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(u.Reason)).Medium().FontSize(bodyFont - 0.2f).FontColor("#7F1D1D"), bg: null, padH: 3.2f, padV: 2.1f);
                            }
                        });
                    }

                    // Part 3: Pairwise Vouchers Statement
                    if (_req.Vouchers.Count > 0)
                    {
                        col.Item().PaddingTop(8).PaddingBottom(2.5f).Text($"भाग ३ : आंतर-शाखा व्हाउचर तपशील ({_req.Vouchers.Count} नोंदी)")
                            .Bold().FontSize(bodyFont + 0.5f).FontColor(CbsQuestPdfComponents.SlateDark);

                        col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                        {
                            table.ColumnsDefinition(cols =>
                            {
                                cols.RelativeColumn(1.0f);
                                cols.RelativeColumn(1.55f);
                                cols.RelativeColumn(2.0f);
                                cols.RelativeColumn(0.9f);
                                cols.RelativeColumn(3.2f);
                                cols.RelativeColumn(1.35f);
                            });

                            table.Header(h =>
                            {
                                void HCell(float lw, string txt, bool right = false, bool center = false)
                                {
                                    CbsQuestPdfComponents.StyledCell(
                                        h.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, 1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                        c => (right ? c.AlignRight() : (center ? c.AlignCenter() : c.AlignLeft())).Text(txt).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark),
                                        bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3.2f, padV: 2.8f
                                    );
                                }
                                HCell(0f, "दिनांक", center: true);
                                HCell(CbsQuestPdfComponents.ColDividerW, "व्हाउचर क्र.", center: true);
                                HCell(CbsQuestPdfComponents.ColDividerW, "शाखा → लक्ष्य");
                                HCell(CbsQuestPdfComponents.ColDividerW, "विभाग", center: true);
                                HCell(CbsQuestPdfComponents.ColDividerW, "तपशील");
                                HCell(CbsQuestPdfComponents.ColDividerW, "रक्कम (₹)", right: true);
                            });

                            for (int i = 0; i < _req.Vouchers.Count; i++)
                            {
                                var v = _req.Vouchers[i];
                                string? bg = i % 2 == 1 ? CbsQuestPdfComponents.TotalSubBg : null;
                                CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.FmtDate(v.VoucherDate)).Style(QuestPdfFontHelper.NumericStyle(numFont)), bg: bg, padH: 3f, padV: 2.0f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(v.VoucherNo)).Style(QuestPdfFontHelper.NumericStyle(numFont).SemiBold()), bg: bg, padH: 3f, padV: 2.0f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignLeft().Text($"{CbsQuestPdfComponents.CleanMeta(v.BranchName)} → {CbsQuestPdfComponents.CleanMeta(v.TargetBranchName)}").Medium().FontSize(bodyFont - 0.3f), bg: bg, padH: 3f, padV: 2.0f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(v.Module)).Medium().FontSize(bodyFont - 0.4f), bg: bg, padH: 2.5f, padV: 2.0f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(v.Narration)).Medium().FontSize(bodyFont - 0.2f), bg: bg, padH: 3.2f, padV: 2.0f);
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text($"{CbsQuestPdfComponents.FmtAmt(v.Amount)} {v.IbtDrCr}".Trim()).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold()), bg: bg, padH: 3.2f, padV: 2.0f);
                            }
                        });
                    }

                    col.Item().PaddingTop(8).Element(b =>
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            b,
                            $"एकूण आंतर-शाखा उलाढाल : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalTurnover)}   |   एकूण व्हाउचर : {_req.TotalVouchersCount}",
                            showTally: true,
                            isTallied: allTallied,
                            diffAmount: _req.TotalDiscrepancy
                        ));

                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, "3-tier"));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"आंतर-शाखा ताळमेळ अहवाल | {periodText}"));
            });
        }
    }
}
