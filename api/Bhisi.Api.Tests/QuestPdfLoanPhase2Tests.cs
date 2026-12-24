using System;
using System.IO;
using System.Text;
using Bhisi.Api.Controllers;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class QuestPdfLoanPhase2Tests
    {
        private const string ScratchDir = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch";

        private static ReportPdfController CreateController() =>
            new(NullLogger<ReportPdfController>.Instance);

        private static void AssertValidPdf(IActionResult result, string previewFileName)
        {
            var fileResult = Assert.IsType<FileContentResult>(result);
            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.NotNull(fileResult.FileContents);
            Assert.True(fileResult.FileContents.Length > 1500, "Generated PDF should be non-trivial.");
            string header = Encoding.ASCII.GetString(fileResult.FileContents, 0, Math.Min(5, fileResult.FileContents.Length));
            Assert.Equal("%PDF-", header);

            Directory.CreateDirectory(ScratchDir);
            File.WriteAllBytes(Path.Combine(ScratchDir, previewFileName), fileResult.FileContents);
        }

        [Fact]
        public void TabularReport_LoanOverdue_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "कर्ज थकीत वसुली यादी (LOAN OVERDUE REPORT)",
                LeftMetaLabel = "कर्ज प्रकार",
                LeftMetaValue = "सर्व योजना",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "23/12/2026",
                FilePrefix = "LoanOverdue",
                Kpis = new()
                {
                    new() { Label = "एकूण थकीत खाती", Value = "2" },
                    new() { Label = "एकूण मुद्दल बाकी", Value = "₹ 1,45,000.00" },
                    new() { Label = "एकूण थकीत मुद्दल", Value = "₹ 38,500.00" },
                    new() { Label = "एकूण येणे व्याज+दंड", Value = "₹ 11,420.00" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 1.9f, Align = "left" },
                    new() { Header = "मोबाईल", WidthWeight = 1.0f, Align = "center", IsNumeric = true },
                    new() { Header = "मंजूर रक्कम ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "चालू मुद्दल ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "थकीत मुद्दल ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "येणे व्याज ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true },
                    new() { Header = "दंड व्याज ₹", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "एकूण थकीत ₹", WidthWeight = 1.05f, Align = "right", IsNumeric = true },
                    new() { Header = "दिवस", WidthWeight = 0.55f, Align = "center", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "group-header", GroupTitle = "मेंबर कर्जे (2 खाती)" },
                    new() { Cells = new() { "1", "001-204-0000101", "अमृता जितेंद्र संकपाळ", "9822001122", "1,00,000.00", "75,000.00", "18,500.00", "4,200.00", "720.00", "23,420.00", "95" } },
                    new() { Cells = new() { "2", "001-204-0000118", "सीमा रमेश जाधव", "9850112233", "1,50,000.00", "70,000.00", "20,000.00", "5,100.00", "1,400.00", "26,500.00", "142" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "एकूण बेरीज :", "", "2,50,000.00", "1,45,000.00", "38,500.00", "9,300.00", "2,120.00", "49,920.00", "" } }
                },
                ClosingBannerText = "एकूण थकीत खाती : 2  |  थकीत मुद्दल : ₹ 38,500.00  |  एकूण थकीत : ₹ 49,920.00"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_loan_overdue_preview.pdf");
        }

        [Fact]
        public void TabularReport_Guarantor_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "जामीनदार कर्ज तपशील अहवाल (GUARANTOR REPORT)",
                LeftMetaLabel = "एकूण जामीनदार",
                LeftMetaValue = "2",
                RightMetaLabel = "दिनांक",
                RightMetaValue = "23/12/2026",
                FilePrefix = "GuarantorReport",
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "जामीनदाराचे नाव", WidthWeight = 1.85f, Align = "left" },
                    new() { Header = "CIF क्र.", WidthWeight = 0.9f, Align = "center", IsNumeric = true },
                    new() { Header = "मोबाईल", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्ज खाते क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 1.85f, Align = "left" },
                    new() { Header = "कर्ज प्रकार", WidthWeight = 1.15f, Align = "left" },
                    new() { Header = "मंजूर रक्कम ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "चालू बाकी ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.8f, Align = "center" }
                },
                Rows = new()
                {
                    new() { Cells = new() { "1", "राजेश निवृत्ती कांबळे", "CIF001734", "9822110099", "001-204-0000101", "अमृता जितेंद्र संकपाळ", "मेंबर कर्जे", "1,00,000.00", "75,000.00", "नियमित" } },
                    new() { Cells = new() { "2", "शामराव आनंदराव सुर्वे", "CIF000001", "9850223344", "001-204-0000118", "सीमा रमेश जाधव", "मेंबर कर्जे", "1,50,000.00", "70,000.00", "थकीत" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "एकूण बेरीज :", "", "", "", "", "", "2,50,000.00", "1,45,000.00", "" } }
                },
                ClosingBannerText = "एकूण नोंदी : 2  |  एकूण मंजूर : ₹ 2,50,000.00  |  एकूण चालू बाकी : ₹ 1,45,000.00"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_guarantor_preview.pdf");
        }

        [Fact]
        public void TabularReport_NpaRegister_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                ReportTitle = "एन.पी.ए. नोंदवही अहवाल (NPA REGISTER)",
                LeftMetaLabel = "वर्गीकरण",
                LeftMetaValue = "सर्व NPA गट",
                RightMetaLabel = "दिनांक",
                RightMetaValue = "23/12/2026",
                FilePrefix = "NpaRegister",
                Kpis = new()
                {
                    new() { Label = "एकूण NPA खाती", Value = "2" },
                    new() { Label = "एकूण NPA बाकी", Value = "₹ 1,95,000.00" },
                    new() { Label = "एकूण तरतूद", Value = "₹ 29,250.00" },
                    new() { Label = "निव्वळ धोका", Value = "₹ 1,65,750.00" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 1.85f, Align = "left" },
                    new() { Header = "कर्ज प्रकार", WidthWeight = 1.15f, Align = "left" },
                    new() { Header = "मंजूर ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "चालू बाकी ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "थकीत दिवस", WidthWeight = 0.7f, Align = "center", IsNumeric = true },
                    new() { Header = "NPA दिनांक", WidthWeight = 0.85f, Align = "center", IsNumeric = true },
                    new() { Header = "गट", WidthWeight = 0.9f, Align = "center" },
                    new() { Header = "तरतूद %", WidthWeight = 0.6f, Align = "right", IsNumeric = true },
                    new() { Header = "तरतूद रक्कम ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "तारण मूल्य ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "group-header", GroupTitle = "अवमानित (Sub-Standard) - 1 खाते" },
                    new() { Cells = new() { "1", "001-204-0000118", "सीमा रमेश जाधव", "मेंबर कर्जे", "1,50,000.00", "95,000.00", "142", "03/08/2026", "Sub-Standard", "10.00%", "9,500.00", "0.00" } },
                    new() { RowKind = "group-header", GroupTitle = "संशयित (Doubtful-1) - 1 खाते" },
                    new() { Cells = new() { "2", "001-217-0000045", "महेश बबनराव निकम", "मध्यम मुदत कर्ज", "1,25,000.00", "1,00,000.00", "410", "10/11/2025", "Doubtful-1", "19.75%", "19,750.00", "50,000.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "एकूण बेरीज :", "", "2,75,000.00", "1,95,000.00", "", "", "", "", "29,250.00", "50,000.00" } }
                },
                ClosingBannerText = "एकूण NPA खाती : 2  |  NPA बाकी : ₹ 1,95,000.00  |  एकूण तरतूद : ₹ 29,250.00"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_npa_register_preview.pdf");
        }

        [Fact]
        public void TabularReport_InterestWaiver_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                ReportTitle = "कर्ज व्याज सूट व तडजोड अहवाल (OTS & WAIVER)",
                LeftMetaLabel = "खाती संख्या",
                LeftMetaValue = "2",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "01/04/2026 ते 23/12/2026",
                FilePrefix = "InterestWaiver",
                Kpis = new()
                {
                    new() { Label = "एकूण तडजोड / सूट खाती", Value = "2" },
                    new() { Label = "एकूण वसूल मुद्दल", Value = "₹ 85,000.00" },
                    new() { Label = "एकूण दिलेली सूट (व्याज+दंड)", Value = "₹ 14,250.00" },
                    new() { Label = "एकूण वसूल रक्कम", Value = "₹ 94,500.00" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "दिनांक", WidthWeight = 0.9f, Align = "center", IsNumeric = true },
                    new() { Header = "पावती क्र.", WidthWeight = 1.0f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.2f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 1.9f, Align = "left" },
                    new() { Header = "ठराव क्र.", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "वसूल मुद्दल ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "वसूल व्याज ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "सूट व्याज/दंड ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "एकूण वसूल ₹", WidthWeight = 1.05f, Align = "right", IsNumeric = true },
                    new() { Header = "प्रकार", WidthWeight = 0.9f, Align = "center" }
                },
                Rows = new()
                {
                    new() { Cells = new() { "1", "12/06/2026", "REC-26-102", "001-204-0000088", "चेतन उत्तम जाधव", "ठराव क्र. 14", "50,000.00", "6,500.00", "8,750.00", "56,500.00", "OTS तडजोड" } },
                    new() { Cells = new() { "2", "18/09/2026", "REC-26-245", "001-216-0000031", "अंजना विलास अटुगडे", "ठराव क्र. 29", "35,000.00", "3,000.00", "5,500.00", "38,000.00", "व्याज सूट" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "", "एकूण बेरीज :", "85,000.00", "9,500.00", "14,250.00", "94,500.00", "" } }
                },
                ClosingBannerText = "एकूण नोंदी : 2  |  एकूण सूट : ₹ 14,250.00  |  एकूण वसूल : ₹ 94,500.00"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_interest_waiver_preview.pdf");
        }

        [Fact]
        public void TabularReport_LoanRateMaster_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                ReportTitle = "कर्ज दर पत्रक अहवाल (LOAN RATE MASTER)",
                LeftMetaLabel = "एकूण योजना",
                LeftMetaValue = "3 (सक्रिय: 3)",
                RightMetaLabel = "दिनांक",
                RightMetaValue = "23/12/2026",
                FilePrefix = "LoanRateMaster",
                Kpis = new()
                {
                    new() { Label = "एकूण कर्ज योजना", Value = "3" },
                    new() { Label = "सक्रिय योजना", Value = "3" },
                    new() { Label = "सरासरी व्याजदर", Value = "12.50%" },
                    new() { Label = "सरासरी थकीत दर", Value = "2.00%" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "कोड", WidthWeight = 0.7f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्ज प्रकार", WidthWeight = 1.3f, Align = "left" },
                    new() { Header = "योजनेचे नाव", WidthWeight = 1.5f, Align = "left" },
                    new() { Header = "तारण", WidthWeight = 0.8f, Align = "center" },
                    new() { Header = "व्याजदर %", WidthWeight = 0.75f, Align = "right", IsNumeric = true },
                    new() { Header = "थकीत दर %", WidthWeight = 0.75f, Align = "right", IsNumeric = true },
                    new() { Header = "मुदत", WidthWeight = 0.6f, Align = "center", IsNumeric = true },
                    new() { Header = "हप्ता प्रकार", WidthWeight = 0.85f, Align = "center" },
                    new() { Header = "व्याज पद्धत", WidthWeight = 1.35f, Align = "left" },
                    new() { Header = "कर्ज खाते", WidthWeight = 1.4f, Align = "left" },
                    new() { Header = "स्थिती", WidthWeight = 0.7f, Align = "center" }
                },
                Rows = new()
                {
                    new() { Cells = new() { "1", "LN01", "मेंबर कर्जे", "नियमित मेंबर कर्ज", "जामीनी", "14.00%", "2.00%", "36", "मासिक", "Reducing (घटती पद्धत)", "216 - मेंबर कर्जे", "सक्रिय" } },
                    new() { Cells = new() { "2", "LN02", "सोनेतारण कर्जे", "सुवर्ण कर्ज योजना", "तारणी", "10.50%", "2.00%", "12", "मुदतीअखेर", "Reducing (घटती पद्धत)", "220 - सोनेतारण कर्जे", "सक्रिय" } },
                    new() { Cells = new() { "3", "LN03", "मध्यम मुदत कर्ज", "व्यावसायिक कर्ज", "तारणी", "13.00%", "2.00%", "60", "मासिक", "Reducing (घटती पद्धत)", "217 - मेंबर मध्यम मुदत कर्जे", "सक्रिय" } }
                },
                ClosingBannerText = "एकूण योजना : 3  |  सक्रिय : 3  |  सरासरी व्याजदर : 12.50%"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_loan_rate_preview.pdf");
        }
    }
}
