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
    public class QuestPdfPigmyTests
    {
        private const string ScratchDir = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch";

        private static ReportPdfController CreateController() =>
            new(NullLogger<ReportPdfController>.Instance);

        private static void AssertValidPdf(IActionResult result, string previewFileName)
        {
            var fileResult = Assert.IsType<FileContentResult>(result);
            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.NotNull(fileResult.FileContents);
            Assert.True(fileResult.FileContents.Length > 1000, "Generated PDF should be non-trivial.");
            string header = Encoding.ASCII.GetString(fileResult.FileContents, 0, Math.Min(5, fileResult.FileContents.Length));
            Assert.Equal("%PDF-", header);

            Directory.CreateDirectory(ScratchDir);
            File.WriteAllBytes(Path.Combine(ScratchDir, previewFileName), fileResult.FileContents);
        }

        [Fact]
        public void PigmyKhatavani_EmptyAccountNo_ReturnsBadRequest()
        {
            var res = CreateController().GeneratePigmyKhatavaniPdf(new PigmyKhatavaniPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void PigmyDayWiseSummary_NullRequest_ReturnsBadRequest()
        {
            var res = CreateController().GeneratePigmyDayWiseSummaryPdf(null!);
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void PigmyCollectionRegister_Details_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "पिग्मी दैनंदिन जमा नोंदवही (COLLECTION)",
                LeftMetaLabel = "एजंट",
                LeftMetaValue = "सर्व एजंट",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "20/12/2026 ते 24/12/2026",
                SingleLineRows = true,
                Kpis = new()
                {
                    new() { Label = "एकूण पावत्या", Value = "4" },
                    new() { Label = "भरणा झालेली जमा", Value = "₹ 1,700.00" },
                    new() { Label = "एजंटकडे बाकी", Value = "₹ 500.00" },
                    new() { Label = "एकूण जमा", Value = "₹ 2,200.00" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "पावती क्र.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "वसुली दि.", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "भरणा दि.", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना क्र.", WidthWeight = 0.70f, Align = "center", IsNumeric = true },
                    new() { Header = "CIF क्र.", WidthWeight = 0.85f, Align = "center", IsNumeric = true },
                    new() { Header = "सभासदाचे नाव", WidthWeight = 2.25f, Align = "left", IsNumeric = false },
                    new() { Header = "एजंट", WidthWeight = 1.45f, Align = "left", IsNumeric = false },
                    new() { Header = "जमा रक्कम (₹)", WidthWeight = 1.15f, Align = "right", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.72f, Align = "center", IsNumeric = false }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "PGM-1001", "20/12/2026", "21/12/2026", "001-501-000101", "11", "CIF00112", "सीमा रमेश जाधव", "राजेश कांबळे", "500.00", "जमा" } },
                    new() { RowKind = "data", Cells = new() { "2", "PGM-1002", "20/12/2026", "21/12/2026", "001-501-000104", "14", "CIF00145", "अमृता जितेंद्र संकपाळ", "राजेश कांबळे", "700.00", "जमा" } },
                    new() { RowKind = "data", Cells = new() { "3", "PGM-1003", "22/12/2026", "23/12/2026", "001-501-000112", "22", "CIF00199", "शामराव आनंदराव सुर्वे", "सचिन सुतार", "500.00", "जमा" } },
                    new() { RowKind = "data", Cells = new() { "4", "PGM-1004", "24/12/2026", "प्रलंबित", "001-501-000118", "28", "CIF00210", "महेश बबनराव निकम", "सचिन सुतार", "500.00", "एजंटकडे" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "", "", "", "", "एकूण जमा (4 पावत्या) :", "₹ 2,200.00", "" } }
                },
                ClosingBannerText = "एकूण पावत्या : 4  |  भरणा जमा : ₹ 1,700.00  |  एजंटकडे बाकी : ₹ 500.00  |  एकूण जमा : ₹ 2,200.00",
                SignatureMode = "3-tier",
                FooterLeftText = "पिग्मी दैनंदिन जमा नोंदवही | 20/12/2026 ते 24/12/2026",
                Format = "A4",
                Orientation = "landscape"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_pigmy_collection_details_preview.pdf");
        }

        [Fact]
        public void PigmyCollectionRegister_DayWiseSummary_SingleLine_ReturnsValidPdf()
        {
            var req = new PigmyDayWiseSummaryPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                AgentFilterLabel = "राजेश कांबळे",
                FromDate = "2026-12-20",
                ToDate = "2026-12-24",
                Format = "A4",
                Orientation = "portrait",
                TotalDays = 3,
                TotalReceipts = 18,
                TotalRemittedAmount = 12500m,
                TotalPendingAmount = 2500m,
                TotalCollectionAmount = 15000m,
                DayWiseRows = new()
                {
                    new() { SrNo = 1, CollectionDateText = "20/12/2026", TotalCount = 7, DepositDateAndModeText = "21/12/2026 (रोख)", RemittedText = "6,500.00 (7)", PendingText = "0.00 (0)", TotalAmount = 6500m },
                    new() { SrNo = 2, CollectionDateText = "22/12/2026", TotalCount = 6, DepositDateAndModeText = "23/12/2026 (बँक (UPI))", RemittedText = "6,000.00 (6)", PendingText = "0.00 (0)", TotalAmount = 6000m },
                    new() { SrNo = 3, CollectionDateText = "24/12/2026", TotalCount = 5, DepositDateAndModeText = "प्रलंबित", RemittedText = "0.00 (0)", PendingText = "2,500.00 (5)", TotalAmount = 2500m }
                },
                DepositDateRows = new()
                {
                    new() { SrNo = 1, DepositDateText = "21/12/2026", CollectionDatesText = "20/12/2026", ModesText = "रोख", VoucherNosText = "VCH-PGM-401", ReceiptCount = 7, TotalAmount = 6500m },
                    new() { SrNo = 2, DepositDateText = "23/12/2026", CollectionDatesText = "22/12/2026", ModesText = "बँक (UPI)", VoucherNosText = "VCH-PGM-418", ReceiptCount = 6, TotalAmount = 6000m }
                },
                DepositTotalReceipts = 13,
                DepositTotalAmount = 12500m,
                ClosingBannerText = "एकूण दिवस : 3  |  भरणा रक्कम : ₹ 12,500.00  |  बाकी रक्कम : ₹ 2,500.00  |  एकूण जमा : ₹ 15,000.00"
            };

            AssertValidPdf(CreateController().GeneratePigmyDayWiseSummaryPdf(req), "questpdf_pigmy_daywise_summary_preview.pdf");
        }

        [Fact]
        public void PigmyAccountRegister_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "पिग्मी खाती नोंदवही (PIGMY ACCOUNTS)",
                LeftMetaLabel = "एजंट",
                LeftMetaValue = "सर्व एजंट",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "24/12/2026",
                SingleLineRows = true,
                Kpis = new()
                {
                    new() { Label = "एकूण खाती", Value = "4" },
                    new() { Label = "एकूण ठेव शिल्लक", Value = "₹ 94,500.00" },
                    new() { Label = "स्थिती", Value = "सक्रिय खाती" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.40f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना क्र.", WidthWeight = 0.72f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 2.35f, Align = "left", IsNumeric = false },
                    new() { Header = "पिग्मी एजंट", WidthWeight = 1.50f, Align = "left", IsNumeric = false },
                    new() { Header = "योजना", WidthWeight = 1.35f, Align = "left", IsNumeric = false },
                    new() { Header = "चालू दि.", WidthWeight = 0.98f, Align = "center", IsNumeric = true },
                    new() { Header = "शिल्लक (₹)", WidthWeight = 1.25f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "001-501-000101", "11", "सीमा रमेश जाधव", "राजेश कांबळे", "दैनिक पिग्मी योजना", "01/04/2026", "28,500.00" } },
                    new() { RowKind = "data", Cells = new() { "2", "001-501-000104", "14", "अमृता जितेंद्र संकपाळ", "राजेश कांबळे", "दैनिक पिग्मी योजना", "15/02/2026", "34,000.00" } },
                    new() { RowKind = "data", Cells = new() { "3", "001-501-000112", "22", "शामराव आनंदराव सुर्वे", "सचिन सुतार", "दैनिक पिग्मी योजना", "10/05/2026", "18,000.00" } },
                    new() { RowKind = "data", Cells = new() { "4", "001-501-000118", "28", "महेश बबनराव निकम", "सचिन सुतार", "दैनिक पिग्मी योजना", "01/06/2026", "14,000.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "", "", "एकूण बेरीज :", "₹ 94,500.00" } }
                },
                ClosingBannerText = "एकूण खाती : 4  |  एकूण पिग्मी ठेव शिल्लक (दि. 24/12/2026 अखेर) : ₹ 94,500.00",
                SignatureMode = "3-tier",
                FooterLeftText = "पिग्मी खाती नोंदवही (सक्रिय खाती) | दि. 24/12/2026 अखेर",
                Format = "A4",
                Orientation = "portrait"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_pigmy_account_register_preview.pdf");
        }

        [Fact]
        public void PigmyKhatavani_SingleLine_ReturnsValidPdf()
        {
            var req = new PigmyKhatavaniPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                FromDate = "2026-04-01",
                ToDate = "2026-12-24",
                Format = "A4",
                Orientation = "portrait",
                AccountNo = "001-501-000101",
                OldAccountNo = "11",
                CustomerName = "सीमा रमेश जाधव",
                CifNo = "CIF00112",
                AgentName = "राजेश कांबळे",
                AgentCode = "AGT01",
                DailyDepositAmount = 200m,
                SchemeName = "दैनिक पिग्मी योजना",
                InterestRate = 5.0m,
                InterestPostingMethod = "CapitalizeToPrincipal",
                OpeningDateText = "01/04/2026",
                MaturityDateText = "01/04/2027",
                StatusText = "सुरू (Active)",
                TotalInterestLabel = "एकूण जमा व्याज",
                TotalInterestAmount = 420m,
                PeriodInterestLabel = "कालावधीतील व्याज",
                PeriodInterestAmount = 420m,
                PeriodCollectionDeposits = 1000m,
                PeriodTotalDebit = 0m,
                ClosingBalance = 11420m,
                TotalDebit = 0m,
                TotalCredit = 1420m,
                Transactions = new()
                {
                    new() { SrNoText = "-", TransactionDateText = "01/04/2026", ValueDateText = "-", ReferenceId = "-", TransactionType = "OPENING_BALANCE", Particulars = "आरंभीची शिल्लक (Opening Balance)", Balance = 10000m },
                    new() { SrNoText = "1", TransactionDateText = "21/12/2026", ValueDateText = "20/12/2026", ReferenceId = "PGM-1001", PassingStatus = "Approved", Particulars = "दैनिक पिग्मी संकलन (रोख)", Credit = 500m, Balance = 10500m },
                    new() { SrNoText = "2", TransactionDateText = "22/12/2026", ValueDateText = "22/12/2026", ReferenceId = "JV-INT-011", PassingStatus = "Approved", TransactionType = "INTEREST", IsInterest = true, Particulars = "तिमाही पिग्मी व्याज जमा", Credit = 420m, Balance = 10920m },
                    new() { SrNoText = "3", TransactionDateText = "23/12/2026", ValueDateText = "23/12/2026", ReferenceId = "JV-PRV-015", PassingStatus = "Approved", TransactionType = "INTEREST_PROVISION", Particulars = "देणे व्याज तरतूद नोंद", Balance = 10920m },
                    new() { SrNoText = "4", TransactionDateText = "24/12/2026", ValueDateText = "24/12/2026", ReferenceId = "PGM-1018", PassingStatus = "Pending", Particulars = "दैनिक पिग्मी संकलन (वर्ग)", Credit = 500m, Balance = 11420m }
                },
                ClosingBannerText = "प्रत्यक्ष संकलन : ₹ 1,000.00  |  जमा व्याज : ₹ 420.00  |  एकूण उचल : ₹ 0.00  |  अखेर शिल्लक : ₹ 11,420.00"
            };

            AssertValidPdf(CreateController().GeneratePigmyKhatavaniPdf(req), "questpdf_pigmy_khatavani_preview.pdf");
        }
    }
}
