using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class BsPdfRowDto
    {
        public string? Label { get; set; }
        public int Level { get; set; }
        public bool IsGroup { get; set; }
        public bool IsMemo { get; set; }
        public decimal PrevAmount { get; set; }
        public decimal CurrAmount { get; set; }
    }

    public class FormNDisclosuresPdfDto
    {
        public int ActiveLoanAccountsCount { get; set; }
        public decimal TotalLoanPrincipalOutstanding { get; set; }
        public int OverdueLoanAccountsCount { get; set; }
        public decimal OverdueLoanPrincipalAmount { get; set; }
        public decimal ReceivableInterestAmount { get; set; }
        public decimal OverdueInterestAmount { get; set; }
        public int ActiveLegalCasesCount { get; set; }
        public decimal ActiveLegalCasesClaimAmount { get; set; }
    }

    public class BalanceSheetPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? FinancialYearCode { get; set; }
        public string? FromDate { get; set; }
        public string? ToDate { get; set; }
        public string? PreviousYearLabel { get; set; }
        public string? CurrentYearLabel { get; set; }
        public string Variant { get; set; } = "standard"; // "standard" | "form-n"
        public string SignatureMode { get; set; } = "3-tier";
        public decimal AuthorizedCapitalPrev { get; set; }
        public decimal AuthorizedCapitalCurr { get; set; }
        public List<BsPdfRowDto> LiabilityRows { get; set; } = new();
        public List<BsPdfRowDto> AssetRows { get; set; } = new();
        public decimal TotalPrevLiabilities { get; set; }
        public decimal TotalLiabilities { get; set; }
        public decimal TotalPrevAssets { get; set; }
        public decimal TotalAssets { get; set; }
        public FormNDisclosuresPdfDto? FormNDisclosures { get; set; }
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "landscape";
        public bool OpeningOnly { get; set; } = false;
        public string? DraftWarningBanner { get; set; }
        public string? OpeningLockStatusText { get; set; }
    }

    /// <summary>
    /// Executive QuestPDF document for ताळेबंद पत्रक (Balance Sheet) — supports both "standard" and "form-n".
    /// Designed for seamless reuse in Phase 3's BalanceSheetFormN report.
    /// </summary>
    public class BalanceSheetQuestPdfDocument : IDocument
    {
        private readonly BalanceSheetPdfRequestDto _req;

        public BalanceSheetQuestPdfDocument(BalanceSheetPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        public void Compose(IDocumentContainer container)
        {
            if (_req.OpeningOnly)
            {
                ComposeOpeningOnly(container);
                return;
            }

            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);
            bool isFormN = string.Equals(_req.Variant?.Trim(), "form-n", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 14f : 18f;
            float marginV = 15f;
            float headerFont = isPortrait ? 8.4f : 9.2f;
            float bodyFont = isPortrait ? 8.3f : 9.1f;
            float numFont = isPortrait ? 7.9f : 8.7f;

            string title = isFormN
                ? "नमुना 'न' — ताळेबंद पत्रक (BALANCE SHEET — FORM 'N')"
                : "ताळेबंद पत्रक (BALANCE SHEET)";

            string prevSub = string.IsNullOrWhiteSpace(_req.PreviousYearLabel)
                ? "मागील वर्ष"
                : $"मागील वर्ष\n({_req.PreviousYearLabel.Trim()})";
            string currSub = string.IsNullOrWhiteSpace(_req.CurrentYearLabel)
                ? "चालू वर्ष"
                : $"चालू वर्ष\n({_req.CurrentYearLabel.Trim()})";
            string asOnDate = CbsQuestPdfComponents.FmtDate(_req.ToDate);
            string leftLabel = string.IsNullOrWhiteSpace(_req.FinancialYearCode) ? "शाखा" : "आर्थिक वर्ष";
            string leftVal = string.IsNullOrWhiteSpace(_req.FinancialYearCode)
                ? (_req.BranchName ?? "सर्व शाखा")
                : _req.FinancialYearCode.Trim();

            var liabList = new List<BsPdfRowDto>();
            var assetList = new List<BsPdfRowDto>();

            if (_req.AuthorizedCapitalCurr > 0.004m || _req.AuthorizedCapitalPrev > 0.004m)
            {
                liabList.Add(new BsPdfRowDto
                {
                    Label = "अधिकृत भागभांडवल (मेमो — बेरजेत समाविष्ट नाही)",
                    Level = 0,
                    IsGroup = true,
                    IsMemo = true,
                    PrevAmount = _req.AuthorizedCapitalPrev,
                    CurrAmount = _req.AuthorizedCapitalCurr
                });
                assetList.Add(new BsPdfRowDto { Label = string.Empty, IsMemo = true });
            }

            liabList.AddRange(_req.LiabilityRows);
            assetList.AddRange(_req.AssetRows);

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
                        CbsQuestPdfComponents.CleanMeta(_req.SansthaName),
                        _req.AddressLine ?? string.Empty,
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "सर्व शाखा",
                        title,
                        leftLabel,
                        leftVal,
                        "अखेर दिनांक",
                        asOnDate
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            // Liabilities side
                            cols.RelativeColumn(1.28f); // Prev
                            cols.RelativeColumn(3.38f); // Particulars
                            cols.RelativeColumn(1.34f); // Curr
                            // Assets side
                            cols.RelativeColumn(1.28f); // Prev (CenterDividerW left)
                            cols.RelativeColumn(3.38f); // Particulars
                            cols.RelativeColumn(1.34f); // Curr
                        });

                        table.Header(header =>
                        {
                            CbsQuestPdfComponents.StyledCell(
                                header.Cell().ColumnSpan(3), 0f, CbsQuestPdfComponents.OuterBorderColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignCenter().Text("भांडवल व देणी / देयता बाजू (LIABILITIES)").Bold().FontSize(headerFont + 0.4f).FontColor(CbsQuestPdfComponents.PaymentHeaderText),
                                bg: CbsQuestPdfComponents.PaymentHeaderBg, padH: 3f, padV: 3.2f
                            );
                            CbsQuestPdfComponents.StyledCell(
                                header.Cell().ColumnSpan(3), CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignCenter().Text("मालमत्ता व येणी / जिंदगी बाजू (ASSETS)").Bold().FontSize(headerFont + 0.4f).FontColor(CbsQuestPdfComponents.ReceiptHeaderText),
                                bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 3f, padV: 3.2f
                            );

                            void SubH(float leftW, string leftColor, string text, bool alignRight = false)
                            {
                                CbsQuestPdfComponents.StyledCell(
                                    header.Cell(), leftW, leftColor, 1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => (alignRight ? c.AlignRight() : c.AlignLeft()).Text(text).Bold().FontSize(headerFont - 0.3f).FontColor(CbsQuestPdfComponents.TextDark),
                                    bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3.2f, padV: 2.8f
                                );
                            }

                            SubH(0f, CbsQuestPdfComponents.ColDividerColor, prevSub, alignRight: true);
                            SubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "तपशील (Particulars)");
                            SubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, currSub, alignRight: true);

                            SubH(CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor, prevSub, alignRight: true);
                            SubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "तपशील (Particulars)");
                            SubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, currSub, alignRight: true);
                        });

                        int maxRows = Math.Max(liabList.Count, assetList.Count);
                        for (int i = 0; i < maxRows; i++)
                        {
                            BsPdfRowDto? left = i < liabList.Count ? liabList[i] : null;
                            BsPdfRowDto? right = i < assetList.Count ? assetList[i] : null;

                            RenderHalfRow(table, left, isRightHalf: false, bodyFont, numFont);
                            RenderHalfRow(table, right, isRightHalf: true, bodyFont, numFont);
                        }

                        // Grand Total Row
                        void TotalCell(float leftW, string leftColor, string text, bool isNum, bool alignRight = true)
                        {
                            CbsQuestPdfComponents.StyledCell(
                                table.Cell(), leftW, leftColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    IContainer al = alignRight ? c.AlignRight() : c.AlignLeft();
                                    if (isNum)
                                        al.Text(text).Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                    else
                                        al.Text(text).Bold().FontSize(bodyFont + 0.1f).FontColor(CbsQuestPdfComponents.TextDark);
                                },
                                topWidth: 1.2f, topColor: CbsQuestPdfComponents.OuterBorderColor,
                                bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3.5f, padV: 3.5f
                            );
                        }

                        TotalCell(0f, CbsQuestPdfComponents.ColDividerColor, FmtSigned(_req.TotalPrevLiabilities), true);
                        TotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "एकूण देयता (Total Liabilities)", false, alignRight: false);
                        TotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, FmtSigned(_req.TotalLiabilities), true);

                        TotalCell(CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor, FmtSigned(_req.TotalPrevAssets), true);
                        TotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "एकूण मालमत्ता (Total Assets)", false, alignRight: false);
                        TotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, FmtSigned(_req.TotalAssets), true);
                    });

                    // Tally Banner
                    decimal diff = Math.Abs(_req.TotalLiabilities - _req.TotalAssets);
                    bool isTallied = diff < 0.01m;

                    col.Item().PaddingTop(8).Element(b =>
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            b,
                            $"एकूण देयता : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalLiabilities)}   |   एकूण मालमत्ता : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalAssets)}",
                            showTally: true,
                            isTallied: isTallied,
                            diffAmount: diff
                        ));

                    if (_req.FormNDisclosures != null)
                    {
                        var d = _req.FormNDisclosures;
                        col.Item().PaddingTop(7).Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(dt =>
                        {
                            dt.ColumnsDefinition(cols =>
                            {
                                cols.RelativeColumn(1f);
                                cols.RelativeColumn(1f);
                                cols.RelativeColumn(1f);
                                cols.RelativeColumn(1f);
                            });

                            CbsQuestPdfComponents.StyledCell(
                                dt.Cell().ColumnSpan(4), 0f, CbsQuestPdfComponents.OuterBorderColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignLeft().Text("नमुना 'न' वैधानिक प्रकटीकरण (Form 'N' Statutory Disclosures)").Bold().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark),
                                bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 5f, padV: 2.5f
                            );

                            void DiscCell(float leftW, string titleText, string mainVal, string subVal)
                            {
                                CbsQuestPdfComponents.StyledCell(
                                    dt.Cell(), leftW, CbsQuestPdfComponents.ColDividerColor,
                                    0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => c.Column(cc =>
                                    {
                                        cc.Item().Text(titleText).SemiBold().FontSize(bodyFont - 0.8f).FontColor(CbsQuestPdfComponents.TextMuted);
                                        cc.Item().PaddingTop(1f).Text(mainVal).Style(QuestPdfFontHelper.NumericStyle(numFont + 0.3f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                        cc.Item().Text(subVal).Style(QuestPdfFontHelper.NumericStyle(numFont - 0.4f).FontColor(CbsQuestPdfComponents.TextMuted));
                                    }),
                                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 5f, padV: 3.5f
                                );
                            }

                            DiscCell(0f, "सक्रिय कर्ज खाती व मुद्दल शिल्लक",
                                $"₹ {CbsQuestPdfComponents.FmtAmt(d.TotalLoanPrincipalOutstanding)}",
                                $"एकूण खाती : {d.ActiveLoanAccountsCount}");
                            DiscCell(CbsQuestPdfComponents.ColDividerW, "थकीत कर्ज खाती व थकीत मुद्दल",
                                $"₹ {CbsQuestPdfComponents.FmtAmt(d.OverdueLoanPrincipalAmount)}",
                                $"थकीत खाती : {d.OverdueLoanAccountsCount}");
                            DiscCell(CbsQuestPdfComponents.ColDividerW, "येणे व्याज व थकीत व्याज",
                                $"₹ {CbsQuestPdfComponents.FmtAmt(d.ReceivableInterestAmount)}",
                                $"थकीत व्याज : ₹ {CbsQuestPdfComponents.FmtAmt(d.OverdueInterestAmount)}");
                            DiscCell(CbsQuestPdfComponents.ColDividerW, "कलम १०१ / ९१ कायदेशीर प्रकरणे",
                                $"₹ {CbsQuestPdfComponents.FmtAmt(d.ActiveLegalCasesClaimAmount)}",
                                $"सक्रिय प्रकरणे : {d.ActiveLegalCasesCount}");
                        });
                    }

                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, _req.SignatureMode));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"{title} | दिनांक {asOnDate} अखेर"));
            });
        }

        private static string FmtSigned(decimal amount)
        {
            if (Math.Abs(amount) < 0.004m) return "-";
            string abs = CbsQuestPdfComponents.FmtAmt(amount);
            return amount < 0 ? $"-{abs}" : abs;
        }

        private static void RenderHalfRow(TableDescriptor table, BsPdfRowDto? row, bool isRightHalf, float bodyFont, float numFont)
        {
            float firstLeftW = isRightHalf ? CbsQuestPdfComponents.CenterDividerW : 0f;
            string firstLeftColor = isRightHalf ? CbsQuestPdfComponents.CenterDividerColor : CbsQuestPdfComponents.ColDividerColor;

            if (row == null || string.IsNullOrEmpty(row.Label) && Math.Abs(row.CurrAmount) < 0.004m && Math.Abs(row.PrevAmount) < 0.004m)
            {
                string? emptyBg = row?.IsMemo == true ? "#FEFCE8" : null;
                CbsQuestPdfComponents.StyledCell(table.Cell(), firstLeftW, firstLeftColor,
                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(string.Empty), bg: emptyBg, padH: 3f, padV: 2.0f);
                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(string.Empty), bg: emptyBg, padH: 3f, padV: 2.0f);
                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(string.Empty), bg: emptyBg, padH: 3f, padV: 2.0f);
                return;
            }

            bool isBold = row.IsGroup || row.IsMemo;
            string? bg = row.IsMemo ? "#FEFCE8" : (row.IsGroup ? CbsQuestPdfComponents.GroupBg : null);
            float topW = row.IsGroup ? 0.6f : 0f;
            float btmW = row.IsGroup ? 0.6f : CbsQuestPdfComponents.DetailHairlineW;
            string btmC = row.IsGroup ? CbsQuestPdfComponents.GroupBottomBorderColor : CbsQuestPdfComponents.DetailHairlineColor;
            float indent = Math.Max(0, row.Level) * 7f;

            string prevColor = row.PrevAmount < -0.004m ? "#B91C1C" : CbsQuestPdfComponents.TextPrimary;
            string currColor = row.CurrAmount < -0.004m ? "#B91C1C" : CbsQuestPdfComponents.TextDark;

            CbsQuestPdfComponents.StyledCell(table.Cell(), firstLeftW, firstLeftColor, btmW, btmC,
                c =>
                {
                    var st = QuestPdfFontHelper.NumericStyle(numFont).FontColor(prevColor);
                    c.AlignRight().Text(FmtSigned(row.PrevAmount)).Style(isBold ? st.Bold() : st);
                },
                topWidth: topW, topColor: CbsQuestPdfComponents.GroupTopBorderColor, bg: bg, padH: 3.2f, padV: 2.1f);

            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmC,
                c =>
                {
                    var txt = c.PaddingLeft(indent).AlignLeft().Text((row.Label ?? "-").Trim()).FontSize(bodyFont)
                        .FontColor(row.IsMemo ? "#854D0E" : (isBold ? CbsQuestPdfComponents.TextDark : CbsQuestPdfComponents.TextPrimary));
                    if (isBold) txt.Bold(); else txt.Medium();
                },
                topWidth: topW, topColor: CbsQuestPdfComponents.GroupTopBorderColor, bg: bg, padH: 3.5f, padV: 2.1f);

            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmC,
                c =>
                {
                    var st = QuestPdfFontHelper.NumericStyle(numFont).FontColor(currColor);
                    c.AlignRight().Text(FmtSigned(row.CurrAmount)).Style(isBold ? st.Bold() : st);
                },
                topWidth: topW, topColor: CbsQuestPdfComponents.GroupTopBorderColor, bg: bg, padH: 3.2f, padV: 2.1f);
        }

        private static string CleanSingle(string? val)
        {
            string s = QuestPdfFontHelper.SanitizePdfText(val);
            if (s.Contains('\n') || s.Contains('\r'))
            {
                s = System.Text.RegularExpressions.Regex.Replace(s, @"[\r\n]+", " ").Trim();
                s = System.Text.RegularExpressions.Regex.Replace(s, @"\s{2,}", " ");
            }
            return s;
        }

        private void ComposeOpeningOnly(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float marginH = isPortrait ? 11f : 14f;
            float marginV = 12f;
            float headerFont = isPortrait ? 7.8f : 8.6f;
            float bodyFont = isPortrait ? 7.6f : 8.4f;
            float numFont = isPortrait ? 7.3f : 8.1f;

            const string title = "आरंभिक शिल्लक ताळेबंद (OPENING B/S)";
            string asOnDate = CbsQuestPdfComponents.FmtDate(_req.ToDate);
            string leftLabel = string.IsNullOrWhiteSpace(_req.FinancialYearCode) ? "शाखा" : "आर्थिक वर्ष";
            string leftVal = string.IsNullOrWhiteSpace(_req.FinancialYearCode)
                ? (_req.BranchName ?? "सर्व शाखा")
                : _req.FinancialYearCode.Trim();
            string? warnBanner = string.IsNullOrWhiteSpace(_req.DraftWarningBanner)
                ? null
                : CleanSingle(_req.DraftWarningBanner);

            var liabList = new List<BsPdfRowDto>();
            var assetList = new List<BsPdfRowDto>();

            if (_req.AuthorizedCapitalCurr > 0.004m || _req.AuthorizedCapitalPrev > 0.004m)
            {
                liabList.Add(new BsPdfRowDto
                {
                    Label = "अधिकृत भागभांडवल (मेमो — बेरजेत समाविष्ट नाही)",
                    Level = 0,
                    IsGroup = true,
                    IsMemo = true,
                    CurrAmount = _req.AuthorizedCapitalCurr
                });
                assetList.Add(new BsPdfRowDto { Label = string.Empty, IsMemo = true });
            }

            if (_req.LiabilityRows != null) liabList.AddRange(_req.LiabilityRows);
            if (_req.AssetRows != null) assetList.AddRange(_req.AssetRows);

            decimal diff = Math.Abs(_req.TotalLiabilities - _req.TotalAssets);
            bool isTallied = diff < 0.01m;

            if (!isTallied)
            {
                var diffRow = new BsPdfRowDto
                {
                    Label = "आरंभिक शिल्लक तफावत (Difference in OB)",
                    Level = -1,
                    IsGroup = true,
                    IsMemo = false,
                    CurrAmount = diff
                };
                if (_req.TotalAssets > _req.TotalLiabilities)
                    liabList.Add(diffRow);
                else
                    assetList.Add(diffRow);
            }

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
                        CbsQuestPdfComponents.CleanMeta(_req.SansthaName),
                        CleanSingle(_req.AddressLine),
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "सर्व शाखा",
                        title,
                        leftLabel,
                        leftVal,
                        "अखेर दिनांक",
                        asOnDate,
                        warnBanner
                    );
                });

                page.Content().PaddingTop(5f).Column(col =>
                {
                    col.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                    {
                        table.ColumnsDefinition(cols =>
                        {
                            // Liabilities side (2 cols)
                            cols.RelativeColumn(3.8f);
                            cols.RelativeColumn(1.45f);
                            // Assets side (2 cols)
                            cols.RelativeColumn(3.8f);
                            cols.RelativeColumn(1.45f);
                        });

                        table.Header(header =>
                        {
                            CbsQuestPdfComponents.StyledCell(
                                header.Cell().ColumnSpan(2), 0f, CbsQuestPdfComponents.OuterBorderColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignCenter().Text("भांडवल व देणी / देयता बाजू (LIABILITIES)")
                                    .Bold().FontSize(headerFont + 0.3f).FontColor(CbsQuestPdfComponents.PaymentHeaderText),
                                bg: CbsQuestPdfComponents.PaymentHeaderBg, padH: 3f, padV: 2.2f
                            );
                            CbsQuestPdfComponents.StyledCell(
                                header.Cell().ColumnSpan(2), CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor,
                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                c => c.AlignCenter().Text("मालमत्ता व येणी / जिंदगी बाजू (ASSETS)")
                                    .Bold().FontSize(headerFont + 0.3f).FontColor(CbsQuestPdfComponents.ReceiptHeaderText),
                                bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 3f, padV: 2.2f
                            );

                            void OpenSubH(float leftW, string leftColor, string text, bool alignRight = false)
                            {
                                CbsQuestPdfComponents.StyledCell(
                                    header.Cell(), leftW, leftColor, 1.0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c => (alignRight ? c.AlignRight() : c.AlignLeft()).Text(t =>
                                    {
                                        t.ClampLines(1, "…");
                                        t.Span(text).Style(QuestPdfFontHelper.DefaultStyle(headerFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                    }),
                                    bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3f, padV: 1.9f
                                );
                            }

                            OpenSubH(0f, CbsQuestPdfComponents.ColDividerColor, "तपशील (Particulars)");
                            OpenSubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "आरंभिक शिल्लक (₹)", alignRight: true);

                            OpenSubH(CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor, "तपशील (Particulars)");
                            OpenSubH(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, "आरंभिक शिल्लक (₹)", alignRight: true);
                        });

                        int maxRows = Math.Max(liabList.Count, assetList.Count);
                        for (int i = 0; i < maxRows; i++)
                        {
                            BsPdfRowDto? left = i < liabList.Count ? liabList[i] : null;
                            BsPdfRowDto? right = i < assetList.Count ? assetList[i] : null;

                            RenderOpeningHalfRow(table, left, isRightHalf: false, bodyFont, numFont);
                            RenderOpeningHalfRow(table, right, isRightHalf: true, bodyFont, numFont);
                        }

                        // Grand Total Row
                        void OpenTotalCell(float leftW, string leftColor, string text, bool isNum, bool alignRight = true)
                        {
                            CbsQuestPdfComponents.StyledCell(
                                table.Cell(), leftW, leftColor, 0f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    IContainer al = alignRight ? c.AlignRight() : c.AlignLeft();
                                    var st = isNum
                                        ? QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)
                                        : QuestPdfFontHelper.DefaultStyle(bodyFont).Bold().FontColor(CbsQuestPdfComponents.TextDark);
                                    al.Text(t =>
                                    {
                                        t.ClampLines(1, "…");
                                        t.Span(text).Style(st);
                                    });
                                },
                                topWidth: 1.1f, topColor: CbsQuestPdfComponents.OuterBorderColor,
                                bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 2.0f
                            );
                        }

                        OpenTotalCell(0f, CbsQuestPdfComponents.ColDividerColor, "एकूण देयता (Total Liabilities)", false, alignRight: false);
                        OpenTotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, FmtSigned(_req.TotalLiabilities), true);

                        OpenTotalCell(CbsQuestPdfComponents.CenterDividerW, CbsQuestPdfComponents.CenterDividerColor, "एकूण मालमत्ता (Total Assets)", false, alignRight: false);
                        OpenTotalCell(CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, FmtSigned(_req.TotalAssets), true);
                    });

                    string bannerText = $"एकूण देयता : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalLiabilities)}   |   एकूण मालमत्ता : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalAssets)}";
                    if (!string.IsNullOrWhiteSpace(_req.OpeningLockStatusText))
                        bannerText += $"   |   स्थिती : {CleanSingle(_req.OpeningLockStatusText)}";

                    col.Item().PaddingTop(6f).Element(b =>
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            b,
                            bannerText,
                            showTally: true,
                            isTallied: isTallied,
                            diffAmount: diff
                        ));

                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, _req.SignatureMode));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"{title} | दिनांक {asOnDate} अखेर"));
            });
        }

        private static void RenderOpeningHalfRow(TableDescriptor table, BsPdfRowDto? row, bool isRightHalf, float bodyFont, float numFont)
        {
            float firstLeftW = isRightHalf ? CbsQuestPdfComponents.CenterDividerW : 0f;
            string firstLeftColor = isRightHalf ? CbsQuestPdfComponents.CenterDividerColor : CbsQuestPdfComponents.ColDividerColor;

            if (row == null || (string.IsNullOrEmpty(row.Label) && Math.Abs(row.CurrAmount) < 0.004m))
            {
                string? emptyBg = row?.IsMemo == true ? "#FEFCE8" : null;
                CbsQuestPdfComponents.StyledCell(table.Cell(), firstLeftW, firstLeftColor,
                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(string.Empty), bg: emptyBg, padH: 2.8f, padV: 1.15f);
                CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    c => c.Text(string.Empty), bg: emptyBg, padH: 2.8f, padV: 1.15f);
                return;
            }

            bool isDiff = row.Level == -1;
            bool isBold = row.IsGroup || row.IsMemo || isDiff;
            string? bg = isDiff ? "#FEF2F2" : (row.IsMemo ? "#FEFCE8" : (row.IsGroup ? CbsQuestPdfComponents.GroupBg : null));
            float topW = isDiff ? 0.9f : (row.IsGroup ? 0.55f : 0f);
            string topC = isDiff ? "#B91C1C" : CbsQuestPdfComponents.GroupTopBorderColor;
            float btmW = (row.IsGroup || isDiff) ? 0.55f : CbsQuestPdfComponents.DetailHairlineW;
            string btmC = isDiff ? "#DC2626" : (row.IsGroup ? CbsQuestPdfComponents.GroupBottomBorderColor : CbsQuestPdfComponents.DetailHairlineColor);
            float indent = isDiff ? 0f : Math.Max(0, row.Level) * 7f;

            string labelColor = isDiff ? "#991B1B" : (row.IsMemo ? "#854D0E" : (isBold ? CbsQuestPdfComponents.TextDark : CbsQuestPdfComponents.TextPrimary));
            string currColor = isDiff ? "#991B1B" : (row.CurrAmount < -0.004m ? "#B91C1C" : CbsQuestPdfComponents.TextDark);
            string labelText = CleanSingle(row.Label);
            if (string.IsNullOrEmpty(labelText)) labelText = "-";

            CbsQuestPdfComponents.StyledCell(table.Cell(), firstLeftW, firstLeftColor, btmW, btmC,
                c =>
                {
                    var st = QuestPdfFontHelper.DefaultStyle(bodyFont).FontColor(labelColor);
                    c.PaddingLeft(indent).AlignLeft().Text(t =>
                    {
                        t.ClampLines(1, "…");
                        t.Span(labelText).Style(isBold ? st.Bold() : st.Medium());
                    });
                },
                topWidth: topW, topColor: topC, bg: bg, padH: 3f, padV: 1.15f);

            CbsQuestPdfComponents.StyledCell(table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, btmW, btmC,
                c =>
                {
                    var st = QuestPdfFontHelper.NumericStyle(numFont).FontColor(currColor);
                    c.AlignRight().Text(t =>
                    {
                        t.ClampLines(1, "…");
                        t.Span(FmtSigned(row.CurrAmount)).Style(isBold ? st.Bold() : st);
                    });
                },
                topWidth: topW, topColor: topC, bg: bg, padH: 2.8f, padV: 1.15f);
        }
    }
}
