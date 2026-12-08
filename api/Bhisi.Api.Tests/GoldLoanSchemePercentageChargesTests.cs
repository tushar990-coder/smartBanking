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
                new Ledger { LedgerID = 401, GroupID = 3, LedgerCode = "GL-LKR", LedgerName = "लॉकर भाडे जमा", AccountType = "Income", ReportType = "नफातोटा पत्रक", IsActive = true },
                new Ledger { LedgerID = 402, GroupID = 3, LedgerCode = "GL-OTH", LedgerName = "इतर उत्पन्न जमा", AccountType = "Income", ReportType = "नफातोटा पत्रक", IsActive = true },
                new Ledger { LedgerID = 403, GroupID = 3, LedgerCode = "GL-PNL", LedgerName = "दंड व्याज जमा", AccountType = "Income", ReportType = "नफातोटा पत्रक", IsActive = true },
                new Ledger { LedgerID = 404, GroupID = 3, LedgerCode = "GL-NTC", LedgerName = "नोटीस फी जमा", AccountType = "Income", ReportType = "नफातोटा पत्रक", IsActive = true }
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
                OverdueInterestLedgerID = 403,
                InterestRate = 10m,
                OverdueInterestRate = 2m,
                PenalInterestGraceDays = 0,
                PenalInterestBasis = "OverduePrincipal",
                DurationMonths = 12,
                InstallmentType = "वार्षिक",
                InstallmentCount = 1,
                LoanInstallmentType = "व्याजवरती",
                InterestCalculationMethod = "Daily Reducing (दैनिक घटती)",
                InterestPostingFrequency = "लागू नाही (N/A)",
                InterestPostingType = "कर्जावर",
                IsLockerRentApplicable = true,
                LockerRentRate = 2m,
                LockerRentBasis = GoldLoanChargeHelper.BasisAnnualDays,
                LockerRentLedgerID = 401,
                IsPenalInterestApplicable = true,
                IsNoticeFeeApplicable = true,
                NoticeFeeRate = 0.50m,
                NoticeFeeBasis = GoldLoanChargeHelper.BasisFlatPrincipal,
                NoticeFeeLedgerID = 404,
                IsOtherIncomeApplicable = true,
                OtherIncomeRate = 1m,
                OtherIncomeBasis = GoldLoanChargeHelper.BasisAnnualDays,
                OtherIncomeLedgerID = 402,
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
        public async Task GoldLoan_WithinMaturity_180Days_ComputesOnlyLockerRentAndOtherIncome_ZeroPenalAndNoticeFee_AndPostsAllLedgers()
        {
            using var db = CreateDbContext(nameof(GoldLoan_WithinMaturity_180Days_ComputesOnlyLockerRentAndOtherIncome_ZeroPenalAndNoticeFee_AndPostsAllLedgers));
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
            Assert.Equal(0m, dto.AccruedPenalInterest);
            Assert.Equal(0m, dto.EffectivePenalInterestDue);

            // Only LockerRent (2% * 180d = ₹986) and OtherIncome (1% * 180d = ₹493) should apply; NoticeFee must NOT apply within maturity
            Assert.Equal(2, dto.AutoSchemeCharges.Count);
            var locker = Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeLockerRent);
            Assert.Equal(180, locker.Days);
            Assert.Equal(986m, locker.NetDueAmount);
            Assert.Equal(401, locker.LedgerID);

            var other = Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeOtherIncome);
            Assert.Equal(180, other.Days);
            Assert.Equal(493m, other.NetDueAmount);
            Assert.Equal(402, other.LedgerID);

            Assert.DoesNotContain(dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeNoticeFee);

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
                TotalAmountReceived = 104932m, // Principal 1,00,000 + Interest 4,932 (Fees passed in Fees[])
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

            var postRes = await collectionsCtrl.PostLoanCollection(colPayload);
            Assert.NotNull(postRes);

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
            Assert.Equal(106411m, lines.Where(l => l.LedgerID == 1 && l.DrCr == "Dr").Sum(l => l.Amount));
            Assert.Equal(100000m, lines.Where(l => l.LedgerID == 201 && l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Equal(4932m, lines.Where(l => l.LedgerID == 301 && l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Equal(986m, lines.Where(l => l.LedgerID == 401 && l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Equal(493m, lines.Where(l => l.LedgerID == 402 && l.DrCr == "Cr").Sum(l => l.Amount));
        }

        [Fact]
        public async Task GoldLoan_OverdueAfterMaturity_400Days_ComputesAllFourPercentageCharges_AndPostsSeparateCreditLedgers()
        {
            using var db = CreateDbContext(nameof(GoldLoan_OverdueAfterMaturity_400Days_ComputesAllFourPercentageCharges_AndPostsSeparateCreditLedgers));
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
            Assert.Equal(35, dto.PenalOverdueDays);
            Assert.Equal(192m, dto.EffectivePenalInterestDue); // 1,00,000 * 2% * 35 / 365 = 191.78 -> ₹192

            Assert.Equal(3, dto.AutoSchemeCharges.Count);
            Assert.Equal(2192m, Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeLockerRent).NetDueAmount);
            Assert.Equal(1096m, Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeOtherIncome).NetDueAmount);
            Assert.Equal(500m, Assert.Single(dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeNoticeFee).NetDueAmount);

            var collectionsCtrl = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = BuildAdminContext()
            };

            var colPayload = new LoanCollection
            {
                LoanAccountID = acc.LoanAccountID,
                BranchID = 1,
                CollectionDate = overdueRedemptionDate,
                TotalAmountReceived = 100000m + 10959m + 192m,
                PrincipalCollected = 100000m,
                InterestCollected = 10959m,
                PenaltyInterestCollected = 192m,
                PaymentMode = "Cash",
                Fees = dto.AutoSchemeCharges.Select(c => new LoanCollectionFee
                {
                    LedgerID = c.LedgerID,
                    Amount = c.NetDueAmount
                }).ToList()
            };

            await collectionsCtrl.PostLoanCollection(colPayload);

            var savedCol = await db.LoanCollections
                .Include(c => c.Voucher)
                    .ThenInclude(v => v!.VoucherDetails)
                .SingleAsync(c => c.LoanAccountID == acc.LoanAccountID);

            Assert.NotNull(savedCol.Voucher);
            Assert.Equal(114939m, savedCol.Voucher!.TotalAmount);

            var lines = savedCol.Voucher.VoucherDetails.ToList();
            Assert.Equal(114939m, lines.Where(l => l.DrCr == "Dr").Sum(l => l.Amount));
            Assert.Equal(114939m, lines.Where(l => l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Equal(100000m, lines.Where(l => l.LedgerID == 201 && l.DrCr == "Cr").Sum(l => l.Amount)); // Principal
            Assert.Equal(10959m, lines.Where(l => l.LedgerID == 301 && l.DrCr == "Cr").Sum(l => l.Amount));  // Regular Interest
            Assert.Equal(192m, lines.Where(l => l.LedgerID == 403 && l.DrCr == "Cr").Sum(l => l.Amount));    // Penal Interest
            Assert.Equal(2192m, lines.Where(l => l.LedgerID == 401 && l.DrCr == "Cr").Sum(l => l.Amount));   // Locker Rent
            Assert.Equal(1096m, lines.Where(l => l.LedgerID == 402 && l.DrCr == "Cr").Sum(l => l.Amount));   // Other Income
            Assert.Equal(500m, lines.Where(l => l.LedgerID == 404 && l.DrCr == "Cr").Sum(l => l.Amount));    // Notice Fee
        }

        [Fact]
        public async Task GoldLoan_PartialPaymentAndFlatMode_DeductsAlreadyPaidFees_NoDoubleCharge()
        {
            using var db = CreateDbContext(nameof(GoldLoan_PartialPaymentAndFlatMode_DeductsAlreadyPaidFees_NoDoubleCharge));
            await SeedGoldLoanChartAsync(db);

            var scheme = BuildStandardGoldScheme();
            scheme.OtherIncomeBasis = GoldLoanChargeHelper.BasisFlatPrincipal; // 1% Flat on ₹1,00,000 = ₹1,000 one-time
            db.LoanRates.Add(scheme);
            await db.SaveChangesAsync();
            var acc = await SeedDisbursedGoldLoanAsync(db, scheme);

            var accountsCtrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };
            var collectionsCtrl = new LoanCollectionsController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = BuildAdminContext()
            };

            // Day 90 (2026-04-01): Partial principal ₹20,000 + 90-day Locker Rent ₹493 + full 1% Flat Other Income ₹1,000
            var day90 = new DateTime(2026, 4, 1);
            var day90Dto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(acc.LoanAccountID, asOfDate: day90)).Value);
            Assert.Equal(493m, Assert.Single(day90Dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeLockerRent).NetDueAmount);
            Assert.Equal(1000m, Assert.Single(day90Dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeOtherIncome).NetDueAmount);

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

            // Day 180 (2026-06-30): Remaining ₹80,000 ran for 90 days (80,000 * 2% * 90 / 365 = 394.52 -> Gross ₹888 - Paid ₹493 = Net ₹395)
            // Flat 1% Other Income ₹1,000 was already paid -> NetDueAmount MUST be ₹0!
            var day180 = new DateTime(2026, 6, 30);
            var day180Dto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(acc.LoanAccountID, asOfDate: day180)).Value);

            var locker180 = Assert.Single(day180Dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeLockerRent);
            Assert.Equal(888m, locker180.GrossCalculatedAmount);
            Assert.Equal(493m, locker180.AlreadyPaidAmount);
            Assert.Equal(395m, locker180.NetDueAmount);

            var other180 = Assert.Single(day180Dto.AutoSchemeCharges, c => c.FeeType == GoldLoanChargeHelper.FeeTypeOtherIncome);
            Assert.Equal(1000m, other180.GrossCalculatedAmount);
            Assert.Equal(1000m, other180.AlreadyPaidAmount);
            Assert.Equal(0m, other180.NetDueAmount);
        }

        [Fact]
        public async Task StrictDoubleGuard_UncheckedParametersAndNonGoldSchemes_NeverChargeExtraFees()
        {
            using var db = CreateDbContext(nameof(StrictDoubleGuard_UncheckedParametersAndNonGoldSchemes_NeverChargeExtraFees));
            await SeedGoldLoanChartAsync(db);

            // Guard A: Gold scheme with ONLY Locker Rent checked, while Penal, Notice, and Other Income are UNCHECKED
            var partialGoldScheme = BuildStandardGoldScheme(id: 10, code: "LN10", shortName: "सुवर्ण फक्त लॉकर भाडे");
            partialGoldScheme.IsPenalInterestApplicable = false;
            partialGoldScheme.IsNoticeFeeApplicable = false;
            partialGoldScheme.IsOtherIncomeApplicable = false;
            db.LoanRates.Add(partialGoldScheme);
            await db.SaveChangesAsync();

            var goldAcc = await SeedDisbursedGoldLoanAsync(db, partialGoldScheme, accountId: 200);
            var accountsCtrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };

            // Even at 400 days (overdue!), Penal = ₹0, Notice = absent, OtherIncome = absent; ONLY LockerRent applies
            var overdueDate = new DateTime(2027, 2, 5);
            var goldDto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(goldAcc.LoanAccountID, asOfDate: overdueDate)).Value);
            Assert.True(goldDto.IsGoldLoanScheme);
            Assert.Equal(0m, goldDto.EffectivePenalInterestDue);
            var onlyCharge = Assert.Single(goldDto.AutoSchemeCharges);
            Assert.Equal(GoldLoanChargeHelper.FeeTypeLockerRent, onlyCharge.FeeType);
            Assert.Equal(2192m, onlyCharge.NetDueAmount);

            // Guard B: Saving a NON-Gold scheme (तारणी) via LoanRatesController strips all Gold percentage flags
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
                // Even if caller mistakenly passes true for Gold charges on a non-Gold scheme:
                IsLockerRentApplicable = true,
                LockerRentRate = 2m,
                LockerRentLedgerID = 401,
                IsNoticeFeeApplicable = true,
                NoticeFeeRate = 1m,
                NoticeFeeLedgerID = 404,
                IsOtherIncomeApplicable = true,
                OtherIncomeRate = 1m,
                OtherIncomeLedgerID = 402,
                IsActive = true
            };

            var createdRes = await ratesCtrl.PostLoanRate(nonGoldInput);
            var createdAction = Assert.IsType<CreatedAtActionResult>(createdRes.Result);
            var savedNonGold = Assert.IsType<LoanRate>(createdAction.Value);

            Assert.False(savedNonGold.IsLockerRentApplicable);
            Assert.Equal(0m, savedNonGold.LockerRentRate);
            Assert.Null(savedNonGold.LockerRentLedgerID);
            Assert.False(savedNonGold.IsNoticeFeeApplicable);
            Assert.Equal(0m, savedNonGold.NoticeFeeRate);
            Assert.False(savedNonGold.IsOtherIncomeApplicable);
            Assert.Equal(0m, savedNonGold.OtherIncomeRate);

            var nonGoldAcc = await SeedDisbursedGoldLoanAsync(db, savedNonGold, accountId: 300);
            var nonGoldDto = Assert.IsType<AccountDetailsAndScheduleDto>((await accountsCtrl.GetAccountDetailsAndSchedule(nonGoldAcc.LoanAccountID, asOfDate: overdueDate)).Value);
            Assert.False(nonGoldDto.IsGoldLoanScheme);
            Assert.Empty(nonGoldDto.AutoSchemeCharges);
        }

        [Fact]
        public async Task LoanRatesController_GoldSchemeValidation_RejectsCashOrBalanceSheetLedgerForFeeParameter()
        {
            using var db = CreateDbContext(nameof(LoanRatesController_GoldSchemeValidation_RejectsCashOrBalanceSheetLedgerForFeeParameter));
            await SeedGoldLoanChartAsync(db);

            var ratesCtrl = new LoanRatesController(db) { ControllerContext = BuildAdminContext() };

            // Attempting to map Cash Ledger (1) as Locker Rent Ledger must fail with BadRequest
            var badCashScheme = BuildStandardGoldScheme(id: 0, code: "LN91", shortName: "चुकीचे रोख लेजर");
            badCashScheme.LockerRentLedgerID = 1;
            var resCash = await ratesCtrl.PostLoanRate(badCashScheme);
            Assert.IsType<BadRequestObjectResult>(resCash.Result);

            // Attempting to map Loan Principal Asset Ledger (201) as Notice Fee Ledger must fail with BadRequest
            var badAssetScheme = BuildStandardGoldScheme(id: 0, code: "LN92", shortName: "चुकीचे ताळेबंद लेजर");
            badAssetScheme.NoticeFeeLedgerID = 201;
            var resAsset = await ratesCtrl.PostLoanRate(badAssetScheme);
            Assert.IsType<BadRequestObjectResult>(resAsset.Result);
        }
    }
}
