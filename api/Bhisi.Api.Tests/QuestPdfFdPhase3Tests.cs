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
    public class QuestPdfFdPhase3Tests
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
        public void FdLedger_EmptyGroups_ReturnsBadRequest()
        {
            var res = CreateController().GenerateFdLedgerPdf(new FdLedgerPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void FdLedger_SingleAccountWithLienAndSplitOpening_ReturnsValidPdf()
        {
            var req = new FdLedgerPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                PeriodText = "01/04/2026 ते 23/12/2026",
                CustomerHeaderText = "अमृता जितेंद्र संकपाळ (CIF001736)",
                LedgerViewMode = "single",
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "landscape",
                TotalAccountsCount = 1,
                TotalPrincipal = 100000m,
                TotalOpening = 104500m,
                TotalDebit = 1500m,
                TotalCredit = 3000m,
                TotalClosing = 106000m,
                SchemeGroups = new()
                {
                    new()
                    {
                        SchemeName = "१३ महिने मुदत ठेव योजना",
                        SchemeCode = "FD13",
                        AccountsCount = 1,
                        TotalDepositAmount = 100000m,
                        TotalMaturityAmount = 110500m,
                        PeriodTotalDebit = 1500m,
                        PeriodTotalCredit = 3000m,
                        ClosingBalance = 106000m,
                        Accounts = new()
                        {
                            new()
                            {
                                AccountNo = "001-401-0000891-5",
                                LegacyAccountNumber = "891",
                                SchemeName = "१३ महिने मुदत ठेव योजना",
                                StatusText = "चालू (Active)",
                                CustomerName = "अमृता जितेंद्र संकपाळ",
                                CifNo = "CIF001736",
                                OpeningDate = "2025-11-10",
                                MaturityDate = "2026-12-10",
                                DurationDisplay = "13 महिने",
                                InterestRate = 9.5m,
                                DepositAmount = 100000m,
                                MaturityAmount = 110500m,
                                NomineeDisplay = "जितेंद्र संकपाळ (पती)",
                                RenewalCount = 1,
                                OriginalOpeningDate = "2024-10-10",
                                IsLienMarked = true,
                                LienLoanAccountNo = "001-232-0000484",
                                LienAmount = 80000m,
                                ShowOpeningRow = true,
                                OpeningDateText = "01/04/2026",
                                OpeningBalance = 104500m,
                                OpeningPrincipalBalance = 100000m,
                                OpeningInterestBalance = 4500m,
                                Transactions = new()
                                {
                                    new() { SrNoText = "1", DateText = "30/06/2026", VoucherNo = "JV-FD-INT-011", Narration = "मुदत ठेव तिमाही व्याज जमा", InterestPosted = 1500m, Balance = 106000m },
                                    new() { SrNoText = "2", DateText = "15/07/2026", VoucherNo = "JV-MIS-045", IsPending = true, Narration = "मुदत ठेव मासिक व्याज ट्रान्सफर (07/2026)", InterestPaid = 1500m, Balance = 104500m },
                                    new() { SrNoText = "3", DateText = "30/09/2026", VoucherNo = "JV-FD-INT-088", Narration = "मुदत ठेव तिमाही व्याज जमा", InterestPosted = 1500m, Balance = 106000m }
                                },
                                TotalPrincipalDr = 0m,
                                TotalPrincipalCr = 0m,
                                TotalInterestPosted = 3000m,
                                TotalInterestPaid = 1500m,
                                ClosingBalance = 106000m
                            }
                        }
                    }
                },
                ClosingBannerText = "एकूण खाती : 1  |  एकूण मुद्दल : ₹ 1,00,000.00  |  अखेर शिल्लक : ₹ 1,06,000.00"
            };
            AssertValidPdf(CreateController().GenerateFdLedgerPdf(req), "questpdf_fd_ledger_single_preview.pdf");
        }

        [Fact]
        public void FdLedger_ConsolidatedScheme_ReturnsValidPdf()
        {
            var req = new FdLedgerPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                PeriodText = "01/04/2026 ते 23/12/2026",
                CustomerHeaderText = "सीमा रमेश जाधव (CIF002224)",
                LedgerViewMode = "consolidated",
                SignatureMode = "4-tier",
                Format = "A4",
                Orientation = "landscape",
                TotalAccountsCount = 2,
                TotalPrincipal = 150000m,
                TotalOpening = 155000m,
                TotalDebit = 0m,
                TotalCredit = 4500m,
                TotalClosing = 159500m,
                SchemeGroups = new()
                {
                    new()
                    {
                        SchemeName = "१२ महिने नियमित मुदत ठेव",
                        SchemeCode = "FD12",
                        AccountsCount = 2,
                        TotalDepositAmount = 150000m,
                        TotalMaturityAmount = 165000m,
                        PeriodTotalDebit = 0m,
                        PeriodTotalCredit = 4500m,
                        ClosingBalance = 159500m,
                        Accounts = new()
                        {
                            new() { AccountNo = "001-401-0000902", LegacyAccountNumber = "902", OpeningDate = "2026-01-10", MaturityDate = "2027-01-10", InterestRate = 10m, DepositAmount = 100000m, OpeningBalance = 103500m, ClosingBalance = 106500m, StatusText = "Active" },
                            new() { AccountNo = "001-401-0000918", LegacyAccountNumber = "918", OpeningDate = "2026-02-01", MaturityDate = "2027-02-01", InterestRate = 9.5m, DepositAmount = 50000m, OpeningBalance = 51500m, ClosingBalance = 53000m, StatusText = "Active" }
                        },
                        ConsShowOpeningRow = true,
                        ConsOpeningDateText = "01/04/2026",
                        ConsOpeningBalance = 155000m,
                        ConsOpeningPrincipal = 150000m,
                        ConsOpeningInterest = 5000m,
                        ConsTransactions = new()
                        {
                            new() { SrNoText = "1", DateText = "30/06/2026", AccountLabel = "401-902 (902)", VoucherNo = "JV-FD-INT-101", Narration = "मुदत ठेव व्याज जमा", InterestPosted = 3000m, Balance = 158000m },
                            new() { SrNoText = "2", DateText = "30/06/2026", AccountLabel = "401-918 (918)", VoucherNo = "JV-FD-INT-102", Narration = "मुदत ठेव व्याज जमा", InterestPosted = 1500m, Balance = 159500m }
                        },
                        ConsTotalInterestPosted = 4500m
                    }
                },
                ClosingBannerText = "एकत्रित खाती : 2  |  मुद्दल : ₹ 1,50,000.00  |  अखेर शिल्लक : ₹ 1,59,500.00"
            };
            AssertValidPdf(CreateController().GenerateFdLedgerPdf(req), "questpdf_fd_ledger_consolidated_preview.pdf");
        }
    }
}
