using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class SwanidhiLinePdfDto
    {
        public string? SrNo { get; set; }
        public string? Particular { get; set; }
        public string? Reference { get; set; }
        public decimal AmountRupees { get; set; }
        public decimal AmountLakhs { get; set; }
        public bool IsSubItem { get; set; }
        public bool IsBold { get; set; }
    }

    public class SwanidhiPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? AsOnDate { get; set; }
        public decimal Multiplier { get; set; } = 10m;
        public List<SwanidhiLinePdfDto> InclusionRows { get; set; } = new();
        public decimal TotalGrossRupees { get; set; }
        public decimal TotalGrossLakhs { get; set; }
        public List<SwanidhiLinePdfDto> DeductionRows { get; set; } = new();
        public decimal TotalDeductionRupees { get; set; }
        public decimal TotalDeductionLakhs { get; set; }
        public decimal NetSwanidhiRupees { get; set; }
        public decimal NetSwanidhiLakhs { get; set; }
        public decimal MaxBorrowingLimitRupees { get; set; }
        public decimal SavingBalance { get; set; }
        public decimal FdBalance { get; set; }
        public decimal RdBalance { get; set; }
        public decimal PigmyBalance { get; set; }
        public decimal OutsideBankLoans { get; set; }
        public decimal ActualOutsideLiabilities { get; set; }
        public decimal SurplusHeadroom { get; set; }
        public bool IsComplied { get; set; } = true;
        public string? ComplianceStatusText { get; set; }
        public string? DetailedComplianceNote { get; set; }
        public decimal CertifiedNetProfit { get; set; }
        public decimal AverageDividendRate { get; set; }
        public decimal EstimatedDividendAmount { get; set; }
        public decimal SurplusProfitInOwnedFunds { get; set; }
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";
    }

    /// <summary>
    /// Executive QuestPDF document for महाराष्ट्र सहकारी संस्था नियम, १९६१ नियम ३५ स्वनिधी व कमाल उचल मर्यादा अहवाल.
    /// </summary>
    public class SwanidhiQuestPdfDocument : IDocument
    {
        private readonly SwanidhiPdfRequestDto _req;

        public SwanidhiQuestPdfDocument(SwanidhiPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string FmtLakh(decimal v) => v.ToString("0.00");
        private static decimal ToLakh(decimal rupees) => Math.Round(rupees / 100000m, 2);

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 18f : 22f;
            float headerFont = 9.0f;
            float bodyFont = 8.9f;
            float numFont = 8.6f;

            string asOn = CbsQuestPdfComponents.FmtDate(_req.AsOnDate);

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
                        _req.BranchName ?? "सर्व शाखा (एकत्रित)",
                        "नियम ३५ — स्वनिधी व कमाल उचल मर्यादा विवरणपत्र",
                        "उचल गुणक",
                        $"{_req.Multiplier:0.##} पट",
                        "अखेर दिनांक",
                        asOn
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    // Part 1: Owned Funds Calculation
                    col.Item().PaddingBottom(2.5f).Text("भाग १ : स्वनिधी गणन विवरणपत्र (Calculation of Owned Funds — Rule 35)")
                        .Bold().FontSize(bodyFont + 0.5f).FontColor(CbsQuestPdfComponents.SlateDark);

                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            cols.RelativeColumn(0.75f);
                            cols.RelativeColumn(4.25f);
                            cols.RelativeColumn(2.1f);
                            cols.RelativeColumn(1.65f);
                            cols.RelativeColumn(1.25f);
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
                            HCell(0f, "अ.क्र.", center: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "तपशील (Particulars)");
                            HCell(CbsQuestPdfComponents.ColDividerW, "संदर्भ / आधार");
                            HCell(CbsQuestPdfComponents.ColDividerW, "रक्कम रुपयांत (₹)", right: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "लाखांत (Lakhs)", right: true);
                        });

                        void BandRow(string title)
                        {
                            CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(5), 0f, CbsQuestPdfComponents.ColDividerColor,
                                0.6f, CbsQuestPdfComponents.GroupBottomBorderColor,
                                c => c.AlignLeft().Text(title).Bold().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark),
                                bg: CbsQuestPdfComponents.GroupBg, padH: 4f, padV: 2.3f);
                        }

                        void DataLine(SwanidhiLinePdfDto line)
                        {
                            float indent = line.IsSubItem ? 12f : 0f;
                            string label = line.IsSubItem ? $"• {line.Particular}" : (line.Particular ?? "-");
                            CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Text(line.SrNo ?? "").Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextPrimary)), bg: null, padH: 2.5f, padV: 2.0f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c =>
                                {
                                    var t = c.PaddingLeft(indent).AlignLeft().Text(label).FontSize(line.IsSubItem ? bodyFont - 0.3f : bodyFont)
                                        .FontColor(line.IsSubItem ? CbsQuestPdfComponents.TextMuted : CbsQuestPdfComponents.TextPrimary);
                                    if (line.IsBold) t.Bold(); else t.Medium();
                                }, bg: null, padH: 3.5f, padV: 2.0f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignLeft().Text(line.Reference ?? "-").Medium().FontSize(bodyFont - 0.4f).FontColor(CbsQuestPdfComponents.TextMuted), bg: null, padH: 3f, padV: 2.0f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(line.AmountRupees)).Style(QuestPdfFontHelper.NumericStyle(numFont)), bg: null, padH: 3.5f, padV: 2.0f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignRight().Text(FmtLakh(line.AmountLakhs)).Style(QuestPdfFontHelper.NumericStyle(numFont)), bg: null, padH: 3.5f, padV: 2.0f);
                        }

                        void TotalRow(string sr, string label, decimal rupees, decimal lakhs, string bg, float topW = 0.8f)
                        {
                            CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, 0.7f, CbsQuestPdfComponents.TotalInnerBorderColor,
                                c => c.AlignCenter().Text(sr).Bold().FontSize(bodyFont), topWidth: topW, bg: bg, padH: 2.5f, padV: 2.8f);
                            CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(2), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.7f, CbsQuestPdfComponents.TotalInnerBorderColor,
                                c => c.AlignRight().Text(label).Bold().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark), topWidth: topW, bg: bg, padH: 4f, padV: 2.8f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.7f, CbsQuestPdfComponents.TotalInnerBorderColor,
                                c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(rupees)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)), topWidth: topW, bg: bg, padH: 3.5f, padV: 2.8f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.7f, CbsQuestPdfComponents.TotalInnerBorderColor,
                                c => c.AlignRight().Text(FmtLakh(lakhs)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)), topWidth: topW, bg: bg, padH: 3.5f, padV: 2.8f);
                        }

                        BandRow("(अ) स्वनिधीमध्ये समाविष्ट होणारे घटक (Inclusions)");
                        foreach (var l in _req.InclusionRows) DataLine(l);
                        TotalRow("", "एकूण - (अ) सकल स्वनिधी (Gross Owned Funds) :", _req.TotalGrossRupees, _req.TotalGrossLakhs, CbsQuestPdfComponents.TotalSubBg);

                        BandRow("(ब) वजावटी (Deductions)");
                        if (_req.DeductionRows.Count == 0)
                        {
                            DataLine(new SwanidhiLinePdfDto { SrNo = "१.", Particular = "संचित तोटा / इतर वजावट नाही", Reference = "-", AmountRupees = 0m, AmountLakhs = 0m });
                        }
                        else
                        {
                            foreach (var d in _req.DeductionRows) DataLine(d);
                        }
                        TotalRow("", "एकूण - (ब) एकूण वजावटी (Total Deductions) :", _req.TotalDeductionRupees, _req.TotalDeductionLakhs, CbsQuestPdfComponents.TotalSubBg);
                        TotalRow("(क)", "निव्वळ स्वनिधी (Net Owned Funds) [अ - ब] :", _req.NetSwanidhiRupees, _req.NetSwanidhiLakhs, CbsQuestPdfComponents.TotalGrandBg, 1.2f);
                    });

                    // Part 2: Borrowing Capacity & Outside Liabilities
                    col.Item().PaddingTop(8).PaddingBottom(2.5f).Text($"भाग २ : कमाल उचल मर्यादा व प्रत्यक्ष बाह्य देयता ताळमेळ ({_req.Multiplier:0.##} पट)")
                        .Bold().FontSize(bodyFont + 0.5f).FontColor(CbsQuestPdfComponents.SlateDark);

                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            cols.RelativeColumn(0.75f);
                            cols.RelativeColumn(4.25f);
                            cols.RelativeColumn(2.1f);
                            cols.RelativeColumn(1.65f);
                            cols.RelativeColumn(1.25f);
                        });

                        void Row2(string sr, string label, string refText, decimal rupees, bool isBold = false, string? bg = null)
                        {
                            CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Text(sr).Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDark)), bg: bg, padH: 2.5f, padV: 2.2f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c =>
                                {
                                    var t = c.AlignLeft().Text(label).FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark);
                                    if (isBold) t.Bold(); else t.Medium();
                                }, bg: bg, padH: 3.5f, padV: 2.2f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignLeft().Text(refText).Medium().FontSize(bodyFont - 0.3f).FontColor(CbsQuestPdfComponents.TextMuted), bg: bg, padH: 3f, padV: 2.2f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c =>
                                {
                                    var st = QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDark);
                                    c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(rupees)).Style(isBold ? st.Bold() : st);
                                }, bg: bg, padH: 3.5f, padV: 2.2f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c =>
                                {
                                    var st = QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDark);
                                    c.AlignRight().Text(FmtLakh(ToLakh(rupees))).Style(isBold ? st.Bold() : st);
                                }, bg: bg, padH: 3.5f, padV: 2.2f);
                        }

                        Row2("१.", "निव्वळ स्वनिधी (Net Owned Funds)", "भाग १ (क) प्रमाणे", _req.NetSwanidhiRupees, true, CbsQuestPdfComponents.TotalSubBg);
                        Row2("२.", $"एकूण अनुज्ञेय कमाल उचल मर्यादा ({_req.Multiplier:0.##} पट)", "नियम ३५ मर्यादा", _req.MaxBorrowingLimitRupees, true, CbsQuestPdfComponents.GroupBg);
                        Row2("(अ)", "बचत ठेवी (Savings Deposits)", "अखेर शिल्लक", _req.SavingBalance);
                        Row2("(ब)", "मुदत ठेवी (Fixed Deposits)", "अखेर शिल्लक", _req.FdBalance);
                        Row2("(क)", "आवर्ती ठेवी (Recurring Deposits)", "अखेर शिल्लक", _req.RdBalance);
                        Row2("(ड)", "दैनिक / पिग्मी ठेवी (Pigmy Deposits)", "अखेर शिल्लक", _req.PigmyBalance);
                        Row2("(इ)", "इतर बाह्य वित्तीय संस्था कर्जे (Outside Borrowings)", "SansthaBorrowings", _req.OutsideBankLoans);
                        Row2("३.", "एकूण प्रत्यक्ष बाह्य देयता / उचल [अ+ब+क+ड+इ]", "प्रत्यक्ष दायित्व", _req.ActualOutsideLiabilities, true, CbsQuestPdfComponents.TotalSubBg);
                        Row2("४.", _req.IsComplied ? "शिल्लक सुरक्षित उचल मर्यादा (Headroom)" : "अतिरिक्त उचल / तूट (Excess)",
                            _req.ComplianceStatusText ?? (_req.IsComplied ? "मर्यादेत" : "मर्यादा ओलांडली"),
                            Math.Abs(_req.SurplusHeadroom), true, CbsQuestPdfComponents.TotalGrandBg);
                    });

                    // Part 3: Explanation-2 Surplus Profit
                    col.Item().PaddingTop(8).PaddingBottom(2.5f).Text("भाग ३ : स्पष्टीकरण-२ शिल्लक निव्वळ नफा संगणन")
                        .Bold().FontSize(bodyFont + 0.4f).FontColor(CbsQuestPdfComponents.SlateDark);

                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            cols.RelativeColumn(1.4f);
                            cols.RelativeColumn(1f);
                            cols.RelativeColumn(1.4f);
                            cols.RelativeColumn(1f);
                        });

                        void Kv(float lw, string lbl, string val, bool boldVal = false)
                        {
                            CbsQuestPdfComponents.StyledCell(table.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignLeft().Text(lbl).Medium().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextMuted), bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.5f);
                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c =>
                                {
                                    var st = QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDark);
                                    c.AlignRight().Text(val).Style(boldVal ? st.Bold() : st);
                                }, bg: null, padH: 4f, padV: 2.5f);
                        }

                        Kv(0f, "प्रमाणित निव्वळ नफा", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.CertifiedNetProfit)}");
                        Kv(CbsQuestPdfComponents.ColDividerW, "३ वर्षे सरासरी लाभांश दर", $"{_req.AverageDividendRate:0.00} %");
                        Kv(0f, "वजा : नियोजित लाभांश रक्कम", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.EstimatedDividendAmount)}");
                        Kv(CbsQuestPdfComponents.ColDividerW, "स्वनिधीत ग्राह्य शिल्लक नफा", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.SurplusProfitInOwnedFunds)}", true);
                    });

                    col.Item().PaddingTop(8).Element(b =>
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            b,
                            $"स्वनिधी: ₹ {CbsQuestPdfComponents.FmtAmt(_req.NetSwanidhiRupees)} | मर्यादा: ₹ {CbsQuestPdfComponents.FmtAmt(_req.MaxBorrowingLimitRupees)} | देणी: ₹ {CbsQuestPdfComponents.FmtAmt(_req.ActualOutsideLiabilities)}",
                            showTally: true,
                            isTallied: _req.IsComplied,
                            diffAmount: _req.IsComplied ? 0m : Math.Abs(_req.SurplusHeadroom)
                        ));

                    if (!string.IsNullOrWhiteSpace(_req.DetailedComplianceNote))
                    {
                        col.Item().PaddingTop(3).Text($"निष्कर्ष : {_req.DetailedComplianceNote.Trim()}")
                            .Medium().FontSize(bodyFont - 0.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                    }

                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, "statutory-auditor"));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"नियम ३५ स्वनिधी अहवाल | दिनांक {asOn} अखेर"));
            });
        }
    }
}
