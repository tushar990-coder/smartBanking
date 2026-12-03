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
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class OpeningBalanceSheetAuditTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static T WithHoAdmin<T>(T ctrl) where T : ControllerBase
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
        public async Task OpeningBalanceSheet_CustomMidYearAsOfDate_IncludesVouchersAndPnl_AndTallies100Percent()
        {
            using var db = CreateDbContext(nameof(OpeningBalanceSheet_CustomMidYearAsOfDate_IncludesVouchersAndPnl_AndTallies100Percent));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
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
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" },
                new AccountGroup { GroupID = 4, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 401, LedgerCode = "401", LedgerName = "पगार खर्च", GroupID = 4, IsActive = true }
            );

            // 31/03/2026 Opening: Cash 1,00,000 = Capital 1,00,000
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Cr" }
            );

            // Mid-year vouchers on 15/05/2026 (+25,000 interest income, -5,000 salary) -> Net Profit = 20,000; Cash = 1,20,000
            // Plus a post-cutoff voucher on 10/07/2026 (+50,000) which MUST be excluded for 30/06/2026 snapshot!
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 15),
                    BranchID = 1, Status = "Approved", TotalAmount = 25000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 25000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 25000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "PV-1", VoucherType = "Payment", VoucherDate = new DateTime(2026, 6, 1),
                    BranchID = 1, Status = "Approved", TotalAmount = 5000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 401, DrCr = "Dr", Amount = 5000m },
                        new VoucherDetail { LedgerID = 101, DrCr = "Cr", Amount = 5000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 3, VoucherNo = "RV-2", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 7, 10),
                    BranchID = 1, Status = "Approved", TotalAmount = 50000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 50000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 50000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetBalanceSheet(
                fromDate: null,
                toDate: new DateTime(2026, 6, 30),
                branchId: 1,
                openingOnly: true,
                financialYearId: 1);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.True(bs.IsAsOfSnapshotMode);
            Assert.Equal("30/06/2026", bs.CurrentYearLabel);
            Assert.True(bs.IsTallied);
            Assert.Equal(0m, bs.Difference);
            Assert.Equal(120000m, bs.TotalAssets);
            Assert.Equal(120000m, bs.TotalLiabilities);
        }

        [Fact]
        public async Task OpeningBalanceSheet_ExposesExcludedIncomeExpenseOpeningLedgers_ForAuditDiagnostics()
        {
            using var db = CreateDbContext(nameof(OpeningBalanceSheet_ExposesExcludedIncomeExpenseOpeningLedgers_ForAuditDiagnostics));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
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
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "चुकीचे उत्पन्न ओपनिंग", GroupID = 3, IsActive = true }
            );

            // Overall TB is balanced (Dr 1,00,000 = Cr 90,000 + Cr 10,000),
            // but ₹10,000 sits on an Income ledger which does not appear in Asset/Liability Balance Sheet!
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 90000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 301, FinancialYearID = 1, OpeningBalance = 10000m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetBalanceSheet(null, new DateTime(2026, 3, 31), branchId: 1, openingOnly: true, financialYearId: 1);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.False(bs.IsAsOfSnapshotMode);
            Assert.False(bs.IsTallied);
            Assert.Equal(10000m, bs.Difference);
            Assert.Single(bs.ExcludedOpeningLedgers);
            Assert.Equal(301, bs.ExcludedOpeningLedgers[0].LedgerID);
            Assert.Equal("Income", bs.ExcludedOpeningLedgers[0].RootNature);
            Assert.Equal(10000m, bs.ExcludedOpeningLedgers[0].OpeningBalance);
            Assert.Equal("Cr", bs.ExcludedOpeningLedgers[0].OpeningBalanceType);
            Assert.Equal(10000m, bs.ExcludedOpeningNetDifference);
        }

        [Fact]
        public async Task OpeningBalanceSummary_MultiYearCaseA_MatchesOpeningBalanceSheetGlTotals()
        {
            using var db = CreateDbContext(nameof(OpeningBalanceSummary_MultiYearCaseA_MatchesOpeningBalanceSheetGlTotals));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2025-2026", StartDate = new DateTime(2025, 4, 1), EndDate = new DateTime(2026, 3, 31), IsActive = false },
                new FinancialYear { FinancialYearID = 2, YearCode = "2026-2027", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true }
            );
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "रोकड व बँक", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", AccountType = "Cash", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 202, LedgerCode = "202", LedgerName = "नफा तोटा खाते", AccountType = "Profit and Loss", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true }
            );

            // FY1 Opening: Cash 1,00,000 = Capital 1,00,000 (FY2 has zero carried-forward rows yet -> Case A!)
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Cr" }
            );
            // FY1 Income Voucher (+15,000 Cash) -> FY2 Opening Cash = 1,15,000; Capital 1,00,000 + P&L 15,000 = 1,15,000
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 1, VoucherNo = "RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2025, 11, 1),
                BranchID = 1, Status = "Approved", TotalAmount = 15000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 15000m },
                    new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 15000m }
                }
            });
            await db.SaveChangesAsync();

            var reportsCtrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var bsRes = await reportsCtrl.GetBalanceSheet(null, new DateTime(2026, 3, 31), branchId: 1, openingOnly: true, financialYearId: 2);
            var bs = Assert.IsType<BalanceSheetDto>(bsRes.Value);

            var summaryCtrl = WithHoAdmin(new OpeningBalanceReportsController(db));
            var sumAction = await summaryCtrl.GetSummary(branchId: 1, financialYearId: 2, asOfDate: null);
            var sumOk = Assert.IsType<OkObjectResult>(sumAction);

            var json = JsonSerializer.Serialize(sumOk.Value);
            using var doc = JsonDocument.Parse(json);
            var tb = doc.RootElement.GetProperty("trialBalanceCheck");
            decimal summaryTotalDr = tb.GetProperty("totalDebit").GetDecimal();
            decimal summaryTotalCr = tb.GetProperty("totalCredit").GetDecimal();
            bool summaryBalanced = tb.GetProperty("isBalanced").GetBoolean();

            Assert.True(bs.IsTallied);
            Assert.True(summaryBalanced);
            Assert.Equal(115000m, bs.TotalAssets);
            Assert.Equal(115000m, bs.TotalLiabilities);
            Assert.Equal(bs.TotalAssets, summaryTotalDr);
            Assert.Equal(bs.TotalLiabilities, summaryTotalCr);
        }

        [Fact]
        public async Task OpeningBalanceSheet_PureInitialCutoff_IgnoresPostAprilVouchers_AndMatches31MarchSnapshot()
        {
            using var db = CreateDbContext(nameof(OpeningBalanceSheet_PureInitialCutoff_IgnoresPostAprilVouchers_AndMatches31MarchSnapshot));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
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
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 80000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 80000m, OpeningBalanceType = "Cr" }
            );
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 1, VoucherNo = "RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 4, 5),
                BranchID = 1, Status = "Approved", TotalAmount = 20000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 20000m },
                    new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 20000m }
                }
            });
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetBalanceSheet(null, new DateTime(2026, 3, 31), branchId: 1, openingOnly: true, financialYearId: 1);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.False(bs.IsAsOfSnapshotMode);
            Assert.Equal("31/03/2026", bs.CurrentYearLabel);
            Assert.True(bs.IsTallied);
            Assert.Equal(80000m, bs.TotalAssets);
            Assert.Equal(80000m, bs.TotalLiabilities);
        }
    }
}
