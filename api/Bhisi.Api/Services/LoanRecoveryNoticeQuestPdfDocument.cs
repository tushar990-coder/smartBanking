using System;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class LoanRecoveryNoticePdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? SansthaAddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? HeaderTaluka { get; set; }
        public string? HeaderDistrict { get; set; }
        public string? NoticeDate { get; set; }
        public string LoanAccountNo { get; set; } = string.Empty;
        public string? LoanSchemeName { get; set; }
        public string? DisbursementDate { get; set; }
        public decimal SanctionedAmount { get; set; }
        public decimal PrincipalDue { get; set; }
        public decimal InterestDue { get; set; }
        public decimal OtherExpenses { get; set; }
        public decimal TotalPayable { get; set; }
        public string? TotalPayableInWords { get; set; }
        public int DeadlineDays { get; set; } = 7;
        public string? BorrowerName { get; set; }
        public string? BorrowerShortName { get; set; }
        public string? BorrowerAddress { get; set; }
        public string? Guarantor1Name { get; set; }
        public string? Guarantor1Address { get; set; }
        public string? Guarantor2Name { get; set; }
        public string? Guarantor2Address { get; set; }
        public string? CoBorrowerName { get; set; }
        public string? CoBorrowerAddress { get; set; }
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";
    }

    /// <summary>
    /// Executive legal Marathi QuestPDF document for Pre-Arbitration Loan Recovery Notice
    /// (लवादपूर्व कर्ज फेडीची नोटीस). Tuned to fit impeccably on 1 crisp A4 Portrait page.
    /// </summary>
    public class LoanRecoveryNoticeQuestPdfDocument : IDocument
    {
        private readonly LoanRecoveryNoticePdfRequestDto _req;

        private const string DashedLine = "----------------------------------------------";
        private const string OverdueRed = "#B91C1C";
        private const string OverdueTintBg = "#FEF2F2";

        public LoanRecoveryNoticeQuestPdfDocument(LoanRecoveryNoticePdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string San(string? val) => QuestPdfFontHelper.SanitizePdfText(val);

        private static string FmtMarathiAmt(decimal val) =>
            CbsQuestPdfComponents.FmtAmt(val, marathiDigits: true);

        private static string FmtMarathiDate(string? dateStr)
        {
            string formatted = CbsQuestPdfComponents.FmtDate(dateStr);
            return formatted == "-" ? "-" : CbsQuestPdfComponents.ToMarathiDigits(formatted);
        }

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isLandscape = string.Equals(_req.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isLandscape ? basePage.Landscape() : basePage.Portrait();

            string sansthaName = CbsQuestPdfComponents.CleanMeta(_req.SansthaName);
            string noticeDateMr = FmtMarathiDate(_req.NoticeDate);
            string disbDateMr = FmtMarathiDate(_req.DisbursementDate);
            string deadlineMr = CbsQuestPdfComponents.ToMarathiDigits(Math.Max(1, _req.DeadlineDays).ToString());
            string schemeName = string.IsNullOrWhiteSpace(_req.LoanSchemeName) ? "कर्ज" : San(_req.LoanSchemeName);
            string totalWords = string.IsNullOrWhiteSpace(_req.TotalPayableInWords) ? "शून्य रुपये फक्त" : San(_req.TotalPayableInWords);

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(20f);
                page.MarginVertical(16f);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(9.8f).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Content().Column(col =>
                {
                    // 1. Official Sanstha Header Box
                    col.Item().Border(1.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Padding(7f).Column(hc =>
                    {
                        hc.Item().BorderBottom(0.6f).BorderColor("#CBD5E1").PaddingBottom(3f).Row(r =>
                        {
                            r.RelativeItem().AlignLeft().Text(t =>
                            {
                                t.Span("रजि. नं. - ").Bold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextDark);
                                t.Span(CbsQuestPdfComponents.CleanMeta(_req.RegNo))
                                    .Style(QuestPdfFontHelper.NumericStyle(8.2f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                            });
                            r.RelativeItem().AlignRight().Text(t =>
                            {
                                t.Span("रजि. दि. - ").Bold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextDark);
                                t.Span(FmtMarathiDate(_req.RegDate))
                                    .Style(QuestPdfFontHelper.NumericStyle(8.2f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                            });
                        });

                        hc.Item().PaddingTop(4f).AlignCenter().Text(sansthaName)
                            .Bold().FontSize(15.5f).FontColor(CbsQuestPdfComponents.TextDark);

                        if (!string.IsNullOrWhiteSpace(_req.SansthaAddressLine))
                        {
                            hc.Item().PaddingTop(2f).AlignCenter().Text(San(_req.SansthaAddressLine))
                                .Bold().FontSize(9.4f).FontColor(CbsQuestPdfComponents.TextMuted);
                        }
                    });

                    // 2. Notice Title Box
                    col.Item().PaddingTop(8f).AlignCenter()
                        .Border(1.3f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                        .Background(CbsQuestPdfComponents.TitleBadgeBg)
                        .PaddingHorizontal(22f).PaddingVertical(3.5f)
                        .Text("लवादपूर्व कर्ज फेडीची नोटीस")
                        .Bold().FontSize(12.8f).FontColor(CbsQuestPdfComponents.TextDark);

                    // 3. 4 Parties Listing Section
                    col.Item().PaddingTop(8f).Column(pc =>
                    {
                        AddPartyRow(pc, "१) कर्जदार", _req.BorrowerName, _req.BorrowerAddress);
                        AddPartyRow(pc, "२) जामीनदार नं. १", _req.Guarantor1Name, _req.Guarantor1Address);
                        AddPartyRow(pc, "३) जामीनदार नं. २", _req.Guarantor2Name, _req.Guarantor2Address);
                        AddPartyRow(pc, "४) सहकर्जदार १", _req.CoBorrowerName, _req.CoBorrowerAddress);
                    });

                    // 4. Loan Account No., Subject & Salutation
                    col.Item().PaddingTop(6f).Text(t =>
                    {
                        t.Span("कर्ज खा. नं. : ").Bold().FontSize(10.0f).FontColor(CbsQuestPdfComponents.TextDark);
                        t.Span(CbsQuestPdfComponents.CleanMeta(_req.LoanAccountNo))
                            .Style(QuestPdfFontHelper.NumericStyle(10.2f).Bold().FontColor(CbsQuestPdfComponents.TextDark)).Underline();
                    });

                    col.Item().PaddingTop(6f).AlignCenter().Text("विषय : कर्ज वसुली नोटीस")
                        .Bold().FontSize(11.4f).FontColor(CbsQuestPdfComponents.TextDark).Underline();

                    col.Item().PaddingTop(6f).Text(t =>
                    {
                        t.Span("श्री / सौ. ").Bold().FontSize(10.0f);
                        t.Span(string.IsNullOrWhiteSpace(_req.BorrowerShortName) ? "--------------------" : San(_req.BorrowerShortName))
                            .Bold().FontSize(10.0f).Underline();
                        t.Span(" यांना").Bold().FontSize(10.0f);
                    });

                    // 5. Legal Body Paragraphs 1 & 2
                    col.Item().PaddingTop(5f).Text(t =>
                    {
                        t.Justify();
                        t.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(9.8f).LineHeight(1.34f));
                        t.Span(sansthaName).Bold();
                        t.Span(" यांचेकडून नोटीशीद्वारे कळविणेत येते की, आपण नं. १ ते ४ हे पतसंस्थेचे सभासद आहात. आपल्या मागणीवरुन आपणांस पतसंस्थेने रक्कम रु. ");
                        t.Span($"{FmtMarathiAmt(_req.SanctionedAmount)}/-").Bold().Underline();
                        t.Span(" चे (कर्जप्रकार) ");
                        t.Span(schemeName).Bold().Underline();
                        t.Span(" दिनांक ");
                        t.Span(disbDateMr).Bold().Underline();
                        t.Span(" रोजी आपणांस दिले आहे.");
                    });

                    col.Item().PaddingTop(5f).Text(
                        "आपण आमच्या पतसंस्थेस प्रॉमिसरी नोट, कर्ज रोखा, जामीन कतबा, तारण गहाण दस्त इत्यादी कागदपत्रे लिहून सही करुन आमच्या पतसंस्थेच्या हक्कात दिल्या आहात. आपण सर्वांनी पतसंस्थेच्या कर्जाबाबतची मान्यता दिली आहे. त्यामुळे आपण सर्वांनी वैयक्तीक व संयुक्तीक कर्ज फेड करण्याची जबाबदारी स्विकारली आहे.")
                        .Justify().FontSize(9.8f).LineHeight(1.34f);

                    // 6. 5-Column Financial Breakdown Table
                    col.Item().PaddingTop(10f).Border(1.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(c =>
                        {
                            c.RelativeColumn(1f);
                            c.RelativeColumn(1f);
                            c.RelativeColumn(1f);
                            c.RelativeColumn(1f);
                            c.RelativeColumn(1f);
                        });

                        string[] headers =
                        {
                            "कर्ज बाकी तारीख",
                            "मुदत येणे बाकी (रु.)",
                            "वसूल पात्र व्याज (रु.)",
                            "इतर खर्च (रु.)",
                            "एकूण येणे बाकी (रु.)"
                        };
                        for (int i = 0; i < headers.Length; i++)
                        {
                            float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                            string title = headers[i];
                            CbsQuestPdfComponents.StyledCell(
                                table.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignCenter().Text(title).Bold().FontSize(9.0f).FontColor(CbsQuestPdfComponents.TextDark),
                                bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 3f, padV: 4f);
                        }

                        // Single Financial Row
                        AddNoticeAmtCell(table, 0f, noticeDateMr, CbsQuestPdfComponents.TextDark, null);
                        AddNoticeAmtCell(table, CbsQuestPdfComponents.ColDividerW, FmtMarathiAmt(_req.PrincipalDue), CbsQuestPdfComponents.TextPrimary, null);
                        AddNoticeAmtCell(table, CbsQuestPdfComponents.ColDividerW, FmtMarathiAmt(_req.InterestDue), CbsQuestPdfComponents.TextPrimary, null);
                        AddNoticeAmtCell(table, CbsQuestPdfComponents.ColDividerW, FmtMarathiAmt(_req.OtherExpenses), CbsQuestPdfComponents.TextPrimary, null);
                        AddNoticeAmtCell(table, CbsQuestPdfComponents.ColDividerW, FmtMarathiAmt(_req.TotalPayable), OverdueRed, OverdueTintBg, true);
                    });

                    col.Item().PaddingTop(3.5f).AlignCenter().Text($"({totalWords})")
                        .Bold().FontSize(9.2f).FontColor(CbsQuestPdfComponents.TextDark);

                    // 7. Legal Body Paragraphs 3 & 4
                    col.Item().PaddingTop(7f).Text(
                        "वरीलप्रमाणे रक्कम भरणेबाबत आपणांस लेखी व तोंडी प्रत्यक्ष भेटून आमच्या अधिकाऱ्यांनी कर्ज रक्कम जमा करण्याबाबत सुचना दिल्या आहेत. असे असूनही आपण १ ते ४ यांनी कर्जाची पूर्ण परतफेड मुदतीत केलेली नाही. त्यामुळे आपण आमच्या पतसंस्थेचे थकबाकीदार आहात. त्यामुळे करारातील अटीप्रमाणे तुमच्याकडील कर्जाची संपूर्ण रक्कम एक रकमेने वसूल करण्याचा अधिकार संस्थेला प्राप्त झाला असून संस्थेच्या उपविधीनुसार कर्ज वसुलीबाबत तुमच्यावर इलाज करण्यास तुम्ही सर्वच पात्र झाला आहात.")
                        .Justify().FontSize(9.8f).LineHeight(1.34f);

                    col.Item().PaddingTop(5f).Text(t =>
                    {
                        t.Justify();
                        t.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(9.8f).LineHeight(1.34f));
                        t.Span("अशाप्रकारे आपण पतसंस्थेचे वैयक्तीक व संयुक्तिकरित्या थकीत कर्ज रक्कम रु. ");
                        t.Span($"{FmtMarathiAmt(_req.TotalPayable)}/-").Bold().Underline();
                        t.Span($" ({totalWords})").Bold().FontSize(9.0f).Underline();
                        t.Span(" इतकी तसेच व्याजाची दि. ");
                        t.Span(noticeDateMr).Bold().Underline();
                        t.Span(" पासून आजतागायत देणे लागत आहे. सदरची नोटीस आपणांस मिळाल्यापासून ");
                        t.Span(deadlineMr).Bold().Underline();
                        t.Span(" दिवसांचे आत आपण वरील कर्ज रक्कम भागविली नसल्यास आपणांविरुद्ध वसुलीसाठी कायदेशीर कारवाई सुरु करेल त्याची खर्चाची व परिणामांची जबाबदारी आपणावर राहील याची नोंद घ्यावी. तरी आपण वरील रक्कम मुदतीमध्ये जमा करावी.");
                    });

                    // 8. Bottom Signatures Block
                    col.Item().PaddingTop(32f).Row(r =>
                    {
                        r.RelativeItem().PaddingRight(18f).AlignBottom().Column(sc =>
                        {
                            sc.Item().BorderTop(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                                .PaddingTop(3f).AlignCenter().Text("सचिव / व्यवस्थापक").Bold().FontSize(9.6f).FontColor(CbsQuestPdfComponents.TextDark);
                        });

                        r.RelativeItem().PaddingHorizontal(10f).AlignBottom().Column(sc =>
                        {
                            sc.Item().BorderTop(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                                .PaddingTop(3f).AlignCenter().Text("अध्यक्ष / संचालक").Bold().FontSize(9.6f).FontColor(CbsQuestPdfComponents.TextDark);
                        });

                        r.RelativeItem(1.35f).PaddingLeft(12f).AlignBottom().Column(sc =>
                        {
                            sc.Item().AlignCenter().Text(sansthaName).Bold().FontSize(9.2f).FontColor(CbsQuestPdfComponents.TextDark);
                            string loc = string.Join(", ", new[] { San(_req.HeaderTaluka), San(_req.HeaderDistrict) }.WhereNonEmpty());
                            if (!string.IsNullOrWhiteSpace(loc))
                            {
                                sc.Item().PaddingTop(1f).AlignCenter().Text(loc).Medium().FontSize(8.4f).FontColor(CbsQuestPdfComponents.TextMuted);
                            }
                        });
                    });
                });

                page.Footer().Element(f =>
                {
                    CbsQuestPdfComponents.ComposeStandardFooter(
                        f,
                        San($"लवादपूर्व कर्ज फेडीची नोटीस - {CbsQuestPdfComponents.CleanMeta(_req.LoanAccountNo)} | दि. {CbsQuestPdfComponents.FmtDate(_req.NoticeDate)}"));
                });
            });
        }

        private static void AddPartyRow(ColumnDescriptor col, string label, string? name, string? address)
        {
            string dispName = string.IsNullOrWhiteSpace(name) ? DashedLine : San(name);
            string dispAddr = string.IsNullOrWhiteSpace(address) ? DashedLine : San(address);

            col.Item().PaddingBottom(3.5f).Column(pc =>
            {
                pc.Item().Row(r =>
                {
                    r.ConstantItem(115f).Text(label).Bold().FontSize(9.8f).FontColor(CbsQuestPdfComponents.TextDark);
                    r.RelativeItem().Text($": {dispName}").SemiBold().FontSize(9.8f).FontColor(CbsQuestPdfComponents.TextDark);
                });
                pc.Item().PaddingLeft(115f).PaddingTop(0.5f).Text($"  रा. {dispAddr}").FontSize(9.1f).FontColor(CbsQuestPdfComponents.TextMuted);
            });
        }

        private static void AddNoticeAmtCell(TableDescriptor table, float lw, string text, string color, string? bg, bool extraBold = false)
        {
            CbsQuestPdfComponents.StyledCell(
                table.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c => c.AlignCenter().Text(text).Bold().FontSize(extraBold ? 10.2f : 9.8f).FontColor(color),
                bg: bg, padH: 3f, padV: 5f);
        }
    }

    internal static class StringFilterExtensions
    {
        public static System.Collections.Generic.IEnumerable<string> WhereNonEmpty(this string[] items)
        {
            foreach (var s in items)
            {
                if (!string.IsNullOrWhiteSpace(s))
                    yield return s;
            }
        }
    }
}
