using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class RdSchemeBranchScopeTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"RdSchemeBranchScope_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateUserContext(string role, int branchId)
        {
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, role == "Admin" ? "admin" : "branchuser"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString())
            };
            var identity = new ClaimsIdentity(claims, "TestAuth");
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) }
            };
        }

        private static async Task SeedAsync(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
            });

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "गोटखिंडी शाखा", BranchType = "Branch", IsActive = true }
            );

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "आवर्ती ठेवी", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 2, GroupName = "व्याज खर्च", NatureOfGroup = "Expenses" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 201, LedgerName = "आरडी ठेव मुख्य", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 202, LedgerName = "आरडी व्याज खर्च", GroupID = 2, AccountType = "Expense", IsActive = true },
                new Ledger { LedgerID = 203, LedgerName = "आरडी देणे व्याज", GroupID = 1, AccountType = "Liability", IsActive = true }
            );

            db.RdSchemes.AddRange(
                new RdScheme
                {
                    RdSchemeID = 1,
                    BranchID = null, // Global
                    SchemeCode = "501",
                    SchemeCodeNumeric = 501,
                    SchemeName = "सर्वसाधारण आरडी",
                    DurationMonths = 12,
                    MinimumInstallment = 100,
                    MaximumInstallment = 50000,
                    InterestRate = 8.0m,
                    EffectiveDate = new DateTime(2026, 4, 1),
                    InterestPostingMethod = "ProvisionToPayable",
                    RdLiabilityLedgerID = 201,
                    InterestExpenseLedgerID = 202,
                    InterestPayableLedgerID = 203,
                    IsActive = true
                },
                new RdScheme
                {
                    RdSchemeID = 2,
                    BranchID = 1, // Main Branch ONLY
                    SchemeCode = "502",
                    SchemeCodeNumeric = 502,
                    SchemeName = "मुख्य शाखा विशेष आरडी",
                    DurationMonths = 12,
                    MinimumInstallment = 100,
                    MaximumInstallment = 50000,
                    InterestRate = 8.5m,
                    EffectiveDate = new DateTime(2026, 4, 2),
                    InterestPostingMethod = "ProvisionToPayable",
                    RdLiabilityLedgerID = 201,
                    InterestExpenseLedgerID = 202,
                    InterestPayableLedgerID = 203,
                    IsActive = true
                },
                new RdScheme
                {
                    RdSchemeID = 3,
                    BranchID = 2, // Gotkhindi Branch ONLY
                    SchemeCode = "503",
                    SchemeCodeNumeric = 503,
                    SchemeName = "गोटखिंडी विशेष आरडी",
                    DurationMonths = 12,
                    MinimumInstallment = 100,
                    MaximumInstallment = 50000,
                    InterestRate = 9.0m,
                    EffectiveDate = new DateTime(2026, 4, 3),
                    InterestPostingMethod = "ProvisionToPayable",
                    RdLiabilityLedgerID = 201,
                    InterestExpenseLedgerID = 202,
                    InterestPayableLedgerID = 203,
                    IsActive = true
                }
            );

            db.Customers.Add(new Customer
            {
                CustomerID = 10,
                BranchID = 2,
                HomeBranchID = 2,
                CIFNo = "CIF000010",
                FirstName = "सुरेश",
                LastName = "पाटील",
                Status = "Active"
            });

            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 50,
                BranchID = 2,
                CustomerID = 10,
                RdSchemeID = 3,
                AccountNo = "002-503-0000001-1",
                InstallmentAmount = 1000m,
                DurationMonths = 12,
                InterestRate = 9.0m,
                OpeningDate = new DateTime(2025, 4, 1),
                MaturityDate = new DateTime(2026, 4, 1),
                MaturityAmount = 12600m,
                Status = "Active"
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task GetRdSchemes_EnforcesBranchApplicability_ForHoAndBranchUsers()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var hoController = new RdSchemesController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var b1Res = await hoController.GetRdSchemes(branchId: 1, includeAll: false);
            Assert.Equal(new[] { "501", "502" }, b1Res.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList());

            var b2Res = await hoController.GetRdSchemes(branchId: 2, includeAll: false);
            Assert.Equal(new[] { "501", "503" }, b2Res.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList());

            var allRes = await hoController.GetRdSchemes(branchId: null, includeAll: true);
            Assert.Equal(new[] { "501", "502", "503" }, allRes.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList());

            var branchController = new RdSchemesController(db)
            {
                ControllerContext = CreateUserContext("BranchManager", branchId: 2)
            };

            var b2UserAll = await branchController.GetRdSchemes(branchId: null, includeAll: true);
            Assert.Equal(new[] { "501", "503" }, b2UserAll.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList());

            var b2UserSpoof = await branchController.GetRdSchemes(branchId: 1, includeAll: false);
            Assert.Equal(new[] { "501", "503" }, b2UserSpoof.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList());
        }

        [Fact]
        public async Task Migrate_Import_AndPut_RejectRdSchemeBelongingToDifferentBranch()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var controller = new RdAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 2)
            };

            // 1. MigrateRdAccount on Branch 2 with Branch 1's scheme (RdSchemeID=2)
            var migrateRes = await controller.MigrateRdAccount(new RdAccount
            {
                BranchID = 2,
                CustomerID = 10,
                RdSchemeID = 2,
                InstallmentAmount = 1000m,
                DurationMonths = 12,
                OpeningDate = new DateTime(2026, 3, 1),
                MaturityDate = new DateTime(2027, 3, 1)
            });
            Assert.IsType<BadRequestObjectResult>(migrateRes.Result);

            // 2. ImportOpeningBalances with Branch 2 row using Branch 1's scheme (RdSchemeID=2)
            var importRes = await controller.ImportRdOpeningBalances(new RdAccountsController.RdOpeningImportRequestDto
            {
                BranchID = 2,
                Rows = new List<RdAccountsController.RdOpeningImportRowDto>
                {
                    new RdAccountsController.RdOpeningImportRowDto
                    {
                        RowNumber = 2,
                        BranchID = 2,
                        BranchCodeOrName = "002 - गोटखिंडी शाखा",
                        CustomerID = 10,
                        RdSchemeID = 2,
                        InstallmentAmount = 1000m,
                        DurationMonths = 12,
                        OpeningDate = new DateTime(2026, 3, 1)
                    }
                }
            });
            Assert.IsType<BadRequestObjectResult>(importRes);

            // 3. PutRdAccount changing Branch 2 account (50) to Branch 1's scheme (2)
            var putRes = await controller.PutRdAccount(50, new RdAccount
            {
                RdAccountID = 50,
                BranchID = 2,
                CustomerID = 10,
                RdSchemeID = 2,
                InstallmentAmount = 1000m,
                DurationMonths = 12,
                OpeningDate = new DateTime(2025, 4, 1),
                MaturityDate = new DateTime(2026, 4, 1)
            });
            Assert.IsType<BadRequestObjectResult>(putRes);
        }
    }
}
