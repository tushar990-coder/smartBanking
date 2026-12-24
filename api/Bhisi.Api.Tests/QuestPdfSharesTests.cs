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
    public class QuestPdfSharesTests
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
        public void SharesEndpoints_EmptyRequest_ReturnBadRequest()
        {
            var ctrl = CreateController();
            Assert.IsType<BadRequestObjectResult>(ctrl.GenerateSharesKhatavaniPdf(new SharesKhatavaniPdfRequestDto()));
            Assert.IsType<BadRequestObjectResult>(ctrl.GenerateLabhanshKhatavaniPdf(new LabhanshKhatavaniPdfRequestDto()));
            Assert.IsType<BadRequestObjectResult>(ctrl.GenerateShareCertificatePdf(new ShareCertificatePdfRequestDto()));
        }

        [Fact]
        public void MemberSharesList_TabularReport_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "सभासद शेअर्स बाकी यादी",
                LeftMetaLabel = "लेजर",
                LeftMetaValue = "सभासद भाग भांडवल",
                RightMetaLabel = "दिनांक पर्यंत",
                RightMetaValue = "24/12/2026",
                Kpis = new()
                {
                    new() { Label = "एकूण सभासद", Value = "4" },
                    new() { Label = "एकूण शेअर्स / ठेव बाकी", Value = "₹ 65,000.00" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.5f, Align = "center", IsNumeric = true },
                    new() { Header = "सभासद क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना क्र.", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "सभासदाचे नाव", WidthWeight = 3.1f, Align = "left", IsNumeric = false },
                    new() { Header = "बाकी रक्कम (₹)", WidthWeight = 1.45f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "MEM001", "11", "राजेश निवृत्ती कांबळे", "15,000.00" } },
                    new() { RowKind = "data", Cells = new() { "2", "MEM002", "12", "अमृता जितेंद्र संकपाळ", "10,000.00" } },
                    new() { RowKind = "data", Cells = new() { "3", "MEM003", "15", "संदीप सुभाष पाटोळे (मोठे नाव व पत्ता\nतपासणीसाठी)", "25,000.00" } },
                    new() { RowKind = "data", Cells = new() { "4", "MEM004", "18", "सीमा रमेश जाधव", "15,000.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "एकूण बेरीज :", "₹ 65,000.00" } }
                },
                ClosingBannerText = "एकूण सभासद : 4  |  एकूण बाकी : ₹ 65,000.00",
                SingleLineRows = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "portrait"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "preview_member_shares_list.pdf");
        }

        [Fact]
        public void LabhanshList_TabularReport_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "सभासद लाभांश यादी",
                LeftMetaLabel = "लेजर",
                LeftMetaValue = "देणे लाभांश (2025-26)",
                RightMetaLabel = "दिनांक पर्यंत",
                RightMetaValue = "31/03/2026",
                Kpis = new()
                {
                    new() { Label = "एकूण सभासद", Value = "4" },
                    new() { Label = "एकूण देय लाभांश", Value = "₹ 7,800.00" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.5f, Align = "center", IsNumeric = true },
                    new() { Header = "सभासद क्र.", WidthWeight = 1.25f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना क्र.", WidthWeight = 0.95f, Align = "center", IsNumeric = true },
                    new() { Header = "सभासदाचे नाव", WidthWeight = 3.1f, Align = "left", IsNumeric = false },
                    new() { Header = "लाभांश रक्कम (₹)", WidthWeight = 1.45f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "MEM001", "11", "राजेश निवृत्ती कांबळे", "1,800.00" } },
                    new() { RowKind = "data", Cells = new() { "2", "MEM002", "12", "अमृता जितेंद्र संकपाळ", "1,200.00" } },
                    new() { RowKind = "data", Cells = new() { "3", "MEM003", "15", "संदीप सुभाष पाटोळे", "3,000.00" } },
                    new() { RowKind = "data", Cells = new() { "4", "MEM004", "18", "सीमा रमेश जाधव", "1,800.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "एकूण बेरीज :", "₹ 7,800.00" } }
                },
                ClosingBannerText = "एकूण सभासद : 4  |  एकूण लाभांश : ₹ 7,800.00",
                SingleLineRows = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "portrait"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "preview_labhansh_list.pdf");
        }

        [Fact]
        public void SharesKhatavani_GeneratesSingleLinePdf()
        {
            var req = new SharesKhatavaniPdfRequestDto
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
                MemberNo = "MEM001",
                LegacyMemberNo = "11",
                CifNo = "CIF001734",
                MemberName = "राजेश निवृत्ती कांबळे",
                LedgerName = "सभासद भाग भांडवल",
                OpeningBalance = 10000m,
                TotalDebit = 2500m,
                TotalCredit = 7500m,
                ClosingBalance = 15000m,
                Transactions = new()
                {
                    new() { SrNoText = "-", DateText = "01/04/2026", VoucherNo = "-", Particulars = "आरंभीची शिल्लक (Opening Balance)", Balance = 10000m, IsOpening = true },
                    new() { SrNoText = "1", DateText = "05/04/2026", VoucherNo = "VCH-SHR-0001", Particulars = "अतिरिक्त शेअर वाटप (50 शेअर्स)\nपावती रोख जमा", Credit = 5000m, Balance = 15000m },
                    new() { SrNoText = "2", DateText = "12/06/2026", VoucherNo = "VCH-SHR-0018", Particulars = "शेअर समर्पण / परतावा (25 शेअर्स) बचत खात्यात वर्ग", Debit = 2500m, Balance = 12500m },
                    new() { SrNoText = "3", DateText = "20/09/2026", VoucherNo = "VCH-SHR-0042", Particulars = "अतिरिक्त भाग भांडवल जमा ✅ (लांब तपशील एका ओळीत बसला पाहिजे)", Credit = 2500m, Balance = 15000m }
                },
                ClosingBannerText = "आरंभी : ₹ 10,000.00  |  नावे : ₹ 2,500.00  |  जमा : ₹ 7,500.00  |  अखेरची शेअर्स बाकी : ₹ 15,000.00"
            };

            AssertValidPdf(CreateController().GenerateSharesKhatavaniPdf(req), "preview_shares_khatavani.pdf");
        }

        [Fact]
        public void SharesKhatavani_EmptyTransactions_Succeeds()
        {
            var req = new SharesKhatavaniPdfRequestDto
            {
                SansthaName = "सहकारी पतसंस्था मर्या.",
                MemberNo = "MEM999",
                MemberName = "चाचणी सभासद",
                LedgerName = "भाग भांडवल",
                FromDate = "2026-04-01",
                ToDate = "2026-12-24",
                Transactions = new List<SharesKhatavaniPdfTxDto>()
            };

            var res = CreateController().GenerateSharesKhatavaniPdf(req);
            var file = Assert.IsType<FileContentResult>(res);
            Assert.True(file.FileContents.Length > 1000);
        }

        [Fact]
        public void LabhanshKhatavani_GeneratesSingleLinePdf()
        {
            var req = new LabhanshKhatavaniPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                FromDate = "2025-04-01",
                ToDate = "2026-12-24",
                Format = "A4",
                Orientation = "portrait",
                MemberNo = "MEM001",
                LegacyMemberNo = "11",
                CifNo = "CIF001734",
                MemberName = "राजेश निवृत्ती कांबळे",
                ContactText = "9822012345 | पडवळवाडी",
                LedgerName = "देणे लाभांश",
                TotalShareCount = 150,
                TotalShareCapital = 15000m,
                OpeningBalance = 1200m,
                OpeningBalanceType = "Cr",
                TotalDebit = 1200m,
                TotalCredit = 1800m,
                ClosingBalance = 1800m,
                ClosingBalanceType = "Cr",
                Transactions = new()
                {
                    new() { SrNoText = "-", DateText = "01/04/2025", VoucherNo = "-", ModeText = "आरंभी शिल्लक", Particulars = "आरंभीची देय लाभांश शिल्लक", Balance = 1200m, BalanceType = "Cr", IsOpening = true },
                    new() { SrNoText = "1", DateText = "15/08/2025", VoucherNo = "DIV-2025-001", ModeText = "वर्ग (JV)", Particulars = "वार्षिक लाभांश जमा", FinancialYear = "2024-25", DividendPercentage = 12m, Credit = 1800m, Balance = 3000m, BalanceType = "Cr" },
                    new() { SrNoText = "2", DateText = "20/09/2025", VoucherNo = "PAY-2025-088", ModeText = "बचत वर्ग", Particulars = "मागील लाभांश बचत खात्यात वर्ग\nसंदर्भ मंजूर", Debit = 1200m, Balance = 1800m, BalanceType = "Cr" }
                },
                ClosingBannerText = "एकूण शेअर्स : 150  |  वाटप (Dr) : ₹ 1,200.00  |  जमा (Cr) : ₹ 1,800.00  |  अखेरची देय शिल्लक : ₹ 1,800.00 Cr"
            };

            AssertValidPdf(CreateController().GenerateLabhanshKhatavaniPdf(req), "preview_labhansh_khatavani.pdf");
        }

        [Fact]
        public void ShareCertificateRegister_TabularReport_SingleLine_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "अधिकृत शेअर प्रमाणपत्र नोंदवही",
                LeftMetaLabel = "स्थिती",
                LeftMetaValue = "सर्व स्थिती",
                RightMetaLabel = "कालावधी",
                RightMetaValue = "01/04/2026 ते 24/12/2026",
                Kpis = new()
                {
                    new() { Label = "एकूण प्रमाणपत्रे", Value = "3" },
                    new() { Label = "सक्रिय शेअर्स", Value = "250" },
                    new() { Label = "सक्रिय भागभांडवल", Value = "₹ 25,000.00" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.45f, Align = "center", IsNumeric = true },
                    new() { Header = "प्रमाणपत्र क्र.", WidthWeight = 1.15f, Align = "center", IsNumeric = true },
                    new() { Header = "वाटप दि.", WidthWeight = 0.9f, Align = "center", IsNumeric = true },
                    new() { Header = "सभासद क्र.", WidthWeight = 1.0f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना क्र.", WidthWeight = 0.72f, Align = "center", IsNumeric = true },
                    new() { Header = "सभासदाचे नाव", WidthWeight = 2.35f, Align = "left", IsNumeric = false },
                    new() { Header = "शेअर क्र.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "शेअर्स", WidthWeight = 0.65f, Align = "right", IsNumeric = true },
                    new() { Header = "भागभांडवल (₹)", WidthWeight = 1.2f, Align = "right", IsNumeric = true },
                    new() { Header = "स्थिती", WidthWeight = 0.78f, Align = "center", IsNumeric = false }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "SC-2026-0001", "01/04/2026", "MEM001", "11", "राजेश निवृत्ती कांबळे", "1-100", "100", "10,000.00", "सक्रिय" } },
                    new() { RowKind = "data", Cells = new() { "2", "SC-2026-0002", "05/04/2026", "MEM002", "12", "अमृता जितेंद्र संकपाळ", "101-250", "150", "15,000.00", "सक्रिय" } },
                    new() { RowKind = "data", Cells = new() { "3", "SC-2026-0003", "10/04/2026", "MEM003", "15", "संदीप सुभाष पाटोळे", "251-300", "50", "5,000.00", "रद्द" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "", "", "एकूण सक्रिय :", "250", "₹ 25,000.00", "" } }
                },
                ClosingBannerText = "एकूण प्रमाणपत्रे : 3  |  सक्रिय शेअर्स : 250  |  सक्रिय भागभांडवल : ₹ 25,000.00",
                SingleLineRows = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "landscape"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "preview_share_certificate_register.pdf");
        }

        [Fact]
        public void OfficialShareCertificate_GeneratesSinglePagePdf()
        {
            var req = new ShareCertificatePdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली - 415304",
                ContactLine = "फोन: 02347-241234  |  ई-मेल: info@jyotirlingpat.in",
                RegNo = "SAG/BNK/1234/2018",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                CertificateNo = "SC-2026-0001",
                IssueDateText = "01/04/2026",
                MemberNo = "MEM001",
                LegacyMemberNo = "11",
                AccountNo = "001-SHR-0001",
                CifNo = "CIF001734",
                MemberName = "राजेश निवृत्ती कांबळे",
                MemberNameEng = "Rajesh Nivrutti Kamble",
                FatherHusbandName = "निवृत्ती गणपत कांबळे",
                AddressText = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                MobileOccupationAgeText = "9822012345 (शेती / व्यवसाय), वय: 42",
                MembershipClassLabel = "नियमित सभासद (वर्ग अ)",
                NomineeText = "सुनिता राजेश कांबळे (पत्नी)",
                JointMemberNames = "अमित राजेश कांबळे",
                FromShareNo = 101,
                ToShareNo = 250,
                NumberOfShares = 150,
                FaceValue = 100m,
                FaceValueWords = "रुपये शंभर फक्त",
                TotalAmount = 15000m,
                AmountInWords = "रुपये पंधरा हजार फक्त",
                Status = "Active",
                IsDuplicate = false,
                PaperBgColor = "#FFFDF5"
            };

            AssertValidPdf(CreateController().GenerateShareCertificatePdf(req), "preview_official_share_certificate.pdf");
        }

        [Fact]
        public void OfficialShareCertificate_DuplicateAndCancelled_WithEmojiSanitization_Succeeds()
        {
            var req = new ShareCertificatePdfRequestDto
            {
                SansthaName = "सहकारी पतसंस्था मर्या. 🏛️",
                CertificateNo = "SC-DUP-0099",
                IssueDateText = "24/12/2026",
                MemberNo = "MEM099",
                MemberName = "चाचणी सभासद ✅\nनवीन ओळ",
                FromShareNo = 501,
                ToShareNo = 510,
                NumberOfShares = 10,
                FaceValue = 100m,
                FaceValueWords = "रुपये शंभर फक्त",
                TotalAmount = 1000m,
                AmountInWords = "रुपये एक हजार फक्त",
                Status = "Cancelled",
                IsDuplicate = true,
                PaperBgColor = "#F4F8FC"
            };

            var res = CreateController().GenerateShareCertificatePdf(req);
            var file = Assert.IsType<FileContentResult>(res);
            Assert.True(file.FileContents.Length > 1000);
        }
    }
}
