using System;
using System.Collections.Generic;
using System.Linq;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public sealed class DaybookSummaryPdfRequestDto
    {
        public string Format { get; set; } = "A4"; // "A4" | "Legal"
        public string Orientation { get; set; } = "landscape"; // "landscape" | "portrait"
        public string VoucherStatus { get; set; } = "approved"; // "approved" | "pending" | "all"
        public string SansthaName { get; set; } = "सहकारी पतसंस्था मर्यादित";
        public string AddressLine { get; set; } = string.Empty;
        public string RegistrationNo { get; set; } = "-";
        public string RegistrationDate { get; set; } = "-";
        public string BranchName { get; set; } = "मुख्य शाखा";
        public List<DaybookSummaryPdfPageDto> Pages { get; set; } = new();
    }

    public sealed class DaybookSummaryPdfPageDto
    {
        public string Date { get; set; } = string.Empty;
        public decimal OpeningBalance { get; set; }
        public decimal ClosingBalance { get; set; }
        public decimal TotalReceiptsCash { get; set; }
        public decimal TotalReceiptsTransfer { get; set; }
        public decimal TotalPaymentsCash { get; set; }
        public decimal TotalPaymentsTransfer { get; set; }
        public List<DaybookSummaryPdfGroupDto> Groups { get; set; } = new();
    }

    public sealed class DaybookSummaryPdfGroupDto
    {
        public int GroupId { get; set; }
        public string GroupName { get; set; } = string.Empty;
        public List<DaybookSummaryPdfLedgerDto> Ledgers { get; set; } = new();
    }

    public sealed class DaybookSummaryPdfLedgerDto
    {
        public int LedgerId { get; set; }
        public string LedgerName { get; set; } = string.Empty;
        public decimal ReceiptCash { get; set; }
        public decimal ReceiptTransfer { get; set; }
        public decimal ReceiptTotal { get; set; }
        public decimal PaymentCash { get; set; }
        public decimal PaymentTransfer { get; set; }
        public decimal PaymentTotal { get; set; }
    }

    /// <summary>
    /// Executive QuestPDF vector document for रोजकीर्द सारांश (Daybook Summary).
    /// 8-column unified table grouped by Account Group with subtotals, solid BorderLeft dividers,
    /// attached 3-row Grand Totals, and live Tally status strip.
    /// </summary>
    public sealed class DaybookSummaryQuestPdfDocument : IDocument
    {
        private readonly DaybookSummaryPdfRequestDto _req;
        private readonly string _format;
        private readonly bool _isPortrait;
        private readonly string _status;
        private readonly float _baseFontSize;
        private readonly float _subFontSize;
        private readonly float _numBaseFontSize;
        private readonly float _numSubFontSize;

        public DaybookSummaryQuestPdfDocument(DaybookSummaryPdfRequestDto req)
        {
            QuestPdfFontHelper.EnsureInitialized();
            _req = req;
            _format = string.Equals(req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase) ? "Legal" : "A4";
            _isPortrait = string.Equals(req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
            _status = (req.VoucherStatus ?? "approved").Trim().ToLowerInvariant();

            bool isA4Landscape = !_isPortrait && _format == "A4";
            _baseFontSize = isA4Landscape ? 8.9f : (_isPortrait ? 7.9f : 9.6f);
            _subFontSize = isA4Landscape ? 8.4f : (_isPortrait ? 7.5f : 9.0f);
            _numBaseFontSize = isA4Landscape ? 8.4f : (_isPortrait ? 7.3f : 9.0f);
            _numSubFontSize = isA4Landscape ? 8.1f : (_isPortrait ? 7.0f : 8.7f);
        }

        public DocumentMetadata GetMetadata() => new()
        {
            Title = "रोजकीर्द सारांश (Daybook Summary)",
            Author = _req.SansthaName
        };

        private void DefineColumns(TableColumnsDefinitionDescriptor columns)
        {
            if (_isPortrait)
            {
                columns.RelativeColumn(5.0f);  // ले.नं.
                columns.RelativeColumn(29.0f); // खातेवहीचे नाव
                columns.RelativeColumn(10.8f); // जमा रोख
                columns.RelativeColumn(10.8f); // जमा वर्ग
                columns.RelativeColumn(11.4f); // जमा एकूण
                columns.RelativeColumn(10.8f); // नावे रोख
                columns.RelativeColumn(10.8f); // नावे वर्ग
                columns.RelativeColumn(11.4f); // नावे एकूण
            }
            else
            {
                columns.RelativeColumn(4.5f);  // ले.नं.
                columns.RelativeColumn(31.5f); // खातेवहीचे नाव
                columns.RelativeColumn(10.5f); // जमा रोख
                columns.RelativeColumn(10.5f); // जमा वर्ग
                columns.RelativeColumn(11.0f); // जमा एकूण
                columns.RelativeColumn(10.5f); // नावे रोख
                columns.RelativeColumn(10.5f); // नावे वर्ग
                columns.RelativeColumn(11.0f); // नावे एकूण
            }
        }

        private static (float Width, string Color) LeftBorder(int colIdx)
        {
            if (colIdx == 0) return (0f, CbsQuestPdfComponents.OuterBorderColor);
            if (colIdx == 5) return (CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor);
            return (CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor);
        }

        public void Compose(IDocumentContainer container)
        {
            PageSize baseSize = _format == "Legal" ? PageSizes.Legal : PageSizes.A4;
            PageSize pageSize = _isPortrait ? baseSize.Portrait() : baseSize.Landscape();

            string statusLabel = _status switch
            {
                "pending" => "कच्चा सारांश (Draft)",
                "all" => "एकत्रित सारांश (Combined)",
                _ => "रोजकीर्द सारांश (Daybook Summary)"
            };
            string title = _status switch
            {
                "pending" => "कच्चा रोजकीर्द सारांश (DRAFT SUMMARY)",
                "all" => "एकत्रित रोजकीर्द सारांश (COMBINED SUMMARY)",
                _ => "रोजकीर्द सारांश (DAYBOOK SUMMARY)"
            };
            string? draftWarning = _status == "pending"
                ? "कच्चा रोजकीर्द सारांश / व्हाउचर पासिंग पूर्व मसुदा (DRAFT PRE-POSTING SUMMARY)"
                : null;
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
                            "प्रकार",
                            "ग्रुप सारांश",
                            "दिनांक",
                            CbsQuestPdfComponents.FmtDate(day.Date),
                            draftWarning));

                        ComposeDayTable(col, day);

                        decimal grandReceipt = day.OpeningBalance + day.TotalReceiptsCash + day.TotalReceiptsTransfer;
                        decimal grandPayment = day.ClosingBalance + day.TotalPaymentsCash + day.TotalPaymentsTransfer;
                        decimal diff = Math.Abs(grandReceipt - grandPayment);
                        string bannerText = _status == "pending"
                            ? $"अपेक्षित अखेर रोख शिल्लक ₹ {CbsQuestPdfComponents.FmtAmt(day.ClosingBalance)} (कॅशियर / मुख्य रोकडपाल यांचेकडे अपेक्षित)"
                            : $"अखेरची रोख शिल्लक ₹ {CbsQuestPdfComponents.FmtAmt(day.ClosingBalance)} (सचिव / सेल्समन / कॅशियर यांचेकडे आहे)";

                        col.Item().ShowEntire().PaddingTop(6).Column(fc =>
                        {
                            fc.Item().Element(c => CbsQuestPdfComponents.ComposeClosingBanner(c, bannerText, showTally: true, isTallied: diff < 0.01m, diffAmount: diff));
                            fc.Item().Element(c => CbsQuestPdfComponents.ComposeSignatureBlock(c, "3-tier"));
                        });
                    });

                    page.Footer().Element(c => CbsQuestPdfComponents.ComposeStandardFooter(c, footerLeft));
                });
            }
        }

        private void ComposeDayTable(ColumnDescriptor col, DaybookSummaryPdfPageDto day)
        {
            col.Item().Column(tCol =>
            {
                tCol.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(DefineColumns);

                    table.Header(header =>
                    {
                        CbsQuestPdfComponents.StyledCell(header.Cell().ColumnSpan(2),
                            leftWidth: 0f, leftColor: CbsQuestPdfComponents.OuterBorderColor,
                            bottomWidth: 0.8f, bottomColor: CbsQuestPdfComponents.OuterBorderColor,
                            content: c => c.AlignCenter().Text("खातेवही तपशील").Bold().FontSize(9.5f).FontColor(CbsQuestPdfComponents.TextDark),
                            bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 3f, padV: 3.5f);

                        CbsQuestPdfComponents.StyledCell(header.Cell().ColumnSpan(3),
                            leftWidth: CbsQuestPdfComponents.CenterDividerW, leftColor: CbsQuestPdfComponents.CenterDividerColor,
                            bottomWidth: 0.8f, bottomColor: CbsQuestPdfComponents.OuterBorderColor,
                            content: c => c.AlignCenter().Text("जमा / RECEIPT").Bold().FontSize(9.5f).FontColor(CbsQuestPdfComponents.ReceiptHeaderText),
                            bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 3f, padV: 3.5f);

                        CbsQuestPdfComponents.StyledCell(header.Cell().ColumnSpan(3),
                            leftWidth: CbsQuestPdfComponents.CenterDividerW, leftColor: CbsQuestPdfComponents.CenterDividerColor,
                            bottomWidth: 0.8f, bottomColor: CbsQuestPdfComponents.OuterBorderColor,
                            content: c => c.AlignCenter().Text("नावे / PAYMENT").Bold().FontSize(9.5f).FontColor(CbsQuestPdfComponents.PaymentHeaderText),
                            bg: CbsQuestPdfComponents.PaymentHeaderBg, padH: 3f, padV: 3.5f);

                        void HCell(int colIdx, Action<IContainer> content)
                        {
                            var (lw, lc) = LeftBorder(colIdx);
                            CbsQuestPdfComponents.StyledCell(
                                header.Cell(),
                                leftWidth: lw, leftColor: lc,
                                bottomWidth: 1.0f, bottomColor: CbsQuestPdfComponents.OuterBorderColor,
                                content: content,
                                bg: CbsQuestPdfComponents.SubHeaderBg,
                                padH: 3f, padV: 2.8f);
                        }

                        HCell(0, c => c.AlignCenter().Text("ले.नं.").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
                        HCell(1, c => c.AlignLeft().Text("खातेवहीचे नाव (Particulars)").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
                        HCell(2, c => c.AlignRight().Text("रोख (₹)").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
                        HCell(3, c => c.AlignRight().Text("वर्ग (₹)").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
                        HCell(4, c => c.AlignRight().Text("एकूण (₹)").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
                        HCell(5, c => c.AlignRight().Text("रोख (₹)").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
                        HCell(6, c => c.AlignRight().Text("वर्ग (₹)").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
                        HCell(7, c => c.AlignRight().Text("एकूण (₹)").Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
                    });

                    if (day.Groups == null || day.Groups.Count == 0)
                    {
                        CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(8),
                            leftWidth: 0f, leftColor: CbsQuestPdfComponents.OuterBorderColor,
                            bottomWidth: 0f, bottomColor: CbsQuestPdfComponents.DetailHairlineColor,
                            content: c => c.AlignCenter().Text("निवडलेल्या तारखेसाठी कोणताही व्यवहार आढळला नाही.").FontColor(CbsQuestPdfComponents.TextMuted),
                            padH: 6f, padV: 14f);
                    }
                    else
                    {
                        foreach (var g in day.Groups)
                        {
                            var ledgers = g.Ledgers ?? new List<DaybookSummaryPdfLedgerDto>();
                            decimal gRC = ledgers.Sum(l => l.ReceiptCash);
                            decimal gRT = ledgers.Sum(l => l.ReceiptTransfer);
                            decimal gRTot = ledgers.Sum(l => l.ReceiptTotal > 0 ? l.ReceiptTotal : l.ReceiptCash + l.ReceiptTransfer);
                            decimal gPC = ledgers.Sum(l => l.PaymentCash);
                            decimal gPT = ledgers.Sum(l => l.PaymentTransfer);
                            decimal gPTot = ledgers.Sum(l => l.PaymentTotal > 0 ? l.PaymentTotal : l.PaymentCash + l.PaymentTransfer);

                            // Group Header Row with subtotals
                            void GCell(IContainer cell, int colIdx, Action<IContainer> content)
                            {
                                var (lw, lc) = LeftBorder(colIdx);
                                CbsQuestPdfComponents.StyledCell(cell,
                                    leftWidth: lw, leftColor: lc,
                                    bottomWidth: 0.6f, bottomColor: CbsQuestPdfComponents.GroupBottomBorderColor,
                                    content: content,
                                    topWidth: 0.85f, topColor: CbsQuestPdfComponents.GroupTopBorderColor,
                                    bg: CbsQuestPdfComponents.GroupBg,
                                    padH: 3f, padV: 2.4f);
                            }

                            GCell(table.Cell().ColumnSpan(2), 0, c => c.AlignLeft().Text(g.GroupName ?? string.Empty).Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextDark));
                            void AmtCell(int idx, decimal amt, bool bold = true)
                            {
                                string txt = amt > 0 ? CbsQuestPdfComponents.FmtAmt(amt) : "-";
                                string color = amt > 0 ? CbsQuestPdfComponents.TextPrimary : CbsQuestPdfComponents.TextDash;
                                GCell(table.Cell(), idx, c => c.AlignRight().Text(txt)
                                    .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Weight(bold ? FontWeight.Bold : FontWeight.Medium).FontColor(color)));
                            }
                            AmtCell(2, gRC);
                            AmtCell(3, gRT);
                            AmtCell(4, gRTot);
                            AmtCell(5, gPC);
                            AmtCell(6, gPT);
                            AmtCell(7, gPTot);

                            foreach (var l in ledgers)
                            {
                                decimal rTot = l.ReceiptTotal > 0 ? l.ReceiptTotal : l.ReceiptCash + l.ReceiptTransfer;
                                decimal pTot = l.PaymentTotal > 0 ? l.PaymentTotal : l.PaymentCash + l.PaymentTransfer;

                                void LCell(int colIdx, Action<IContainer> content)
                                {
                                    var (lw, lc) = LeftBorder(colIdx);
                                    CbsQuestPdfComponents.StyledCell(table.Cell(),
                                        leftWidth: lw, leftColor: lc,
                                        bottomWidth: CbsQuestPdfComponents.DetailHairlineW, bottomColor: CbsQuestPdfComponents.DetailHairlineColor,
                                        content: content,
                                        bg: null,
                                        padH: 3f, padV: 2.1f);
                                }

                                LCell(0, c => c.AlignCenter().Text(l.LedgerId > 0 ? l.LedgerId.ToString() : "-")
                                    .Style(QuestPdfFontHelper.NumericStyle(_numSubFontSize).Medium().FontColor(CbsQuestPdfComponents.TextMuted)));
                                LCell(1, c => c.PaddingLeft(3).AlignLeft().Text(l.LedgerName ?? string.Empty)
                                    .Medium().FontSize(_subFontSize).FontColor(CbsQuestPdfComponents.TextPrimary));

                                void LAmt(int idx, decimal amt, bool isTotal = false)
                                {
                                    string txt = amt > 0 ? CbsQuestPdfComponents.FmtAmt(amt) : "-";
                                    string color = amt > 0 ? CbsQuestPdfComponents.TextPrimary : CbsQuestPdfComponents.TextDash;
                                    var style = QuestPdfFontHelper.NumericStyle(_numSubFontSize).FontColor(color);
                                    style = isTotal && amt > 0 ? style.SemiBold() : style.Medium();
                                    LCell(idx, c => c.AlignRight().Text(txt).Style(style));
                                }

                                LAmt(2, l.ReceiptCash);
                                LAmt(3, l.ReceiptTransfer);
                                LAmt(4, rTot, isTotal: true);
                                LAmt(5, l.PaymentCash);
                                LAmt(6, l.PaymentTransfer);
                                LAmt(7, pTot, isTotal: true);
                            }
                        }
                    }
                });

                // Attached 3-row Grand Totals
                tCol.Item().ShowEntire()
                    .BorderLeft(CbsQuestPdfComponents.OuterBorderW)
                    .BorderRight(CbsQuestPdfComponents.OuterBorderW)
                    .BorderBottom(CbsQuestPdfComponents.OuterBorderW)
                    .BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Table(totals =>
                    {
                        totals.ColumnsDefinition(DefineColumns);

                        void AddTRow(string label, decimal rc, decimal? rt, decimal rtot, decimal pc, decimal? pt, decimal ptot, string bg, float topW, float botW)
                        {
                            void TCell(IContainer cell, int idx, Action<IContainer> content)
                            {
                                var (lw, lc) = LeftBorder(idx);
                                CbsQuestPdfComponents.StyledCell(cell,
                                    leftWidth: lw, leftColor: lc,
                                    bottomWidth: botW, bottomColor: CbsQuestPdfComponents.TotalInnerBorderColor,
                                    content: content,
                                    topWidth: topW, topColor: CbsQuestPdfComponents.OuterBorderColor,
                                    bg: bg, padH: 3f, padV: 2.6f);
                            }

                            TCell(totals.Cell().ColumnSpan(2), 0, c => c.PaddingRight(5).AlignRight()
                                .Text(label).Bold().FontSize(_baseFontSize).FontColor(CbsQuestPdfComponents.TextPrimary));
                            TCell(totals.Cell(), 2, c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(rc))
                                .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextPrimary)));
                            TCell(totals.Cell(), 3, c =>
                            {
                                if (rt.HasValue)
                                    c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(rt.Value)).Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextPrimary));
                                else
                                    c.AlignCenter().Text("-").Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextDash));
                            });
                            TCell(totals.Cell(), 4, c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(rtot))
                                .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextPrimary)));
                            TCell(totals.Cell(), 5, c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(pc))
                                .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextPrimary)));
                            TCell(totals.Cell(), 6, c =>
                            {
                                if (pt.HasValue)
                                    c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(pt.Value)).Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextPrimary));
                                else
                                    c.AlignCenter().Text("-").Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextDash));
                            });
                            TCell(totals.Cell(), 7, c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(ptot))
                                .Style(QuestPdfFontHelper.NumericStyle(_numBaseFontSize).Bold().FontColor(CbsQuestPdfComponents.TextPrimary)));
                        }

                        AddTRow("एकूण व्यवहार (Total)",
                            day.TotalReceiptsCash, day.TotalReceiptsTransfer, day.TotalReceiptsCash + day.TotalReceiptsTransfer,
                            day.TotalPaymentsCash, day.TotalPaymentsTransfer, day.TotalPaymentsCash + day.TotalPaymentsTransfer,
                            CbsQuestPdfComponents.TotalSubBg, 1.0f, 0.5f);

                        AddTRow("आरंभीची / अखेरची रोख शिल्लक",
                            day.OpeningBalance, null, day.OpeningBalance,
                            day.ClosingBalance, null, day.ClosingBalance,
                            CbsQuestPdfComponents.TotalBalBg, 0f, 0.5f);

                        AddTRow("सर्व एकूण (Grand Total)",
                            day.TotalReceiptsCash + day.OpeningBalance, day.TotalReceiptsTransfer, day.TotalReceiptsCash + day.TotalReceiptsTransfer + day.OpeningBalance,
                            day.TotalPaymentsCash + day.ClosingBalance, day.TotalPaymentsTransfer, day.TotalPaymentsCash + day.TotalPaymentsTransfer + day.ClosingBalance,
                            CbsQuestPdfComponents.TotalGrandBg, 1.0f, 0f);
                    });
            });
        }
    }
}
