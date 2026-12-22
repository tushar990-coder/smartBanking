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
    public class LoanOpeningMultiBranchTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"LoanOpeningMultiBranch_{Guid.NewGuid()}")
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
                new Claim(ClaimTypes.Name, role == "Admin" ? "admin" : "bambavade"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString())
            };
            var identity = new ClaimsIdentity(claims, "TestAuth");
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) }
            };
        }

        private static async Task SeedBaseDataAsync(AppDbContext db)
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
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "बांबवडे शाखा", BranchType = "Branch", IsActive = true }
            );

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "कर्जे", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "व्याज उत्पन्न", NatureOfGroup = "Income" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 501, LedgerName = "तारण कर्ज", GroupID = 1, AccountType = "Asset", IsActive = true },
                new Ledger { LedgerID = 502, LedgerName = "तारण कर्ज व्याज उत्पन्न", GroupID = 2, AccountType = "Income", IsActive = true },
                new Ledger { LedgerID = 503, LedgerName = "येणे तारण कर्ज व्याज", GroupID = 1, AccountType = "Asset", IsActive = true }
            );

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 10,
                LoanCode = "101",
                LoanType = "तारण कर्ज",
                ShortName = "तारण कर्ज",
                InterestRate = 12.0m,
                DurationMonths = 36,
                InstallmentCount = 36,
                InstallmentType = "मासिक",
                LoanLedgerID = 501,
                InterestLedgerID = 502,
                ReceivableInterestLedgerID = 503
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 101, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000101", FirstName = "राजेश", LastName = "पाटील", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 102, BranchID = 2, HomeBranchID = 2, CIFNo = "CIF000102", FirstName = "महेश", LastName = "जोशी", Status = "Active", IsDeleted = false }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task BulkImportOpeningBalances_BranchUser_EnforcesLoggedInBranch_AndRejectsOtherBranch()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new LoanAccountsController(db)
            {
                ControllerContext = CreateUserContext("BranchManager", branchId: 2)
            };

            // 1. Attempting to import a row for Main Branch (BranchID=1) as Bambavade (BranchID=2) user must be rejected
            var forbiddenReq = new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 2,
                Items = new List<LoanOpeningBalanceDto>
                {
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1,
                        BranchCodeOrName = "001 - मुख्य शाखा",
                        CustomerID = 101,
                        LoanRateID = 10,
                        LegacyAccountNumber = "L-201",
                        OpeningDate = new DateTime(2026, 3, 31),
                        LoanDisbursementDate = new DateTime(2025, 1, 10),
                        SanctionedAmount = 50000m,
                        DisbursedAmount = 50000m,
                        PurePrincipalBalance = 40000m,
                        PrincipalBalance = 40000m,
                        InterestBalance = 500m,
                        InterestRate = 12m,
                        DurationMonths = 36,
                        NoOfInstallments = 36
                    }
                }
            };

            var badRes = await controller.BulkImportOpeningBalances(forbiddenReq);
            Assert.IsType<BadRequestObjectResult>(badRes);
            Assert.Empty(await db.LoanAccounts.ToListAsync());

            // 2. Valid import without explicit row branch imports into logged-in Bambavade branch (2)
            var validReq = new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 2,
                Items = new List<LoanOpeningBalanceDto>
                {
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 0,
                        CustomerID = 102,
                        LoanRateID = 10,
                        LegacyAccountNumber = "L-202",
                        OpeningDate = new DateTime(2026, 3, 31),
                        LoanDisbursementDate = new DateTime(2025, 1, 10),
                        SanctionedAmount = 50000m,
                        DisbursedAmount = 50000m,
                        PurePrincipalBalance = 35000m,
                        PrincipalBalance = 35000m,
                        InterestBalance = 700m,
                        InterestRate = 12m,
                        DurationMonths = 36,
                        NoOfInstallments = 36
                    }
                }
            };

            var okRes = await controller.BulkImportOpeningBalances(validReq);
            Assert.IsType<OkObjectResult>(okRes);

            var saved = await db.LoanAccounts.SingleAsync();
            Assert.Equal(2, saved.BranchID);
            Assert.StartsWith("002", saved.LoanAccountNo);

            var b2PrinGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 2 && x.LedgerID == 501);
            var b2IntGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 2 && x.LedgerID == 503);
            Assert.Equal(35000m, b2PrinGl.OpeningBalance);
            Assert.Equal("Dr", b2PrinGl.OpeningBalanceType);
            Assert.Equal(700m, b2IntGl.OpeningBalance);
            Assert.Equal("Dr", b2IntGl.OpeningBalanceType);
        }

        [Fact]
        public async Task BulkImportOpeningBalances_HoUser_MultiBranch_ImportsEachRowAndSyncsPerBranchGl()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new LoanAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var req = new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 1,
                Items = new List<LoanOpeningBalanceDto>
                {
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 0,
                        BranchCodeOrName = "001 - मुख्य शाखा",
                        CustomerID = 101,
                        LoanRateID = 10,
                        LegacyAccountNumber = "L-101", // Identical legacy no in two different branches must succeed
                        OpeningDate = new DateTime(2026, 3, 31),
                        LoanDisbursementDate = new DateTime(2024, 6, 15),
                        SanctionedAmount = 100000m,
                        DisbursedAmount = 100000m,
                        PurePrincipalBalance = 60000m,
                        PrincipalBalance = 60000m,
                        InterestBalance = 1200m,
                        InterestRate = 12m,
                        DurationMonths = 36,
                        NoOfInstallments = 36
                    },
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 0,
                        BranchCodeOrName = "002 - बांबवडे शाखा",
                        CustomerID = 102,
                        LoanRateID = 10,
                        LegacyAccountNumber = "L-101",
                        OpeningDate = new DateTime(2026, 3, 31),
                        LoanDisbursementDate = new DateTime(2025, 1, 10),
                        SanctionedAmount = 60000m,
                        DisbursedAmount = 60000m,
                        PurePrincipalBalance = 40000m,
                        PrincipalBalance = 40000m,
                        InterestBalance = 800m,
                        InterestRate = 12m,
                        DurationMonths = 36,
                        NoOfInstallments = 36
                    }
                }
            };

            var res = await controller.BulkImportOpeningBalances(req);
            Assert.IsType<OkObjectResult>(res);

            var accounts = await db.LoanAccounts.OrderBy(a => a.BranchID).ToListAsync();
            Assert.Equal(2, accounts.Count);
            Assert.Equal(1, accounts[0].BranchID);
            Assert.StartsWith("001", accounts[0].LoanAccountNo);
            Assert.Equal(2, accounts[1].BranchID);
            Assert.StartsWith("002", accounts[1].LoanAccountNo);

            var b1PrinGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 1 && x.LedgerID == 501);
            var b1IntGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 1 && x.LedgerID == 503);
            var b2PrinGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 2 && x.LedgerID == 501);
            var b2IntGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 2 && x.LedgerID == 503);

            Assert.Equal(60000m, b1PrinGl.OpeningBalance);
            Assert.Equal(1200m, b1IntGl.OpeningBalance);
            Assert.Equal(40000m, b2PrinGl.OpeningBalance);
            Assert.Equal(800m, b2IntGl.OpeningBalance);
        }

        [Fact]
        public async Task BulkImportOpeningBalances_RoundsEmiAndPreservesCapitalizedInterestBreakdown()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new LoanAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var req = new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 1,
                Items = new List<LoanOpeningBalanceDto>
                {
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1,
                        CustomerID = 101,
                        LoanRateID = 10,
                        LegacyAccountNumber = "L-CAP-1",
                        OpeningDate = new DateTime(2026, 3, 31),
                        LoanDisbursementDate = new DateTime(2024, 6, 15),
                        SanctionedAmount = 40000m,
                        DisbursedAmount = 40000m,
                        PurePrincipalBalance = 40000m,
                        CapitalizedInterestAmount = 1144m,
                        PrincipalBalance = 41144m,
                        InterestBalance = 0m,
                        InterestRate = 15m,
                        DurationMonths = 84,
                        NoOfInstallments = 84,
                        InstallmentAmount = 2857.142857m
                    },
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1,
                        CustomerID = 101,
                        LoanRateID = 10,
                        LegacyAccountNumber = "L-CAP-2",
                        OpeningDate = new DateTime(2026, 3, 31),
                        LoanDisbursementDate = new DateTime(2024, 6, 15),
                        SanctionedAmount = 40000m,
                        DisbursedAmount = 40000m,
                        PurePrincipalBalance = 0m,
                        CapitalizedInterestAmount = 5000m,
                        PrincipalBalance = 5000m,
                        InterestBalance = 0m,
                        InterestRate = 12m,
                        DurationMonths = 36,
                        NoOfInstallments = 36,
                        InstallmentAmount = 1234.6m
                    }
                }
            };

            var res = await controller.BulkImportOpeningBalances(req);
            Assert.IsType<OkObjectResult>(res);

            var acc1 = await db.LoanAccounts.SingleAsync(a => a.LegacyAccountNumber == "L-CAP-1");
            Assert.Equal(40000m, acc1.PurePrincipalBalance);
            Assert.Equal(1144m, acc1.CapitalizedInterestAmount);
            Assert.Equal(41144m, acc1.PrincipalBalance);
            Assert.Equal(41144m, acc1.OpeningPrincipalBalance);
            Assert.Equal(2857m, acc1.InstallmentAmount);

            var acc2 = await db.LoanAccounts.SingleAsync(a => a.LegacyAccountNumber == "L-CAP-2");
            Assert.Equal(0m, acc2.PurePrincipalBalance);
            Assert.Equal(5000m, acc2.CapitalizedInterestAmount);
            Assert.Equal(5000m, acc2.PrincipalBalance);
            Assert.Equal(5000m, acc2.OpeningPrincipalBalance);
            Assert.Equal(1235m, acc2.InstallmentAmount);

            var b1PrinGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 1 && x.LedgerID == 501);
            Assert.Equal(46144m, b1PrinGl.OpeningBalance);
            Assert.Equal("Dr", b1PrinGl.OpeningBalanceType);
        }
    }
}
