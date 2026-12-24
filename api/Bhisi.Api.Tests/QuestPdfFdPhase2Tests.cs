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
    public class QuestPdfFdPhase2Tests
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
        public void TabularReport_FdOutstanding_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "मुदत ठेव बाकी अहवाल (FD OUTSTANDING)",
                LeftMetaLabel = "योजना",
                LeftMetaValue = "सर्व योजना",
                RightMetaLabel = "अखेर दिनांक",
                RightMetaValue = "23/12/2026",
                FilePrefix = "FdOutstanding",
                Kpis = new()
                {
                    new() { Label = "एकूण बाकी खाती", Value = "2" },
                    new() { Label = "एकूण ठेव मुद्दल", Value = "₹ 1,75,000.00" },
                    new() { Label = "एकूण पोस्ट व्याज", Value = "₹ 9,450.00" },
                    new() { Label = "एकूण मुद्दल + व्याज", Value = "₹ 1,84,450.00" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.38f, Align = "center", IsNumeric = true },
                    new() { Header = "FD पावती क्र.", WidthWeight = 1.2f, Align = "center", IsNumeric = true },
                    new() { Header = "जुनी पावती", WidthWeight = 0.72f, Align = "center", IsNumeric = true },
                    new() { Header = "CIF नं.", WidthWeight = 0.8f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 1.75f, Align = "left" },
                    new() { Header = "योजना", WidthWeight = 1.15f, Align = "left" },
                    new() { Header = "ठेव दि.", WidthWeight = 0.82f, Align = "center", IsNumeric = true },
                    new() { Header = "ठेव मुद्दल ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "पोस्ट व्याज ₹", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "मुद्दल+व्याज ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "दर %", WidthWeight = 0.55f, Align = "center", IsNumeric = true },
                    new() { Header = "मुदत दि.", WidthWeight = 0.82f, Align = "center", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.72f, Align = "center" }
                },
                Rows = new()
                {
                    new() { Cells = new() { "1", "001-401-0000891-5 [OB]", "891", "CIF001736", "अमृता जितेंद्र संकपाळ", "१३ महिने ठेव", "10/01/2026", "75,000.00", "4,450.00", "79,450.00", "9.5%", "10/02/2027", "Active" } },
                    new() { Cells = new() { "2", "001-401-0000902-3", "902", "CIF002224", "सीमा रमेश जाधव", "१२ महिने ठेव", "01/02/2026", "1,00,000.00", "5,000.00", "1,05,000.00", "10%", "01/02/2027", "Active" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण (2 खाती) :", "", "", "1,75,000.00", "9,450.00", "1,84,450.00", "", "", "" } }
                },
                ClosingBannerText = "एकूण बाकी खाती : 2  |  ठेव मुद्दल : ₹ 1,75,000.00  |  मुद्दल + व्याज : ₹ 1,84,450.00"
            };
            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_fd_outstanding_preview.pdf");
        }

        [Fact]
        public void TabularReport_FdMaturityDue_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "मुदतपूर्ती देय अहवाल (FD MATURITY DUE)",
                LeftMetaLabel = "योजना",
                LeftMetaValue = "सर्व योजना",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "01/12/2026 ते 31/12/2026",
                FilePrefix = "FdMaturityDue",
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.4f, Align = "center", IsNumeric = true },
                    new() { Header = "FD पावती क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "CIF नं.", WidthWeight = 0.85f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 1.85f, Align = "left" },
                    new() { Header = "योजना", WidthWeight = 1.2f, Align = "left" },
                    new() { Header = "ठेव दि.", WidthWeight = 0.85f, Align = "center", IsNumeric = true },
                    new() { Header = "ठेव रक्कम ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "व्याज %", WidthWeight = 0.6f, Align = "center", IsNumeric = true },
                    new() { Header = "मुदतपूर्ती दि.", WidthWeight = 0.85f, Align = "center", IsNumeric = true },
                    new() { Header = "मुदतपूर्ती ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.75f, Align = "center" }
                },
                Rows = new()
                {
                    new() { Cells = new() { "1", "001-401-0000845-2", "CIF001120", "राजेश निवृत्ती कांबळे", "१२ महिने नियमित", "15/12/2025", "50,000.00", "9.5%", "15/12/2026", "54,750.00", "Matured" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "एकूण (1 खाते) :", "", "", "50,000.00", "", "", "54,750.00", "" } }
                },
                ClosingBannerText = "एकूण देय खाती : 1  |  ठेव रक्कम : ₹ 50,000.00  |  मुदतपूर्ती : ₹ 54,750.00"
            };
            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_fd_maturity_due_preview.pdf");
        }

        [Fact]
        public void TabularReport_FdRenewed_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "मुदत ठेव नूतनीकरण अहवाल (FD RENEWAL REPORT)",
                LeftMetaLabel = "एकूण नूतनीकरण",
                LeftMetaValue = "2",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "संपूर्ण कालावधी",
                FilePrefix = "FdRenewed",
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.38f, Align = "center", IsNumeric = true },
                    new() { Header = "नूतनी. दि.", WidthWeight = 0.85f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 1.55f, Align = "left" },
                    new() { Header = "जुनी पावती", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "जुनी मुद्दल ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "प्रकार", WidthWeight = 0.75f, Align = "center" },
                    new() { Header = "जमा व्याज ₹", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "अदा व्याज ₹", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "नवीन पावती", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "नवीन योजना", WidthWeight = 1.15f, Align = "left" },
                    new() { Header = "नवीन मुद्दल ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "मुदतपूर्ती ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { Cells = new() { "1", "01/04/2026", "भिमराव अण्णा खोत", "401-891", "40,000.00", "मुद्दल+व्याज", "3,896.00", "0.00", "401-951", "१३ महिने ठेव", "43,896.00", "48,400.00" } },
                    new() { Cells = new() { "2", "01/04/2026", "नारायण सखाराम गुरव", "401-895", "50,000.00", "फक्त मुद्दल", "0.00", "4,870.00", "401-952", "१२ महिने ठेव", "50,000.00", "54,750.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "एकूण बेरीज :", "", "90,000.00", "", "3,896.00", "4,870.00", "", "", "93,896.00", "1,03,150.00" } }
                },
                ClosingBannerText = "एकूण नूतनीकरण : 2  |  जुनी मुद्दल : ₹ 90,000.00  |  नवीन मुद्दल : ₹ 93,896.00"
            };
            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_fd_renewed_preview.pdf");
        }

        [Fact]
        public void TabularReport_FdMigrated_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "स्थलांतरित मुदत ठेव यादी (MIGRATED FD REPORT)",
                LeftMetaLabel = "एकूण खाती",
                LeftMetaValue = "2",
                RightMetaLabel = "अखेर दिनांक",
                RightMetaValue = "23/12/2026",
                FilePrefix = "FdMigrated",
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.38f, Align = "center", IsNumeric = true },
                    new() { Header = "नवीन पावती", WidthWeight = 1.15f, Align = "center", IsNumeric = true },
                    new() { Header = "जुनी पावती", WidthWeight = 0.72f, Align = "center", IsNumeric = true },
                    new() { Header = "CIF नं.", WidthWeight = 0.8f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 1.65f, Align = "left" },
                    new() { Header = "योजना", WidthWeight = 1.1f, Align = "left" },
                    new() { Header = "ठेव दि.", WidthWeight = 0.82f, Align = "center", IsNumeric = true },
                    new() { Header = "कालावधी/दर", WidthWeight = 0.85f, Align = "center", IsNumeric = true },
                    new() { Header = "ठेव मुद्दल ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "मुदत दि.", WidthWeight = 0.82f, Align = "center", IsNumeric = true },
                    new() { Header = "मुदतपूर्ती ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "मागील व्याज ₹", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.65f, Align = "center" }
                },
                Rows = new()
                {
                    new() { Cells = new() { "1", "001-401-0000101-2", "101", "CIF001045", "महेश बबनराव निकम", "१३ महिने ठेव", "15/06/2025", "13म. @ 9.5%", "60,000.00", "15/07/2026", "66,200.00", "3,250.00", "Active" } },
                    new() { Cells = new() { "2", "001-401-0000102-9", "102", "CIF001089", "चेतन उत्तम जाधव", "२४ महिने ठेव", "01/08/2025", "24म. @ 10%", "80,000.00", "01/08/2027", "96,800.00", "5,100.00", "Active" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण (2 खाती) :", "", "", "", "1,40,000.00", "", "1,63,000.00", "8,350.00", "" } }
                },
                ClosingBannerText = "स्थलांतरित खाती : 2  |  ठेव मुद्दल : ₹ 1,40,000.00  |  मागील व्याज : ₹ 8,350.00"
            };
            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_fd_migrated_preview.pdf");
        }

        [Fact]
        public void TabularReport_FdVoucherPassing_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "मुदत ठेव व्हाउचर पासिंग अहवाल (FD VOUCHER PASSING)",
                LeftMetaLabel = "एकूण व्हाउचर",
                LeftMetaValue = "2",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "01/12/2026 ते 23/12/2026",
                FilePrefix = "FdVoucherPassing",
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "व्हाउचर क्र.", WidthWeight = 1.4f, Align = "center", IsNumeric = true },
                    new() { Header = "तारीख", WidthWeight = 0.9f, Align = "center", IsNumeric = true },
                    new() { Header = "व्यवहार प्रकार", WidthWeight = 1.5f, Align = "left" },
                    new() { Header = "FD पावती क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 1.8f, Align = "left" },
                    new() { Header = "रक्कम ₹", WidthWeight = 1.15f, Align = "right", IsNumeric = true },
                    new() { Header = "स्क्रॉल", WidthWeight = 0.55f, Align = "center", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.85f, Align = "center" }
                },
                Rows = new()
                {
                    new() { Cells = new() { "1", "VCH-FD-26-102", "10/12/2026", "नवीन ठेव स्वीकार", "001-401-0000955", "अंजना विलास अटुगडे", "50,000.00", "14", "मंजूर" } },
                    new() { Cells = new() { "2", "JV-FD-REN-26-205", "18/12/2026", "मुदत ठेव नूतनीकरण", "001-401-0000961", "धनाजी तानाजी फाळके", "75,000.00", "19", "प्रलंबित" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "", "एकूण बेरीज :", "1,25,000.00", "", "" } }
                },
                ClosingBannerText = "एकूण व्हाउचर : 2  |  मंजूर : 1  |  प्रलंबित : 1  |  एकूण : ₹ 1,25,000.00"
            };
            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_fd_voucher_passing_preview.pdf");
        }

        [Fact]
        public void TabularReport_FdDeletedEntries_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "मुदत ठेव रद्द नोंदी व रोलबॅक अहवाल (DELETED FD AUDIT)",
                LeftMetaLabel = "एकूण रद्द नोंदी",
                LeftMetaValue = "1",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "01/12/2026 ते 23/12/2026",
                FilePrefix = "FdDeletedEntries",
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.4f, Align = "center", IsNumeric = true },
                    new() { Header = "रद्द दिनांक", WidthWeight = 1.15f, Align = "center", IsNumeric = true },
                    new() { Header = "रद्द नोंद प्रकार", WidthWeight = 1.3f, Align = "left" },
                    new() { Header = "FD पावती क्र.", WidthWeight = 1.2f, Align = "center", IsNumeric = true },
                    new() { Header = "व्हाउचर क्र.", WidthWeight = 1.2f, Align = "center", IsNumeric = true },
                    new() { Header = "रक्कम ₹", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "रद्दकर्ता", WidthWeight = 0.85f, Align = "center" },
                    new() { Header = "रोलबॅक", WidthWeight = 0.9f, Align = "center" },
                    new() { Header = "तपशील / शेरा", WidthWeight = 1.65f, Align = "left" }
                },
                Rows = new()
                {
                    new() { Cells = new() { "1", "19/12/2026 11:42", "ठेव अर्ज रद्द", "001-401-0000965", "VCH-FD-26-140", "25,000.00", "admin", "क्र. -१", "चुकीची रक्कम नोंदवल्यामुळे रद्द" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण रद्द रक्कम :", "25,000.00", "", "", "" } }
                },
                ClosingBannerText = "एकूण रद्द नोंदी : 1  |  एकूण रद्द रक्कम : ₹ 25,000.00"
            };
            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_fd_deleted_entries_preview.pdf");
        }
    }
}
