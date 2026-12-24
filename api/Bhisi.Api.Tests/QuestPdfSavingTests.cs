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
    public class QuestPdfSavingTests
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
        public void SavingKhatavani_EmptyAccountNo_ReturnsBadRequest()
        {
            var res = CreateController().GenerateSavingKhatavaniPdf(new SavingKhatavaniPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void SavingPassbook_EmptyAccountNo_ReturnsBadRequest()
        {
            var res = CreateController().GenerateSavingPassbookPdf(new SavingPassbookPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void SavingAccountList_Tabular_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "बचत खाते यादी (SAVING ACCOUNT LIST)",
                LeftMetaLabel = "स्थिती",
                LeftMetaValue = "सक्रिय (Active)",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "23/12/2026",
                Kpis = new()
                {
                    new() { Label = "एकूण खाती", Value = "5" },
                    new() { Label = "एकूण बचत शिल्लक", Value = "₹ 1,09,882.00" },
                    new() { Label = "स्थिती", Value = "सक्रिय (Active)" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.55f, Align = "center", IsNumeric = true },
                    new() { Header = "बचत खाते नं.", WidthWeight = 1.65f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना क्र.", WidthWeight = 0.75f, Align = "center", IsNumeric = true },
                    new() { Header = "CIF क्र.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "खातेदाराचे नाव", WidthWeight = 2.60f, Align = "left", IsNumeric = false },
                    new() { Header = "उघडल्याचा दि.", WidthWeight = 1.05f, Align = "center", IsNumeric = true },
                    new() { Header = "किमान शिल्लक", WidthWeight = 1.05f, Align = "right", IsNumeric = true },
                    new() { Header = "शिल्लक रक्कम (₹)", WidthWeight = 1.30f, Align = "right", IsNumeric = true }
                },
                Rows = new()
                {
                    new() { RowKind = "data", Cells = new() { "1", "001-101-0000001-4", "1", "CIF000101", "संदीप सुभाष पाटोळे", "12/02/2026", "500.00", "3,822.00" } },
                    new() { RowKind = "data", Cells = new() { "2", "001-101-0000002-2", "4", "CIF000102", "आशुतोष शरद सावंत", "13/02/2026", "500.00", "500.00" } },
                    new() { RowKind = "data", Cells = new() { "3", "001-101-0000003-0", "3", "CIF000103", "चिरंजीव दादासो तडाखे", "13/02/2026", "500.00", "20,000.00" } },
                    new() { RowKind = "data", Cells = new() { "4", "001-101-0000004-8", "2", "CIF000104", "अमित सयाजी सकटे", "13/02/2026", "500.00", "30,000.00" } },
                    new() { RowKind = "data", Cells = new() { "5", "001-101-0000010-5", "10", "CIF000224", "सीमा रमेश जाधव", "17/03/2026", "500.00", "55,560.00" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण बचत शिल्लक बेरीज :", "", "", "₹ 1,09,882.00" } }
                },
                ClosingBannerText = "एकूण खाती : 5  |  एकूण बचत शिल्लक : ₹ 1,09,882.00",
                ShowTally = false,
                SignatureMode = "3-tier",
                FooterLeftText = "बचत खाते यादी (सक्रिय (Active)) | दि. 23/12/2026 अखेर",
                FilePrefix = "SavingAccountList_Active",
                Format = "A4",
                Orientation = "portrait"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_saving_account_list_preview.pdf");
        }

        [Fact]
        public void SavingKhatavani_WithLienAndOpeningRow_ReturnsValidPdf()
        {
            var req = new SavingKhatavaniPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                FromDate = "2026-04-01",
                ToDate = "2026-12-23",
                AccountNo = "001-101-0000010-5",
                OldAccountNo = "10",
                CustomerName = "सीमा रमेश जाधव",
                CifNo = "CIF00224",
                SchemeName = "सर्वसाधारण बचत ठेव",
                InterestRate = 3.5m,
                MinimumBalance = 500m,
                LienAmount = 5000m,
                CurrentBalance = 35990m,
                AvailableBalance = 30490m,
                TotalDebit = 12000m,
                TotalCredit = 27990m,
                ClosingBalance = 35990m,
                Transactions = new()
                {
                    new() { DateText = "01/04/2026", Particulars = "आरंभीची शिल्लक (Opening Balance)", IsOpeningRow = true, Balance = 20000m },
                    new() { DateText = "12/04/2026", Particulars = "रोख भरणा [REC-26-101]", PassingStatus = "Approved", Credit = 15000m, Balance = 35000m },
                    new() { DateText = "05/05/2026", Particulars = "रोख रक्कम काढली [PAY-26-044]", PassingStatus = "Approved", Debit = 12000m, Balance = 23000m },
                    new() { DateText = "30/06/2026", Particulars = "तिमाही बचत व्याज जमा", PassingStatus = "Approved", Credit = 490m, Balance = 23490m },
                    new() { DateText = "15/11/2026", Particulars = "वर्ग जमा (FD व्याज ट्रान्सफर)", PassingStatus = "Pending", Credit = 12500m, Balance = 35990m }
                },
                ClosingBannerText = "एकूण नावे : ₹ 12,000.00  |  एकूण जमा : ₹ 27,990.00  |  अखेर शिल्लक : ₹ 35,990.00",
                Format = "A4",
                Orientation = "portrait"
            };

            AssertValidPdf(CreateController().GenerateSavingKhatavaniPdf(req), "questpdf_saving_khatavani_preview.pdf");
        }

        [Fact]
        public void SavingPassbook_CoverPage_A5Portrait_ReturnsValidPdf()
        {
            var req = new SavingPassbookPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली - 415304",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                ContactNo = "02347-245123",
                BranchName = "मुख्य शाखा",
                PrintMode = "cover",
                Format = "A5",
                Orientation = "portrait",
                IssueDateText = "23/12/2026",
                AccountNo = "001-101-0000010-5",
                OldAccountNo = "10",
                CifNo = "CIF00224",
                CustomerName = "सीमा रमेश जाधव",
                CustomerNameEng = "SEEMA RAMESH JADHAV",
                Address = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                MobileNo = "9822012345",
                AadhaarNo = "XXXX-XXXX-4521",
                PanNo = "ABCDE1234F",
                OpeningDateText = "17/03/2026",
                SchemeName = "सर्वसाधारण बचत ठेव",
                InterestRate = 3.5m,
                MinimumBalance = 500m,
                NomineeDisplay = "रमेश बाळासो जाधव (नाते: पती)",
                JointHoldersDisplay = "अमृता जितेंद्र संकपाळ [CIF: CIF001736]",
                CurrentBalance = 35990m
            };

            AssertValidPdf(CreateController().GenerateSavingPassbookPdf(req), "questpdf_saving_passbook_cover_preview.pdf");
        }

        [Fact]
        public void SavingPassbook_StandardStatement_ReturnsValidPdf()
        {
            var req = new SavingPassbookPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा",
                PrintMode = "statement",
                StatementPrintType = "standard-cbs",
                Format = "A4",
                Orientation = "portrait",
                FilterLabel = "01/04/2026 ते 23/12/2026",
                StartingLine = 3,
                AccountNo = "001-101-0000010-5",
                OldAccountNo = "10",
                CifNo = "CIF00224",
                CustomerName = "सीमा रमेश जाधव",
                SchemeName = "सर्वसाधारण बचत ठेव",
                InterestRate = 3.5m,
                NomineeDisplay = "रमेश बाळासो जाधव (पती)",
                TotalDebit = 5000m,
                TotalCredit = 20490m,
                ClosingBalance = 35490m,
                Transactions = new()
                {
                    new() { SrNo = 1, DateText = "05/04/2026", Particulars = "रोख भरणा", VoucherOrCheque = "REC-101", Credit = 20000m, Balance = 40000m },
                    new() { SrNo = 2, DateText = "18/05/2026", Particulars = "रोख रक्कम काढली", VoucherOrCheque = "PAY-045", Debit = 5000m, Balance = 35000m },
                    new() { SrNo = 3, DateText = "30/06/2026", Particulars = "तिमाही व्याज जमा", VoucherOrCheque = "INT-Q1", Credit = 490m, Balance = 35490m }
                }
            };

            AssertValidPdf(CreateController().GenerateSavingPassbookPdf(req), "questpdf_saving_passbook_statement_preview.pdf");
        }

        [Fact]
        public void SavingPassbook_BookletDotMatrix_ReturnsValidPdf()
        {
            var req = new SavingPassbookPdfRequestDto
            {
                PrintMode = "statement",
                StatementPrintType = "passbook-booklet",
                Format = "A5",
                Orientation = "portrait",
                StartingLine = 5,
                AccountNo = "001-101-0000010-5",
                Transactions = new()
                {
                    new() { SrNo = 1, DateText = "05/04/2026", Particulars = "रोख भरणा", VoucherOrCheque = "REC-101", Credit = 20000m, Balance = 40000m },
                    new() { SrNo = 2, DateText = "18/05/2026", Particulars = "रोख काढली", VoucherOrCheque = "PAY-045", Debit = 5000m, Balance = 35000m },
                    new() { SrNo = 3, DateText = "30/06/2026", Particulars = "व्याज जमा", VoucherOrCheque = "INT-Q1", Credit = 490m, Balance = 35490m }
                }
            };

            AssertValidPdf(CreateController().GenerateSavingPassbookPdf(req), "questpdf_saving_passbook_booklet_preview.pdf");
        }
    }
}
