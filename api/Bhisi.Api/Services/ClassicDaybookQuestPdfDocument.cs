using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public sealed class ClassicDaybookPdfRequestDto
    {
        public string Format { get; set; } = "A4"; // "A4" | "Legal"
        public string Orientation { get; set; } = "landscape"; // "landscape" | "portrait"
        public string ScopeLabel { get; set; } = "एकत्रित";
        public string ReportMode { get; set; } = "summary"; // "summary" | "detailed"
        public string SideFilter { get; set; } = "both"; // "both" | "receipt" | "payment"
        public string VoucherStatus { get; set; } = "approved"; // "approved" | "pending" | "all"
        public string SansthaName { get; set; } = "सहकारी पतसंस्था मर्यादित";
        public string AddressLine { get; set; } = string.Empty;
        public string RegistrationNo { get; set; } = "-";
        public string RegistrationDate { get; set; } = "-";
        public string AccentColorHex { get; set; } = "#9A3412";
        public List<DaybookPdfPageDto> Pages { get; set; } = new();
    }

    /// <summary>
    /// Classic crisp white-background Marathi Daybook vector PDF (QuestPDF).
    /// Matches the compact boxed-title layout with opening/closing balances aligned side-by-side,
    /// crisp black borders, single/both side modes, summary/detailed modes, and Tally status line.
    /// </summary>
    public sealed class ClassicDaybookQuestPdfDocument : IDocument
    {
        private static readonly CultureInfo IndianCulture = new("en-IN");
        private static readonly Regex HexColorRegex = new(@"^#[0-9A-Fa-f]{6}$", RegexOptions.Compiled);

        private readonly ClassicDaybookPdfRequestDto _req;
        private readonly string _format;
        private readonly bool _isPortrait;
        private readonly bool _isDetailed;
        private readonly string _sideFilter;
        private readonly string _status;
        private readonly string _scopeLabel;
        private readonly string _accentColorHex;
        private readonly float _baseFontSize;
        private readonly float _subFontSize;

        private enum ClassicRowKind
        {
            Opening,
            Closing,
            Group,
            Entry
        }

        private readonly record struct ClassicRow(
            ClassicRowKind Kind,
            string Label,
            decimal Cash,
            decimal Transfer,
            decimal Total,
            string? VoucherNo = null,
            string? Status = null,
            bool IsCrossBranch = false);

        public ClassicDaybookQuestPdfDocument(ClassicDaybookPdfRequestDto req)
        {
            QuestPdfFontHelper.EnsureInitialized();
            _req = req;
            _format = string.Equals(req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase) ? "Legal" : "A4";
            _isPortrait = string.Equals(req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
            _isDetailed = string.Equals(req.ReportMode?.Trim(), "detailed", StringComparison.OrdinalIgnoreCase);
            string side = (req.SideFilter ?? "both").Trim().ToLowerInvariant();
            _sideFilter = side is "receipt" or "payment" ? side : "both";
            _status = (req.VoucherStatus ?? "approved").Trim().ToLowerInvariant();
            _scopeLabel = string.IsNullOrWhiteSpace(req.ScopeLabel) ? "एकत्रित" : req.ScopeLabel.Trim();
            string rawHex = (req.AccentColorHex ?? string.Empty).Trim();
            _accentColorHex = HexColorRegex.IsMatch(rawHex) ? rawHex : "#9A3412";

            _baseFontSize = _isPortrait ? 8.0f : (_format == "A4" ? 8.0f : 8.5f);
            _subFontSize = _isPortrait ? 7.2f : (_format == "A4" ? 7.2f : 7.6f);
        }

        public DocumentMetadata GetMetadata() => new()
        {
            Title = $"दैनिक रोजकीर्द ({_scopeLabel})",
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

        private List<ClassicRow> BuildLeftRows(DaybookPdfPageDto day)
        {
            var rows = new List<ClassicRow>
            {
                new(ClassicRowKind.Opening, "आरंभीची शिल्लक", day.OpeningBalance, 0m, day.OpeningBalance)
            };

            AppendGroupRows(rows, day.Receipts);
            return rows;
        }

        private List<ClassicRow> BuildRightRows(DaybookPdfPageDto day)
        {
            var rows = new List<ClassicRow>();
            AppendGroupRows(rows, day.Payments);
            rows.Add(new ClassicRow(ClassicRowKind.Closing, "अखेरची शिल्लक", day.ClosingBalance, 0m, day.ClosingBalance));
            return rows;
        }

        private void AppendGroupRows(List<ClassicRow> rows, List<DaybookPdfGroupDto>? groups)
        {
            if (groups == null) return;
            foreach (var g in groups)
            {
                rows.Add(new ClassicRow(
                    ClassicRowKind.Group,
                    g.LedgerName ?? string.Empty,
                    g.TotalCash,
                    g.TotalTransfer,
                    g.TotalCash + g.TotalTransfer));

                if (_isDetailed && g.Entries != null)
                {
                    foreach (var e in g.Entries)
                    {
                        rows.Add(new ClassicRow(
                            ClassicRowKind.Entry,
                            e.Narration ?? string.Empty,
                            e.CashAmount,
                            e.TransferAmount,
                            e.CashAmount + e.TransferAmount,
                            VoucherNo: e.VoucherNo,
                            Status: e.Status,
                            IsCrossBranch: e.IsCrossBranch));
                    }
                }
            }
        }

        public void Compose(IDocumentContainer container)
        {
            PageSize baseSize = _format == "Legal" ? PageSizes.Legal : PageSizes.A4;
            PageSize pageSize = _isPortrait ? baseSize.Portrait() : baseSize.Landscape();
            string orientLabel = _isPortrait ? "Portrait" : "Landscape";
            string footerLeft = $"{_req.SansthaName} — दैनिक रोजकीर्द ({_format} {orientLabel})";

            foreach (var day in _req.Pages)
            {
                container.Page(page =>
                {
                    page.Size(pageSize);
                    page.MarginVertical(8, Unit.Millimetre);
                    page.MarginHorizontal(8, Unit.Millimetre);
                    page.PageColor(Colors.White);
                    page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(_baseFontSize));

                    page.Content().Column(col =>
                    {
                        col.Spacing(0);
                        col.Item().PaddingBottom(6).Element(c => ComposeClassicHeader(c, day));

                        if (_sideFilter == "both")
                        {
                            ComposeBothSidesTable(col, day);
                        }
                        else if (_sideFilter == "receipt")
                        {
                            ComposeSingleSideTable(
                                col,
                                sideTitle: "जमा (CREDIT)",
                                rows: BuildLeftRows(day),
                                totalCash: day.OpeningBalance + day.TotalReceiptsCash,
                                totalTransfer: day.TotalReceiptsTransfer,
                                grandTotal: day.OpeningBalance + day.TotalReceiptsCash + day.TotalReceiptsTransfer);
                        }
                        else
                        {
                            ComposeSingleSideTable(
                                col,
                                sideTitle: "नावे (DEBIT)",
                                rows: BuildRightRows(day),
                                totalCash: day.ClosingBalance + day.TotalPaymentsCash,
                                totalTransfer: day.TotalPaymentsTransfer,
                                grandTotal: day.ClosingBalance + day.TotalPaymentsCash + day.TotalPaymentsTransfer);
                        }

                        col.Item().ShowEntire().PaddingTop(6).Element(c => ComposeTallyStrip(c, day));
                    });

                    page.Footer().PaddingTop(3).Row(row =>
                    {
                        row.RelativeItem().Text(footerLeft).FontSize(6.8f).FontColor("#64748B");
                        row.ConstantItem(90).AlignRight().Text(txt =>
                        {
                            txt.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(6.8f).FontColor("#64748B"));
                            txt.Span("पान ");
                            txt.CurrentPageNumber();
                            txt.Span(" / ");
                            txt.TotalPages();
                        });
                    });
                });
            }
        }

        private void ComposeClassicHeader(IContainer container, DaybookPdfPageDto day)
        {
            string statusSuffix = _status switch
            {
                "pending" => " — कच्ची (Draft)",
                "all" => " — सर्व (Combined)",
                _ => string.Empty
            };
            string modeTitle = $"दैनिक रोजकीर्द ({_scopeLabel}){statusSuffix}";

            container.Column(col =>
            {
                col.Spacing(1.5f);

                col.Item().AlignCenter().Text(_req.SansthaName).Bold().FontSize(13f);

                if (!string.IsNullOrWhiteSpace(_req.AddressLine))
                {
                    col.Item().AlignCenter().Text(_req.AddressLine).FontSize(8.5f).FontColor("#1F2937");
                }

                col.Item().PaddingTop(3).Row(row =>
                {
                    row.RelativeItem().AlignLeft().AlignTop().Text(t =>
                    {
                        t.Span("रजि. नं. : ").Bold().FontSize(8.0f);
                        t.Span(_req.RegistrationNo ?? "-").Style(QuestPdfFontHelper.NumericStyle(8.0f).Bold());
                    });

                    row.ConstantItem(170).AlignCenter().Border(1.0f).BorderColor(Colors.Black)
                        .PaddingHorizontal(8).PaddingVertical(5)
                        .AlignCenter().Text(modeTitle).Bold().FontSize(8.8f);

                    row.RelativeItem().AlignRight().AlignTop().Column(rc =>
                    {
                        rc.Spacing(1.5f);
                        rc.Item().AlignRight().Text(t =>
                        {
                            t.Span("रजि. दि. : ").Bold().FontSize(8.0f);
                            t.Span(_req.RegistrationDate ?? "-").Style(QuestPdfFontHelper.NumericStyle(8.0f).Bold());
                        });
                        rc.Item().AlignRight().Text(t =>
                        {
                            t.Span("दिनांक : ").Bold().FontSize(8.2f).FontColor(_accentColorHex);
                            t.Span(FmtDate(day.Date)).Style(QuestPdfFontHelper.NumericStyle(8.2f).Bold().FontColor(_accentColorHex));
                        });
                    });
                });
            });
        }

        private static void DefineBothColumns(TableColumnsDefinitionDescriptor columns)
        {
            // Left: जमा (CREDIT)
            columns.RelativeColumn(24f);
            columns.RelativeColumn(8.5f);
            columns.RelativeColumn(8.5f);
            columns.RelativeColumn(9f);

            // Right: नावे (DEBIT)
            columns.RelativeColumn(24f);
            columns.RelativeColumn(8.5f);
            columns.RelativeColumn(8.5f);
            columns.RelativeColumn(9f);
        }

        private static void DefineSingleColumns(TableColumnsDefinitionDescriptor columns)
        {
            columns.RelativeColumn(52f);
            columns.RelativeColumn(16f);
            columns.RelativeColumn(16f);
            columns.RelativeColumn(16f);
        }

        private void ComposeBothSidesTable(ColumnDescriptor col, DaybookPdfPageDto day)
        {
            var leftRows = BuildLeftRows(day);
            var rightRows = BuildRightRows(day);
            int maxRows = Math.Max(leftRows.Count, rightRows.Count);

            decimal leftTotalCash = day.OpeningBalance + day.TotalReceiptsCash;
            decimal leftTotalTransfer = day.TotalReceiptsTransfer;
            decimal leftGrand = leftTotalCash + leftTotalTransfer;

            decimal rightTotalCash = day.ClosingBalance + day.TotalPaymentsCash;
            decimal rightTotalTransfer = day.TotalPaymentsTransfer;
            decimal rightGrand = rightTotalCash + rightTotalTransfer;

            col.Item().Column(tCol =>
            {
                tCol.Item().Border(1.0f).BorderColor(Colors.Black).Table(table =>
                {
                    table.ColumnsDefinition(DefineBothColumns);

                    table.Header(header =>
                    {
                        header.Cell().ColumnSpan(4).BorderRight(1.2f).BorderBottom(0.9f).BorderColor(Colors.Black)
                            .PaddingVertical(3.0f).AlignCenter().Text("जमा (CREDIT)").Bold().FontSize(_baseFontSize + 0.4f);
                        header.Cell().ColumnSpan(4).BorderBottom(0.9f).BorderColor(Colors.Black)
                            .PaddingVertical(3.0f).AlignCenter().Text("नावे (DEBIT)").Bold().FontSize(_baseFontSize + 0.4f);

                        AddSideSubHeaders(header, isCenterDivider: true);
                        AddSideSubHeaders(header, isCenterDivider: false);
                    });

                    for (int i = 0; i < maxRows; i++)
                    {
                        ClassicRow? lRow = i < leftRows.Count ? leftRows[i] : null;
                        ClassicRow? rRow = i < rightRows.Count ? rightRows[i] : null;
                        AddSideRowCells(table, lRow, isCenterDivider: true);
                        AddSideRowCells(table, rRow, isCenterDivider: false);
                    }
                });

                tCol.Item().ShowEntire().BorderLeft(1.0f).BorderRight(1.0f).BorderBottom(1.0f).BorderColor(Colors.Black).Table(totals =>
                {
                    totals.ColumnsDefinition(DefineBothColumns);
                    AddTotalsRowCells(totals, leftTotalCash, leftTotalTransfer, leftGrand, isCenterDivider: true);
                    AddTotalsRowCells(totals, rightTotalCash, rightTotalTransfer, rightGrand, isCenterDivider: false);
                });
            });
        }

        private void ComposeSingleSideTable(
            ColumnDescriptor col,
            string sideTitle,
            List<ClassicRow> rows,
            decimal totalCash,
            decimal totalTransfer,
            decimal grandTotal)
        {
            col.Item().Column(tCol =>
            {
                tCol.Item().Border(1.0f).BorderColor(Colors.Black).Table(table =>
                {
                    table.ColumnsDefinition(DefineSingleColumns);

                    table.Header(header =>
                    {
                        header.Cell().ColumnSpan(4).BorderBottom(0.9f).BorderColor(Colors.Black)
                            .PaddingVertical(3.0f).AlignCenter().Text(sideTitle).Bold().FontSize(_baseFontSize + 0.4f);

                        AddSideSubHeaders(header, isCenterDivider: false);
                    });

                    foreach (var row in rows)
                    {
                        AddSideRowCells(table, row, isCenterDivider: false);
                    }
                });

                tCol.Item().ShowEntire().BorderLeft(1.0f).BorderRight(1.0f).BorderBottom(1.0f).BorderColor(Colors.Black).Table(totals =>
                {
                    totals.ColumnsDefinition(DefineSingleColumns);
                    AddTotalsRowCells(totals, totalCash, totalTransfer, grandTotal, isCenterDivider: false);
                });
            });
        }

        private void AddSideSubHeaders(TableCellDescriptor header, bool isCenterDivider)
        {
            IContainer SubCell(IContainer c, bool last = false) =>
                c.BorderBottom(0.9f)
                    .BorderRight(last ? (isCenterDivider ? 1.2f : 0f) : 0.6f)
                    .BorderColor(Colors.Black)
                    .PaddingHorizontal(4)
                    .PaddingVertical(2.5f);

            SubCell(header.Cell()).AlignCenter().Text("तपशील").Bold().FontSize(_baseFontSize);
            SubCell(header.Cell()).AlignCenter().Text("रोख").Bold().FontSize(_baseFontSize);
            SubCell(header.Cell()).AlignCenter().Text("वर्ग").Bold().FontSize(_baseFontSize);
            SubCell(header.Cell(), last: true).AlignCenter().Text("एकूण").Bold().FontSize(_baseFontSize);
        }

        private void AddSideRowCells(TableDescriptor table, ClassicRow? maybeRow, bool isCenterDivider)
        {
            if (!maybeRow.HasValue)
            {
                for (int c = 0; c < 4; c++)
                {
                    bool last = c == 3;
                    table.Cell()
                        .BorderBottom(0.3f).BorderColor("#E2E8F0")
                        .BorderRight(last ? (isCenterDivider ? 1.2f : 0f) : 0.6f)
                        .BorderColor(last && isCenterDivider ? Colors.Black : "#9CA3AF")
                        .PaddingHorizontal(4).PaddingVertical(2.2f)
                        .Text(string.Empty);
                }
                return;
            }

            var row = maybeRow.Value;
            bool isBoldRow = row.Kind is ClassicRowKind.Opening or ClassicRowKind.Closing or ClassicRowKind.Group;
            bool isOpeningOrClosing = row.Kind is ClassicRowKind.Opening or ClassicRowKind.Closing;
            float fontSize = row.Kind == ClassicRowKind.Entry ? _subFontSize : _baseFontSize;
            float bottomBorder = row.Kind == ClassicRowKind.Entry ? 0.3f : 0.5f;
            string bottomColor = row.Kind == ClassicRowKind.Entry ? "#E2E8F0" : "#CBD5E1";

            IContainer DataCell(IContainer c, bool last = false) =>
                c.BorderBottom(bottomBorder).BorderColor(bottomColor)
                    .BorderRight(last ? (isCenterDivider ? 1.2f : 0f) : 0.6f)
                    .BorderColor(last && isCenterDivider ? Colors.Black : "#9CA3AF")
                    .PaddingHorizontal(4).PaddingVertical(2.6f);

            var labelCell = DataCell(table.Cell());
            if (row.Kind == ClassicRowKind.Entry)
            {
                labelCell.PaddingLeft(8).AlignLeft().Text(txt =>
                {
                    if (!string.IsNullOrWhiteSpace(row.VoucherNo))
                    {
                        txt.Span($"[{CbsQuestPdfComponents.FormatShortVoucherNo(row.VoucherNo)}] ").Style(QuestPdfFontHelper.NumericStyle(fontSize).SemiBold());
                    }
                    if (row.IsCrossBranch)
                    {
                        txt.Span("[आंतर-शाखा] ").FontSize(fontSize - 0.5f).Bold();
                    }
                    if (_status != "approved" && !string.IsNullOrWhiteSpace(row.Status))
                    {
                        string st = string.Equals(row.Status, "Approved", StringComparison.OrdinalIgnoreCase) ? "मंजूर" : "प्रलंबित";
                        txt.Span($"[{st}] ").FontSize(fontSize - 0.5f).SemiBold();
                    }
                    txt.Span(row.Label).FontSize(fontSize);
                });
            }
            else
            {
                var txtStyle = isBoldRow
                    ? QuestPdfFontHelper.DefaultStyle(fontSize).Bold()
                    : QuestPdfFontHelper.DefaultStyle(fontSize);
                labelCell.AlignLeft().Text(row.Label).Style(txtStyle);
            }

            var numStyle = isBoldRow
                ? QuestPdfFontHelper.NumericStyle(fontSize).Bold()
                : QuestPdfFontHelper.NumericStyle(fontSize);

            string cashText = isOpeningOrClosing
                ? FmtAmt(row.Cash)
                : (row.Cash > 0 ? FmtAmt(row.Cash) : "-");
            string transferText = row.Transfer > 0 ? FmtAmt(row.Transfer) : "-";
            string totalText = FmtAmt(row.Total);

            DataCell(table.Cell()).AlignRight().Text(cashText).Style(numStyle);
            DataCell(table.Cell()).AlignRight().Text(transferText).Style(numStyle);
            DataCell(table.Cell(), last: true).AlignRight().Text(totalText).Style(numStyle);
        }

        private void AddTotalsRowCells(
            TableDescriptor table,
            decimal totalCash,
            decimal totalTransfer,
            decimal grandTotal,
            bool isCenterDivider)
        {
            IContainer TCell(IContainer c, bool last = false) =>
                c.BorderTop(0.9f)
                    .BorderRight(last ? (isCenterDivider ? 1.2f : 0f) : 0.6f)
                    .BorderColor(Colors.Black)
                    .PaddingHorizontal(4).PaddingVertical(3.0f);

            var numStyle = QuestPdfFontHelper.NumericStyle(_baseFontSize).Bold();

            TCell(table.Cell()).AlignRight().Text("एकूण").Bold().FontSize(_baseFontSize);
            TCell(table.Cell()).AlignRight().Text(FmtAmt(totalCash)).Style(numStyle);
            TCell(table.Cell()).AlignRight().Text(FmtAmt(totalTransfer)).Style(numStyle);
            TCell(table.Cell(), last: true).AlignRight().Text(FmtAmt(grandTotal)).Style(numStyle);
        }

        private void ComposeTallyStrip(IContainer container, DaybookPdfPageDto day)
        {
            decimal grandReceipt = day.OpeningBalance + day.TotalReceiptsCash + day.TotalReceiptsTransfer;
            decimal grandPayment = day.ClosingBalance + day.TotalPaymentsCash + day.TotalPaymentsTransfer;
            decimal diff = Math.Abs(grandReceipt - grandPayment);
            bool isTallied = diff < 0.01m;

            container.Row(row =>
            {
                row.RelativeItem().AlignLeft().Text(t =>
                {
                    t.Span("अखेरची शिल्लक ").Bold().FontSize(_baseFontSize + 0.1f);
                    t.Span($"₹ {FmtAmt(day.ClosingBalance)}").Style(QuestPdfFontHelper.NumericStyle(_baseFontSize + 0.1f).Bold());
                    t.Span(" सचिव/कॅशियर यांचेकडे आहे.").Bold().FontSize(_baseFontSize + 0.1f);
                });

                row.ConstantItem(160).AlignRight().Text(isTallied
                        ? "Account Tallied..."
                        : $"असंतुलन: ₹ {FmtAmt(diff)}")
                    .Style(QuestPdfFontHelper.NumericStyle(_baseFontSize + 0.1f).Bold()
                        .FontColor(isTallied ? Colors.Black : "#DC2626"));
            });
        }
    }
}
