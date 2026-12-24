using System;
using System.Globalization;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    /// <summary>
    /// Shared executive banking QuestPDF design system used across all 16 Accounting &amp; Statutory reports.
    /// Enforces BorderLeft inside independent QuestPDF Layers so adjacent cell backgrounds can NEVER
    /// overwrite or erase internal vertical column dividers.
    /// </summary>
    public static class CbsQuestPdfComponents
    {
        public static readonly CultureInfo IndianCulture = new("en-IN");

        // Executive banking palette (high contrast on screen and B&W laser printers)
        public const string SlateDark = "#1E293B";
        public const string OuterBorderColor = "#0F172A";
        public const string CenterDividerColor = "#0F172A";
        public const string ColDividerColor = "#1E293B";
        public const string GroupTopBorderColor = "#1E293B";
        public const string GroupBottomBorderColor = "#475569";
        public const string DetailHairlineColor = "#CBD5E1";
        public const string TotalInnerBorderColor = "#64748B";

        public const float OuterBorderW = 1.2f;
        public const float CenterDividerW = 1.6f;
        public const float ColDividerW = 0.75f;
        public const float DetailHairlineW = 0.35f;

        public const string TitleBadgeBg = "#F1F5F9";
        public const string SuperHeaderBg = "#E2E8F0";
        public const string ReceiptHeaderBg = "#DCFCE7";
        public const string ReceiptHeaderText = "#14532D";
        public const string PaymentHeaderBg = "#FEE2E2";
        public const string PaymentHeaderText = "#7F1D1D";
        public const string SubHeaderBg = "#F1F5F9";
        public const string GroupBg = "#F1F5F9";
        public const string TotalSubBg = "#F8FAFC";
        public const string TotalBalBg = "#F1F5F9";
        public const string TotalGrandBg = "#E2E8F0";

        public const string TextPrimary = "#000000";
        public const string TextDark = "#0F172A";
        public const string TextMuted = "#334155";
        public const string TextDash = "#64748B";
        public const string BadgeAccent = "#9A3412";
        public const string TallyOkColor = "#166534";
        public const string TallyErrColor = "#DC2626";

        public static string FmtAmt(decimal amount) => Math.Abs(amount).ToString("N2", IndianCulture);

        public static string ToMarathiDigits(string? input)
        {
            if (string.IsNullOrEmpty(input)) return string.Empty;
            var chars = input.ToCharArray();
            for (int i = 0; i < chars.Length; i++)
            {
                if (chars[i] >= '0' && chars[i] <= '9')
                    chars[i] = (char)('०' + (chars[i] - '0'));
            }
            return new string(chars);
        }

        public static string FmtAmt(decimal amount, bool marathiDigits, bool allowNegative = false)
        {
            decimal val = allowNegative ? amount : Math.Abs(amount);
            string formatted = val.ToString("N2", IndianCulture);
            return marathiDigits ? ToMarathiDigits(formatted) : formatted;
        }

        public static string FmtDate(string? dateStr)
        {
            if (string.IsNullOrWhiteSpace(dateStr)) return "-";
            string clean = dateStr.Split('T')[0].Trim();
            var parts = clean.Split('-');
            return parts.Length == 3 ? $"{parts[2]}/{parts[1]}/{parts[0]}" : clean;
        }

        public static string CleanMeta(string? val)
        {
            string sanitized = QuestPdfFontHelper.SanitizePdfText(val);
            return string.IsNullOrWhiteSpace(sanitized) ? "-" : sanitized;
        }

        /// <summary>
        /// Draws independent cell borders using BorderLeft (NOT BorderRight) inside QuestPDF Layers.
        /// Guarantees 100% solid, unbroken vertical column borders across all rows and totals.
        /// </summary>
        public static void StyledCell(
            IContainer cell,
            float leftWidth,
            string leftColor,
            float bottomWidth,
            string bottomColor,
            Action<IContainer> content,
            float topWidth = 0f,
            string topColor = OuterBorderColor,
            string? bg = null,
            float padH = 3f,
            float padV = 2f)
        {
            IContainer root = string.IsNullOrEmpty(bg) ? cell : cell.Background(bg);
            root.Layers(layers =>
            {
                layers.PrimaryLayer()
                    .AlignMiddle()
                    .PaddingHorizontal(padH)
                    .PaddingVertical(padV)
                    .Element(content);

                if (topWidth > 0f)
                {
                    layers.Layer().BorderTop(topWidth).BorderColor(topColor);
                }
                if (bottomWidth > 0f)
                {
                    layers.Layer().BorderBottom(bottomWidth).BorderColor(bottomColor);
                }
                if (leftWidth > 0f)
                {
                    layers.Layer().BorderLeft(leftWidth).BorderColor(leftColor);
                }
            });
        }

        /// <summary>
        /// Executive open letterhead header with top metadata bar, society title, dark slate badge,
        /// optional draft warning banner, and clean bottom rule.
        /// </summary>
        public static void ComposeExecutiveHeader(
            IContainer container,
            string sansthaName,
            string addressLine,
            string regNo,
            string regDate,
            string branchName,
            string reportTitle,
            string leftLabel,
            string leftValue,
            string rightLabel,
            string rightValue,
            string? draftWarningBanner = null)
        {
            container.BorderBottom(1.5f).BorderColor(OuterBorderColor).PaddingBottom(4).Column(col =>
            {
                if (!string.IsNullOrWhiteSpace(draftWarningBanner))
                {
                    col.Item().PaddingBottom(3).Border(0.5f).BorderColor("#F59E0B").Layers(layers =>
                    {
                        layers.PrimaryLayer()
                            .Background("#FEF3C7")
                            .PaddingLeft(10).PaddingRight(8).PaddingVertical(2.5f)
                            .Row(r =>
                            {
                                r.RelativeItem().Text(draftWarningBanner).Bold().FontSize(8.2f).FontColor("#92400E");
                                r.ConstantItem(150).AlignRight().Text("अंतिम पासिंग बाकी (UNPOSTED)").Bold().FontSize(8.0f).FontColor("#92400E");
                            });
                        layers.Layer().BorderLeft(3.0f).BorderColor("#D97706");
                    });
                }

                // Top metadata bar
                col.Item().BorderBottom(0.6f).BorderColor("#CBD5E1").PaddingBottom(3).Row(r =>
                {
                    r.RelativeItem().AlignLeft().Text(t =>
                    {
                        t.Span("रजि. नं. : ").SemiBold().FontSize(9.4f).FontColor(TextMuted);
                        t.Span(CleanMeta(regNo)).Style(QuestPdfFontHelper.NumericStyle(9.4f).Bold().FontColor(SlateDark));
                    });
                    r.RelativeItem().AlignCenter().Text($"शाखा : {CleanMeta(branchName)}").SemiBold().FontSize(9.4f).FontColor(SlateDark);
                    r.RelativeItem().AlignRight().Text(t =>
                    {
                        t.Span("रजि. दि. : ").SemiBold().FontSize(9.4f).FontColor(TextMuted);
                        t.Span(CleanMeta(regDate)).Style(QuestPdfFontHelper.NumericStyle(9.4f).Bold().FontColor(SlateDark));
                    });
                });

                // Prestigious Society Name & Address
                col.Item().PaddingTop(4).AlignCenter().Text(sansthaName).Bold().FontSize(17.0f).FontColor(TextDark);

                if (!string.IsNullOrWhiteSpace(addressLine))
                {
                    col.Item().PaddingTop(1).AlignCenter().Text(addressLine).Medium().FontSize(10.2f).FontColor(SlateDark);
                }

                // Title Badge & Side Metadata Row
                col.Item().PaddingTop(4).PaddingBottom(2).Row(r =>
                {
                    r.ConstantItem(175).AlignLeft().AlignMiddle().Text(t =>
                    {
                        if (!string.IsNullOrWhiteSpace(leftLabel))
                        {
                            t.Span($"{leftLabel} : ").SemiBold().FontSize(9.3f).FontColor(TextMuted);
                        }
                        t.Span(leftValue ?? string.Empty).Bold().FontSize(9.3f).FontColor(SlateDark);
                    });
                    r.RelativeItem().AlignCenter()
                        .Border(1.0f).BorderColor(OuterBorderColor)
                        .Background(TitleBadgeBg)
                        .PaddingHorizontal(14).PaddingVertical(3.5f)
                        .Text(reportTitle).Bold().FontSize(11.0f).FontColor(TextDark);
                    r.ConstantItem(175).AlignRight().AlignMiddle().Text(t =>
                    {
                        if (!string.IsNullOrWhiteSpace(rightLabel))
                        {
                            t.Span($"{rightLabel} : ").Bold().FontSize(9.6f).FontColor(TextDark);
                        }
                        t.Span(rightValue ?? string.Empty).Style(QuestPdfFontHelper.NumericStyle(9.6f).Bold().FontColor(TextDark));
                    });
                });
            });
        }

        /// <summary>
        /// Sleek left-accent closing balance / reconciliation banner with optional live Tally status.
        /// </summary>
        public static void ComposeClosingBanner(
            IContainer container,
            string leftBannerText,
            bool showTally = false,
            bool isTallied = true,
            decimal diffAmount = 0m)
        {
            container.Border(0.6f).BorderColor("#CBD5E1").Layers(layers =>
            {
                layers.PrimaryLayer()
                    .Background("#F8FAFC")
                    .PaddingVertical(5f)
                    .PaddingLeft(11f)
                    .PaddingRight(8f)
                    .Row(r =>
                    {
                        r.RelativeItem().AlignLeft().AlignMiddle()
                            .Text(leftBannerText).Bold().FontSize(10.0f).FontColor(TextDark);

                        if (showTally)
                        {
                            r.ConstantItem(180).AlignRight().AlignMiddle()
                                .Text(isTallied ? "ताळमेळ अचूक (Tallied)" : $"फरक: ₹ {FmtAmt(diffAmount)}")
                                .Style(QuestPdfFontHelper.NumericStyle(9.6f).Bold()
                                    .FontColor(isTallied ? TallyOkColor : TallyErrColor));
                        }
                    });
                layers.Layer().BorderLeft(3.2f).BorderColor(SlateDark);
            });
        }

        /// <summary>
        /// Standard multi-tier signature block for Cooperative Bank statutory reports.
        /// Supports "3-tier" (default), "statutory-auditor" (4-tier), and "voucher-3-tier".
        /// </summary>
        public static void ComposeSignatureBlock(IContainer container, string signatureMode = "3-tier")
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

            container.PaddingTop(28).PaddingHorizontal(20).Row(r =>
            {
                foreach (var label in labels)
                {
                    r.RelativeItem().PaddingHorizontal(14).BorderTop(0.9f).BorderColor(TextMuted)
                        .PaddingTop(3f).AlignCenter().Text(label).Bold().FontSize(9.8f).FontColor(TextDark);
                }
            });
        }

        /// <summary>
        /// Standard page footer with report identifier on left and native Page X / Y on right.
        /// </summary>
        public static void ComposeStandardFooter(IContainer container, string leftText)
        {
            container.BorderTop(0.6f).BorderColor("#94A3B8").PaddingTop(2.5f).Row(row =>
            {
                row.RelativeItem().Text(leftText).FontSize(8.5f).Medium().FontColor(TextMuted);
                row.ConstantItem(95).AlignRight().Text(txt =>
                {
                    txt.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(8.5f).Medium().FontColor(TextMuted));
                    txt.Span("पान ");
                    txt.CurrentPageNumber();
                    txt.Span(" / ");
                    txt.TotalPages();
                });
            });
        }
    }
}
