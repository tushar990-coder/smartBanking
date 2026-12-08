using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class GoldLoanSchemePercentageChargesTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext BuildAdminContext(int branchId = 1, int userId = 1)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("UserID", userId.ToString()),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
                new Claim("IsHeadOffice", "true")
            };

            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static async Task SeedGoldLoanChartAsync(AppDbContext db)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                DefaultCashLedgerID = 1,
                IsActive = true
            });

            db.FinancialYears.AddRange(
                new FinancialYear
                {
                    FinancialYearID = 1,
                    YearCode = "25-26",
                    StartDate = new DateTime(2025, 4, 1),
                    EndDate = new DateTime(2026, 3, 31),
                    IsActive = false
                },
                new FinancialYear
                {
                    FinancialYearID = 2,
                    YearCode = "26-27",
                    StartDate = new DateTime(2026, 4, 1),
                    EndDate = new DateTime(2027, 3, 31),
                    IsActive = true
                }
            );

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "मालमत्ता (Assets)", NatureOfGroup = "Assets", IsActive = true },
                new AccountGroup { GroupID = 2, GroupCode = "L1", GroupName = "देणी (Liabilities)", NatureOfGroup = "Liabilities", IsActive = true },
                new AccountGroup { GroupID = 3, GroupCode = "I1", GroupName = "उत्पन्न (Income)", NatureOfGroup = "Income", IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 1, GroupID = 1, LedgerCode = "CSH-1", LedgerName = "हातातील रोख शिल्लक", AccountType = "Cash In Hand", ReportType = "ताळेबंद", IsActive = true },
                new Ledger { LedgerID = 201, GroupID = 1, LedgerCode = "GL-PRIN", LedgerName = "सुवर्ण तारण कर्ज खाते", AccountType = "Asset", ReportType = "ताळेबंद", IsActive = true },
                new Ledger { LedgerID = 202, GroupID = 1, LedgerCode = "REG-PRIN", LedgerName = "साधारण तारणी कर्ज खाते", AccountType = "Asset", ReportType = "ताळेबंद", IsActive = true },
                new Ledger { LedgerID = 301, GroupID = 3, LedgerCode = "GL-INT", LedgerName = "सुवर्ण कर्ज व्याज जमा", AccountType = "Income", ReportType = "नफातोटा पत्रक", IsActive = true },
                new Ledger { LedgerID = 401, GroupID = 3, LedgerCode = "GL-LKR", LedgerName = "सुरक्षा तिजोरी आकार जमा", AccountType = "Income", ReportType = "नफातोटा पत्रक", IsActive = true },
                new Ledger { LedgerID = 402, GroupID = 3, LedgerCode = "GL-VAL", LedgerName = "सोनार पारख शुल्क जमा", AccountType = "Income", ReportType = "नफातोटा पत्रक", IsActive = true },
                new Ledger { LedgerID = 403, GroupID = 3, LedgerCode = "GL-PNL", LedgerName = "मुदतोत्तर अतिरिक्त आकार जमा", AccountType = "Income", ReportType = "नफातोटा पत्रक", IsActive = true },
                new Ledger { LedgerID = 404, GroupID = 3, LedgerCode = "GL-NTC", LedgerName = "स्मरणपत्र शुल्क जमा", AccountType = "Income", ReportType = "नफातोटा पत्रक", IsActive = true }
            );

            db.Customers.Add(new Customer
            {
                CustomerID = 10,
                BranchID = 1,
                CIFNo = "CIF000101",
                FirstName = "संजय",
                MiddleName = "रामचंद्र",
                LastName = "पाटील"
            });

            await db.SaveChangesAsync();
        }

        private static LoanRate BuildStandardGoldScheme(int id = 1, string code = "LN01", string shortName = "सुवर्ण तारण कर्ज १०%")
        {
            return new LoanRate
            {
                LoanRateID = id,
                LoanType = "सोने तारण",
                LoanCode = code,
                ShortName = shortName,
                SecurityType = "सोने तारण",
                CollateralCategory = "Gold",
                LoanLedgerID = 201,
                InterestLedgerID = 301,
                InterestRate = 10m,
                OverdueInterestRate = 0m,
                PenalInterestGraceDays = 0,
                PenalInterestBasis = "OverduePrincipal",
                DurationMonths = 12,
                InstallmentType = "वार्षिक",
                InstallmentCount = 1,
                LoanInstallmentType = "व्याजवरती",
                InterestCalculationMethod = "Daily Reducing (दैनिक घटती)",
                InterestPostingFrequency = "लागू नाही (N/A)",
                InterestPostingType = "कर्जावर",
                // 4 Ledger-Driven Slots (no hardcoded names!)
                IsGoldCharge1Applicable = true,
                GoldCharge1LedgerID = 401,
                GoldCharge1Rate = 2m,
                GoldCharge1Basis = GoldLoanChargeHelper.BasisAnnualDays,

                IsGoldCharge2Applicable = true,
                GoldCharge2LedgerID = 402,
                GoldCharge2Rate = 1m,
                GoldCharge2Basis = GoldLoanChargeHelper.BasisAnnualDays,

                IsGoldCharge3Applicable = true,
                GoldCharge3LedgerID = 403,
                GoldCharge3Rate = 2m,
                GoldCharge3Basis = GoldLoanChargeHelper.BasisOverdueAnnualDays,

                IsGoldCharge4Applicable = true,
                GoldCharge4LedgerID = 404,
                GoldCharge4Rate = 0.50m,
                GoldCharge4Basis = GoldLoanChargeHelper.BasisOverdueFlatPrincipal,

                IsActive = true
            };
        }

        private static async Task<LoanAccount> SeedDisbursedGoldLoanAsync(AppDbContext db, LoanRate scheme, int accountId = 100, decimal amount = 100000m)
        {
            var disbDate = new DateTime(2026, 1, 1);
            var maturityDate = disbDate.AddMonths(scheme.DurationMonths ?? 12);
            var acc = new LoanAccount
            {
                LoanAccountID = accountId,
                BranchID = 1,
                CustomerID = 10,
                LoanRateID = scheme.LoanRateID,
                LoanAccountNo = $"0012010000{accountId}",
                SanctionedAmount = amount,
                PrincipalBalance = amount,
                PurePrincipalBalance = amount,
                InterestRate = scheme.InterestRate,
                DurationMonths = scheme.DurationMonths ?? 12,
                NoOfInstallments = scheme.InstallmentCount ?? 1,
                InstallmentFrequency = scheme.InstallmentType ?? "वार्षिक",
                OpeningDate = disbDate,
                LoanDisbursementDate = disbDate,
                MaturityDate = maturityDate,
                Status = "Active"
            };
            db.LoanAccounts.Add(acc);

            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = accountId,
                BranchID = 1,
                LoanAccountID = accountId,
                DisbursementDate = disbDate,
                SanctionedAmount = amount,
                DisbursementAmount = amount,
                NetAmountPaid = amount,
                PaymentMode = "Cash"
            });

            var schedules = LoanScheduleGenerator.GenerateSchedules(acc, scheme);
            db.LoanInstallmentSchedules.AddRange(schedules);
            await db.SaveChangesAsync();
            return acc;
        }

        [Fact]
        public async Task GoldLoan_WithinMaturity_180Days_ComputesOnlyDay1SlotsUsingLedgerNames_ZeroOverdueSlots_AndPostsAllLedgers()
        {
            using var db = CreateDbContext(nameof(GoldLoan_WithinMaturity_180Days_ComputesOnlyDay1SlotsUsingLedgerNames_ZeroOverdueSlots_AndPostsAllLedgers));
            await SeedGoldLoanChartAsync(db);

            var scheme = BuildStandardGoldScheme();
            db.LoanRates.Add(scheme);
            await db.SaveChangesAsync();
            var acc = await SeedDisbursedGoldLoanAsync(db, scheme);

            var accountsCtrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };
            var redemptionDate = new DateTime(2026, 6, 30); // Exactly 180 days from 2026-01-01 (within 12-month maturity)

            var detailsRes = await accountsCtrl.GetAccountDetailsAndSchedule(acc.LoanAccountID, asOfDate: redemptionDate);
            var dto = Assert.IsType<AccountDetailsAndScheduleDto>(detailsRes.Value);

            Assert.True(dto.IsGoldLoanScheme);

            // Only Slot 1 (Ledger 401 @ 2% * 180d = ₹986) and Slot 2 (Ledger 402 @ 1% * 180d = ₹493) apply;
            // Slot 3 & Slot 4 (Overdue modes) must NOT apply within maturity, and LabelMarathi equals LedgerName!
            Assert.Equal(2, dto.AutoSchemeCharges.Count);

            var slot1 = Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge1");
            Assert.Equal(180, slot1.Days);
            Assert.Equal(986m, slot1.NetDueAmount);
            Assert.Equal(401, slot1.LedgerID);
            Assert.Equal("सुरक्षा तिजोरी आकार जमा", slot1.LabelMarathi);

            var slot2 = Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge2");
            Assert.Equal(180, slot2.Days);
            Assert.Equal(493m, slot2.NetDueAmount);
            Assert.Equal(402, slot2.LedgerID);
            Assert.Equal("सोनार पारख शुल्क जमा", slot2.LabelMarathi);

            // Post LoanCollection with auto-calculated fees + regular interest (10% * 180d = ₹4,932) + principal (₹1,00,000)
            var collectionsCtrl = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = BuildAdminContext()
            };

            var colPayload = new LoanCollection
            {
                LoanAccountID = acc.LoanAccountID,
                BranchID = 1,
                CollectionDate = redemptionDate,
                TotalAmountReceived = 104932m,
                PrincipalCollected = 100000m,
                InterestCollected = 4932m,
                PenaltyInterestCollected = 0m,
                PaymentMode = "Cash",
                Fees = dto.AutoSchemeCharges.Select(c => new LoanCollectionFee
                {
                    LedgerID = c.LedgerID,
                    Amount = c.NetDueAmount
                }).ToList()
            };

            await collectionsCtrl.PostLoanCollection(colPayload);

            var savedCol = await db.LoanCollections
                .Include(c => c.Fees)
                .Include(c => c.Voucher)
                    .ThenInclude(v => v!.VoucherDetails)
                .SingleAsync(c => c.LoanAccountID == acc.LoanAccountID);

            Assert.NotNull(savedCol.Voucher);
            Assert.Equal("Pending", savedCol.Voucher!.Status);
            Assert.Equal(106411m, savedCol.Voucher.TotalAmount);

            var lines = savedCol.Voucher.VoucherDetails.ToList();
            Assert.Equal(106411m, lines.Where(l => l.DrCr == "Dr").Sum(l => l.Amount));
            Assert.Equal(106411m, lines.Where(l => l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Equal(986m, lines.Where(l => l.LedgerID == 401 && l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Equal(493m, lines.Where(l => l.LedgerID == 402 && l.DrCr == "Cr").Sum(l => l.Amount));
        }

        [Fact]
        public async Task GoldLoan_OverdueAfterMaturity_400Days_ComputesAllFourLedgerDrivenSlots_AndPostsSeparateCreditLedgers()
        {
            using var db = CreateDbContext(nameof(GoldLoan_OverdueAfterMaturity_400Days_ComputesAllFourLedgerDrivenSlots_AndPostsSeparateCreditLedgers));
            await SeedGoldLoanChartAsync(db);

            var scheme = BuildStandardGoldScheme();
            db.LoanRates.Add(scheme);
            await db.SaveChangesAsync();
            var acc = await SeedDisbursedGoldLoanAsync(db, scheme);

            var accountsCtrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };
            var overdueRedemptionDate = new DateTime(2027, 2, 5); // 400 days from 2026-01-01 (35 days overdue past 2027-01-01)

            var detailsRes = await accountsCtrl.GetAccountDetailsAndSchedule(acc.LoanAccountID, asOfDate: overdueRedemptionDate);
            var dto = Assert.IsType<AccountDetailsAndScheduleDto>(detailsRes.Value);

            Assert.True(dto.IsGoldLoanScheme);
            Assert.Equal(4, dto.AutoSchemeCharges.Count);

            var s1 = Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge1");
            Assert.Equal(2192m, s1.NetDueAmount);
            Assert.Equal("सुरक्षा तिजोरी आकार जमा", s1.LabelMarathi);

            var s2 = Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge2");
            Assert.Equal(1096m, s2.NetDueAmount);
            Assert.Equal("सोनार पारख शुल्क जमा", s2.LabelMarathi);

            var s3 = Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge3");
            Assert.Equal(192m, s3.NetDueAmount); // 1,00,000 * 2% * 35 overdue days / 365 = ₹192
            Assert.Equal(35, s3.Days);
            Assert.Equal("मुदतोत्तर अतिरिक्त आकार जमा", s3.LabelMarathi);

            var s4 = Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge4");
            Assert.Equal(500m, s4.NetDueAmount); // 1,00,000 * 0.50% Overdue Flat = ₹500
            Assert.Equal("स्मरणपत्र शुल्क जमा", s4.LabelMarathi);

            var collectionsCtrl = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = BuildAdminContext()
            };

            await collectionsCtrl.PostLoanCollection(new LoanCollection
            {
                LoanAccountID = acc.LoanAccountID,
                BranchID = 1,
                CollectionDate = overdueRedemptionDate,
                TotalAmountReceived = 100000m + 10959m,
                PrincipalCollected = 100000m,
                InterestCollected = 10959m,
                PenaltyInterestCollected = 0m,
                PaymentMode = "Cash",
                Fees = dto.AutoSchemeCharges.Select(c => new LoanCollectionFee
                {
                    LedgerID = c.LedgerID,
                    Amount = c.NetDueAmount
                }).ToList()
            });

            var savedCol = await db.LoanCollections
                .Include(c => c.Voucher)
                    .ThenInclude(v => v!.VoucherDetails)
                .SingleAsync(c => c.LoanAccountID == acc.LoanAccountID);

            Assert.NotNull(savedCol.Voucher);
            Assert.Equal(114939m, savedCol.Voucher!.TotalAmount);

            var lines = savedCol.Voucher.VoucherDetails.ToList();
            Assert.Equal(2192m, lines.Where(l => l.LedgerID == 401 && l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Equal(1096m, lines.Where(l => l.LedgerID == 402 && l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Equal(192m, lines.Where(l => l.LedgerID == 403 && l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Equal(500m, lines.Where(l => l.LedgerID == 404 && l.DrCr == "Cr").Sum(l => l.Amount));
        }

        [Fact]
        public async Task GoldLoan_PartialPaymentAndFlatMode_DeductsAlreadyPaidFees_NoDoubleCharge()
        {
            using var db = CreateDbContext(nameof(GoldLoan_PartialPaymentAndFlatMode_DeductsAlreadyPaidFees_NoDoubleCharge));
            await SeedGoldLoanChartAsync(db);

            var scheme = BuildStandardGoldScheme();
            scheme.GoldCharge2Basis = GoldLoanChargeHelper.BasisFlatPrincipal; // 1% Flat on ₹1,00,000 = ₹1,000 one-time
            db.LoanRates.Add(scheme);
            await db.SaveChangesAsync();
            var acc = await SeedDisbursedGoldLoanAsync(db, scheme);

            var accountsCtrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };
            var collectionsCtrl = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = BuildAdminContext()
            };

            var day90 = new DateTime(2026, 4, 1);
            var day90Dto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(acc.LoanAccountID, asOfDate: day90)).Value);
            Assert.Equal(493m, Assert.Single(day90Dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge1").NetDueAmount);
            Assert.Equal(1000m, Assert.Single(day90Dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge2").NetDueAmount);

            await collectionsCtrl.PostLoanCollection(new LoanCollection
            {
                LoanAccountID = acc.LoanAccountID,
                BranchID = 1,
                CollectionDate = day90,
                TotalAmountReceived = 20000m + 2466m,
                PrincipalCollected = 20000m,
                InterestCollected = 2466m,
                PaymentMode = "Cash",
                Fees = new List<LoanCollectionFee>
                {
                    new LoanCollectionFee { LedgerID = 401, Amount = 493m },
                    new LoanCollectionFee { LedgerID = 402, Amount = 1000m }
                }
            });

            var day180 = new DateTime(2026, 6, 30);
            var day180Dto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(acc.LoanAccountID, asOfDate: day180)).Value);

            var slot1At180 = Assert.Single(day180Dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge1");
            Assert.Equal(888m, slot1At180.GrossCalculatedAmount);
            Assert.Equal(493m, slot1At180.AlreadyPaidAmount);
            Assert.Equal(395m, slot1At180.NetDueAmount);

            var slot2At180 = Assert.Single(day180Dto.AutoSchemeCharges, c => c.FeeType == "GoldCharge2");
            Assert.Equal(1000m, slot2At180.GrossCalculatedAmount);
            Assert.Equal(1000m, slot2At180.AlreadyPaidAmount);
            Assert.Equal(0m, slot2At180.NetDueAmount);
        }

        [Fact]
        public async Task StrictDoubleGuard_UncheckedSlotsAndNonGoldSchemes_NeverChargeExtraFees()
        {
            using var db = CreateDbContext(nameof(StrictDoubleGuard_UncheckedSlotsAndNonGoldSchemes_NeverChargeExtraFees));
            await SeedGoldLoanChartAsync(db);

            // Guard A: Gold scheme with ONLY Slot 1 checked, while Slots 2, 3, 4 are UNCHECKED
            var partialGoldScheme = BuildStandardGoldScheme(id: 10, code: "LN10", shortName: "सुवर्ण फक्त १ आकारणी");
            partialGoldScheme.IsGoldCharge2Applicable = false;
            partialGoldScheme.IsGoldCharge3Applicable = false;
            partialGoldScheme.IsGoldCharge4Applicable = false;
            db.LoanRates.Add(partialGoldScheme);
            await db.SaveChangesAsync();

            var goldAcc = await SeedDisbursedGoldLoanAsync(db, partialGoldScheme, accountId: 200);
            var accountsCtrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };

            var overdueDate = new DateTime(2027, 2, 5);
            var goldDto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(goldAcc.LoanAccountID, asOfDate: overdueDate)).Value);
            Assert.True(goldDto.IsGoldLoanScheme);
            var onlyCharge = Assert.Single(goldDto.AutoSchemeCharges);
            Assert.Equal("GoldCharge1", onlyCharge.FeeType);
            Assert.Equal(2192m, onlyCharge.NetDueAmount);

            // Guard B: Saving a NON-Gold scheme (तारणी) via LoanRatesController strips all Gold charge slots
            var ratesCtrl = new LoanRatesController(db) { ControllerContext = BuildAdminContext() };
            var nonGoldInput = new LoanRate
            {
                LoanType = "तारणी",
                LoanCode = "LN20",
                ShortName = "साधारण तारणी कर्ज १२%",
                SecurityType = "तारणी",
                CollateralCategory = "Other",
                LoanLedgerID = 202,
                InterestLedgerID = 301,
                InterestRate = 12m,
                OverdueInterestRate = 2m,
                DurationMonths = 12,
                InstallmentType = "मासिक",
                InstallmentCount = 12,
                LoanInstallmentType = "समान हप्ता",
                InterestCalculationMethod = "Reducing (घटती पद्धत)",
                IsGoldCharge1Applicable = true,
                GoldCharge1LedgerID = 401,
                GoldCharge1Rate = 2m,
                IsGoldCharge2Applicable = true,
                GoldCharge2LedgerID = 402,
                GoldCharge2Rate = 1m,
                IsActive = true
            };

            var createdRes = await ratesCtrl.PostLoanRate(nonGoldInput);
            var createdAction = Assert.IsType<CreatedAtActionResult>(createdRes.Result);
            var savedNonGold = Assert.IsType<LoanRate>(createdAction.Value);

            Assert.False(savedNonGold.IsGoldCharge1Applicable);
            Assert.Equal(0m, savedNonGold.GoldCharge1Rate);
            Assert.Null(savedNonGold.GoldCharge1LedgerID);
            Assert.False(savedNonGold.IsGoldCharge2Applicable);
            Assert.Equal(0m, savedNonGold.GoldCharge2Rate);

            var nonGoldAcc = await SeedDisbursedGoldLoanAsync(db, savedNonGold, accountId: 300);
            var nonGoldDto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(nonGoldAcc.LoanAccountID, asOfDate: overdueDate)).Value);
            Assert.False(nonGoldDto.IsGoldLoanScheme);
            Assert.Empty(nonGoldDto.AutoSchemeCharges);
        }

        [Fact]
        public async Task LoanRatesController_GoldSchemeValidation_RejectsNonIncomeAndDuplicateLedgers()
        {
            using var db = CreateDbContext(nameof(LoanRatesController_GoldSchemeValidation_RejectsNonIncomeAndDuplicateLedgers));
            await SeedGoldLoanChartAsync(db);

            var ratesCtrl = new LoanRatesController(db) { ControllerContext = BuildAdminContext() };

            // 1. Cash Ledger (1) rejected
            var badCashScheme = BuildStandardGoldScheme(id: 0, code: "LN91", shortName: "चुकीचे रोख लेजर");
            badCashScheme.GoldCharge1LedgerID = 1;
            var resCash = await ratesCtrl.PostLoanRate(badCashScheme);
            Assert.IsType<BadRequestObjectResult>(resCash.Result);

            // 2. Balance Sheet Asset Ledger (201) rejected
            var badAssetScheme = BuildStandardGoldScheme(id: 0, code: "LN92", shortName: "चुकीचे ताळेबंद लेजर");
            badAssetScheme.GoldCharge2LedgerID = 201;
            var resAsset = await ratesCtrl.PostLoanRate(badAssetScheme);
            Assert.IsType<BadRequestObjectResult>(resAsset.Result);

            // 3. Duplicate Income Ledger across Slot 1 and Slot 2 rejected
            var dupLedgerScheme = BuildStandardGoldScheme(id: 0, code: "LN93", shortName: "दुबार उत्पन्न लेजर");
            dupLedgerScheme.GoldCharge1LedgerID = 401;
            dupLedgerScheme.GoldCharge2LedgerID = 401;
            var resDup = await ratesCtrl.PostLoanRate(dupLedgerScheme);
            Assert.IsType<BadRequestObjectResult>(resDup.Result);
        }

        [Fact]
        public async Task GoldLoan_ThreeStageChargesFirstWaterfall_PartialCharges_ThenChargesPlusInterest_ThenPrincipal_ZeroDoubleInterest()
        {
            using var db = CreateDbContext(nameof(GoldLoan_ThreeStageChargesFirstWaterfall_PartialCharges_ThenChargesPlusInterest_ThenPrincipal_ZeroDoubleInterest));
            await SeedGoldLoanChartAsync(db);

            var scheme = BuildStandardGoldScheme();
            scheme.ReceivableInterestLedgerID = 301;
            db.LoanRates.Add(scheme);
            await db.SaveChangesAsync();
            var acc = await SeedDisbursedGoldLoanAsync(db, scheme, accountId: 500, amount: 100000m);

            var accountsCtrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };
            var collectionsCtrl = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = BuildAdminContext()
            };

            var day180 = new DateTime(2026, 6, 30); // Slot1 = ₹986, Slot2 = ₹493 (Total Charges = ₹1,479), Regular Int = ₹4,932, Principal = ₹1,00,000

            // Stage A: Customer brings ₹1,000 (< ₹1,479 total charges) -> Slot1 gets ₹986, Slot2 gets ₹14, Loan Interest/Principal = ₹0
            await collectionsCtrl.PostLoanCollection(new LoanCollection
            {
                LoanAccountID = acc.LoanAccountID,
                BranchID = 1,
                CollectionDate = day180,
                TotalAmountReceived = 0m, // Loan-only portion is 0 because all ₹1,000 went to Stage-1 Gold Charges
                PrincipalCollected = 0m,
                InterestCollected = 0m,
                PenaltyInterestCollected = 0m,
                PaymentMode = "Cash",
                Fees = new List<LoanCollectionFee>
                {
                    new LoanCollectionFee { LedgerID = 401, Amount = 986m },
                    new LoanCollectionFee { LedgerID = 402, Amount = 14m }
                }
            });

            var accAfterFeeOnly = await db.LoanAccounts.AsNoTracking().SingleAsync(a => a.LoanAccountID == acc.LoanAccountID);
            Assert.Equal(0m, accAfterFeeOnly.InterestBalance); // Must NOT double-book ₹4,932 into InterestBalance!
            Assert.Null(accAfterFeeOnly.LastInstallmentPaidDate);

            // Stage B: Next payment on Day 180 of ₹3,000 -> Remaining Charge 2 (₹493 - ₹14 = ₹479) taken FIRST, remaining ₹2,521 goes to Regular Interest
            var afterStageADto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(acc.LoanAccountID, asOfDate: day180)).Value);
            Assert.Equal(0m, Assert.Single(afterStageADto.AutoSchemeCharges, c => c.FeeType == "GoldCharge1").NetDueAmount);
            Assert.Equal(479m, Assert.Single(afterStageADto.AutoSchemeCharges, c => c.FeeType == "GoldCharge2").NetDueAmount);

            await collectionsCtrl.PostLoanCollection(new LoanCollection
            {
                LoanAccountID = acc.LoanAccountID,
                BranchID = 1,
                CollectionDate = day180,
                TotalAmountReceived = 2521m, // ₹3,000 total - ₹479 Stage-1 charge
                PrincipalCollected = 0m,
                InterestCollected = 2521m,
                PenaltyInterestCollected = 0m,
                PaymentMode = "Cash",
                Fees = new List<LoanCollectionFee>
                {
                    new LoanCollectionFee { LedgerID = 402, Amount = 479m }
                }
            });

            // Verify Voucher Cr lines appear in waterfall order: Charge Ledger (402) BEFORE Interest Ledger (301)
            var secondCol = await db.LoanCollections
                .Include(c => c.Voucher)
                    .ThenInclude(v => v!.VoucherDetails)
                .OrderByDescending(c => c.LoanCollectionID)
                .FirstAsync(c => c.LoanAccountID == acc.LoanAccountID);
            var crLedgerOrder = secondCol.Voucher!.VoucherDetails
                .Where(vd => vd.DrCr == "Cr")
                .OrderBy(vd => vd.VoucherDetailID)
                .Select(vd => vd.LedgerID)
                .ToList();
            Assert.Equal(new List<int> { 402, 301 }, crLedgerOrder);

            // Unpaid regular interest (₹4,932 - ₹2,521 = ₹2,411) carried into InterestBalance cleanly
            var accAfterStageB = await db.LoanAccounts.AsNoTracking().SingleAsync(a => a.LoanAccountID == acc.LoanAccountID);
            Assert.Equal(2411m, accAfterStageB.InterestBalance);

            // Stage C: Final settlement of remaining ₹2,411 Receivable Interest + ₹1,00,000 Principal = ₹1,02,411 (Total paid = ₹1,000 + ₹3,000 + ₹1,02,411 = ₹1,06,411!)
            var afterStageBDto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(acc.LoanAccountID, asOfDate: day180)).Value);
            Assert.All(afterStageBDto.AutoSchemeCharges, c => Assert.Equal(0m, c.NetDueAmount));

            await collectionsCtrl.PostLoanCollection(new LoanCollection
            {
                LoanAccountID = acc.LoanAccountID,
                BranchID = 1,
                CollectionDate = day180,
                TotalAmountReceived = 102411m,
                ReceivableInterestCollected = 2411m,
                InterestCollected = 0m,
                PrincipalCollected = 100000m,
                PaymentMode = "Cash",
                Fees = new List<LoanCollectionFee>()
            });

            var finalAcc = await db.LoanAccounts.AsNoTracking().SingleAsync(a => a.LoanAccountID == acc.LoanAccountID);
            Assert.Equal(0m, finalAcc.PrincipalBalance);
            Assert.Equal(0m, finalAcc.InterestBalance);
            Assert.Equal("Closed", finalAcc.Status);
        }
    }
}
