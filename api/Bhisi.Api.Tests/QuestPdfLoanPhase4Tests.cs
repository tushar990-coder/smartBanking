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
    public class QuestPdfLoanPhase4Tests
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
        public void GoldPledgeReceipt_EmptyBorrower_ReturnsBadRequest()
        {
            var res = CreateController().GenerateGoldPledgeReceiptPdf(new GoldPledgeReceiptPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void LoanRecoveryNotice_EmptyAccount_ReturnsBadRequest()
        {
            var res = CreateController().GenerateLoanRecoveryNoticePdf(new LoanRecoveryNoticePdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void TabularReport_GoldJewelryRegister_ReturnsValidPdf()
        {
            var req = new TabularReportPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReportTitle = "सोने जिन्नस यादी (GOLD JEWELRY REGISTER)",
                LeftMetaLabel = "एकूण खाती",
                LeftMetaValue = "२ खाती",
                RightMetaLabel = "दिनांक अखेर",
                RightMetaValue = "२३/१२/२०२६",
                FilePrefix = "GoldJewelryRegister",
                Kpis = new()
                {
                    new() { Label = "एकूण सोनेतारण खाती", Value = "२ खाती" },
                    new() { Label = "नोंदवलेले जिन्नस / नग", Value = "२ जिन्नस (३ नग)" },
                    new() { Label = "ग्रॉस / शुद्ध वजन", Value = "३२.५००g / २९.८००g" },
                    new() { Label = "सोनार मूल्यांकन / मुद्दल बाकी", Value = "₹ २,०२,०००.०० / ₹ १,५०,०००.००" }
                },
                Columns = new()
                {
                    new() { Header = "अ.क्र.", WidthWeight = 0.42f, Align = "center", IsNumeric = true },
                    new() { Header = "खाते क्र.", WidthWeight = 0.85f, Align = "center", IsNumeric = true },
                    new() { Header = "जुना क्र.", WidthWeight = 0.6f, Align = "center", IsNumeric = true },
                    new() { Header = "दिनांक", WidthWeight = 0.85f, Align = "center", IsNumeric = true },
                    new() { Header = "कर्जदाराचे नाव", WidthWeight = 1.65f, Align = "left" },
                    new() { Header = "मंजूर ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true },
                    new() { Header = "मुद्दल बाकी ₹", WidthWeight = 0.9f, Align = "right", IsNumeric = true },
                    new() { Header = "दागिना तपशील", WidthWeight = 1.35f, Align = "left" },
                    new() { Header = "कस्टडी / ठिकाण", WidthWeight = 1.1f, Align = "left" },
                    new() { Header = "नग", WidthWeight = 0.42f, Align = "center", IsNumeric = true },
                    new() { Header = "ग्रॉस (g)", WidthWeight = 0.72f, Align = "right", IsNumeric = true },
                    new() { Header = "शुद्ध (g)", WidthWeight = 0.72f, Align = "right", IsNumeric = true },
                    new() { Header = "सिस्टीम ₹", WidthWeight = 0.88f, Align = "right", IsNumeric = true },
                    new() { Header = "सोनार मूल्य ₹", WidthWeight = 0.95f, Align = "right", IsNumeric = true },
                    new() { Header = "सोनार / पावती", WidthWeight = 1.05f, Align = "left" }
                },
                Rows = new()
                {
                    new() { Cells = new() { "१", "२०९-६४१", "४१", "१२/०५/२०२६", "अमृता जितेंद्र संकपाळ", "१,००,०००.००", "८५,०००.००", "मंगळसूत्र (२२K)", "तिजोरी: R-1", "१", "२०.५००", "१८.८००", "१,२८,०००.००", "१,२५,०००.००", "जोशी सराफ (#१०४)" } },
                    new() { Cells = new() { "२", "२०९-६४२", "४२", "१८/०६/२०२६", "सीमा रमेश जाधव", "७०,०००.००", "६५,०००.००", "पाटल्या जोड (२२K)", "तिजोरी: R-2", "२", "१२.०००", "११.०००", "७८,५००.००", "७७,०००.००", "कुलकर्णी सराफ (#११८)" } },
                    new() { RowKind = "grand-total", Cells = new() { "", "", "", "", "एकूण (Grand Total) :", "१,७०,०००.००", "१,५०,०००.००", "जिन्नस: २", "", "३", "३२.५००", "२९.८००", "२,०६,५००.००", "२,०२,०००.००", "" } }
                },
                ClosingBannerText = "एकूण खाती : २  |  निव्वळ वजन : २९.८०० ग्रॅम  |  अधिकृत मूल्यांकन : ₹ २,०२,०००.००"
            };

            AssertValidPdf(CreateController().GenerateTabularReportPdf(req), "questpdf_gold_jewelry_register_preview.pdf");
        }

        [Fact]
        public void GoldPledgeReceipt_DualCopy_ReturnsValidPdf()
        {
            var req = new GoldPledgeReceiptPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली - ४१५३०४",
                Phone = "9822001122",
                RegNo = "SAG/BNK/1234",
                RegDate = "2018-12-17",
                BranchName = "मुख्य शाखा (Main Branch)",
                ReceiptNo = "GLR-2026-0641",
                ReceiptDate = "2026-05-12",
                LoanAccountNo = "001-209-0000641-8",
                LoanSchemeName = "सुवर्ण तारण कर्ज",
                BorrowerName = "अमृता जितेंद्र संकपाळ",
                CifNo = "CIF001736",
                MemberCode = "MEM1354",
                MobileNo = "9822001122",
                Address = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                SanctionedAmount = 100000m,
                PrimaryValuerName = "मे. जोशी सराफ अँड ज्वेलर्स",
                PrimaryValuerReceiptNo = "JV-2026-104",
                PrimaryValuerDate = "2026-05-12",
                TotalQuantity = 3,
                TotalGrossWeight = 26.500m,
                TotalNetWeight = 24.200m,
                OfficialValuation = 158500m,
                ValuationInWords = "एक लाख अठ्ठावन्न हजार पाचशे रुपये फक्त",
                CopyMode = "dual",
                Format = "A4",
                Orientation = "portrait",
                Items = new()
                {
                    new() { SrNo = 1, OrnamentName = "सोन्याचे मंगळसूत्र", Quantity = 1, GrossWeight = 16.500m, NetWeight = 15.000m, PurityText = "22K", GoldRatePerGram = 6550m, Valuation = 98250m, Remarks = "HUID 916" },
                    new() { SrNo = 2, OrnamentName = "सोन्याच्या अंगठ्या", Quantity = 2, GrossWeight = 10.000m, NetWeight = 9.200m, PurityText = "22K", GoldRatePerGram = 6550m, Valuation = 60250m, Remarks = "हॉलमार्क" }
                }
            };

            AssertValidPdf(CreateController().GenerateGoldPledgeReceiptPdf(req), "questpdf_gold_pledge_receipt_preview.pdf");
        }

        [Fact]
        public void LoanRecoveryNotice_A4Portrait_ReturnsValidPdf()
        {
            var req = new LoanRecoveryNoticePdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                SansthaAddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली - 415304 | संपर्क: 9822001122",
                RegNo = "SAG/BNK/1234",
                RegDate = "2018-12-17",
                HeaderTaluka = "ता. कडेगाव",
                HeaderDistrict = "जि. सांगली",
                NoticeDate = "2026-12-23",
                LoanAccountNo = "001-216-0000118-5",
                LoanSchemeName = "मेंबर मध्यम मुदत कर्ज",
                DisbursementDate = "2024-09-10",
                SanctionedAmount = 150000m,
                PrincipalDue = 95000m,
                InterestDue = 11400m,
                OtherExpenses = 500m,
                TotalPayable = 106900m,
                TotalPayableInWords = "अक्षरी रुपये एक लाख सहा हजार नऊशे फक्त",
                DeadlineDays = 7,
                BorrowerName = "सीमा रमेश जाधव",
                BorrowerShortName = "सीमा जाधव",
                BorrowerAddress = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                Guarantor1Name = "महेश बबनराव निकम",
                Guarantor1Address = "पडवळवाडी, ता. कडेगाव, जि. सांगली",
                Guarantor2Name = "चेतन उत्तम जाधव",
                Guarantor2Address = "कडेगाव, ता. कडेगाव, जि. सांगली",
                CoBorrowerName = "",
                CoBorrowerAddress = "",
                Format = "A4",
                Orientation = "portrait"
            };

            AssertValidPdf(CreateController().GenerateLoanRecoveryNoticePdf(req), "questpdf_loan_recovery_notice_preview.pdf");
        }
    }
}
