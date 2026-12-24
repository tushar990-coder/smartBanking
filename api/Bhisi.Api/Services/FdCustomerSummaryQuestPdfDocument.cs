using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class FdCustomerSummaryPdfAccountDto
    {
        public string? AccountNo { get; set; }
        public string? LegacyAccountNumber { get; set; }
        public string? SchemeName { get; set; }
        public string? OpeningDate { get; set; }
        public string? MaturityDate { get; set; }
        public decimal InterestRate { get; set; }
        public decimal DepositAmount { get; set; }
        public decimal MaturityAmount { get; set; }
    }

    public class FdCustomerSummaryPdfRowDto
    {
        public int SrNo { get; set; }
        public string? AccountOrCifNo { get; set; }
        public string? CustomerName { get; set; }
        public string? MobileNo { get; set; }
        public int FdCount { get; set; }
        public decimal DepositAmount { get; set; }
        public decimal MaturityAmount { get; set; }
        public List<FdCustomerSummaryPdfAccountDto> Accounts { get; set; } = new();
    }

    public class FdCustomerSummaryPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? AsOfDate { get; set; }
        public string ViewMode { get; set; } = "DualColumn"; // "DualColumn" | "Detailed"
        public int RowsPerColumn { get; set; } = 30;
        public bool IncludeReceiptBreakdown { get; set; } = true;
        public string SignatureMode { get; set; } = "3-tier";
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";
        public int TotalCustomers { get; set; }
        public int TotalFdCount { get; set; }
        public decimal TotalDepositAmount { get; set; }
        public decimal TotalMaturityAmount { get; set; }
        public List<FdCustomerSummaryPdfRowDto> Rows { get; set; } = new();
    }

    /// <summary>
    /// Executive banking QuestPDF document for Customer-wise Fixed Deposit Summary (मुदतबंद ठेव यादी).
    /// Supports both classic CBS Dual-Column slip layout (2 x N rows/page) and Detailed receipt-breakdown mode.
    /// </summary>
    public class FdCustomerSummaryQuestPdfDocument : IDocument
    {
        private readonly FdCustomerSummaryPdfRequestDto _req;

        public FdCustomerSummaryQuestPdfDocument(FdCustomerSummaryPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string San(string? val) => QuestPdfFontHelper.SanitizePdfText(val);

        public void Compose(IDocumentContainer container)
        {
            bool isDetailed = string.Equals(_req.ViewMode?.Trim(), "Detailed", StringComparison.OrdinalIgnoreCase);
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isLandscape = string.Equals(_req.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isLandscape ? basePage.Landscape() : basePage.Portrait();

            if (isDetailed)
            {
                ComposeDetailed(container, pageSize, isLandscape);
            }
            else
            {
                ComposeDualColumn(container, pageSize);
            }
        }

        private void ComposeKpiStrip(IContainer container, float fontSize)
        {
            decimal avgDeposit = _req.TotalCustomers > 0 ? _req.TotalDepositAmount / _req.TotalCustomers : 0m;
            container.PaddingBottom(4f).Border(0.75f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(kt =>
            {
                kt.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(1f);
                    c.RelativeColumn(1f);
                    c.RelativeColumn(1.25f);
                    c.RelativeColumn(1.15f);
                });

                KpiCell(kt, 0f, "एकूण खातेदार", _req.TotalCustomers.ToString("N0", CbsQuestPdfComponents.IndianCulture), fontSize);
                KpiCell(kt, CbsQuestPdfComponents.DetailHairlineW, "एकूण ठेव पावत्या", $"{_req.TotalFdCount.ToString("N0", CbsQuestPdfComponents.IndianCulture)} ठेवी", fontSize);
                KpiCell(kt, CbsQuestPdfComponents.DetailHairlineW, "एकूण एकत्रित ठेव रक्कम", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDepositAmount)}", fontSize, CbsQuestPdfComponents.ReceiptHeaderText);
                KpiCell(kt, CbsQuestPdfComponents.DetailHairlineW, "सरासरी ठेव / खातेदार", $"₹ {CbsQuestPdfComponents.FmtAmt(avgDeposit)}", fontSize);
            });
        }

        private static void KpiCell(TableDescriptor kt, float lw, string label, string value, float fontSize, string? valueColor = null)
        {
            CbsQuestPdfComponents.StyledCell(
                kt.Cell(), lw, CbsQuestPdfComponents.DetailHairlineColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c => c.Column(col =>
                {
                    col.Item().Text(label).SemiBold().FontSize(fontSize - 0.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                    col.Item().Text(value).Style(QuestPdfFontHelper.NumericStyle(fontSize + 0.8f).Bold().FontColor(valueColor ?? CbsQuestPdfComponents.TextDark));
                }),
                bg: CbsQuestPdfComponents.TotalSubBg, padH: 4f, padV: 2.2f);
        }

        private void ComposeDualColumn(IDocumentContainer container, PageSize pageSize)
        {
            int rowsPerCol = Math.Clamp(_req.RowsPerColumn <= 0 ? 30 : _req.RowsPerColumn, 15, 50);
            int rowsPerPage = rowsPerCol * 2;
            var allRows = _req.Rows ?? new List<FdCustomerSummaryPdfRowDto>();
            int totalPages = Math.Max(1, (int)Math.Ceiling(allRows.Count / (double)rowsPerPage));

            float bodyFont = rowsPerCol <= 30 ? 8.0f : rowsPerCol <= 35 ? 7.3f : 6.8f;
            float numFont = rowsPerCol <= 30 ? 7.8f : rowsPerCol <= 35 ? 7.1f : 6.6f;
            float padV = rowsPerCol <= 30 ? 1.35f : rowsPerCol <= 35 ? 1.1f : 0.95f;
            float headerFont = bodyFont + 0.2f;

            string asOfText = CbsQuestPdfComponents.FmtDate(_req.AsOfDate);

            for (int pageIdx = 0; pageIdx < totalPages; pageIdx++)
            {
                int pageStart = pageIdx * rowsPerPage;
                int pageCount = Math.Max(0, Math.Min(rowsPerPage, allRows.Count - pageStart));
                var pageRows = pageCount > 0 ? allRows.GetRange(pageStart, pageCount) : new List<FdCustomerSummaryPdfRowDto>();
                bool isFirstPage = pageIdx == 0;
                bool isLastPage = pageIdx == totalPages - 1;

                int leftCount = Math.Min(rowsPerCol, pageRows.Count);
                int rightCount = Math.Max(0, pageRows.Count - rowsPerCol);
                int displayRowCount = Math.Max(leftCount, rightCount);

                container.Page(page =>
                {
                    page.Size(pageSize);
                    page.MarginHorizontal(13f);
                    page.MarginVertical(11f);
                    page.PageColor(Colors.White);
                    page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bodyFont).FontColor(CbsQuestPdfComponents.TextPrimary));

                    page.Header().Element(h =>
                    {
                        CbsQuestPdfComponents.ComposeExecutiveHeader(
                            h,
                            CbsQuestPdfComponents.CleanMeta(_req.SansthaName),
                            San(_req.AddressLine),
                            _req.RegNo ?? "-",
                            _req.RegDate ?? "-",
                            _req.BranchName ?? "सर्व शाखा",
                            "मुदतबंद ठेव यादी (FD SUMMARY)",
                            "एकूण खातेदार",
                            $"{_req.TotalCustomers} ({_req.TotalFdCount} ठेवी)",
                            "अखेर तारीख",
                            asOfText
                        );
                    });

                    page.Content().PaddingTop(4f).Column(col =>
                    {
                        if (isFirstPage)
                        {
                            col.Item().Element(k => ComposeKpiStrip(k, 7.8f));
                        }

                        col.Item().Border(1.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                        {
                            table.ColumnsDefinition(c =>
                            {
                                // Left half
                                c.RelativeColumn(0.45f);
                                c.RelativeColumn(1.05f);
                                c.RelativeColumn(2.35f);
                                c.RelativeColumn(1.20f);
                                // Right half
                                c.RelativeColumn(0.45f);
                                c.RelativeColumn(1.05f);
                                c.RelativeColumn(2.35f);
                                c.RelativeColumn(1.20f);
                            });

                            table.Header(hdr =>
                            {
                                string[] titles = { "अ.नं.", "खाते नं.", "खातेदाराचे नाव", "रक्कम ₹", "अ.नं.", "खाते नं.", "खातेदाराचे नाव", "रक्कम ₹" };
                                string[] aligns = { "center", "center", "left", "right", "center", "center", "left", "right" };
                                for (int i = 0; i < 8; i++)
                                {
                                    float lw = i == 0 ? 0f : (i == 4 ? CbsQuestPdfComponents.CenterDividerW : CbsQuestPdfComponents.ColDividerW);
                                    string lColor = i == 4 ? CbsQuestPdfComponents.CenterDividerColor : CbsQuestPdfComponents.ColDividerColor;
                                    string align = aligns[i];
                                    string t = titles[i];
                                    CbsQuestPdfComponents.StyledCell(
                                        hdr.Cell(), lw, lColor,
                                        0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                        c =>
                                        {
                                            var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                                            box.Text(t).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark);
                                        },
                                        bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.2f, padV: 2.2f);
                                }
                            });

                            if (allRows.Count == 0)
                            {
                                CbsQuestPdfComponents.StyledCell(
                                    table.Cell().ColumnSpan(8), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                                    0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                                    c => c.AlignCenter().Text("दिलेल्या अखेर तारखेनुसार कोणतीही मुदत ठेव आढळली नाही.")
                                        .SemiBold().FontSize(8.0f).FontColor(CbsQuestPdfComponents.TextMuted),
                                    padH: 4f, padV: 14f);
                            }
                            else
                            {
                                for (int i = 0; i < displayRowCount; i++)
                                {
                                    var left = i < leftCount ? pageRows[i] : null;
                                    var right = i < rightCount ? pageRows[rowsPerCol + i] : null;
                                    string? bg = i % 2 == 1 ? "#FAFBFC" : null;

                                    // Left cells
                                    AddDualCell(table, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                                        left != null ? (left.SrNo > 0 ? left.SrNo : pageStart + i + 1).ToString() : "",
                                        "center", true, bodyFont, numFont, bg, false, padV);
                                    AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        left != null ? CbsQuestPdfComponents.CleanMeta(left.AccountOrCifNo) : "",
                                        "center", true, bodyFont, numFont, bg, true, padV);
                                    AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        left != null ? CbsQuestPdfComponents.CleanMeta(left.CustomerName) : "",
                                        "left", false, bodyFont, numFont, bg, false, padV);
                                    AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        left != null ? CbsQuestPdfComponents.FmtAmt(left.DepositAmount) : "",
                                        "right", true, bodyFont, numFont, bg, true, padV);

                                    // Right cells (with strong center divider)
                                    AddDualCell(table, CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor,
                                        right != null ? (right.SrNo > 0 ? right.SrNo : pageStart + rowsPerCol + i + 1).ToString() : "",
                                        "center", true, bodyFont, numFont, bg, false, padV);
                                    AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        right != null ? CbsQuestPdfComponents.CleanMeta(right.AccountOrCifNo) : "",
                                        "center", true, bodyFont, numFont, bg, true, padV);
                                    AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        right != null ? CbsQuestPdfComponents.CleanMeta(right.CustomerName) : "",
                                        "left", false, bodyFont, numFont, bg, false, padV);
                                    AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                        right != null ? CbsQuestPdfComponents.FmtAmt(right.DepositAmount) : "",
                                        "right", true, bodyFont, numFont, bg, true, padV);
                                }
                            }

                            if (isLastPage && allRows.Count > 0)
                            {
                                // Left Grand Total
                                CbsQuestPdfComponents.StyledCell(
                                    table.Cell().ColumnSpan(3), 0f, CbsQuestPdfComponents.ColDividerColor,
                                    0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => c.AlignRight().Text($"एकूण खातेदार : {_req.TotalCustomers}")
                                        .Bold().FontSize(bodyFont + 0.2f).FontColor(CbsQuestPdfComponents.TextDark),
                                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor,
                                    bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 2.5f);
                                CbsQuestPdfComponents.StyledCell(
                                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                    0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDepositAmount)}")
                                        .Style(QuestPdfFontHelper.NumericStyle(numFont + 0.3f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor,
                                    bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 2.5f, padV: 2.5f);

                                // Right Grand Total
                                CbsQuestPdfComponents.StyledCell(
                                    table.Cell().ColumnSpan(3), CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor,
                                    0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => c.AlignRight().Text($"एकूण ठेवी : {_req.TotalFdCount}")
                                        .Bold().FontSize(bodyFont + 0.2f).FontColor(CbsQuestPdfComponents.TextDark),
                                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor,
                                    bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 2.5f);
                                CbsQuestPdfComponents.StyledCell(
                                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                                    0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDepositAmount)}")
                                        .Style(QuestPdfFontHelper.NumericStyle(numFont + 0.3f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor,
                                    bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 2.5f, padV: 2.5f);
                            }
                        });

                        if (isLastPage)
                        {
                            string banner = $"एकूण खातेदार : {_req.TotalCustomers}  |  एकूण पावत्या : {_req.TotalFdCount}  |  एकूण ठेव रक्कम : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDepositAmount)}";
                            col.Item().PaddingTop(5f).Element(cb => CbsQuestPdfComponents.ComposeClosingBanner(cb, banner));
                            col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, _req.SignatureMode));
                        }
                    });

                    page.Footer().Element(f =>
                        CbsQuestPdfComponents.ComposeStandardFooter(f, San($"मुदतबंद ठेव यादी (२-स्तंभी) | दि. {asOfText} अखेर")));
                });
            }
        }

        private void ComposeDetailed(IDocumentContainer container, PageSize pageSize, bool isLandscape)
        {
            float marginH = isLandscape ? 14f : 12f;
            float hFont = isLandscape ? 8.8f : 8.0f;
            float bFont = isLandscape ? 8.5f : 7.8f;
            float nFont = isLandscape ? 8.2f : 7.5f;
            float subFont = isLandscape ? 7.5f : 7.0f;
            string asOfText = CbsQuestPdfComponents.FmtDate(_req.AsOfDate);

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(marginH);
                page.MarginVertical(12f);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bFont).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Header().Element(h =>
                {
                    CbsQuestPdfComponents.ComposeExecutiveHeader(
                        h,
                        CbsQuestPdfComponents.CleanMeta(_req.SansthaName),
                        San(_req.AddressLine),
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "सर्व शाखा",
                        "मुदतबंद ठेव यादी - तपशीलवार (FD SUMMARY)",
                        "एकूण खातेदार",
                        $"{_req.TotalCustomers} ({_req.TotalFdCount} ठेवी)",
                        "अखेर तारीख",
                        asOfText
                    );
                });

                page.Content().PaddingTop(4f).Column(col =>
                {
                    col.Item().Element(k => ComposeKpiStrip(k, bFont));

                    col.Item().Border(1.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(c =>
                        {
                            c.RelativeColumn(0.45f);
                            c.RelativeColumn(1.25f);
                            c.RelativeColumn(2.45f);
                            c.RelativeColumn(1.05f);
                            c.RelativeColumn(0.80f);
                            c.RelativeColumn(1.20f);
                            c.RelativeColumn(1.20f);
                        });

                        table.Header(hdr =>
                        {
                            string[] headers = { "अ.क्र.", "खाते / CIF क्र.", "खातेदाराचे पूर्ण नाव / पावती तपशील", "मोबाईल / दर", "ठेवी संख्या", "एकूण ठेव रक्कम ₹", "मुदतपूर्ती रक्कम ₹" };
                            string[] aligns = { "center", "center", "left", "center", "center", "right", "right" };
                            for (int i = 0; i < headers.Length; i++)
                            {
                                float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                                string align = aligns[i];
                                string t = headers[i];
                                CbsQuestPdfComponents.StyledCell(
                                    hdr.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                    0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                    c =>
                                    {
                                        var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                                        box.Text(t).Bold().FontSize(hFont).FontColor(CbsQuestPdfComponents.TextDark);
                                    },
                                    bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.5f, padV: 2.5f);
                            }
                        });

                        var rows = _req.Rows ?? new List<FdCustomerSummaryPdfRowDto>();
                        if (rows.Count == 0)
                        {
                            CbsQuestPdfComponents.StyledCell(
                                table.Cell().ColumnSpan(7), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                                0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                                c => c.AlignCenter().Text("दिलेल्या अखेर तारखेनुसार कोणतीही मुदत ठेव आढळली नाही.")
                                    .SemiBold().FontSize(8.0f).FontColor(CbsQuestPdfComponents.TextMuted),
                                padH: 4f, padV: 12f);
                        }
                        else
                        {
                            for (int idx = 0; idx < rows.Count; idx++)
                            {
                                var r = rows[idx];
                                bool showSub = _req.IncludeReceiptBreakdown && r.Accounts != null && r.Accounts.Count > 0;
                                string? custBg = showSub ? "#F1F5F9" : (idx % 2 == 1 ? "#FAFBFC" : null);

                                AddDualCell(table, 0f, CbsQuestPdfComponents.DetailHairlineColor,
                                    (r.SrNo > 0 ? r.SrNo : idx + 1).ToString(), "center", true, bFont, nFont, custBg, showSub, 2.2f);
                                AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    CbsQuestPdfComponents.CleanMeta(r.AccountOrCifNo), "center", true, bFont, nFont, custBg, true, 2.2f);
                                AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    CbsQuestPdfComponents.CleanMeta(r.CustomerName), "left", false, bFont, nFont, custBg, true, 2.2f);
                                AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    CbsQuestPdfComponents.CleanMeta(r.MobileNo), "center", true, bFont, nFont, custBg, false, 2.2f);
                                AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    $"{r.FdCount} ठेवी", "center", true, bFont, nFont, custBg, true, 2.2f);
                                AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    CbsQuestPdfComponents.FmtAmt(r.DepositAmount), "right", true, bFont, nFont, custBg, true, 2.2f, CbsQuestPdfComponents.ReceiptHeaderText);
                                AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                    CbsQuestPdfComponents.FmtAmt(r.MaturityAmount), "right", true, bFont, nFont, custBg, true, 2.2f);

                                if (showSub)
                                {
                                    foreach (var acc in r.Accounts!)
                                    {
                                        string accDisplay = CbsQuestPdfComponents.CleanMeta(acc.AccountNo);
                                        if (!string.IsNullOrWhiteSpace(acc.LegacyAccountNumber))
                                            accDisplay = $"{accDisplay} (जुनी: {San(acc.LegacyAccountNumber)})";
                                        string desc = $"{CbsQuestPdfComponents.CleanMeta(acc.SchemeName)}  |  {CbsQuestPdfComponents.FmtDate(acc.OpeningDate)} ते {CbsQuestPdfComponents.FmtDate(acc.MaturityDate)}";

                                        AddDualCell(table, 0f, CbsQuestPdfComponents.DetailHairlineColor, "", "center", true, subFont, subFont, null, false, 1.5f);
                                        AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, accDisplay, "center", true, subFont, subFont, null, false, 1.5f, CbsQuestPdfComponents.TextMuted);
                                        AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, desc, "left", false, subFont, subFont, null, false, 1.5f, CbsQuestPdfComponents.TextMuted);
                                        AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, $"{acc.InterestRate:0.##}%", "center", true, subFont, subFont, null, false, 1.5f, CbsQuestPdfComponents.TextMuted);
                                        AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, "1 पावती", "center", true, subFont, subFont, null, false, 1.5f, CbsQuestPdfComponents.TextMuted);
                                        AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, CbsQuestPdfComponents.FmtAmt(acc.DepositAmount), "right", true, subFont, subFont, null, false, 1.5f);
                                        AddDualCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor, CbsQuestPdfComponents.FmtAmt(acc.MaturityAmount), "right", true, subFont, subFont, null, false, 1.5f);
                                    }
                                }
                            }
                        }

                        // Grand Total
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell().ColumnSpan(4), 0f, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text($"एकूण बेरीज ({_req.TotalCustomers} खातेदार) :")
                                .Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                            topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 2.5f);
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignCenter().Text($"{_req.TotalFdCount} ठेवी")
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2.5f, padV: 2.5f);
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDepositAmount)}")
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                            topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 2.5f, padV: 2.5f);
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                            0f, CbsQuestPdfComponents.OuterBorderColor,
                            c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalMaturityAmount)}")
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2.5f, padV: 2.5f);
                    });

                    string banner = $"एकूण खातेदार : {_req.TotalCustomers}  |  एकूण ठेवी : {_req.TotalFdCount}  |  एकूण ठेव : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDepositAmount)}  |  मुदतपूर्ती : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalMaturityAmount)}";
                    col.Item().PaddingTop(5f).Element(cb => CbsQuestPdfComponents.ComposeClosingBanner(cb, banner));
                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, _req.SignatureMode));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, San($"मुदतबंद ठेव यादी (तपशीलवार) | दि. {asOfText} अखेर")));
            });
        }

        private static void AddDualCell(
            TableDescriptor table,
            float lw,
            string lColor,
            string text,
            string align,
            bool numeric,
            float bFont,
            float nFont,
            string? bg,
            bool bold,
            float padV,
            string? color = null)
        {
            var st = numeric ? QuestPdfFontHelper.NumericStyle(nFont) : QuestPdfFontHelper.DefaultStyle(bFont);
            st = bold ? st.Bold().FontColor(color ?? CbsQuestPdfComponents.TextPrimary) : st.FontColor(color ?? CbsQuestPdfComponents.TextPrimary);

            CbsQuestPdfComponents.StyledCell(
                table.Cell(), lw, lColor,
                0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                c =>
                {
                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                    box.Text(text).Style(st);
                },
                bg: bg, padH: 2.2f, padV: padV);
        }
    }
}
