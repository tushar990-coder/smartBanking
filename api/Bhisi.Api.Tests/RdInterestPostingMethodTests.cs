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
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class RdInterestPostingMethodTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"RdInterestPosting_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ClaimsPrincipal CreateAdminPrincipal()
        {
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1")
            };
            return new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"));
        }

        private static ControllerContext CreateAdminControllerContext() =>
            new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = CreateAdminPrincipal() }
            };

        private static async Task SeedRdBaseAsync(AppDbContext db)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "ठेवी", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 2, GroupName = "व्याज खर्च", NatureOfGroup = "Expenses" },
                new AccountGroup { GroupID = 3, GroupName = "रोकड व बँक", NatureOfGroup = "Assets" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 501, LedgerName = "आरडी ठेव योजना १", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 502, LedgerName = "आरडी व्याज खर्च १", GroupID = 2, AccountType = "Expense", IsActive = true },
                new Ledger { LedgerID = 503, LedgerName = "देणे आरडी व्याज १", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 511, LedgerName = "आरडी ठेव योजना २", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 512, LedgerName = "आरडी व्याज खर्च २", GroupID = 2, AccountType = "Expense", IsActive = true },
                new Ledger { LedgerID = 513, LedgerName = "देणे आरडी व्याज २", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 520, LedgerName = "हातातील रोख शिल्लक", GroupID = 3, AccountType = "Cash in Hand", IsActive = true }
            );

            db.Customers.Add(new Customer
            {
                CustomerID = 70,
                BranchID = 1,
                HomeBranchID = 1,
                CIFNo = "CIF000070",
                FirstName = "प्रकाश",
                LastName = "जाधव",
                Status = "Active",
                IsDeleted = false
            });

            db.RdSchemes.AddRange(
                new RdScheme
                {
                    RdSchemeID = 21,
                    SchemeCode = "501",
                    SchemeCodeNumeric = 501,
                    SchemeName = "आरडी तरतूद योजना",
                    DurationMonths = 12,
                    MinimumInstallment = 500m,
                    MaximumInstallment = 50000m,
                    InterestRate = 8.0m,
                    InterestMethod = "Compound",
                    CompoundingFrequency = "Quarterly",
                    InterestPostingMethod = "ProvisionToPayable",
                    RdLiabilityLedgerID = 501,
                    InterestExpenseLedgerID = 502,
                    InterestPayableLedgerID = 503,
                    IsActive = true
                },
                new RdScheme
                {
                    RdSchemeID = 22,
                    SchemeCode = "502",
                    SchemeCodeNumeric = 502,
                    SchemeName = "आरडी मुद्दल जमा योजना",
                    DurationMonths = 12,
                    MinimumInstallment = 500m,
                    MaximumInstallment = 50000m,
                    InterestRate = 8.0m,
                    InterestMethod = "Compound",
                    CompoundingFrequency = "Quarterly",
                    InterestPostingMethod = "CapitalizeToPrincipal",
                    RdLiabilityLedgerID = 511,
                    InterestExpenseLedgerID = 512,
                    InterestPayableLedgerID = 513,
                    IsActive = true
                }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task AccrueInterest_ProvisionToPayable_CreditsPayableWithCustomerId_UpdatesCumulative_LeavesPrincipalUnchanged()
        {
            using var db = CreateContext();
            await SeedRdBaseAsync(db);

            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 201,
                BranchID = 1,
                CustomerID = 70,
                RdSchemeID = 21,
                AccountNo = "RD-001-0001",
                InstallmentAmount = 1000m,
                DurationMonths = 12,
                InterestRate = 8.0m,
                OpeningDate = new DateTime(2026, 1, 1),
                MaturityDate = new DateTime(2027, 1, 1),
                TotalDepositedAmount = 10000m,
                CumulativeInterestAccrued = 0m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var controller = new RdAccountsController(db) { ControllerContext = CreateAdminControllerContext() };
            var res = await controller.AccrueInterest(1, new DateTime(2026, 3, 31));
            Assert.IsType<OkObjectResult>(res);

            var acc = await db.RdAccounts.FindAsync(201);
            Assert.NotNull(acc);
            Assert.Equal(10000m, acc!.TotalDepositedAmount);
            Assert.True(acc.CumulativeInterestAccrued > 0m);

            var log = await db.RdInterestAccruals.SingleAsync();
            Assert.Equal("Payable", log.PostingTarget);
            Assert.Equal(acc.CumulativeInterestAccrued, log.InterestAmount);

            var voucher = await db.Vouchers.Include(v => v.VoucherDetails).SingleAsync();
            Assert.StartsWith("JV-RD-INT-", voucher.VoucherNo);
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 502 && d.DrCr == "Dr" && d.Amount == log.InterestAmount);
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 503 && d.CustomerID == 70 && d.DrCr == "Cr" && d.Amount == log.InterestAmount);

            var txn = await db.RdTransactions.SingleAsync();
            Assert.Equal("Accrual", txn.TransactionType);
            Assert.Equal(0m, txn.PrincipalAmount);
            Assert.Equal(log.InterestAmount, txn.InterestAmount);
        }

        [Fact]
        public async Task AccrueInterest_CapitalizeToPrincipal_CreditsLiabilityAndIncreasesBalance()
        {
            using var db = CreateContext();
            await SeedRdBaseAsync(db);

            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 202,
                BranchID = 1,
                CustomerID = 70,
                RdSchemeID = 22,
                AccountNo = "RD-001-0002",
                InstallmentAmount = 1000m,
                DurationMonths = 12,
                InterestRate = 8.0m,
                OpeningDate = new DateTime(2026, 1, 1),
                MaturityDate = new DateTime(2027, 1, 1),
                TotalDepositedAmount = 10000m,
                CumulativeInterestAccrued = 0m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var controller = new RdAccountsController(db) { ControllerContext = CreateAdminControllerContext() };
            var res = await controller.AccrueInterest(1, new DateTime(2026, 3, 31));
            Assert.IsType<OkObjectResult>(res);

            var acc = await db.RdAccounts.FindAsync(202);
            Assert.NotNull(acc);
            Assert.True(acc!.TotalDepositedAmount > 10000m);

            var log = await db.RdInterestAccruals.SingleAsync();
            Assert.Equal("Principal", log.PostingTarget);
            Assert.Equal(acc.TotalDepositedAmount - 10000m, log.InterestAmount);

            var voucher = await db.Vouchers.Include(v => v.VoucherDetails).SingleAsync();
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 512 && d.DrCr == "Dr" && d.Amount == log.InterestAmount);
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 511 && d.DrCr == "Cr" && d.Amount == log.InterestAmount);

            var txn = await db.RdTransactions.SingleAsync();
            Assert.Equal("InterestCapitalized", txn.TransactionType);
            Assert.Equal(log.InterestAmount, txn.PrincipalAmount);
        }

        [Fact]
        public async Task AccrueInterest_MultiScheme_RoutesEachSchemeToItsOwnLedgers()
        {
            using var db = CreateContext();
            await SeedRdBaseAsync(db);

            db.RdAccounts.AddRange(
                new RdAccount
                {
                    RdAccountID = 203,
                    BranchID = 1,
                    CustomerID = 70,
                    RdSchemeID = 21,
                    AccountNo = "RD-001-0003",
                    InstallmentAmount = 1000m,
                    DurationMonths = 12,
                    InterestRate = 8.0m,
                    OpeningDate = new DateTime(2026, 1, 1),
                    MaturityDate = new DateTime(2027, 1, 1),
                    TotalDepositedAmount = 10000m,
                    Status = "Active"
                },
                new RdAccount
                {
                    RdAccountID = 204,
                    BranchID = 1,
                    CustomerID = 70,
                    RdSchemeID = 22,
                    AccountNo = "RD-001-0004",
                    InstallmentAmount = 1000m,
                    DurationMonths = 12,
                    InterestRate = 8.0m,
                    OpeningDate = new DateTime(2026, 1, 1),
                    MaturityDate = new DateTime(2027, 1, 1),
                    TotalDepositedAmount = 20000m,
                    Status = "Active"
                }
            );
            await db.SaveChangesAsync();

            var controller = new RdAccountsController(db) { ControllerContext = CreateAdminControllerContext() };
            var res = await controller.AccrueInterest(1, new DateTime(2026, 3, 31));
            Assert.IsType<OkObjectResult>(res);

            var logs = await db.RdInterestAccruals.ToListAsync();
            var int1 = logs.Single(l => l.RdAccountID == 203).InterestAmount;
            var int2 = logs.Single(l => l.RdAccountID == 204).InterestAmount;

            var voucher = await db.Vouchers.Include(v => v.VoucherDetails).SingleAsync();
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 502 && d.DrCr == "Dr" && d.Amount == int1);
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 503 && d.DrCr == "Cr" && d.Amount == int1);
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 512 && d.DrCr == "Dr" && d.Amount == int2);
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 511 && d.DrCr == "Cr" && d.Amount == int2);
            Assert.Equal(voucher.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount),
                         voucher.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount));
        }

        [Fact]
        public async Task Rollback_RdAccrualVouchers_HandlesProvisionAndCapitalizeSafely()
        {
            using var db = CreateContext();
            await SeedRdBaseAsync(db);

            db.RdAccounts.AddRange(
                new RdAccount
                {
                    RdAccountID = 205,
                    BranchID = 1,
                    CustomerID = 70,
                    RdSchemeID = 21,
                    AccountNo = "RD-001-0005",
                    InstallmentAmount = 1000m,
                    DurationMonths = 12,
                    InterestRate = 8.0m,
                    OpeningDate = new DateTime(2026, 1, 1),
                    MaturityDate = new DateTime(2027, 1, 1),
                    TotalDepositedAmount = 10000m,
                    Status = "Active"
                },
                new RdAccount
                {
                    RdAccountID = 206,
                    BranchID = 1,
                    CustomerID = 70,
                    RdSchemeID = 22,
                    AccountNo = "RD-001-0006",
                    InstallmentAmount = 1000m,
                    DurationMonths = 12,
                    InterestRate = 8.0m,
                    OpeningDate = new DateTime(2026, 1, 1),
                    MaturityDate = new DateTime(2027, 1, 1),
                    TotalDepositedAmount = 10000m,
                    Status = "Active"
                }
            );
            await db.SaveChangesAsync();

            var controller = new RdAccountsController(db) { ControllerContext = CreateAdminControllerContext() };
            await controller.AccrueInterest(1, new DateTime(2026, 3, 31));

            var voucher = await db.Vouchers.SingleAsync();
            var rollbackSvc = new VoucherRollbackAndDeleteService(db);
            var delRes = await rollbackSvc.DeleteVoucherWithRollbackAsync(
                voucher.VoucherID,
                new VoucherDeleteRequestContext
                {
                    UserId = 1,
                    Username = "admin",
                    UserRole = "Admin",
                    UserBranchId = 1,
                    IsHeadOfficeAdmin = true,
                    Reason = "चाचणी रद्द करणे"
                });

            Assert.True(delRes.Success, delRes.Message);

            var provAcc = await db.RdAccounts.FindAsync(205);
            var capAcc = await db.RdAccounts.FindAsync(206);
            Assert.Equal(10000m, provAcc!.TotalDepositedAmount);
            Assert.Equal(0m, provAcc.CumulativeInterestAccrued);
            Assert.Equal(10000m, capAcc!.TotalDepositedAmount);
            Assert.Equal(0m, capAcc.CumulativeInterestAccrued);
            Assert.Empty(await db.RdInterestAccruals.ToListAsync());
            Assert.Empty(await db.RdTransactions.ToListAsync());
        }

        [Fact]
        public async Task PrematureClose_CapitalizeToPrincipal_DoesNotDoubleCountCapitalizedInterestOrDebitPayable()
        {
            using var db = CreateContext();
            await SeedRdBaseAsync(db);

            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 207,
                BranchID = 1,
                CustomerID = 70,
                RdSchemeID = 22,
                AccountNo = "RD-001-0007",
                InstallmentAmount = 1000m,
                DurationMonths = 12,
                InterestRate = 8.0m,
                OpeningDate = new DateTime(2026, 1, 1),
                MaturityDate = new DateTime(2027, 1, 1),
                TotalDepositedAmount = 10000m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var controller = new RdAccountsController(db) { ControllerContext = CreateAdminControllerContext() };
            await controller.AccrueInterest(1, new DateTime(2026, 3, 31));

            var capLog = await db.RdInterestAccruals.SingleAsync();
            Assert.Equal("Principal", capLog.PostingTarget);

            var closeRes = await RdClosureSettlementHelper.ExecutePrematureCloseAsync(
                context: db,
                currentUser: CreateAdminPrincipal(),
                id: 207,
                closureDate: new DateTime(2026, 6, 30),
                customPrematureRate: 7.0m,
                paymentMode: "Cash",
                bankLedgerId: null,
                savingAccountId: null,
                customPayoutAmount: null,
                remarks: "चाचणी मुदतपूर्व बंद");

            Assert.IsType<OkObjectResult>(closeRes);

            var cloVoucher = await db.Vouchers
                .Include(v => v.VoucherDetails)
                .SingleAsync(v => v.VoucherNo.Contains("PRE") || v.VoucherNo.Contains("CLO"));
            Assert.DoesNotContain(cloVoucher.VoucherDetails, d => d.LedgerID == 513 && d.DrCr == "Dr");
            Assert.Equal(cloVoucher.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount),
                         cloVoucher.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount));
        }

        [Fact]
        public async Task GetRdKhatavani_ReturnsCorrectMarathiLabelsAndPostingMethod()
        {
            using var db = CreateContext();
            await SeedRdBaseAsync(db);

            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 208,
                BranchID = 1,
                CustomerID = 70,
                RdSchemeID = 22,
                AccountNo = "RD-001-0008",
                InstallmentAmount = 1000m,
                DurationMonths = 12,
                InterestRate = 8.0m,
                OpeningDate = new DateTime(2026, 1, 1),
                MaturityDate = new DateTime(2027, 1, 1),
                TotalDepositedAmount = 10000m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var rdCtrl = new RdAccountsController(db) { ControllerContext = CreateAdminControllerContext() };
            await rdCtrl.AccrueInterest(1, new DateTime(2026, 3, 31));

            using var cache = new MemoryCache(new MemoryCacheOptions());
            var reportsCtrl = new ReportsController(db, cache) { ControllerContext = CreateAdminControllerContext() };
            var action = await reportsCtrl.GetRdKhatavani(208, new DateTime(2026, 1, 1), new DateTime(2026, 4, 1));

            var ok = Assert.IsType<OkObjectResult>(action.Result);
            var dto = Assert.IsType<RdKhatavaniReportDto>(ok.Value);

            Assert.Equal("CapitalizeToPrincipal", dto.InterestPostingMethod);
            Assert.True(dto.TotalCapitalizedInterest > 0m);
            Assert.Equal(0m, dto.TotalProvisionedInterest);
            Assert.Contains(dto.Transactions, t =>
                t.TransactionType == "InterestCapitalized" &&
                t.Particulars.Contains("मुद्दलात व्याज जमा"));
        }
    }
}
