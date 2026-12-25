using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public sealed class CashBookPdfRequestDto
    {
        public string Format { get; set; } = "A4"; // "A4" | "Legal"
        public string Orientation { get; set; } = "landscape"; // "landscape" | "portrait"
        public string BookMode { get; set; } = "Cash"; // "Cash" | "Bank"
        public string? BankLedgerLabel { get; set; }
        public string ReportViewType { get; set; } = "detailed"; // "detailed" | "ledger-wise"
        public string SideFilter { get; set; } = "both"; // "both" | "receipt" | "payment"
        public string SansthaName { get; set; } = "सहकारी पतसंस्था मर्यादित";
        public string AddressLine { get; set; } = string.Empty;
        public string RegistrationNo { get; set; } = "-";
        public string RegistrationDate { get; set; } = "-";
        public string BranchName { get; set; } = "मुख्य शाखा";
        public List<CashBookPdfPageDto> Pages { get; set; } = new();
    }

    public sealed class CashBookPdfPageDto
    {
        public string Date { get; set; } = string.Empty;
        public decimal OpeningBalance { get; set; }
        public string OpeningType { get; set; } = "Dr"; // "Dr" | "Cr"
        public decimal ClosingBalance { get; set; }
        public string ClosingType { get; set; } = "Dr"; // "Dr" | "Cr"
        public decimal TotalReceipts { get; set; }
        public decimal TotalPayments { get; set; }
        public List<CashBookPdfGroupDto> Receipts { get; set; } = new();
        public List<CashBookPdfGroupDto> Payments { get; set; } = new();
    }

    public sealed class CashBookPdfGroupDto
    {
        public int LedgerId { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public decimal TotalAmount { get; set; }
        public List<CashBookPdfEntryDto> Entries { get; set; } = new();
    }

    public sealed class CashBookPdfEntryDto
    {
        public string? VoucherNo { get; set; }
        public string Details { get; set; } = string.Empty;
        public decimal Amount { get; set; }
    }

    /// <summary>
    /// Executive QuestPDF vector document for रोख पुस्तक / बँक पुस्तक (Cash Book / Bank Book).
    /// Supports Landscape side-by-side (8-column), Portrait stacked, and single-side filtering
    /// with unbroken BorderLeft vertical dividers and balanced Dr/Cr opening/closing totals.
    /// </summary>
    public sealed class CashBookQuestPdfDocument : IDocument
    {
        private readonly CashBookPdfRequestDto _req;
        private readonly string _format;
        private readonly bool _isPortrait;
        private readonly bool _isBank;
        private readonly bool _isDetailed;
        private readonly string _sideFilter;
        private readonly float _baseFontSize;
        private readonly float _subFontSize;
        private readonly float _numBaseFontSize;
        private readonly float _numSubFontSize;

        private readonly record struct FlatRow(bool IsGroup, CashBookPdfGroupDto? Group, int GroupIndex, CashBookPdfEntryDto? Entry);

        public CashBookQuestPdfDocument(CashBookPdfRequestDto req)
        {
            QuestPdfFontHelper.EnsureInitialized();
            _req = req;
            _format = string.Equals(req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase) ? "Legal" : "A4";
            _isPortrait = string.Equals(req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
            _isBank = string.Equals(req.BookMode?.Trim(), "Bank", StringComparison.OrdinalIgnoreCase);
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
            Title = _isBank ? "बँक पुस्तक (Bank Book)" : "रोख पुस्तक (Cash Book)",
            Author = _req.SansthaName
        };

        private static List<FlatRow> FlattenGroups(List<CashBookPdfGroupDto>? groups, bool detailed)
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

        private static void DefineLandscapeColumns(TableColumnsDefinitionDescriptor columns)
        {
            for (int side = 0; side < 2; side++)
            {
                columns.RelativeColumn(3.5f);  // ले.नं.
                columns.RelativeColumn(29.0f); // तपशील
                columns.RelativeColumn(7.5f);  // व्हाउचर क्र.
                columns.RelativeColumn(10.0f); // रक्कम (₹)
            }
        }

        private static void DefineSingleColumns(TableColumnsDefinitionDescriptor columns)
        {
            columns.RelativeColumn(7.0f);  // ले.नं.
            columns.RelativeColumn(58.0f); // तपशील
            columns.RelativeColumn(15.0f); // व्हाउचर क्र.
            columns.RelativeColumn(20.0f); // रक्कम (₹)
        }

        private static (float Width, string Color) LeftBorder(int colIdx, bool isRightHalf)
        {
            if (colIdx == 0)
            {
                return isRightHalf ? (CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor) : (0f, CbsQuestPdfComponents.OuterBorderColor);
            }
            return (CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor);
        }

        public void Compose(IDocumentContainer container)
        {
            PageSize baseSize = _format == "Legal" ? PageSizes.Legal : PageSizes.A4;
            PageSize pageSize = _isPortrait ? baseSize.Portrait() : baseSize.Landscape();

            string title = _isBank ? "बँक पुस्तक (BANK BOOK)" : "रोख पुस्तक (CASH BOOK)";
            string leftVal = _isBank && !string.IsNullOrWhiteSpace(_req.BankLedgerLabel)
                ? _req.BankLedgerLabel!
                : (_isDetailed ? "तपशीलवार" : "खातेवहीनुसार");
            string orientLabel = _isPortrait ? "Portrait" : "Landscape";
            string footerLeft = $"{_req.SansthaName} — {title} ({_format} {orientLabel})";

            foreach (var day in _req.Pages)
            {
                bool opIsDr = !string.Equals(day.OpeningType, "Cr", StringComparison.OrdinalIgnoreCase);
                bool clIsDr = !string.Equals(day.ClosingType, "Cr", StringComparison.OrdinalIgnoreCase);
                decimal receiptOpening = opIsDr ? Math.Abs(day.OpeningBalance) : 0m;
                decimal paymentOpening = opIsDr ? 0m : Math.Abs(day.OpeningBalance);
                decimal paymentClosing = clIsDr ? Math.Abs(day.ClosingBalance) : 0m;
                decimal receiptClosing = clIsDr ? 0m : Math.Abs(day.ClosingBalance);

                decimal receiptGrand = day.TotalReceipts + receiptOpening + receiptClosing;
                decimal paymentGrand = day.TotalPayments + paymentOpening + paymentClosing;
                decimal diff = Math.Abs(receiptGrand - paymentGrand);

                container.Page(page =>
                {
                    page.Size(pageSize);
                    page.MarginVertical(6, Unit.Millimetre);
                    page.MarginHorizontal(5, Unit.Millimetre);
                    page.PageColor(Colors.White);
                    page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(_baseFontSize).FontColor(CbsQuestPdfComponents.TextPrimary));

                    page.Content().Column(col =>
                    {
                        col.Spacing(5);

                        col.Item().Element(c => CbsQuestPdfComponents.ComposeExecutiveHeader(
                            c,
                            _req.SansthaName,
                            _req.AddressLine,
                            _req.RegistrationNo,
                            _req.RegistrationDate,
                            _req.BranchName,
                            title,
                            _isBank ? "बँक खाते" : "अहवाल प्रकार",
                            leftVal,
                            "दिनांक",
                            CbsQuestPdfComponents.FmtDate(day.Date)));

                        if (_sideFilter == "receipt")
                        {
                            ComposeSingleSide(col, "जमा / RECEIPT", FlattenGroups(day.Receipts, _isDetailed),
                                "एकूण जमा (Total Receipts)", day.TotalReceipts,
                                opIsDr ? "आरंभीची शिल्लक (Opening Dr)" : "अखेरची शिल्लक (Closing Cr)",
                                opIsDr ? receiptOpening : receiptClosing, receiptGrand, topGap: 0f);
                        }
                        else if (_sideFilter == "payment")
                        {
                            ComposeSingleSide(col, "नावे / PAYMENT", FlattenGroups(day.Payments, _isDetailed),
                                "एकूण खर्च (Total Payments)", day.TotalPayments,
                                clIsDr ? "अखेरची शिल्लक (Closing Dr)" : "आरंभीची शिल्लक (Opening Cr)",
                                clIsDr ? paymentClosing : paymentOpening, paymentGrand, topGap: 0f);
                        }
                        else if (!_isPortrait)
                        {
                            ComposeLandscapeDay(col, day, receiptOpening, paymentOpening, receiptClosing, paymentClosing, receiptGrand, paymentGrand);
                        }
                        else
                        {
                            ComposeSingleSide(col, "१. जमा / RECEIPT", FlattenGroups(day.Receipts, _isDetailed),
                                "एकूण जमा (Total Receipts)", day.TotalReceipts,
                                opIsDr ? "आरंभीची शिल्लक (Opening Dr)" : "अखेरची शिल्लक (Closing Cr)",
                                opIsDr ? receiptOpening : receiptClosing, receiptGrand, topGap: 0f);
                            ComposeSingleSide(col, "२. नावे / PAYMENT", FlattenGroups(day.Payments, _isDetailed),
                                "एकूण खर्च (Total Payments)", day.TotalPayments,
                                clIsDr ? "अखेरची शिल्लक (Closing Dr)" : "आरंभीची शिल्लक (Opening Cr)",
                                clIsDr ? paymentClosing : paymentOpening, paymentGrand, topGap: 8f);
                        }

                        string clLabel = _isBank ? "अखेरची बँक शिल्लक" : "अखेरची रोख शिल्लक";
                        string bannerText = $"{clLabel} ₹ {CbsQuestPdfComponents.FmtAmt(day.ClosingBalance)} ({day.ClosingType})";

                        col.Item().ShowEntire().PaddingTop(6).Column(fc =>
                        {
                            fc.Item().Element(c => CbsQuestPdfComponents.ComposeClosingBanner(
                                c, bannerText, showTally: _sideFilter == "both", isTallied: diff < 0.01m, diffAmount: diff));
                            fc.Item().Element(c => CbsQuestPdfComponents.ComposeSignatureBlock(c, "3-tier"));
                        });
                    });

                    page.Footer().Element(c => CbsQuestPdfComponents.ComposeStandardFooter(c, footerLeft));
                });
            }
        }

        private void ComposeLandscapeDay(
            ColumnDescriptor col,
            CashBookPdfPageDto day,
            decimal receiptOpening,
            decimal paymentOpening,
            decimal receiptClosing,
            decimal paymentClosing,
            decimal receiptGrand,
            decimal paymentGrand)
        {
            var rRows = FlattenGroups(day.Receipts, _isDetailed);
            var pRows = FlattenGroups(day.Payments, _isDetailed);
            int maxRows = Math.Max(rRows.Count, pRows.Count);

            col.Item().Column(tCol =>
            {
                tCol.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(DefineLandscapeColumns);

                    table.Header(header =>
                    {
                        CbsQuestPdfComponents.StyledCell(header.Cell().ColumnSpan(4),
                            leftWidth: 0f, leftColor: CbsQuestPdfComponents.OuterBorderColor,
                            bottomWidth: 0.8f, bottomColor: CbsQuestPdfComponents.OuterBorderColor,
                            content: c => c.AlignCenter().Text("जमा / RECEIPT").Bold().FontSize(10.0f).FontColor(CbsQuestPdfComponents.ReceiptHeaderText),
                            bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 3f, padV: 3.5f);

                        CbsQuestPdfComponents.StyledCell(header.Cell().ColumnSpan(4),
                            leftWidth: CbsQuestPdfComponents.CenterDividerW, leftColor: CbsQuestPdfComponents.CenterDividerColor,
                            bottomWidth: 0.8f, bottomColor: CbsQuestPdfComponents.OuterBorderColor,
                            content: c => c.AlignCenter().Text("नावे / PAYMENT").Bold().FontSize(10.0f).FontColor(CbsQuestPdfComponents.PaymentHeaderText),
                            bg: CbsQuestPdfComponents.PaymentHeaderBg, padH: 3f, padV: 3.5f);

                        AddSideSubHeaders(header, isRightHalf: false);
                        AddSideSubHeaders(header, isRightHalf: true);
                    });

                    if (maxRows == 0)
                    {
                        CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(4),
                            leftWidth: 0f, leftColor: CbsQuestPdfComponents.OuterBorderColor,
                            bottomWidth: 0f, bottomColor: CbsQuestPdfComponents.DetailHairlineColor,
                            content: c => c.AlignCenter().Text("कोणतीही जमा नोंद नाही.").FontColor(CbsQuestPdfComponents.TextMuted),
                            padH: 4f, padV: 12f);

                        CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(4),
                            leftWidth: CbsQuestPdfComponents.CenterDividerW, leftColor: CbsQuestPdfComponents.CenterDividerColor,
                            bottomWidth: 0f, bottomColor: CbsQuestPdfComponents.DetailHairlineColor,
                            content: c => c.AlignCenter().Text("कोणतीही नावे नोंद नाही.").FontColor(CbsQuestPdfComponents.TextMuted),
                            padH: 4f, padV: 12f);
                    }
                    else
                    {
                        for (int i = 0; i < maxRows; i++)
                        {
                            AddSideRow(table, i < rRows.Count ? rRows[i] : null, isRightHalf: false);
                            AddSideRow(table, i < pRows.Count ? pRows[i] : null, isRightHalf: true);
                        }
                    }
                });

                tCol.Item().ShowEntire()
                    .BorderLeft(CbsQuestPdfComponents.OuterBorderW)
                    .BorderRight(CbsQuestPdfComponents.OuterBorderW)
                    .BorderBottom(CbsQuestPdfComponents.OuterBorderW)
                    .BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Table(totals =>
                    {
                        totals.ColumnsDefinition(DefineLandscapeColumns);

                        string rBalLabel = receiptOpening > 0 || paymentOpening == 0 ? "आरंभीची शिल्लक (Opening Dr)" : "अखेरची शिल्लक (Closing Cr)";
                        decimal rBalAmt = receiptOpening > 0 || paymentOpening == 0 ? receiptOpening : receiptClosing;
                        string pBalLabel = paymentClosing > 0 || receiptClosing == 0 ? "अखेरची शिल्लक (Closing Dr)" : "आरंभीची शिल्लक (Opening Cr)";
                        decimal pBalAmt = paymentClosing > 0 || receiptClosing == 0 ? paymentClosing : paymentOpening;

                        AddTotalCells(totals, "एकूण जमा (Total Receipts)", day.TotalReceipts, CbsQuestPdfComponents.TotalSubBg, false, 1.0f, 0.5f);
                        AddTotalCells(totals, "एकूण खर्च (Total Payments)", day.TotalPayments, CbsQuestPdfComponents.TotalSubBg, true, 1.0f, 0.5f);

                        AddTotalCells(totals, rBalLabel, rBalAmt, CbsQuestPdfComponents.TotalBalBg, false, 0f, 0.5f);
                        AddTotalCells(totals, pBalLabel, pBalAmt, CbsQuestPdfComponents.TotalBalBg, true, 0f, 0.5f);

                        AddTotalCells(totals, "सर्व एकूण (Grand Total)", receiptGrand, CbsQuestPdfComponents.TotalGrandBg, false, 1.0f, 0f);
                        AddTotalCells(totals, "सर्व एकूण (Grand Total)", paymentGrand, CbsQuestPdfComponents.TotalGrandBg, true, 1.0f, 0f);
                    });
            });
        }

        private void ComposeSingleSide(
            ColumnDescriptor col,
            string sideTitle,
            List<FlatRow> rows,
            string subLabel,
            decimal subAmt,
            string balLabel,
            decimal balAmt,
            decimal grandAmt,
            float topGap)
        {
            col.Item().PaddingTop(topGap).Column(pCol =>
            {
                pCol.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(DefineSingleColumns);

                    table.Header(header =>
                    {
                        bool isReceipt = sideTitle.Contains("जमा") || sideTitle.Contains("RECEIPT", StringComparison.OrdinalIgnoreCase);
                        CbsQuestPdfComponents.StyledCell(header.Cell().ColumnSpan(4),
                            leftWidth: 0f, leftColor: CbsQuestPdfComponents.OuterBorderColor,
                            bottomWidth: 0.8f, bottomColor: CbsQuestPdfComponents.OuterBorderColor,
                            content: c => c.AlignCenter().Text(sideTitle).Bold().FontSize(10.0f).FontColor(isReceipt ? CbsQuestPdfComponents.ReceiptHeaderText : CbsQuestPdfComponents.PaymentHeaderText),
                            bg: isReceipt ? CbsQuestPdfComponents.ReceiptHeaderBg : CbsQuestPdfComponents.PaymentHeaderBg, padH: 3f, padV: 3.5f);

                        AddSideSubHeaders(header, isRightHalf: false);
                    });

                    if (rows.Count == 0)
                    {
                        CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(4),
                            leftWidth: 0f, leftColor: CbsQuestPdfComponents.OuterBorderColor,
                            bottomWidth: 0f, bottomColor: CbsQuestPdfComponents.DetailHairlineColor,
                            content: c => c.AlignCenter().Text("कोणतीही नोंद नाही.").FontColor(CbsQuestPdfComponents.TextMuted),
                            padH: 4f, padV: 12f);
                    }
                    else
                    {
                        foreach (var r in rows) AddSideRow(table, r, isRightHalf: false);
                    }
                });

                pCol.Item().ShowEntire()
                    .BorderLeft(CbsQuestPdfComponents.OuterBorderW)
                    .BorderRight(CbsQuestPdfComponents.OuterBorderW)
                    .BorderBottom(CbsQuestPdfComponents.OuterBorderW)
                    .BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Table(totals =>
                    {
                        totals.ColumnsDefinition(DefineSingleColumns);
                        AddTotalCells(totals, subLabel, subAmt, CbsQuestPdfComponents.TotalSubBg, false, 1.0f, 0.5f);
                        AddTotalCells(totals, balLabel, balAmt, CbsQuestPdfComponents.TotalBalBg, false, 0f, 0.5f);
                        AddTotalCells(totals, "सर्व एकूण (Grand Total)", grandAmt, CbsQuestPdfComponents.TotalGrandBg, false, 1.0f, 0f);
                    });
            });
        }

        private void AddSideSubHeaders(TableCellDescriptor header, bool isRightHalf)
        {
            void HCell(int colIdx, Action<IContainer> content)
            {
                var (lw, lc) = LeftBorder(colIdx, isRightHalf);
                CbsQuestPdfComponents.StyledCell(header.Cell(),
                    leftWidth: lw, leftColor: lc,
                    bottomWidth: 1.0f, bottomColor: CbsQuestPdfComponents.OuterBorderColor,
                    content: content,
                    bg: CbsQuestPdfComponents.SubHeaderBg,
                    padH: 3f, padV: 2.8f);
            }

            HCell(0, c => c.AlignCenter().Text("ले.नं.").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
            HCell(1, c => c.AlignLeft().Text(_isDetailed ? "खाते नाव / तपशील" : "खातेवहीचे नाव (Ledger Name)").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
            HCell(2, c => c.AlignCenter().Text("व्हाउचर क्र.").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
            HCell(3, c => c.AlignRight().Text("रक्कम (₹)").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
        }

        private void AddSideRow(TableDescriptor table, FlatRow? maybeRow, bool isRightHalf)
        {
            if (!maybeRow.HasValue)
            {
                for (int i = 0; i < 4; i++)
                {
                    var (lw, lc) = LeftBorder(i, isRightHalf);
                    CbsQuestPdfComponents.StyledCell(table.Cell(),
                        leftWidth: lw, leftColor: lc,
                        bottomWidth: 0f, bottomColor: CbsQuestPdfComponents.DetailHairlineColor,
                        content: c => c.Text(string.Empty),
                        bg: null, padH: 3f, padV: 2f);
                }
                return;
            }

            var r = maybeRow.Value;
            if (r.IsGroup && r.Group != null)
            {
                var g = r.Group;
                string? bg = (!_isDetailed && r.GroupIndex % 2 == 0) ? null : CbsQuestPdfComponents.GroupBg;
                void GCell(int colIdx, Action<IContainer> content)
                {
                    var (lw, lc) = LeftBorder(colIdx, isRightHalf);
                    CbsQuestPdfComponents.StyledCell(table.Cell(),
                        leftWidth: lw, leftColor: lc,
                        bottomWidth: 0.6f, bottomColor: CbsQuestPdfComponents.GroupBottomBorderColor,
                        content: content,
                        topWidth: 0.85f, topColor: CbsQuestPdfComponents.GroupTopBorderColor,
                        bg: bg, padH: 3f, padV: 2.3f);
                }

                GCell(0, c => c.AlignCenter().Text(g.LedgerId.ToString())
                    .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextPrimary)));
                GCell(1, c => c.AlignLeft().Text(g.LedgerName ?? string.Empty).Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextPrimary));
                GCell(2, c => c.Text(string.Empty));
                GCell(3, c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(g.TotalAmount))
                    .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextPrimary)));
                return;
            }

            if (r.Entry != null)
            {
                var e = r.Entry;
                void ECell(int colIdx, Action<IContainer> content)
                {
                    var (lw, lc) = LeftBorder(colIdx, isRightHalf);
                    CbsQuestPdfComponents.StyledCell(table.Cell(),
                        leftWidth: lw, leftColor: lc,
                        bottomWidth: CbsQuestPdfComponents.DetailHairlineW, bottomColor: CbsQuestPdfComponents.DetailHairlineColor,
                        content: content,
                        bg: null, padH: 3f, padV: 2.0f);
                }

                ECell(0, c => c.Text(string.Empty));
                ECell(1, c => c.PaddingLeft(3).AlignLeft().Text(e.Details ?? string.Empty)
                    .Medium().FontSize(_subFontSize).LineHeight(1.15f).FontColor(CbsQuestPdfComponents.TextPrimary));
                ECell(2, c => c.AlignCenter().Text(CbsQuestPdfComponents.FormatShortVoucherNo(e.VoucherNo))
                    .Style(QuestPdfFontHelper.NumericStyle(_numSubFontSize).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted)));
                ECell(3, c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(e.Amount))
                    .Style(QuestPdfFontHelper.NumericStyle(_numSubFontSize).Medium().FontColor(CbsQuestPdfComponents.TextPrimary)));
            }
        }

        private void AddTotalCells(TableDescriptor table, string label, decimal amount, string bg, bool isRightHalf, float topW, float botW)
        {
            void TCell(IContainer cell, int colIdx, Action<IContainer> content)
            {
                var (lw, lc) = LeftBorder(colIdx, isRightHalf);
                CbsQuestPdfComponents.StyledCell(cell,
                    leftWidth: lw, leftColor: lc,
                    bottomWidth: botW, bottomColor: CbsQuestPdfComponents.TotalInnerBorderColor,
                    content: content,
                    topWidth: topW, topColor: CbsQuestPdfComponents.OuterBorderColor,
                    bg: bg, padH: 3f, padV: 2.6f);
            }

            TCell(table.Cell().ColumnSpan(3), 0, c => c.PaddingRight(5).AlignRight()
                .Text(label).Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextPrimary));
            TCell(table.Cell(), 3, c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(amount))
                .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextPrimary)));
        }
    }
}
