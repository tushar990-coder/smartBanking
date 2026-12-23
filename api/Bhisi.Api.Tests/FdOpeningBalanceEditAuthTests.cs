using System;
using System.Collections.Generic;
using System.Security.Claims;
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
    public class FdOpeningBalanceEditAuthTests
    {
        private static AppDbContext GetInMemoryDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(x => x.Ignore(Microsoft.EntityFrameworkCore.Diagnostics.InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext BuildUserContext(string role, int branchId, string username = "parashuram")
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.Name, username),
                new Claim(ClaimTypes.Role, role),
                new Claim(ClaimTypes.NameIdentifier, "5"),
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

        private static async Task SeedBaseAsync(AppDbContext db, bool isObLocked = false)
        {
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchName = "मुख्य शाखा", BranchCode = "001" },
                new Branch { BranchID = 2, BranchName = "बांबवडे शाखा", BranchCode = "002" }
            );
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "26-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsOpeningBalanceLocked = isObLocked
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "Liabilities", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 2, GroupName = "Expenses", NatureOfGroup = "Expenses" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 10, GroupID = 1, LedgerCode = "FD-1", LedgerName = "मुदत ठेव खाते", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 11, GroupID = 2, LedgerCode = "FD-INT", LedgerName = "मुदत ठेव व्याज खर्च", AccountType = "Expense", IsActive = true },
                new Ledger { LedgerID = 12, GroupID = 1, LedgerCode = "FD-PROV", LedgerName = "देय व्याज तरतूद", AccountType = "Liability", IsActive = true }
            );
            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeName = "१३ महिने मुदत ठेव",
                FdLiabilityLedgerID = 10,
                InterestExpenseLedgerID = 11,
                InterestRate = 9.0m,
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 100,
                BranchID = 2,
                CIFNo = "CIF003626",
                FirstName = "वंदना",
                LastName = "राणे"
            });

            db.FdAccounts.AddRange(
                new FdAccount
                {
                    FdAccountID = 2738,
                    BranchID = 2,
                    CustomerID = 100,
                    FdSchemeID = 1,
                    AccountNo = "002-405-0000037-1",
                    LegacyAccountNumber = "37",
                    OpeningDate = new DateTime(2025, 11, 15),
                    DepositAmount = 25000m,
                    InterestRate = 9.0m,
                    MaturityDate = new DateTime(2026, 12, 15),
                    MaturityAmount = 27438m,
                    Status = "Active",
                    IsLegacyAccount = true,
                    IsOpeningBalance = true
                },
                new FdAccount
                {
                    FdAccountID = 2739,
                    BranchID = 2,
                    CustomerID = 100,
                    FdSchemeID = 1,
                    AccountNo = "002-405-0000038-1",
                    OpeningDate = new DateTime(2026, 4, 5),
                    DepositAmount = 15000m,
                    InterestRate = 9.0m,
                    MaturityDate = new DateTime(2027, 5, 5),
                    MaturityAmount = 16462m,
                    Status = "Active",
                    IsLegacyAccount = false,
                    IsOpeningBalance = false
                },
                new FdAccount
                {
                    FdAccountID = 2740,
                    BranchID = 1,
                    CustomerID = 100,
                    FdSchemeID = 1,
                    AccountNo = "001-405-0000001-1",
                    LegacyAccountNumber = "1",
                    OpeningDate = new DateTime(2025, 10, 1),
                    DepositAmount = 10000m,
                    InterestRate = 9.0m,
                    MaturityDate = new DateTime(2026, 11, 1),
                    MaturityAmount = 10975m,
                    Status = "Active",
                    IsLegacyAccount = true,
                    IsOpeningBalance = true
                }
            );
            await db.SaveChangesAsync();
        }

        private static FdAccount CloneForEdit(FdAccount src, string? nomineeName = "रमेश राणे") => new()
        {
            FdAccountID = src.FdAccountID,
            BranchID = src.BranchID,
            CustomerID = src.CustomerID,
            FdSchemeID = src.FdSchemeID,
            AccountNo = src.AccountNo,
            LegacyAccountNumber = src.LegacyAccountNumber,
            OpeningDate = src.OpeningDate,
            DepositAmount = src.DepositAmount,
            InterestRate = src.InterestRate,
            MaturityDate = src.MaturityDate,
            MaturityAmount = src.MaturityAmount,
            LegacyAccruedInt = src.LegacyAccruedInt,
            Status = src.Status,
            IsLegacyAccount = src.IsLegacyAccount,
            IsOpeningBalance = src.IsOpeningBalance,
            NomineeName = nomineeName
        };

        [Fact]
        public async Task Clerk_CanEdit_OwnBranch_OpeningBalanceFd_WhenUnlocked()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CanEdit_OwnBranch_OpeningBalanceFd_WhenUnlocked));
            await SeedBaseAsync(db, isObLocked: false);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var existing = await db.FdAccounts.AsNoTracking().FirstAsync(a => a.FdAccountID == 2738);
            var payload = CloneForEdit(existing, nomineeName: "सुरेश राणे");
            payload.BranchID = 1; // Attempted cross-branch change must be ignored/locked to branch 2

            var res = await ctrl.PutFdAccount(2738, payload);
            Assert.IsType<OkObjectResult>(res);

            var updated = await db.FdAccounts.AsNoTracking().FirstAsync(a => a.FdAccountID == 2738);
            Assert.Equal("सुरेश राणे", updated.NomineeName);
            Assert.Equal(2, updated.BranchID);
        }

        [Fact]
        public async Task Clerk_CannotEdit_NonOpeningBalanceRegularFd_ReturnsForbid()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CannotEdit_NonOpeningBalanceRegularFd_ReturnsForbid));
            await SeedBaseAsync(db, isObLocked: false);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var existing = await db.FdAccounts.AsNoTracking().FirstAsync(a => a.FdAccountID == 2739);
            var res = await ctrl.PutFdAccount(2739, CloneForEdit(existing));
            Assert.IsType<ForbidResult>(res);
        }

        [Fact]
        public async Task Clerk_CannotEdit_OtherBranch_OpeningBalanceFd_ReturnsForbid()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CannotEdit_OtherBranch_OpeningBalanceFd_ReturnsForbid));
            await SeedBaseAsync(db, isObLocked: false);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var existing = await db.FdAccounts.AsNoTracking().FirstAsync(a => a.FdAccountID == 2740);
            var res = await ctrl.PutFdAccount(2740, CloneForEdit(existing));
            Assert.IsType<ForbidResult>(res);
        }

        [Fact]
        public async Task Clerk_CannotEdit_OpeningBalanceFd_WhenLocked_ReturnsConflict()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CannotEdit_OpeningBalanceFd_WhenLocked_ReturnsConflict));
            await SeedBaseAsync(db, isObLocked: true);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var existing = await db.FdAccounts.AsNoTracking().FirstAsync(a => a.FdAccountID == 2738);
            var res = await ctrl.PutFdAccount(2738, CloneForEdit(existing));
            Assert.IsType<ConflictObjectResult>(res);
        }

        [Fact]
        public async Task Clerk_CanDelete_OwnBranch_OpeningBalanceFd_WhenUnlocked()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CanDelete_OwnBranch_OpeningBalanceFd_WhenUnlocked));
            await SeedBaseAsync(db, isObLocked: false);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var res = await ctrl.DeleteFdAccount(2738);
            Assert.True(res is OkObjectResult || res is NoContentResult, $"Expected Ok or NoContent, got {res.GetType().Name}");
            Assert.Null(await db.FdAccounts.FindAsync(2738));
        }

        [Fact]
        public async Task Clerk_CannotDelete_NonOpeningBalanceRegularFd_ReturnsForbid()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CannotDelete_NonOpeningBalanceRegularFd_ReturnsForbid));
            await SeedBaseAsync(db, isObLocked: false);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var res = await ctrl.DeleteFdAccount(2739);
            Assert.IsType<ForbidResult>(res);
            Assert.NotNull(await db.FdAccounts.FindAsync(2739));
        }

        [Fact]
        public async Task Clerk_CannotDelete_OtherBranch_OpeningBalanceFd_ReturnsForbid()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CannotDelete_OtherBranch_OpeningBalanceFd_ReturnsForbid));
            await SeedBaseAsync(db, isObLocked: false);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var res = await ctrl.DeleteFdAccount(2740);
            Assert.IsType<ForbidResult>(res);
            Assert.NotNull(await db.FdAccounts.FindAsync(2740));
        }

        [Fact]
        public async Task Clerk_CannotDelete_OpeningBalanceFd_WhenLocked_ReturnsConflict()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CannotDelete_OpeningBalanceFd_WhenLocked_ReturnsConflict));
            await SeedBaseAsync(db, isObLocked: true);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var res = await ctrl.DeleteFdAccount(2738);
            Assert.IsType<ConflictObjectResult>(res);
            Assert.NotNull(await db.FdAccounts.FindAsync(2738));
        }

        [Fact]
        public async Task Clerk_CanBulkDeleteLegacy_OwnBranch_OpeningBalanceFd_WhenUnlocked()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CanBulkDeleteLegacy_OwnBranch_OpeningBalanceFd_WhenUnlocked));
            await SeedBaseAsync(db, isObLocked: false);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var res = await ctrl.BulkDeleteLegacyFdAccounts(new BulkDeleteLegacyFdRequest { FdAccountIds = new List<int> { 2738 } });
            Assert.IsType<OkObjectResult>(res);
            Assert.Null(await db.FdAccounts.FindAsync(2738));
        }

        [Fact]
        public async Task Clerk_CannotBulkDeleteLegacy_NonOpeningBalanceFd_ReturnsForbid()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CannotBulkDeleteLegacy_NonOpeningBalanceFd_ReturnsForbid));
            await SeedBaseAsync(db, isObLocked: false);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var res = await ctrl.BulkDeleteLegacyFdAccounts(new BulkDeleteLegacyFdRequest { FdAccountIds = new List<int> { 2739 } });
            Assert.IsType<ForbidResult>(res);
            Assert.NotNull(await db.FdAccounts.FindAsync(2739));
        }

        [Fact]
        public async Task Clerk_CannotBulkDeleteLegacy_OtherBranch_OpeningBalanceFd_Returns403()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CannotBulkDeleteLegacy_OtherBranch_OpeningBalanceFd_Returns403));
            await SeedBaseAsync(db, isObLocked: false);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var res = await ctrl.BulkDeleteLegacyFdAccounts(new BulkDeleteLegacyFdRequest { FdAccountIds = new List<int> { 2740 } });
            var status = Assert.IsType<ObjectResult>(res);
            Assert.Equal(403, status.StatusCode);
            Assert.NotNull(await db.FdAccounts.FindAsync(2740));
        }

        [Fact]
        public async Task Clerk_CannotBulkDeleteLegacy_WhenLocked_ReturnsConflict()
        {
            using var db = GetInMemoryDbContext(nameof(Clerk_CannotBulkDeleteLegacy_WhenLocked_ReturnsConflict));
            await SeedBaseAsync(db, isObLocked: true);
            var ctrl = new FdAccountsController(db) { ControllerContext = BuildUserContext("Clerk", branchId: 2) };

            var res = await ctrl.BulkDeleteLegacyFdAccounts(new BulkDeleteLegacyFdRequest { FdAccountIds = new List<int> { 2738 } });
            Assert.IsType<ConflictObjectResult>(res);
            Assert.NotNull(await db.FdAccounts.FindAsync(2738));
        }
    }
}
