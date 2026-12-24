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
    public class QuestPdfLoanPhase3Tests
    {
        private const string ScratchDir = @"C:\Users\Tushar\.gemini\antigravity\brain\661e0c8b-e122-482b-a8ac-74940b4d4f2d\scratch";

        private static ReportPdfController CreateController() =>
            new(NullLogger<ReportPdfController>.Instance);

        private static void AssertValidPdf(IActionResult result, string previewFileName)
        {
            var fileResult = Assert.IsType<FileContentResult>(result);
            Assert.Equal("application/pdf", fileResult.ContentType);
            Assert.NotNull(fileResult.FileContents);
            Assert.True(fileResult.FileContents.Length > 2000, "Generated PDF should be non-trivial.");
            string header = Encoding.ASCII.GetString(fileResult.FileContents, 0, Math.Min(5, fileResult.FileContents.Length));
            Assert.Equal("%PDF-", header);

            Directory.CreateDirectory(ScratchDir);
            File.WriteAllBytes(Path.Combine(ScratchDir, previewFileName), fileResult.FileContents);
        }

        [Fact]
        public void LoanLedger_EmptyLoans_ReturnsBadRequest()
        {
            var res = CreateController().GenerateLoanLedgerPdf(new LoanLedgerPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void LoanLedger_SingleLoan_WithCollateralAndSchedule_ReturnsValidPdf()
        {
            var req = new LoanLedgerPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                FromDate = "2026-04-01",
                ToDate = "2026-12-23",
                IsConsolidated = false,
                ShowInstallmentChart = true,
                SignatureMode = "3-tier",
                Format = "A4",
                Orientation = "landscape",
                Loans = new()
                {
                    new()
                    {
                        LoanType = "मुदत ठेव तारण कर्ज",
                        LoanAccountNo = "001-232-0000484",
                        LegacyAccountNumber = "142",
                        StatusText = "सुरू",
                        MemberName = "अमृता जितेंद्र संकपाळ",
                        CifNo = "CIF001736",
                        LegacyCustomerNo = "412",
                        MobileNo = "9822001122",
                        AadhaarNo = "XXXX-XXXX-4521",
                        PanNo = "ABCDE1234F",
                        SanctionedAmount = 100000m,
                        InterestRate = 12m,
                        DisbursementDate = "2026-04-01",
                        MaturityDate = "2027-03-31",
                        DurationMonths = 12,
                        InstallmentAmount = 8885m,
                        InstallmentFrequency = "मासिक",
                        InterestCalculationMethod = "Reducing (घटती पद्धत)",
                        LoanInstallmentType = "कर्जावरती",
                        ClosingBalance = 78500m,
                        CapitalizedRecoveryCharges = 250m,
                        UnpaidRecoveryExpenses = 150m,
                        OverdueInstallmentCount = 1,
                        OverduePrincipal = 8500m,
                        OverdueAmount = 320m,
                        GuarantorsText = "1) राजेश निवृत्ती कांबळे  |  2) शामराव आनंदराव सुर्वे",
                        SecurityDetails = "FD पावती क्र. 401/891 व 401/895",
                        IsDepositBackedLoan = true,
                        DepositCollaterals = new()
                        {
                            new()
                            {
                                DepositTypeLabel = "मुदत ठेव (FD)",
                                SchemeName = "१३ महिने ठेव योजना",
                                DepositAccountNo = "001-401-0000891",
                                LegacyDepositAccountNo = "891",
                                HolderName = "अमृता जितेंद्र संकपाळ",
                                OpeningDate = "2025-11-10",
                                MaturityDate = "2026-12-10",
                                InterestRate = 9.5m,
                                DisplayBalance = 75000m,
                                LienAmount = 60000m,
                                LienStatusText = "तारण सक्रिय"
                            },
                            new()
                            {
                                DepositTypeLabel = "मुदत ठेव (FD)",
                                SchemeName = "२४ महिने ठेव योजना",
                                DepositAccountNo = "001-401-0000895",
                                LegacyDepositAccountNo = "895",
                                HolderName = "अमृता जितेंद्र संकपाळ",
                                OpeningDate = "2026-01-15",
                                MaturityDate = "2028-01-15",
                                InterestRate = 10.0m,
                                DisplayBalance = 55000m,
                                LienAmount = 45000m,
                                LienStatusText = "तारण सक्रिय"
                            }
                        },
                        TotalCollateralBalance = 130000m,
                        TotalCollateralLien = 105000m,
                        Transactions = new()
                        {
                            new()
                            {
                                IsOpeningRow = true,
                                SrNoText = "-",
                                DateText = "01/04/2026",
                                ReceiptNo = "-",
                                Particulars = "31/03/2026 ची बाकी",
                                Balance = 0m
                            },
                            new()
                            {
                                SrNoText = "1",
                                DateText = "01/04/2026",
                                ReceiptNo = "PAY-26-001",
                                Particulars = "कर्ज वाटप (Disbursement)",
                                Disbursement = 100000m,
                                Days = 0,
                                Balance = 100000m
                            },
                            new()
                            {
                                SrNoText = "2",
                                DateText = "01/05/2026",
                                ReceiptNo = "REC-26-102",
                                Particulars = "कर्ज हप्ता / वसुली जमा",
                                PrincipalDeposit = 7500m,
                                Interest = 1000m,
                                Days = 30,
                                Total = 8500m,
                                Balance = 92500m
                            },
                            new()
                            {
                                SrNoText = "3",
                                DateText = "05/06/2026",
                                ReceiptNo = "REC-26-218",
                                Particulars = "कर्ज हप्ता / वसुली जमा (वसूली खर्च व इतर फी)",
                                PrincipalDeposit = 6500m,
                                Interest = 1100m,
                                PenalInterest = 120m,
                                ReceivableInterest = 200m,
                                RecoveryCharges = 250m,
                                OtherFees = 50m,
                                Days = 35,
                                Total = 8220m,
                                Balance = 86000m
                            },
                            new()
                            {
                                SrNoText = "4",
                                DateText = "12/07/2026",
                                ReceiptNo = "REC-26-340",
                                IsPending = true,
                                Particulars = "कर्ज हप्ता / वसुली जमा (मंजुरी प्रलंबित)",
                                PrincipalDeposit = 7500m,
                                Interest = 950m,
                                Days = 37,
                                Total = 8450m,
                                Balance = 78500m
                            }
                        },
                        TotalDisbursed = 100000m,
                        TotalPrincipalCr = 21500m,
                        TotalInterest = 3050m,
                        TotalPenal = 120m,
                        TotalReceivable = 200m,
                        TotalCharges = 250m,
                        TotalOtherFees = 50m,
                        TotalReceived = 25170m,
                        InstallmentChart = new()
                        {
                            new() { No = 1, DateText = "01/05/2026", Principal = 7885m, Interest = 1000m, Total = 8885m, Balance = 92115m },
                            new() { No = 2, DateText = "01/06/2026", Principal = 7964m, Interest = 921m, Total = 8885m, Balance = 84151m },
                            new() { No = 3, DateText = "01/07/2026", Principal = 8043m, Interest = 842m, Total = 8885m, Balance = 76108m },
                            new() { No = 4, DateText = "01/08/2026", Principal = 8124m, Interest = 761m, Total = 8885m, Balance = 67984m }
                        },
                        ScheduleTotalPrincipal = 32016m,
                        ScheduleTotalInterest = 3524m,
                        ScheduleTotalAmount = 35540m
                    }
                },
                EndSummaryRows = new()
                {
                    new()
                    {
                        LoanTypeLabel = "मुदत ठेव तारण कर्ज",
                        LoanAmt = 100000m,
                        LoanBaki = 78500m,
                        Vasulpatra = 78500m,
                        ThakBaki = 8500m,
                        YeneVyaj = 4552m,
                        EkunYene = 83202m,
                        ThakBakiDate = "01/08/2026"
                    }
                },
                SingleLoanInterestNote = "व्याज गणना: 12/07/2026 ते 23/12/2026 (164 दिवस @ 12%)",
                ClosingBannerText = "कर्ज बाकी : ₹ 78,500.00  |  येणे व्याज : ₹ 4,552.00  |  एकूण येणे : ₹ 83,202.00"
            };

            AssertValidPdf(CreateController().GenerateLoanLedgerPdf(req), "questpdf_loan_ledger_single_preview.pdf");
        }

        [Fact]
        public void LoanLedger_ConsolidatedMultiLoan_ReturnsValidPdf()
        {
            var req = new LoanLedgerPdfRequestDto
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                FromDate = "2026-04-01",
                ToDate = "2026-12-23",
                IsConsolidated = true,
                ShowInstallmentChart = false,
                SignatureMode = "4-tier",
                Format = "A4",
                Orientation = "landscape",
                Loans = new()
                {
                    new()
                    {
                        LoanType = "मेंबर कर्जे",
                        LoanAccountNo = "001-216-0000101",
                        LegacyAccountNumber = "101",
                        StatusText = "सुरू",
                        MemberName = "सीमा रमेश जाधव",
                        CifNo = "CIF002224",
                        MobileNo = "9850112233",
                        SanctionedAmount = 150000m,
                        InterestRate = 14m,
                        DisbursementDate = "2025-09-10",
                        MaturityDate = "2028-09-10",
                        DurationMonths = 36,
                        InstallmentAmount = 5126m,
                        InstallmentFrequency = "मासिक",
                        ClosingBalance = 112000m,
                        OverdueInstallmentCount = 2,
                        OverduePrincipal = 10250m,
                        GuarantorsText = "1) महेश बबनराव निकम",
                        Transactions = new()
                        {
                            new() { IsOpeningRow = true, DateText = "01/04/2026", ReceiptNo = "-", Particulars = "31/03/2026 ची बाकी", Balance = 124000m },
                            new() { SrNoText = "1", DateText = "15/05/2026", ReceiptNo = "REC-26-410", Particulars = "कर्ज हप्ता / वसुली जमा", PrincipalDeposit = 12000m, Interest = 1950m, Total = 13950m, Days = 44, Balance = 112000m }
                        },
                        TotalPrincipalCr = 12000m,
                        TotalInterest = 1950m,
                        TotalReceived = 13950m
                    },
                    new()
                    {
                        LoanType = "सोनेतारण कर्जे",
                        LoanAccountNo = "001-220-0000205",
                        LegacyAccountNumber = "205",
                        StatusText = "सुरू",
                        MemberName = "सीमा रमेश जाधव",
                        CifNo = "CIF002224",
                        MobileNo = "9850112233",
                        SanctionedAmount = 80000m,
                        InterestRate = 10.5m,
                        DisbursementDate = "2026-06-01",
                        MaturityDate = "2027-05-31",
                        DurationMonths = 12,
                        InstallmentAmount = 0m,
                        InstallmentFrequency = "मुदतीअखेर",
                        ClosingBalance = 80000m,
                        GuarantorsText = "नोंद नाही",
                        SecurityDetails = "सोन्याचे दागिने - 18.50 ग्रॅम",
                        Transactions = new()
                        {
                            new() { SrNoText = "1", DateText = "01/06/2026", ReceiptNo = "PAY-26-508", Particulars = "कर्ज वाटप (Disbursement)", Disbursement = 80000m, Balance = 80000m }
                        },
                        TotalDisbursed = 80000m
                    }
                },
                EndSummaryRows = new()
                {
                    new() { LoanTypeLabel = "मेंबर कर्जे", LoanAmt = 150000m, LoanBaki = 112000m, Vasulpatra = 112000m, ThakBaki = 10250m, YeneVyaj = 9537m, EkunYene = 121537m, ThakBakiDate = "10/10/2026" },
                    new() { LoanTypeLabel = "सोनेतारण कर्जे", LoanAmt = 80000m, LoanBaki = 80000m, Vasulpatra = 80000m, ThakBaki = 0m, YeneVyaj = 4721m, EkunYene = 84721m, ThakBakiDate = "-" }
                },
                ClosingBannerText = "एकूण कर्जे : 2  |  एकूण मुद्दल बाकी : ₹ 1,92,000.00  |  एकूण येणे : ₹ 2,06,258.00"
            };

            AssertValidPdf(CreateController().GenerateLoanLedgerPdf(req), "questpdf_loan_ledger_consolidated_preview.pdf");
        }
    }
}
