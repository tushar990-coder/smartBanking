using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class BranchComparativeMisRowPdfDto
    {
        public int SrNo { get; set; }
        public string? BranchCode { get; set; }
        public string? BranchName { get; set; }
        public int ActiveMembers { get; set; }
        public decimal ShareCapital { get; set; }
        public decimal SavingBalance { get; set; }
        public decimal FdBalance { get; set; }
        public decimal RdBalance { get; set; }
        public decimal PigmyBalance { get; set; }
        public decimal TotalDeposits { get; set; }
        public decimal TotalLoanOutstanding { get; set; }
        public decimal CdRatio { get; set; }
        public decimal CashBalance { get; set; }
        public decimal IbtNetPosition { get; set; }
        public decimal NetProfitLoss { get; set; }
    }

    public class BranchComparativeMisTotalsPdfDto
    {
        public int BranchCount { get; set; }
        public int ActiveMembers { get; set; }
        public decimal ShareCapital { get; set; }
        public decimal SavingBalance { get; set; }
        public decimal FdBalance { get; set; }
        public decimal RdBalance { get; set; }
        public decimal PigmyBalance { get; set; }
        public decimal TotalDeposits { get; set; }
        public decimal TotalLoanOutstanding { get; set; }
        public decimal CdRatio { get; set; }
        public decimal CashBalance { get; set; }
        public decimal IbtNetPosition { get; set; }
        public decimal NetProfitLoss { get; set; }
        public bool IsIbtTallied { get; set; }
    }

    public class BranchComparativeMisPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? FinancialYear { get; set; }
        public string? AsOnDate { get; set; }
        public string? ScopeLabel { get; set; }
        public List<BranchComparativeMisRowPdfDto> Rows { get; set; } = new();
        public BranchComparativeMisTotalsPdfDto Totals { get; set; } = new();
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "landscape";
    }

    /// <summary>
    /// Executive light-theme single-line QuestPDF report for शाखानिहाय तुलनात्मक व्यवस्थापन अहवाल (Branch Comparative MIS).
    /// </summary>
    public class BranchComparativeMisQuestPdfDocument : IDocument
    {
        private readonly BranchComparativeMisPdfRequestDto _req;

        public BranchComparativeMisQuestPdfDocument(BranchComparativeMisPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string FmtSigned(decimal amount)
        {
            if (Math.Abs(amount) < 0.005m) return "0.00";
            string sign = amount > 0m ? "+" : "-";
            return $"{sign}{CbsQuestPdfComponents.FmtAmt(amount)}";
        }

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isPortrait = string.Equals(_req.Orientation?.Trim(), "portrait", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isPortrait ? basePage.Portrait() : basePage.Landscape();

            float headerFont = isLegal ? 8.4f : 7.8f;
            float bodyFont = isLegal ? 8.3f : 7.7f;

            string fy = CbsQuestPdfComponents.CleanMeta(_req.FinancialYear);
            string asOn = CbsQuestPdfComponents.FmtDate(_req.AsOnDate);
            string scope = CbsQuestPdfComponents.CleanMeta(string.IsNullOrWhiteSpace(_req.ScopeLabel) ? "सर्व सक्रिय शाखा (एकत्रित)" : _req.ScopeLabel);

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(16f);
                page.MarginVertical(14f);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bodyFont).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Header().Element(h =>
                {
                    CbsQuestPdfComponents.ComposeExecutiveHeader(
                        h,
                        CbsQuestPdfComponents.CleanMeta(_req.SansthaName),
                        CbsQuestPdfComponents.CleanMeta(_req.AddressLine == string.Empty ? "-" : _req.AddressLine) == "-" ? string.Empty : QuestPdfFontHelper.SanitizePdfText(_req.AddressLine),
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        scope,
                        "शाखानिहाय तुलनात्मक व्यवस्थापन अहवाल (Branch Comparative MIS)",
                        "आर्थिक वर्ष",
                        fy,
                        "अखेर दिनांक",
                        asOn
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    col.Item()
                        .Border(CbsQuestPdfComponents.OuterBorderW)
                        .BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                        .Table(t =>
                        {
                            t.ColumnsDefinition(c =>
                            {
                                c.RelativeColumn(0.45f); // 1. Sr No
                                c.RelativeColumn(1.85f); // 2. Branch
                                c.RelativeColumn(0.65f); // 3. Active Members
                                c.RelativeColumn(1.05f); // 4. Share Capital
                                c.RelativeColumn(1.05f); // 5. Saving
                                c.RelativeColumn(1.15f); // 6. FD
                                c.RelativeColumn(1.00f); // 7. RD
                                c.RelativeColumn(1.00f); // 8. Pigmy
                                c.RelativeColumn(1.15f); // 9. Total Deposits
                                c.RelativeColumn(1.15f); // 10. Total Loans
                                c.RelativeColumn(0.65f); // 11. CD %
                                c.RelativeColumn(1.05f); // 12. Cash Balance
                                c.RelativeColumn(1.00f); // 13. IBT Net
                            });

                            t.Header(h =>
                            {
                                string[] headers =
                                {
                                    "अ.क्र.",
                                    "शाखा (Branch)",
                                    "सभासद",
                                    "शेअर भांडवल",
                                    "बचत ठेव",
                                    "मुदत ठेव (FD)",
                                    "आवर्ती (RD)",
                                    "पिग्मी ठेव",
                                    "एकूण ठेवी",
                                    "एकूण कर्ज बाकी",
                                    "CD %",
                                    "रोख शिल्लक",
                                    "IBT शिल्लक"
                                };

                                for (int i = 0; i < headers.Length; i++)
                                {
                                    float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                                    int idx = i;
                                    CbsQuestPdfComponents.StyledCell(
                                        h.Cell(),
                                        lw, CbsQuestPdfComponents.ColDividerColor,
                                        CbsQuestPdfComponents.OuterBorderW, CbsQuestPdfComponents.OuterBorderColor,
                                        c =>
                                        {
                                            var txt = idx == 0
                                                ? c.AlignCenter()
                                                : idx == 1
                                                    ? c.AlignLeft()
                                                    : c.AlignRight();
                                            txt.Text(headers[idx]).Bold().FontSize(headerFont).FontColor(CbsQuestPdfComponents.TextDark);
                                        },
                                        bg: CbsQuestPdfComponents.SuperHeaderBg,
                                        padH: 2.5f,
                                        padV: 3.5f
                                    );
                                }
                            });

                            for (int rIdx = 0; rIdx < _req.Rows.Count; rIdx++)
                            {
                                var r = _req.Rows[rIdx];
                                string? rowBg = rIdx % 2 == 1 ? "#F8FAFC" : null;
                                string branchLabel = string.IsNullOrWhiteSpace(r.BranchCode)
                                    ? CbsQuestPdfComponents.CleanMeta(r.BranchName)
                                    : $"{CbsQuestPdfComponents.CleanMeta(r.BranchCode)} - {CbsQuestPdfComponents.CleanMeta(r.BranchName)}";

                                void Cell(int colIdx, string text, bool bold = false, string? color = null)
                                {
                                    float lw = colIdx == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                                    CbsQuestPdfComponents.StyledCell(
                                        t.Cell(),
                                        lw, CbsQuestPdfComponents.ColDividerColor,
                                        CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.TotalInnerBorderColor,
                                        c =>
                                        {
                                            var aligned = colIdx == 0
                                                ? c.AlignCenter()
                                                : colIdx == 1
                                                    ? c.AlignLeft()
                                                    : c.AlignRight();

                                            var style = colIdx == 1
                                                ? QuestPdfFontHelper.DefaultStyle(bodyFont)
                                                : QuestPdfFontHelper.NumericStyle(bodyFont);

                                            if (bold) style = style.Bold();
                                            style = style.FontColor(color ?? CbsQuestPdfComponents.TextPrimary);

                                            aligned.Text(text).ClampLines(1).Style(style);
                                        },
                                        bg: rowBg,
                                        padH: 2.5f,
                                        padV: 2.5f
                                    );
                                }

                                Cell(0, r.SrNo.ToString());
                                Cell(1, branchLabel, bold: true, color: CbsQuestPdfComponents.TextDark);
                                Cell(2, r.ActiveMembers.ToString("N0", CbsQuestPdfComponents.IndianCulture));
                                Cell(3, CbsQuestPdfComponents.FmtAmt(r.ShareCapital));
                                Cell(4, CbsQuestPdfComponents.FmtAmt(r.SavingBalance));
                                Cell(5, CbsQuestPdfComponents.FmtAmt(r.FdBalance));
                                Cell(6, CbsQuestPdfComponents.FmtAmt(r.RdBalance));
                                Cell(7, CbsQuestPdfComponents.FmtAmt(r.PigmyBalance));
                                Cell(8, CbsQuestPdfComponents.FmtAmt(r.TotalDeposits), bold: true, color: CbsQuestPdfComponents.TextDark);
                                Cell(9, CbsQuestPdfComponents.FmtAmt(r.TotalLoanOutstanding), bold: true, color: CbsQuestPdfComponents.TextDark);
                                Cell(10, $"{r.CdRatio:N2}%");
                                Cell(11, CbsQuestPdfComponents.FmtAmt(r.CashBalance), color: r.CashBalance < 0m ? CbsQuestPdfComponents.TallyErrColor : null);
                                Cell(12, FmtSigned(r.IbtNetPosition), color: r.IbtNetPosition > 0.005m ? "#0369A1" : (r.IbtNetPosition < -0.005m ? "#B45309" : CbsQuestPdfComponents.TextMuted));
                            }

                            // Consolidated Totals Footer Row
                            var tot = _req.Totals ?? new BranchComparativeMisTotalsPdfDto();
                            void TotalCell(int colIdx, string text, int span = 1, string? color = null)
                            {
                                var cell = span > 1 ? t.Cell().ColumnSpan((uint)span) : t.Cell();
                                float lw = colIdx == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                                CbsQuestPdfComponents.StyledCell(
                                    cell,
                                    lw, CbsQuestPdfComponents.ColDividerColor,
                                    0f, CbsQuestPdfComponents.OuterBorderColor,
                                    c =>
                                    {
                                        var aligned = colIdx == 0 ? c.AlignRight() : c.AlignRight();
                                        var style = colIdx == 0
                                            ? QuestPdfFontHelper.DefaultStyle(bodyFont + 0.1f).Bold()
                                            : QuestPdfFontHelper.NumericStyle(bodyFont + 0.1f).Bold();
                                        aligned.Text(text).ClampLines(1).Style(style.FontColor(color ?? CbsQuestPdfComponents.TextDark));
                                    },
                                    topWidth: CbsQuestPdfComponents.OuterBorderW,
                                    topColor: CbsQuestPdfComponents.OuterBorderColor,
                                    bg: CbsQuestPdfComponents.TotalGrandBg,
                                    padH: 2.5f,
                                    padV: 3.5f
                                );
                            }

                            TotalCell(0, $"एकत्रित एकूण ({tot.BranchCount} शाखा):", span: 2);
                            TotalCell(2, tot.ActiveMembers.ToString("N0", CbsQuestPdfComponents.IndianCulture));
                            TotalCell(3, CbsQuestPdfComponents.FmtAmt(tot.ShareCapital));
                            TotalCell(4, CbsQuestPdfComponents.FmtAmt(tot.SavingBalance));
                            TotalCell(5, CbsQuestPdfComponents.FmtAmt(tot.FdBalance));
                            TotalCell(6, CbsQuestPdfComponents.FmtAmt(tot.RdBalance));
                            TotalCell(7, CbsQuestPdfComponents.FmtAmt(tot.PigmyBalance));
                            TotalCell(8, CbsQuestPdfComponents.FmtAmt(tot.TotalDeposits));
                            TotalCell(9, CbsQuestPdfComponents.FmtAmt(tot.TotalLoanOutstanding));
                            TotalCell(10, $"{tot.CdRatio:N2}%");
                            TotalCell(11, CbsQuestPdfComponents.FmtAmt(tot.CashBalance));
                            TotalCell(12, FmtSigned(tot.IbtNetPosition), color: tot.IsIbtTallied ? CbsQuestPdfComponents.TallyOkColor : CbsQuestPdfComponents.TallyErrColor);
                        });

                    // Compact Profit/Loss & IBT Tally Banner
                    string plLabel = totProfitText(_req.Totals?.NetProfitLoss ?? 0m);
                    col.Item().PaddingTop(8).Element(b =>
                    {
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            b,
                            $"एकूण निव्वळ नफा / तोटा (चालू आर्थिक वर्ष {fy}): {plLabel}   |   सर्व रकमा भारतीय रुपयांत (₹)",
                            showTally: true,
                            isTallied: _req.Totals?.IsIbtTallied ?? true,
                            diffAmount: _req.Totals?.IbtNetPosition ?? 0m
                        );
                    });

                    // Branch-wise Profit/Loss mini summary bar (single compact line if multiple branches)
                    if (_req.Rows.Count > 0)
                    {
                        col.Item().PaddingTop(5).Border(0.6f).BorderColor("#CBD5E1").Background("#F8FAFC").PaddingHorizontal(8).PaddingVertical(4).Row(r =>
                        {
                            r.ConstantItem(135).Text("शाखानिहाय नफा / तोटा :").Bold().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark);
                            r.RelativeItem().Text(txt =>
                            {
                                txt.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(bodyFont).FontColor(CbsQuestPdfComponents.TextMuted));
                                for (int i = 0; i < _req.Rows.Count; i++)
                                {
                                    var row = _req.Rows[i];
                                    if (i > 0) txt.Span("   |   ");
                                    txt.Span($"{CbsQuestPdfComponents.CleanMeta(row.BranchName)}: ").SemiBold().FontColor(CbsQuestPdfComponents.TextDark);
                                    txt.Span(totProfitText(row.NetProfitLoss))
                                        .Style(QuestPdfFontHelper.NumericStyle(bodyFont).Bold().FontColor(
                                            row.NetProfitLoss >= 0m ? CbsQuestPdfComponents.TallyOkColor : CbsQuestPdfComponents.TallyErrColor));
                                }
                            });
                        });
                    }

                    // 3-tier statutory signature block
                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, "3-tier"));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(
                        f,
                        "शाखानिहाय तुलनात्मक MIS अहवाल • Smart Banking CBS"
                    ));
            });
        }

        private static string totProfitText(decimal amount)
        {
            string formatted = CbsQuestPdfComponents.FmtAmt(amount);
            return amount >= 0m ? $"₹ {formatted} (नफा)" : $"₹ {formatted} (तोटा)";
        }
    }
}
