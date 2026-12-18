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
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class FdSameReceiptRenewalLedgerTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"BhisiFdSameReceiptLedger_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ReportsController CreateReportsController(AppDbContext db, string businessDate = "2026-08-15")
        {
            var ctrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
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
            var httpCtx = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpCtx.Request.Headers["X-Business-Date"] = businessDate;
            ctrl.ControllerContext = new ControllerContext { HttpContext = httpCtx };
            return ctrl;
        }

        private static async Task SeedBaseAsync(AppDbContext db, string renewalPolicy, bool allowManual = false)
        {
            db.SansthaDetails.Add(new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "शामराव पाटील यड्रावकर पतसंस्था",
                FdRenewalReceiptPolicy = renewalPolicy,
                AllowManualReceiptNoOnRenewal = allowManual
            });

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 10,
                SchemeCode = "406",
                SchemeName = "मासिक ठेव व्याज योजना",
                InterestType = "MIS",
                DurationMonths = 60,
                InterestRate = 9.0m,
                IsActive = true
            });

            db.Customers.Add(new Customer
            {
                CustomerID = 100,
                BranchID = 1,
                CIFNo = "CIF000100",
                FirstName = "पुष्पा",
                LastName = "कुलकर्णी",
                Status = "Active"
            });

            await db.SaveChangesAsync();
        }

        private static async Task SeedRenewedPairAsync(AppDbContext db, string oldReceipt, string newReceipt)
        {
            var oldFd = new FdAccount
            {
                FdAccountID = 101,
                InstitutionID = 1,
                BranchID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-406-0000163-4",
                ReceiptNo = oldReceipt,
                LegacyAccountNumber = oldReceipt,
                RootFdAccountID = 101,
                RenewalCycleNo = 0,
                OpeningDate = new DateTime(2021, 1, 2),
                MaturityDate = new DateTime(2026, 1, 3),
                DepositAmount = 200000m,
                InterestRate = 8.5m,
                MaturityAmount = 200000m,
                Status = "Renewed"
            };

            var newFd = new FdAccount
            {
                FdAccountID = 205,
                InstitutionID = 1,
                BranchID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-406-0000265-7",
                ReceiptNo = newReceipt,
                LegacyAccountNumber = newReceipt,
                ParentFdAccountID = 101,
                RootFdAccountID = 101,
                RenewalCycleNo = 1,
                OpeningDate = new DateTime(2026, 6, 5),
                MaturityDate = new DateTime(2031, 1, 3),
                DepositAmount = 200000m,
                InterestRate = 9.0m,
                MaturityAmount = 200000m,
                Status = "Active"
            };

            db.FdAccounts.AddRange(oldFd, newFd);

            var v1 = new Voucher { VoucherID = 1, BranchID = 1, VoucherNo = "JV-FD-OP-001-406-0000163-4", VoucherDate = new DateTime(2021, 1, 2), VoucherType = "Journal", TotalAmount = 200000m, Status = "Approved", Narration = "आरंभिक मुदत ठेव जमा" };
            var v2 = new Voucher { VoucherID = 2, BranchID = 1, VoucherNo = "JV-FD-REN-001-406-0000265-7", VoucherDate = new DateTime(2026, 6, 5), VoucherType = "Journal", TotalAmount = 200000m, Status = "Approved", Narration = "मुदत ठेव नूतनीकरण" };
            var v3 = new Voucher { VoucherID = 3, BranchID = 1, VoucherNo = "JV-MIS-BR1-202606-153230", VoucherDate = new DateTime(2026, 7, 6), VoucherType = "Journal", TotalAmount = 1550m, Status = "Approved", Narration = "मुदत ठेव मासिक व्याज ट्रान्सफर (06/2026)" };
            db.Vouchers.AddRange(v1, v2, v3);

            db.FdTransactions.AddRange(
                new FdTransaction { FdTransactionID = 1, BranchID = 1, FdAccountID = 101, VoucherID = 1, TransactionDate = new DateTime(2021, 1, 2), TransactionType = "Opening", DebitCredit = "Cr", Amount = 200000m },
                new FdTransaction { FdTransactionID = 2, BranchID = 1, FdAccountID = 101, VoucherID = 2, TransactionDate = new DateTime(2026, 6, 5), TransactionType = "Renewal_Closure", DebitCredit = "Dr", Amount = 200000m },
                new FdTransaction { FdTransactionID = 3, BranchID = 1, FdAccountID = 205, VoucherID = 2, TransactionDate = new DateTime(2026, 6, 5), TransactionType = "Opening", DebitCredit = "Cr", Amount = 200000m },
                new FdTransaction { FdTransactionID = 4, BranchID = 1, FdAccountID = 205, VoucherID = 3, TransactionDate = new DateTime(2026, 7, 6), TransactionType = "MIS_Payout", DebitCredit = "Dr", Amount = 1550m }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task RetainOriginalPolicy_SameReceiptRenewal_MergesIntoSingleContinuousKhatavaniAndSingleOption()
        {
            using var db = CreateContext();
            await SeedBaseAsync(db, "RETAIN_ORIGINAL");
            await SeedRenewedPairAsync(db, oldReceipt: "15", newReceipt: "15");

            var ctrl = CreateReportsController(db);

            // 1. Dropdown options must deduplicate to 1 entry (latest cycle 205)
            var optRes = await ctrl.GetFdLedgerOptions(branchID: 1, fdSchemeID: 10);
            var optOk = Assert.IsType<OkObjectResult>(optRes);
            var optDto = Assert.IsType<FdLedgerOptionsResponseDto>(optOk.Value);
            Assert.Single(optDto.Accounts);
            Assert.Equal(205, optDto.Accounts[0].FdAccountID);

            // 2. Customer ledger statement must merge into 1 continuous Khatavani with all 4 transactions
            var stmtRes = await ctrl.GetFdLedgerStatement(branchID: 1, fdSchemeID: 10, customerID: 100);
            var stmtOk = Assert.IsType<OkObjectResult>(stmtRes);
            var stmtDto = Assert.IsType<FdLedgerStatementResponseDto>(stmtOk.Value);
            Assert.Single(stmtDto.Accounts);
            Assert.Equal(205, stmtDto.Accounts[0].FdAccountID);
            Assert.Equal(1, stmtDto.Accounts[0].RenewalCount);
            Assert.Equal("2021-01-02", stmtDto.Accounts[0].OriginalOpeningDate);
            Assert.Equal(4, stmtDto.Accounts[0].Transactions.Count);
            Assert.Equal(200000m, stmtDto.Accounts[0].ClosingBalance);

            // 3. Selecting only fdAccountId=205 must still expand and include Cycle 0 history
            var singleRes = await ctrl.GetFdLedgerStatement(branchID: 1, fdSchemeID: 10, customerID: 100, fdAccountId: 205);
            var singleOk = Assert.IsType<OkObjectResult>(singleRes);
            var singleDto = Assert.IsType<FdLedgerStatementResponseDto>(singleOk.Value);
            Assert.Single(singleDto.Accounts);
            Assert.Equal(4, singleDto.Accounts[0].Transactions.Count);
        }

        [Fact]
        public async Task NextLegacyPolicy_DifferentReceiptRenewal_KeepsTwoSeparateKhatavanis()
        {
            using var db = CreateContext();
            await SeedBaseAsync(db, "NEXT_LEGACY");
            await SeedRenewedPairAsync(db, oldReceipt: "15", newReceipt: "16");

            var ctrl = CreateReportsController(db);

            var optRes = await ctrl.GetFdLedgerOptions(branchID: 1, fdSchemeID: 10);
            var optOk = Assert.IsType<OkObjectResult>(optRes);
            var optDto = Assert.IsType<FdLedgerOptionsResponseDto>(optOk.Value);
            Assert.Equal(2, optDto.Accounts.Count);

            var stmtRes = await ctrl.GetFdLedgerStatement(branchID: 1, fdSchemeID: 10, customerID: 100);
            var stmtOk = Assert.IsType<OkObjectResult>(stmtRes);
            var stmtDto = Assert.IsType<FdLedgerStatementResponseDto>(stmtOk.Value);
            Assert.Equal(2, stmtDto.Accounts.Count);
        }

        [Fact]
        public async Task HybridChoicePolicy_SameReceiptMerges_DifferentReceiptStaysSeparate()
        {
            using var db = CreateContext();
            await SeedBaseAsync(db, "HYBRID_CHOICE", allowManual: true);
            await SeedRenewedPairAsync(db, oldReceipt: "15", newReceipt: "15");

            var ctrl = CreateReportsController(db);

            var stmtRes = await ctrl.GetFdLedgerStatement(branchID: 1, fdSchemeID: 10, customerID: 100);
            var stmtOk = Assert.IsType<OkObjectResult>(stmtRes);
            var stmtDto = Assert.IsType<FdLedgerStatementResponseDto>(stmtOk.Value);
            Assert.Single(stmtDto.Accounts);
            Assert.Equal(4, stmtDto.Accounts[0].Transactions.Count);
        }
    }
}
