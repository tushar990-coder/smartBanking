using System;
using System.Collections.Generic;
using System.IO;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class GoldPledgeReceiptPdfItemDto
    {
        public int SrNo { get; set; }
        public string? OrnamentName { get; set; }
        public int Quantity { get; set; } = 1;
        public decimal GrossWeight { get; set; }
        public decimal NetWeight { get; set; }
        public string? PurityText { get; set; }
        public decimal GoldRatePerGram { get; set; }
        public decimal Valuation { get; set; }
        public string? Remarks { get; set; }
    }

    public class GoldPledgeReceiptPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? Phone { get; set; }
        public string? ReceiptNo { get; set; }
        public string? ReceiptDate { get; set; }
        public string? LoanAccountNo { get; set; }
        public string? ApplicationNo { get; set; }
        public string? LoanSchemeName { get; set; }
        public string BorrowerName { get; set; } = string.Empty;
        public string? CifNo { get; set; }
        public string? MemberCode { get; set; }
        public string? MobileNo { get; set; }
        public string? Address { get; set; }
        public decimal SanctionedAmount { get; set; }
        public string? PrimaryValuerName { get; set; }
        public string? PrimaryValuerReceiptNo { get; set; }
        public string? PrimaryValuerDate { get; set; }
        public int TotalQuantity { get; set; }
        public decimal TotalGrossWeight { get; set; }
        public decimal TotalNetWeight { get; set; }
        public decimal OfficialValuation { get; set; }
        public string? ValuationInWords { get; set; }
        public string? PrimaryPhotoBase64OrPath { get; set; }
        public string CopyMode { get; set; } = "single"; // "single" | "dual"
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";
        public List<GoldPledgeReceiptPdfItemDto> Items { get; set; } = new();
    }

    /// <summary>
    /// Executive banking QuestPDF document for Gold Loan Collateral Deposit &amp; Valuation Certificate
    /// (सुवर्ण कर्ज तारण ठेव पावती व मूल्यांकन प्रमाणपत्र). Supports Single and Dual Copy (Customer + Office),
    /// safe optional embedded ornament photo, Marathi words strip, valuer verification, and 4 signatures.
    /// </summary>
    public class GoldPledgeReceiptQuestPdfDocument : IDocument
    {
        private readonly GoldPledgeReceiptPdfRequestDto _req;
        private readonly string? _webRootPath;

        private const string AmberBg = "#FFFBEB";
        private const string AmberBorder = "#D97706";
        private const string AmberText = "#78350F";

        public GoldPledgeReceiptQuestPdfDocument(GoldPledgeReceiptPdfRequestDto req, string? webRootPath = null)
        {
            _req = req;
            _webRootPath = webRootPath;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string San(string? val) => QuestPdfFontHelper.SanitizePdfText(val);

        private static string FmtWt(decimal wt) => wt.ToString("N3", CbsQuestPdfComponents.IndianCulture);

        private static byte[]? TryLoadPhotoBytes(string? rawPathOrDataUri, string? webRootPath)
        {
            if (string.IsNullOrWhiteSpace(rawPathOrDataUri)) return null;
            string trimmed = rawPathOrDataUri.Trim();
            try
            {
                if (trimmed.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase))
                {
                    int commaIdx = trimmed.IndexOf(',');
                    if (commaIdx > 0 && commaIdx + 1 < trimmed.Length)
                    {
                        string b64 = trimmed[(commaIdx + 1)..];
                        byte[] decoded = Convert.FromBase64String(b64);
                        return decoded.Length > 32 ? decoded : null;
                    }
                    return null;
                }

                if (trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                    trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                {
                    return null;
                }

                if (!string.IsNullOrWhiteSpace(webRootPath))
                {
                    string rootFull = Path.GetFullPath(webRootPath);
                    string relative = trimmed.TrimStart('/', '\\').Replace('/', Path.DirectorySeparatorChar);
                    string candidate = Path.GetFullPath(Path.Combine(rootFull, relative));
                    if (candidate.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase) && File.Exists(candidate))
                    {
                        byte[] bytes = File.ReadAllBytes(candidate);
                        return bytes.Length > 32 ? bytes : null;
                    }
                }
            }
            catch
            {
                return null;
            }
            return null;
        }

        public void Compose(IDocumentContainer container)
        {
            bool isLegal = string.Equals(_req.Format?.Trim(), "Legal", StringComparison.OrdinalIgnoreCase);
            bool isLandscape = string.Equals(_req.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);

            var basePage = isLegal ? PageSizes.Legal : PageSizes.A4;
            var pageSize = isLandscape ? basePage.Landscape() : basePage.Portrait();

            bool isDual = string.Equals(_req.CopyMode?.Trim(), "dual", StringComparison.OrdinalIgnoreCase);
            string[] copies = isDual
                ? new[] { "सभासद प्रत (Customer Copy)", "बँक / दप्तर प्रत (Office Copy)" }
                : new[] { "सभासद प्रत (Customer Copy)" };

            byte[]? photoBytes = TryLoadPhotoBytes(_req.PrimaryPhotoBase64OrPath, _webRootPath);

            foreach (string copyLabel in copies)
            {
                container.Page(page =>
                {
                    page.Size(pageSize);
                    page.MarginHorizontal(14f);
                    page.MarginVertical(13f);
                    page.PageColor(Colors.White);
                    page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(8.9f).FontColor(CbsQuestPdfComponents.TextPrimary));

                    page.Content().Element(c => ComposeCopy(c, copyLabel, photoBytes));

                    page.Footer().Element(f =>
                    {
                        string receiptTag = CbsQuestPdfComponents.CleanMeta(_req.ReceiptNo);
                        CbsQuestPdfComponents.ComposeStandardFooter(f, San($"सुवर्ण तारण पावती - {receiptTag} | {copyLabel}"));
                    });
                });
            }
        }

        private void ComposeCopy(IContainer container, string copyLabel, byte[]? photoBytes)
        {
            container.Border(1.2f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Padding(10f).Column(col =>
            {
                // 1. Top Metadata Bar + Copy Badge
                col.Item().BorderBottom(0.6f).BorderColor("#CBD5E1").PaddingBottom(3f).Row(r =>
                {
                    r.RelativeItem().AlignLeft().AlignMiddle().Text(t =>
                    {
                        t.Span("रजि. नं. : ").SemiBold().FontSize(8.0f).FontColor(CbsQuestPdfComponents.TextMuted);
                        t.Span(CbsQuestPdfComponents.CleanMeta(_req.RegNo)).Style(QuestPdfFontHelper.NumericStyle(8.0f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                    });
                    r.AutoItem().AlignCenter().AlignMiddle()
                        .Border(0.7f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                        .Background(CbsQuestPdfComponents.TitleBadgeBg)
                        .PaddingHorizontal(8f).PaddingVertical(1.5f)
                        .Text(copyLabel).Bold().FontSize(7.2f).FontColor(CbsQuestPdfComponents.TextDark);
                    r.RelativeItem().AlignRight().AlignMiddle().Text(t =>
                    {
                        t.Span("रजि. दि. : ").SemiBold().FontSize(8.0f).FontColor(CbsQuestPdfComponents.TextMuted);
                        t.Span(CbsQuestPdfComponents.CleanMeta(CbsQuestPdfComponents.FmtDate(_req.RegDate)))
                            .Style(QuestPdfFontHelper.NumericStyle(8.0f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                    });
                });

                // Society Letterhead
                col.Item().PaddingTop(4f).AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(_req.SansthaName))
                    .Bold().FontSize(15.5f).FontColor(CbsQuestPdfComponents.TextDark);

                string addrLine = San(_req.AddressLine);
                if (!string.IsNullOrWhiteSpace(_req.Phone))
                {
                    addrLine = string.IsNullOrWhiteSpace(addrLine) ? $"फोन : {San(_req.Phone)}" : $"{addrLine}  |  फोन : {San(_req.Phone)}";
                }
                if (!string.IsNullOrWhiteSpace(addrLine))
                {
                    col.Item().PaddingTop(1f).AlignCenter().Text(addrLine).Medium().FontSize(9.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                }

                col.Item().PaddingTop(3f).AlignCenter()
                    .Border(0.7f).BorderColor(AmberBorder).Background(AmberBg)
                    .PaddingHorizontal(10f).PaddingVertical(1.5f)
                    .Text($"शाखा : {CbsQuestPdfComponents.CleanMeta(_req.BranchName)}")
                    .Bold().FontSize(8.8f).FontColor(AmberText);

                // 2. Title Banner
                col.Item().PaddingTop(6f).BorderTop(1.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).PaddingTop(5f).AlignCenter().Column(tc =>
                {
                    tc.Item().AlignCenter()
                        .Border(1.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                        .Background(CbsQuestPdfComponents.TitleBadgeBg)
                        .PaddingHorizontal(16f).PaddingVertical(3f)
                        .Text("सुवर्ण कर्ज तारण ठेव पावती व मूल्यांकन प्रमाणपत्र")
                        .Bold().FontSize(11.5f).FontColor(CbsQuestPdfComponents.TextDark);
                    tc.Item().PaddingTop(1.5f).AlignCenter()
                        .Text("(Gold Loan Collateral Deposit & Valuer Certificate)")
                        .SemiBold().FontSize(7.8f).FontColor(CbsQuestPdfComponents.TextMuted);
                });

                // 3. Metadata Grid + Right-Aligned ID-Size Gold Photo Box
                col.Item().PaddingTop(6f).Border(0.85f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Background("#FAFBFC").Padding(6f).Row(r =>
                    {
                        r.RelativeItem().Column(mc =>
                        {
                            mc.Item().Table(mt =>
                            {
                                mt.ColumnsDefinition(c =>
                                {
                                    c.RelativeColumn(1f);
                                    c.RelativeColumn(1f);
                                    c.RelativeColumn(1f);
                                });

                                MetaCell(mt, "पावती क्र. (Receipt No):", CbsQuestPdfComponents.CleanMeta(_req.ReceiptNo), true);
                                MetaCell(mt, "पावती दिनांक (Date):", CbsQuestPdfComponents.FmtDate(_req.ReceiptDate), true);
                                string accDisplay = !string.IsNullOrWhiteSpace(_req.LoanAccountNo)
                                    ? San(_req.LoanAccountNo)
                                    : (!string.IsNullOrWhiteSpace(_req.ApplicationNo) ? $"अर्ज: {San(_req.ApplicationNo)}" : "-");
                                MetaCell(mt, "कर्ज खाते / अर्ज क्र.:", accDisplay, true);

                                MetaCell(mt, "कर्ज योजना (Scheme):", CbsQuestPdfComponents.CleanMeta(_req.LoanSchemeName), false);
                                MetaCell(mt, "मोबाईल नंबर:", CbsQuestPdfComponents.CleanMeta(_req.MobileNo), true);
                                MetaCell(mt, "मंजूर मर्यादा / रक्कम:", $"₹ {CbsQuestPdfComponents.FmtAmt(_req.SanctionedAmount)}", true, CbsQuestPdfComponents.ReceiptHeaderText);
                            });

                            mc.Item().PaddingTop(4f).BorderTop(0.5f).BorderColor("#CBD5E1").PaddingTop(3f).Text(t =>
                            {
                                t.Span("कर्जदार सभासद नाव : ").SemiBold().FontSize(8.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                                t.Span(CbsQuestPdfComponents.CleanMeta(_req.BorrowerName)).Bold().FontSize(9.8f).FontColor(CbsQuestPdfComponents.TextDark);
                                if (!string.IsNullOrWhiteSpace(_req.CifNo))
                                    t.Span($"  [CIF: {San(_req.CifNo)}]").Style(QuestPdfFontHelper.NumericStyle(8.1f).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                                if (!string.IsNullOrWhiteSpace(_req.MemberCode))
                                    t.Span($"  [सभासद: {San(_req.MemberCode)}]").Style(QuestPdfFontHelper.NumericStyle(8.1f).SemiBold().FontColor(CbsQuestPdfComponents.TextMuted));
                            });

                            if (!string.IsNullOrWhiteSpace(_req.Address))
                            {
                                mc.Item().PaddingTop(1.5f).Text(t =>
                                {
                                    t.Span("पत्ता : ").SemiBold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextMuted);
                                    t.Span(San(_req.Address)).SemiBold().FontSize(8.4f).FontColor(CbsQuestPdfComponents.TextDark);
                                });
                            }
                        });

                        r.ConstantItem(8f);

                        // Right-aligned ID-size Gold Photo Box
                        r.ConstantItem(78f).Border(0.8f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                            .Background(Colors.White).Padding(3f).Column(pc =>
                            {
                                if (photoBytes != null)
                                {
                                    pc.Item().Height(82f).AlignCenter().AlignMiddle().Image(photoBytes).FitArea();
                                }
                                else
                                {
                                    pc.Item().Height(82f).Border(0.6f).BorderColor("#94A3B8")
                                        .Background("#F8FAFC").AlignCenter().AlignMiddle()
                                        .PaddingHorizontal(4f)
                                        .Text("सुवर्ण तारण\nफोटो")
                                        .SemiBold().FontSize(7.2f).FontColor("#64748B").AlignCenter();
                                }
                                pc.Item().PaddingTop(2f).AlignCenter()
                                    .Text("सुवर्ण तारण फोटो").Bold().FontSize(6.6f).FontColor(CbsQuestPdfComponents.TextDark);
                            });
                    });

                // 4. 9-Column Pledged Gold Ornaments Table
                col.Item().PaddingTop(7f).Border(1.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
                {
                    table.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(0.45f); // अ.क्र.
                        c.RelativeColumn(2.00f); // दागिन्याचे नाव
                        c.RelativeColumn(0.50f); // नग
                        c.RelativeColumn(0.90f); // ग्रॉस (g)
                        c.RelativeColumn(0.90f); // निव्वळ (g)
                        c.RelativeColumn(0.65f); // कॅरेट
                        c.RelativeColumn(0.90f); // दर/ग्रॅम ₹
                        c.RelativeColumn(1.20f); // सोनार मूल्यांकन ₹
                        c.RelativeColumn(1.30f); // शेरा / हॉलमार्क
                    });

                    table.Header(hdr =>
                    {
                        string[] headers =
                        {
                            "अ.क्र.", "दागिन्याचे नाव", "नग", "ग्रॉस (g)",
                            "निव्वळ (g)", "कॅरेट", "दर/ग्रॅम ₹", "सोनार मूल्यांकन ₹", "शेरा / हॉलमार्क"
                        };
                        string[] aligns = { "center", "left", "center", "right", "right", "center", "right", "right", "left" };
                        for (int i = 0; i < headers.Length; i++)
                        {
                            float lw = i == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                            string align = aligns[i];
                            string title = headers[i];
                            CbsQuestPdfComponents.StyledCell(
                                hdr.Cell(), lw, CbsQuestPdfComponents.ColDividerColor,
                                0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                c =>
                                {
                                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                                    box.Text(title).Bold().FontSize(8.3f).FontColor(CbsQuestPdfComponents.TextDark);
                                },
                                bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.5f, padV: 3f);
                        }
                    });

                    var items = _req.Items ?? new List<GoldPledgeReceiptPdfItemDto>();
                    if (items.Count == 0)
                    {
                        CbsQuestPdfComponents.StyledCell(
                            table.Cell().ColumnSpan(9), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                            0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text("कोणतेही सुवर्ण तारण दागिने जोडलेले नाहीत.")
                                .SemiBold().FontSize(7.8f).FontColor(CbsQuestPdfComponents.TextMuted),
                            padH: 4f, padV: 8f);
                    }
                    else
                    {
                        for (int i = 0; i < items.Count; i++)
                        {
                            var it = items[i];
                            string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                            int sr = it.SrNo > 0 ? it.SrNo : i + 1;

                            DataCell(table, 0f, sr.ToString(), "center", true, bg, false);
                            DataCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(it.OrnamentName), "left", false, bg, true);
                            DataCell(table, CbsQuestPdfComponents.DetailHairlineW, Math.Max(1, it.Quantity).ToString(), "center", true, bg, true);
                            DataCell(table, CbsQuestPdfComponents.DetailHairlineW, $"{FmtWt(it.GrossWeight)} g", "right", true, bg, false);
                            DataCell(table, CbsQuestPdfComponents.DetailHairlineW, $"{FmtWt(it.NetWeight)} g", "right", true, bg, true, AmberText);
                            DataCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(it.PurityText), "center", true, bg, false);
                            DataCell(table, CbsQuestPdfComponents.DetailHairlineW, it.GoldRatePerGram > 0 ? CbsQuestPdfComponents.FmtAmt(it.GoldRatePerGram) : "-", "right", true, bg, false);
                            DataCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.FmtAmt(it.Valuation), "right", true, bg, true);
                            DataCell(table, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.CleanMeta(it.Remarks), "left", false, bg, false);
                        }
                    }

                    // Totals Row
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(2), 0f, CbsQuestPdfComponents.ColDividerColor,
                        0f, CbsQuestPdfComponents.OuterBorderColor,
                        c => c.AlignRight().Text("एकूण (Total) :").Bold().FontSize(8.6f).FontColor(CbsQuestPdfComponents.TextDark),
                        topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 3f);

                    TotalCell(table, _req.TotalQuantity.ToString(), "center", CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.TextDark);
                    TotalCell(table, $"{FmtWt(_req.TotalGrossWeight)} g", "right", CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.TextDark);
                    TotalCell(table, $"{FmtWt(_req.TotalNetWeight)} g", "right", CbsQuestPdfComponents.TotalGrandBg, AmberText);
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(2), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                        0f, CbsQuestPdfComponents.OuterBorderColor,
                        c => c.AlignRight().Text("एकूण मूल्यांकन :").SemiBold().FontSize(7.2f).FontColor(CbsQuestPdfComponents.TextMuted),
                        topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3f, padV: 3f);
                    TotalCell(table, $"₹ {CbsQuestPdfComponents.FmtAmt(_req.OfficialValuation)}", "right", CbsQuestPdfComponents.ReceiptHeaderBg, CbsQuestPdfComponents.ReceiptHeaderText);
                    TotalCell(table, "-", "center", CbsQuestPdfComponents.TotalGrandBg, CbsQuestPdfComponents.TextMuted);
                });

                // 5. Marathi Words Valuation Strip
                col.Item().PaddingTop(6f).Border(0.75f).BorderColor(AmberBorder).Background(AmberBg)
                    .PaddingHorizontal(7f).PaddingVertical(4f).Row(r =>
                    {
                        r.RelativeItem().Text(t =>
                        {
                            t.Span("अक्षरी अधिकृत मूल्यांकन : ").Bold().FontSize(8.6f).FontColor(AmberText);
                            t.Span(CbsQuestPdfComponents.CleanMeta(_req.ValuationInWords)).Bold().FontSize(8.6f).FontColor(CbsQuestPdfComponents.TextDark).Underline();
                        });
                        r.AutoItem().AlignRight().Text($"[एकूण निव्वळ शुद्ध सोने : {FmtWt(_req.TotalNetWeight)} ग्रॅम]")
                            .Style(QuestPdfFontHelper.NumericStyle(8.4f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                    });

                // 6. Valuer Verification Strip
                col.Item().PaddingTop(5f).Border(0.7f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Background("#F8FAFC").PaddingHorizontal(7f).PaddingVertical(3.5f).Row(r =>
                    {
                        r.RelativeItem().Text(t =>
                        {
                            t.Span("अधिकृत सोनार / सराफ : ").SemiBold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextMuted);
                            t.Span(CbsQuestPdfComponents.CleanMeta(_req.PrimaryValuerName)).Bold().FontSize(8.4f).FontColor(CbsQuestPdfComponents.TextDark);
                        });
                        r.RelativeItem().AlignCenter().Text(t =>
                        {
                            t.Span("सराफ पावती / प्रमाणपत्र क्र. : ").SemiBold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextMuted);
                            t.Span(CbsQuestPdfComponents.CleanMeta(_req.PrimaryValuerReceiptNo))
                                .Style(QuestPdfFontHelper.NumericStyle(8.4f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        });
                        r.RelativeItem().AlignRight().Text(t =>
                        {
                            t.Span("मूल्यांकन दिनांक : ").SemiBold().FontSize(8.2f).FontColor(CbsQuestPdfComponents.TextMuted);
                            t.Span(CbsQuestPdfComponents.FmtDate(_req.PrimaryValuerDate))
                                .Style(QuestPdfFontHelper.NumericStyle(8.4f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        });
                    });

                // 7. Statutory 4-Point Terms & Conditions Box
                col.Item().PaddingTop(6f).Border(0.6f).BorderColor("#94A3B8").Background("#F8FAFC").Padding(6f).Column(tc =>
                {
                    tc.Item().Text("सुवर्ण तारण नियम, हमी व वैधानिक अटी:").Bold().FontSize(8.4f).FontColor(CbsQuestPdfComponents.TextDark).Underline();
                    string[] clauses =
                    {
                        "१. सदर तारण ठेवलेल्या सुवर्ण अलंकारांचे वजन व कॅरेट शुद्धता अधिकृत सराफ / व्हॅल्युअर यांच्या उपस्थितीत कर्जदारासमोर प्रमाणित केली आहे.",
                        "२. सदर सर्व सुवर्ण अलंकार संस्थेच्या सुरक्षित लॉकरमध्ये (Strong Room / Safe Locker) सीलबंद पाकिटात सुरक्षित ठेवण्यात आले आहेत.",
                        "३. कर्ज मुद्दल व संपूर्ण व्याज आणि इतर शुल्काची नियमित परतफेड पूर्ण झाल्यानंतरच तारण अलंकार प्रत्यक्ष कर्जदार सभासदास परत केले जातील.",
                        "४. कर्जदाराने ठरलेल्या मुदतीत कर्ज परतफेड न केल्यास किंवा मुदतवाढ न घेतल्यास संस्थेला कायदेशीर नोटीस देऊन दागिन्यांचा जाहीर लिलाव करण्याचा पूर्ण अधिकार राहील."
                    };
                    foreach (string clause in clauses)
                    {
                        tc.Item().PaddingTop(1.5f).Text(clause).FontSize(7.9f).LineHeight(1.28f).FontColor(CbsQuestPdfComponents.TextDark);
                    }
                });

                // 8. 4 Official Bank Signature Blocks
                col.Item().PaddingTop(20f).BorderTop(0.6f).BorderColor("#94A3B8").PaddingTop(18f).Row(r =>
                {
                    string[] sigs =
                    {
                        "कर्जदार सभासद स्वाक्षरी",
                        "अधिकृत सोनार / सराफ",
                        "रोखपाल / लिपिक स्वाक्षरी",
                        "शाखा व्यवस्थापक स्वाक्षरी"
                    };
                    foreach (string label in sigs)
                    {
                        r.RelativeItem().PaddingHorizontal(8f).BorderTop(0.85f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                            .PaddingTop(2.5f).AlignCenter().Text(label).Bold().FontSize(8.5f).FontColor(CbsQuestPdfComponents.TextDark);
                    }
                });
            });
        }

        private static void MetaCell(TableDescriptor table, string label, string value, bool numeric, string? valueColor = null)
        {
            table.Cell().PaddingRight(6f).PaddingBottom(3f).Column(c =>
            {
                c.Item().Text(label).SemiBold().FontSize(7.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                var st = numeric ? QuestPdfFontHelper.NumericStyle(8.9f) : QuestPdfFontHelper.DefaultStyle(8.9f);
                c.Item().Text(value).Style(st.Bold().FontColor(valueColor ?? CbsQuestPdfComponents.TextDark));
            });
        }

        private static void DataCell(TableDescriptor table, float lw, string text, string align, bool numeric, string? bg, bool bold, string? color = null)
        {
            var st = numeric ? QuestPdfFontHelper.NumericStyle(8.1f) : QuestPdfFontHelper.DefaultStyle(8.3f);
            st = bold ? st.Bold().FontColor(color ?? CbsQuestPdfComponents.TextPrimary) : st.FontColor(color ?? CbsQuestPdfComponents.TextPrimary);

            CbsQuestPdfComponents.StyledCell(
                table.Cell(), lw, CbsQuestPdfComponents.DetailHairlineColor,
                0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                c =>
                {
                    var box = align == "right" ? c.AlignRight() : align == "center" ? c.AlignCenter() : c.AlignLeft();
                    box.Text(text).Style(st);
                },
                bg: bg, padH: 2.5f, padV: 2.5f);
        }

        private static void TotalCell(TableDescriptor table, string text, string align, string bg, string color)
        {
            CbsQuestPdfComponents.StyledCell(
                table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                0f, CbsQuestPdfComponents.OuterBorderColor,
                c =>
                {
                    var box = align == "right" ? c.AlignRight() : c.AlignCenter();
                    box.Text(text).Style(QuestPdfFontHelper.NumericStyle(8.4f).Bold().FontColor(color));
                },
                topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: bg, padH: 2.5f, padV: 3f);
        }
    }
}
