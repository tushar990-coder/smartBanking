using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class ShareCertificatePdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? ContactLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }

        public string? CertificateNo { get; set; }
        public string? IssueDateText { get; set; }
        public string? MemberNo { get; set; }
        public string? LegacyMemberNo { get; set; }
        public string? AccountNo { get; set; }
        public string? CifNo { get; set; }

        public string? MemberName { get; set; }
        public string? MemberNameEng { get; set; }
        public string? FatherHusbandName { get; set; }
        public string? AddressText { get; set; }
        public string? MobileOccupationAgeText { get; set; }
        public string? MembershipClassLabel { get; set; }
        public string? NomineeText { get; set; }
        public string? JointMemberNames { get; set; }

        public int FromShareNo { get; set; }
        public int ToShareNo { get; set; }
        public int NumberOfShares { get; set; }
        public decimal FaceValue { get; set; }
        public string? FaceValueWords { get; set; }
        public decimal TotalAmount { get; set; }
        public string? AmountInWords { get; set; }

        public string? Status { get; set; }
        public bool IsDuplicate { get; set; }
        public string? PaperBgColor { get; set; }
    }

    /// <summary>
    /// Executive single-page A4 Portrait vector Official Share Certificate (अधिकृत भाग प्रमाणपत्र).
    /// Soft pastel/ivory/gold styling (NO dark solid fills), multi-layer gold/navy borders,
    /// zero emojis, and full QuestPdfFontHelper.SanitizePdfText safety.
    /// </summary>
    public class ShareCertificateQuestPdfDocument : IDocument
    {
        private readonly ShareCertificatePdfRequestDto _req;

        private const string GoldBorder = "#996515";
        private const string GoldAccent = "#B8860B";
        private const string NavyBorder = "#1E3A5F";
        private const string NavyText = "#102A43";
        private const string SoftAmberBg = "#FFFBEB";
        private const string SoftAmberPillBg = "#FEF3C7";
        private const string SoftAmberBorder = "#D97706";
        private const string SoftBlueHeaderBg = "#EFF6FF";
        private const string SoftGreenBg = "#ECFDF5";
        private const string SoftGreenBorder = "#10B981";
        private const string SoftGreenText = "#065F46";
        private const string SoftRedBg = "#FEF2F2";
        private const string RedText = "#B91C1C";
        private const string CardBorder = "#CBD5E1";

        private static readonly HashSet<string> AllowedBgColors = new(StringComparer.OrdinalIgnoreCase)
        {
            "#FFFFFF",
            "#FFFDF5",
            "#FBF8EE",
            "#F4F8FC"
        };

        public ShareCertificateQuestPdfDocument(ShareCertificatePdfRequestDto req)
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

        private string ResolveBgColor()
        {
            string candidate = (_req.PaperBgColor ?? string.Empty).Trim().ToUpperInvariant();
            return AllowedBgColors.Contains(candidate) ? candidate : "#FFFDF5";
        }

        public void Compose(IDocumentContainer container)
        {
            string pageBg = ResolveBgColor();
            bool isCancelled = string.Equals(_req.Status?.Trim(), "Cancelled", StringComparison.OrdinalIgnoreCase);

            container.Page(page =>
            {
                page.Size(PageSizes.A4.Portrait());
                page.Margin(16f);
                page.PageColor(pageBg);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(9.8f).FontColor(CbsQuestPdfComponents.TextDark));

                page.Content()
                    .Border(2.6f).BorderColor(GoldBorder)
                    .Padding(3.5f)
                    .Border(1.3f).BorderColor(NavyBorder)
                    .Padding(3f)
                    .Border(0.6f).BorderColor(GoldAccent)
                    .PaddingHorizontal(14f)
                    .PaddingVertical(12f)
                    .Column(col =>
                    {
                        // 1. Optional Cancelled / Duplicate status banners
                        if (isCancelled)
                        {
                            col.Item().PaddingBottom(8f).AlignCenter()
                                .Border(1.6f).BorderColor(RedText)
                                .Background(SoftRedBg)
                                .PaddingHorizontal(24f).PaddingVertical(4f)
                                .Text("रद्द केलेले प्रमाणपत्र (CANCELLED)")
                                .Bold().FontSize(12.5f).FontColor(RedText);
                        }

                        // 2. Society Header & Legal Credentials
                        col.Item().Element(ComposeSocietyHeader);

                        // 3. Soft Ornate Title Pill
                        col.Item().PaddingTop(14f).PaddingBottom(6f).AlignCenter().Column(titleCol =>
                        {
                            titleCol.Item().AlignCenter()
                                .Border(1.5f).BorderColor(GoldBorder)
                                .Background(SoftAmberPillBg)
                                .PaddingHorizontal(24f).PaddingVertical(6f)
                                .Text(t =>
                                {
                                    t.Span("भाग प्रमाणपत्र  ").Style(QuestPdfFontHelper.DefaultStyle(14.5f).Bold().FontColor(NavyText));
                                    t.Span("(OFFICIAL SHARE CERTIFICATE)").Style(QuestPdfFontHelper.NumericStyle(9.5f).Bold().FontColor(GoldBorder));
                                });

                            if (_req.IsDuplicate)
                            {
                                titleCol.Item().PaddingTop(5f).AlignCenter()
                                    .Border(1.0f).BorderColor(SoftAmberBorder)
                                    .Background(SoftAmberBg)
                                    .PaddingHorizontal(12f).PaddingVertical(2.5f)
                                    .Text("दुय्यम प्रत (DUPLICATE COPY)")
                                    .Bold().FontSize(8.5f).FontColor("#92400E");
                            }
                        });

                        // 4. 5-Column Key Reference Strip
                        col.Item().PaddingTop(8f).Element(ComposeReferenceStrip);

                        // 5. Legal Declaration Paragraph
                        col.Item().PaddingTop(14f).Element(ComposeDeclaration);

                        // 6. Member Profile Box
                        col.Item().PaddingTop(12f).Element(ComposeMemberProfileBox);

                        // 7. Distinctive Shareholding Schedule Table
                        col.Item().PaddingTop(14f).Element(ComposeShareScheduleTable);

                        // 8. Amount in Marathi Words Callout
                        col.Item().PaddingTop(12f).Element(ComposeAmountWordsCallout);

                        // Push signatories & bye-laws gracefully toward bottom of single A4 page
                        col.Item().ExtendVertical().AlignBottom().Column(bottomCol =>
                        {
                            // 9. Signatories & Official Seal
                            bottomCol.Item().PaddingTop(18f).PaddingBottom(16f).Element(ComposeSignatoriesAndSeal);

                            // 10. Bye-laws Footnote
                            bottomCol.Item().BorderTop(0.8f).BorderColor(CardBorder).PaddingTop(6f).Element(ComposeByeLawsFootnote);
                        });
                    });
            });
        }

        private void ComposeSocietyHeader(IContainer container)
        {
            string regText = $"नोंदणी क्रमांक : {CleanSingle(_req.RegNo)}";
            if (!string.IsNullOrWhiteSpace(_req.RegDate) && _req.RegDate != "-")
                regText += $"  |  नोंदणी दिनांक : {San(_req.RegDate)}";

            container.BorderBottom(1.6f).BorderColor(GoldAccent).PaddingBottom(10f).Column(col =>
            {
                col.Item().AlignCenter().Text(CleanSingle(_req.SansthaName))
                    .Bold().FontSize(17.5f).FontColor(NavyText);

                col.Item().PaddingTop(3f).AlignCenter()
                    .Text("( महाराष्ट्र सहकारी संस्था अधिनियम १९६० अन्वये अधिकृत नोंदणीकृत संस्था )")
                    .Bold().FontSize(9.5f).FontColor("#825A1E");

                if (!string.IsNullOrWhiteSpace(_req.AddressLine))
                {
                    col.Item().PaddingTop(4f).AlignCenter().Text(San(_req.AddressLine))
                        .SemiBold().FontSize(9.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                }

                if (!string.IsNullOrWhiteSpace(_req.ContactLine))
                {
                    col.Item().PaddingTop(2f).AlignCenter().Text(San(_req.ContactLine))
                        .Medium().FontSize(8.8f).FontColor(CbsQuestPdfComponents.TextMuted);
                }

                col.Item().PaddingTop(6f).AlignCenter().Row(r =>
                {
                    r.AutoItem()
                        .Border(0.7f).BorderColor(SoftAmberBorder)
                        .Background(SoftAmberBg)
                        .PaddingHorizontal(10f).PaddingVertical(2.5f)
                        .Text(regText).Style(QuestPdfFontHelper.NumericStyle(8.4f).Bold().FontColor(NavyText));

                    if (!string.IsNullOrWhiteSpace(_req.BranchName) && _req.BranchName != "-")
                    {
                        r.AutoItem().PaddingLeft(8f)
                            .Border(0.7f).BorderColor(SoftAmberBorder)
                            .Background(SoftAmberBg)
                            .PaddingHorizontal(10f).PaddingVertical(2.5f)
                            .Text($"शाखा : {San(_req.BranchName)}").Bold().FontSize(8.4f).FontColor("#7C2D12");
                    }
                });
            });
        }

        private void ComposeReferenceStrip(IContainer container)
        {
            string shareAccDisplay = CleanSingle(_req.AccountNo);
            if (!string.IsNullOrWhiteSpace(_req.CifNo))
                shareAccDisplay = shareAccDisplay == "-" ? San(_req.CifNo) : $"{shareAccDisplay} ({San(_req.CifNo)})";

            container.Border(1.0f).BorderColor(SoftAmberBorder).Background(SoftAmberBg).Table(t =>
            {
                t.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(1.05f);
                    c.RelativeColumn(1.00f);
                    c.RelativeColumn(1.00f);
                    c.RelativeColumn(0.95f);
                    c.RelativeColumn(1.30f);
                });

                RefCell(t.Cell(), 0f, "प्रमाणपत्र क्र. (Cert No.)", CleanSingle(_req.CertificateNo), RedText);
                RefCell(t.Cell(), 0.6f, "वाटप दिनांक (Issue Date)", CleanSingle(_req.IssueDateText), NavyText);
                RefCell(t.Cell(), 0.6f, "सभासद क्र. (Member No.)", CleanSingle(_req.MemberNo), SoftGreenText);
                RefCell(t.Cell(), 0.6f, "जुना क्र. / L.F. क्र.", CleanSingle(_req.LegacyMemberNo), "#92400E");
                RefCell(t.Cell(), 0.6f, "शेअर खाते / CIF क्र.", shareAccDisplay, NavyText);
            });
        }

        private static void RefCell(IContainer cell, float lw, string label, string value, string valueColor)
        {
            CbsQuestPdfComponents.StyledCell(
                cell, lw, "#FCD34D", 0f, "#FCD34D",
                c => c.Column(col =>
                {
                    col.Item().Text(label).SemiBold().FontSize(7.1f).FontColor(CbsQuestPdfComponents.TextMuted);
                    col.Item().PaddingTop(1f).Text(t =>
                    {
                        t.ClampLines(1, "…");
                        t.Span(value).Style(QuestPdfFontHelper.NumericStyle(9.2f).Bold().FontColor(valueColor));
                    });
                }),
                padH: 5f, padV: 4.5f);
        }

        private void ComposeDeclaration(IContainer container)
        {
            string faceValNum = $"₹ {_req.FaceValue.ToString("N2", CbsQuestPdfComponents.IndianCulture)}/-";
            string faceValWords = string.IsNullOrWhiteSpace(_req.FaceValueWords) ? string.Empty : $" ({San(_req.FaceValueWords)})";

            container.PaddingHorizontal(4f).Text(t =>
            {
                t.Justify();
                t.DefaultTextStyle(s => s.LineHeight(1.35f));
                t.Span("      याद्वारे प्रमाणित करण्यात येते की, खालील तपशील असलेले सभासद संस्थेच्या अधिकृत भाग भांडवल नोंदवहीत (Share Register) नोंदवले गेले असून, ते या संस्थेचे खालीलप्रमाणे प्रत्येकी ")
                    .Style(QuestPdfFontHelper.DefaultStyle(9.6f).LineHeight(1.35f).FontColor(CbsQuestPdfComponents.TextDark));
                t.Span($"{faceValNum}{faceValWords}")
                    .Style(QuestPdfFontHelper.DefaultStyle(9.6f).LineHeight(1.35f).Bold().FontColor(NavyText));
                t.Span(" दर्शनी मूल्याचे पूर्ण भरणा झालेले शेअर्स (Fully Paid-up Shares) संस्थेच्या उपविधी (Bye-laws) व नियमांच्या अधीन राहून कायदेशीररित्या धारण करीत आहेत.")
                    .Style(QuestPdfFontHelper.DefaultStyle(9.6f).LineHeight(1.35f).FontColor(CbsQuestPdfComponents.TextDark));
            });
        }

        private void ComposeMemberProfileBox(IContainer container)
        {
            string classLabel = CleanSingle(_req.MembershipClassLabel ?? "नियमित सभासद (वर्ग अ)");

            container.Border(0.9f).BorderColor(CardBorder).Background(Colors.White).Table(t =>
            {
                t.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(1.40f);
                    c.RelativeColumn(1.00f);
                });

                // Row 1: Name & Father/Husband Name
                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CardBorder, 0.5f, "#E2E8F0",
                    c => c.Column(col =>
                    {
                        col.Item().Text("भागधारकाचे संपूर्ण नाव (Shareholder Full Name):").SemiBold().FontSize(7.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().PaddingTop(1.5f).Text($"श्री / श्रीमती {CleanSingle(_req.MemberName)}")
                            .Bold().FontSize(11.6f).FontColor(NavyText);
                        if (!string.IsNullOrWhiteSpace(_req.MemberNameEng))
                        {
                            col.Item().Text($"({San(_req.MemberNameEng)})").Italic().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextMuted);
                        }
                    }), padH: 8f, padV: 6f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), 0.5f, "#E2E8F0", 0.5f, "#E2E8F0",
                    c => c.Column(col =>
                    {
                        col.Item().Text("वडिलांचे / पतीचे नाव (Father / Husband Name):").SemiBold().FontSize(7.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().PaddingTop(2f).Text(string.IsNullOrWhiteSpace(_req.FatherHusbandName) ? "-" : $"श्री. {San(_req.FatherHusbandName)}")
                            .Bold().FontSize(9.8f).FontColor(CbsQuestPdfComponents.TextDark);
                    }), padH: 8f, padV: 6f);

                // Row 2: Address & Contact/Class
                bool hasRow3 = !string.IsNullOrWhiteSpace(_req.NomineeText) || !string.IsNullOrWhiteSpace(_req.JointMemberNames);
                float r2BottomW = hasRow3 ? 0.5f : 0f;

                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CardBorder, r2BottomW, "#E2E8F0",
                    c => c.Column(col =>
                    {
                        col.Item().Text("पत्ता व रहिवासी गाव (Residential Address & Village):").SemiBold().FontSize(7.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().PaddingTop(1.5f).Text(CleanSingle(_req.AddressText ?? "संस्थेच्या कार्यक्षेत्रातील रहिवासी"))
                            .Bold().FontSize(9.4f).FontColor(CbsQuestPdfComponents.TextDark);
                    }), padH: 8f, padV: 5.5f);

                CbsQuestPdfComponents.StyledCell(t.Cell(), 0.5f, "#E2E8F0", r2BottomW, "#E2E8F0",
                    c => c.Column(col =>
                    {
                        col.Item().Text("मोबाईल / व्यवसाय / वय:").SemiBold().FontSize(7.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().PaddingTop(1.5f).Row(rr =>
                        {
                            rr.RelativeItem().Text(CleanSingle(_req.MobileOccupationAgeText))
                                .Bold().FontSize(9.0f).FontColor(CbsQuestPdfComponents.TextDark);
                            rr.AutoItem().PaddingLeft(4f)
                                .Border(0.6f).BorderColor(SoftAmberBorder)
                                .Background(SoftAmberBg)
                                .PaddingHorizontal(5f).PaddingVertical(1.5f)
                                .Text(classLabel).Bold().FontSize(7.4f).FontColor("#7C2D12");
                        });
                    }), padH: 8f, padV: 5.5f);

                // Row 3: Nominee & Joint Holder (optional)
                if (hasRow3)
                {
                    CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CardBorder, 0f, "#E2E8F0",
                        c => c.Column(col =>
                        {
                            col.Item().Text("अधिकृत वारसदाराचे नाव व नाते (Nominee & Relation):").SemiBold().FontSize(7.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().PaddingTop(1.5f).Text(CleanSingle(_req.NomineeText))
                                .Bold().FontSize(9.4f).FontColor(CbsQuestPdfComponents.TextDark);
                        }), padH: 8f, padV: 5.5f);

                    CbsQuestPdfComponents.StyledCell(t.Cell(), 0.5f, "#E2E8F0", 0f, "#E2E8F0",
                        c => c.Column(col =>
                        {
                            col.Item().Text("सह-धारक / संयुक्त सभासद (Joint Holder):").SemiBold().FontSize(7.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                            col.Item().PaddingTop(1.5f).Text(CleanSingle(_req.JointMemberNames))
                                .Bold().FontSize(9.4f).FontColor(NavyText);
                        }), bg: string.IsNullOrWhiteSpace(_req.JointMemberNames) ? null : SoftAmberBg, padH: 8f, padV: 5.5f);
                }
            });
        }

        private void ComposeShareScheduleTable(IContainer container)
        {
            container.Border(1.3f).BorderColor(NavyBorder).Table(t =>
            {
                t.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(1.0f);
                    c.RelativeColumn(1.0f);
                    c.RelativeColumn(1.0f);
                    c.RelativeColumn(1.05f);
                    c.RelativeColumn(1.35f);
                });

                t.Header(hdr =>
                {
                    AddScheduleHeader(hdr.Cell(), 0f, "शेअर क्र. पासून", "(From Share No.)");
                    AddScheduleHeader(hdr.Cell(), 0.7f, "शेअर क्र. पर्यंत", "(To Share No.)");
                    AddScheduleHeader(hdr.Cell(), 0.7f, "एकूण शेअर्स संख्या", "(No. of Shares)");
                    AddScheduleHeader(hdr.Cell(), 0.7f, "दर्शनी मूल्य (₹)", "(Face Value)");
                    AddScheduleHeader(hdr.Cell(), 0.7f, "एकूण भागभांडवल (₹)", "(Total Capital)");
                });

                AddScheduleValue(t.Cell(), 0f, _req.FromShareNo.ToString("N0", CbsQuestPdfComponents.IndianCulture), NavyText, Colors.White, 11.2f);
                AddScheduleValue(t.Cell(), 0.7f, _req.ToShareNo.ToString("N0", CbsQuestPdfComponents.IndianCulture), NavyText, Colors.White, 11.2f);
                AddScheduleValue(t.Cell(), 0.7f, _req.NumberOfShares.ToString("N0", CbsQuestPdfComponents.IndianCulture), SoftGreenText, Colors.White, 11.6f);
                AddScheduleValue(t.Cell(), 0.7f, $"₹ {_req.FaceValue.ToString("N2", CbsQuestPdfComponents.IndianCulture)}", NavyText, Colors.White, 10.8f);
                AddScheduleValue(t.Cell(), 0.7f, $"₹ {_req.TotalAmount.ToString("N2", CbsQuestPdfComponents.IndianCulture)}", SoftGreenText, SoftGreenBg, 12.2f);
            });
        }

        private static void AddScheduleHeader(IContainer cell, float lw, string line1, string line2)
        {
            CbsQuestPdfComponents.StyledCell(
                cell, lw, NavyBorder, 1.0f, NavyBorder,
                c => c.AlignCenter().Column(col =>
                {
                    col.Item().AlignCenter().Text(line1).Bold().FontSize(8.7f).FontColor(NavyText);
                    col.Item().AlignCenter().Text(line2).Medium().FontSize(7.2f).FontColor(CbsQuestPdfComponents.TextMuted);
                }),
                bg: SoftBlueHeaderBg, padH: 4f, padV: 5.5f);
        }

        private static void AddScheduleValue(IContainer cell, float lw, string value, string textColor, string bg, float fontSize)
        {
            CbsQuestPdfComponents.StyledCell(
                cell, lw, CardBorder, 0f, CardBorder,
                c => c.AlignCenter().Text(value)
                    .Style(QuestPdfFontHelper.NumericStyle(fontSize).Bold().FontColor(textColor)),
                bg: bg, padH: 4f, padV: 8.5f);
        }

        private void ComposeAmountWordsCallout(IContainer container)
        {
            string words = CleanSingle(_req.AmountInWords);
            string summary = $"एकूण शेअर्स : {_req.NumberOfShares} (क्र. {_req.FromShareNo} ते {_req.ToShareNo})";

            container.Border(0.9f).BorderColor(SoftGreenBorder).Background(SoftGreenBg)
                .PaddingHorizontal(10f).PaddingVertical(7f)
                .Row(r =>
                {
                    r.RelativeItem().AlignMiddle().Text(t =>
                    {
                        t.Span("रक्कम अक्षरी : ").Style(QuestPdfFontHelper.DefaultStyle(9.4f).Bold().FontColor(SoftGreenText));
                        t.Span(words).Style(QuestPdfFontHelper.DefaultStyle(9.8f).Bold().FontColor("#064E3B").Underline());
                    });

                    r.AutoItem().PaddingLeft(8f).AlignMiddle()
                        .Border(0.6f).BorderColor(SoftGreenBorder)
                        .Background(Colors.White)
                        .PaddingHorizontal(8f).PaddingVertical(3f)
                        .Text(summary).Style(QuestPdfFontHelper.NumericStyle(8.2f).Bold().FontColor(SoftGreenText));
                });
        }

        private static void ComposeSignatoriesAndSeal(IContainer container)
        {
            container.PaddingHorizontal(6f).Row(r =>
            {
                SignatoryCol(r.RelativeItem(), "व्यवस्थापक / मुख्य कार्यकारी", "(Manager / CEO)");

                r.ConstantItem(96f).AlignCenter().AlignBottom()
                    .Width(76f).Height(76f)
                    .Border(2.0f).BorderColor(GoldAccent)
                    .Padding(3f)
                    .Border(0.8f).BorderColor(GoldBorder)
                    .Background(SoftAmberBg)
                    .AlignCenter().AlignMiddle().Column(seal =>
                    {
                        seal.Item().AlignCenter().Text("संस्थेची").Bold().FontSize(8.2f).FontColor(GoldBorder);
                        seal.Item().AlignCenter().Text("अधिकृत मुद्रा").Bold().FontSize(8.6f).FontColor(NavyText);
                        seal.Item().PaddingTop(2f).AlignCenter().Text("OFFICIAL SEAL").SemiBold().FontSize(6.2f).FontColor(CbsQuestPdfComponents.TextMuted);
                    });

                SignatoryCol(r.RelativeItem(), "मानद सचिव / संचालक", "(Hon. Secretary / Director)");
                SignatoryCol(r.RelativeItem(), "चेअरमन / अध्यक्ष", "(Chairman / President)");
            });
        }

        private static void SignatoryCol(IContainer container, string marathiTitle, string engTitle)
        {
            container.PaddingHorizontal(10f).AlignBottom().Column(col =>
            {
                col.Item().Height(36f);
                col.Item().BorderTop(1.0f).BorderColor(CbsQuestPdfComponents.TextDark).PaddingTop(4f)
                    .AlignCenter().Text(marathiTitle).Bold().FontSize(8.8f).FontColor(CbsQuestPdfComponents.TextDark);
                col.Item().AlignCenter().Text(engTitle).FontSize(7.4f).FontColor(CbsQuestPdfComponents.TextMuted);
            });
        }

        private static void ComposeByeLawsFootnote(IContainer container)
        {
            container.Column(col =>
            {
                col.Item().Text("महत्वाच्या सूचना व नियम (Important Rules):")
                    .Bold().FontSize(8.0f).FontColor(CbsQuestPdfComponents.TextDark);
                col.Item().PaddingTop(2f).Row(r =>
                {
                    r.RelativeItem().Text("१. सदर प्रमाणपत्र संस्थेच्या संचालक मंडळाच्या मान्यतेने व उपविधीनुसार जारी करण्यात आले आहे.")
                        .FontSize(7.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                    r.RelativeItem().PaddingLeft(10f).Text("२. संस्थेच्या पूर्वपरवानगीशिवाय हे प्रमाणपत्र कोणालाही परस्पर हस्तांतरित किंवा गहाण ठेवता येणार नाही.")
                        .FontSize(7.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                });
            });
        }
    }
}
