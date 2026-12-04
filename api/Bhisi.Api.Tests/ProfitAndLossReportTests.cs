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
    public class ProfitAndLossReportTests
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
        public async Task GetProfitAndLoss_BasicIncomeAndExpense_ComputesNetProfitAndNetLossAccurately()
        {
            using var db = CreateDbContext(nameof(GetProfitAndLoss_BasicIncomeAndExpense_ComputesNetProfitAndNetLossAccurately));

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
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" },
                new AccountGroup { GroupID = 4, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 401, LedgerCode = "401", LedgerName = "पगार खर्च", GroupID = 4, IsActive = true }
            );
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 10),
                    BranchID = 1, Status = "Approved", TotalAmount = 45000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 45000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 45000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "PV-1", VoucherType = "Payment", VoucherDate = new DateTime(2026, 5, 20),
                    BranchID = 1, Status = "Approved", TotalAmount = 18000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 401, DrCr = "Dr", Amount = 18000m },
                        new VoucherDetail { LedgerID = 101, DrCr = "Cr", Amount = 18000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetProfitAndLoss(new DateTime(2026, 4, 1), new DateTime(2026, 6, 30), 1);
            var pnl = Assert.IsType<ProfitAndLossDto>(res.Value);

            Assert.Equal(45000m, pnl.TotalIncome);
            Assert.Equal(18000m, pnl.TotalExpense);
            Assert.Equal(27000m, pnl.NetProfit);
            Assert.Equal(0m, pnl.NetLoss);
        }

        [Fact]
        public async Task GetProfitAndLoss_ContraReversedExpenseAndIncome_PreservesSignedNegativeAmounts()
        {
            using var db = CreateDbContext(nameof(GetProfitAndLoss_ContraReversedExpenseAndIncome_PreservesSignedNegativeAmounts));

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
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" },
                new AccountGroup { GroupID = 4, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 401, LedgerCode = "401", LedgerName = "पगार खर्च", GroupID = 4, IsActive = true },
                new Ledger { LedgerID = 402, LedgerCode = "402", LedgerName = "ठेव व्याज रिव्हर्सल", GroupID = 4, IsActive = true }
            );
            // Expense 1: 12,000 Dr; Expense 2 (reversal): 3,000 Cr => net -3,000; TotalExpense = 9,000
            // Income: 20,000 Cr => NetProfit = 11,000
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 1),
                    BranchID = 1, Status = "Approved", TotalAmount = 20000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 20000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 20000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "PV-1", VoucherType = "Payment", VoucherDate = new DateTime(2026, 5, 5),
                    BranchID = 1, Status = "Approved", TotalAmount = 12000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 401, DrCr = "Dr", Amount = 12000m },
                        new VoucherDetail { LedgerID = 101, DrCr = "Cr", Amount = 12000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 3, VoucherNo = "JV-REV", VoucherType = "Journal", VoucherDate = new DateTime(2026, 5, 12),
                    BranchID = 1, Status = "Approved", TotalAmount = 3000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 3000m },
                        new VoucherDetail { LedgerID = 402, DrCr = "Cr", Amount = 3000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetProfitAndLoss(new DateTime(2026, 4, 1), new DateTime(2026, 6, 30), 1);
            var pnl = Assert.IsType<ProfitAndLossDto>(res.Value);

            var revLedger = pnl.Expenses.SelectMany(g => g.Children).Single(l => l.Id == 402);
            Assert.Equal(-3000m, revLedger.Amount);
            Assert.Equal(9000m, pnl.TotalExpense);
            Assert.Equal(11000m, pnl.NetProfit);
        }

        [Fact]
        public async Task GetProfitAndLoss_IncludeComparativePriorFy_PopulatesActualPreviousFinancialYearFiguresAndPriorOnlyLedgers()
        {
            using var db = CreateDbContext(nameof(GetProfitAndLoss_IncludeComparativePriorFy_PopulatesActualPreviousFinancialYearFiguresAndPriorOnlyLedgers));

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
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" },
                new AccountGroup { GroupID = 4, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 401, LedgerCode = "401", LedgerName = "पगार खर्च", GroupID = 4, IsActive = true },
                new Ledger { LedgerID = 402, LedgerCode = "402", LedgerName = "मागील वर्षाचा विशेष खर्च", GroupID = 4, IsActive = true }
            );

            // FY 2025-26: Income 80,000, Salary 30,000, Special Prior-Only Expense 10,000 => Prior Net Profit = 40,000
            // FY 2026-27: Income 1,00,000, Salary 35,000 => Current Net Profit = 65,000
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "FY25-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2025, 10, 1),
                    BranchID = 1, Status = "Approved", TotalAmount = 80000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 80000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 80000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "FY25-PV-1", VoucherType = "Payment", VoucherDate = new DateTime(2025, 11, 1),
                    BranchID = 1, Status = "Approved", TotalAmount = 40000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 401, DrCr = "Dr", Amount = 30000m },
                        new VoucherDetail { LedgerID = 402, DrCr = "Dr", Amount = 10000m },
                        new VoucherDetail { LedgerID = 101, DrCr = "Cr", Amount = 40000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 3, VoucherNo = "FY26-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 6, 1),
                    BranchID = 1, Status = "Approved", TotalAmount = 100000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 100000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 100000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 4, VoucherNo = "FY26-PV-1", VoucherType = "Payment", VoucherDate = new DateTime(2026, 6, 15),
                    BranchID = 1, Status = "Approved", TotalAmount = 35000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 401, DrCr = "Dr", Amount = 35000m },
                        new VoucherDetail { LedgerID = 101, DrCr = "Cr", Amount = 35000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetProfitAndLoss(
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 6, 30),
                branchId: 1,
                financialYearId: 2,
                includeComparativePriorFy: true,
                includeAuditMeta: true);

            var pnl = Assert.IsType<ProfitAndLossDto>(res.Value);
            Assert.True(pnl.IsComparativePriorFy);
            Assert.False(pnl.IsMidYearFromDate);
            Assert.Equal("2026-2027", pnl.FinancialYearCode);
            Assert.Equal("2025-2026", pnl.PreviousFinancialYearCode);
            Assert.Equal("31/03/2026", pnl.PreviousYearLabel);

            Assert.Equal(80000m, pnl.TotalPreviousYearIncome);
            Assert.Equal(40000m, pnl.TotalPreviousYearExpense);
            Assert.Equal(40000m, pnl.PreviousYearNetProfit);
            Assert.Equal(100000m, pnl.TotalIncome);
            Assert.Equal(35000m, pnl.TotalExpense);
            Assert.Equal(65000m, pnl.NetProfit);

            // Prior-only ledger 402 MUST still be included with Amount = 0 and PreviousYearAmount = 10,000!
            var priorOnlyLedger = pnl.Expenses.SelectMany(g => g.Children).Single(c => c.Id == 402);
            Assert.Equal(0m, priorOnlyLedger.Amount);
            Assert.Equal(10000m, priorOnlyLedger.PreviousYearAmount);
        }

        [Fact]
        public async Task GetProfitAndLoss_MidYearFromDate_SetsIsMidYearFromDateAndPriorPeriodTotals()
        {
            using var db = CreateDbContext(nameof(GetProfitAndLoss_MidYearFromDate_SetsIsMidYearFromDateAndPriorPeriodTotals));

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
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true }
            );
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "RV-Q1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 1),
                    BranchID = 1, Status = "Approved", TotalAmount = 15000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 15000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 15000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "RV-Q2", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 8, 1),
                    BranchID = 1, Status = "Approved", TotalAmount = 22000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 22000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 22000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetProfitAndLoss(
                fromDate: new DateTime(2026, 7, 1),
                toDate: new DateTime(2026, 9, 30),
                branchId: 1,
                includeComparativePriorFy: true,
                includeAuditMeta: true);

            var pnl = Assert.IsType<ProfitAndLossDto>(res.Value);
            Assert.True(pnl.IsMidYearFromDate);
            Assert.False(pnl.IsComparativePriorFy);
            Assert.Equal("30/06/2026", pnl.PreviousYearLabel);
            Assert.Equal(15000m, pnl.TotalPreviousYearIncome);
            Assert.Equal(22000m, pnl.TotalIncome);
        }

        [Fact]
        public async Task GetProfitAndLoss_IncludeAuditMeta_ReturnsPendingVouchersObLockAndIncomeExpenseOpeningDiagnostic()
        {
            using var db = CreateDbContext(nameof(GetProfitAndLoss_IncludeAuditMeta_ReturnsPendingVouchersObLockAndIncomeExpenseOpeningDiagnostic));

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
            db.AccountGroups.Add(new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" });
            db.Ledgers.Add(new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "चुकून आलेले व्याज", GroupID = 3, IsActive = true });
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1, LedgerID = 301, FinancialYearID = 1, OpeningBalance = 3500m, OpeningBalanceType = "Cr"
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 5, VoucherNo = "PV-PEND", VoucherType = "Payment", VoucherDate = new DateTime(2026, 5, 10),
                BranchID = 1, Status = "Pending", TotalAmount = 6200m
            });
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetProfitAndLoss(
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 6, 30),
                branchId: 1,
                financialYearId: 1,
                includeAuditMeta: true);

            var pnl = Assert.IsType<ProfitAndLossDto>(res.Value);
            Assert.True(pnl.IsOpeningBalanceLocked);
            Assert.Equal(1, pnl.PendingVouchersCount);
            Assert.Equal(6200m, pnl.PendingVouchersAmount);
            Assert.Single(pnl.IncomeExpenseOpeningLedgers);
            Assert.Equal(301, pnl.IncomeExpenseOpeningLedgers[0].LedgerID);
            Assert.Equal(3500m, pnl.IncomeExpenseOpeningNetDifference);
        }

        [Fact]
        public async Task GetProfitAndLoss_BranchFilterAndMarch31Boundary_IsolatesBranchAndResolvesCorrectFY()
        {
            using var db = CreateDbContext(nameof(GetProfitAndLoss_BranchFilterAndMarch31Boundary_IsolatesBranchAndResolvesCorrectFY));

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "उपशाखा" }
            );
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
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true }
            );
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "B1-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 10),
                    BranchID = 1, Status = "Approved", TotalAmount = 14000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 14000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 14000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "B2-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 5, 10),
                    BranchID = 2, Status = "Approved", TotalAmount = 26000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 26000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 26000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));

            // March 31 fromDate with June 30 toDate MUST resolve FY 2026-2027, and branchId=1 MUST exclude Branch 2!
            var res = await ctrl.GetProfitAndLoss(
                fromDate: new DateTime(2026, 3, 31),
                toDate: new DateTime(2026, 6, 30),
                branchId: 1,
                includeAuditMeta: true);

            var pnl = Assert.IsType<ProfitAndLossDto>(res.Value);
            Assert.Equal("2026-2027", pnl.FinancialYearCode);
            Assert.Equal(14000m, pnl.TotalIncome);
            Assert.Equal(14000m, pnl.NetProfit);
        }
    }
}
