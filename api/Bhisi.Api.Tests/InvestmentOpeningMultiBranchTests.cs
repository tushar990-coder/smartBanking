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
    public class InvestmentOpeningMultiBranchTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"InvestmentOpeningMultiBranch_{Guid.NewGuid()}")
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
                new AccountGroup { GroupID = 1, GroupName = "गुंतवणूक", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "व्याज उत्पन्न", NatureOfGroup = "Income" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 701, LedgerName = "मुदत ठेव गुंतवणूक (DCCB)", GroupID = 1, AccountType = "Asset", IsActive = true },
                new Ledger { LedgerID = 702, LedgerName = "शेअर्स गुंतवणूक (DCCB)", GroupID = 1, AccountType = "Asset", IsActive = true },
                new Ledger { LedgerID = 703, LedgerName = "येणे गुंतवणूक व्याज", GroupID = 1, AccountType = "Asset", IsActive = true },
                new Ledger { LedgerID = 704, LedgerName = "गुंतवणूक व्याज उत्पन्न", GroupID = 2, AccountType = "Income", IsActive = true }
            );

            db.InvestmentInstitutions.Add(new InvestmentInstitution
            {
                InstitutionID = 10,
                BranchID = 1,
                InstitutionName = "कोल्हापूर DCC बँक",
                InstitutionType = "Bank",
                IsActive = true
            });

            db.InvestmentSchemes.AddRange(
                new InvestmentScheme
                {
                    SchemeID = 101,
                    BranchID = 1,
                    InvestmentInstitutionID = 10,
                    SchemeCode = "FD-1Y",
                    SchemeName = "मुदत ठेव गुंतवणूक",
                    InvestmentType = "Deposit",
                    InterestRate = 7.5m,
                    DurationType = "Months",
                    DurationMonths = 12,
                    InterestCalculationMethod = "Simple",
                    InvestmentAssetLedgerID = 701,
                    InterestReceivableLedgerID = 703,
                    InterestIncomeLedgerID = 704,
                    IsActive = true
                },
                new InvestmentScheme
                {
                    SchemeID = 102,
                    BranchID = 1,
                    InvestmentInstitutionID = 10,
                    SchemeCode = "SH-DCC",
                    SchemeName = "DCC शेअर्स",
                    InvestmentType = "Share",
                    InterestRate = 100m,
                    DurationType = "Months",
                    DurationMonths = 0,
                    InvestmentAssetLedgerID = 702,
                    IsActive = true
                },
                new InvestmentScheme
                {
                    SchemeID = 103,
                    BranchID = 1,
                    InvestmentInstitutionID = 10,
                    SchemeCode = "FD-NOG",
                    SchemeName = "बिनव्याज लेजर ठेव",
                    InvestmentType = "Deposit",
                    InterestRate = 7.0m,
                    DurationType = "Months",
                    DurationMonths = 12,
                    InvestmentAssetLedgerID = 701,
                    InterestReceivableLedgerID = null, // Missing Receivable GL
                    IsActive = true
                }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task ImportInvestmentOpeningBalances_BranchUser_ImportsIntoLoggedInBranch_AndRejectsOtherBranch()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new InvestmentAccountsController(db)
            {
                ControllerContext = CreateUserContext("BranchManager", branchId: 2)
            };

            // Attempting to import a row for Branch 1 as Branch 2 user must be rejected
            var forbiddenRes = await controller.ImportInvestmentOpeningBalances(new InvestmentOpeningImportRequestDto
            {
                BranchID = 2,
                Rows = new List<InvestmentOpeningImportRowDto>
                {
                    new InvestmentOpeningImportRowDto
                    {
                        RowNumber = 2,
                        BranchCodeOrName = "001 - मुख्य शाखा",
                        SchemeCodeOrName = "FD-1Y - मुदत ठेव गुंतवणूक",
                        OldInvestmentNo = "INV-1",
                        InvestmentDate = new DateTime(2025, 4, 1),
                        PrincipalAmount = 200000m,
                        AccruedInterestTillMigration = 10000m
                    }
                }
            });
            Assert.IsType<BadRequestObjectResult>(forbiddenRes);
            Assert.Empty(await db.InvestmentAccounts.ToListAsync());

            // Valid import without explicit row branch imports into logged-in Branch 2
            var okRes = await controller.ImportInvestmentOpeningBalances(new InvestmentOpeningImportRequestDto
            {
                BranchID = 2,
                Rows = new List<InvestmentOpeningImportRowDto>
                {
                    new InvestmentOpeningImportRowDto
                    {
                        RowNumber = 2,
                        SchemeCodeOrName = "FD-1Y - मुदत ठेव गुंतवणूक",
                        OldInvestmentNo = "INV-2",
                        InvestmentDate = new DateTime(2025, 4, 1),
                        PrincipalAmount = 300000m,
                        AccruedInterestTillMigration = 15000m
                    }
                }
            });
            Assert.IsType<OkObjectResult>(okRes);

            var saved = await db.InvestmentAccounts.SingleAsync();
            Assert.Equal(2, saved.BranchID);
            Assert.StartsWith("002-701-", saved.InvestmentNo);
            Assert.Equal(315000m, saved.BookValue);

            var b2AssetGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 2 && x.LedgerID == 701);
            var b2IntGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 2 && x.LedgerID == 703);
            var b1AssetGl = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(x => x.BranchID == 1 && x.LedgerID == 701);

            Assert.Equal(300000m, b2AssetGl.OpeningBalance);
            Assert.Equal("Dr", b2AssetGl.OpeningBalanceType);
            Assert.Equal(15000m, b2IntGl.OpeningBalance);
            Assert.Equal("Dr", b2IntGl.OpeningBalanceType);
            Assert.Equal(0m, b1AssetGl?.OpeningBalance ?? 0m);
        }

        [Fact]
        public async Task ImportInvestmentOpeningBalances_HoUser_MultiBranch_DepositAndShare_SyncsPerBranchGl()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new InvestmentAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var res = await controller.ImportInvestmentOpeningBalances(new InvestmentOpeningImportRequestDto
            {
                BranchID = 0,
                Rows = new List<InvestmentOpeningImportRowDto>
                {
                    new InvestmentOpeningImportRowDto
                    {
                        RowNumber = 2,
                        BranchCodeOrName = "001 - मुख्य शाखा",
                        InstitutionCodeOrName = "कोल्हापूर DCC बँक",
                        SchemeCodeOrName = "FD-1Y - मुदत ठेव गुंतवणूक",
                        OldInvestmentNo = "INV-101",
                        InvestmentDate = new DateTime(2025, 4, 1),
                        PrincipalAmount = 500000m,
                        AccruedInterestTillMigration = 25000m
                    },
                    new InvestmentOpeningImportRowDto
                    {
                        RowNumber = 3,
                        BranchCodeOrName = "002 - बांबवडे शाखा",
                        InstitutionCodeOrName = "कोल्हापूर DCC बँक",
                        SchemeCodeOrName = "SH-DCC - DCC शेअर्स",
                        OldInvestmentNo = "INV-101", // Same old no across different branch/scheme must succeed
                        InvestmentDate = new DateTime(2020, 4, 1),
                        PrincipalAmount = 100000m,
                        AccruedInterestTillMigration = 500m // Must be forced to 0 for Share type
                    }
                }
            });
            Assert.IsType<OkObjectResult>(res);

            var accounts = await db.InvestmentAccounts.OrderBy(a => a.BranchID).ToListAsync();
            Assert.Equal(2, accounts.Count);
            Assert.Equal(1, accounts[0].BranchID);
            Assert.StartsWith("001-701-", accounts[0].InvestmentNo);
            Assert.Equal(2, accounts[1].BranchID);
            Assert.StartsWith("002-702-", accounts[1].InvestmentNo);
            Assert.Equal(0m, accounts[1].AccruedInterestTillMigration);

            var b1DepGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 1 && x.LedgerID == 701);
            var b1IntGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 1 && x.LedgerID == 703);
            var b2ShGl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 2 && x.LedgerID == 702);

            Assert.Equal(500000m, b1DepGl.OpeningBalance);
            Assert.Equal(25000m, b1IntGl.OpeningBalance);
            Assert.Equal(100000m, b2ShGl.OpeningBalance);
        }

        [Fact]
        public async Task ImportInvestmentOpeningBalances_MissingReceivableGlWithAccruedInterest_RejectsAllOrNothing()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new InvestmentAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var res = await controller.ImportInvestmentOpeningBalances(new InvestmentOpeningImportRequestDto
            {
                BranchID = 1,
                Rows = new List<InvestmentOpeningImportRowDto>
                {
                    new InvestmentOpeningImportRowDto
                    {
                        RowNumber = 2,
                        BranchCodeOrName = "001 - मुख्य शाखा",
                        SchemeCodeOrName = "FD-1Y",
                        OldInvestmentNo = "OK-1",
                        InvestmentDate = new DateTime(2025, 4, 1),
                        PrincipalAmount = 100000m,
                        AccruedInterestTillMigration = 0m
                    },
                    new InvestmentOpeningImportRowDto
                    {
                        RowNumber = 3,
                        BranchCodeOrName = "001 - मुख्य शाखा",
                        SchemeCodeOrName = "FD-NOG", // Missing InterestReceivableLedgerID
                        OldInvestmentNo = "BAD-1",
                        InvestmentDate = new DateTime(2025, 4, 1),
                        PrincipalAmount = 100000m,
                        AccruedInterestTillMigration = 5000m
                    }
                }
            });

            Assert.IsType<BadRequestObjectResult>(res);
            Assert.Empty(await db.InvestmentAccounts.ToListAsync());
        }
    }
}
