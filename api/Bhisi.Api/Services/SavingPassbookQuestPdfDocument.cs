using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class SavingPassbookPdfTxDto
    {
        public int SrNo { get; set; }
        public string? DateText { get; set; }
        public string? Particulars { get; set; }
        public string? VoucherOrCheque { get; set; }
        public decimal Debit { get; set; }
        public decimal Credit { get; set; }
        public decimal Balance { get; set; }
    }

    public class SavingPassbookPdfRequestDto
    {
        // Society
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? ContactNo { get; set; }
        public string? BranchName { get; set; }

        // Mode & Page
        public string PrintMode { get; set; } = "statement"; // "cover" | "statement"
        public string StatementPrintType { get; set; } = "standard-cbs"; // "standard-cbs" | "passbook-booklet"
        public string Format { get; set; } = "A4"; // "A5" | "A4" | "Legal"
        public string Orientation { get; set; } = "portrait"; // "portrait" | "landscape"
        public string? FilterLabel { get; set; }
        public int StartingLine { get; set; } = 1;
        public string? IssueDateText { get; set; }

        // Account / KYC
        public string? AccountNo { get; set; }
        public string? OldAccountNo { get; set; }
        public string? CifNo { get; set; }
        public string? CustomerName { get; set; }
        public string? CustomerNameEng { get; set; }
        public string? Address { get; set; }
        public string? MobileNo { get; set; }
        public string? AadhaarNo { get; set; }
        public string? PanNo { get; set; }
        public string? OpeningDateText { get; set; }
        public string? SchemeName { get; set; }
        public decimal InterestRate { get; set; }
        public decimal MinimumBalance { get; set; }
        public string? NomineeDisplay { get; set; }
        public string? JointHoldersDisplay { get; set; }
        public decimal CurrentBalance { get; set; }

        // Statement Data
        public List<SavingPassbookPdfTxDto> Transactions { get; set; } = new();
        public decimal TotalDebit { get; set; }
        public decimal TotalCredit { get; set; }
        public decimal ClosingBalance { get; set; }
    }

    /// <summary>
    /// Executive banking QuestPDF document for Saving Deposit Passbook (बचत ठेव पासबुक):
    /// - Mode 1: Cover Page (मुखपृष्ठ) on A5 Portrait / A4 Portrait with soft pastel badge
    /// - Mode 2: Physical Dot-Matrix Booklet Passbook (borderless exact 7.5mm rows)
    /// - Mode 3: Standard CBS Passbook Statement (A4/A5/Legal) with executive header &amp; totals
    /// </summary>
    public class SavingPassbookQuestPdfDocument : IDocument
    {
        private readonly SavingPassbookPdfRequestDto _req;

        private const string PositiveCardBg = "#F0FDF4";
        private const string WarnTextColor = "#92400E";

        public SavingPassbookQuestPdfDocument(SavingPassbookPdfRequestDto req)
        {
            _req = req;
        }

        public DocumentMetadata GetMetadata() => DocumentMetadata.Default;

        private static string San(string? val) => QuestPdfFontHelper.SanitizePdfText(val);

        private static string FmtCellAmt(decimal val) =>
            val == 0m ? "-" : CbsQuestPdfComponents.FmtAmt(val);

        private PageSize ResolvePageSize(out bool isA5, out bool isPortrait)
        {
            string fmt = (_req.Format ?? "A4").Trim();
            isA5 = string.Equals(fmt, "A5", StringComparison.OrdinalIgnoreCase);
            bool isLegal = string.Equals(fmt, "Legal", StringComparison.OrdinalIgnoreCase);
            isPortrait = !string.Equals(_req.Orientation?.Trim(), "landscape", StringComparison.OrdinalIgnoreCase);

            var baseSize = isA5 ? PageSizes.A5 : isLegal ? PageSizes.Legal : PageSizes.A4;
            return isPortrait ? baseSize.Portrait() : baseSize.Landscape();
        }

        public void Compose(IDocumentContainer container)
        {
            var pageSize = ResolvePageSize(out bool isA5, out bool isPortrait);
            bool isCover = string.Equals(_req.PrintMode?.Trim(), "cover", StringComparison.OrdinalIgnoreCase);
            bool isBooklet = !isCover && string.Equals(_req.StatementPrintType?.Trim(), "passbook-booklet", StringComparison.OrdinalIgnoreCase);

            if (isCover)
            {
                ComposeCoverPage(container, pageSize, isA5);
            }
            else if (isBooklet)
            {
                ComposeBookletLines(container, pageSize);
            }
            else
            {
                ComposeStandardStatement(container, pageSize, isA5, isPortrait);
            }
        }

        // =========================================================================
        // MODE 1: PASSBOOK COVER PAGE (मुखपृष्ठ)
        // =========================================================================
        private void ComposeCoverPage(IDocumentContainer container, PageSize pageSize, bool isA5)
        {
            float margin = isA5 ? 10f : 16f;
            float baseFont = isA5 ? 8.0f : 9.4f;
            float titleFont = isA5 ? 13.0f : 16.0f;
            float badgeFont = isA5 ? 9.0f : 10.6f;
            float addrFont = isA5 ? 7.6f : 9.0f;
            float rowPadV = isA5 ? 2.4f : 4.2f;
            float photoW = isA5 ? 76f : 98f;
            float photoH = isA5 ? 92f : 118f;
            float sigW = isA5 ? 84f : 108f;
            float sigH = isA5 ? 42f : 56f;
            float sealGapH = isA5 ? 28f : 42f;
            float noteFont = isA5 ? 7.0f : 8.3f;

            string schemeDisplay = CbsQuestPdfComponents.CleanMeta(_req.SchemeName ?? "सर्वसाधारण बचत ठेव");
            if (_req.InterestRate > 0m)
            {
                schemeDisplay = $"{schemeDisplay} ({_req.InterestRate.ToString("0.##", CbsQuestPdfComponents.IndianCulture)}% प्रति वर्ष)";
            }

            var kycTextParts = new List<string>();
            if (!string.IsNullOrWhiteSpace(_req.AadhaarNo)) kycTextParts.Add($"Aadhaar: {San(_req.AadhaarNo)}");
            if (!string.IsNullOrWhiteSpace(_req.PanNo)) kycTextParts.Add($"PAN: {San(_req.PanNo)}");
            string kycDisplay = kycTextParts.Count > 0 ? string.Join(" | ", kycTextParts) : "-";

            var regParts = new List<string>();
            if (!string.IsNullOrWhiteSpace(_req.RegNo) && _req.RegNo != "-") regParts.Add($"नोंदणी क्र.: {San(_req.RegNo)}");
            if (!string.IsNullOrWhiteSpace(_req.RegDate) && _req.RegDate != "-") regParts.Add($"दि.: {San(_req.RegDate)}");
            if (!string.IsNullOrWhiteSpace(_req.ContactNo)) regParts.Add($"फोन: {San(_req.ContactNo)}");
            if (!string.IsNullOrWhiteSpace(_req.BranchName)) regParts.Add($"शाखा: {San(_req.BranchName)}");

            container.Page(page =>
            {
                page.Size(pageSize);
                page.Margin(margin);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.DefaultStyle(baseFont).FontColor(CbsQuestPdfComponents.TextPrimary));

                page.Content().Border(1.2f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                    .Padding(isA5 ? 10f : 14f)
                    .Column(col =>
                    {
                        // Header Block
                        col.Item().BorderBottom(1.1f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                            .PaddingBottom(isA5 ? 6f : 9f)
                            .Column(hdr =>
                            {
                                hdr.Item().AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(_req.SansthaName))
                                    .Bold().FontSize(titleFont).FontColor(CbsQuestPdfComponents.TextDark);

                                if (!string.IsNullOrWhiteSpace(_req.AddressLine))
                                {
                                    hdr.Item().PaddingTop(1.5f).AlignCenter().Text(San(_req.AddressLine))
                                        .FontSize(addrFont).FontColor(CbsQuestPdfComponents.TextPrimary);
                                }

                                if (regParts.Count > 0)
                                {
                                    hdr.Item().PaddingTop(1.5f).AlignCenter().Text(string.Join("  |  ", regParts))
                                        .FontSize(addrFont - 0.5f).FontColor(CbsQuestPdfComponents.TextMuted);
                                }

                                hdr.Item().PaddingTop(isA5 ? 5f : 7f).AlignCenter()
                                    .Border(1.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                                    .Background(CbsQuestPdfComponents.TitleBadgeBg)
                                    .PaddingHorizontal(isA5 ? 12f : 16f).PaddingVertical(isA5 ? 2.5f : 3.5f)
                                    .Text("बचत ठेव पासबुक (SAVING PASSBOOK)")
                                    .Bold().FontSize(badgeFont).FontColor(CbsQuestPdfComponents.TextDark);
                            });

                        // Main 2-Column Body: KYC Table + Photo/Sign Boxes
                        col.Item().PaddingTop(isA5 ? 7f : 10f).Row(bodyRow =>
                        {
                            bodyRow.RelativeItem(3.15f).PaddingRight(isA5 ? 8f : 12f).Table(t =>
                            {
                                t.ColumnsDefinition(c =>
                                {
                                    c.ConstantColumn(isA5 ? 102f : 138f);
                                    c.RelativeColumn();
                                });

                                void AddCoverRow(string label, Action<IContainer> renderValue)
                                {
                                    t.Cell().BorderBottom(0.45f).BorderColor("#CBD5E1")
                                        .PaddingVertical(rowPadV).PaddingRight(4f)
                                        .Text(label).SemiBold().FontSize(baseFont - 0.2f).FontColor(CbsQuestPdfComponents.TextMuted);
                                    t.Cell().BorderBottom(0.45f).BorderColor("#CBD5E1")
                                        .PaddingVertical(rowPadV)
                                        .Element(renderValue);
                                }

                                AddCoverRow("बचत खाते क्रमांक :", v => v.Text(txt =>
                                {
                                    txt.Span(CbsQuestPdfComponents.CleanMeta(_req.AccountNo))
                                        .Style(QuestPdfFontHelper.NumericStyle(baseFont + 1.0f).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                    if (!string.IsNullOrWhiteSpace(_req.OldAccountNo))
                                    {
                                        txt.Span($"  (जुने: {San(_req.OldAccountNo)})")
                                            .Style(QuestPdfFontHelper.NumericStyle(baseFont - 0.3f).Bold().FontColor(WarnTextColor));
                                    }
                                }));

                                AddCoverRow("खातेदार ओळख (CIF) :", v =>
                                    v.Text(CbsQuestPdfComponents.CleanMeta(_req.CifNo))
                                        .Style(QuestPdfFontHelper.NumericStyle(baseFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)));

                                AddCoverRow("खातेदाराचे नाव :", v =>
                                    v.Text(CbsQuestPdfComponents.CleanMeta(_req.CustomerName))
                                        .Bold().FontSize(baseFont + 0.5f).FontColor(CbsQuestPdfComponents.TextDark));

                                if (!string.IsNullOrWhiteSpace(_req.CustomerNameEng))
                                {
                                    AddCoverRow("Name in English :", v =>
                                        v.Text(San(_req.CustomerNameEng).ToUpperInvariant())
                                            .SemiBold().FontSize(baseFont - 0.2f).FontColor(CbsQuestPdfComponents.TextPrimary));
                                }

                                AddCoverRow("पत्ता (Address) :", v =>
                                    v.Text(CbsQuestPdfComponents.CleanMeta(_req.Address))
                                        .FontSize(baseFont - 0.2f).FontColor(CbsQuestPdfComponents.TextPrimary));

                                AddCoverRow("मोबाईल क्रमांक :", v =>
                                    v.Text(CbsQuestPdfComponents.CleanMeta(_req.MobileNo))
                                        .Style(QuestPdfFontHelper.NumericStyle(baseFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)));

                                AddCoverRow("आधार / पॅन क्रमांक :", v =>
                                    v.Text(kycDisplay)
                                        .Style(QuestPdfFontHelper.NumericStyle(baseFont - 0.2f).FontColor(CbsQuestPdfComponents.TextPrimary)));

                                AddCoverRow("खाते उघडल्याचा दिनांक :", v =>
                                    v.Text(CbsQuestPdfComponents.FmtDate(_req.OpeningDateText))
                                        .Style(QuestPdfFontHelper.NumericStyle(baseFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)));

                                AddCoverRow("बचत योजना व व्याजदर :", v =>
                                    v.Text(schemeDisplay)
                                        .Bold().FontSize(baseFont).FontColor(CbsQuestPdfComponents.TextDark));

                                AddCoverRow("किमान शिल्लक मर्यादा :", v =>
                                    v.Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.MinimumBalance)}")
                                        .Style(QuestPdfFontHelper.NumericStyle(baseFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)));

                                AddCoverRow("वारसदार (Nominee) :", v =>
                                    v.Text(string.IsNullOrWhiteSpace(_req.NomineeDisplay) ? "नोंद नाही" : San(_req.NomineeDisplay))
                                        .Bold().FontSize(baseFont).FontColor(CbsQuestPdfComponents.TextDark));

                                if (!string.IsNullOrWhiteSpace(_req.JointHoldersDisplay))
                                {
                                    AddCoverRow("संयुक्त खातेदार (Joint) :", v =>
                                        v.Text(San(_req.JointHoldersDisplay))
                                            .SemiBold().FontSize(baseFont - 0.2f).FontColor(CbsQuestPdfComponents.TextPrimary));
                                }
                            });

                            bodyRow.ConstantItem(sigW + 4f).Column(rightCol =>
                            {
                                rightCol.Item().AlignCenter().Width(photoW).Height(photoH)
                                    .Border(1.0f).BorderColor("#64748B")
                                    .Background(CbsQuestPdfComponents.TotalSubBg)
                                    .AlignCenter().AlignMiddle()
                                    .Column(ph =>
                                    {
                                        ph.Item().AlignCenter().Text("खातेदाराचा फोटो").Bold().FontSize(baseFont - 0.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                                        ph.Item().PaddingTop(1f).AlignCenter().Text("(Passport Photo)").FontSize(baseFont - 1.3f).FontColor(CbsQuestPdfComponents.TextMuted);
                                    });

                                rightCol.Item().PaddingTop(isA5 ? 10f : 14f).AlignCenter().Width(sigW).Height(sigH)
                                    .Border(1.0f).BorderColor("#64748B")
                                    .AlignBottom().PaddingHorizontal(4f).PaddingBottom(3f)
                                    .Column(sg =>
                                    {
                                        sg.Item().BorderTop(0.6f).BorderColor("#94A3B8").PaddingTop(2f)
                                            .AlignCenter().Text("खातेदाराची स्वाक्षरी").Bold().FontSize(baseFont - 1.0f).FontColor(CbsQuestPdfComponents.TextMuted);
                                    });
                            });
                        });

                        // Authorization / Seal Row
                        col.Item().PaddingTop(isA5 ? 10f : 18f)
                            .BorderTop(1.0f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                            .PaddingTop(isA5 ? 6f : 10f)
                            .Row(auth =>
                            {
                                auth.RelativeItem().AlignCenter().Column(c =>
                                {
                                    c.Item().Height(sealGapH).AlignCenter().AlignMiddle()
                                        .Text("[शाखा शिक्का]").Italic().FontSize(baseFont - 0.6f).FontColor("#94A3B8");
                                    c.Item().PaddingHorizontal(8f).BorderTop(0.8f).BorderColor(CbsQuestPdfComponents.TextMuted)
                                        .PaddingTop(2f).AlignCenter().Text("संस्थेचा अधिकृत शिक्का").Bold().FontSize(baseFont - 0.2f).FontColor(CbsQuestPdfComponents.TextDark);
                                });

                                auth.RelativeItem().AlignCenter().AlignMiddle().Column(c =>
                                {
                                    c.Item().AlignCenter().Text("पासबुक जारी दिनांक:").SemiBold().FontSize(baseFont - 0.6f).FontColor(CbsQuestPdfComponents.TextMuted);
                                    c.Item().PaddingTop(1f).AlignCenter()
                                        .Text(CbsQuestPdfComponents.FmtDate(_req.IssueDateText))
                                        .Style(QuestPdfFontHelper.NumericStyle(baseFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                                });

                                auth.RelativeItem().AlignCenter().Column(c =>
                                {
                                    c.Item().Height(sealGapH);
                                    c.Item().PaddingHorizontal(8f).BorderTop(0.8f).BorderColor(CbsQuestPdfComponents.TextMuted)
                                        .PaddingTop(2f).AlignCenter().Text("शाखा व्यवस्थापक / अधिकृत स्वाक्षरी").Bold().FontSize(baseFont - 0.2f).FontColor(CbsQuestPdfComponents.TextDark);
                                });
                            });

                        // Important Instructions
                        col.Item().PaddingTop(isA5 ? 8f : 14f)
                            .BorderTop(0.6f).BorderColor("#CBD5E1")
                            .Background(CbsQuestPdfComponents.TotalSubBg)
                            .PaddingHorizontal(6f).PaddingVertical(isA5 ? 4f : 6f)
                            .Column(note =>
                            {
                                note.Item().Text("खातेदारांसाठी महत्त्वाच्या सूचना:").Bold().FontSize(noteFont + 0.3f).FontColor(CbsQuestPdfComponents.TextDark);
                                note.Item().PaddingTop(1.5f).Text("१. संस्थेत प्रत्येक देवाणघेवाणीच्या वेळी हे पासबुक सादर करणे बंधनकारक आहे.").FontSize(noteFont).FontColor(CbsQuestPdfComponents.TextPrimary);
                                note.Item().PaddingTop(1f).Text("२. पासबुकमधील व्यवहारांची नोंद तपासून काही विसंगती आढळल्यास तात्काळ व्यवस्थापकांच्या निदर्शनास आणावी.").FontSize(noteFont).FontColor(CbsQuestPdfComponents.TextPrimary);
                                note.Item().PaddingTop(1f).Text("३. पासबुक गहाळ झाल्यास शाखेत लेखी कळवून रीतसर नवीन पासबुक मिळवावे.").FontSize(noteFont).FontColor(CbsQuestPdfComponents.TextPrimary);
                            });
                    });
            });
        }

        // =========================================================================
        // MODE 2: PHYSICAL DOT-MATRIX BOOKLET (no headers/footers/borders, 7.5mm rows)
        // =========================================================================
        private void ComposeBookletLines(IDocumentContainer container, PageSize pageSize)
        {
            int offsetLines = Math.Clamp(_req.StartingLine - 1, 0, 25);
            var txs = _req.Transactions ?? new List<SavingPassbookPdfTxDto>();

            container.Page(page =>
            {
                page.Size(pageSize);
                page.MarginHorizontal(8f, Unit.Millimetre);
                page.MarginVertical(8f, Unit.Millimetre);
                page.PageColor(Colors.White);
                page.DefaultTextStyle(QuestPdfFontHelper.NumericStyle(9.0f).FontColor(Colors.Black));

                page.Content().Table(table =>
                {
                    table.ColumnsDefinition(c =>
                    {
                        c.RelativeColumn(1.30f); // Date
                        c.RelativeColumn(3.30f); // Particulars
                        c.RelativeColumn(1.20f); // Voucher / Chq
                        c.RelativeColumn(1.40f); // Dr
                        c.RelativeColumn(1.40f); // Cr
                        c.RelativeColumn(1.40f); // Balance
                    });

                    for (int i = 0; i < offsetLines; i++)
                    {
                        table.Cell().ColumnSpan(6).Height(7.5f, Unit.Millimetre);
                    }

                    foreach (var tx in txs)
                    {
                        table.Cell().Height(7.5f, Unit.Millimetre).AlignMiddle().PaddingRight(2f)
                            .Text(CbsQuestPdfComponents.CleanMeta(tx.DateText)).Style(QuestPdfFontHelper.NumericStyle(9.0f));
                        table.Cell().Height(7.5f, Unit.Millimetre).AlignMiddle().PaddingRight(2f)
                            .Text(CbsQuestPdfComponents.CleanMeta(tx.Particulars)).FontSize(8.8f);
                        table.Cell().Height(7.5f, Unit.Millimetre).AlignMiddle().AlignCenter().PaddingRight(2f)
                            .Text(CbsQuestPdfComponents.CleanMeta(tx.VoucherOrCheque)).Style(QuestPdfFontHelper.NumericStyle(8.4f));
                        table.Cell().Height(7.5f, Unit.Millimetre).AlignMiddle().AlignRight().PaddingRight(2f)
                            .Text(tx.Debit > 0m ? CbsQuestPdfComponents.FmtAmt(tx.Debit) : string.Empty).Style(QuestPdfFontHelper.NumericStyle(9.0f));
                        table.Cell().Height(7.5f, Unit.Millimetre).AlignMiddle().AlignRight().PaddingRight(2f)
                            .Text(tx.Credit > 0m ? CbsQuestPdfComponents.FmtAmt(tx.Credit) : string.Empty).Style(QuestPdfFontHelper.NumericStyle(9.0f));
                        table.Cell().Height(7.5f, Unit.Millimetre).AlignMiddle().AlignRight()
                            .Text(CbsQuestPdfComponents.FmtAmt(tx.Balance)).Style(QuestPdfFontHelper.NumericStyle(9.0f).Bold());
                    }
                });
            });
        }

        // =========================================================================
        // MODE 3: STANDARD CBS PASSBOOK STATEMENT
        // =========================================================================
        private void ComposeStandardStatement(IDocumentContainer container, PageSize pageSize, bool isA5, bool isPortrait)
        {
            float marginH = isA5 ? 8f : isPortrait ? 11f : 13f;
            float marginV = isA5 ? 8f : 10f;
            float headerFont = isA5 ? 7.2f : isPortrait ? 8.6f : 9.0f;
            float bodyFont = isA5 ? 7.0f : isPortrait ? 8.4f : 8.8f;
            float numFont = isA5 ? 6.8f : isPortrait ? 8.1f : 8.5f;

            int offsetLines = Math.Clamp(_req.StartingLine - 1, 0, 25);
            string accountNo = CbsQuestPdfComponents.CleanMeta(_req.AccountNo);
            string filterLabel = CbsQuestPdfComponents.CleanMeta(_req.FilterLabel ?? "सर्व व्यवहार नोंदी");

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
                        San(_req.AddressLine),
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "मुख्य शाखा",
                        "बचत ठेव पासबुक (SAVING PASSBOOK)",
                        "खाते क्र.",
                        accountNo,
                        "नोंदी",
                        filterLabel
                    );
                });

                page.Content().PaddingTop(4f).Column(col =>
                {
                    col.Item().Element(s => ComposeStatementSummaryCard(s, bodyFont, numFont));

                    col.Item().PaddingTop(4f).Element(t => ComposeStatementTable(t, headerFont, bodyFont, numFont, offsetLines));

                    col.Item().PaddingTop(4f).Element(cb =>
                        CbsQuestPdfComponents.ComposeClosingBanner(
                            cb,
                            San($"एकूण नावे : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDebit)}  |  एकूण जमा : ₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCredit)}  |  अखेर शिल्लक : ₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}")));

                    col.Item().Element(s => ComposeStatementSignatures(s, isA5));
                });

                page.Footer().Element(f =>
                {
                    CbsQuestPdfComponents.ComposeStandardFooter(f, San($"बचत ठेव पासबुक - {accountNo} | {filterLabel}"));
                });
            });
        }

        private void ComposeStatementSummaryCard(IContainer container, float bodyFont, float numFont)
        {
            float labelFont = Math.Max(6.4f, bodyFont - 1.3f);
            string schemeDisplay = CbsQuestPdfComponents.CleanMeta(_req.SchemeName ?? "बचत ठेव");
            if (_req.InterestRate > 0m)
            {
                schemeDisplay = $"{schemeDisplay} ({_req.InterestRate.ToString("0.##", CbsQuestPdfComponents.IndianCulture)}%)";
            }

            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
            {
                t.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(1.25f);
                    c.RelativeColumn(1.65f);
                    c.RelativeColumn(1.25f);
                    c.RelativeColumn(1.15f);
                    c.RelativeColumn(1.10f);
                });

                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("बचत खाते क्र.").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(CbsQuestPdfComponents.CleanMeta(_req.AccountNo))
                            .Style(QuestPdfFontHelper.NumericStyle(numFont).Bold().FontColor(CbsQuestPdfComponents.TextDark));
                        if (!string.IsNullOrWhiteSpace(_req.OldAccountNo))
                        {
                            col.Item().Text($"(जुने: {San(_req.OldAccountNo)})")
                                .Style(QuestPdfFontHelper.NumericStyle(labelFont).Bold().FontColor(WarnTextColor));
                        }
                    }),
                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 2.2f);

                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("खातेदार व CIF").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(CbsQuestPdfComponents.CleanMeta(_req.CustomerName))
                            .Bold().FontSize(bodyFont - 0.1f).FontColor(CbsQuestPdfComponents.TextDark);
                        if (!string.IsNullOrWhiteSpace(_req.CifNo))
                        {
                            col.Item().Text($"CIF: {San(_req.CifNo)}")
                                .Style(QuestPdfFontHelper.NumericStyle(labelFont).FontColor(CbsQuestPdfComponents.TextMuted));
                        }
                    }),
                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 2.2f);

                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("योजना व व्याजदर").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(schemeDisplay)
                            .Bold().FontSize(bodyFont - 0.1f).FontColor(CbsQuestPdfComponents.TextDark);
                    }),
                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 2.2f);

                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.Column(col =>
                    {
                        col.Item().Text("वारसदार (Nominee)").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().Text(string.IsNullOrWhiteSpace(_req.NomineeDisplay) ? "-" : San(_req.NomineeDisplay))
                            .SemiBold().FontSize(bodyFont - 0.1f).FontColor(CbsQuestPdfComponents.TextDark);
                    }),
                    bg: CbsQuestPdfComponents.TotalSubBg, padH: 3.5f, padV: 2.2f);

                CbsQuestPdfComponents.StyledCell(
                    t.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Column(col =>
                    {
                        col.Item().AlignRight().Text("चालू शिल्लक बाकी").SemiBold().FontSize(labelFont).FontColor(CbsQuestPdfComponents.TextMuted);
                        col.Item().AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}")
                            .Style(QuestPdfFontHelper.NumericStyle(numFont + 0.5f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText));
                    }),
                    bg: PositiveCardBg, padH: 3.5f, padV: 2.2f);
            });
        }

        private void ComposeStatementTable(IContainer container, float hFont, float bFont, float nFont, int offsetLines)
        {
            container.Border(0.9f).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(table =>
            {
                table.ColumnsDefinition(c =>
                {
                    c.RelativeColumn(0.55f); // अ.क्र.
                    c.RelativeColumn(1.15f); // दिनांक
                    c.RelativeColumn(3.10f); // तपशील
                    c.RelativeColumn(1.20f); // व्हाउचर / चेक
                    c.RelativeColumn(1.30f); // नावे (Dr)
                    c.RelativeColumn(1.30f); // जमा (Cr)
                    c.RelativeColumn(1.40f); // शिल्लक
                });

                table.Header(hdr =>
                {
                    string[] headers =
                    {
                        "अ.क्र.", "दिनांक", "तपशील (Particulars)", "व्हाउचर / चेक",
                        "नावे (Dr ₹)", "जमा (Cr ₹)", "शिल्लक (₹)"
                    };
                    string[] aligns = { "center", "center", "left", "center", "right", "right", "right" };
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
                                box.Text(title).Bold().FontSize(hFont).FontColor(CbsQuestPdfComponents.TextDark);
                            },
                            bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 2.5f, padV: 1.8f);
                    }
                });

                for (int i = 0; i < offsetLines; i++)
                {
                    int lineNum = i + 1;
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(7), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.3f, "#E2E8F0",
                        c => c.AlignCenter().Text($"[ ओळ {lineNum} - आधी छापलेली ओळ ]")
                            .Italic().FontSize(Math.Max(6.4f, bFont - 1.0f)).FontColor("#94A3B8"),
                        bg: "#F8FAFC", padH: 3f, padV: 1.8f);
                }

                var txs = _req.Transactions ?? new List<SavingPassbookPdfTxDto>();
                if (txs.Count == 0)
                {
                    CbsQuestPdfComponents.StyledCell(
                        table.Cell().ColumnSpan(7), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                        0.4f, CbsQuestPdfComponents.DetailHairlineColor,
                        c => c.AlignCenter().Text("या खात्यावर निवडलेल्या निकषानुसार कोणतेही व्यवहार आढळले नाहीत.")
                            .SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextMuted),
                        padH: 4f, padV: 10f);
                }
                else
                {
                    for (int i = 0; i < txs.Count; i++)
                    {
                        var tx = txs[i];
                        string? bg = i % 2 == 1 ? "#FAFBFC" : null;
                        int sr = tx.SrNo > 0 ? tx.SrNo : i + 1;

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), 0f, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(sr.ToString())
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 2f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(tx.DateText))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).FontColor(CbsQuestPdfComponents.TextPrimary)),
                            bg: bg, padH: 2.2f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(tx.Particulars))
                                .SemiBold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                            bg: bg, padH: 3f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignCenter().Text(CbsQuestPdfComponents.CleanMeta(tx.VoucherOrCheque))
                                .Style(QuestPdfFontHelper.NumericStyle(Math.Max(6.4f, nFont - 0.5f)).FontColor(CbsQuestPdfComponents.TextMuted)),
                            bg: bg, padH: 2.2f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(FmtCellAmt(tx.Debit))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold()
                                    .FontColor(tx.Debit > 0m ? CbsQuestPdfComponents.PaymentHeaderText : CbsQuestPdfComponents.TextDash)),
                            bg: bg, padH: 2.5f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(FmtCellAmt(tx.Credit))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold()
                                    .FontColor(tx.Credit > 0m ? CbsQuestPdfComponents.ReceiptHeaderText : CbsQuestPdfComponents.TextDash)),
                            bg: bg, padH: 2.5f, padV: 1.0f);

                        CbsQuestPdfComponents.StyledCell(
                            table.Cell(), CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                            0.35f, CbsQuestPdfComponents.DetailHairlineColor,
                            c => c.AlignRight().Text(CbsQuestPdfComponents.FmtAmt(tx.Balance))
                                .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.TextDark)),
                            bg: bg, padH: 2.5f, padV: 1.0f);
                    }
                }

                // Totals Row
                CbsQuestPdfComponents.StyledCell(
                    table.Cell().ColumnSpan(4), 0f, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text("एकूण व्यवहार बेरीज / अखेर शिल्लक :").Bold().FontSize(bFont).FontColor(CbsQuestPdfComponents.TextDark),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 3.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalDebit)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.PaymentHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.TotalCredit)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.TotalGrandBg, padH: 2.5f, padV: 1.8f);

                CbsQuestPdfComponents.StyledCell(
                    table.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor,
                    0f, CbsQuestPdfComponents.OuterBorderColor,
                    c => c.AlignRight().Text($"₹ {CbsQuestPdfComponents.FmtAmt(_req.ClosingBalance)}")
                        .Style(QuestPdfFontHelper.NumericStyle(nFont + 0.3f).Bold().FontColor(CbsQuestPdfComponents.ReceiptHeaderText)),
                    topWidth: 1.0f, topColor: CbsQuestPdfComponents.OuterBorderColor, bg: CbsQuestPdfComponents.ReceiptHeaderBg, padH: 2.5f, padV: 1.8f);
            });
        }

        private static void ComposeStatementSignatures(IContainer container, bool isA5)
        {
            string[] labels =
            {
                "लिपिक / रोखपाल",
                "लेखापाल / तपासनीस",
                "शाखा व्यवस्थापक"
            };

            container.PaddingTop(isA5 ? 18f : 22f).PaddingHorizontal(isA5 ? 8f : 20f).Row(r =>
            {
                foreach (var label in labels)
                {
                    r.RelativeItem().PaddingHorizontal(isA5 ? 6f : 14f).BorderTop(0.9f).BorderColor(CbsQuestPdfComponents.TextMuted)
                        .PaddingTop(3f).AlignCenter().Text(label).Bold().FontSize(isA5 ? 8.2f : 9.8f).FontColor(CbsQuestPdfComponents.TextDark);
                }
            });
        }
    }
}
