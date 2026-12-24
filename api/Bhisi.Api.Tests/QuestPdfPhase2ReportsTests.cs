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
    public class QuestPdfPhase2ReportsTests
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

        private static GeneralLedgerPdfRequestDto BuildGeneralLedgerRequest(string format = "A4", string orientation = "landscape") =>
            new()
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "मुख्य शाखा (Main Branch)",
                LedgerCode = "46",
                LedgerName = "सेव्हिंग ठेव (Saving Deposit)",
                AccountGroupName = "ठेवी (Deposits)",
                FromDate = "2026-04-01",
                ToDate = "2026-04-15",
                OpeningBalance = 1245600.00m,
                OpeningType = "Cr",
                TotalDebit = 191000.00m,
                TotalCredit = 264490.00m,
                ClosingBalance = 1319090.00m,
                ClosingType = "Cr",
                Format = format,
                Orientation = orientation,
                Transactions = new List<GeneralLedgerPdfTxDto>
                {
                    new() { Date = "2026-04-01", VoucherNo = "001-REC-26-27-00005", Narration = "रोख बचत जमा — CIF001447 रोहण शिवाजी खोत", Debit = 0m, Credit = 12500m, Balance = 1258100m, BalanceType = "Cr" },
                    new() { Date = "2026-04-01", VoucherNo = "001-PAY-26-27-00010", Narration = "बचत नावे (वर्ग) — CIF002224 सीमा रमेश जाधव", Debit = 41000m, Credit = 0m, Balance = 1217100m, BalanceType = "Cr" },
                    new() { Date = "2026-04-02", VoucherNo = "001-JV-26-27-00105", Narration = "कर्ज वाटप वर्ग — CIF000001 शामराव आनंदराव सुर्वे", Debit = 0m, Credit = 100000m, Balance = 1317100m, BalanceType = "Cr" },
                    new() { Date = "2026-04-04", VoucherNo = "001-PAY-26-27-00048", Narration = "रोख बचत काढणे — CIF000692 भिमराव अण्णा खोत", Debit = 150000m, Credit = 0m, Balance = 1167100m, BalanceType = "Cr" },
                    new() { Date = "2026-04-10", VoucherNo = "001-JV-26-27-00188", Narration = "मुदत ठेव व्याज वर्ग — सागर रघुनाथ फाळके", Debit = 0m, Credit = 151990m, Balance = 1319090m, BalanceType = "Cr" }
                }
            };

        private static TrialBalancePdfRequestDto BuildTrialBalanceRequest(string variant = "standard", string viewMode = "terij1", bool marathi = true) =>
            new()
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                FinancialYearCode = "2026-2027",
                FromDate = "2026-04-01",
                ToDate = "2026-12-23",
                Variant = variant,
                ViewMode = viewMode,
                SignatureMode = variant == "namuna-n" ? "statutory-auditor" : "4-tier",
                IsMarathiDigits = marathi,
                PendingVouchersCount = variant == "namuna-n" ? 2 : 0,
                PendingVouchersAmount = variant == "namuna-n" ? 15000m : 0m,
                IsBalanced = true,
                ClosingDifference = 0m,
                Format = "A4",
                Orientation = viewMode == "flat" ? "landscape" : "portrait",
                Section1Groups = new List<TerijPdfGroupDto>
                {
                    new()
                    {
                        Heading = "१. देयता व भांडवल (Liabilities)",
                        SubTotalLabel = "उप-एकूण देयता :",
                        Rows = new List<TerijPdfRowDto>
                        {
                            new() { Code = "1", Name = "सभासद भाग भांडवल", SignedOpening = 2500000m, Debit = 50000m, Credit = 125000m, SignedClosing = 2575000m },
                            new() { Code = "6", Name = "राखीव व इमारत निधी", SignedOpening = 850000m, Debit = 0m, Credit = 60000m, SignedClosing = 910000m },
                            new() { Code = "46", Name = "सेव्हिंग ठेव (बचत)", SignedOpening = 4200000m, Debit = 650000m, Credit = 810000m, SignedClosing = 4360000m },
                            new() { Code = "48", Name = "मुदत ठेव (FD)", SignedOpening = 12500000m, Debit = 1200000m, Credit = 1850000m, SignedClosing = 13150000m }
                        },
                        Totals = new TerijPdfTotalsDto { Opening = 20050000m, Debit = 1900000m, Credit = 2845000m, Closing = 20995000m }
                    },
                    new()
                    {
                        Heading = "२. उत्पन्न / जमा बाजू (Income)",
                        SubTotalLabel = "उप-एकूण उत्पन्न :",
                        Rows = new List<TerijPdfRowDto>
                        {
                            new() { Code = "301", Name = "कर्जावरील व्याज उत्पन्न", SignedOpening = 0m, Debit = 0m, Credit = 1480000m, SignedClosing = 1480000m },
                            new() { Code = "315", Name = "प्रवेश फी व प्रोसेसिंग फी", SignedOpening = 0m, Debit = 0m, Credit = 95000m, SignedClosing = 95000m }
                        },
                        Totals = new TerijPdfTotalsDto { Opening = 0m, Debit = 0m, Credit = 1575000m, Closing = 1575000m }
                    }
                },
                Section1Total = new TerijPdfTotalsDto { Opening = 20050000m, Debit = 1900000m, Credit = 4420000m, Closing = 22570000m },
                Section2Groups = new List<TerijPdfGroupDto>
                {
                    new()
                    {
                        Heading = "३. मालमत्ता व येणी (Assets)",
                        SubTotalLabel = "उप-एकूण मालमत्ता :",
                        Rows = new List<TerijPdfRowDto>
                        {
                            new() { Code = "101", Name = "रोख शिल्लक (Cash in Hand)", SignedOpening = 650000m, Debit = 2100000m, Credit = 1950000m, SignedClosing = 800000m },
                            new() { Code = "170", Name = "जिल्हा मध्यवर्ती बँक चालू खाते", SignedOpening = 3200000m, Debit = 1400000m, Credit = 1150000m, SignedClosing = 3450000m },
                            new() { Code = "216", Name = "मेंबर कर्जे (तारण व पगार)", SignedOpening = 16200000m, Debit = 2500000m, Credit = 1400000m, SignedClosing = 17300000m }
                        },
                        Totals = new TerijPdfTotalsDto { Opening = 20050000m, Debit = 6000000m, Credit = 4500000m, Closing = 21550000m }
                    },
                    new()
                    {
                        Heading = "४. खर्च / नावे बाजू (Expenses)",
                        SubTotalLabel = "उप-एकूण खर्च :",
                        Rows = new List<TerijPdfRowDto>
                        {
                            new() { Code = "401", Name = "मुदत ठेवींवरील व्याज खर्च", SignedOpening = 0m, Debit = 780000m, Credit = 0m, SignedClosing = 780000m },
                            new() { Code = "415", Name = "कर्मचारी पगार व आस्थापना खर्च", SignedOpening = 0m, Debit = 240000m, Credit = 0m, SignedClosing = 240000m }
                        },
                        Totals = new TerijPdfTotalsDto { Opening = 0m, Debit = 1020000m, Credit = 0m, Closing = 1020000m }
                    }
                },
                Section2Total = new TerijPdfTotalsDto { Opening = 20050000m, Debit = 7020000m, Credit = 4500000m, Closing = 22570000m },
                FlatRows = new List<TrialBalanceFlatPdfRowDto>
                {
                    new() { Code = "1", Name = "सभासद भाग भांडवल", IsGroup = false, OpeningCr = 2500000m, TransDr = 50000m, TransCr = 125000m, ClosingCr = 2575000m },
                    new() { Code = "101", Name = "रोख शिल्लक", IsGroup = false, OpeningDr = 650000m, TransDr = 2100000m, TransCr = 1950000m, ClosingDr = 800000m }
                },
                GrossTotals = new TrialBalanceGrossTotalsDto
                {
                    OpeningDr = 20050000m, OpeningCr = 20050000m,
                    TransDr = 8920000m, TransCr = 8920000m,
                    ClosingDr = 22570000m, ClosingCr = 22570000m
                }
            };

        private static ProfitAndLossPdfRequestDto BuildPnlRequest() =>
            new()
            {
                SansthaName = "जोतिर्लिंग ग्रामीण बिगरशेती सह. पतसंस्था मर्या. पडवळवाडी",
                AddressLine = "मु. पो. पडवळवाडी, ता. कडेगाव, जि. सांगली",
                RegNo = "SAG/BNK/1234",
                RegDate = "17/12/2018",
                BranchName = "सर्व शाखा (एकत्रित)",
                FinancialYearCode = "2026-2027",
                FromDate = "2026-04-01",
                ToDate = "2026-12-23",
                PreviousYearHeading = "मागील वर्ष",
                PreviousYearLabel = "2025-2026",
                CurrentYearLabel = "23/12/2026",
                SignatureMode = "form-n-statutory",
                Format = "A4",
                Orientation = "landscape",
                ExpenseRows = new List<PnlPdfRowDto>
                {
                    new() { Label = "1 - ठेवींवरील व्याज खर्च", Level = 0, IsGroup = true, PrevAmount = 890000m, CurrAmount = 1020000m },
                    new() { Label = "401 - मुदत ठेव व्याज", Level = 1, PrevAmount = 680000m, CurrAmount = 780000m },
                    new() { Label = "402 - बचत ठेव व्याज", Level = 1, PrevAmount = 210000m, CurrAmount = 240000m },
                    new() { Label = "2 - व्यवस्थापन व आस्थापना खर्च", Level = 0, IsGroup = true, PrevAmount = 320000m, CurrAmount = 355000m },
                    new() { Label = "415 - कर्मचारी पगार व भत्ते", Level = 1, PrevAmount = 220000m, CurrAmount = 240000m },
                    new() { Label = "418 - छपाई, स्टेशनरी व भाडे", Level = 1, PrevAmount = 100000m, CurrAmount = 115000m },
                    new() { Label = "चालू वर्षाचा निव्वळ नफा (Net Profit)", Level = 0, IsNetRow = true, PrevAmount = 290000m, CurrAmount = 415000m }
                },
                IncomeRows = new List<PnlPdfRowDto>
                {
                    new() { Label = "1 - व्याज व गुंतवणूक उत्पन्न", Level = 0, IsGroup = true, PrevAmount = 1410000m, CurrAmount = 1695000m },
                    new() { Label = "301 - कर्जावरील व्याज उत्पन्न", Level = 1, PrevAmount = 1230000m, CurrAmount = 1480000m },
                    new() { Label = "305 - बँक गुंतवणूक व्याज", Level = 1, PrevAmount = 180000m, CurrAmount = 215000m },
                    new() { Label = "2 - इतर उत्पन्न व फी", Level = 0, IsGroup = true, PrevAmount = 90000m, CurrAmount = 95000m },
                    new() { Label = "315 - प्रवेश फी व प्रोसेसिंग फी", Level = 1, PrevAmount = 90000m, CurrAmount = 95000m }
                },
                GrandLeftPrev = 1500000m,
                GrandLeftCurr = 1790000m,
                GrandRightPrev = 1500000m,
                GrandRightCurr = 1790000m,
                NetProfit = 415000m,
                NetLoss = 0m
            };

        private static BalanceSheetPdfRequestDto BuildBalanceSheetRequest(string variant = "standard") =>
            new()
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
                Variant = variant,
                SignatureMode = variant == "form-n" ? "form-n-statutory" : "3-tier",
                AuthorizedCapitalPrev = 10000000m,
                AuthorizedCapitalCurr = 10000000m,
                Format = "A4",
                Orientation = "landscape",
                LiabilityRows = new List<BsPdfRowDto>
                {
                    new() { Label = "1 - वसूल भागभांडवल", Level = 0, IsGroup = true, PrevAmount = 2500000m, CurrAmount = 2575000m },
                    new() { Label = "1 - सभासद भाग", Level = 1, PrevAmount = 2500000m, CurrAmount = 2575000m },
                    new() { Label = "2 - राखीव व इतर निधी", Level = 0, IsGroup = true, PrevAmount = 850000m, CurrAmount = 910000m },
                    new() { Label = "6 - इमारत निधी", Level = 1, PrevAmount = 850000m, CurrAmount = 910000m },
                    new() { Label = "3 - ठेवी (Deposits)", Level = 0, IsGroup = true, PrevAmount = 16700000m, CurrAmount = 17510000m },
                    new() { Label = "46 - सेव्हिंग ठेव", Level = 1, PrevAmount = 4200000m, CurrAmount = 4360000m },
                    new() { Label = "48 - मुदत ठेव (FD)", Level = 1, PrevAmount = 12500000m, CurrAmount = 13150000m },
                    new() { Label = "4 - निव्वळ नफा (चालू वर्ष)", Level = 0, IsGroup = true, PrevAmount = 0m, CurrAmount = 555000m }
                },
                AssetRows = new List<BsPdfRowDto>
                {
                    new() { Label = "1 - रोख व बँक शिल्लक", Level = 0, IsGroup = true, PrevAmount = 3850000m, CurrAmount = 4250000m },
                    new() { Label = "101 - रोख शिल्लक", Level = 1, PrevAmount = 650000m, CurrAmount = 800000m },
                    new() { Label = "170 - जिल्हा मध्यवर्ती बँक", Level = 1, PrevAmount = 3200000m, CurrAmount = 3450000m },
                    new() { Label = "2 - सभासद कर्जे व येणी", Level = 0, IsGroup = true, PrevAmount = 16200000m, CurrAmount = 17300000m },
                    new() { Label = "216 - मेंबर कर्जे", Level = 1, PrevAmount = 12200000m, CurrAmount = 13000000m },
                    new() { Label = "220 - सोनेतारण कर्जे", Level = 1, PrevAmount = 4000000m, CurrAmount = 4300000m }
                },
                TotalPrevLiabilities = 20050000m,
                TotalLiabilities = 21550000m,
                TotalPrevAssets = 20050000m,
                TotalAssets = 21550000m
            };

        [Fact]
        public void GeneralLedger_EmptyRequest_ReturnsBadRequest()
        {
            var res = CreateController().GenerateGeneralLedgerPdf(new GeneralLedgerPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void GeneralLedger_A4LandscapeAndLegalPortrait_ReturnValidPdf()
        {
            var ctrl = CreateController();
            AssertValidPdf(ctrl.GenerateGeneralLedgerPdf(BuildGeneralLedgerRequest("A4", "landscape")), "questpdf_general_ledger_preview.pdf");
            AssertValidPdf(ctrl.GenerateGeneralLedgerPdf(BuildGeneralLedgerRequest("Legal", "portrait")));
        }

        [Fact]
        public void GeneralLedger_NarrationWithEmojiGlyphs_DoesNotThrowAndReturnsValidPdf()
        {
            var req = BuildGeneralLedgerRequest("A4", "landscape");
            req.Transactions.Add(new GeneralLedgerPdfTxDto
            {
                Date = "2026-04-12",
                VoucherNo = "001-JV-26-27-00201",
                Narration = "मुदतपूर्व बंद व कर्ज वजावट (FD Premature & Loan Set-Off): 001-401-0000608-3 -> कर्ज: 001-204-0000484 ✍️ ✅ ⚠️ 🔒",
                Debit = 50000m,
                Credit = 0m,
                Balance = 1269090m,
                BalanceType = "Cr"
            });

            var res = CreateController().GenerateGeneralLedgerPdf(req);
            AssertValidPdf(res);
        }

        [Fact]
        public void TrialBalance_EmptyRequest_ReturnsBadRequest()
        {
            var res = CreateController().GenerateTrialBalancePdf(new TrialBalancePdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void TrialBalance_TerijNamunaNAndFlat_ReturnValidPdf()
        {
            var ctrl = CreateController();
            AssertValidPdf(ctrl.GenerateTrialBalancePdf(BuildTrialBalanceRequest("namuna-n", "terij1", true)), "questpdf_trial_balance_preview.pdf");
            AssertValidPdf(ctrl.GenerateTrialBalancePdf(BuildTrialBalanceRequest("standard", "flat", false)));
        }

        [Fact]
        public void ProfitAndLoss_EmptyRequest_ReturnsBadRequest()
        {
            var res = CreateController().GenerateProfitAndLossPdf(new ProfitAndLossPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void ProfitAndLoss_A4Landscape_ReturnsValidPdf()
        {
            var ctrl = CreateController();
            AssertValidPdf(ctrl.GenerateProfitAndLossPdf(BuildPnlRequest()), "questpdf_profit_loss_preview.pdf");
        }

        [Fact]
        public void BalanceSheet_EmptyRequest_ReturnsBadRequest()
        {
            var res = CreateController().GenerateBalanceSheetPdf(new BalanceSheetPdfRequestDto());
            Assert.IsType<BadRequestObjectResult>(res);
        }

        [Fact]
        public void BalanceSheet_StandardAndFormN_ReturnValidPdf()
        {
            var ctrl = CreateController();
            AssertValidPdf(ctrl.GenerateBalanceSheetPdf(BuildBalanceSheetRequest("standard")), "questpdf_balance_sheet_preview.pdf");
            AssertValidPdf(ctrl.GenerateBalanceSheetPdf(BuildBalanceSheetRequest("form-n")));
        }
    }
}
