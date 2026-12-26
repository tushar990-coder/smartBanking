using System;
using System.Globalization;
using System.Text.RegularExpressions;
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
        public const string DetailHairlineColor = "#94A3B8";
        public const string TotalInnerBorderColor = "#64748B";

        public const float OuterBorderW = 1.2f;
        public const float CenterDividerW = 1.6f;
        public const float ColDividerW = 0.85f;
        public const float DetailHairlineW = 0.60f;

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
            float padV = 2f,
            float rightWidth = 0f,
            string rightColor = ColDividerColor)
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
                if (rightWidth > 0f)
                {
                    layers.Layer().BorderRight(rightWidth).BorderColor(rightColor);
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

        /// <summary>
        /// Converts verbose CBS VoucherNo strings (e.g. 001-PAY-26-27-00237, VCH-SHR-20260401-0001,
        /// PAY-FD-INT-001-401-0000895-6) into compact single-line codes for PDF books while leaving
        /// database VoucherNo values and CSV/Excel exports untouched.
        /// </summary>
        public static string FormatShortVoucherNo(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return "-";
            string s = raw.Trim();
            if (s.Length <= 10) return s;

            // 1. Standard Branch-Type-FY-Seq (e.g. 001-REC-26-27-00005, 001-PAY-26-27-00237, 001-JV-26-27-00105, 001-CON-26-27-00003)
            var stdMatch = Regex.Match(s, @"^\d{1,4}-(REC|PAY|JV|CON|PV|RV|DR|CR)-\d{2}-\d{2}-0*(\d+)(?:-(R\d+))?$", RegexOptions.IgnoreCase);
            if (stdMatch.Success)
            {
                string type = stdMatch.Groups[1].Value.ToUpperInvariant();
                string seq = stdMatch.Groups[2].Value;
                string rev = stdMatch.Groups[3].Success ? $"-{stdMatch.Groups[3].Value.ToUpperInvariant()}" : string.Empty;
                return $"{type}-{seq}{rev}";
            }

            // 2. Share allotment date-stamped (e.g. VCH-SHR-20260401-0001)
            var shrMatch = Regex.Match(s, @"^VCH-SHR-\d{8}-0*(\d+)$", RegexOptions.IgnoreCase);
            if (shrMatch.Success)
            {
                return $"SHR-{shrMatch.Groups[1].Value}";
            }

            string upper = s.ToUpperInvariant();

            // 3. FD / RD / CBS 14-digit account-linked vouchers (e.g. PAY-FD-INT-001-401-0000895-6, REC-FD-OPEN-00140100008956)
            var accMatch = Regex.Match(s, @"(\d{3})-?(\d{3})-?0*(\d{1,7})-?(\d)$");
            if (accMatch.Success && (upper.Contains("FD") || upper.Contains("RD") || upper.Contains("PIGMY") || upper.Contains("PGM") || upper.Contains("SAV")))
            {
                string accSeq = string.IsNullOrEmpty(accMatch.Groups[3].Value) ? "0" : accMatch.Groups[3].Value;
                if (upper.Contains("FD-INT") || upper.Contains("FD_INT")) return $"FDI-{accSeq}";
                if (upper.Contains("FD")) return $"FD-{accSeq}";
                if (upper.Contains("RD")) return $"RD-{accSeq}";
                if (upper.Contains("PIGMY") || upper.Contains("PGM")) return $"PGM-{accSeq}";
                if (upper.Contains("SAV")) return $"SAV-{accSeq}";
                return $"AC-{accSeq}";
            }

            // 4. FD / RD / Pigmy / Saving / Closure / Withdrawal / MIS date-stamped or legacy vouchers
            var trailMatch = Regex.Match(s, @"0*(\d+)$");
            if (trailMatch.Success)
            {
                string num = trailMatch.Groups[1].Value;
                if (upper.Contains("FD-INT") || upper.Contains("FD_INT")) return $"FDI-{num}";
                if (upper.Contains("FD")) return $"FD-{num}";
                if (upper.Contains("RD")) return $"RD-{num}";
                if (upper.Contains("PIGMY") || upper.Contains("PGM")) return $"PGM-{num}";
                if (upper.Contains("SAV")) return $"SAV-{num}";
                if (upper.Contains("MIS")) return $"MIS-{(num.Length > 4 ? num.Substring(num.Length - 4) : num)}";
                if (upper.Contains("INV")) return $"INV-{num}";
                if (upper.Contains("SHR")) return $"SHR-{num}";
                if (upper.Contains("CLO")) return $"CLO-{num}";
                if (upper.Contains("WDR")) return $"WDR-{num}";
                if (upper.Contains("LN") || upper.Contains("LOAN")) return $"LN-{num}";
            }

            // 5. Generic concise fallback
            var parts = s.Split('-', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length >= 2)
            {
                string? tag = null;
                foreach (var p in parts)
                {
                    string up = p.ToUpperInvariant();
                    if (Regex.IsMatch(up, @"^[A-Z]{2,4}$"))
                    {
                        if (up != "VCH") { tag = up; break; }
                        tag ??= up;
                    }
                }
                string last = parts[parts.Length - 1];
                if (Regex.IsMatch(last, @"^\d+$"))
                {
                    last = last.TrimStart('0');
                    if (last.Length == 0) last = "0";
                }
                if (last.Length > 5) last = last.Substring(last.Length - 5);
                if (!string.IsNullOrEmpty(tag))
                {
                    string candidate = $"{tag}-{last}";
                    if (candidate.Length <= 11) return candidate;
                }
            }

            return s.Length > 11 ? $"{s.Substring(0, 10)}…" : s;
        }
    }
}
