using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class SavingOpeningBalanceBulkTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"SavingOpeningBulk_{Guid.NewGuid()}")
                .Options;
            return new AppDbContext(options);
        }

        private static async Task SeedEnvironmentAsync(AppDbContext db, bool lockOpening = false)
        {
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "मिरज शाखा", BranchType = "Branch", IsActive = true }
            );

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsOpeningBalanceLocked = lockOpening
            });

            db.AccountGroups.Add(new AccountGroup
            {
                GroupID = 1,
                GroupName = "ठेवी",
                NatureOfGroup = "Liabilities"
            });

            db.Ledgers.Add(new Ledger
            {
                LedgerID = 201,
                LedgerName = "बचत ठेव",
                GroupID = 1,
                AccountType = "Liability",
                IsActive = true
            });

            db.SavingInterestSettings.Add(new SavingInterestSetting
            {
                SettingID = 1,
                SchemeName = "साधारण बचत ठेव",
                InterestRate = 4.0m,
                MinimumBalance = 500m,
                SavingLiabilityLedgerID = 201,
                LedgerID = 201
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 10, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000010", FirstName = "राम", LastName = "पाटील", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 11, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000011", FirstName = "शाम", LastName = "जोशी", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 12, BranchID = 2, HomeBranchID = 2, CIFNo = "CIF000012", FirstName = "अजय", LastName = "देशमुख", Status = "Active", IsDeleted = false }
            );

            await db.SaveChangesAsync();
        }

        private static SavingAccountsController CreateHoController(AppDbContext db)
        {
            var ctrl = new SavingAccountsController(db);
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1")
            };
            ctrl.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
            return ctrl;
        }

        [Fact]
        public async Task BulkMigrate_MultiBranchHoAndBranch2_CreatesBranchScopedAccountsAndSyncsBranchLedgerOpeningBalances()
        {
            using var db = CreateContext();
            await SeedEnvironmentAsync(db);

            var ctrl = CreateHoController(db);
            var actionRes = await ctrl.BulkMigrateSavingAccounts(new SavingAccountsController.BulkSavingOpeningRequest
            {
                DefaultBranchID = 1,
                SaveValidOnly = false,
                Items = new List<SavingAccountsController.BulkSavingOpeningRowDto>
                {
                    new()
                    {
                        RowIndex = 1,
                        BranchID = 1,
                        CustomerID = 10,
                        SettingID = 1,
                        LedgerID = 201,
                        OldAccountNo = "SB-101",
                        OpeningDate = new DateTime(2026, 3, 31),
                        OpeningBalance = 5000m,
                        InterestRate = 4m
                    },
                    new()
                    {
                        RowIndex = 2,
                        BranchID = 1,
                        CustomerID = 11,
                        SettingID = 1,
                        LedgerID = 201,
                        OldAccountNo = "SB-102",
                        OpeningDate = new DateTime(2026, 3, 31),
                        OpeningBalance = 3000m,
                        InterestRate = 4m
                    },
                    new()
                    {
                        RowIndex = 3,
                        BranchID = 2,
                        CustomerID = 12,
                        SettingID = 1,
                        LedgerID = 201,
                        OldAccountNo = "SB-101", // Same OldAccountNo in Branch 2 is allowed!
                        OpeningDate = new DateTime(2026, 3, 31),
                        OpeningBalance = 12000m,
                        InterestRate = 4m
                    }
                }
            });

            var ok = Assert.IsType<OkObjectResult>(actionRes.Result);
            var json = JsonSerializer.Serialize(ok.Value);
            using var doc = JsonDocument.Parse(json);
            Assert.Equal(3, doc.RootElement.GetProperty("importedCount").GetInt32());
            Assert.Equal(20000m, doc.RootElement.GetProperty("totalOpeningBalance").GetDecimal());

            var savedAccounts = await db.SavingAccountMasters.OrderBy(a => a.SavingAccountID).ToListAsync();
            Assert.Equal(3, savedAccounts.Count);
            Assert.StartsWith("001", savedAccounts[0].AccountNo.Replace("-", ""));
            Assert.StartsWith("001", savedAccounts[1].AccountNo.Replace("-", ""));
            Assert.StartsWith("002", savedAccounts[2].AccountNo.Replace("-", ""));

            // Verify BranchLedgerOpeningBalances per branch
            var b1Ob = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(x => x.BranchID == 1 && x.LedgerID == 201);
            var b2Ob = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(x => x.BranchID == 2 && x.LedgerID == 201);
            Assert.NotNull(b1Ob);
            Assert.NotNull(b2Ob);
            Assert.Equal(8000m, b1Ob!.OpeningBalance);
            Assert.Equal(12000m, b2Ob!.OpeningBalance);

            Assert.Equal(3, await db.CustomerOpeningBalances.CountAsync(x => x.SourceModule == "Saving"));
            Assert.Equal(3, await db.SavingTransactions.CountAsync(x => x.Narration == "Opening Balance"));
        }

        [Fact]
        public async Task BulkMigrate_DuplicateOldAccountNoInSameBranch_ReturnsBadRequest()
        {
            using var db = CreateContext();
            await SeedEnvironmentAsync(db);

            var ctrl = CreateHoController(db);
            var actionRes = await ctrl.BulkMigrateSavingAccounts(new SavingAccountsController.BulkSavingOpeningRequest
            {
                DefaultBranchID = 1,
                SaveValidOnly = false,
                Items = new List<SavingAccountsController.BulkSavingOpeningRowDto>
                {
                    new() { RowIndex = 1, BranchID = 1, CustomerID = 10, SettingID = 1, LedgerID = 201, OldAccountNo = "SB-101", OpeningBalance = 1000m },
                    new() { RowIndex = 2, BranchID = 1, CustomerID = 11, SettingID = 1, LedgerID = 201, OldAccountNo = "SB-101", OpeningBalance = 2000m }
                }
            });

            Assert.IsType<BadRequestObjectResult>(actionRes.Result);
            Assert.Equal(0, await db.SavingAccountMasters.CountAsync());
        }

        [Fact]
        public async Task BulkMigrate_WhenOpeningBalanceLocked_ReturnsConflict()
        {
            using var db = CreateContext();
            await SeedEnvironmentAsync(db, lockOpening: true);

            var ctrl = CreateHoController(db);
            var actionRes = await ctrl.BulkMigrateSavingAccounts(new SavingAccountsController.BulkSavingOpeningRequest
            {
                DefaultBranchID = 1,
                Items = new List<SavingAccountsController.BulkSavingOpeningRowDto>
                {
                    new() { RowIndex = 1, BranchID = 1, CustomerID = 10, SettingID = 1, LedgerID = 201, OpeningBalance = 1000m }
                }
            });

            Assert.IsType<ConflictObjectResult>(actionRes.Result);
        }
    }
}
