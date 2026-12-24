using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class PnlPdfRowDto
    {
        public string? Label { get; set; }
        public int Level { get; set; }
        public bool IsGroup { get; set; }
        public bool IsNetRow { get; set; }
        public decimal PrevAmount { get; set; }
        public decimal CurrAmount { get; set; }
    }

    public class ProfitAndLossPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? FinancialYearCode { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public string? PreviousYearHeading { get; set; }
        public string? PreviousYearLabel { get; set; }
        public string? CurrentYearLabel { get; set; }
        public string SignatureMode { get; set; } = "form-n-statutory";
        public List<PnlPdfRowDto> ExpenseRows { get; set; } = new();
        public List<PnlPdfRowDto> IncomeRows { get; set; } = new();
        public decimal GrandLeftPrev { get; set; }
        public decimal GrandLeftCurr { get; set; }
        public decimal GrandRightPrev { get; set; }
        public decimal GrandRightCurr { get; set; }
        public decimal NetProfit { get; set; }
        public decimal NetLoss { get; set; }
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "landscape";
    }

    /// <summary>
    /// Executive QuestPDF document for नमुना 'न' — नफा-तोटा पत्रक (Profit &amp; Loss Statement).
    /// 6-column side-by-side T-format using BorderLeft inside QuestPDF Layers.
    /// </summary>
    public class ProfitAndLossQuestPdfDocument : IDocument
    {
        private readonly ProfitAndLossPdfRequestDto _req;

        public ProfitAndLossQuestPdfDocument(ProfitAndLossPdfRequestDto req)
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

            float marginH = isPortrait ? 14f : 18f;
            float marginV = 15f;
            float headerFont = isPortrait ? 8.4f : 9.2f;
            float bodyFont = isPortrait ? 8.3f : 9.1f;
            float numFont = isPortrait ? 7.9f : 8.7f;

            string fyCode = string.IsNullOrWhiteSpace(_req.FinancialYearCode) ? "-" : _req.FinancialYearCode.Trim();
            string periodText = $"{CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)}";
            string prevHead = string.IsNullOrWhiteSpace(_req.PreviousYearHeading) ? "मागील वर्ष" : _req.PreviousYearHeading.Trim();
            string prevSub = string.IsNullOrWhiteSpace(_req.PreviousYearLabel) ? prevHead : $"{prevHead}\n({_req.PreviousYearLabel.Trim()})";
            string currSub = string.IsNullOrWhiteSpace(_req.CurrentYearLabel) ? "चालू वर्ष" : $"चालू वर्ष\n({_req.CurrentYearLabel.Trim()})";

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
                        _req.AddressLine ?? string.Empty,
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "सर्व शाखा",
                        "नमुना 'न' — नफा-तोटा पत्रक (PROFIT & LOSS)",
                        "आर्थिक वर्ष",
                        fyCode,
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            // Left: Expenditure
                            cols.RelativeColumn(1.28f); // Prev
                            cols.RelativeColumn(3.38f); // Particulars
                            cols.RelativeColumn(1.34f); // Curr
                            // Right: Income
                            cols.RelativeColumn(1.28f); // Prev (CenterDividerW left)
                            cols.RelativeColumn(3.38f); // Particulars
                            cols.RelativeColumn(1.34f); // Curr
                        });

                        table.Header(header =>
                        {
                            // Super Header
                            CbsQuestPdfComponents.StyledCell(
                                header.Cell().ColumnSpan(3), 0f, CbsQuestPdfComponents.OuterBorderColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignCenter().Text("खर्च व तोटा बाजू (EXPENDITURE)").Bold().FontSize(headerFont + 0.4f).FontColor(CbsQuestPdfComponents.PaymentHeaderText),
                                bg: CbsQuestPdfComponents.PaymentHeaderBg, padH: 3f, padV: 3.2f
                            );
                            CbsQuestPdfComponents.StyledCell(
                                header.Cell().ColumnSpan(3), CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignCenter().Text("जमा व उत्पन्न बाजू (INCOME)").Bold().FontSize(headerFont + 0.4f).FontColor(CbsQuestPdfComponents.ReceiptHeaderText),
                                bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 3f, padV: 3.2f
                            );

                            void SubH(float leftW, string leftColor, string text, bool alignCenter = false, bool alignRight = false)
                            {
                                CbsQuestPdfComponents.StyledCell(
                                    header.Cell(), leftW, leftColor, 1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c =>
                                    {
                                        IContainer al = alignRight ? c.AlignRight() : (alignCenter ? c.AlignCenter() : c.AlignLeft());
                                        al.Text(text).Bold().FontSize(headerFont - 0.3f).FontColor(CbsQuestPdfComponents.TextDark);
                                    },
                                    bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3.2f, padV: 2.8f
                                );
                            }

                            SubH(0f, CbsQuestPdfComponents.ColDividerColor, prevSub, alignRight: true);
                            SubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "तपशील (Particulars)");
                            SubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, currSub, alignRight: true);

                            SubH(CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor, prevSub, alignRight: true);
                            SubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "तपशील (Particulars)");
                            SubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, currSub, alignRight: true);
                        });

                        int maxRows = Math.Max(_req.ExpenseRows.Count, _req.IncomeRows.Count);
                        for (int i = 0; i < maxRows; i++)
                        {
                            PnlPdfRowDto? left = i < _req.ExpenseRows.Count ? _req.ExpenseRows[i] : null;
                            PnlPdfRowDto? right = i < _req.IncomeRows.Count ? _req.IncomeRows[i] : null;

                            RenderHalfRow(table, left, isRightHalf: false, bodyFont, numFont);
                            RenderHalfRow(table, right, isRightHalf: true, bodyFont, numFont);
                        }

                        // Grand Total Row
                        void TotalCell(float leftW, string leftColor, string text, bool isNum, bool alignRight = true)
                        {
                            CbsQuestPdfComponents.StyledCell(
                                table.Cell(), leftW, leftColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    IContainer al = alignRight ? c.AlignRight() : c.AlignLeft();
                                    if (isNum)
                                        al.Text(text).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                    else
                                        al.Text(text).Bold().FontSize(bodyFont + 0.1f).FontColor(CbsQuestPdfComponents.TextDark);
                                },
                                topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor,
                                bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3.5f, padV: 3.5f
                            );
                        }

                        TotalCell(0f, CbsQuestPdfComponents.ColDividerColor, FmtSigned(_req.GrandLeftPrev), true);
                        TotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "एकूण खर्च व निव्वळ नफा", false, alignRight: false);
                        TotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, FmtSigned(_req.GrandLeftCurr), true);

                        TotalCell(CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor, FmtSigned(_req.GrandRightPrev), true);
                        TotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "एकूण उत्पन्न व निव्वळ तोटा", false, alignRight: false);
                        TotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, FmtSigned(_req.GrandRightCurr), true);
                    });

                    // Closing Summary Banner
                    decimal diff = Math.Abs(_req.GrandLeftCurr - _req.GrandRightCurr);
                    bool isTallied = diff < 0.01m;
                    string summaryText = _req.NetLoss > 0.004m
                        ? $"चालू वर्षाचा निव्वळ तोटा (Net Loss) : ₹ {CbsQuestPdfComponents.FmtAmt(_req.NetLoss)}"
                        : $"चालू वर्षाचा निव्वळ नफा (Net Profit) : ₹ {CbsQuestPdfComponents.FmtAmt(_req.NetProfit)}";

                    col.Item().PaddingTop(8).Element(b =>
                        CbsQuestPdfComponents.ComposeClosingBanner(b, summaryText, showTally: true, isTallied: isTallied, diffAmount: diff));

                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, _req.SignatureMode));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"नफा-तोटा पत्रक (नमुना 'न') | आ.व. {fyCode} | {periodText}"));
            });
        }

        private static string FmtSigned(decimal amount)
        {
            if (Math.Abs(amount) < 0.004m) return "-";
            string abs = CbsQuestPdfComponents.FmtAmt(amount);
            return amount < 0 ? $"-{abs}" : abs;
        }

        private static void RenderHalfRow(TableDescriptor table, PnlPdfRowDto? row, bool isRightHalf, float bodyFont, float numFont)
        {
            float firstLeftW = isRightHalf ? CbsQuestPdfComponents.CenterDividerW : 0f;
            string firstLeftColor = isRightHalf ? CbsQuestPdfComponents.CenterDividerColor : CbsQuestPdfComponents.ColDividerColor;

            if (row == null)
            {
                CbsQuestPdfComponents.StyledCell(table.Cell(), firstLeftW, firstLeftColor,
                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(string.Empty), bg: null, padH: 3f, padV: 2.0f);
                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(string.Empty), bg: null, padH: 3f, padV: 2.0f);
                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(string.Empty), bg: null, padH: 3f, padV: 2.0f);
                return;
            }

            bool isBold = row.IsGroup || row.IsNetRow;
            string? bg = row.IsNetRow ? CbsQuestPdfComponents.TotalBalBg : (row.IsGroup ? CbsQuestPdfComponents.GroupBg : null);
            float topW = row.IsNetRow ? 0.9f : (row.IsGroup ? 0.6f : 0f);
            float btmW = row.IsNetRow ? 0.9f : (row.IsGroup ? 0.6f : CbsQuestPdfComponents.DetailHairlineW);
            string btmC = (row.IsGroup || row.IsNetRow) ? CbsQuestPdfComponents.GroupBottomBorderColor : CbsQuestPdfComponents.DetailHairlineColor;
            float indent = Math.Max(0, row.Level) * 7f;

            string prevColor = row.PrevAmount < -0.004m ? "#B91C1C" : CbsQuestPdfComponents.TextPrimary;
            string currColor = row.CurrAmount < -0.004m ? "#B91C1C" : CbsQuestPdfComponents.TextDark;

            CbsQuestPdfComponents.StyledCell(table.Cell(), firstLeftW, firstLeftColor, btmW, btmC,
                c =>
                {
                    var st = QuestPdfFontHelper.NumericStyle(numFont).FontColor(prevColor);
                    c.AlignRight().Text(FmtSigned(row.PrevAmount)).Style(isBold ? st.Bold() : st);
                },
                topWidth: topW, topColor: CbsQuestPdfComponents.GroupTopBorderColor, bg: bg, padH: 3.2f, padV: 2.1f);

            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmC,
                c =>
                {
                    var txt = c.PaddingLeft(indent).AlignLeft().Text((row.Label ?? "-").Trim()).FontSize(bodyFont)
                        .FontColor(isBold ? CbsQuestPdfComponents.TextDark : CbsQuestPdfComponents.TextPrimary);
                    if (isBold) txt.Bold(); else txt.Medium();
                },
                topWidth: topW, topColor: CbsQuestPdfComponents.GroupTopBorderColor, bg: bg, padH: 3.5f, padV: 2.1f);

            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmC,
                c =>
                {
                    var st = QuestPdfFontHelper.NumericStyle(numFont).FontColor(currColor);
                    c.AlignRight().Text(FmtSigned(row.CurrAmount)).Style(isBold ? st.Bold() : st);
                },
                topWidth: topW, topColor: CbsQuestPdfComponents.GroupTopBorderColor, bg: bg, padH: 3.2f, padV: 2.1f);
        }
    }
}
