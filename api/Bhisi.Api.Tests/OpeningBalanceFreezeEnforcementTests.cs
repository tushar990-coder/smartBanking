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
    public class OpeningBalanceFreezeEnforcementTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateHoAdminContext()
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("DefaultBranchID", "1"),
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

        private static async Task SeedBaseAsync(AppDbContext db, bool isOpeningBalanceLocked)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                DefaultCashLedgerID = 101,
                IsActive = true
            });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsOpeningBalanceLocked = isOpeningBalanceLocked
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 1, LedgerCode = "1", LedgerName = "सभासद भाग", AccountType = "Share Capital", GroupID = 2, IsActive = true, OpeningBalance = 50000m, OpeningBalanceType = "Cr" },
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", AccountType = "Cash", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "वैयक्तिक कर्ज", AccountType = "Loan", GroupID = 1, IsActive = true }
            );
            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                BranchID = 1,
                SchemeCode = "SH-100",
                SchemeName = "नियमित भाग भांडवल (₹100)",
                MemberType = "Regular",
                ShareFaceValue = 100m,
                ShareCapitalLedgerID = 1,
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 10,
                BranchID = 1,
                CIFNo = "CIF000010",
                FirstName = "राम",
                LastName = "पाटील",
                Status = "Active"
            });
            db.Members.Add(new Member
            {
                MemberID = 10,
                CustomerID = 10,
                BranchID = 1,
                MemberCode = "MEM0010",
                MembershipType = "Regular",
                Status = "Active"
            });
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task FrozenOpeningBalance_BlocksAllSubLedgerAndHoMigrationEndpoints_With409Conflict_AndZeroMutation()
        {
            using var db = CreateDbContext(nameof(FrozenOpeningBalance_BlocksAllSubLedgerAndHoMigrationEndpoints_With409Conflict_AndZeroMutation));
            await SeedBaseAsync(db, isOpeningBalanceLocked: true);

            // Seed baseline GL opening balance
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1,
                LedgerID = 1,
                FinancialYearID = 1,
                OpeningBalance = 10000m,
                OpeningBalanceType = "Cr",
                Remarks = "Frozen 31/03 OB"
            });
            await db.SaveChangesAsync();

            // 1. ShareAccountsController.CreateOpeningBalance -> 409 Conflict
            var shareCtrl = new ShareAccountsController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = CreateHoAdminContext()
            };
            var shareRes = await shareCtrl.CreateOpeningBalance(new ShareAccountsController.ShareOpeningBalanceRequest
            {
                MemberId = 10,
                CustomerId = 10,
                ShareQuantity = 5,
                FaceValue = 100m,
                LedgerId = 1,
                OpeningDate = new DateTime(2026, 3, 31)
            });
            Assert.IsType<ConflictObjectResult>(shareRes);

            // 2. MemberOpeningBalancesController.PostMemberOpeningBalance -> 409 Conflict
            var mobCtrl = new MemberOpeningBalancesController(db) { ControllerContext = CreateHoAdminContext() };
            var mobRes = await mobCtrl.PostMemberOpeningBalance(new MemberOpeningBalance
            {
                MemberID = 10,
                CustomerID = 10,
                LedgerID = 1,
                Amount = 5000m,
                BalanceType = "Cr"
            });
            Assert.IsType<ConflictObjectResult>(mobRes.Result);

            // 3. CustomerOpeningBalancesController.PostCustomerOpeningBalance -> 409 Conflict
            var cobCtrl = new CustomerOpeningBalancesController(db) { ControllerContext = CreateHoAdminContext() };
            var cobRes = await cobCtrl.PostCustomerOpeningBalance(new CustomerOpeningBalance
            {
                CustomerID = 10,
                LedgerID = 1,
                Amount = 2500m,
                BalanceType = "Cr"
            });
            Assert.IsType<ConflictObjectResult>(cobRes.Result);

            // 4. BranchLedgerOpeningBalancesController.MigrateHoLegacyOpeningBalances -> 409 Conflict
            var branchObCtrl = new BranchLedgerOpeningBalancesController(db) { ControllerContext = CreateHoAdminContext() };
            var migRes = await branchObCtrl.MigrateHoLegacyOpeningBalances(new BranchLedgerOpeningBalancesController.MigrateHoLegacyRequest
            {
                FinancialYearID = 1,
                OverwriteExisting = true
            });
            Assert.IsType<ConflictObjectResult>(migRes);

            // 5. InvestmentAccountsController.SyncOpeningBalances -> 409 Conflict
            var invCtrl = new InvestmentAccountsController(db) { ControllerContext = CreateHoAdminContext() };
            var invSyncRes = await invCtrl.SyncOpeningBalances(1);
            Assert.IsType<ConflictObjectResult>(invSyncRes);

            // 6. AssetsController.PostOpeningBatch -> 409 Conflict
            var assetCtrl = new AssetsController(db) { ControllerContext = CreateHoAdminContext() };
            var assetRes = await assetCtrl.PostOpeningBatch(new AssetOpeningBatchDto
            {
                BranchID = 1,
                CategoryID = 1,
                AssetCode = "A-001",
                AssetName = "टेबल",
                OriginalCost = 5000m,
                Quantity = 1
            });
            Assert.IsType<ConflictObjectResult>(assetRes.Result);

            // 7. LoanAccountsController.PostOpeningBalance -> 409 Conflict
            var loanCtrl = new LoanAccountsController(db) { ControllerContext = CreateHoAdminContext() };
            var loanRes = await loanCtrl.PostOpeningBalance(new LoanOpeningBalanceDto
            {
                BranchID = 1,
                CustomerID = 10,
                LoanRateID = 1,
                LoanAccountNo = "LN-OB-001",
                SanctionedAmount = 10000m,
                PrincipalBalance = 8000m,
                OpeningDate = new DateTime(2026, 3, 31)
            });
            Assert.IsType<ConflictObjectResult>(loanRes.Result);

            // 8. FdAccountsController.SyncOpeningBalances -> 409 Conflict
            var fdCtrl = new FdAccountsController(db) { ControllerContext = CreateHoAdminContext() };
            Assert.IsType<ConflictObjectResult>(await fdCtrl.SyncOpeningBalances());

            // 9. RdAccountsController.SyncRdOpeningBalances -> 409 Conflict
            var rdCtrl = new RdAccountsController(db) { ControllerContext = CreateHoAdminContext() };
            Assert.IsType<ConflictObjectResult>(await rdCtrl.SyncRdOpeningBalances());

            // 10. PigmyAccountsController.SyncAllGlOpeningBalances -> 409 Conflict
            var pigmyCtrl = new PigmyAccountsController(db) { ControllerContext = CreateHoAdminContext() };
            Assert.IsType<ConflictObjectResult>(await pigmyCtrl.SyncAllGlOpeningBalances());

            // Assert ZERO silent desync: neither sub-ledger tables nor GL mutated
            Assert.Empty(await db.MemberOpeningBalances.ToListAsync());
            Assert.Empty(await db.CustomerOpeningBalances.ToListAsync());
            Assert.Empty(await db.ShareAccounts.ToListAsync());
            Assert.Empty(await db.Assets.ToListAsync());
            Assert.Empty(await db.LoanAccounts.ToListAsync());

            var glOb = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.LedgerID == 1);
            Assert.Equal(10000m, glOb.OpeningBalance);
        }

        [Fact]
        public async Task ShareCleanupHelper_WhenFrozen_NeverDeletesHistoricalMemberOpeningBalances()
        {
            using var db = CreateDbContext(nameof(ShareCleanupHelper_WhenFrozen_NeverDeletesHistoricalMemberOpeningBalances));
            await SeedBaseAsync(db, isOpeningBalanceLocked: true);

            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1,
                LedgerID = 1,
                FinancialYearID = 1,
                OpeningBalance = 5000m,
                OpeningBalanceType = "Cr"
            });
            db.MemberOpeningBalances.Add(new MemberOpeningBalance
            {
                MemberOpeningBalanceID = 1,
                MemberID = 10,
                CustomerID = 10,
                BranchID = 1,
                LedgerID = 1,
                Amount = 5000m,
                BalanceType = "Cr"
            });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 55,
                AccountNo = "SA-0010",
                MemberId = 10,
                CustomerID = 10,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 0,
                TotalShareAmount = 0m,
                Status = "Closed"
            });
            await db.SaveChangesAsync();

            var (_, memberRemoved) = await ShareCleanupHelper.PurgeZeroShareAccountAndOrphanMemberAsync(
                db, shareAccountId: 55, memberId: 10, reseedIdentities: false);

            Assert.False(memberRemoved);
            Assert.Single(await db.MemberOpeningBalances.ToListAsync());
            Assert.Equal(5000m, (await db.MemberOpeningBalances.SingleAsync()).Amount);
            Assert.Equal(5000m, (await db.BranchLedgerOpeningBalances.SingleAsync(b => b.LedgerID == 1)).OpeningBalance);
            Assert.NotNull(await db.Members.FindAsync(10));
        }

        [Fact]
        public async Task ShareOpeningQueryHelper_AsOfMode_ExcludesPendingRejectedAndDeletedVoucherTransactions()
        {
            using var db = CreateDbContext(nameof(ShareOpeningQueryHelper_AsOfMode_ExcludesPendingRejectedAndDeletedVoucherTransactions));
            await SeedBaseAsync(db, isOpeningBalanceLocked: false);

            // Seed Vouchers: 1 Approved, 1 Pending, 1 Rejected (and 1 missing/deleted VoucherId = 999)
            db.Vouchers.AddRange(
                new Voucher { VoucherID = 101, VoucherNo = "VCH-SHR-101", BranchID = 1, VoucherDate = new DateTime(2026, 4, 15), VoucherType = "Receipt", Status = "Approved", TotalAmount = 500m },
                new Voucher { VoucherID = 102, VoucherNo = "VCH-SHR-102", BranchID = 1, VoucherDate = new DateTime(2026, 5, 10), VoucherType = "Receipt", Status = "Pending", TotalAmount = 500m },
                new Voucher { VoucherID = 103, VoucherNo = "VCH-SHR-103", BranchID = 1, VoucherDate = new DateTime(2026, 5, 20), VoucherType = "Receipt", Status = "Rejected", TotalAmount = 500m }
            );
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SA-0010",
                MemberId = 10,
                CustomerID = 10,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 30,
                TotalShareAmount = 3000m,
                Status = "Active",
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { TransactionId = 1, ShareAccountId = 1, CustomerID = 10, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 10, Amount = 1000m, VoucherId = null },
                    new ShareTransaction { TransactionId = 2, ShareAccountId = 1, CustomerID = 10, TransactionDate = new DateTime(2026, 4, 15), TransactionType = "Allotment", NumberOfShares = 5, Amount = 500m, VoucherId = 101 },
                    new ShareTransaction { TransactionId = 3, ShareAccountId = 1, CustomerID = 10, TransactionDate = new DateTime(2026, 5, 10), TransactionType = "Allotment", NumberOfShares = 5, Amount = 500m, VoucherId = 102 },
                    new ShareTransaction { TransactionId = 4, ShareAccountId = 1, CustomerID = 10, TransactionDate = new DateTime(2026, 5, 20), TransactionType = "Allotment", NumberOfShares = 5, Amount = 500m, VoucherId = 103 },
                    new ShareTransaction { TransactionId = 5, ShareAccountId = 1, CustomerID = 10, TransactionDate = new DateTime(2026, 6, 1), TransactionType = "Allotment", NumberOfShares = 5, Amount = 500m, VoucherId = 999 }
                }
            });
            await db.SaveChangesAsync();

            var snapshots = await ShareOpeningQueryHelper.GetSnapshotsAsync(
                db,
                branchId: 1,
                effectiveCutoffDate: new DateTime(2026, 6, 30),
                initialCutoffDate: new DateTime(2026, 3, 31),
                useAsOfSnapshot: true);

            Assert.Single(snapshots);
            Assert.Equal(15, snapshots[0].OpeningShareCount);
            Assert.Equal(1500m, snapshots[0].OpeningShareAmount); // Strictly OB (₹1,000) + Approved (₹500)
        }

        [Fact]
        public async Task LoanDisbursementsController_RejectsNonMultipleShareDeduction_Prevents50RupeeDrift()
        {
            using var db = CreateDbContext(nameof(LoanDisbursementsController_RejectsNonMultipleShareDeduction_Prevents50RupeeDrift));
            await SeedBaseAsync(db, isOpeningBalanceLocked: false);

            var scheme = await db.ShareSchemes.FirstAsync();
            scheme.RequireMultipleOfFaceValue = true; // Explicitly enable Strict Multiple policy

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 12m,
                LoanLedgerID = 201,
                IsActive = true
            });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 1,
                LoanAccountNo = "LN-2026-0001",
                BranchID = 1,
                CustomerID = 10,
                MemberID = 10,
                LoanRateID = 1,
                SanctionedAmount = 65000m,
                InterestRate = 12m,
                Status = "Sanctioned"
            });
            await db.SaveChangesAsync();

            var ctrl = new LoanDisbursementsController(db) { ControllerContext = CreateHoAdminContext() };
            var res = await ctrl.PostLoanDisbursement(new LoanDisbursement
            {
                LoanAccountID = 1,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 4, 10),
                DisbursementAmount = 65000m,
                ShareDeduction = 3250m, // ₹3,250 is NOT a multiple of ₹100 face value (₹50 drift!)
                NetAmountPaid = 61750m,
                PaymentMode = "Cash"
            });

            var badReq = Assert.IsType<BadRequestObjectResult>(res.Result);
            Assert.Contains("पूर्ण पटीत", badReq.Value?.ToString() ?? string.Empty);
            Assert.Empty(await db.ShareTransactions.ToListAsync());
            Assert.Empty(await db.Vouchers.ToListAsync());
        }
    }
}
