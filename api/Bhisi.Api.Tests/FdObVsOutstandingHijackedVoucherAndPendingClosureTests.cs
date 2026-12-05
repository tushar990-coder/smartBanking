using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class FdObVsOutstandingHijackedVoucherAndPendingClosureTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static void AttachAdmin(ControllerBase controller, DateTime businessDate)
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
            var httpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpContext.Request.Headers["X-Business-Date"] = businessDate.ToString("yyyy-MM-dd");
            controller.ControllerContext = new ControllerContext { HttpContext = httpContext };
        }

        private static async Task SeedBambavadePensionFdEnvironmentAsync(AppDbContext db)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                DefaultCashLedgerID = 158,
                IsActive = true
            });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 56, LedgerCode = "56", LedgerName = "पेन्शन ठेव", AccountType = "FD", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 48, LedgerCode = "48", LedgerName = "मुदत बंद ठेव", AccountType = "FD", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 114, LedgerCode = "114", LedgerName = "देणे मुदत बंद ठेव व्याज", AccountType = "Interest Payable", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 158, LedgerCode = "158", LedgerName = "रोख शिल्लक", AccountType = "Cash", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 333, LedgerCode = "333", LedgerName = "मुदतठेवीवरील व्याज", AccountType = "Expenses", GroupID = 3, IsActive = true }
            );
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1,
                LedgerID = 56,
                FinancialYearID = 1,
                OpeningBalance = 1457500m,
                OpeningBalanceType = "Cr"
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 658,
                BranchID = 1,
                CIFNo = "CIF000658",
                FirstName = "शशिकांत",
                MiddleName = "नारायण",
                LastName = "पवार",
                Status = "Active"
            });
            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 5,
                SchemeCode = "FD005",
                SchemeName = "पेन्शन ठेव",
                DurationMonths = 24,
                InterestRate = 10m,
                InterestType = "MIS",
                InterestPostingMethod = "Monthly Payout",
                FdLiabilityLedgerID = 56,
                InterestPayableLedgerID = 114,
                InterestExpenseLedgerID = 333,
                IsActive = true
            });

            // 11 Active Legacy Pension FDs totaling ₹12,80,000
            decimal[] activeAmounts = { 100000m, 60000m, 90000m, 50000m, 100000m, 100000m, 60000m, 100000m, 500000m, 60000m, 60000m };
            for (int i = 0; i < activeAmounts.Length; i++)
            {
                db.FdAccounts.Add(new FdAccount
                {
                    FdAccountID = 330 + (i >= 7 ? i + 1 : i),
                    BranchID = 1,
                    CustomerID = 658,
                    FdSchemeID = 5,
                    AccountNo = $"001-405-00000{i + 10:D2}-1",
                    LegacyAccountNumber = (200 + i).ToString(),
                    OpeningDate = new DateTime(2024, 1, 10),
                    MaturityDate = new DateTime(2026, 10, 10),
                    DepositAmount = activeAmounts[i],
                    InterestRate = 10m,
                    IsLegacyAccount = true,
                    Status = "Active"
                });
            }

            // Account #337 (Legacy 85): ₹1,77,500 opened 20/07/2023, closed AFTER 31/03/2026 on 27/05/2026!
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 337,
                BranchID = 1,
                CustomerID = 658,
                FdSchemeID = 5,
                AccountNo = "001-405-0000058-7",
                LegacyAccountNumber = "85",
                OpeningDate = new DateTime(2023, 7, 20),
                MaturityDate = new DateTime(2025, 7, 20),
                DepositAmount = 177500m,
                InterestRate = 10m,
                IsLegacyAccount = true,
                Status = "Closed"
            });

            // Opening Migration Voucher (VoucherID = 4, 2023-12-04) + Real Closure Voucher (VoucherID = 1040, 2026-05-27)
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 4,
                    BranchID = 1,
                    VoucherNo = "JV-FD-OP-001-405-0000058-7",
                    VoucherDate = new DateTime(2023, 12, 4),
                    VoucherType = "Journal",
                    Status = "Approved",
                    TotalAmount = 177500m
                },
                new Voucher
                {
                    VoucherID = 1040,
                    BranchID = 1,
                    VoucherNo = "JV-FD-CLOSE-001-405-0000058-7",
                    VoucherDate = new DateTime(2026, 5, 27),
                    VoucherType = "Payment",
                    Status = "Approved",
                    TotalAmount = 177500m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 56, DrCr = "Dr", Amount = 177500m, CustomerID = 658 },
                        new VoucherDetail { LedgerID = 158, DrCr = "Cr", Amount = 177500m, CustomerID = 658 }
                    }
                }
            );

            // Simulate the exact hijacked state: Payout transaction on 2026-05-27 has VoucherID = 4 (JV-FD-OP-*)!
            db.FdTransactions.AddRange(
                new FdTransaction
                {
                    FdTransactionID = 1,
                    BranchID = 1,
                    FdAccountID = 337,
                    VoucherID = 4,
                    TransactionDate = new DateTime(2023, 7, 20),
                    TransactionType = "Opening",
                    DebitCredit = "Cr",
                    Amount = 177500m
                },
                new FdTransaction
                {
                    FdTransactionID = 396,
                    BranchID = 1,
                    FdAccountID = 337,
                    VoucherID = 4, // Hijacked onto JV-FD-OP-*!
                    TransactionDate = new DateTime(2026, 5, 27),
                    TransactionType = "Payout",
                    DebitCredit = "Dr",
                    Amount = 177500m
                }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task BambavadePensionFd_HijackedClosureVoucherId_StillTallies1457500AcrossObReportOutstandingAndSync()
        {
            using var db = CreateDbContext(nameof(BambavadePensionFd_HijackedClosureVoucherId_StillTallies1457500AcrossObReportOutstandingAndSync));
            await SeedBambavadePensionFdEnvironmentAsync(db);

            // 1. Verify FD Opening Balance Report (31/03/2026) returns ALL 12 accounts = ₹14,57,500 (₹0.00 diff vs Ledger 56!)
            var obCtrl = new OpeningBalanceReportsController(db);
            AttachAdmin(obCtrl, new DateTime(2026, 6, 1));
            var obRes = Assert.IsType<OkObjectResult>(await obCtrl.GetModuleReport("fd", branchId: 1, financialYearId: 1, schemeId: 5));
            using var obDoc = JsonDocument.Parse(JsonSerializer.Serialize(obRes.Value));
            var totals = obDoc.RootElement.GetProperty("totals");

            Assert.Equal(12, totals.GetProperty("count").GetInt32());
            Assert.Equal(1457500m, totals.GetProperty("depositAmount").GetDecimal());
            Assert.Equal(1457500m, totals.GetProperty("capitalizedTotal").GetDecimal());
            Assert.Equal(1457500m, totals.GetProperty("schemeLiabilityGl").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("schemeLiabilityDiff").GetDecimal());
            Assert.True(totals.GetProperty("isSchemeGlExclusive").GetBoolean());

            var row85 = obDoc.RootElement.GetProperty("rows").EnumerateArray()
                .Single(r => r.GetProperty("legacyAccountNo").GetString() == "85");
            Assert.Equal("2026-05-27", row85.GetProperty("exitDate").GetString());
            Assert.Equal("Matured", row85.GetProperty("status").GetString());
            Assert.Equal("Closed", row85.GetProperty("currentStatus").GetString());

            // 2. Verify FD Outstanding Report as of 31/03/2026 ALSO returns 12 accounts = ₹14,57,500!
            var repCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
            AttachAdmin(repCtrl, new DateTime(2026, 6, 1));
            var out3103 = Assert.IsType<OkObjectResult>(await repCtrl.GetFdOutstanding(1, 5, new DateTime(2026, 3, 31)));
            using var outDoc3103 = JsonDocument.Parse(JsonSerializer.Serialize(out3103.Value));
            Assert.Equal(12, outDoc3103.RootElement.GetArrayLength());
            Assert.Equal(1457500m, outDoc3103.RootElement.EnumerateArray().Sum(x => x.GetProperty("DepositAmount").GetDecimal()));

            // And as of 01/06/2026 (after 27/05/2026 approved closure), FD Outstanding shows 11 accounts = ₹12,80,000
            var out0106 = Assert.IsType<OkObjectResult>(await repCtrl.GetFdOutstanding(1, 5, new DateTime(2026, 6, 1)));
            using var outDoc0106 = JsonDocument.Parse(JsonSerializer.Serialize(out0106.Value));
            Assert.Equal(11, outDoc0106.RootElement.GetArrayLength());
            Assert.Equal(1280000m, outDoc0106.RootElement.EnumerateArray().Sum(x => x.GetProperty("DepositAmount").GetDecimal()));

            // 3. Verify FdOpeningBalanceSyncHelper NEVER drops ₹1,77,500 from BranchLedgerOpeningBalances!
            var syncRes = await FdOpeningBalanceSyncHelper.SyncAllFdOpeningBalancesAsync(db);
            Assert.True(syncRes.Success);
            Assert.Equal(1457500m, syncRes.TotalDepositsSynced);
            var ledger56Ob = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.BranchID == 1 && b.LedgerID == 56 && b.FinancialYearID == 1);
            Assert.Equal(1457500m, ledger56Ob.OpeningBalance);
        }

        [Fact]
        public async Task FdOutstandingReport_PendingClosureVoucher_RetainsAccountToMatchGlUntilApproved()
        {
            using var db = CreateDbContext(nameof(FdOutstandingReport_PendingClosureVoucher_RetainsAccountToMatchGlUntilApproved));
            await SeedBambavadePensionFdEnvironmentAsync(db);

            // Change closure voucher #1040 (27/05/2026) from Approved -> Pending (while FdTransaction #396 still points to hijacked VoucherID = 4!)
            var closeVch = await db.Vouchers.SingleAsync(v => v.VoucherID == 1040);
            closeVch.Status = "Pending";
            await db.SaveChangesAsync();

            var repCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
            AttachAdmin(repCtrl, new DateTime(2026, 6, 1));

            // Even on 01/06/2026, because closure voucher is Pending (not yet debited from GL), all 12 accounts (₹14,57,500) must remain in Outstanding!
            var outPending = Assert.IsType<OkObjectResult>(await repCtrl.GetFdOutstanding(1, 5, new DateTime(2026, 6, 1)));
            using var docPending = JsonDocument.Parse(JsonSerializer.Serialize(outPending.Value));
            Assert.Equal(12, docPending.RootElement.GetArrayLength());
            Assert.Equal(1457500m, docPending.RootElement.EnumerateArray().Sum(x => x.GetProperty("DepositAmount").GetDecimal()));
        }
    }
}
