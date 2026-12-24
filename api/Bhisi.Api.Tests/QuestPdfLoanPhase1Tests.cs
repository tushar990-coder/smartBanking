using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Bhisi.Api.Controllers;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class QuestPdfLoanPhase1Tests
    {
        private const string ScratchDir = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch";

        private static ReportPdfController CreateController() =>
            new(NullLogger<ReportPdfController>.Instance);

        private static void AssertValidPdf(IActionResult result, string? previewFileName = null)
        {
            var fileResult = Assert.IsType<FileContentResult>(result);
            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.NotNull(fileResult.FileContents);
            Assert.True(fileResult.FileContents.Length > 1500, "Generated PDF should be non-trivial.");
            string header = Encoding.ASCII.GetString(fileResult.FileContents, 0, Math.Min(5, fileResult.FileContents.Length));
            Assert.Equal("%PDF-", header);

            if (!string.IsNullOrEmpty(previewFileName))
            {
                Directory.CreateDirectory(ScratchDir);
                File.WriteAllBytes(Path.Combine(ScratchDir, previewFileName), fileResult.FileContents);
            }
        }

        [Fact]
        public void TabularReport_EmptyColumns_ReturnsBadRequest()
        {
            var res = CreateController().GenerateTabularReportPdf(new TabularReportPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void TabularReport_LoanDisbursement_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "कर्ज वाटप रजिस्टर (LOAN DISBURSEMENT REGISTER)",
                LeftMetaLabel = "कर्ज प्रकार",
                LeftMetaValue = "सर्व योजना",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "01/04/2026 ते 30/04/2026",
                FilePrefix = "LoanDisbursement",
                Kpis = new()
                {
                    new() { Label = "एकूण वाटप खाती", Value = "2" },
                    new() { Label = "एकूण मंजूर रक्कम", Value = "₹ 1,50,000.00" },
                    new() { Label = "एकूण कपात (शेअर्स/ठेव/इतर)", Value = "₹ 9,500.00" },
                    new() { Label = "निव्वळ अदा रक्कम", Value = "₹ 1,40,500.00" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.5f, Align = "center", IsNumeric = true },
                    new() { Header = "दिनांक", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्ज खाते क्र.", WidthWeight = 1.35f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 2.0f, Align = "left" },
                    new() { Header = "कर्ज प्रकार", WidthWeight = 1.25f, Align = "left" },
                    new() { Header = "मंजूर रक्कम ₹", WidthWeight = 1.1f, Align = "right", IsNumeric = true },
                    new() { Header = "शेअर्स कपात ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "ठेव कपात ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true },
                    new() { Header = "इतर कपात ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true },
                    new() { Header = "निव्वळ अदा ₹", WidthWeight = 1.1f, Align = "right", IsNumeric = true },
                    new() { Header = "जामीनदार", WidthWeight = 1.6f, Align = "left" }
                },
                Rows = new()
                {
                    new() { RowKind = "group-header", GroupTitle = "मेंबर कर्जे (1 खाते)" },
                    new() { Cells = new() { "1", "01/04/2026", "001-204-0000101", "अमृता जितेंद्र संकपाळ", "मेंबर कर्जे", "50,000.00", "2,500.00", "1,000.00", "1,000.00", "45,500.00", "राजेश कांबळे / शामराव सुर्वे" } },
                    new() { RowKind = "subtotal", Cells = new() { "", "", "", "", "गट एकूण :", "50,000.00", "2,500.00", "1,000.00", "1,000.00", "45,500.00", "" } },
                    new() { RowKind = "group-header", GroupTitle = "सोनेतारण कर्जे (1 खाते)" },
                    new() { Cells = new() { "2", "02/04/2026", "001-220-0000205", "शामराव आनंदराव सुर्वे", "सोनेतारण कर्जे", "1,00,000.00", "5,000.00", "0.00", "0.00", "95,000.00", "-" } },
                    new() { RowKind = "subtotal", Cells = new() { "", "", "", "", "गट एकूण :", "1,00,000.00", "5,000.00", "0.00", "0.00", "95,000.00", "" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण बेरीज :", "1,50,000.00", "7,500.00", "1,000.00", "1,000.00", "1,40,500.00", "" } }
                },
                ClosingBannerText = "एकूण वाटप खाती : 2  |  एकूण मंजूर : ₹ 1,50,000.00  |  निव्वळ अदा : ₹ 1,40,500.00"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_loan_disbursement_preview.pdf");
        }

        [Fact]
        public void TabularReport_LoanCollection_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "कर्ज वसुली रजिस्टर (LOAN COLLECTION REGISTER)",
                LeftMetaLabel = "पेमेंट मोड",
                LeftMetaValue = "एकत्रित",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "01/04/2026 ते 30/04/2026",
                FilePrefix = "LoanCollection",
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "दिनांक", WidthWeight = 0.9f, Align = "center", IsNumeric = true },
                    new() { Header = "पावती क्र.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 1.95f, Align = "left" },
                    new() { Header = "मुद्दल ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "येणे व्याज ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true },
                    new() { Header = "चालू व्याज ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true },
                    new() { Header = "दंड व्याज ₹", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "इतर/फी ₹", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "एकूण वसूल ₹", WidthWeight = 1.05f, Align = "right", IsNumeric = true },
                    new() { Header = "मोड", WidthWeight = 0.7f, Align = "center" }
                },
                Rows = new()
                {
                    new() { RowKind = "group-header", GroupTitle = "मेंबर कर्जे (2 नोंदी)" },
                    new() { Cells = new() { "1", "01/04/2026", "REC-011", "001-204-0000101", "अमृता जितेंद्र संकपाळ", "5,000.00", "250.00", "650.00", "0.00", "50.00", "5,950.00", "रोख" } },
                    new() { Cells = new() { "2", "02/04/2026", "REC-019", "001-204-0000118", "सीमा रमेश जाधव", "12,000.00", "0.00", "1,450.00", "120.00", "0.00", "13,570.00", "वर्ग" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण बेरीज :", "17,000.00", "250.00", "2,100.00", "120.00", "50.00", "19,520.00", "" } }
                },
                ClosingBannerText = "एकूण पावत्या : 2  |  मुद्दल : ₹ 17,000.00  |  व्याज : ₹ 2,350.00  |  एकूण वसूल : ₹ 19,520.00"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_loan_collection_preview.pdf");
        }

        [Fact]
        public void TabularReport_LoanOutstanding_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                ReportTitle = "कर्ज येणे बाकी व जनरल अहवाल (LOAN OUTSTANDING)",
                LeftMetaLabel = "योजना",
                LeftMetaValue = "सर्व कर्ज प्रकार",
                RightMetaLabel = "अखेर दिनांक",
                RightMetaValue = "२३/१२/२०२६",
                FilePrefix = "LoanOutstanding",
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.5f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्ज प्रकार", WidthWeight = 1.25f, Align = "left" },
                    new() { Header = "कर्ज खाते क्र.", WidthWeight = 1.4f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 2.1f, Align = "left" },
                    new() { Header = "कर्ज दिनांक", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्ज रक्कम ₹", WidthWeight = 1.1f, Align = "right", IsNumeric = true },
                    new() { Header = "मुद्दल जमा ₹", WidthWeight = 1.05f, Align = "right", IsNumeric = true },
                    new() { Header = "व्याज जमा ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "दंड व्याज ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true },
                    new() { Header = "येणे बाकी ₹", WidthWeight = 1.15f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "group-header", GroupTitle = "मेंबर कर्जे (२ खाती)" },
                    new() { Cells = new() { "१", "मेंबर कर्जे", "००१-२०४-००००१०१", "अमृता जितेंद्र संकपाळ", "०१/०४/२०२५", "१,००,०००.००", "४५,०००.००", "११,२००.००", "०.००", "५५,०००.००" } },
                    new() { Cells = new() { "२", "मेंबर कर्जे", "००१-२०४-००००११८", "सीमा रमेश जाधव", "१०/०५/२०२५", "२,५०,०००.००", "७५,०००.००", "२४,८००.००", "४५०.००", "१,७५,०००.००" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण बेरीज :", "३,५०,०००.००", "१,२०,०००.००", "३६,०००.००", "४५०.००", "२,३०,०००.००" } }
                },
                ClosingBannerText = "एकूण खाती : २  |  एकूण वाटप : ₹ ३,५०,०००.००  |  एकूण येणे बाकी : ₹ २,३०,०००.००"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_loan_outstanding_preview.pdf");
        }

        [Fact]
        public void TabularReport_ClosedLoans_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "बंद झालेले कर्ज खाते अहवाल (CLOSED LOANS)",
                LeftMetaLabel = "प्रकार",
                LeftMetaValue = "सर्व (Normal + OTS)",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "सर्व तारखा",
                FilePrefix = "ClosedLoans",
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 1.95f, Align = "left" },
                    new() { Header = "वाटप दि.", WidthWeight = 0.9f, Align = "center", IsNumeric = true },
                    new() { Header = "बंद दि.", WidthWeight = 0.9f, Align = "center", IsNumeric = true },
                    new() { Header = "मंजूर ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "मुद्दल ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "व्याज ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true },
                    new() { Header = "दंड व्याज ₹", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "सूट/OTS ₹", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "एकूण वसूल ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.8f, Align = "center" }
                },
                Rows = new()
                {
                    new() { RowKind = "group-header", GroupTitle = "सोनेतारण कर्जे (1 खाते)" },
                    new() { Cells = new() { "1", "001-220-0000088", "राजेश निवृत्ती कांबळे", "12/01/2025", "18/03/2026", "80,000.00", "80,000.00", "9,600.00", "0.00", "0.00", "89,600.00", "नियमित" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण बेरीज :", "80,000.00", "80,000.00", "9,600.00", "0.00", "0.00", "89,600.00", "" } }
                },
                ClosingBannerText = "एकूण बंद खाती : 1 (नियमित: 1 | OTS: 0)  |  एकूण वसूल : ₹ 89,600.00"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_closed_loans_preview.pdf");
        }
    }
}
