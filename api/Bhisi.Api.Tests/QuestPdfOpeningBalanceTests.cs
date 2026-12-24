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
    public class QuestPdfOpeningBalanceTests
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
        public void OpeningBalance_ConsolidatedSummary_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "एकत्रित आरंभिक शिल्लक ताळमेळ",
                LeftMetaLabel = "आर्थिक वर्ष",
                LeftMetaValue = "2026-27",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "31/03/2026 अखेर",
                DraftWarningBanner = "विपरीत (Contra): 1 लेजर (₹ 12,500.00)",
                Kpis = new()
                {
                    new() { Label = "एकूण स्थलांतरित खाती", Value = "425 (GL: 42)" },
                    new() { Label = "एकूण GL नावे (Dr)", Value = "₹ 1,25,50,000.00" },
                    new() { Label = "एकूण GL जमा (Cr)", Value = "₹ 1,25,50,000.00" },
                    new() { Label = "ताळेबंद संतुलन", Value = "संतुलित (₹ 0.00)" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.42f, Align = "center", IsNumeric = true },
                    new() { Header = "मॉड्यूल नाव", WidthWeight = 2.55f, Align = "left", IsNumeric = false },
                    new() { Header = "बाजू", WidthWeight = 0.62f, Align = "center", IsNumeric = false },
                    new() { Header = "खाती", WidthWeight = 0.78f, Align = "right", IsNumeric = true },
                    new() { Header = "मॉड्यूल शिल्लक (₹)", WidthWeight = 1.55f, Align = "right", IsNumeric = true },
                    new() { Header = "व्याज / लाभांश / घसारा (₹)", WidthWeight = 1.75f, Align = "right", IsNumeric = true },
                    new() { Header = "GL ओपनिंग (₹)", WidthWeight = 1.50f, Align = "right", IsNumeric = true },
                    new() { Header = "तफावत (₹)", WidthWeight = 1.25f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "बचत खाते (Saving OB)", "Cr", "120", "₹ 18,45,000.00", "-", "₹ 18,45,000.00", "0.00" } },
                    new() { RowKind = "data", Cells = new() { "2", "मुदत ठेव (FD OB)", "Cr", "95", "₹ 65,00,000.00", "₹ 4,12,500.00 (GL OK)", "₹ 65,00,000.00", "0.00" } },
                    new() { RowKind = "data", Cells = new() { "3", "कर्ज खाते (Loan OB)", "Dr", "80", "₹ 92,00,000.00", "₹ 3,25,000.00", "₹ 92,00,000.00", "0.00" } },
                    new() { RowKind = "data", Cells = new() { "4", "शेअर्स (Share OB)", "Cr", "130", "₹ 12,50,000.00", "₹ 85,000.00", "₹ 12,50,000.00", "0.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "तेरीज एकूण (GL Dr / Cr) :", "Dr/Cr", "42", "₹ 1,25,50,000.00", "Contra: ₹ 12,500.00", "₹ 1,25,50,000.00", "0.00" } }
                },
                ClosingBannerText = "GL नावे (Dr) : ₹ 1,25,50,000.00  |  GL जमा (Cr) : ₹ 1,25,50,000.00",
                ShowTally = true,
                IsTallied = true,
                TallyDiffAmount = 0m,
                SingleLineRows = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "landscape"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "preview_ob_summary.pdf");
        }

        [Fact]
        public void OpeningBalance_BalanceSheet_OpeningOnly_SingleLine_ReturnsValidPdf()
        {
            var req = new BalanceSheetPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                FinancialYearCode = "2026-27",
                ToDate = "2026-03-31",
                OpeningOnly = true,
                DraftWarningBanner = "ऑडिट सूचना: 1 उत्पन्न/खर्च खात्यावर आरंभिक शिल्लक (निव्वळ: ₹ 2,500.00) — ताळेबंदातून वगळली.",
                OpeningLockStatusText = "अनलॉक (Unverified)",
                SignatureMode = "4-tier",
                AuthorizedCapitalCurr = 5000000m,
                LiabilityRows = new()
                {
                    new() { Label = "1 - भाग भांडवल", Level = 0, IsGroup = true, CurrAmount = 1250000m },
                    new() { Label = "101 - सभासद भाग भांडवल", Level = 1, IsGroup = false, CurrAmount = 1250000m },
                    new() { Label = "2 - ठेवी", Level = 0, IsGroup = true, CurrAmount = 8345000m },
                    new() { Label = "201 - बचत ठेव", Level = 1, IsGroup = false, CurrAmount = 1845000m },
                    new() { Label = "202 - मुदत बंद ठेव", Level = 1, IsGroup = false, CurrAmount = 6500000m }
                },
                AssetRows = new()
                {
                    new() { Label = "1 - रोख व बँक शिल्लक", Level = 0, IsGroup = true, CurrAmount = 420000m },
                    new() { Label = "301 - हातची रोख शिल्लक", Level = 1, IsGroup = false, CurrAmount = 120000m },
                    new() { Label = "302 - जिल्हा मध्यवर्ती बँक चालू खाते", Level = 1, IsGroup = false, CurrAmount = 300000m },
                    new() { Label = "2 - कर्जे व आगाऊ रकमा", Level = 0, IsGroup = true, CurrAmount = 9200000m },
                    new() { Label = "401 - मध्यम मुदत कर्ज", Level = 1, IsGroup = false, CurrAmount = 9200000m }
                },
                TotalLiabilities = 9595000m,
                TotalAssets = 9620000m,
                Format = "A4",
                Orientation = "landscape"
            };

            AssertValidPdf(CreateController().GenerateBalanceSheetPdf(req), "preview_ob_balance_sheet.pdf");
        }

        [Fact]
        public void OpeningBalance_BalanceSheet_OpeningOnly_Tallied_ReturnsValidPdf()
        {
            var req = new BalanceSheetPdfRequestDto
            {
                SansthaName = "सहकारी पतसंस्था मर्या.",
                BranchName = "मुख्य शाखा",
                FinancialYearCode = "2026-27",
                ToDate = "2026-03-31",
                OpeningOnly = true,
                OpeningLockStatusText = "लॉक (Verified - 01/04/2026)",
                LiabilityRows = new() { new() { Label = "1 - भाग भांडवल", Level = 0, IsGroup = true, CurrAmount = 500000m } },
                AssetRows = new() { new() { Label = "1 - रोख शिल्लक", Level = 0, IsGroup = true, CurrAmount = 500000m } },
                TotalLiabilities = 500000m,
                TotalAssets = 500000m,
                Format = "A4",
                Orientation = "landscape"
            };

            var file = Assert.IsType<FileContentResult>(CreateController().GenerateBalanceSheetPdf(req));
            Assert.True(file.FileContents.Length > 1000);
        }

        [Fact]
        public void OpeningBalance_Saving_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा",
                ReportTitle = "बचत खाते आरंभिक शिल्लक",
                LeftMetaLabel = "आर्थिक वर्ष",
                LeftMetaValue = "2026-27",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "31/03/2026 अखेर",
                Kpis = new()
                {
                    new() { Label = "एकूण खाती", Value = "3" },
                    new() { Label = "आरंभिक बचत शिल्लक (Cr)", Value = "₹ 55,000.00" },
                    new() { Label = "सध्याची शिल्लक", Value = "₹ 62,500.00" },
                    new() { Label = "बचत GL तुलना", Value = "₹ 55,000.00 (जुळले)" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.4f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना क्र.", WidthWeight = 0.72f, Align = "center", IsNumeric = true },
                    new() { Header = "CIF", WidthWeight = 0.9f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 2.35f, Align = "left", IsNumeric = false },
                    new() { Header = "योजना", WidthWeight = 1.4f, Align = "left", IsNumeric = false },
                    new() { Header = "उघडले दि.", WidthWeight = 0.92f, Align = "center", IsNumeric = true },
                    new() { Header = "दर%", WidthWeight = 0.52f, Align = "center", IsNumeric = true },
                    new() { Header = "आरंभिक शिल्लक (₹)", WidthWeight = 1.2f, Align = "right", IsNumeric = true },
                    new() { Header = "सध्याची शिल्लक (₹)", WidthWeight = 1.2f, Align = "right", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.72f, Align = "center", IsNumeric = false }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "001-101-0000001-4", "1", "CIF00101", "संदीप सुभाष पाटोळे", "सेव्हिंग ठेव", "12/02/2025", "3%", "15,000.00", "22,500.00", "Active" } },
                    new() { RowKind = "data", Cells = new() { "2", "001-101-0000002-2", "2", "CIF00102", "राजेश निवृत्ती कांबळे", "सेव्हिंग ठेव", "15/03/2025", "3%", "20,000.00", "20,000.00", "Active" } },
                    new() { RowKind = "data", Cells = new() { "3", "001-101-0000003-0", "3", "CIF00103", "सीमा रमेश जाधव", "सेव्हिंग ठेव", "20/03/2025", "3%", "20,000.00", "20,000.00", "Active" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "", "", "एकूण बेरीज :", "", "₹ 55,000.00", "₹ 62,500.00", "" } }
                },
                ClosingBannerText = "एकूण खाती : 3  |  आरंभिक शिल्लक : ₹ 55,000.00  |  सध्याची शिल्लक : ₹ 62,500.00  |  GL : ₹ 55,000.00 (जुळले)",
                SingleLineRows = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "landscape"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "preview_ob_saving.pdf");
        }

        [Fact]
        public void OpeningBalance_Fd_15Col_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा",
                ReportTitle = "मुदत ठेव आरंभिक शिल्लक",
                LeftMetaLabel = "आर्थिक वर्ष",
                LeftMetaValue = "2026-27",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "31/03/2026 अखेर",
                Kpis = new()
                {
                    new() { Label = "एकूण पावत्या", Value = "3" },
                    new() { Label = "मुद्दल + मुद्दलात व्याज", Value = "₹ 2,12,500.00" },
                    new() { Label = "देणे व्याज तरतूद", Value = "₹ 8,200.00" },
                    new() { Label = "FD GL तुलना", Value = "₹ 2,12,500.00 (जुळले)" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.34f, Align = "center", IsNumeric = true },
                    new() { Header = "पावती क्र.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "जुनी", WidthWeight = 0.56f, Align = "center", IsNumeric = true },
                    new() { Header = "CIF", WidthWeight = 0.72f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदार नाव", WidthWeight = 1.75f, Align = "left", IsNumeric = false },
                    new() { Header = "योजना", WidthWeight = 1.25f, Align = "left", IsNumeric = false },
                    new() { Header = "ठेव दि.", WidthWeight = 0.78f, Align = "center", IsNumeric = true },
                    new() { Header = "दर%", WidthWeight = 0.44f, Align = "center", IsNumeric = true },
                    new() { Header = "मुद्दल (₹)", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "मुद्दलात व्याज", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "ठेव एकूण (₹)", WidthWeight = 0.98f, Align = "right", IsNumeric = true },
                    new() { Header = "व्याज तरतूद", WidthWeight = 0.85f, Align = "right", IsNumeric = true },
                    new() { Header = "मुदत दि.", WidthWeight = 0.78f, Align = "center", IsNumeric = true },
                    new() { Header = "मुदतपूर्ती (₹)", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.6f, Align = "center", IsNumeric = false }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "001-401-000101", "11", "CIF00201", "वंदना सखाराम राणे", "13 महिने मुदत(च.)", "01/04/2025", "9%", "50,000.00", "4,500.00", "54,500.00", "0.00", "01/05/2026", "55,000.00", "Active" } },
                    new() { RowKind = "data", Cells = new() { "2", "001-401-000102", "12", "CIF00202", "भिमराव अण्णा खोत", "दामदुप्पट ठेव(च.)", "10/06/2024", "9.5%", "1,00,000.00", "8,000.00", "1,08,000.00", "0.00", "10/06/2031", "2,00,000.00", "Active" } },
                    new() { RowKind = "data", Cells = new() { "3", "001-401-000103", "15", "CIF00203", "सागर रघुनाथ फाळके", "साधे व्याज FD", "15/05/2025", "8.5%", "50,000.00", "0.00", "50,000.00", "8,200.00", "15/05/2027", "58,500.00", "Active" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "", "", "", "एकूण :", "2,00,000.00", "12,500.00", "2,12,500.00", "8,200.00", "", "3,13,500.00", "" } }
                },
                ClosingBannerText = "एकूण FD : 3  |  मुद्दल : ₹ 2,00,000.00  |  मुद्दलात व्याज : ₹ 12,500.00  |  एकूण FD : ₹ 2,12,500.00  |  तरतूद : ₹ 8,200.00",
                SingleLineRows = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "landscape"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "preview_ob_fd.pdf");
        }

        [Fact]
        public void OpeningBalance_Loan_14Col_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा",
                ReportTitle = "कर्ज खाते आरंभिक शिल्लक",
                LeftMetaLabel = "आर्थिक वर्ष",
                LeftMetaValue = "2026-27",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "31/03/2026 अखेर",
                Kpis = new()
                {
                    new() { Label = "एकूण कर्ज खाती", Value = "2" },
                    new() { Label = "आरंभिक मुद्दल (Dr)", Value = "₹ 3,50,000.00" },
                    new() { Label = "व्याज + दंड बाकी", Value = "₹ 18,500.00" },
                    new() { Label = "कर्ज GL तुलना", Value = "₹ 3,50,000.00 (जुळले)" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.34f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्ज क्र.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना", WidthWeight = 0.56f, Align = "center", IsNumeric = true },
                    new() { Header = "CIF", WidthWeight = 0.74f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 1.85f, Align = "left", IsNumeric = false },
                    new() { Header = "कर्ज योजना", WidthWeight = 1.2f, Align = "left", IsNumeric = false },
                    new() { Header = "वाटप दि.", WidthWeight = 0.8f, Align = "center", IsNumeric = true },
                    new() { Header = "मुदत दि.", WidthWeight = 0.8f, Align = "center", IsNumeric = true },
                    new() { Header = "दर%", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "आरंभिक मुद्दल", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "सध्याची मुद्दल", WidthWeight = 1.0f, Align = "right", IsNumeric = true },
                    new() { Header = "व्याज + दंड", WidthWeight = 0.88f, Align = "right", IsNumeric = true },
                    new() { Header = "एकूण बाकी (₹)", WidthWeight = 1.02f, Align = "right", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.65f, Align = "center", IsNumeric = false }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "001-204-000041", "101", "CIF02041", "सागर एकनाथ परिट", "पगार तारण", "16/04/2021", "16/04/2028", "15%", "2,00,000.00", "1,85,000.00", "10,000.00", "2,10,000.00", "Active" } },
                    new() { RowKind = "data", Cells = new() { "2", "001-204-000042", "102", "CIF02042", "हिंदुराव रामचंद्र पाटील", "सोनेतारण कर्ज", "27/05/2024", "27/05/2027", "12%", "1,50,000.00", "1,50,000.00", "8,500.00", "1,58,500.00", "Active(NPA)" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "", "", "", "", "एकूण :", "3,50,000.00", "3,35,000.00", "18,500.00", "₹ 3,68,500.00", "" } }
                },
                ClosingBannerText = "एकूण कर्ज : 2  |  आरंभिक मुद्दल : ₹ 3,50,000.00  |  व्याज+दंड : ₹ 18,500.00  |  एकूण : ₹ 3,68,500.00",
                SingleLineRows = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "landscape"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "preview_ob_loan.pdf");
        }

        [Fact]
        public void OpeningBalance_BranchLedger_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा",
                ReportTitle = "शाखानिहाय व इतर लेजर शिल्लक",
                LeftMetaLabel = "आर्थिक वर्ष",
                LeftMetaValue = "2026-27",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "31/03/2026 अखेर",
                Kpis = new()
                {
                    new() { Label = "एकूण लेजर्स", Value = "4" },
                    new() { Label = "एकूण नावे (Dr)", Value = "₹ 5,00,000.00" },
                    new() { Label = "एकूण जमा (Cr)", Value = "₹ 5,00,000.00" },
                    new() { Label = "तेरीज तफावत", Value = "संतुलित (₹ 0.00)" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.42f, Align = "center", IsNumeric = true },
                    new() { Header = "शाखा", WidthWeight = 1.4f, Align = "left", IsNumeric = false },
                    new() { Header = "आ.व.", WidthWeight = 0.8f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते गट", WidthWeight = 1.65f, Align = "left", IsNumeric = false },
                    new() { Header = "जी.एल. लेजर नाव", WidthWeight = 2.8f, Align = "left", IsNumeric = false },
                    new() { Header = "स्वरूप", WidthWeight = 0.9f, Align = "center", IsNumeric = false },
                    new() { Header = "नावे Dr (₹)", WidthWeight = 1.25f, Align = "right", IsNumeric = true },
                    new() { Header = "जमा Cr (₹)", WidthWeight = 1.25f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "मुख्य शाखा", "2026-27", "रोख व बँक", "हातची रोख शिल्लक [मॅन्युअल]", "Asset", "1,20,000.00", "-" } },
                    new() { RowKind = "data", Cells = new() { "2", "मुख्य शाखा", "2026-27", "बँक खाते", "जिल्हा बँक चालू [सिंक]", "Asset", "3,80,000.00", "-" } },
                    new() { RowKind = "data", Cells = new() { "3", "मुख्य शाखा", "2026-27", "भाग भांडवल", "सभासद भाग भांडवल [सिंक]", "Liability", "-", "5,00,000.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण बेरीज :", "Dr", "₹ 5,00,000.00", "₹ 5,00,000.00" } }
                },
                ClosingBannerText = "एकूण लेजर्स : 3  |  नावे : ₹ 5,00,000.00  |  जमा : ₹ 5,00,000.00",
                ShowTally = true,
                IsTallied = true,
                TallyDiffAmount = 0m,
                SingleLineRows = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "landscape"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "preview_ob_branch_ledger.pdf");
        }

        [Fact]
        public void OpeningBalance_Customer_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा",
                ReportTitle = "खातेदारनिहाय आरंभिक शिल्लक",
                LeftMetaLabel = "आर्थिक वर्ष",
                LeftMetaValue = "2026-27",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "31/03/2026 अखेर",
                Kpis = new()
                {
                    new() { Label = "एकूण नोंदी", Value = "2" },
                    new() { Label = "एकूण नावे (Dr)", Value = "₹ 5,000.00" },
                    new() { Label = "एकूण जमा (Cr)", Value = "₹ 15,000.00" },
                    new() { Label = "निव्वळ शिल्लक", Value = "₹ 10,000.00 (Cr)" }
                },
                Columns = new()
                {
                    new() { Header = "#", WidthWeight = 0.4f, Align = "center", IsNumeric = true },
                    new() { Header = "CIF क्र.", WidthWeight = 0.9f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना क्र.", WidthWeight = 0.72f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 2.1f, Align = "left", IsNumeric = false },
                    new() { Header = "शाखा", WidthWeight = 1.25f, Align = "left", IsNumeric = false },
                    new() { Header = "जी.एल. लेजर", WidthWeight = 1.85f, Align = "left", IsNumeric = false },
                    new() { Header = "स्रोत", WidthWeight = 1.05f, Align = "center", IsNumeric = false },
                    new() { Header = "नावे Dr (₹)", WidthWeight = 1.15f, Align = "right", IsNumeric = true },
                    new() { Header = "जमा Cr (₹)", WidthWeight = 1.15f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "CIF00101", "11", "राजेश निवृत्ती कांबळे", "मुख्य शाखा", "अनामत रक्कम", "स्वतंत्र", "-", "15,000.00" } },
                    new() { RowKind = "data", Cells = new() { "2", "CIF00102", "12", "अमृता जितेंद्र संकपाळ", "मुख्य शाखा", "इतर येणे [!]", "स्वतंत्र", "5,000.00", "-" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "एकूण बेरीज :", "", "", "Cr", "₹ 5,000.00", "₹ 15,000.00" } }
                },
                ClosingBannerText = "एकूण नोंदी : 2  |  नावे : ₹ 5,000.00  |  जमा : ₹ 15,000.00  |  निव्वळ : ₹ 10,000.00 (Cr)",
                SingleLineRows = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "landscape"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "preview_ob_customer.pdf");
        }
    }
}
