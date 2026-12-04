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
    public class TerijPatrakTrialBalanceTests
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

        private static List<ReportNodeDto> FlattenLeaves(IEnumerable<ReportNodeDto> nodes)
        {
            var list = new List<ReportNodeDto>();
            foreach (var n in nodes)
            {
                if (!n.IsGroup) list.Add(n);
                if (n.Children?.Count > 0) list.AddRange(FlattenLeaves(n.Children));
            }
            return list;
        }

        [Fact]
        public async Task GetTrialBalance_SqlGroupByAggregation_MatchesOpeningPeriodAndClosingBalances_AndExcludesRejected()
        {
            using var db = CreateDbContext(nameof(GetTrialBalance_SqlGroupByAggregation_MatchesOpeningPeriodAndClosingBalances_AndExcludesRejected));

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
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 50000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 50000m, OpeningBalanceType = "Cr" }
            );

            // Prior-period approved voucher on 10/04/2026: Cash +10k, Income +10k
            // Period approved voucher on 15/05/2026: Cash +5k, Capital +5k
            // Rejected voucher on 20/05/2026: must be excluded
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 4, 10),
                    BranchID = 1, Status = "Approved", TotalAmount = 10000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 10000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 10000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "RV-2", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 15),
                    BranchID = 1, Status = "Approved", TotalAmount = 5000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 5000m },
                        new VoucherDetail { LedgerID = 201, DrCr = "Cr", Amount = 5000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 3, VoucherNo = "RV-REJ", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 20),
                    BranchID = 1, Status = "Rejected", TotalAmount = 77777m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 77777m },
                        new VoucherDetail { LedgerID = 201, DrCr = "Cr", Amount = 77777m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetTrialBalance(new DateTime(2026, 5, 1), new DateTime(2026, 5, 31), 1);
            var leaves = FlattenLeaves(res.Value!);

            var cash = leaves.Single(l => l.Id == 101);
            Assert.Equal(60000m, cash.OpeningBalance);
            Assert.Equal("Dr", cash.OpeningType);
            Assert.Equal(5000m, cash.TotalDebit);
            Assert.Equal(0m, cash.TotalCredit);
            Assert.Equal(65000m, cash.ClosingBalance);
            Assert.Equal("Dr", cash.ClosingType);

            decimal totalClosingDr = leaves.Where(l => l.ClosingType == "Dr").Sum(l => l.ClosingBalance);
            decimal totalClosingCr = leaves.Where(l => l.ClosingType == "Cr").Sum(l => l.ClosingBalance);
            Assert.Equal(65000m, totalClosingDr);
            Assert.Equal(65000m, totalClosingCr);
        }

        [Fact]
        public async Task GetTrialBalance_IncludeZeroBalancesFlag_ReturnsInactiveZeroLedgersOnlyWhenRequested()
        {
            using var db = CreateDbContext(nameof(GetTrialBalance_IncludeZeroBalancesFlag_ReturnsInactiveZeroLedgersOnlyWhenRequested));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 102, LedgerCode = "102", LedgerName = "शून्य शिल्लक खाते", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 103, LedgerCode = "103", LedgerName = "बंद खाते", GroupID = 1, IsActive = false }
            );
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 1000m, OpeningBalanceType = "Dr"
            });
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));

            var activeOnly = FlattenLeaves((await ctrl.GetTrialBalance(new DateTime(2026, 4, 1), new DateTime(2026, 6, 30), 1, includeZeroBalances: false)).Value!);
            Assert.Single(activeOnly);
            Assert.Equal(101, activeOnly[0].Id);

            var withZeros = FlattenLeaves((await ctrl.GetTrialBalance(new DateTime(2026, 4, 1), new DateTime(2026, 6, 30), 1, includeZeroBalances: true)).Value!);
            Assert.Equal(2, withZeros.Count);
            Assert.Contains(withZeros, l => l.Id == 102 && l.ClosingBalance == 0m);
            Assert.DoesNotContain(withZeros, l => l.Id == 103); // IsActive == false excluded
        }

        [Fact]
        public async Task GetTrialBalance_March31FromDateAndExplicitFinancialYearId_ResolvesCorrectFY()
        {
            using var db = CreateDbContext(nameof(GetTrialBalance_March31FromDateAndExplicitFinancialYearId_ResolvesCorrectFY));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.AddRange(
                new FinancialYear
                {
                    FinancialYearID = 1,
                    YearCode = "2025-2026",
                    StartDate = new DateTime(2025, 4, 1),
                    EndDate = new DateTime(2026, 3, 31),
                    IsActive = false
                },
                new FinancialYear
                {
                    FinancialYearID = 2,
                    YearCode = "2026-2027",
                    StartDate = new DateTime(2026, 4, 1),
                    EndDate = new DateTime(2027, 3, 31),
                    IsActive = true
                }
            );
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 10000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 10000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 2, OpeningBalance = 25000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 2, OpeningBalance = 25000m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));

            // Passing 31/03/2026 .. 30/06/2026 MUST resolve to FY 2026-2027 (25,000), NOT FY 2025-2026 (10,000)!
            var res = await ctrl.GetTrialBalanceFull(
                fromDate: new DateTime(2026, 3, 31),
                toDate: new DateTime(2026, 6, 30),
                branchId: 1);

            var full = Assert.IsType<TrialBalanceResponseDto>(res.Value);
            Assert.Equal("2026-2027", full.FinancialYearCode);
            var cash = FlattenLeaves(full.Nodes).Single(l => l.Id == 101);
            Assert.Equal(25000m, cash.OpeningBalance);
        }

        [Fact]
        public async Task GetTrialBalance_MultiYearFY2BeforeCarryForwardWithoutPlLedger_Tallies100Percent()
        {
            using var db = CreateDbContext(nameof(GetTrialBalance_MultiYearFY2BeforeCarryForwardWithoutPlLedger_Tallies100Percent));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.AddRange(
                new FinancialYear
                {
                    FinancialYearID = 1,
                    YearCode = "2026-2027",
                    StartDate = new DateTime(2026, 4, 1),
                    EndDate = new DateTime(2027, 3, 31),
                    IsActive = false
                },
                new FinancialYear
                {
                    FinancialYearID = 2,
                    YearCode = "2027-2028",
                    StartDate = new DateTime(2027, 4, 1),
                    EndDate = new DateTime(2028, 3, 31),
                    IsActive = true
                }
            );
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" },
                new AccountGroup { GroupID = 4, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );
            // No PL-RESERVE ledger!
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 401, LedgerCode = "401", LedgerName = "पगार खर्च", GroupID = 4, IsActive = true }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Cr" }
            );

            // FY1: +25,000 Income, -5,000 Expense => FY1 Net Profit = 20,000; Cash at 01/04/2027 = 1,20,000
            // FY2: +10,000 Income on 15/05/2027 => Cash at 30/06/2027 = 1,30,000
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "FY1-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 8, 10),
                    BranchID = 1, Status = "Approved", TotalAmount = 25000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 25000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 25000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "FY1-PV-1", VoucherType = "Payment", VoucherDate = new DateTime(2026, 11, 5),
                    BranchID = 1, Status = "Approved", TotalAmount = 5000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 401, DrCr = "Dr", Amount = 5000m },
                        new VoucherDetail { LedgerID = 101, DrCr = "Cr", Amount = 5000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 3, VoucherNo = "FY2-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2027, 5, 15),
                    BranchID = 1, Status = "Approved", TotalAmount = 10000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 10000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 10000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetTrialBalance(new DateTime(2027, 4, 1), new DateTime(2027, 6, 30), 1, financialYearId: 2);
            var leaves = FlattenLeaves(res.Value!);

            decimal openDr = leaves.Where(l => l.OpeningType == "Dr").Sum(l => l.OpeningBalance);
            decimal openCr = leaves.Where(l => l.OpeningType == "Cr").Sum(l => l.OpeningBalance);
            decimal closeDr = leaves.Where(l => l.ClosingType == "Dr").Sum(l => l.ClosingBalance);
            decimal closeCr = leaves.Where(l => l.ClosingType == "Cr").Sum(l => l.ClosingBalance);

            Assert.Equal(120000m, openDr);
            Assert.Equal(120000m, openCr);
            Assert.Equal(130000m, closeDr);
            Assert.Equal(130000m, closeCr);
            Assert.Contains(leaves, l => l.Code == "PL-PRIOR" && l.OpeningBalance == 20000m && l.OpeningType == "Cr");
        }

        [Fact]
        public async Task GetTrialBalanceFull_ReturnsPendingVouchersObLockAndIncomeExpenseOpeningDiagnostic()
        {
            using var db = CreateDbContext(nameof(GetTrialBalanceFull_ReturnsPendingVouchersObLockAndIncomeExpenseOpeningDiagnostic));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsOpeningBalanceLocked = true,
                OpeningBalanceLockedOn = new DateTime(2026, 4, 5)
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "चुकून आलेले व्याज उत्पन्न", GroupID = 3, IsActive = true }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 50000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 46000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 301, FinancialYearID = 1, OpeningBalance = 4000m, OpeningBalanceType = "Cr" }
            );
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 10, VoucherNo = "PV-PEND-1", VoucherType = "Payment", VoucherDate = new DateTime(2026, 5, 12),
                BranchID = 1, Status = "Pending", TotalAmount = 7500m
            });
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetTrialBalanceFull(new DateTime(2026, 4, 1), new DateTime(2026, 6, 30), 1, financialYearId: 1);

            var full = Assert.IsType<TrialBalanceResponseDto>(res.Value);
            Assert.True(full.IsOpeningBalanceLocked);
            Assert.Equal("2026-2027", full.FinancialYearCode);
            Assert.Equal(1, full.PendingVouchersCount);
            Assert.Equal(7500m, full.PendingVouchersAmount);
            Assert.Single(full.IncomeExpenseOpeningLedgers);
            Assert.Equal(301, full.IncomeExpenseOpeningLedgers[0].LedgerID);
            Assert.Equal(4000m, full.IncomeExpenseOpeningNetDifference);
        }

        [Fact]
        public async Task GetTrialBalance_BranchFilter_IsolatesBranchVouchersAndOpeningBalances()
        {
            using var db = CreateDbContext(nameof(GetTrialBalance_BranchFilter_IsolatesBranchVouchersAndOpeningBalances));

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "उपशाखा" }
            );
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
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 20000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 20000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 2, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 35000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 2, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 35000m, OpeningBalanceType = "Cr" }
            );
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "B1-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 10),
                    BranchID = 1, Status = "Approved", TotalAmount = 4000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 4000m },
                        new VoucherDetail { LedgerID = 201, DrCr = "Cr", Amount = 4000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "B2-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 10),
                    BranchID = 2, Status = "Approved", TotalAmount = 9000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 9000m },
                        new VoucherDetail { LedgerID = 201, DrCr = "Cr", Amount = 9000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));

            var b1Cash = FlattenLeaves((await ctrl.GetTrialBalance(new DateTime(2026, 4, 1), new DateTime(2026, 6, 30), 1)).Value!).Single(l => l.Id == 101);
            var b2Cash = FlattenLeaves((await ctrl.GetTrialBalance(new DateTime(2026, 4, 1), new DateTime(2026, 6, 30), 2)).Value!).Single(l => l.Id == 101);
            var allCash = FlattenLeaves((await ctrl.GetTrialBalance(new DateTime(2026, 4, 1), new DateTime(2026, 6, 30), 0)).Value!).Single(l => l.Id == 101);

            Assert.Equal(24000m, b1Cash.ClosingBalance);
            Assert.Equal(44000m, b2Cash.ClosingBalance);
            Assert.Equal(68000m, allCash.ClosingBalance);
        }
    }
}
