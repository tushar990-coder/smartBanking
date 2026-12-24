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
    public class QuestPdfPhase3ReportsTests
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
        public void BalanceSheetFormN_WithDisclosures_ReturnsValidPdf()
        {
            var req = new BalanceSheetPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                FinancialYearCode = "2026-2027",
                FromDate = "2026-04-01",
                ToDate = "2026-12-23",
                PreviousYearLabel = "31/03/2026",
                CurrentYearLabel = "23/12/2026",
                Variant = "form-n",
                SignatureMode = "form-n-statutory",
                AuthorizedCapitalPrev = 10000000m,
                AuthorizedCapitalCurr = 10000000m,
                LiabilityRows = new()
                {
                    new() { Label = "1 - वसूल भागभांडवल", Level = 0, IsGroup = true, PrevAmount = 2500000m, CurrAmount = 2575000m },
                    new() { Label = "2 - राखीव व इमारत निधी", Level = 0, IsGroup = true, PrevAmount = 850000m, CurrAmount = 910000m },
                    new() { Label = "3 - ठेवी (Deposits)", Level = 0, IsGroup = true, PrevAmount = 16700000m, CurrAmount = 17510000m },
                    new() { Label = "4 - चालू वर्षाचा निव्वळ नफा", Level = 0, IsGroup = true, PrevAmount = 0m, CurrAmount = 555000m }
                },
                AssetRows = new()
                {
                    new() { Label = "1 - रोख व बँक शिल्लक", Level = 0, IsGroup = true, PrevAmount = 3850000m, CurrAmount = 4250000m },
                    new() { Label = "2 - सभासद कर्जे व येणी", Level = 0, IsGroup = true, PrevAmount = 16200000m, CurrAmount = 17300000m }
                },
                TotalPrevLiabilities = 20050000m,
                TotalLiabilities = 21550000m,
                TotalPrevAssets = 20050000m,
                TotalAssets = 21550000m,
                FormNDisclosures = new FormNDisclosuresPdfDto
                {
                    ActiveLoanAccountsCount = 342,
                    TotalLoanPrincipalOutstanding = 17300000m,
                    OverdueLoanAccountsCount = 19,
                    OverdueLoanPrincipalAmount = 1245000m,
                    ReceivableInterestAmount = 682500m,
                    OverdueInterestAmount = 142300m,
                    ActiveLegalCasesCount = 6,
                    ActiveLegalCasesClaimAmount = 485000m
                }
            };

            AssertValidPdf(CreateController().GenerateBalanceSheetPdf(req), "questpdf_bs_form_n_preview.pdf");
        }

        [Fact]
        public void IbtReconciliation_EmptyReturnsBadRequest_PopulatedReturnsValidPdf()
        {
            var ctrl = CreateController();
            Assert.IsType<BadRequestObjectResult>(ctrl.GenerateIbtReconciliationPdf(new IbtReconciliationPdfRequestDto()));

            var req = new IbtReconciliationPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                FinancialYearCode = "2026-2027",
                FromDate = "2026-04-01",
                ToDate = "2026-12-23",
                TotalTurnover = 1250000m,
                TotalVouchersCount = 14,
                TotalDiscrepancy = 0m,
                OverallStatus = "Matched",
                Pairs = new()
                {
                    new() { BranchAName = "मुख्य शाखा (Main)", BranchAPosition = 450000m, BranchBName = "गोटखिंडी शाखा", BranchBPosition = -450000m, Difference = 0m, IsTallied = true, TotalTurnover = 1250000m, VoucherCount = 14 }
                },
                UnreconciledItems = new()
                {
                    new() { VoucherDate = "2026-12-18", VoucherNo = "002-IBT-26-27-00012", BranchName = "गोटखिंडी शाखा", TargetBranchName = "मुख्य शाखा", Amount = 25000m, Status = "Pending", Reason = "संलग्न व्हाउचर मंजुरी बाकी" }
                },
                Vouchers = new()
                {
                    new() { VoucherDate = "2026-12-15", VoucherNo = "001-IBT-26-27-00044", BranchName = "मुख्य शाखा", TargetBranchName = "गोटखिंडी शाखा", Module = "SAVING", IbtDrCr = "Dr", Amount = 150000m, Narration = "बचत ठेवी आंतर-शाखा वर्ग" },
                    new() { VoucherDate = "2026-12-15", VoucherNo = "002-IBT-26-27-00044", BranchName = "गोटखिंडी शाखा", TargetBranchName = "मुख्य शाखा", Module = "SAVING", IbtDrCr = "Cr", Amount = 150000m, Narration = "बचत ठेवी आंतर-शाखा जमा" }
                }
            };

            AssertValidPdf(ctrl.GenerateIbtReconciliationPdf(req), "questpdf_ibt_preview.pdf");
        }

        [Fact]
        public void Swanidhi_EmptyReturnsBadRequest_PopulatedReturnsValidPdf()
        {
            var ctrl = CreateController();
            Assert.IsType<BadRequestObjectResult>(ctrl.GenerateSwanidhiPdf(new SwanidhiPdfRequestDto()));

            var req = new SwanidhiPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                AsOnDate = "2026-12-23",
                Multiplier = 10m,
                InclusionRows = new()
                {
                    new() { SrNo = "१.", Particular = "वसूल भागभांडवल (Paid-up Share Capital)", Reference = "GL 1", AmountRupees = 2575000m, AmountLakhs = 25.75m, IsBold = true },
                    new() { SrNo = "२.", Particular = "राखीव निधी व इमारत निधी", Reference = "GL 6", AmountRupees = 910000m, AmountLakhs = 9.10m, IsBold = true },
                    new() { SrNo = "", Particular = "इमारत निधी खाते", Reference = "उप-लेजर", AmountRupees = 910000m, AmountLakhs = 9.10m, IsSubItem = true },
                    new() { SrNo = "३.", Particular = "शिल्लक निव्वळ नफा (स्पष्टीकरण-२)", Reference = "नफा वितरण", AmountRupees = 225000m, AmountLakhs = 2.25m, IsBold = true }
                },
                TotalGrossRupees = 3710000m,
                TotalGrossLakhs = 37.10m,
                DeductionRows = new()
                {
                    new() { SrNo = "१.", Particular = "संचित तोटा (Accumulated Loss)", Reference = "-", AmountRupees = 0m, AmountLakhs = 0m }
                },
                TotalDeductionRupees = 0m,
                TotalDeductionLakhs = 0m,
                NetSwanidhiRupees = 3710000m,
                NetSwanidhiLakhs = 37.10m,
                MaxBorrowingLimitRupees = 37100000m,
                SavingBalance = 4360000m,
                FdBalance = 13150000m,
                RdBalance = 1850000m,
                PigmyBalance = 1240000m,
                OutsideBankLoans = 1500000m,
                ActualOutsideLiabilities = 22100000m,
                SurplusHeadroom = 15000000m,
                IsComplied = true,
                ComplianceStatusText = "नियम ३५ चे पालन (सुरक्षित)",
                DetailedComplianceNote = "संस्थेची प्रत्यक्ष बाह्य देयता ही कमाल उचल मर्यादेच्या (१० पट) आत आहे.",
                CertifiedNetProfit = 450000m,
                AverageDividendRate = 9.0m,
                EstimatedDividendAmount = 225000m,
                SurplusProfitInOwnedFunds = 225000m
            };

            AssertValidPdf(ctrl.GenerateSwanidhiPdf(req), "questpdf_swanidhi_preview.pdf");
        }

        [Fact]
        public void CrrReport_EmptyReturnsBadRequest_FullReturnsValidPdf()
        {
            var ctrl = CreateController();
            Assert.IsType<BadRequestObjectResult>(ctrl.GenerateCrrReportPdf(new CrrPdfRequestDto()));

            var req = new CrrPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                AsOnDate = "2026-12-23",
                FromDate = "2026-12-01",
                ToDate = "2026-12-23",
                Scope = "full",
                TargetCrrPercent = 3.0m,
                StatutoryMinPercent = 3.0m,
                StatutoryMaxPercent = 6.0m,
                TotalDeposits = 20600000m,
                FixedDeposits = 13150000m,
                SavingDeposits = 4360000m,
                RecurringDeposits = 1850000m,
                PigmyDeposits = 1240000m,
                CashInHand = 800000m,
                BankCurrentBalances = 3450000m,
                TotalLiquidCash = 4250000m,
                ActualCrrPercent = 20.63m,
                RequiredCrrAmount = 618000m,
                SurplusDeficitAmount = 3632000m,
                ComplianceStatus = "Complied",
                StatusTextMarathi = "नियमाप्रमाणे पूर्ण (Complied)",
                IsEligibleForContribution = true,
                CashDetails = new() { new() { LedgerName = "101 - रोख शिल्लक", AccountType = "Cash", Balance = 800000m } },
                BankCurrentDetails = new() { new() { LedgerName = "170 - जिल्हा मध्यवर्ती बँक चालू खाते", AccountType = "Current", Balance = 3450000m } },
                AverageCrrPercent = 19.45m,
                DeficitDaysCount = 0,
                DailyRows = new()
                {
                    new() { DisplayDate = "22/12/2026", DayOfWeek = "मंगळवार", TotalDeposits = 20500000m, CashInHand = 750000m, BankCurrent = 3400000m, TotalLiquidCash = 4150000m, CrrPercent = 20.24m, RequiredAmount = 615000m, SurplusDeficit = 3535000m, StatusBadge = "पूर्ण" },
                    new() { DisplayDate = "23/12/2026", DayOfWeek = "बुधवार", TotalDeposits = 20600000m, CashInHand = 800000m, BankCurrent = 3450000m, TotalLiquidCash = 4250000m, CrrPercent = 20.63m, RequiredAmount = 618000m, SurplusDeficit = 3632000m, StatusBadge = "पूर्ण" }
                },
                BranchRows = new()
                {
                    new() { BranchName = "मुख्य शाखा (Main)", ApprovedCashLimit = 1000000m, ActualCashBalance = 620000m, Variance = 380000m, InsuranceLimit = 1500000m, IsBreached = false, StatusBadge = "मर्यादेत" },
                    new() { BranchName = "गोटखिंडी शाखा", ApprovedCashLimit = 300000m, ActualCashBalance = 180000m, Variance = 120000m, InsuranceLimit = 500000m, IsBreached = false, StatusBadge = "मर्यादेत" }
                }
            };

            AssertValidPdf(ctrl.GenerateCrrReportPdf(req), "questpdf_crr_preview.pdf");
        }

        [Fact]
        public void RegulatoryMis_EmptyReturnsBadRequest_FullReturnsValidPdf()
        {
            var ctrl = CreateController();
            Assert.IsType<BadRequestObjectResult>(ctrl.GenerateRegulatoryMisPdf(new RegulatoryMisPdfRequestDto()));

            var req = new RegulatoryMisPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                FinancialYear = "2025-2026",
                AsOnDate = "2026-03-31",
                IsLocked = false,
                Sections = new()
                {
                    new()
                    {
                        SectionTitle = "१. संस्थेची सर्वसाधारण व व्यवस्थापन माहिती",
                        Rows = new()
                        {
                            new() { Label = "एकूण शाखा", Value = "2" },
                            new() { Label = "एकूण सभासद", Value = "2,219" },
                            new() { Label = "KYC पूर्ण", Value = "2,180 (98.2%)" },
                            new() { Label = "ऑडिट वर्ग", Value = "A (2024-25)" }
                        }
                    },
                    new()
                    {
                        SectionTitle = "२. भागभांडवल, निधी व ठेवी (Deposit Slabs)",
                        Rows = new()
                        {
                            new() { Label = "वसूल भागभांडवल", Value = "₹ 25,75,000.00" },
                            new() { Label = "स्वनिधी", Value = "₹ 37,10,000.00" },
                            new() { Label = "एकूण ठेवी", Value = "₹ 2,06,00,000.00" },
                            new() { Label = "उचल मर्यादा (१२ पट)", Value = "₹ 4,45,20,000.00" }
                        },
                        TableHeaders = new() { "ठेव स्लॅब तपशील", "खातेदार संख्या", "एकूण रक्कम (₹)" },
                        TableRows = new()
                        {
                            new() { "रु. १,००,००० पर्यंत", "1,420", "₹ 82,50,000.00" },
                            new() { "रु. १,००,००१ ते २,००,०००", "185", "₹ 64,20,000.00" },
                            new() { "रु. ५,००,००० पेक्षा जास्त", "12", "₹ 59,30,000.00" }
                        }
                    },
                    new()
                    {
                        SectionTitle = "३. आर्थिक गुणोत्तरे व एनपीए",
                        Rows = new()
                        {
                            new() { Label = "CRR प्रमाण", Value = "20.63 %" },
                            new() { Label = "SLR प्रमाण", Value = "28.40 %" },
                            new() { Label = "ढोबळ NPA", Value = "2.15 %" },
                            new() { Label = "निव्वळ नफा", Value = "₹ 4,50,000.00" }
                        }
                    }
                },
                DeclarationText = "आम्ही प्रमाणित करतो की वरील सर्व माहिती संस्थेच्या मूळ हिशोबपुस्तकांनुसार सत्य व अचूक आहे.",
                SignatoryName = "श्री. संदीप पाटोळे",
                SignatoryDesignation = "व्यवस्थापक / सचिव",
                DeclarationDate = "2026-03-31"
            };

            AssertValidPdf(ctrl.GenerateRegulatoryMisPdf(req), "questpdf_regulatory_mis_preview.pdf");
        }
    }
}
