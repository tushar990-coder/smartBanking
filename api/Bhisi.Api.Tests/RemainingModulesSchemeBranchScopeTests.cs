using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class RemainingModulesSchemeBranchScopeTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"RemSchemeScopeTests_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateUserContext(string role, int branchId, int userId = 50)
        {
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Name, $"{role}_{branchId}"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString())
            };
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static async Task SeedAsync(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false,
                IsOpeningBalanceLocked = false
            });

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "गोटखिंडी शाखा", IsActive = true }
            );

            db.AccountGroups.Add(new AccountGroup
            {
                GroupID = 1,
                GroupName = "Deposits & Loans",
                NatureOfGroup = "Liabilities"
            });

            db.Ledgers.Add(new Ledger
            {
                LedgerID = 10,
                GroupID = 1,
                LedgerName = "बचत ठेव खाते",
                AccountType = "Liability",
                IsActive = true
            });

            db.Customers.Add(new Customer
            {
                CustomerID = 100,
                BranchID = 2,
                HomeBranchID = 2,
                CIFNo = "CIF000100",
                FirstName = "विजय",
                LastName = "कदम",
                Status = "Active"
            });

            db.Members.Add(new Member
            {
                MemberID = 200,
                BranchID = 2,
                CustomerID = 100,
                MemberCode = "MEM200",
                JoiningDate = new DateTime(2025, 4, 1),
                Status = "Active"
            });

            // Saving schemes
            db.SavingInterestSettings.AddRange(
                new SavingInterestSetting { SettingID = 1, BranchID = null, SchemeCode = "SAV-G", SchemeName = "ग्लोबल बचत", InterestRate = 4m, SavingLiabilityLedgerID = 10, LedgerID = 10, EffectiveDate = new DateTime(2025, 4, 1) },
                new SavingInterestSetting { SettingID = 2, BranchID = 1, SchemeCode = "SAV-B1", SchemeName = "शाखा १ बचत", InterestRate = 4.5m, SavingLiabilityLedgerID = 10, LedgerID = 10, EffectiveDate = new DateTime(2025, 4, 1) },
                new SavingInterestSetting { SettingID = 3, BranchID = 2, SchemeCode = "SAV-B2", SchemeName = "शाखा २ बचत", InterestRate = 5m, SavingLiabilityLedgerID = 10, LedgerID = 10, EffectiveDate = new DateTime(2025, 4, 1) }
            );

            // Loan rates
            db.LoanRates.AddRange(
                new LoanRate { LoanRateID = 1, BranchID = null, LoanCode = "LN01", LoanType = "तारणी", ShortName = "ग्लोबल कर्ज", InterestRate = 12m, LoanLedgerID = 10, InterestLedgerID = 10, IsActive = true },
                new LoanRate { LoanRateID = 2, BranchID = 1, LoanCode = "LN02", LoanType = "तारणी", ShortName = "शाखा १ कर्ज", InterestRate = 11m, LoanLedgerID = 10, InterestLedgerID = 10, IsActive = true },
                new LoanRate { LoanRateID = 3, BranchID = 2, LoanCode = "LN03", LoanType = "तारणी", ShortName = "शाखा २ कर्ज", InterestRate = 13m, LoanLedgerID = 10, InterestLedgerID = 10, IsActive = true }
            );

            // Investment institution & schemes
            db.InvestmentInstitutions.Add(new InvestmentInstitution { InstitutionID = 1, InstitutionName = "KDCC Bank", InstitutionType = "District Bank", IsActive = true });
            db.InvestmentSchemes.AddRange(
                new InvestmentScheme { SchemeID = 1, BranchID = null, InvestmentInstitutionID = 1, SchemeCode = "INV01", SchemeName = "ग्लोबल गुंतवणूक", InterestRate = 7m, DurationMonths = 12, InvestmentAssetLedgerID = 10, InterestReceivableLedgerID = 10, IsActive = true },
                new InvestmentScheme { SchemeID = 2, BranchID = 1, InvestmentInstitutionID = 1, SchemeCode = "INV02", SchemeName = "शाखा १ गुंतवणूक", InterestRate = 7.5m, DurationMonths = 12, InvestmentAssetLedgerID = 10, InterestReceivableLedgerID = 10, IsActive = true },
                new InvestmentScheme { SchemeID = 3, BranchID = 2, InvestmentInstitutionID = 1, SchemeCode = "INV03", SchemeName = "शाखा २ गुंतवणूक", InterestRate = 8m, DurationMonths = 12, InvestmentAssetLedgerID = 10, InterestReceivableLedgerID = 10, IsActive = true }
            );

            // Share schemes
            db.ShareSchemes.AddRange(
                new ShareScheme { ShareSchemeId = 1, BranchID = null, SchemeCode = "SHR-G", SchemeName = "ग्लोबल शेअर्स", ShareFaceValue = 100m, ShareCapitalLedgerID = 10, IsActive = true },
                new ShareScheme { ShareSchemeId = 2, BranchID = 1, SchemeCode = "SHR-B1", SchemeName = "शाखा १ शेअर्स", ShareFaceValue = 100m, ShareCapitalLedgerID = 10, IsActive = true },
                new ShareScheme { ShareSchemeId = 3, BranchID = 2, SchemeCode = "SHR-B2", SchemeName = "शाखा २ शेअर्स", ShareFaceValue = 100m, ShareCapitalLedgerID = 10, IsActive = true }
            );

            await db.SaveChangesAsync();
        }

        private static List<int> ExtractIds(object? payload, string propName)
        {
            var enumerable = (System.Collections.IEnumerable)payload!;
            var result = new List<int>();
            foreach (var item in enumerable)
            {
                var prop = item!.GetType().GetProperty(propName);
                result.Add(Convert.ToInt32(prop!.GetValue(item)));
            }
            return result.OrderBy(x => x).ToList();
        }

        [Fact]
        public async Task SavingSchemes_EnforceBranchApplicability_AndRejectCrossBranchMigrate()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var hoCtrl = new SavingSettingsController(db) { ControllerContext = CreateUserContext("Admin", 1) };
            var b1 = Assert.IsType<OkObjectResult>(await hoCtrl.GetInterestSettings(branchId: 1, includeAll: false));
            Assert.Equal(new[] { 1, 2 }, ExtractIds(b1.Value, "SettingID"));
            var b2 = Assert.IsType<OkObjectResult>(await hoCtrl.GetInterestSettings(branchId: 2, includeAll: false));
            Assert.Equal(new[] { 1, 3 }, ExtractIds(b2.Value, "SettingID"));
            var all = Assert.IsType<OkObjectResult>(await hoCtrl.GetInterestSettings(branchId: null, includeAll: true));
            Assert.Equal(new[] { 1, 2, 3 }, ExtractIds(all.Value, "SettingID"));

            var brCtrl = new SavingSettingsController(db) { ControllerContext = CreateUserContext("Branch_Manager", 2) };
            var spoof = Assert.IsType<OkObjectResult>(await brCtrl.GetInterestSettings(branchId: 1, includeAll: true));
            Assert.Equal(new[] { 1, 3 }, ExtractIds(spoof.Value, "SettingID"));

            var accCtrl = new SavingAccountsController(db) { ControllerContext = CreateUserContext("Admin", 2) };
            var crossMigrate = await accCtrl.MigrateSavingAccountMaster(new SavingAccountsController.CreateSavingAccountDto
            {
                BranchID = 2,
                CustomerID = 100,
                SavingSchemeID = 2, // Branch 1 only
                LedgerID = 10,
                OpeningBalance = 1000m
            });
            Assert.IsType<BadRequestObjectResult>(crossMigrate.Result);
        }

        [Fact]
        public async Task LoanRates_EnforceBranchApplicability_AndRejectCrossBranchOpening()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var hoCtrl = new LoanRatesController(db) { ControllerContext = CreateUserContext("Admin", 1) };
            Assert.Equal(new[] { 1, 2 }, (await hoCtrl.GetLoanRates(branchId: 1, includeAll: false)).Value!.Select(x => x.LoanRateID).OrderBy(x => x).ToList());
            Assert.Equal(new[] { 1, 3 }, (await hoCtrl.GetLoanRates(branchId: 2, includeAll: false)).Value!.Select(x => x.LoanRateID).OrderBy(x => x).ToList());
            Assert.Equal(new[] { 1, 2, 3 }, (await hoCtrl.GetLoanRates(branchId: null, includeAll: true)).Value!.Select(x => x.LoanRateID).OrderBy(x => x).ToList());

            var brCtrl = new LoanRatesController(db) { ControllerContext = CreateUserContext("Branch_Manager", 2) };
            Assert.Equal(new[] { 1, 3 }, (await brCtrl.GetLoanRates(branchId: 1, includeAll: true)).Value!.Select(x => x.LoanRateID).OrderBy(x => x).ToList());

            var loanAccCtrl = new LoanAccountsController(db) { ControllerContext = CreateUserContext("Admin", 2) };
            var crossLoan = await loanAccCtrl.PostOpeningBalance(new LoanOpeningBalanceDto
            {
                BranchID = 2,
                CustomerID = 100,
                LoanRateID = 2, // Branch 1 only
                SanctionedAmount = 50000m,
                PrincipalBalance = 40000m,
                OpeningDate = new DateTime(2026, 3, 1),
                InterestRate = 11m
            });
            Assert.IsType<BadRequestObjectResult>(crossLoan.Result);
        }

        [Fact]
        public async Task InvestmentSchemes_EnforceBranchApplicability_AndRejectCrossBranchMigrate()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var hoCtrl = new InvestmentSchemesController(db) { ControllerContext = CreateUserContext("Admin", 1) };
            Assert.Equal(new[] { 1, 2 }, ExtractIds(((OkObjectResult)(await hoCtrl.GetInvestmentSchemes(branchId: 1, includeAll: false)).Result!).Value, "SchemeID"));
            Assert.Equal(new[] { 1, 3 }, ExtractIds(((OkObjectResult)(await hoCtrl.GetInvestmentSchemes(branchId: 2, includeAll: false)).Result!).Value, "SchemeID"));
            Assert.Equal(new[] { 1, 2, 3 }, ExtractIds(((OkObjectResult)(await hoCtrl.GetInvestmentSchemes(branchId: null, includeAll: true)).Result!).Value, "SchemeID"));

            var brCtrl = new InvestmentSchemesController(db) { ControllerContext = CreateUserContext("Branch_Manager", 2) };
            Assert.Equal(new[] { 1, 3 }, ExtractIds(((OkObjectResult)(await brCtrl.GetInvestmentSchemes(branchId: 1, includeAll: true)).Result!).Value, "SchemeID"));

            var invAccCtrl = new InvestmentAccountsController(db) { ControllerContext = CreateUserContext("Admin", 2) };
            var crossInv = await invAccCtrl.MigrateInvestmentAccount(new InvestmentAccount
            {
                BranchID = 2,
                InvestmentInstitutionID = 1,
                SchemeID = 2, // Branch 1 only
                OldInvestmentNo = "INV-OLD-1",
                PrincipalAmount = 25000m,
                InvestmentDate = new DateTime(2026, 3, 1),
                MaturityDate = new DateTime(2027, 3, 1)
            });
            Assert.IsType<BadRequestObjectResult>(crossInv);
        }

        [Fact]
        public async Task ShareSchemes_EnforceBranchApplicability_AndRejectCrossBranchOpening()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var hoCtrl = new ShareSchemesController(db) { ControllerContext = CreateUserContext("Admin", 1) };
            Assert.Equal(new[] { 1, 2 }, (await hoCtrl.GetShareSchemes(branchId: 1, includeAll: false)).Value!.Select(x => x.ShareSchemeId).OrderBy(x => x).ToList());
            Assert.Equal(new[] { 1, 3 }, (await hoCtrl.GetShareSchemes(branchId: 2, includeAll: false)).Value!.Select(x => x.ShareSchemeId).OrderBy(x => x).ToList());
            Assert.Equal(new[] { 1, 2, 3 }, (await hoCtrl.GetShareSchemes(branchId: null, includeAll: true)).Value!.Select(x => x.ShareSchemeId).OrderBy(x => x).ToList());

            var brCtrl = new ShareSchemesController(db) { ControllerContext = CreateUserContext("Branch_Manager", 2) };
            Assert.Equal(new[] { 1, 3 }, (await brCtrl.GetShareSchemes(branchId: 1, includeAll: true)).Value!.Select(x => x.ShareSchemeId).OrderBy(x => x).ToList());

            var shareAccCtrl = new ShareAccountsController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = CreateUserContext("Admin", 2) };
            var crossShare = await shareAccCtrl.CreateOpeningBalance(new ShareAccountsController.ShareOpeningBalanceRequest
            {
                MemberId = 200,
                CustomerId = 100,
                ShareSchemeId = 2, // Branch 1 only
                LedgerId = 10,
                ShareQuantity = 5,
                FaceValue = 100m,
                OpeningDate = new DateTime(2026, 3, 31)
            });
            Assert.IsType<BadRequestObjectResult>(crossShare);
        }
    }
}
