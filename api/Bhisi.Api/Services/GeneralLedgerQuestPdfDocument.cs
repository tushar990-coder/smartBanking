using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class GeneralLedgerPdfTxDto
    {
        public string? Date { get; set; }
        public string? VoucherNo { get; set; }
        public string? Narration { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
        public string? BalanceType { get; set; }
    }

    public class GeneralLedgerPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? LedgerCode { get; set; }
        public string? LedgerName { get; set; }
        public string? AccountGroupName { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public decimal OpeningBalance { get; set; }
        public string? OpeningType { get; set; }
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
        public string? ClosingType { get; set; }
        public List<GeneralLedgerPdfTxDto> Transactions { get; set; } = new();
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "landscape";
    }

    /// <summary>
    /// Executive QuestPDF document for सामान्य खतावणी (General Ledger).
    /// Strictly uses CbsQuestPdfComponents.StyledCell (BorderLeft in Layers) for unbroken column lines.
    /// </summary>
    public class GeneralLedgerQuestPdfDocument : IDocument
    {
        private readonly GeneralLedgerPdfRequestDto _req;

        public GeneralLedgerQuestPdfDocument(GeneralLedgerPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 18f : 20f;
            float marginV = 16f;
            float headerFont = isPortrait ? 9.0f : 9.5f;
            float bodyFont = isPortrait ? 8.9f : 9.4f;
            float numFont = isPortrait ? 8.5f : 9.0f;

            string ledgerDisplay = string.IsNullOrWhiteSpace(_req.LedgerCode)
                ? (_req.LedgerName ?? "-").Trim()
                : $"{_req.LedgerCode.Trim()} - {(_req.LedgerName ?? "-").Trim()}";
            string periodText = $"{CbsQuestPdfComponents.FmtDate(_req.FromDate)} ते {CbsQuestPdfComponents.FmtDate(_req.ToDate)}";
            string sansthaName = CbsQuestPdfComponents.CleanMeta(_req.SansthaName);
            string formatTag = $"{(isLegal ? "Legal" : "A4")} {(isPortrait ? "पोर्ट्रेट" : "लँडस्केप")}";

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(marginH);
                page.MarginVertical(marginV);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bodyFont).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Header().Element(h =>
                {
                    CbsQuestPdfComponents.ComposeExecutiveHeader(
                        h,
                        sansthaName,
                        _req.AddressLine ?? string.Empty,
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "सर्व शाखा",
                        "सामान्य खतावणी (GENERAL LEDGER)",
                        "खाते",
                        ledgerDisplay,
                        "कालावधी",
                        periodText
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    if (!string.IsNullOrWhiteSpace(_req.AccountGroupName))
                    {
                        col.Item().PaddingBottom(3).Row(r =>
                        {
                            r.RelativeItem().Text(t =>
                            {
                                t.Span("खाते गट (Account Group) : ").SemiBold().FontSize(8.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                                t.Span(_req.AccountGroupName.Trim()).Bold().FontSize(8.5f).FontColor(CbsQuestPdfComponents.TextDark);
                            });
                            r.ConstantItem(120).AlignRight().Text(formatTag)
                                .Medium().FontSize(7.8f).FontColor(CbsQuestPdfComponents.TextMuted);
                        });
                    }

                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            cols.RelativeColumn(1.1f);  // तारीख
                            cols.RelativeColumn(1.5f);  // व्हाउचर क्र.
                            cols.RelativeColumn(4.05f); // तपशील
                            cols.RelativeColumn(1.35f); // नावे
                            cols.RelativeColumn(1.35f); // जमा
                            cols.RelativeColumn(1.65f); // शिल्लक
                        });

                        // Header Row
                        table.Header(header =>
                        {
                            void HCell(float leftW, string text, bool alignRight = false, bool alignCenter = false)
                            {
                                CbsQuestPdfComponents.StyledCell(
                                    header.Cell(),
                                    leftW,
                                    CbsQuestPdfComponents.ColDividerColor,
                                    1.0f,
                                    CbsQuestPdfComponents.OuterBorderColor,
                                    c =>
                                    {
                                        IContainer aligned = alignRight ? c.AlignRight() : (alignCenter ? c.AlignCenter() : c.AlignLeft());
                                        aligned.Text(text).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark);
                                    },
                                    bg: CbsQuestPdfComponents.SubHeaderBg,
                                    padH: 4f,
                                    padV: 3.5f
                                );
                            }

                            HCell(0f, "तारीख", alignCenter: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "व्हाउचर क्र.", alignCenter: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "तपशील (Particulars)");
                            HCell(CbsQuestPdfComponents.ColDividerW, "नावे रक्कम (Dr ₹)", alignRight: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "जमा रक्कम (Cr ₹)", alignRight: true);
                            HCell(CbsQuestPdfComponents.ColDividerW, "शिल्लक (Balance ₹)", alignRight: true);
                        });

                        // Opening Balance Row
                        CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, 0.8f, CbsQuestPdfComponents.GroupBottomBorderColor,
                            c => c.AlignCenter().Text(CbsQuestPdfComponents.FmtDate(_req.FromDate)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            bg: CbsQuestPdfComponents.GroupBg, padH: 3.5f, padV: 2.8f);
                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.8f, CbsQuestPdfComponents.GroupBottomBorderColor,
                            c => c.AlignCenter().Text("-").Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDash)),
                            bg: CbsQuestPdfComponents.GroupBg, padH: 3.5f, padV: 2.8f);
                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.8f, CbsQuestPdfComponents.GroupBottomBorderColor,
                            c => c.AlignLeft().Text("आरंभीची शिल्लक (Opening Balance)").Bold().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark),
                            bg: CbsQuestPdfComponents.GroupBg, padH: 4f, padV: 2.8f);
                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.8f, CbsQuestPdfComponents.GroupBottomBorderColor,
                            c => c.AlignRight().Text("-").Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDash)),
                            bg: CbsQuestPdfComponents.GroupBg, padH: 4f, padV: 2.8f);
                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.8f, CbsQuestPdfComponents.GroupBottomBorderColor,
                            c => c.AlignRight().Text("-").Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextDash)),
                            bg: CbsQuestPdfComponents.GroupBg, padH: 4f, padV: 2.8f);
                        string opBalText = $"{CbsQuestPdfComponents.FmtAmt(_req.OpeningBalance)} {(_req.OpeningType ?? string.Empty).Trim()}".Trim();
                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0.8f, CbsQuestPdfComponents.GroupBottomBorderColor,
                            c => c.AlignRight().Text(opBalText).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            bg: CbsQuestPdfComponents.GroupBg, padH: 4f, padV: 2.8f);

                        // Transaction Rows
                        if (_req.Transactions.Count == 0)
                        {
                            CbsQuestPdfComponents.StyledCell(
                                table.Cell().ColumnSpan(6),
                                0f,
                                CbsQuestPdfComponents.ColDividerColor,
                                CbsQuestPdfComponents.DetailHairlineW,
                                CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Text("या कालावधीत कोणतेही व्यवहार आढळले नाहीत.").Medium().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextMuted),
                                bg: null,
                                padH: 6f,
                                padV: 10f
                            );
                        }
                        else
                        {
                            for (int i = 0; i < _req.Transactions.Count; i++)
                            {
                                var tx = _req.Transactions[i];
                                string? rowBg = (i % 2 == 1) ? CbsQuestPdfComponents.TotalSubBg : null;
                                float btmW = CbsQuestPdfComponents.DetailHairlineW;
                                string btmColor = CbsQuestPdfComponents.DetailHairlineColor;

                                CbsQuestPdfComponents.StyledCell(table.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, btmW, btmColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.FmtDate(tx.Date)).Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                                    bg: rowBg, padH: 3f, padV: 2.4f);

                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmColor,
                                    c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(tx.VoucherNo)).Style(QuestPdfFontHelper.NumericStyle(numFont).SemiBold().FontColor(CbsQuestPdfComponents.TextDark)),
                                    bg: rowBg, padH: 3f, padV: 2.4f);

                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmColor,
                                    c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(tx.Narration)).Medium().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextPrimary),
                                    bg: rowBg, padH: 4f, padV: 2.4f);

                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmColor,
                                    c => c.AlignRight().Text(tx.Debit > 0.004m ? CbsQuestPdfComponents.FmtAmt(tx.Debit) : "-")
                                        .Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(tx.Debit > 0.004m ? "#991B1B" : CbsQuestPdfComponents.TextDash)),
                                    bg: rowBg, padH: 4f, padV: 2.4f);

                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmColor,
                                    c => c.AlignRight().Text(tx.Credit > 0.004m ? CbsQuestPdfComponents.FmtAmt(tx.Credit) : "-")
                                        .Style(QuestPdfFontHelper.NumericStyle(numFont).FontColor(tx.Credit > 0.004m ? "#166534" : CbsQuestPdfComponents.TextDash)),
                                    bg: rowBg, padH: 4f, padV: 2.4f);

                                string balText = $"{CbsQuestPdfComponents.FmtAmt(tx.Balance)} {(tx.BalanceType ?? string.Empty).Trim()}".Trim();
                                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmColor,
                                    c => c.AlignRight().Text(balText).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                                    bg: rowBg, padH: 4f, padV: 2.4f);
                            }
                        }

                        // Totals Footer Row
                        CbsQuestPdfComponents.StyledCell(table.Cell().ColumnSpan(3), 0f, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text("एकूण व्यवहार व अखेरची शिल्लक :").Bold().FontSize(bodyFont + 0.2f).FontColor(CbsQuestPdfComponents.TextDark),
                            topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 5f, padV: 3.5f);

                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(_req.TotalDebit)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4f, padV: 3.5f);

                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(_req.TotalCredit)).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4f, padV: 3.5f);

                        string clBalText = $"{CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)} {(_req.ClosingType ?? string.Empty).Trim()}".Trim();
                        CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text(clBalText).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 4f, padV: 3.5f);
                    });

                    // Closing Summary Banner
                    col.Item().PaddingTop(8).Element(b =>
                    {
                        string clType = (_req.ClosingType ?? string.Empty).Trim();
                        string typePart = string.IsNullOrEmpty(clType) ? string.Empty : $" ({clType})";
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            b,
                            $"अखेरची शिल्लक : ₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}{typePart}   |   एकूण नोंदी : {_req.Transactions.Count}",
                            showTally: false
                        );
                    });

                    // Signatures
                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, "3-tier"));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"सामान्य खतावणी — {ledgerDisplay} | {periodText}"));
            });
        }
    }
}
