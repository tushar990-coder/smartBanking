using System;
using System.Collections.Generic;
using System.Globalization;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public sealed class DaybookPdfRequestDto
    {
        public string Format { get; set; } = "A4"; // "A4" or "Legal"
        public string Orientation { get; set; } = "landscape"; // "landscape" or "portrait"
        public string VoucherStatus { get; set; } = "approved"; // "approved" | "pending" | "all"
        public string ReportViewType { get; set; } = "detailed"; // "detailed" | "ledger-wise"
        public string SideFilter { get; set; } = "both"; // "both" | "receipt" | "payment"
        public string? CustomTitle { get; set; }
        public string SansthaName { get; set; } = "सहकारी पतसंस्था मर्यादित";
        public string AddressLine { get; set; } = string.Empty;
        public string RegistrationNo { get; set; } = "-";
        public string RegistrationDate { get; set; } = "-";
        public string BranchName { get; set; } = "मुख्य शाखा";
        public List<DaybookPdfPageDto> Pages { get; set; } = new();
    }

    public sealed class DaybookPdfPageDto
    {
        public string Date { get; set; } = string.Empty; // yyyy-MM-dd
        public decimal OpeningBalance { get; set; }
        public decimal ClosingBalance { get; set; }
        public decimal TotalReceiptsCash { get; set; }
        public decimal TotalReceiptsTransfer { get; set; }
        public decimal TotalPaymentsCash { get; set; }
        public decimal TotalPaymentsTransfer { get; set; }
        public List<DaybookPdfGroupDto> Receipts { get; set; } = new();
        public List<DaybookPdfGroupDto> Payments { get; set; } = new();
    }

    public sealed class DaybookPdfGroupDto
    {
        public int LedgerId { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public decimal TotalCash { get; set; }
        public decimal TotalTransfer { get; set; }
        public List<DaybookPdfEntryDto> Entries { get; set; } = new();
    }

    public sealed class DaybookPdfEntryDto
    {
        public string? VoucherNo { get; set; }
        public string Narration { get; set; } = string.Empty;
        public decimal CashAmount { get; set; }
        public decimal TransferAmount { get; set; }
        public string? Status { get; set; }
        public bool IsCrossBranch { get; set; }
    }

    /// <summary>
    /// Executive Cooperative Bank QuestPDF vector document for रोजकीर्द अहवाल (Daybook Report).
    /// Uses BorderLeft on independent QuestPDF Layers (never BorderRight) so neighboring cell
    /// background fills can NEVER anti-alias or erase vertical column dividers.
    /// </summary>
    public sealed class DaybookQuestPdfDocument : IDocument
    {
        private static readonly CultureInfo IndianCulture = new("en-IN");

        // Executive banking palette (high contrast on screen and B&W laser printers)
        private const string SlateDark = "#1E293B";
        private const string OuterBorderColor = "#0F172A";
        private const string CenterDividerColor = "#0F172A";
        private const string ColDividerColor = "#1E293B";
        private const string GroupTopBorderColor = "#1E293B";
        private const string GroupBottomBorderColor = "#475569";
        private const string DetailHairlineColor = "#CBD5E1";
        private const string TotalInnerBorderColor = "#64748B";

        private const float OuterBorderW = 1.2f;
        private const float CenterDividerW = 1.6f;
        private const float ColDividerW = 0.75f;
        private const float DetailHairlineW = 0.35f;

        private const string TitleBadgeBg = "#F1F5F9";
        private const string ReceiptHeaderBg = "#DCFCE7";
        private const string ReceiptHeaderText = "#14532D";
        private const string PaymentHeaderBg = "#FEE2E2";
        private const string PaymentHeaderText = "#7F1D1D";
        private const string SubHeaderBg = "#F1F5F9";
        private const string GroupBg = "#F1F5F9";
        private const string TotalSubBg = "#F8FAFC";
        private const string TotalBalBg = "#F1F5F9";
        private const string TotalGrandBg = "#E2E8F0";

        private const string TextPrimary = "#000000";
        private const string TextDark = "#0F172A";
        private const string TextMuted = "#334155";
        private const string TextDash = "#64748B";
        private const string BadgeAccent = "#9A3412";
        private const string TallyOkColor = "#166534";
        private const string TallyErrColor = "#DC2626";

        private readonly DaybookPdfRequestDto _req;
        private readonly string _format;
        private readonly bool _isPortrait;
        private readonly string _status;
        private readonly bool _isDetailed;
        private readonly string _sideFilter;
        private readonly float _baseFontSize;
        private readonly float _subFontSize;
        private readonly float _numBaseFontSize;
        private readonly float _numSubFontSize;

        private readonly record struct FlatRow(bool IsGroup, DaybookPdfGroupDto? Group, int GroupIndex, DaybookPdfEntryDto? Entry);

        public DaybookQuestPdfDocument(DaybookPdfRequestDto req)
        {
            QuestPdfFontHelper.EnsureInitialized();
            _req = req;
            _format = string.Equals(req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase) ? "Legal" : "A4";
            _isPortrait = string.Equals(req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
            _status = (req.VoucherStatus ?? "approved").Trim().ToLowerInvariant();
            _isDetailed = !string.Equals(req.ReportViewType?.Trim(), "ledger-wise", StringComparison.OrdinalIgnoreCase);
            string side = (req.SideFilter ?? "both").Trim().ToLowerInvariant();
            _sideFilter = side is "receipt" or "payment" ? side : "both";

            bool isA4Landscape = !_isPortrait && _format == "A4";
            _baseFontSize = isA4Landscape ? 9.0f : 9.8f;
            _subFontSize = isA4Landscape ? 8.4f : 9.2f;
            _numBaseFontSize = isA4Landscape ? 8.5f : 9.2f;
            _numSubFontSize = isA4Landscape ? 8.0f : 8.6f;
        }

        public DocumentMetadata GetMetadata() => new()
        {
            Title = "रोजकीर्द अहवाल (Daybook Report)",
            Author = _req.SansthaName
        };

        private static string FmtAmt(decimal amount) => Math.Abs(amount).ToString("N2", IndianCulture);

        private static string FmtDate(string? dateStr)
        {
            if (string.IsNullOrWhiteSpace(dateStr)) return "-";
            string clean = dateStr.Split('T')[0].Trim();
            var parts = clean.Split('-');
            return parts.Length == 3 ? $"{parts[2]}/{parts[1]}/{parts[0]}" : clean;
        }

        private static string CleanMeta(string? val)
        {
            string sanitized = QuestPdfFontHelper.SanitizePdfText(val);
            return string.IsNullOrWhiteSpace(sanitized) ? "-" : sanitized;
        }

        /// <summary>
        /// Draws independent cell borders using BorderLeft (NOT BorderRight) inside QuestPDF Layers.
        /// In Table rendering (left-to-right), a cell's BorderLeft draws AFTER its left neighbor's
        /// background fill, making every internal vertical column divider 100% solid and unbroken.
        /// </summary>
        private static void StyledCell(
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

        private static List<FlatRow> FlattenGroups(List<DaybookPdfGroupDto>? groups, bool detailed)
        {
            var rows = new List<FlatRow>();
            if (groups == null) return rows;
            for (int gIdx = 0; gIdx < groups.Count; gIdx++)
            {
                var g = groups[gIdx];
                rows.Add(new FlatRow(true, g, gIdx, null));
                if (detailed && g.Entries != null)
                {
                    foreach (var e in g.Entries)
                    {
                        rows.Add(new FlatRow(false, null, gIdx, e));
                    }
                }
            }
            return rows;
        }

        public void Compose(IDocumentContainer container)
        {
            PageSize baseSize = _format == "Legal" ? PageSizes.Legal : PageSizes.A4;
            PageSize pageSize = _isPortrait ? baseSize.Portrait() : baseSize.Landscape();

            string statusLabel = _status switch
            {
                "pending" => "कच्ची रोजकीर्द (Draft)",
                "all" => "एकत्रित रोजकीर्द (Combined)",
                _ => "पक्की रोजकीर्द (Daybook)"
            };
            string orientLabel = _isPortrait ? "Portrait" : "Landscape";
            string footerLeft = $"{_req.SansthaName} — {statusLabel} ({_format} {orientLabel})";

            foreach (var day in _req.Pages)
            {
                container.Page(page =>
                {
                    page.Size(pageSize);
                    page.MarginVertical(6, Unit.Millimetre);
                    page.MarginHorizontal(5, Unit.Millimetre);
                    page.PageColor(Colors.White);
                    page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(_baseFontSize).FontColor(TextPrimary));

                    page.Content().Column(col =>
                    {
                        col.Spacing(5);
                        col.Item().Element(c => ComposeDayHeader(c, day));

                        if (_sideFilter == "receipt")
                        {
                            ComposeSingleSide(
                                col,
                                "जमा / RECEIPT",
                                _isDetailed ? "तपशील (Particulars)" : "खातेवहीचे नाव (Ledger Name)",
                                FlattenGroups(day.Receipts, _isDetailed),
                                "एकूण जमा (Total Receipts)", day.TotalReceiptsCash, day.TotalReceiptsTransfer,
                                "आरंभीची रोख शिल्लक (Opening Balance)", day.OpeningBalance,
                                topGap: 0f);
                        }
                        else if (_sideFilter == "payment")
                        {
                            string closingLabel = _status == "pending"
                                ? "अपेक्षित अखेर रोख शिल्लक (Anticipated Cash)"
                                : "अखेरची रोख शिल्लक (Closing Balance)";
                            ComposeSingleSide(
                                col,
                                "नावे / PAYMENT",
                                _isDetailed ? "तपशील (Particulars)" : "खातेवहीचे नाव (Ledger Name)",
                                FlattenGroups(day.Payments, _isDetailed),
                                "एकूण खर्च (Total Payments)", day.TotalPaymentsCash, day.TotalPaymentsTransfer,
                                closingLabel, day.ClosingBalance,
                                topGap: 0f);
                        }
                        else if (!_isPortrait)
                        {
                            ComposeLandscapeDay(col, day);
                        }
                        else
                        {
                            ComposePortraitDay(col, day);
                        }

                        col.Item().ShowEntire().PaddingTop(6).Element(c => ComposeClosingAndSignatures(c, day));
                    });

                    page.Footer().BorderTop(0.6f).BorderColor("#94A3B8").PaddingTop(2.5f).Row(row =>
                    {
                        row.RelativeItem().Text(footerLeft).FontSize(7.8f).Medium().FontColor(TextMuted);
                        row.ConstantItem(95).AlignRight().Text(txt =>
                        {
                            txt.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(7.8f).Medium().FontColor(TextMuted));
                            txt.Span("पान ");
                            txt.CurrentPageNumber();
                            txt.Span(" / ");
                            txt.TotalPages();
                        });
                    });
                });
            }
        }

        /// <summary>
        /// Clean open executive letterhead header — no clunky double outer boxes.
        /// </summary>
        private void ComposeDayHeader(IContainer container, DaybookPdfPageDto day)
        {
            string viewLabel = _isDetailed ? "तपशीलवार" : "खातेवहीनुसार";

            string reportTitle = !string.IsNullOrWhiteSpace(_req.CustomTitle)
                ? _req.CustomTitle.Trim()
                : _status == "pending"
                ? (_isDetailed ? "कच्ची रोजकीर्द (DRAFT DAYBOOK)" : "कच्ची खातेवहीनुसार रोजकीर्द")
                : _status == "all"
                ? (_isDetailed ? "एकत्रित रोजकीर्द (COMBINED DAYBOOK)" : "एकत्रित खातेवहीनुसार रोजकीर्द")
                : (_isDetailed ? "रोजकीर्द (DAYBOOK)" : "खातेवहीनुसार रोजकीर्द (LEDGER-WISE)");

            container.BorderBottom(1.5f).BorderColor(OuterBorderColor).PaddingBottom(4).Column(col =>
            {
                if (_status == "pending")
                {
                    col.Item().PaddingBottom(3).Background("#FEF3C7").BorderLeft(3.0f).BorderColor("#D97706")
                        .PaddingHorizontal(8).PaddingVertical(2.5f).Row(r =>
                        {
                            r.RelativeItem().Text("कच्ची रोजकीर्द / व्हाउचर पासिंग पूर्व मसुदा (DRAFT PRE-POSTING DAYBOOK)").Bold().FontSize(8.2f).FontColor("#92400E");
                            r.ConstantItem(150).AlignRight().Text("अंतिम पासिंग बाकी (UNPOSTED)").Bold().FontSize(8.0f).FontColor("#92400E");
                        });
                }

                // Subtle top metadata bar
                col.Item().BorderBottom(0.6f).BorderColor("#CBD5E1").PaddingBottom(3).Row(r =>
                {
                    r.RelativeItem().AlignLeft().Text(t =>
                    {
                        t.Span("रजि. नं. : ").SemiBold().FontSize(8.8f).FontColor(TextMuted);
                        t.Span(CleanMeta(_req.RegistrationNo)).Style(QuestPdfFontHelper.NumericStyle(8.8f).Bold().FontColor(SlateDark));
                    });
                    r.RelativeItem().AlignCenter().Text($"शाखा : {CleanMeta(_req.BranchName)}").SemiBold().FontSize(8.8f).FontColor(SlateDark);
                    r.RelativeItem().AlignRight().Text(t =>
                    {
                        t.Span("रजि. दि. : ").SemiBold().FontSize(8.8f).FontColor(TextMuted);
                        t.Span(CleanMeta(_req.RegistrationDate)).Style(QuestPdfFontHelper.NumericStyle(8.8f).Bold().FontColor(SlateDark));
                    });
                });

                // Prestigious Society Name & Address
                col.Item().PaddingTop(4).AlignCenter().Text(_req.SansthaName).Bold().FontSize(16.0f).FontColor(TextDark);

                if (!string.IsNullOrWhiteSpace(_req.AddressLine))
                {
                    col.Item().PaddingTop(1).AlignCenter().Text(_req.AddressLine).Medium().FontSize(9.6f).FontColor(SlateDark);
                }

                // Title Badge & Date row
                col.Item().PaddingTop(4).PaddingBottom(2).Row(r =>
                {
                    r.ConstantItem(150).AlignLeft().AlignMiddle().Text(t =>
                    {
                        t.Span("अहवाल प्रकार : ").SemiBold().FontSize(8.6f).FontColor(TextMuted);
                        t.Span(viewLabel).Bold().FontSize(8.6f).FontColor(SlateDark);
                    });
                    r.RelativeItem().AlignCenter()
                        .Border(1.0f).BorderColor(OuterBorderColor)
                        .Background(TitleBadgeBg)
                        .PaddingHorizontal(16).PaddingVertical(3.5f)
                        .Text(reportTitle).Bold().FontSize(10.2f).FontColor(TextDark);
                    r.ConstantItem(150).AlignRight().AlignMiddle().Text(t =>
                    {
                        t.Span("दिनांक : ").Bold().FontSize(9.2f).FontColor(TextDark);
                        t.Span(FmtDate(day.Date)).Style(QuestPdfFontHelper.NumericStyle(9.2f).Bold().FontColor(TextDark));
                    });
                });
            });
        }

        private static void DefineLandscapeColumns(TableColumnsDefinitionDescriptor columns)
        {
            for (int side = 0; side < 2; side++)
            {
                columns.RelativeColumn(3.0f);  // ले.नं.
                columns.RelativeColumn(22.4f); // तपशील (Particulars)
                columns.RelativeColumn(7.2f);  // रोख (₹)
                columns.RelativeColumn(7.2f);  // वर्ग (₹)
                columns.RelativeColumn(7.4f);  // एकूण (₹)
                columns.RelativeColumn(2.8f);  // सही
            }
        }

        private static void DefinePortraitColumns(TableColumnsDefinitionDescriptor columns)
        {
            columns.RelativeColumn(5.5f);  // ले.नं.
            columns.RelativeColumn(49.5f); // तपशील (Particulars)
            columns.RelativeColumn(13.5f); // रोख (₹)
            columns.RelativeColumn(13.5f); // वर्ग (₹)
            columns.RelativeColumn(13.5f); // एकूण (₹)
            columns.RelativeColumn(4.5f);  // सही
        }

        private void ComposeLandscapeDay(ColumnDescriptor col, DaybookPdfPageDto day)
        {
            var receiptRows = FlattenGroups(day.Receipts, _isDetailed);
            var paymentRows = FlattenGroups(day.Payments, _isDetailed);
            int maxRows = Math.Max(receiptRows.Count, paymentRows.Count);
            string particularsLabel = _isDetailed ? "तपशील (Particulars)" : "खातेवहीचे नाव (Ledger Name)";

            col.Item().Column(tCol =>
            {
                tCol.Item().Border(OuterBorderW).BorderColor(OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(DefineLandscapeColumns);

                    table.Header(header =>
                    {
                        StyledCell(header.Cell().ColumnSpan(6),
                            leftWidth: 0f, leftColor: OuterBorderColor,
                            bottomWidth: 0.8f, bottomColor: OuterBorderColor,
                            content: c => c.AlignCenter().Text("जमा / RECEIPT").Bold().FontSize(10.0f).FontColor(ReceiptHeaderText),
                            bg: ReceiptHeaderBg, padH: 3f, padV: 3.5f);

                        StyledCell(header.Cell().ColumnSpan(6),
                            leftWidth: CenterDividerW, leftColor: CenterDividerColor,
                            bottomWidth: 0.8f, bottomColor: OuterBorderColor,
                            content: c => c.AlignCenter().Text("नावे / PAYMENT").Bold().FontSize(10.0f).FontColor(PaymentHeaderText),
                            bg: PaymentHeaderBg, padH: 3f, padV: 3.5f);

                        AddSideHeaderCells(header, particularsLabel, isRightHalf: false);
                        AddSideHeaderCells(header, particularsLabel, isRightHalf: true);
                    });

                    if (maxRows == 0)
                    {
                        StyledCell(table.Cell().ColumnSpan(6),
                            leftWidth: 0f, leftColor: OuterBorderColor,
                            bottomWidth: 0f, bottomColor: DetailHairlineColor,
                            content: c => c.AlignCenter().Text("कोणतीही जमा नोंद नाही.").FontColor(TextMuted),
                            padH: 4f, padV: 12f);

                        StyledCell(table.Cell().ColumnSpan(6),
                            leftWidth: CenterDividerW, leftColor: CenterDividerColor,
                            bottomWidth: 0f, bottomColor: DetailHairlineColor,
                            content: c => c.AlignCenter().Text("कोणतीही नावे नोंद नाही.").FontColor(TextMuted),
                            padH: 4f, padV: 12f);
                    }
                    else
                    {
                        for (int i = 0; i < maxRows; i++)
                        {
                            AddSideDataCells(table, i < receiptRows.Count ? receiptRows[i] : null, isRightHalf: false);
                            AddSideDataCells(table, i < paymentRows.Count ? paymentRows[i] : null, isRightHalf: true);
                        }
                    }
                });

                string closingLabel = _status == "pending" ? "अपेक्षित अखेर रोख शिल्लक" : "अखेरची रोख शिल्लक (Closing)";
                tCol.Item().ShowEntire()
                    .BorderLeft(OuterBorderW).BorderRight(OuterBorderW).BorderBottom(OuterBorderW).BorderColor(OuterBorderColor)
                    .Table(totals =>
                    {
                        totals.ColumnsDefinition(DefineLandscapeColumns);

                        AddTotalCells(totals, "एकूण जमा (Total Receipts)", day.TotalReceiptsCash, day.TotalReceiptsTransfer,
                            day.TotalReceiptsCash + day.TotalReceiptsTransfer, TotalSubBg, false, isRightHalf: false,
                            topWidth: 1.0f, topColor: OuterBorderColor, bottomWidth: 0.5f, bottomColor: TotalInnerBorderColor);
                        AddTotalCells(totals, "एकूण खर्च (Total Payments)", day.TotalPaymentsCash, day.TotalPaymentsTransfer,
                            day.TotalPaymentsCash + day.TotalPaymentsTransfer, TotalSubBg, false, isRightHalf: true,
                            topWidth: 1.0f, topColor: OuterBorderColor, bottomWidth: 0.5f, bottomColor: TotalInnerBorderColor);

                        AddTotalCells(totals, "आरंभीची रोख शिल्लक (Opening)", day.OpeningBalance, null,
                            day.OpeningBalance, TotalBalBg, true, isRightHalf: false,
                            topWidth: 0f, topColor: OuterBorderColor, bottomWidth: 0.5f, bottomColor: TotalInnerBorderColor);
                        AddTotalCells(totals, closingLabel, day.ClosingBalance, null,
                            day.ClosingBalance, TotalBalBg, true, isRightHalf: true,
                            topWidth: 0f, topColor: OuterBorderColor, bottomWidth: 0.5f, bottomColor: TotalInnerBorderColor);

                        AddTotalCells(totals, "सर्व एकूण (Grand Total)", day.TotalReceiptsCash + day.OpeningBalance, day.TotalReceiptsTransfer,
                            day.TotalReceiptsCash + day.TotalReceiptsTransfer + day.OpeningBalance, TotalGrandBg, false, isRightHalf: false,
                            topWidth: 1.0f, topColor: OuterBorderColor, bottomWidth: 0f, bottomColor: OuterBorderColor, isGrand: true);
                        AddTotalCells(totals, "सर्व एकूण (Grand Total)", day.TotalPaymentsCash + day.ClosingBalance, day.TotalPaymentsTransfer,
                            day.TotalPaymentsCash + day.TotalPaymentsTransfer + day.ClosingBalance, TotalGrandBg, false, isRightHalf: true,
                            topWidth: 1.0f, topColor: OuterBorderColor, bottomWidth: 0f, bottomColor: OuterBorderColor, isGrand: true);
                    });
            });
        }

        private void ComposePortraitDay(ColumnDescriptor col, DaybookPdfPageDto day)
        {
            string particularsLabel = _isDetailed ? "तपशील (Particulars)" : "खातेवहीचे नाव (Ledger Name)";

            ComposeSingleSide(col, "१. जमा / RECEIPT", particularsLabel,
                FlattenGroups(day.Receipts, _isDetailed),
                "एकूण जमा (Total Receipts)", day.TotalReceiptsCash, day.TotalReceiptsTransfer,
                "आरंभीची रोख शिल्लक (Opening Balance)", day.OpeningBalance,
                topGap: 0f);

            string closingLabel = _status == "pending"
                ? "अपेक्षित अखेर रोख शिल्लक (Anticipated Cash)"
                : "अखेरची रोख शिल्लक (Closing Balance)";

            ComposeSingleSide(col, "२. नावे / PAYMENT", particularsLabel,
                FlattenGroups(day.Payments, _isDetailed),
                "एकूण खर्च (Total Payments)", day.TotalPaymentsCash, day.TotalPaymentsTransfer,
                closingLabel, day.ClosingBalance,
                topGap: 8f);
        }

        private void ComposeSingleSide(
            ColumnDescriptor col,
            string sideTitle,
            string particularsLabel,
            List<FlatRow> rows,
            string subtotalLabel,
            decimal totalCash,
            decimal totalTransfer,
            string balanceLabel,
            decimal balanceAmount,
            float topGap)
        {
            col.Item().PaddingTop(topGap).Column(pCol =>
            {
                pCol.Item().Border(OuterBorderW).BorderColor(OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(DefinePortraitColumns);

                    table.Header(header =>
                    {
                        bool isReceipt = sideTitle.Contains("जमा") || sideTitle.Contains("RECEIPT", StringComparison.OrdinalIgnoreCase);
                        StyledCell(header.Cell().ColumnSpan(6),
                            leftWidth: 0f, leftColor: OuterBorderColor,
                            bottomWidth: 0.8f, bottomColor: OuterBorderColor,
                            content: c => c.AlignCenter().Text(sideTitle).Bold().FontSize(10.0f).FontColor(isReceipt ? ReceiptHeaderText : PaymentHeaderText),
                            bg: isReceipt ? ReceiptHeaderBg : PaymentHeaderBg, padH: 3f, padV: 3.5f);

                        AddSideHeaderCells(header, particularsLabel, isRightHalf: false);
                    });

                    if (rows.Count == 0)
                    {
                        StyledCell(table.Cell().ColumnSpan(6),
                            leftWidth: 0f, leftColor: OuterBorderColor,
                            bottomWidth: 0f, bottomColor: DetailHairlineColor,
                            content: c => c.AlignCenter().Text("कोणतीही नोंद नाही.").FontColor(TextMuted),
                            padH: 4f, padV: 12f);
                    }
                    else
                    {
                        foreach (var r in rows)
                        {
                            AddSideDataCells(table, r, isRightHalf: false);
                        }
                    }
                });

                pCol.Item().ShowEntire()
                    .BorderLeft(OuterBorderW).BorderRight(OuterBorderW).BorderBottom(OuterBorderW).BorderColor(OuterBorderColor)
                    .Table(totals =>
                    {
                        totals.ColumnsDefinition(DefinePortraitColumns);
                        AddTotalCells(totals, subtotalLabel, totalCash, totalTransfer, totalCash + totalTransfer,
                            TotalSubBg, false, isRightHalf: false, topWidth: 1.0f, topColor: OuterBorderColor, bottomWidth: 0.5f, bottomColor: TotalInnerBorderColor);
                        AddTotalCells(totals, balanceLabel, balanceAmount, null, balanceAmount,
                            TotalBalBg, true, isRightHalf: false, topWidth: 0f, topColor: OuterBorderColor, bottomWidth: 0.5f, bottomColor: TotalInnerBorderColor);
                        AddTotalCells(totals, "सर्व एकूण (Grand Total)", totalCash + balanceAmount, totalTransfer, totalCash + totalTransfer + balanceAmount,
                            TotalGrandBg, false, isRightHalf: false, topWidth: 1.0f, topColor: OuterBorderColor, bottomWidth: 0f, bottomColor: OuterBorderColor, isGrand: true);
                    });
            });
        }

        private static (float Width, string Color) LeftBorderForCol(int colIdx, bool isRightHalf)
        {
            if (colIdx == 0)
            {
                return isRightHalf ? (CenterDividerW, CenterDividerColor) : (0f, OuterBorderColor);
            }
            return (ColDividerW, ColDividerColor);
        }

        private void AddSideHeaderCells(TableCellDescriptor header, string particularsLabel, bool isRightHalf)
        {
            void HCell(int colIdx, Action<IContainer> content)
            {
                var (lw, lc) = LeftBorderForCol(colIdx, isRightHalf);
                StyledCell(
                    header.Cell(),
                    leftWidth: lw,
                    leftColor: lc,
                    bottomWidth: 1.0f,
                    bottomColor: OuterBorderColor,
                    content: content,
                    bg: SubHeaderBg,
                    padH: 3.0f,
                    padV: 2.8f);
            }

            HCell(0, c => c.AlignCenter().Text("ले.नं.").Bold().FontSize(_baseFontSize).FontColor(TextDark));
            HCell(1, c => c.AlignLeft().Text(particularsLabel).Bold().FontSize(_baseFontSize).FontColor(TextDark));
            HCell(2, c => c.AlignRight().Text("रोख (₹)").Bold().FontSize(_baseFontSize).FontColor(TextDark));
            HCell(3, c => c.AlignRight().Text("वर्ग (₹)").Bold().FontSize(_baseFontSize).FontColor(TextDark));
            HCell(4, c => c.AlignRight().Text("एकूण (₹)").Bold().FontSize(_baseFontSize).FontColor(TextDark));
            HCell(5, c => c.AlignCenter().Text("सही").Bold().FontSize(_baseFontSize - 0.3f).FontColor(TextDark));
        }

        private void AddSideDataCells(TableDescriptor table, FlatRow? row, bool isRightHalf)
        {
            // Empty filler row on shorter side: draw ONLY vertical BorderLeft dividers — zero horizontal clutter!
            if (!row.HasValue)
            {
                for (int i = 0; i < 6; i++)
                {
                    var (lw, lc) = LeftBorderForCol(i, isRightHalf);
                    StyledCell(
                        table.Cell(),
                        leftWidth: lw,
                        leftColor: lc,
                        bottomWidth: 0f,
                        bottomColor: DetailHairlineColor,
                        content: c => c.Text(string.Empty),
                        bg: null,
                        padH: 3.0f,
                        padV: 2.0f);
                }
                return;
            }

            var r = row.Value;
            if (r.IsGroup && r.Group != null)
            {
                var g = r.Group;
                string? bg = (!_isDetailed && r.GroupIndex % 2 == 0) ? null : GroupBg;

                void GCell(int colIdx, Action<IContainer> content)
                {
                    var (lw, lc) = LeftBorderForCol(colIdx, isRightHalf);
                    StyledCell(
                        table.Cell(),
                        leftWidth: lw,
                        leftColor: lc,
                        bottomWidth: 0.6f,
                        bottomColor: GroupBottomBorderColor,
                        content: content,
                        topWidth: 0.85f,
                        topColor: GroupTopBorderColor,
                        bg: bg,
                        padH: 3.0f,
                        padV: 2.2f);
                }

                GCell(0, c => c.AlignCenter().Text(g.LedgerId.ToString())
                    .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(TextPrimary)));
                GCell(1, c => c.AlignLeft().Text(g.LedgerName ?? string.Empty)
                    .Bold().FontSize(_baseFontSize).FontColor(TextPrimary));
                GCell(2, c => c.AlignRight().Text(g.TotalCash > 0 ? FmtAmt(g.TotalCash) : "-")
                    .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(g.TotalCash > 0 ? TextPrimary : TextDash)));
                GCell(3, c => c.AlignRight().Text(g.TotalTransfer > 0 ? FmtAmt(g.TotalTransfer) : "-")
                    .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(g.TotalTransfer > 0 ? TextPrimary : TextDash)));
                GCell(4, c => c.AlignRight().Text(FmtAmt(g.TotalCash + g.TotalTransfer))
                    .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(TextPrimary)));
                GCell(5, c => c.Text(string.Empty));
                return;
            }

            if (r.Entry != null)
            {
                var e = r.Entry;
                void ECell(int colIdx, Action<IContainer> content)
                {
                    var (lw, lc) = LeftBorderForCol(colIdx, isRightHalf);
                    StyledCell(
                        table.Cell(),
                        leftWidth: lw,
                        leftColor: lc,
                        bottomWidth: DetailHairlineW,
                        bottomColor: DetailHairlineColor,
                        content: content,
                        bg: null, // Transparent so page white shows cleanly & never covers neighbor borders!
                        padH: 3.0f,
                        padV: 2.0f);
                }

                ECell(0, c => c.Text(string.Empty));
                ECell(1, c => c.PaddingLeft(2).AlignLeft().Text(txt =>
                {
                    txt.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(_subFontSize).Medium().LineHeight(1.15f).FontColor(TextPrimary));
                    if (!string.IsNullOrWhiteSpace(e.VoucherNo))
                    {
                        txt.Span($"[{CbsQuestPdfComponents.FormatShortVoucherNo(e.VoucherNo)}]")
                            .Style(QuestPdfFontHelper.NumericStyle(_numSubFontSize).SemiBold().LineHeight(1.15f).FontColor(TextMuted));
                        if (e.IsCrossBranch)
                        {
                            txt.Span(" [आंतर-शाखा]")
                                .FontSize(_subFontSize - 0.3f).Bold().FontColor(BadgeAccent);
                        }
                        if (_status != "approved" && !string.IsNullOrWhiteSpace(e.Status))
                        {
                            string st = string.Equals(e.Status, "Approved", StringComparison.OrdinalIgnoreCase) ? "मंजूर" : "प्रलंबित";
                            txt.Span($" [{st}]")
                                .FontSize(_subFontSize - 0.3f).SemiBold().FontColor(TextMuted);
                        }
                        txt.Span(" ");
                    }
                    txt.Span(QuestPdfFontHelper.SanitizePdfText(e.Narration)).Medium().FontSize(_subFontSize).FontColor(TextPrimary);
                }));
                ECell(2, c => c.AlignRight().Text(e.CashAmount > 0 ? FmtAmt(e.CashAmount) : "-")
                    .Style(QuestPdfFontHelper.NumericStyle(_numSubFontSize).Medium().FontColor(e.CashAmount > 0 ? TextPrimary : TextDash)));
                ECell(3, c => c.AlignRight().Text(e.TransferAmount > 0 ? FmtAmt(e.TransferAmount) : "-")
                    .Style(QuestPdfFontHelper.NumericStyle(_numSubFontSize).Medium().FontColor(e.TransferAmount > 0 ? TextPrimary : TextDash)));
                ECell(4, c => c.AlignRight().Text(FmtAmt(e.CashAmount + e.TransferAmount))
                    .Style(QuestPdfFontHelper.NumericStyle(_numSubFontSize).Medium().FontColor(TextPrimary)));
                ECell(5, c => c.Text(string.Empty));
            }
        }

        private void AddTotalCells(
            TableDescriptor table,
            string label,
            decimal cash,
            decimal? transfer,
            decimal total,
            string bg,
            bool dashTransfer,
            bool isRightHalf,
            float topWidth,
            string topColor,
            float bottomWidth,
            string bottomColor,
            bool isGrand = false)
        {
            void TCell(IContainer cell, int colIdx, Action<IContainer> content)
            {
                var (lw, lc) = LeftBorderForCol(colIdx, isRightHalf);
                StyledCell(
                    cell,
                    leftWidth: lw,
                    leftColor: lc,
                    bottomWidth: bottomWidth,
                    bottomColor: bottomColor,
                    content: content,
                    topWidth: topWidth,
                    topColor: topColor,
                    bg: bg,
                    padH: 3.0f,
                    padV: isGrand ? 2.8f : 2.3f);
            }

            // ColumnSpan(2) covers col 0 + col 1 (left edge uses col 0 rule)
            TCell(table.Cell().ColumnSpan(2), 0, c => c.PaddingRight(4).AlignRight()
                .Text(label).Bold().FontSize(_baseFontSize).FontColor(TextPrimary));

            TCell(table.Cell(), 2, c => c.AlignRight()
                .Text(FmtAmt(cash)).Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(TextPrimary)));

            if (dashTransfer || !transfer.HasValue)
            {
                TCell(table.Cell(), 3, c => c.AlignCenter()
                    .Text("-").Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(TextDash)));
            }
            else
            {
                TCell(table.Cell(), 3, c => c.AlignRight()
                    .Text(FmtAmt(transfer.Value)).Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(TextPrimary)));
            }

            TCell(table.Cell(), 4, c => c.AlignRight()
                .Text(FmtAmt(total)).Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(TextPrimary)));

            TCell(table.Cell(), 5, c => c.Text(string.Empty));
        }

        private void ComposeClosingAndSignatures(IContainer container, DaybookPdfPageDto day)
        {
            string bannerText = _status == "pending"
                ? $"अपेक्षित अखेर रोख शिल्लक (व्हाउचर पासिंगनंतर) ₹ {FmtAmt(day.ClosingBalance)} (कॅशियर / मुख्य रोकडपाल यांचेकडे अपेक्षित)"
                : $"अखेरची रोख शिल्लक ₹ {FmtAmt(day.ClosingBalance)} (सचिव / सेल्समन / कॅशियर यांचेकडे आहे)";

            decimal grandReceipt = day.OpeningBalance + day.TotalReceiptsCash + day.TotalReceiptsTransfer;
            decimal grandPayment = day.ClosingBalance + day.TotalPaymentsCash + day.TotalPaymentsTransfer;
            decimal diff = Math.Abs(grandReceipt - grandPayment);
            bool isTallied = diff < 0.01m;

            container.Column(col =>
            {
                // Sleek left-accent closing balance bar + tally status badge (nested so border colors never overwrite)
                col.Item().Border(0.6f).BorderColor("#CBD5E1").Layers(layers =>
                {
                    layers.PrimaryLayer()
                        .Background("#F8FAFC")
                        .PaddingVertical(5f)
                        .PaddingLeft(11f)
                        .PaddingRight(8f)
                        .Row(r =>
                        {
                            r.RelativeItem().AlignLeft().AlignMiddle()
                                .Text(bannerText).Bold().FontSize(9.4f).FontColor(TextDark);

                            if (_sideFilter == "both")
                            {
                                r.ConstantItem(175).AlignRight().AlignMiddle()
                                    .Text(isTallied ? "ताळमेळ अचूक (Tallied)" : $"फरक: ₹ {FmtAmt(diff)}")
                                    .Style(QuestPdfFontHelper.NumericStyle(9.0f).Bold()
                                        .FontColor(isTallied ? TallyOkColor : TallyErrColor));
                            }
                        });
                    layers.Layer().BorderLeft(3.2f).BorderColor(SlateDark);
                });

                col.Item().PaddingTop(28).PaddingHorizontal(24).Row(r =>
                {
                    void SigBox(string label)
                    {
                        r.RelativeItem().PaddingHorizontal(16).BorderTop(0.9f).BorderColor(TextMuted)
                            .PaddingTop(3f).AlignCenter().Text(label).Bold().FontSize(9.2f).FontColor(TextDark);
                    }
                    SigBox("कॅशियर / क्लार्क");
                    SigBox("सचिव / व्यवस्थापक");
                    SigBox("अध्यक्ष / चेअरमन");
                });
            });
        }
    }
}
