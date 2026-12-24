using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class VoucherBatchLinePdfDto
    {
        public string? LedgerName { get; set; }
        public string? DrCr { get; set; } // "Dr" | "Cr"
        public decimal Amount { get; set; }
    }

    public class VoucherBatchItemPdfDto
    {
        public string? VoucherDate { get; set; }
        public string? VoucherNo { get; set; }
        public string? VoucherType { get; set; } // "Receipt" | "Payment" | "Journal" | "Contra"
        public string? VoucherTypeLabel { get; set; }
        public string? BranchName { get; set; }
        public string? PartySummary { get; set; }
        public string? Narration { get; set; }
        public decimal TotalDr { get; set; }
        public decimal TotalCr { get; set; }
        public List<VoucherBatchLinePdfDto> Lines { get; set; } = new();
    }

    public class VoucherBatchPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? StartDate { get; set; }
        public string? EndDate { get; set; }
        public string? VoucherTypeFilter { get; set; } = "All";
        public string ViewMode { get; set; } = "report-table"; // "report-table" | "voucher-slips"
        public string SignatureMode { get; set; } = "voucher-3-tier"; // "voucher-3-tier" | "4-tier" | "3-tier"
        public bool IsMarathiDigits { get; set; }
        public string? PreparedBy { get; set; }
        public List<VoucherBatchItemPdfDto> Vouchers { get; set; } = new();
        public decimal TotalDr { get; set; }
        public decimal TotalCr { get; set; }
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";
    }

    /// <summary>
    /// Executive QuestPDF document for व्हाउचर नोंदवही व बॅच प्रिंट (Voucher Batch Print).
    /// Supports both "report-table" (Voucher Register) and "voucher-slips" (2-per-page official banking slips)
    /// using soft printer-friendly pastel shades and BorderLeft inside QuestPDF Layers.
    /// </summary>
    public class VoucherBatchQuestPdfDocument : IDocument
    {
        private readonly VoucherBatchPdfRequestDto _req;

        public VoucherBatchQuestPdfDocument(VoucherBatchPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private string Dig(string? s)
        {
            string clean = QuestPdfFontHelper.SanitizePdfText(s);
            return _req.IsMarathiDigits ? CbsQuestPdfComponents.ToMarathiDigits(clean) : clean;
        }

        private string Amt(decimal v) =>
            CbsQuestPdfComponents.FmtAmt(v, _req.IsMarathiDigits, allowNegative: false);

        private string FmtDate(string? d)
        {
            string f = CbsQuestPdfComponents.FmtDate(d);
            return _req.IsMarathiDigits ? CbsQuestPdfComponents.ToMarathiDigits(f) : f;
        }

        private static (string Bg, string Text) TypeColors(string? vType)
        {
            string t = (vType ?? string.Empty).Trim();
            if (t.Equals("Receipt", StringComparison.OrdinalIgnoreCase))
                return (CbsQuestPdfComponents.ReceiptHeaderBg, CbsQuestPdfComponents.ReceiptHeaderText);
            if (t.Equals("Payment", StringComparison.OrdinalIgnoreCase))
                return (CbsQuestPdfComponents.PaymentHeaderBg, CbsQuestPdfComponents.PaymentHeaderText);
            return (CbsQuestPdfComponents.SuperHeaderBg, CbsQuestPdfComponents.TextDark);
        }

        public void Compose(IDocumentContainer container)
        {
            bool isSlips = string.Equals(_req.ViewMode?.Trim(), "voucher-slips", StringComparison.OrdinalIgnoreCase);
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            if (isSlips)
            {
                ComposeSlipsDocument(container, pageSize);
            }
            else
            {
                ComposeRegisterDocument(container, pageSize, isPortrait);
            }
        }

        private void ComposeRegisterDocument(IDocumentContainer container, PageSize pageSize, bool isPortrait)
        {
            float marginH = isPortrait ? 16f : 18f;
            float headerFont = isPortrait ? 8.7f : 9.2f;
            float bodyFont = isPortrait ? 8.5f : 9.0f;
            float numFont = isPortrait ? 8.2f : 8.6f;

            string periodText = $"{FmtDate(_req.StartDate)} ते {FmtDate(_req.EndDate)}";
            string typeLabel = string.IsNullOrWhiteSpace(_req.VoucherTypeFilter) || _req.VoucherTypeFilter.Equals("All", StringComparison.OrdinalIgnoreCase)
                ? "सर्व प्रकार (All)"
                : _req.VoucherTypeFilter.Trim();

            bool isTallied = Math.Abs(_req.TotalDr - _req.TotalCr) < 0.01m;
            decimal diff = Math.Abs(_req.TotalDr - _req.TotalCr);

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
                        QuestPdfFontHelper.SanitizePdfText(_req.AddressLine),
                        Dig(_req.RegNo ?? "-"),
                        Dig(_req.RegDate ?? "-"),
                        CbsQuestPdfComponents.CleanMeta(_req.BranchName),
                        "व्हाउचर नोंदवही व बॅच प्रिंट (VOUCHER REGISTER)",
                        "प्रकार",
                        typeLabel,
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            cols.RelativeColumn(0.55f); // अ.क्र.
                            cols.RelativeColumn(1.05f); // दिनांक
                            cols.RelativeColumn(1.5f);  // व्हाउचर क्र.
                            cols.RelativeColumn(1.0f);  // प्रकार
                            cols.RelativeColumn(3.6f);  // खातेदार, लेजर व तपशील
                            cols.RelativeColumn(1.15f); // नावे
                            cols.RelativeColumn(1.15f); // जमा
                        });

                        table.Header(h =>
                        {
                            void HCell(float lw, string txt, bool right = false, bool center = false)
                            {
                                CbsQuestPdfComponents.StyledCell(
                                    h.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, 1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => (right ? c.AlignRight() : (center ? c.AlignCenter() : c.AlignLeft())).Text(txt).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark),
                                    bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 3.0f, padV: 3.0f
                                );
                            }

                            HCell(0f, "अ.क्र.", center: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "दिनांक", center: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "व्हाउचर क्र.", center: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "प्रकार", center: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "खातेदार, लेजर व तपशील (Particulars)");
                            HCell(CbsQuestPdfComponents.ColDividerW, "नावे (Dr ₹)", right: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "जमा (Cr ₹)", right: true);
                        });

                        for (int i = 0; i < _req.Vouchers.Count; i++)
                        {
                            var v = _req.Vouchers[i];
                            string? bg = i % 2 == 1 ? CbsQuestPdfComponents.TotalSubBg : null;
                            var (typeBg, typeFg) = TypeColors(v.VoucherType);
                            string srNo = Dig((i + 1).ToString());

                            CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Text(srNo).Style(QuestPdfFontHelper.NumericStyle(numFont)),
                                bg: bg, padH: 2.2f, padV: 2.4f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Text(FmtDate(v.VoucherDate)).Style(QuestPdfFontHelper.NumericStyle(numFont)),
                                bg: bg, padH: 2.5f, padV: 2.4f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Text(Dig(v.VoucherNo ?? "-")).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                                bg: bg, padH: 2.5f, padV: 2.4f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Background(typeBg).PaddingHorizontal(3f).PaddingVertical(1f)
                                    .Text(CbsQuestPdfComponents.CleanMeta(v.VoucherTypeLabel ?? v.VoucherType))
                                    .Bold().FontSize(bodyFont - 0.6f).FontColor(typeFg),
                                bg: bg, padH: 2.2f, padV: 2.4f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.Column(dc =>
                                {
                                    if (!string.IsNullOrWhiteSpace(v.PartySummary))
                                    {
                                        dc.Item().Text(Dig(v.PartySummary)).Bold().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark);
                                    }
                                    if (v.Lines != null && v.Lines.Count > 0)
                                    {
                                        foreach (var ln in v.Lines)
                                        {
                                            string drCr = string.Equals(ln.DrCr, "Cr", StringComparison.OrdinalIgnoreCase) ? "Cr" : "Dr";
                                            dc.Item().Text($"• {Dig(ln.LedgerName)} ({drCr}: ₹ {Amt(ln.Amount)})")
                                                .Medium().FontSize(bodyFont - 0.5f).FontColor(CbsQuestPdfComponents.TextMuted);
                                        }
                                    }
                                    if (!string.IsNullOrWhiteSpace(v.Narration))
                                    {
                                        dc.Item().Text(Dig(v.Narration)).Medium().FontSize(bodyFont - 0.4f).FontColor(CbsQuestPdfComponents.TextPrimary);
                                    }
                                }),
                                bg: bg, padH: 3.5f, padV: 2.4f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignRight().Text(v.TotalDr > 0.004m ? Amt(v.TotalDr) : "-")
                                    .Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(v.TotalDr > 0.004m ? "#991B1B" : CbsQuestPdfComponents.TextDash)),
                                bg: bg, padH: 3.2f, padV: 2.4f);

                            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignRight().Text(v.TotalCr > 0.004m ? Amt(v.TotalCr) : "-")
                                    .Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(v.TotalCr > 0.004m ? "#166534" : CbsQuestPdfComponents.TextDash)),
                                bg: bg, padH: 3.2f, padV: 2.4f);
                        }

                        // Grand Total Row
                        CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(5), 0f, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text("एकूण व्यवहार बेरीज (Grand Total) :").Bold().FontSize(bodyFont + 0.2f).FontColor(CbsQuestPdfComponents.TextDark),
                            topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4.5f, padV: 3.2f);

                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text(Amt(_req.TotalDr)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3.2f, padV: 3.2f);

                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text(Amt(_req.TotalCr)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3.2f, padV: 3.2f);
                    });

                    col.Item().PaddingTop(8).Element(b =>
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            b,
                            $"एकूण व्हाउचर : {Dig(_req.Vouchers.Count.ToString())}   |   एकूण नावे : ₹ {Amt(_req.TotalDr)}   |   एकूण जमा : ₹ {Amt(_req.TotalCr)}",
                            showTally: true,
                            isTallied: isTallied,
                            diffAmount: diff
                        ));

                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, _req.SignatureMode));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"व्हाउचर नोंदवही | {periodText} | तयार करणार: {CbsQuestPdfComponents.CleanMeta(_req.PreparedBy)}"));
            });
        }

        private void ComposeSlipsDocument(IDocumentContainer container, PageSize pageSize)
        {
            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(20f);
                page.MarginVertical(16f);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(8.4f).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Content().Column(col =>
                {
                    for (int i = 0; i < _req.Vouchers.Count; i += 2)
                    {
                        if (i > 0) col.Item().PageBreak();

                        col.Item().Element(c => ComposeSingleSlip(c, _req.Vouchers[i]));

                        if (i + 1 < _req.Vouchers.Count)
                        {
                            // Clean dashed-style cut divider between the 2 slips on a page
                            col.Item().PaddingVertical(14f).AlignCenter()
                                .Text("----------------------------------------------------------------------------------------------------------------")
                                .FontSize(7.5f).FontColor("#94A3B8");

                            col.Item().Element(c => ComposeSingleSlip(c, _req.Vouchers[i + 1]));
                        }
                    }
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"व्हाउचर स्लिप बॅच (२ स्लिप / पान) | एकूण व्हाउचर: {Dig(_req.Vouchers.Count.ToString())}"));
            });
        }

        private void ComposeSingleSlip(IContainer container, VoucherBatchItemPdfDto v)
        {
            var (typeBg, typeFg) = TypeColors(v.VoucherType);
            string[] sigs = _req.SignatureMode == "4-tier"
                ? new[] { "तयार करणार", "तपासणार / लेखापाल", "मंजूर करणार / व्यवस्थापक", "पैसे घेणाऱ्याची सही" }
                : new[] { "तयार करणार (Prepared By)", "तपासणार / व्यवस्थापक (Checked By)", "मंजूर करणार / अध्यक्ष (Approved By)" };

            container.Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Column(col =>
            {
                // Society Header + Soft Pastel Type Ribbon
                col.Item().Background(typeBg).BorderBottom(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .PaddingHorizontal(10f).PaddingVertical(6f).Row(r =>
                    {
                        r.RelativeItem().Column(sc =>
                        {
                            sc.Item().Text(CbsQuestPdfComponents.CleanMeta(_req.SansthaName))
                                .Bold().FontSize(11.5f).FontColor(CbsQuestPdfComponents.TextDark);
                            string addr = QuestPdfFontHelper.SanitizePdfText(_req.AddressLine);
                            if (!string.IsNullOrWhiteSpace(addr))
                            {
                                sc.Item().Text(addr).Medium().FontSize(7.8f).FontColor(CbsQuestPdfComponents.TextMuted);
                            }
                        });
                        r.ConstantItem(150).AlignRight().AlignMiddle().Column(tc =>
                        {
                            tc.Item().AlignRight().Text(CbsQuestPdfComponents.CleanMeta(v.VoucherTypeLabel ?? v.VoucherType))
                                .Bold().FontSize(10.0f).FontColor(typeFg);
                            tc.Item().AlignRight().Text($"शाखा : {CbsQuestPdfComponents.CleanMeta(v.BranchName ?? _req.BranchName)}")
                                .SemiBold().FontSize(7.8f).FontColor(CbsQuestPdfComponents.TextDark);
                        });
                    });

                // Voucher No / Date / Party Metadata Row
                col.Item().BorderBottom(0.6f).BorderColor(CbsQuestPdfComponents.DetailHairlineColor)
                    .PaddingHorizontal(10f).PaddingVertical(4.5f).Column(mc =>
                    {
                        mc.Item().Row(mr =>
                        {
                            mr.RelativeItem().Text(t =>
                            {
                                t.Span("व्हाउचर क्र. : ").SemiBold().FontSize(8.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                                t.Span(Dig(v.VoucherNo ?? "-")).Style(QuestPdfFontHelper.NumericStyle(8.8f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                            });
                            mr.ConstantItem(140).AlignRight().Text(t =>
                            {
                                t.Span("दिनांक : ").SemiBold().FontSize(8.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                                t.Span(FmtDate(v.VoucherDate)).Style(QuestPdfFontHelper.NumericStyle(8.8f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                            });
                        });
                        if (!string.IsNullOrWhiteSpace(v.PartySummary))
                        {
                            mc.Item().PaddingTop(2f).Text(t =>
                            {
                                t.Span("खातेदार / पार्टी : ").SemiBold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextMuted);
                                t.Span(Dig(v.PartySummary)).Bold().FontSize(8.5f).FontColor(CbsQuestPdfComponents.TextDark);
                            });
                        }
                    });

                // Ledger Lines 3-column Table
                col.Item().PaddingHorizontal(10f).PaddingTop(6f)
                    .Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
                    {
                        t.ColumnsDefinition(c =>
                        {
                            c.RelativeColumn(4.8f);
                            c.RelativeColumn(1.5f);
                            c.RelativeColumn(1.5f);
                        });

                        t.Header(h =>
                        {
                            CbsQuestPdfComponents.StyledCell(h.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, 0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignLeft().Text("खाते तपशील (Account Head)").Bold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextDark),
                                bg: CbsQuestPdfComponents.SubHeaderBg, padH: 4f, padV: 2.5f);
                            CbsQuestPdfComponents.StyledCell(h.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignRight().Text("नावे (Dr ₹)").Bold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextDark),
                                bg: CbsQuestPdfComponents.SubHeaderBg, padH: 4f, padV: 2.5f);
                            CbsQuestPdfComponents.StyledCell(h.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignRight().Text("जमा (Cr ₹)").Bold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextDark),
                                bg: CbsQuestPdfComponents.SubHeaderBg, padH: 4f, padV: 2.5f);
                        });

                        if (v.Lines != null && v.Lines.Count > 0)
                        {
                            foreach (var ln in v.Lines)
                            {
                                bool isCr = string.Equals(ln.DrCr, "Cr", StringComparison.OrdinalIgnoreCase);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor,
                                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignLeft().Text(Dig(ln.LedgerName ?? "-")).Medium().FontSize(8.2f), bg: null, padH: 4f, padV: 2.2f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(!isCr && ln.Amount > 0.004m ? Amt(ln.Amount) : "-")
                                        .Style(QuestPdfFontHelper.NumericStyle(8.0f).FontColor(!isCr ? "#991B1B" : CbsQuestPdfComponents.TextDash)), bg: null, padH: 4f, padV: 2.2f);
                                CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignRight().Text(isCr && ln.Amount > 0.004m ? Amt(ln.Amount) : "-")
                                        .Style(QuestPdfFontHelper.NumericStyle(8.0f).FontColor(isCr ? "#166534" : CbsQuestPdfComponents.TextDash)), bg: null, padH: 4f, padV: 2.2f);
                            }
                        }

                        // Slip Total Row
                        CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text("एकूण रक्कम (Total) :").Bold().FontSize(8.3f).FontColor(CbsQuestPdfComponents.TextDark),
                            topWidth: 0.9f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4f, padV: 2.6f);
                        CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text(Amt(v.TotalDr)).Style(QuestPdfFontHelper.NumericStyle(8.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 0.9f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4f, padV: 2.6f);
                        CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text(Amt(v.TotalCr)).Style(QuestPdfFontHelper.NumericStyle(8.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 0.9f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4f, padV: 2.6f);
                    });

                // Narration Strip
                col.Item().PaddingHorizontal(10f).PaddingTop(5f).Text(t =>
                {
                    t.Span("तपशील (Narration) : ").SemiBold().FontSize(8.0f).FontColor(CbsQuestPdfComponents.TextMuted);
                    t.Span(Dig(string.IsNullOrWhiteSpace(v.Narration) ? "-" : v.Narration)).Medium().FontSize(8.1f).FontColor(CbsQuestPdfComponents.TextPrimary);
                });

                // Compact Slip Signatures
                col.Item().PaddingTop(26f).PaddingBottom(8f).PaddingHorizontal(14f).Row(sr =>
                {
                    foreach (var sLabel in sigs)
                    {
                        sr.RelativeItem().PaddingHorizontal(10f).BorderTop(0.8f).BorderColor(CbsQuestPdfComponents.TextMuted)
                            .PaddingTop(2.5f).AlignCenter().Text(sLabel).Bold().FontSize(7.9f).FontColor(CbsQuestPdfComponents.TextDark);
                    }
                });
            });
        }
    }
}
