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
    public class PigmySchemeBranchScopeTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"PigmySchemeBranchScope_{Guid.NewGuid()}")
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
                new AccountGroup { GroupID = 1, GroupName = "पिग्मी ठेवी", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 2, GroupName = "व्याज खर्च", NatureOfGroup = "Expenses" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 301, LedgerName = "पिग्मी ठेव मुख्य", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 302, LedgerName = "पिग्मी व्याज खर्च", GroupID = 2, AccountType = "Expense", IsActive = true },
                new Ledger { LedgerID = 303, LedgerName = "पिग्मी देणे व्याज", GroupID = 1, AccountType = "Liability", IsActive = true }
            );

            db.PigmySchemes.AddRange(
                new PigmyScheme
                {
                    PigmySchemeID = 1,
                    BranchID = null, // Global
                    SchemeCode = "301",
                    SchemeName = "सर्वसाधारण पिग्मी",
                    InterestRate = 6.0m,
                    DurationMonths = 12,
                    TenureDays = 365,
                    Status = "Active",
                    InterestPostingMethod = "CapitalizeToPrincipal",
                    PigmyLiabilityLedgerID = 301,
                    InterestExpenseLedgerID = 302,
                    InterestPayableLedgerID = 303
                },
                new PigmyScheme
                {
                    PigmySchemeID = 2,
                    BranchID = 1, // Main Branch ONLY
                    SchemeCode = "302",
                    SchemeName = "मुख्य शाखा विशेष पिग्मी",
                    InterestRate = 6.5m,
                    DurationMonths = 12,
                    TenureDays = 365,
                    Status = "Active",
                    InterestPostingMethod = "CapitalizeToPrincipal",
                    PigmyLiabilityLedgerID = 301,
                    InterestExpenseLedgerID = 302,
                    InterestPayableLedgerID = 303
                },
                new PigmyScheme
                {
                    PigmySchemeID = 3,
                    BranchID = 2, // Gotkhindi Branch ONLY
                    SchemeCode = "303",
                    SchemeName = "गोटखिंडी विशेष पिग्मी",
                    InterestRate = 7.0m,
                    DurationMonths = 12,
                    TenureDays = 365,
                    Status = "Active",
                    InterestPostingMethod = "CapitalizeToPrincipal",
                    PigmyLiabilityLedgerID = 301,
                    InterestExpenseLedgerID = 302,
                    InterestPayableLedgerID = 303
                }
            );

            db.PigmyAgents.Add(new PigmyAgent
            {
                PigmyAgentID = 1,
                BranchID = 2,
                AgentName = "एजंट १",
                Status = "Active"
            });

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

            db.PigmyAccounts.Add(new PigmyAccount
            {
                PigmyAccountID = 50,
                BranchID = 2,
                CustomerID = 10,
                PigmySchemeID = 3, // Gotkhindi-only scheme
                PigmyAgentID = 1,
                AccountNo = "00230300000011",
                OpeningDate = new DateTime(2026, 3, 1),
                TotalDepositedAmount = 5000m,
                Status = "Active"
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task GetPigmySchemes_EnforcesBranchApplicability_ForHoAndBranchUsers()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var hoController = new PigmySchemesController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var b1Res = await hoController.GetPigmySchemes(branchId: 1, includeAll: false);
            Assert.Equal(new[] { 1, 2 }, b1Res.Value!.Select(s => s.PigmySchemeID).OrderBy(x => x).ToList());

            var b2Res = await hoController.GetPigmySchemes(branchId: 2, includeAll: false);
            Assert.Equal(new[] { 1, 3 }, b2Res.Value!.Select(s => s.PigmySchemeID).OrderBy(x => x).ToList());

            var allRes = await hoController.GetPigmySchemes(branchId: null, includeAll: true);
            Assert.Equal(new[] { 1, 2, 3 }, allRes.Value!.Select(s => s.PigmySchemeID).OrderBy(x => x).ToList());

            var branchController = new PigmySchemesController(db)
            {
                ControllerContext = CreateUserContext("BranchManager", branchId: 2)
            };

            var b2UserAll = await branchController.GetPigmySchemes(branchId: null, includeAll: true);
            Assert.Equal(new[] { 1, 3 }, b2UserAll.Value!.Select(s => s.PigmySchemeID).OrderBy(x => x).ToList());

            var b2UserSpoof = await branchController.GetPigmySchemes(branchId: 1, includeAll: false);
            Assert.Equal(new[] { 1, 3 }, b2UserSpoof.Value!.Select(s => s.PigmySchemeID).OrderBy(x => x).ToList());
        }

        [Fact]
        public async Task PigmyAccounts_RejectCrossBranchScheme_OnCreateMigrateImportAndReassign()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var controller = new PigmyAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 2)
            };

            // 1. OpenAccount on Branch 2 with Branch 1's private scheme (2)
            var openRes = await controller.OpenAccount(new PigmyOpenAccountDto
            {
                BranchID = 2,
                CustomerID = 10,
                PigmySchemeID = 2,
                PigmyAgentID = 1,
                OpeningDate = DateTime.Today,
                OpeningBalance = 1000m
            });
            Assert.IsType<BadRequestObjectResult>(openRes.Result);

            // 2. MigrateAccount on Branch 2 with Branch 1's private scheme (2)
            var migrateRes = await controller.MigrateAccount(new PigmyOpenAccountDto
            {
                BranchID = 2,
                CustomerID = 10,
                PigmySchemeID = 2,
                PigmyAgentID = 1,
                OpeningDate = new DateTime(2026, 3, 1),
                OpeningBalance = 1000m
            });
            Assert.IsType<BadRequestObjectResult>(migrateRes.Result);

            // 3. ImportPigmyOpeningBalances with Branch 2 row using Branch 1's scheme (2)
            var importRes = await controller.ImportPigmyOpeningBalances(new PigmyOpeningImportRequestDto
            {
                BranchID = 2,
                Rows = new List<PigmyOpeningImportRowDto>
                {
                    new PigmyOpeningImportRowDto
                    {
                        RowNumber = 2,
                        BranchID = 2,
                        BranchCodeOrName = "002 - गोटखिंडी शाखा",
                        CustomerID = 10,
                        PigmySchemeID = 2,
                        PigmyAgentID = 1,
                        OpeningDate = new DateTime(2026, 3, 1),
                        AsOfDate = new DateTime(2026, 3, 31),
                        OpeningBalance = 1000m
                    }
                }
            });
            Assert.IsType<BadRequestObjectResult>(importRes);

            // 4. BulkReassignBranch moving Branch 2 account (scheme 3 = Branch 2 only) to Branch 1
            var reassignRes = await controller.BulkReassignBranch(new PigmyBulkReassignBranchRequestDto
            {
                TargetBranchID = 1,
                AccountIds = new List<int> { 50 }
            });
            Assert.IsType<BadRequestObjectResult>(reassignRes);
        }
    }
}
