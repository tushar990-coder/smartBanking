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
    public class FdSchemeBranchScopeTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"FdSchemeBranchScope_{Guid.NewGuid()}")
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
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "गोटखिंडी शाखा", BranchType = "Branch", IsActive = true }
            );

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मुदत ठेवी", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 2, GroupName = "व्याज खर्च", NatureOfGroup = "Expenses" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerName = "मुदत ठेव मुख्य", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 102, LedgerName = "मुदत ठेव व्याज खर्च", GroupID = 2, AccountType = "Expense", IsActive = true },
                new Ledger { LedgerID = 103, LedgerName = "मुदत ठेव देणे व्याज", GroupID = 1, AccountType = "Liability", IsActive = true }
            );

            db.FdSchemes.AddRange(
                new FdScheme
                {
                    FdSchemeID = 1,
                    BranchID = null, // Global
                    SchemeCode = "FD001",
                    SchemeName = "सर्वसाधारण मुदत ठेव",
                    DurationMonths = 12,
                    InterestRate = 8.0m,
                    SeniorCitizenInterestRate = 8.5m,
                    PrematureInterestRate = 6.0m,
                    EffectiveDate = new DateTime(2026, 4, 1),
                    FdLiabilityLedgerID = 101,
                    InterestExpenseLedgerID = 102,
                    InterestPayableLedgerID = 103,
                    IsActive = true
                },
                new FdScheme
                {
                    FdSchemeID = 2,
                    BranchID = 1, // Main Branch ONLY
                    SchemeCode = "FD002",
                    SchemeName = "मुख्य शाखा विशेष ठेव",
                    DurationMonths = 12,
                    InterestRate = 8.5m,
                    SeniorCitizenInterestRate = 9.0m,
                    PrematureInterestRate = 6.5m,
                    EffectiveDate = new DateTime(2026, 4, 2),
                    FdLiabilityLedgerID = 101,
                    InterestExpenseLedgerID = 102,
                    InterestPayableLedgerID = 103,
                    IsActive = true
                },
                new FdScheme
                {
                    FdSchemeID = 3,
                    BranchID = 2, // Gotkhindi Branch ONLY
                    SchemeCode = "FD003",
                    SchemeName = "गोटखिंडी विशेष ठेव",
                    DurationMonths = 12,
                    InterestRate = 9.0m,
                    SeniorCitizenInterestRate = 9.5m,
                    PrematureInterestRate = 7.0m,
                    EffectiveDate = new DateTime(2026, 4, 3),
                    FdLiabilityLedgerID = 101,
                    InterestExpenseLedgerID = 102,
                    InterestPayableLedgerID = 103,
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

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 50,
                BranchID = 2,
                CustomerID = 10,
                FdSchemeID = 3,
                AccountNo = "00210100000001",
                DepositAmount = 25000m,
                OpeningDate = new DateTime(2025, 4, 1),
                MaturityDate = new DateTime(2026, 4, 1),
                MaturityAmount = 27250m,
                InterestRate = 9.0m,
                DurationType = "Months",
                DurationValue = 12,
                DurationInDays = 365,
                Status = "Active"
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task GetFdSchemes_EnforcesBranchApplicability_ForHoAndBranchUsers()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var hoController = new FdSchemesController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            // 1. HO selecting Branch 1 sees only Global + Branch 1
            var b1Res = await hoController.GetFdSchemes(branchId: 1, includeAll: false);
            var b1Codes = b1Res.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList();
            Assert.Equal(new[] { "FD001", "FD002" }, b1Codes);

            // 2. HO selecting Branch 2 sees only Global + Branch 2
            var b2Res = await hoController.GetFdSchemes(branchId: 2, includeAll: false);
            var b2Codes = b2Res.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList();
            Assert.Equal(new[] { "FD001", "FD003" }, b2Codes);

            // 3. HO with includeAll=true and no branch filter sees all 3
            var allRes = await hoController.GetFdSchemes(branchId: null, includeAll: true);
            var allCodes = allRes.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList();
            Assert.Equal(new[] { "FD001", "FD002", "FD003" }, allCodes);

            // 4. Non-HO Branch 2 user is strictly locked to Branch 2 even with includeAll=true or branchId=1
            var branchController = new FdSchemesController(db)
            {
                ControllerContext = CreateUserContext("BranchManager", branchId: 2)
            };

            var b2UserAll = await branchController.GetFdSchemes(branchId: null, includeAll: true);
            Assert.Equal(new[] { "FD001", "FD003" }, b2UserAll.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList());

            var b2UserSpoof = await branchController.GetFdSchemes(branchId: 1, includeAll: false);
            Assert.Equal(new[] { "FD001", "FD003" }, b2UserSpoof.Value!.Select(s => s.SchemeCode).OrderBy(c => c).ToList());
        }

        [Fact]
        public async Task Renew_RejectsTargetSchemeBelongingToDifferentBranch()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var controller = new FdAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 2)
            };

            var res = await controller.Renew(50, new FdRenewalRequest
            {
                TargetSchemeID = 2, // Main Branch ONLY scheme
                RenewalType = "PrincipalPlusInterest",
                ClosureDate = new DateTime(2026, 4, 1)
            });

            Assert.IsType<BadRequestObjectResult>(res);
        }
    }
}
