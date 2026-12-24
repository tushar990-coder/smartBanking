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
    public class QuestPdfFdPhase1Tests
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
        public void FdCustomerSummary_NullRequest_ReturnsBadRequest()
        {
            var res = CreateController().GenerateFdCustomerSummaryPdf(null!);
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void FdCustomerSummary_DualColumn_MultiPage_ReturnsValidPdf()
        {
            string[] names =
            {
                "अमृता जितेंद्र संकपाळ", "सीमा रमेश जाधव", "राजेश निवृत्ती कांबळे",
                "शामराव आनंदराव सुर्वे", "महेश बबनराव निकम", "चेतन उत्तम जाधव",
                "अंजना विलास अटुगडे", "धनाजी तानाजी फाळके", "बबन शंकर शिंदे",
                "सचिन प्रकाश सुतार"
            };

            var rows = new List<FdCustomerSummaryPdfRowDto>();
            decimal totalDep = 0m;
            for (int i = 1; i <= 65; i++)
            {
                decimal dep = 15000m + (i * 2500m);
                totalDep += dep;
                rows.Add(new FdCustomerSummaryPdfRowDto
                {
                    SrNo = i,
                    AccountOrCifNo = $"CIF{1000 + i:D4}",
                    CustomerName = names[(i - 1) % names.Length],
                    FdCount = (i % 3 == 0) ? 2 : 1,
                    DepositAmount = dep,
                    MaturityAmount = dep * 1.1m
                });
            }

            var req = new FdCustomerSummaryPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                AsOfDate = "2026-12-23",
                ViewMode = "DualColumn",
                RowsPerColumn = 30,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "portrait",
                TotalCustomers = rows.Count,
                TotalFdCount = 86,
                TotalDepositAmount = totalDep,
                TotalMaturityAmount = totalDep * 1.1m,
                Rows = rows
            };

            AssertValidPdf(CreateController().GenerateFdCustomerSummaryPdf(req), "questpdf_fd_customer_summary_dual_preview.pdf");
        }

        [Fact]
        public void FdCustomerSummary_DetailedWithReceipts_ReturnsValidPdf()
        {
            var req = new FdCustomerSummaryPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                AsOfDate = "2026-12-23",
                ViewMode = "Detailed",
                IncludeReceiptBreakdown = true,
                SignatureMode = "4-tier",
                Format = "A4",
                Orientation = "landscape",
                TotalCustomers = 3,
                TotalFdCount = 4,
                TotalDepositAmount = 275000m,
                TotalMaturityAmount = 304500m,
                Rows = new()
                {
                    new()
                    {
                        SrNo = 1, AccountOrCifNo = "CIF001736", CustomerName = "अमृता जितेंद्र संकपाळ", MobileNo = "9822001122",
                        FdCount = 2, DepositAmount = 125000m, MaturityAmount = 138500m,
                        Accounts = new()
                        {
                            new() { AccountNo = "001-401-0000891", LegacyAccountNumber = "891", SchemeName = "१३ महिने मुदत ठेव", OpeningDate = "2026-01-10", MaturityDate = "2027-02-10", InterestRate = 9.5m, DepositAmount = 75000m, MaturityAmount = 82750m },
                            new() { AccountNo = "001-401-0000895", LegacyAccountNumber = "895", SchemeName = "२४ महिने मुदत ठेव", OpeningDate = "2026-03-15", MaturityDate = "2028-03-15", InterestRate = 10.0m, DepositAmount = 50000m, MaturityAmount = 55750m }
                        }
                    },
                    new()
                    {
                        SrNo = 2, AccountOrCifNo = "CIF002224", CustomerName = "सीमा रमेश जाधव", MobileNo = "9850112233",
                        FdCount = 1, DepositAmount = 100000m, MaturityAmount = 111000m,
                        Accounts = new()
                        {
                            new() { AccountNo = "001-401-0000902", LegacyAccountNumber = "902", SchemeName = "१२ महिने दामदुप्पट", OpeningDate = "2026-02-01", MaturityDate = "2027-02-01", InterestRate = 11.0m, DepositAmount = 100000m, MaturityAmount = 111000m }
                        }
                    },
                    new()
                    {
                        SrNo = 3, AccountOrCifNo = "CIF001734", CustomerName = "राजेश निवृत्ती कांबळे", MobileNo = "9822110099",
                        FdCount = 1, DepositAmount = 50000m, MaturityAmount = 55000m,
                        Accounts = new()
                        {
                            new() { AccountNo = "001-401-0000918", SchemeName = "१२ महिने नियमित", OpeningDate = "2026-04-05", MaturityDate = "2027-04-05", InterestRate = 10.0m, DepositAmount = 50000m, MaturityAmount = 55000m }
                        }
                    }
                }
            };

            AssertValidPdf(CreateController().GenerateFdCustomerSummaryPdf(req), "questpdf_fd_customer_summary_detailed_preview.pdf");
        }
    }
}
