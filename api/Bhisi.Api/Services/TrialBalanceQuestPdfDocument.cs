using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class TerijPdfRowDto
    {
        public string? Code { get; set; }
        public string? Name { get; set; }
        public decimal SignedOpening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal SignedClosing { get; set; }
        public bool IsContraOpen { get; set; }
        public bool IsContraClose { get; set; }
    }

    public class TerijPdfTotalsDto
    {
        public decimal Opening { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Closing { get; set; }
    }

    public class TerijPdfGroupDto
    {
        public string? Heading { get; set; }
        public string? SubTotalLabel { get; set; }
        public List<TerijPdfRowDto> Rows { get; set; } = new();
        public TerijPdfTotalsDto Totals { get; set; } = new();
    }

    public class TrialBalanceFlatPdfRowDto
    {
        public string? Code { get; set; }
        public string? Name { get; set; }
        public bool IsGroup { get; set; }
        public int Level { get; set; }
        public decimal OpeningDr { get; set; }
        public decimal OpeningCr { get; set; }
        public decimal TransDr { get; set; }
        public decimal TransCr { get; set; }
        public decimal ClosingDr { get; set; }
        public decimal ClosingCr { get; set; }
    }

    public class TrialBalanceGrossTotalsDto
    {
        public decimal OpeningDr { get; set; }
        public decimal OpeningCr { get; set; }
        public decimal TransDr { get; set; }
        public decimal TransCr { get; set; }
        public decimal ClosingDr { get; set; }
        public decimal ClosingCr { get; set; }
    }

    public class TrialBalancePdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? FinancialYearCode { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public string Variant { get; set; } = "standard"; // "standard" | "namuna-n"
        public string ViewMode { get; set; } = "terij1";  // "terij1" | "flat"
        public string SignatureMode { get; set; } = "4-tier";
        public bool IsMarathiDigits { get; set; } = true;
        public int PendingVouchersCount { get; set; }
        public decimal PendingVouchersAmount { get; set; }
        public bool IsBalanced { get; set; } = true;
        public decimal ClosingDifference { get; set; }
        public List<TerijPdfGroupDto> Section1Groups { get; set; } = new();
        public TerijPdfTotalsDto Section1Total { get; set; } = new();
        public List<TerijPdfGroupDto> Section2Groups { get; set; } = new();
        public TerijPdfTotalsDto Section2Total { get; set; } = new();
        public List<TrialBalanceFlatPdfRowDto> FlatRows { get; set; } = new();
        public TrialBalanceGrossTotalsDto GrossTotals { get; set; } = new();
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";
    }

    /// <summary>
    /// Executive QuestPDF document for तेरीज पत्रक नं - १, नमुना 'न', and 6-column Trial Balance.
    /// </summary>
    public class TrialBalanceQuestPdfDocument : IDocument
    {
        private readonly TrialBalancePdfRequestDto _req;

        public TrialBalanceQuestPdfDocument(TrialBalancePdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private string Dig(string? s) =>
            _req.IsMarathiDigits ? CbsQuestPdfComponents.ToMarathiDigits(s) : (s ?? string.Empty);

        private string Amt(decimal v, bool allowNeg = true) =>
            CbsQuestPdfComponents.FmtAmt(v, _req.IsMarathiDigits, allowNegative: allowNeg);

        private string AmtOrDash(decimal v) =>
            Math.Abs(v) < 0.004m ? "-" : CbsQuestPdfComponents.FmtAmt(Math.Abs(v), _req.IsMarathiDigits, allowNegative: false);

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
            bool isFlat = string.Equals(_req.ViewMode?.Trim(), "flat", StringComparison.OrdinalIgnoreCase);
            bool isNamunaN = string.Equals(_req.Variant?.Trim(), "namuna-n", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 18f : 20f;
            float marginV = 15f;
            float headerFont = isPortrait ? 8.9f : 9.4f;
            float bodyFont = isPortrait ? 8.8f : 9.3f;
            float numFont = isPortrait ? 8.4f : 8.9f;

            string reportTitle = isNamunaN
                ? "तेरीज पत्रक नं - १ (नमुना 'न')"
                : (isFlat ? "तेरीज पत्रक — ६ कॉलम (TRIAL BALANCE)" : "तेरीज पत्रक नं - १ (TRIAL BALANCE)");

            string periodText = Dig($"{CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)}");
            string fyText = string.IsNullOrWhiteSpace(_req.FinancialYearCode) ? "-" : Dig(_req.FinancialYearCode.Trim());
            string? draftBanner = _req.PendingVouchersCount > 0
                ? $"सूचना: {Dig(_req.PendingVouchersCount.ToString())} अपास (Pending) व्हाउचर (₹ {Amt(_req.PendingVouchersAmount, false)}) प्रलंबित आहेत."
                : null;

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
                        Dig(_req.RegNo ?? "-"),
                        Dig(_req.RegDate ?? "-"),
                        _req.BranchName ?? "सर्व शाखा",
                        reportTitle,
                        "आर्थिक वर्ष",
                        fyText,
                        "कालावधी",
                        periodText,
                        draftBanner
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    if (isFlat)
                    {
                        ComposeFlatSixColumnTable(col.Item(), headerFont, bodyFont, numFont);
                    }
                    else
                    {
                        ComposeTerijSectionTable(
                            col.Item(),
                            "विभाग १ : जमा बाजू — देयता व उत्पन्न (Liabilities & Income)",
                            _req.Section1Groups,
                            "एकूण विभाग १ (देयता + उत्पन्न) :",
                            _req.Section1Total,
                            headerFont,
                            bodyFont,
                            numFont
                        );

                        col.Item().PaddingTop(10).Element(sec2 =>
                            ComposeTerijSectionTable(
                                sec2,
                                "विभाग २ : नावे बाजू — मालमत्ता व खर्च (Assets & Expenses)",
                                _req.Section2Groups,
                                "एकूण विभाग २ (मालमत्ता + खर्च) :",
                                _req.Section2Total,
                                headerFont,
                                bodyFont,
                                numFont
                            ));
                    }

                    // Closing Summary & Live Tally Banner
                    decimal totalDr = isFlat ? _req.GrossTotals.ClosingDr : _req.Section2Total.Closing;
                    decimal totalCr = isFlat ? _req.GrossTotals.ClosingCr : _req.Section1Total.Closing;

                    col.Item().PaddingTop(8).Element(b =>
                    {
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            b,
                            $"एकूण अखेर नावे : ₹ {Amt(totalDr, false)}   |   एकूण अखेर जमा : ₹ {Amt(totalCr, false)}",
                            showTally: true,
                            isTallied: _req.IsBalanced,
                            diffAmount: _req.ClosingDifference
                        );
                    });

                    // Multi-tier Signatures
                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, _req.SignatureMode));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"{reportTitle} | आ.व. {fyText} | {periodText}"));
            });
        }

        private void ComposeTerijSectionTable(
            IContainer container,
            string sectionHeading,
            List<TerijPdfGroupDto> groups,
            string grandTotalLabel,
            TerijPdfTotalsDto grandTotal,
            float headerFont,
            float bodyFont,
            float numFont)
        {
            container.Column(col =>
            {
                col.Item().PaddingBottom(2.5f).Text(sectionHeading).Bold().FontSize(bodyFont + 0.6f).FontColor(CbsQuestPdfComponents.SlateDark);

                col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(cols =>
                    {
                        cols.RelativeColumn(4.2f);  // लेजर क्र. व खाते नाव
                        cols.RelativeColumn(1.45f); // आरंभिक शिल्लक
                        cols.RelativeColumn(1.45f); // नावे व्यवहार
                        cols.RelativeColumn(1.45f); // जमा व्यवहार
                        cols.RelativeColumn(1.45f); // अखेरची शिल्लक
                    });

                    table.Header(header =>
                    {
                        void HCell(float leftW, string text, bool alignRight = false)
                        {
                            CbsQuestPdfComponents.StyledCell(
                                header.Cell(), leftW, CbsQuestPdfComponents.ColDividerColor, 1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    IContainer al = alignRight ? c.AlignRight() : c.AlignLeft();
                                    al.Text(text).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark);
                                },
                                bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3.5f, padV: 3.2f
                            );
                        }

                        HCell(0f, "लेजर क्र. व खाते नाव (Particulars)");
                        HCell(CbsQuestPdfComponents.ColDividerW, "आरंभिक शिल्लक ₹", alignRight: true);
                        HCell(CbsQuestPdfComponents.ColDividerW, "नावे व्यवहार ₹", alignRight: true);
                        HCell(CbsQuestPdfComponents.ColDividerW, "जमा व्यवहार ₹", alignRight: true);
                        HCell(CbsQuestPdfComponents.ColDividerW, "अखेरची शिल्लक ₹", alignRight: true);
                    });

                    int totalRowsRendered = 0;
                    foreach (var grp in groups)
                    {
                        if (grp.Rows == null || grp.Rows.Count == 0) continue;

                        // Group heading band
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell().ColumnSpan(5),
                            0f, CbsQuestPdfComponents.ColDividerColor,
                            0.7f, CbsQuestPdfComponents.GroupBottomBorderColor,
                            c => c.AlignLeft().Text(grp.Heading ?? "-").Bold().FontSize(bodyFont + 0.1f).FontColor(CbsQuestPdfComponents.TextDark),
                            topWidth: totalRowsRendered > 0 ? 0.8f : 0f,
                            topColor: CbsQuestPdfComponents.GroupTopBorderColor,
                            bg: CbsQuestPdfComponents.GroupBg, padH: 4f, padV: 2.5f
                        );

                        foreach (var row in grp.Rows)
                        {
                            totalRowsRendered++;
                            string codePart = string.IsNullOrWhiteSpace(row.Code) ? string.Empty : $"{Dig(row.Code.Trim())}  ";
                            string labelText = $"{codePart}{(row.Name ?? "-").Trim()}";
                            if (row.IsContraClose) labelText += "  [विपरीत]";

                            CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignLeft().Text(labelText).Medium().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextPrimary),
                                bg: null, padH: 4f, padV: 2.0f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignRight().Text(Amt(row.SignedOpening))
                                    .Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(row.IsContraOpen ? "#B91C1C" : CbsQuestPdfComponents.TextPrimary)),
                                bg: null, padH: 3.5f, padV: 2.0f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignRight().Text(Amt(row.Debit, false))
                                    .Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                                bg: null, padH: 3.5f, padV: 2.0f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignRight().Text(Amt(row.Credit, false))
                                    .Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                                bg: null, padH: 3.5f, padV: 2.0f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignRight().Text(Amt(row.SignedClosing))
                                    .Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(row.IsContraClose ? "#B91C1C" : CbsQuestPdfComponents.TextDark)),
                                bg: null, padH: 3.5f, padV: 2.0f);
                        }

                        // Group Subtotal Row
                        CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor,
                            0.7f, CbsQuestPdfComponents.TotalInnerBorderColor,
                            c => c.AlignRight().Text(grp.SubTotalLabel ?? "उप-एकूण :").Bold().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark),
                            topWidth: 0.6f, topColor: CbsQuestPdfComponents.TotalInnerBorderColor, bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.4f);

                        void SubNum(decimal v, bool allowNeg)
                        {
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                0.7f, CbsQuestPdfComponents.TotalInnerBorderColor,
                                c => c.AlignRight().Text(Amt(v, allowNeg)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                                topWidth: 0.6f, topColor: CbsQuestPdfComponents.TotalInnerBorderColor, bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 2.4f);
                        }

                        SubNum(grp.Totals.Opening, true);
                        SubNum(grp.Totals.Debit, false);
                        SubNum(grp.Totals.Credit, false);
                        SubNum(grp.Totals.Closing, true);
                    }

                    if (totalRowsRendered == 0)
                    {
                        CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(5), 0f, CbsQuestPdfComponents.ColDividerColor,
                            CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text("या विभागात खाती आढळली नाहीत.").Medium().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextMuted),
                            bg: null, padH: 4f, padV: 8f);
                    }

                    // Section Grand Total
                    CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor,
                        0f, CbsQuestPdfComponents.OuterBorderColor,
                        c => c.AlignRight().Text(grandTotalLabel).Bold().FontSize(bodyFont + 0.2f).FontColor(CbsQuestPdfComponents.TextDark),
                        topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4f, padV: 3.2f);

                    void GrandNum(decimal v, bool allowNeg)
                    {
                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text(Amt(v, allowNeg)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3.5f, padV: 3.2f);
                    }

                    GrandNum(grandTotal.Opening, true);
                    GrandNum(grandTotal.Debit, false);
                    GrandNum(grandTotal.Credit, false);
                    GrandNum(grandTotal.Closing, true);
                });
            });
        }

        private void ComposeFlatSixColumnTable(
            IContainer container,
            float headerFont,
            float bodyFont,
            float numFont)
        {
            container.Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(cols =>
                {
                    cols.RelativeColumn(3.55f); // खाते
                    cols.RelativeColumn(1.08f); // आरंभी नावे
                    cols.RelativeColumn(1.08f); // आरंभी जमा
                    cols.RelativeColumn(1.08f); // व्यवहार नावे
                    cols.RelativeColumn(1.08f); // व्यवहार जमा
                    cols.RelativeColumn(1.08f); // अखेर नावे
                    cols.RelativeColumn(1.08f); // अखेर जमा
                });

                table.Header(header =>
                {
                    void SuperH(uint span, float leftW, string text, string bgColor)
                    {
                        CbsQuestPdfComponents.StyledCell(
                            header.Cell().ColumnSpan(span), leftW, CbsQuestPdfComponents.OuterBorderColor,
                            0.8f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignCenter().Text(text).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark),
                            bg: bgColor, padH: 3f, padV: 2.8f
                        );
                    }

                    SuperH(1, 0f, "खाते तपशील", CbsQuestPdfComponents.SuperHeaderBg);
                    SuperH(2, CbsQuestPdfComponents.ColDividerW, "आरंभिक शिल्लक (Opening)", CbsQuestPdfComponents.SuperHeaderBg);
                    SuperH(2, CbsQuestPdfComponents.ColDividerW, "व्यवहार (Transactions)", CbsQuestPdfComponents.SuperHeaderBg);
                    SuperH(2, CbsQuestPdfComponents.ColDividerW, "अखेरची शिल्लक (Closing)", CbsQuestPdfComponents.SuperHeaderBg);

                    void SubH(float leftW, string text, bool alignRight = true)
                    {
                        CbsQuestPdfComponents.StyledCell(
                            header.Cell(), leftW, CbsQuestPdfComponents.ColDividerColor,
                            1.0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => (alignRight ? c.AlignRight() : c.AlignLeft()).Text(text).Bold().FontSize(headerFont - 0.3f).FontColor(CbsQuestPdfComponents.TextDark),
                            bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3f, padV: 2.6f
                        );
                    }

                    SubH(0f, "लेजर क्र. व खाते नाव", alignRight: false);
                    SubH(CbsQuestPdfComponents.ColDividerW, "नावे (Dr ₹)");
                    SubH(CbsQuestPdfComponents.ColDividerW, "जमा (Cr ₹)");
                    SubH(CbsQuestPdfComponents.ColDividerW, "नावे (Dr ₹)");
                    SubH(CbsQuestPdfComponents.ColDividerW, "जमा (Cr ₹)");
                    SubH(CbsQuestPdfComponents.ColDividerW, "नावे (Dr ₹)");
                    SubH(CbsQuestPdfComponents.ColDividerW, "जमा (Cr ₹)");
                });

                for (int i = 0; i < _req.FlatRows.Count; i++)
                {
                    var row = _req.FlatRows[i];
                    string? bg = row.IsGroup ? CbsQuestPdfComponents.GroupBg : ((i % 2 == 1) ? CbsQuestPdfComponents.TotalSubBg : null);
                    float btmW = row.IsGroup ? 0.6f : CbsQuestPdfComponents.DetailHairlineW;
                    string btmC = row.IsGroup ? CbsQuestPdfComponents.GroupBottomBorderColor : CbsQuestPdfComponents.DetailHairlineColor;
                    float indent = Math.Max(0, row.Level) * 6f;

                    string codePart = string.IsNullOrWhiteSpace(row.Code) ? string.Empty : $"{Dig(row.Code.Trim())} - ";
                    string label = $"{codePart}{(row.Name ?? "-").Trim()}";

                    CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, btmW, btmC,
                        c =>
                        {
                            var txt = c.PaddingLeft(indent).AlignLeft().Text(label).FontSize(bodyFont - 0.2f)
                                .FontColor(row.IsGroup ? CbsQuestPdfComponents.TextDark : CbsQuestPdfComponents.TextPrimary);
                            if (row.IsGroup) txt.Bold(); else txt.Medium();
                        },
                        bg: bg, padH: 3.5f, padV: 2.0f);

                    void NumCell(decimal val)
                    {
                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmC,
                            c => c.AlignRight().Text(AmtOrDash(val)).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 2.8f, padV: 2.0f);
                    }

                    NumCell(row.OpeningDr);
                    NumCell(row.OpeningCr);
                    NumCell(row.TransDr);
                    NumCell(row.TransCr);
                    NumCell(row.ClosingDr);
                    NumCell(row.ClosingCr);
                }

                // Grand Total
                CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text("एकूण बेरीज (Grand Total) :").Bold().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4f, padV: 3.2f);

                void TotalCell(decimal val)
                {
                    CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                        c => c.AlignRight().Text(Amt(val, false)).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.2f).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                        topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2.8f, padV: 3.2f);
                }

                TotalCell(_req.GrossTotals.OpeningDr);
                TotalCell(_req.GrossTotals.OpeningCr);
                TotalCell(_req.GrossTotals.TransDr);
                TotalCell(_req.GrossTotals.TransCr);
                TotalCell(_req.GrossTotals.ClosingDr);
                TotalCell(_req.GrossTotals.ClosingCr);
            });
        }
    }
}
