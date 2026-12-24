using System;
using System.Collections.Generic;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace Bhisi.Api.Services
{
    public class MisKeyValuePdfDto
    {
        public string? Label { get; set; }
        public string? Value { get; set; }
    }

    public class MisSectionPdfDto
    {
        public string? SectionTitle { get; set; }
        public List<MisKeyValuePdfDto> Rows { get; set; } = new();
        public List<string> TableHeaders { get; set; } = new();
        public List<List<string>> TableRows { get; set; } = new();
    }

    public class RegulatoryMisPdfRequestDto
    {
        public string? SansthaName { get; set; }
        public string? AddressLine { get; set; }
        public string? RegNo { get; set; }
        public string? RegDate { get; set; }
        public string? BranchName { get; set; }
        public string? FinancialYear { get; set; }
        public string? AsOnDate { get; set; }
        public bool IsLocked { get; set; }
        public List<MisSectionPdfDto> Sections { get; set; } = new();
        public string? DeclarationText { get; set; }
        public string? SignatoryName { get; set; }
        public string? SignatoryDesignation { get; set; }
        public string? DeclarationDate { get; set; }
        public string Format { get; set; } = "A4";
        public string Orientation { get; set; } = "portrait";
    }

    /// <summary>
    /// Executive QuestPDF document for सहकार आयुक्त वैधानिक एम.आय.एस. विवरणपत्र (7-Section Regulatory MIS Return).
    /// </summary>
    public class RegulatoryMisQuestPdfDocument : IDocument
    {
        private readonly RegulatoryMisPdfRequestDto _req;

        public RegulatoryMisQuestPdfDocument(RegulatoryMisPdfRequestDto req)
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

            float marginH = isPortrait ? 16f : 20f;
            float headerFont = 8.8f;
            float bodyFont = 8.7f;

            string fy = CbsQuestPdfComponents.CleanMeta(_req.FinancialYear);
            string asOn = CbsQuestPdfComponents.FmtDate(_req.AsOnDate);
            string? lockBanner = _req.IsLocked ? null : "मसुदा अहवाल (DRAFT) — अंतिम संपादन व लॉक करणे बाकी आहे.";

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
                        _req.AddressLine ?? string.Empty,
                        _req.RegNo ?? "-",
                        _req.RegDate ?? "-",
                        _req.BranchName ?? "सर्व शाखा एकत्रित",
                        "वैधानिक एम.आय.एस. विवरणपत्र (MIS)",
                        "आर्थिक वर्ष",
                        fy,
                        "अखेर दिनांक",
                        asOn,
                        lockBanner
                    );
                });

                page.Content().PaddingTop(6).Column(col =>
                {
                    foreach (var sec in _req.Sections)
                    {
                        col.Item().PaddingTop(5).Column(sc =>
                        {
                            // Section Key-Value Grid (4 cols = 2 pairs per row)
                            if (sec.Rows.Count > 0)
                            {
                                sc.Item().Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
                                {
                                    t.ColumnsDefinition(c =>
                                    {
                                        c.RelativeColumn(1.45f);
                                        c.RelativeColumn(1.05f);
                                        c.RelativeColumn(1.45f);
                                        c.RelativeColumn(1.05f);
                                    });

                                    CbsQuestPdfComponents.StyledCell(
                                        t.Cell().ColumnSpan(4), 0f, CbsQuestPdfComponents.OuterBorderColor,
                                        0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                        c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(sec.SectionTitle)).Bold().FontSize(bodyFont + 0.3f).FontColor(CbsQuestPdfComponents.TextDark),
                                        bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 5f, padV: 2.5f
                                    );

                                    for (int i = 0; i < sec.Rows.Count; i += 2)
                                    {
                                        var left = sec.Rows[i];
                                        var right = (i + 1 < sec.Rows.Count) ? sec.Rows[i + 1] : null;
                                        string? bg = ((i / 2) % 2 == 1) ? CbsQuestPdfComponents.TotalSubBg : null;

                                        CbsQuestPdfComponents.StyledCell(t.Cell(), 0f, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                            c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(left.Label)).Medium().FontSize(bodyFont - 0.1f).FontColor(CbsQuestPdfComponents.TextMuted), bg: bg, padH: 3.5f, padV: 2.0f);
                                        CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                            c => c.AlignRight().Text(CbsQuestPdfComponents.CleanMeta(left.Value)).Style(QuestPdfFontHelper.NumericStyle(bodyFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark)), bg: bg, padH: 3.5f, padV: 2.0f);

                                        if (right != null)
                                        {
                                            CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                                c => c.AlignLeft().Text(CbsQuestPdfComponents.CleanMeta(right.Label)).Medium().FontSize(bodyFont - 0.1f).FontColor(CbsQuestPdfComponents.TextMuted), bg: bg, padH: 3.5f, padV: 2.0f);
                                            CbsQuestPdfComponents.StyledCell(t.Cell(), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                                c => c.AlignRight().Text(CbsQuestPdfComponents.CleanMeta(right.Value)).Style(QuestPdfFontHelper.NumericStyle(bodyFont - 0.1f).Bold().FontColor(CbsQuestPdfComponents.TextDark)), bg: bg, padH: 3.5f, padV: 2.0f);
                                        }
                                        else
                                        {
                                            CbsQuestPdfComponents.StyledCell(t.Cell().ColumnSpan(2), CbsQuestPdfComponents.ColDividerW, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                                c => c.Text(string.Empty), bg: bg, padH: 3f, padV: 2.0f);
                                        }
                                    }
                                });
                            }

                            // Optional Sub-table (e.g. Deposit Slabs, Sec 101/91, Investments)
                            if (sec.TableHeaders.Count > 0 && sec.TableRows.Count > 0)
                            {
                                sc.Item().PaddingTop(sec.Rows.Count > 0 ? 3f : 0f)
                                    .Border(CbsQuestPdfComponents.OuterBorderW).BorderColor(CbsQuestPdfComponents.OuterBorderColor).Table(t =>
                                    {
                                        int colCount = sec.TableHeaders.Count;
                                        t.ColumnsDefinition(c =>
                                        {
                                            for (int k = 0; k < colCount; k++)
                                                c.RelativeColumn(k == 0 ? 2.2f : 1.1f);
                                        });

                                        if (sec.Rows.Count == 0 && !string.IsNullOrWhiteSpace(sec.SectionTitle))
                                        {
                                            CbsQuestPdfComponents.StyledCell(
                                                t.Cell().ColumnSpan((uint)colCount), 0f, CbsQuestPdfComponents.OuterBorderColor,
                                                0.8f, CbsQuestPdfComponents.OuterBorderColor,
                                                c => c.AlignLeft().Text(sec.SectionTitle.Trim()).Bold().FontSize(bodyFont + 0.3f).FontColor(CbsQuestPdfComponents.TextDark),
                                                bg: CbsQuestPdfComponents.SuperHeaderBg, padH: 5f, padV: 2.5f
                                            );
                                        }

                                        t.Header(h =>
                                        {
                                            for (int k = 0; k < colCount; k++)
                                            {
                                                float lw = k == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                                                string hText = sec.TableHeaders[k];
                                                int idx = k;
                                                CbsQuestPdfComponents.StyledCell(
                                                    h.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, 0.9f, CbsQuestPdfComponents.OuterBorderColor,
                                                    c => (idx == 0 ? c.AlignLeft() : c.AlignRight()).Text(hText).Bold().FontSize(headerFont - 0.3f).FontColor(CbsQuestPdfComponents.TextDark),
                                                    bg: CbsQuestPdfComponents.SubHeaderBg, padH: 3f, padV: 2.3f
                                                );
                                            }
                                        });

                                        for (int r = 0; r < sec.TableRows.Count; r++)
                                        {
                                            var rowData = sec.TableRows[r];
                                            string? bg = r % 2 == 1 ? CbsQuestPdfComponents.TotalSubBg : null;
                                            for (int k = 0; k < colCount; k++)
                                            {
                                                float lw = k == 0 ? 0f : CbsQuestPdfComponents.ColDividerW;
                                                string cellVal = k < rowData.Count ? (rowData[k] ?? "-") : "-";
                                                int idx = k;
                                                CbsQuestPdfComponents.StyledCell(
                                                    t.Cell(), lw, CbsQuestPdfComponents.ColDividerColor, CbsQuestPdfComponents.DetailHairlineW, CbsQuestPdfComponents.DetailHairlineColor,
                                                    c =>
                                                    {
                                                        if (idx == 0)
                                                            c.AlignLeft().Text(cellVal).Medium().FontSize(bodyFont - 0.2f);
                                                        else
                                                            c.AlignRight().Text(cellVal).Style(QuestPdfFontHelper.NumericStyle(bodyFont - 0.3f));
                                                    },
                                                    bg: bg, padH: 3f, padV: 1.9f
                                                );
                                            }
                                        }
                                    });
                            }
                        });
                    }

                    // Declaration Block
                    if (!string.IsNullOrWhiteSpace(_req.DeclarationText))
                    {
                        col.Item().PaddingTop(8).Border(0.6f).BorderColor(CbsQuestPdfComponents.OuterBorderColor)
                            .Background("#F8FAFC").Padding(6).Column(dc =>
                            {
                                dc.Item().Text("घोषणापत्र (Declaration)").Bold().FontSize(bodyFont).FontColor(CbsQuestPdfComponents.TextDark);
                                dc.Item().PaddingTop(2).Text(_req.DeclarationText.Trim()).Medium().FontSize(bodyFont - 0.2f).FontColor(CbsQuestPdfComponents.TextPrimary);
                                dc.Item().PaddingTop(3).Row(rr =>
                                {
                                    rr.RelativeItem().Text($"स्वाक्षरीकर्ता : {CbsQuestPdfComponents.CleanMeta(_req.SignatoryName)} ({CbsQuestPdfComponents.CleanMeta(_req.SignatoryDesignation)})").SemiBold().FontSize(bodyFont - 0.2f);
                                    rr.ConstantItem(140).AlignRight().Text($"दिनांक : {CbsQuestPdfComponents.FmtDate(_req.DeclarationDate)}").Style(QuestPdfFontHelper.NumericStyle(bodyFont - 0.2f).SemiBold());
                                });
                            });
                    }

                    col.Item().Element(s => CbsQuestPdfComponents.ComposeSignatureBlock(s, "form-n-statutory"));
                });

                page.Footer().Element(f =>
                    CbsQuestPdfComponents.ComposeStandardFooter(f, $"वैधानिक एम.आय.एस. विवरणपत्र | आ.व. {fy} | दिनांक {asOn} अखेर"));
            });
        }
    }
}
