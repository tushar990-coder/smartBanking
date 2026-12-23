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
    /// Native QuestPDF vector document for रोजकीर्द अहवाल (Daybook Report).
    /// Supports A4 &amp; Legal in both Landscape (12-column unified) and Portrait (2 stacked 6-column tables)
    /// with crisp Devanagari Marathi typography, repeating headers, and native Page X / Y footers.
    /// </summary>
    public sealed class DaybookQuestPdfDocument : IDocument
    {
        private static readonly CultureInfo IndianCulture = new("en-IN");

        private readonly DaybookPdfRequestDto _req;
        private readonly string _format;
        private readonly bool _isPortrait;
        private readonly string _status;
        private readonly bool _isDetailed;
        private readonly float _baseFontSize;
        private readonly float _subFontSize;

        private readonly record struct FlatRow(bool IsGroup, DaybookPdfGroupDto? Group, int GroupIndex, DaybookPdfEntryDto? Entry);

        public DaybookQuestPdfDocument(DaybookPdfRequestDto req)
        {
            QuestPdfFontHelper.EnsureInitialized();
            _req = req;
            _format = string.Equals(req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase) ? "Legal" : "A4";
            _isPortrait = string.Equals(req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
            _status = (req.VoucherStatus ?? "approved").Trim().ToLowerInvariant();
            _isDetailed = !string.Equals(req.ReportViewType?.Trim(), "ledger-wise", StringComparison.OrdinalIgnoreCase);
            _baseFontSize = (!_isPortrait && _format == "A4") ? 6.9f : 7.8f;
            _subFontSize = (!_isPortrait && _format == "A4") ? 6.4f : 7.2f;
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
                    page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(_baseFontSize));

                    page.Content().Column(col =>
                    {
                        col.Spacing(4);
                        col.Item().Element(c => ComposeDayHeader(c, day));

                        if (!_isPortrait)
                        {
                            ComposeLandscapeDay(col, day);
                        }
                        else
                        {
                            ComposePortraitDay(col, day);
                        }

                        col.Item().ShowEntire().PaddingTop(4).Element(c => ComposeClosingAndSignatures(c, day));
                    });

                    page.Footer().BorderTop(0.5f).BorderColor("#CBD5E1").PaddingTop(2).Row(row =>
                    {
                        row.RelativeItem().Text(footerLeft).FontSize(6.8f).FontColor("#4B5563");
                        row.ConstantItem(90).AlignRight().Text(txt =>
                        {
                            txt.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(6.8f).FontColor("#4B5563"));
                            txt.Span("पान ");
                            txt.CurrentPageNumber();
                            txt.Span(" / ");
                            txt.TotalPages();
                        });
                    });
                });
            }
        }

        private void ComposeDayHeader(IContainer container, DaybookPdfPageDto day)
        {
            string paperLabel = _isPortrait
                ? (_format == "Legal" ? "Legal पोर्ट्रेट" : "A4 पोर्ट्रेट")
                : (_format == "Legal" ? "Legal लँडस्केप" : "A4 लँडस्केप");

            string reportTitle = _status == "pending"
                ? (_isDetailed ? "कच्ची रोजकीर्द - व्हाउचर पासिंग पूर्व (DRAFT DAYBOOK)" : "कच्ची खातेवहीनुसार रोजकीर्द (DRAFT LEDGER-WISE)")
                : _status == "all"
                ? (_isDetailed ? "एकत्रित रोजकीर्द - मंजूर व प्रलंबित (COMBINED DAYBOOK)" : "एकत्रित खातेवहीनुसार रोजकीर्द (COMBINED LEDGER-WISE)")
                : (_isDetailed ? "रोजकीर्द (DAYBOOK)" : "खातेवहीनुसार रोजकीर्द (LEDGER-WISE DAYBOOK)");

            container.Border(1.2f).BorderColor(Colors.Black).Padding(4).Column(col =>
            {
                col.Spacing(1.5f);

                if (_status == "pending")
                {
                    col.Item().Border(0.6f).BorderColor(Colors.Black).Background("#F3F4F6").PaddingHorizontal(4).PaddingVertical(1.5f).Row(r =>
                    {
                        r.RelativeItem().Text("कच्ची रोजकीर्द / व्हाउचर पासिंग पूर्व मसुदा (DRAFT PRE-POSTING DAYBOOK)").Bold().FontSize(7.2f);
                        r.ConstantItem(130).AlignRight().Text("अंतिम पासिंग बाकी (UNPOSTED)").Bold().FontSize(6.8f);
                    });
                }

                col.Item().BorderBottom(0.6f).BorderColor(Colors.Black).PaddingBottom(2).Row(r =>
                {
                    r.RelativeItem().AlignLeft().Text(t =>
                    {
                        t.Span("रजि. नं. - ").Bold().FontSize(7.5f);
                        t.Span(_req.RegistrationNo ?? "-").Style(QuestPdfFontHelper.NumericStyle(7.5f).Bold());
                    });
                    r.RelativeItem().AlignCenter().Text($"शाखा: {_req.BranchName}").Bold().FontSize(7.5f);
                    r.RelativeItem().AlignRight().Text(t =>
                    {
                        t.Span("रजि. दि. - ").Bold().FontSize(7.5f);
                        t.Span(_req.RegistrationDate ?? "-").Style(QuestPdfFontHelper.NumericStyle(7.5f).Bold());
                    });
                });

                col.Item().AlignCenter().Text(_req.SansthaName).Bold().FontSize(12f);

                if (!string.IsNullOrWhiteSpace(_req.AddressLine))
                {
                    col.Item().AlignCenter().Text(_req.AddressLine).SemiBold().FontSize(7.6f);
                }

                col.Item().PaddingTop(2).Row(r =>
                {
                    r.ConstantItem(110).AlignLeft().AlignMiddle().Text(paperLabel).FontSize(6.8f).FontColor("#4B5563");
                    r.RelativeItem().AlignCenter().Border(1.0f).BorderColor(Colors.Black).Background("#E5E7EB")
                        .PaddingHorizontal(10).PaddingVertical(1.5f)
                        .Text(reportTitle).Bold().FontSize(8.2f);
                    r.ConstantItem(110).AlignRight().AlignMiddle().Text(t =>
                    {
                        t.Span("दिनांक : ").Bold().FontSize(7.8f);
                        t.Span(FmtDate(day.Date)).Style(QuestPdfFontHelper.NumericStyle(7.8f).Bold());
                    });
                });
            });
        }

        private static void DefineLandscapeColumns(TableColumnsDefinitionDescriptor columns)
        {
            for (int side = 0; side < 2; side++)
            {
                columns.RelativeColumn(3.5f);  // ले.नं.
                columns.RelativeColumn(20.5f); // तपशील
                columns.RelativeColumn(7.5f);  // रोख
                columns.RelativeColumn(7.5f);  // वर्ग
                columns.RelativeColumn(8.0f);  // एकूण
                columns.RelativeColumn(3.0f);  // सही
            }
        }

        private void ComposeLandscapeDay(ColumnDescriptor col, DaybookPdfPageDto day)
        {
            var receiptRows = FlattenGroups(day.Receipts, _isDetailed);
            var paymentRows = FlattenGroups(day.Payments, _isDetailed);
            int maxRows = Math.Max(receiptRows.Count, paymentRows.Count);
            string particularsLabel = _isDetailed ? "तपशील (Particulars)" : "खातेवहीचे नाव (Ledger Name)";

            // Seamless table + attached totals block (zero vertical gap between main rows and Grand Totals)
            col.Item().Column(tCol =>
            {
                tCol.Item().Border(1.2f).BorderColor(Colors.Black).Table(table =>
                {
                    table.ColumnsDefinition(DefineLandscapeColumns);

                    table.Header(header =>
                    {
                        header.Cell().ColumnSpan(6).BorderRight(1.5f).BorderBottom(1.0f).BorderColor(Colors.Black)
                            .Background("#E5E7EB").PaddingVertical(2.5f).AlignCenter().Text("जमा / RECEIPT").Bold().FontSize(8.2f);
                        header.Cell().ColumnSpan(6).BorderBottom(1.0f).BorderColor(Colors.Black)
                            .Background("#E5E7EB").PaddingVertical(2.5f).AlignCenter().Text("नावे / PAYMENT").Bold().FontSize(8.2f);

                        AddSideHeaderCells(header, particularsLabel, isCenterDiv: true);
                        AddSideHeaderCells(header, particularsLabel, isCenterDiv: false);
                    });

                    if (maxRows == 0)
                    {
                        table.Cell().ColumnSpan(6).BorderRight(1.5f).BorderColor(Colors.Black).Padding(8).AlignCenter()
                            .Text("कोणतीही जमा नोंद नाही.").FontColor("#6B7280");
                        table.Cell().ColumnSpan(6).Padding(8).AlignCenter()
                            .Text("कोणतीही नावे नोंद नाही.").FontColor("#6B7280");
                    }
                    else
                    {
                        for (int i = 0; i < maxRows; i++)
                        {
                            AddSideDataCells(table, i < receiptRows.Count ? receiptRows[i] : null, isCenterDiv: true);
                            AddSideDataCells(table, i < paymentRows.Count ? paymentRows[i] : null, isCenterDiv: false);
                        }
                    }
                });

                // Symmetrical 3-row Grand Totals (ShowEntire so it NEVER splits and NEVER repeats on earlier pages)
                string closingLabel = _status == "pending" ? "अपेक्षित अखेर रोख शिल्लक" : "अखेरची रोख शिल्लक (Closing)";
                tCol.Item().ShowEntire().BorderLeft(1.2f).BorderRight(1.2f).BorderBottom(1.2f).BorderColor(Colors.Black).Table(totals =>
                {
                    totals.ColumnsDefinition(DefineLandscapeColumns);

                    // Row 1: Subtotals
                    AddTotalCells(totals, "एकूण जमा (Total Receipts)", day.TotalReceiptsCash, day.TotalReceiptsTransfer, day.TotalReceiptsCash + day.TotalReceiptsTransfer, "#F9FAFB", false, true);
                    AddTotalCells(totals, "एकूण खर्च (Total Payments)", day.TotalPaymentsCash, day.TotalPaymentsTransfer, day.TotalPaymentsCash + day.TotalPaymentsTransfer, "#F9FAFB", false, false);

                    // Row 2: Opening / Closing
                    AddTotalCells(totals, "आरंभीची रोख शिल्लक (Opening)", day.OpeningBalance, null, day.OpeningBalance, "#E5E7EB", true, true);
                    AddTotalCells(totals, closingLabel, day.ClosingBalance, null, day.ClosingBalance, "#E5E7EB", true, false);

                    // Row 3: Grand Totals
                    AddTotalCells(totals, "सर्व एकूण (Grand Total)", day.TotalReceiptsCash + day.OpeningBalance, day.TotalReceiptsTransfer, day.TotalReceiptsCash + day.TotalReceiptsTransfer + day.OpeningBalance, "#D1D5DB", false, true, isGrand: true);
                    AddTotalCells(totals, "सर्व एकूण (Grand Total)", day.TotalPaymentsCash + day.ClosingBalance, day.TotalPaymentsTransfer, day.TotalPaymentsCash + day.TotalPaymentsTransfer + day.ClosingBalance, "#D1D5DB", false, false, isGrand: true);
                });
            });
        }

        private static void DefinePortraitColumns(TableColumnsDefinitionDescriptor columns)
        {
            columns.RelativeColumn(6f);  // ले.नं.
            columns.RelativeColumn(46f); // तपशील
            columns.RelativeColumn(13f); // रोख
            columns.RelativeColumn(13f); // वर्ग
            columns.RelativeColumn(15f); // एकूण
            columns.RelativeColumn(7f);  // सही
        }

        private void ComposePortraitDay(ColumnDescriptor col, DaybookPdfPageDto day)
        {
            string particularsLabel = _isDetailed ? "तपशील (Particulars)" : "खातेवहीचे नाव (Ledger Name)";

            ComposePortraitSide(col, "१. जमा / RECEIPT", particularsLabel,
                FlattenGroups(day.Receipts, _isDetailed),
                "एकूण जमा (Total Receipts)", day.TotalReceiptsCash, day.TotalReceiptsTransfer,
                "आरंभीची रोख शिल्लक (Opening Balance)", day.OpeningBalance,
                topGap: 0f);

            string closingLabel = _status == "pending"
                ? "अपेक्षित अखेर रोख शिल्लक (Anticipated Cash)"
                : "अखेरची रोख शिल्लक (Closing Balance)";

            ComposePortraitSide(col, "२. नावे / PAYMENT", particularsLabel,
                FlattenGroups(day.Payments, _isDetailed),
                "एकूण खर्च (Total Payments)", day.TotalPaymentsCash, day.TotalPaymentsTransfer,
                closingLabel, day.ClosingBalance,
                topGap: 8f);
        }

        private void ComposePortraitSide(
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
                pCol.Item().Border(1.2f).BorderColor(Colors.Black).Table(table =>
                {
                    table.ColumnsDefinition(DefinePortraitColumns);

                    table.Header(header =>
                    {
                        header.Cell().ColumnSpan(6).BorderBottom(1.0f).BorderColor(Colors.Black).Background("#E5E7EB")
                            .PaddingVertical(2.5f).AlignCenter().Text(sideTitle).Bold().FontSize(8.8f);
                        AddSideHeaderCells(header, particularsLabel, isCenterDiv: false);
                    });

                    if (rows.Count == 0)
                    {
                        table.Cell().ColumnSpan(6).Padding(8).AlignCenter().Text("कोणतीही नोंद नाही.").FontColor("#6B7280");
                    }
                    else
                    {
                        foreach (var r in rows)
                        {
                            AddSideDataCells(table, r, isCenterDiv: false);
                        }
                    }
                });

                pCol.Item().ShowEntire().BorderLeft(1.2f).BorderRight(1.2f).BorderBottom(1.2f).BorderColor(Colors.Black).Table(totals =>
                {
                    totals.ColumnsDefinition(DefinePortraitColumns);
                    AddTotalCells(totals, subtotalLabel, totalCash, totalTransfer, totalCash + totalTransfer, "#F9FAFB", false, false);
                    AddTotalCells(totals, balanceLabel, balanceAmount, null, balanceAmount, "#E5E7EB", true, false);
                    AddTotalCells(totals, "सर्व एकूण (Grand Total)", totalCash + balanceAmount, totalTransfer, totalCash + totalTransfer + balanceAmount, "#D1D5DB", false, false, isGrand: true);
                });
            });
        }

        private void AddSideHeaderCells(TableCellDescriptor header, string particularsLabel, bool isCenterDiv)
        {
            IContainer HCell(IContainer c) =>
                c.BorderBottom(1.0f).BorderRight(0.5f).BorderColor(Colors.Black)
                 .Background("#E5E7EB")
                 .PaddingHorizontal(3)
                 .PaddingVertical(2);

            HCell(header.Cell()).AlignCenter().Text("ले.नं.").Bold().FontSize(_baseFontSize);
            HCell(header.Cell()).AlignLeft().Text(particularsLabel).Bold().FontSize(_baseFontSize);
            HCell(header.Cell()).AlignRight().Text("रोख (₹)").Bold().FontSize(_baseFontSize);
            HCell(header.Cell()).AlignRight().Text("वर्ग (₹)").Bold().FontSize(_baseFontSize);
            HCell(header.Cell()).AlignRight().Text("एकूण (₹)").Bold().FontSize(_baseFontSize);
            var sigCell = header.Cell().BorderBottom(1.0f).BorderRight(isCenterDiv ? 1.5f : 0f).BorderColor(Colors.Black)
                .Background("#E5E7EB").PaddingHorizontal(2).PaddingVertical(2);
            sigCell.AlignCenter().Text("सही").Bold().FontSize(_baseFontSize);
        }

        private void AddSideDataCells(TableDescriptor table, FlatRow? row, bool isCenterDiv)
        {
            if (!row.HasValue)
            {
                for (int i = 0; i < 6; i++)
                {
                    bool isLast = i == 5;
                    table.Cell()
                        .BorderBottom(0.35f).BorderColor("#D1D5DB")
                        .BorderRight(isLast ? (isCenterDiv ? 1.5f : 0f) : 0.4f)
                        .BorderColor(isLast && isCenterDiv ? Colors.Black : "#9CA3AF")
                        .PaddingVertical(1.5f)
                        .Text(string.Empty);
                }
                return;
            }

            var r = row.Value;
            if (r.IsGroup && r.Group != null)
            {
                var g = r.Group;
                string bg = (!_isDetailed && r.GroupIndex % 2 == 0) ? "#FFFFFF" : "#F3F4F6";

                IContainer GCell(IContainer c, string cellBg, bool last = false)
                {
                    var x = c.BorderTop(0.6f).BorderBottom(0.6f)
                        .BorderRight(last ? (isCenterDiv ? 1.5f : 0f) : 0.5f)
                        .BorderColor(Colors.Black)
                        .Background(cellBg)
                        .PaddingHorizontal(3).PaddingVertical(2);
                    return x;
                }

                GCell(table.Cell(), bg).AlignCenter().Text(g.LedgerId.ToString()).Style(QuestPdfFontHelper.NumericStyle(_baseFontSize).Bold());
                GCell(table.Cell(), bg).AlignLeft().Text(g.LedgerName ?? string.Empty).Bold().FontSize(_baseFontSize);
                GCell(table.Cell(), bg).AlignRight().Text(g.TotalCash > 0 ? FmtAmt(g.TotalCash) : "-").Style(QuestPdfFontHelper.NumericStyle(_baseFontSize).Bold());
                GCell(table.Cell(), bg).AlignRight().Text(g.TotalTransfer > 0 ? FmtAmt(g.TotalTransfer) : "-").Style(QuestPdfFontHelper.NumericStyle(_baseFontSize).Bold());
                GCell(table.Cell(), "#E5E7EB").AlignRight().Text(FmtAmt(g.TotalCash + g.TotalTransfer)).Style(QuestPdfFontHelper.NumericStyle(_baseFontSize).Bold());
                GCell(table.Cell(), bg, last: true).Text(string.Empty);
                return;
            }

            if (r.Entry != null)
            {
                var e = r.Entry;
                IContainer ECell(IContainer c, bool last = false)
                {
                    var x = c.BorderBottom(0.35f).BorderColor("#D1D5DB");
                    if (last)
                    {
                        if (isCenterDiv) x = x.BorderRight(1.5f).BorderColor(Colors.Black);
                    }
                    else
                    {
                        x = x.BorderRight(0.4f).BorderColor("#9CA3AF");
                    }
                    return x.PaddingHorizontal(3).PaddingVertical(1.5f);
                }

                ECell(table.Cell()).Text(string.Empty);
                ECell(table.Cell()).PaddingLeft(5).AlignLeft().Text(txt =>
                {
                    if (!string.IsNullOrWhiteSpace(e.VoucherNo))
                    {
                        txt.Span($"[{e.VoucherNo}]").Style(QuestPdfFontHelper.NumericStyle(_subFontSize).SemiBold());
                        if (e.IsCrossBranch)
                        {
                            txt.Span(" [आंतर-शाखा]").FontSize(_subFontSize - 0.6f).Bold();
                        }
                        if (_status != "approved" && !string.IsNullOrWhiteSpace(e.Status))
                        {
                            string st = string.Equals(e.Status, "Approved", StringComparison.OrdinalIgnoreCase) ? "मंजूर" : "प्रलंबित";
                            txt.Span($" [{st}]").FontSize(_subFontSize - 0.6f).SemiBold();
                        }
                        txt.Span(" ");
                    }
                    txt.Span(e.Narration ?? string.Empty).FontSize(_subFontSize);
                });
                ECell(table.Cell()).AlignRight().Text(e.CashAmount > 0 ? FmtAmt(e.CashAmount) : "-").Style(QuestPdfFontHelper.NumericStyle(_subFontSize));
                ECell(table.Cell()).AlignRight().Text(e.TransferAmount > 0 ? FmtAmt(e.TransferAmount) : "-").Style(QuestPdfFontHelper.NumericStyle(_subFontSize));
                ECell(table.Cell()).AlignRight().Text(FmtAmt(e.CashAmount + e.TransferAmount)).Style(QuestPdfFontHelper.NumericStyle(_subFontSize));
                ECell(table.Cell(), last: true).Text(string.Empty);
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
            bool isCenterDiv,
            bool isGrand = false)
        {
            IContainer TCell(IContainer c, bool last = false)
            {
                return c.BorderTop(isGrand ? 1.0f : 0.5f)
                    .BorderBottom(isGrand ? 0f : 0.5f)
                    .BorderRight(last ? (isCenterDiv ? 1.5f : 0f) : 0.5f)
                    .BorderColor(Colors.Black)
                    .Background(bg)
                    .PaddingHorizontal(3).PaddingVertical(2.0f);
            }

            TCell(table.Cell()).Text(string.Empty);
            TCell(table.Cell()).AlignCenter().Text(label).Bold().FontSize(_baseFontSize);
            TCell(table.Cell()).AlignRight().Text(FmtAmt(cash)).Style(QuestPdfFontHelper.NumericStyle(_baseFontSize).Bold());
            if (dashTransfer || !transfer.HasValue)
            {
                TCell(table.Cell()).AlignCenter().Text("-").Style(QuestPdfFontHelper.NumericStyle(_baseFontSize).Bold());
            }
            else
            {
                TCell(table.Cell()).AlignRight().Text(FmtAmt(transfer.Value)).Style(QuestPdfFontHelper.NumericStyle(_baseFontSize).Bold());
            }
            TCell(table.Cell()).AlignRight().Text(FmtAmt(total)).Style(QuestPdfFontHelper.NumericStyle(_baseFontSize).Bold());
            TCell(table.Cell(), last: true).Text(string.Empty);
        }

        private void ComposeClosingAndSignatures(IContainer container, DaybookPdfPageDto day)
        {
            string bannerText = _status == "pending"
                ? $"अपेक्षित अखेर रोख शिल्लक (व्हाउचर पासिंगनंतर) ₹ {FmtAmt(day.ClosingBalance)} (कॅशियर / मुख्य रोकडपाल यांचेकडे अपेक्षित)"
                : $"अखेरची रोख शिल्लक ₹ {FmtAmt(day.ClosingBalance)} (सचिव / सेल्समन / कॅशियर यांचेकडे आहे)";

            container.Column(col =>
            {
                col.Item().Border(1.2f).BorderColor(Colors.Black).Background("#F3F4F6")
                    .PaddingVertical(3.5f).PaddingHorizontal(6).AlignCenter()
                    .Text(bannerText).Bold().FontSize(8.2f);

                col.Item().PaddingTop(26).PaddingHorizontal(24).Row(r =>
                {
                    void SigBox(string label)
                    {
                        r.RelativeItem().PaddingHorizontal(14).BorderTop(0.9f).BorderColor(Colors.Black)
                            .PaddingTop(2.5f).AlignCenter().Text(label).Bold().FontSize(8f);
                    }
                    SigBox("कॅशियर / क्लार्क");
                    SigBox("सचिव / व्यवस्थापक");
                    SigBox("अध्यक्ष / चेअरमन");
                });
            });
        }
    }
}
