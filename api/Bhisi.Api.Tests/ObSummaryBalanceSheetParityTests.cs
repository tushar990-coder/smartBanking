using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Encodings.Web;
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
    public class ObSummaryBalanceSheetParityTests
    {
        private static readonly JsonSerializerOptions JsonOpts = new()
        {
            PropertyNameCaseInsensitive = true,
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
        };

        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateAuthContext()
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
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

        private static OpeningBalanceReportsController CreateObController(AppDbContext db)
        {
            return new OpeningBalanceReportsController(db)
            {
                ControllerContext = CreateAuthContext()
            };
        }

        private static ReportsController CreateReportsController(AppDbContext db)
        {
            return new ReportsController(db, new MemoryCache(new MemoryCacheOptions()))
            {
                ControllerContext = CreateAuthContext()
            };
        }

        private static JsonElement ParseJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedChartOfAccounts(AppDbContext db)
        {
            db.FinancialYears.AddRange(
                new FinancialYear
                {
                    FinancialYearID = 1,
                    YearCode = "2026-27",
                    StartDate = new DateTime(2026, 4, 1),
                    EndDate = new DateTime(2027, 3, 31),
                    IsActive = true
                },
                new FinancialYear
                {
                    FinancialYearID = 2,
                    YearCode = "2027-28",
                    StartDate = new DateTime(2027, 4, 1),
                    EndDate = new DateTime(2028, 3, 31),
                    IsActive = false
                }
            );

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "रोकड व बँक", NatureOfGroup = "Assets", DisplayOrder = 1 },
                new AccountGroup { GroupID = 2, GroupCode = "L1", GroupName = "ठेवी व निधी", NatureOfGroup = "Liabilities", DisplayOrder = 2 },
                new AccountGroup { GroupID = 3, GroupCode = "L2", GroupName = "खर्च तरतूद", NatureOfGroup = "Liabilities", DisplayOrder = 3 },
                new AccountGroup { GroupID = 4, GroupCode = "I1", GroupName = "व्याज उत्पन्न", NatureOfGroup = "Income", DisplayOrder = 4 },
                new AccountGroup { GroupID = 5, GroupCode = "E1", GroupName = "प्रशासकीय खर्च", NatureOfGroup = "Expenses", DisplayOrder = 5 }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 10, LedgerCode = "10", LedgerName = "मुख्य रोकड", GroupID = 1, AccountType = "Cash" },
                new Ledger { LedgerID = 20, LedgerCode = "20", LedgerName = "मुदत ठेव खाते", GroupID = 2, AccountType = "Deposit" },
                new Ledger { LedgerID = 30, LedgerCode = "30", LedgerName = "राखीव निधी", GroupID = 2, AccountType = "General" },
                new Ledger { LedgerID = 141, LedgerCode = "141", LedgerName = "देणे सॉफ्टवेअर वार्षिक चार्जेस", GroupID = 3, AccountType = "General" },
                new Ledger { LedgerID = 400, LedgerCode = "400", LedgerName = "कर्ज व्याज उत्पन्न", GroupID = 4, AccountType = "Income" },
                new Ledger { LedgerID = 500, LedgerCode = "500", LedgerName = "पगार खर्च", GroupID = 5, AccountType = "Expense" }
            );
        }

        [Fact]
        public async Task ContraLedger_SummaryNetBalanceSheetTotals_MatchGetBalanceSheet100Percent()
        {
            using var db = CreateDbContext(nameof(ContraLedger_SummaryNetBalanceSheetTotals_MatchGetBalanceSheet100Percent));
            SeedChartOfAccounts(db);

            // Model Yadrav's Contra Liability scenario:
            // Cash (Asset) = 94,000 Dr; Software Charges Provision (Liability Group 3) = 6,000 Dr (Contra!);
            // FD (Liability) = 80,000 Cr; Reserve Fund (Liability) = 20,000 Cr.
            // Gross Trial Balance: Dr = 1,00,000 == Cr = 1,00,000.
            // Balance Sheet Net: Assets = 94,000, Liabilities = 1,00,000 - 6,000 = 94,000!
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 10, OpeningBalance = 94000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 141, OpeningBalance = 6000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 20, OpeningBalance = 80000m, OpeningBalanceType = "Cr", Remarks = "मुदत ठेव सुरुवातीची शिल्लक सिंक" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 30, OpeningBalance = 20000m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var obCtrl = CreateObController(db);
            var repCtrl = CreateReportsController(db);

            var summaryJson = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 1));
            var tb = summaryJson.GetProperty("trialBalanceCheck");

            Assert.Equal(100000m, tb.GetProperty("totalDebit").GetDecimal());
            Assert.Equal(100000m, tb.GetProperty("totalCredit").GetDecimal());
            Assert.True(tb.GetProperty("isBalanced").GetBoolean());
            Assert.Equal(1, tb.GetProperty("contraLedgerCount").GetInt32());
            Assert.Equal(6000m, tb.GetProperty("contraTotalAmount").GetDecimal());

            var bsRes = await repCtrl.GetBalanceSheet(fromDate: null, toDate: null, branchId: 1, openingOnly: true, financialYearId: 1);
            var bs = Assert.IsType<BalanceSheetDto>(bsRes.Value);

            Assert.Equal(94000m, bs.TotalAssets);
            Assert.Equal(94000m, bs.TotalLiabilities);
            Assert.Equal(bs.TotalAssets, tb.GetProperty("netBalanceSheetAssets").GetDecimal());
            Assert.Equal(bs.TotalLiabilities, tb.GetProperty("netBalanceSheetLiabilities").GetDecimal());

            // Verify Summary card 11 ("branch-ledger") no longer duplicates totalCredit in secondaryTotal
            var branchLedgerCard = summaryJson.GetProperty("modules")
                .EnumerateArray()
                .First(m => m.GetProperty("moduleKey").GetString() == "branch-ledger");
            Assert.Equal(100000m, branchLedgerCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(0m, branchLedgerCard.GetProperty("secondaryTotal").GetDecimal());
            Assert.Equal("-", branchLedgerCard.GetProperty("secondaryLabel").GetString());
            Assert.Equal(100000m, branchLedgerCard.GetProperty("glOpeningTotal").GetDecimal());
        }

        [Fact]
        public async Task MultiYearCaseA_And_CustomMidYearAsOf_SummaryAndBranchLedger_MatchBalanceSheet100Percent()
        {
            using var db = CreateDbContext(nameof(MultiYearCaseA_And_CustomMidYearAsOf_SummaryAndBranchLedger_MatchBalanceSheet100Percent));
            SeedChartOfAccounts(db);

            // Initial 31/03/2026 OB: Cash = 1,00,000 Dr, Reserve = 1,00,000 Cr
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 10, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 30, OpeningBalance = 100000m, OpeningBalanceType = "Cr" }
            );

            // Approved mid-year FY 2026-27 voucher on 15/05/2026:
            // Cash +30,000 Dr, Salary Expense +20,000 Dr, Loan Interest Income +50,000 Cr -> Net Profit = 30,000 Cr!
            var vApproved = new Voucher
            {
                VoucherID = 1,
                BranchID = 1,
                VoucherNo = "V-2026-001",
                VoucherDate = new DateTime(2026, 5, 15),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 50000m
            };
            // Pending voucher on 20/05/2026 must be ignored by all reports
            var vPending = new Voucher
            {
                VoucherID = 2,
                BranchID = 1,
                VoucherNo = "V-2026-002",
                VoucherDate = new DateTime(2026, 5, 20),
                VoucherType = "Journal",
                Status = "Pending",
                TotalAmount = 10000m
            };
            db.Vouchers.AddRange(vApproved, vPending);
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherDetailID = 1, VoucherID = 1, LedgerID = 10, DrCr = "Dr", Amount = 30000m },
                new VoucherDetail { VoucherDetailID = 2, VoucherID = 1, LedgerID = 500, DrCr = "Dr", Amount = 20000m },
                new VoucherDetail { VoucherDetailID = 3, VoucherID = 1, LedgerID = 400, DrCr = "Cr", Amount = 50000m },
                new VoucherDetail { VoucherDetailID = 4, VoucherID = 2, LedgerID = 10, DrCr = "Dr", Amount = 10000m },
                new VoucherDetail { VoucherDetailID = 5, VoucherID = 2, LedgerID = 400, DrCr = "Cr", Amount = 10000m }
            );
            await db.SaveChangesAsync();

            var obCtrl = CreateObController(db);
            var repCtrl = CreateReportsController(db);

            // Case 1: Mid-year custom As-Of 30/06/2026 (even when called with financialYearId = 2!)
            var midAsOf = new DateTime(2026, 6, 30);
            var sumMid = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 2, asOfDate: midAsOf));
            var blMid = ParseJson(await obCtrl.GetModuleReport("branch-ledger", branchId: 1, financialYearId: 2, asOfDate: midAsOf));
            var bsMidRes = await repCtrl.GetBalanceSheet(fromDate: null, toDate: midAsOf, branchId: 1, openingOnly: true, financialYearId: 2);
            var bsMid = Assert.IsType<BalanceSheetDto>(bsMidRes.Value);

            // Expected on 30/06/2026: Cash = 1,30,000 Dr; Reserve = 1,00,000 Cr + Net Profit = 30,000 Cr -> 1,30,000 == 1,30,000!
            Assert.Equal(130000m, bsMid.TotalAssets);
            Assert.Equal(130000m, bsMid.TotalLiabilities);
            Assert.Equal(bsMid.TotalAssets, sumMid.GetProperty("trialBalanceCheck").GetProperty("totalDebit").GetDecimal());
            Assert.Equal(bsMid.TotalLiabilities, sumMid.GetProperty("trialBalanceCheck").GetProperty("totalCredit").GetDecimal());
            Assert.Equal(bsMid.TotalAssets, blMid.GetProperty("totals").GetProperty("totalDebit").GetDecimal());
            Assert.Equal(bsMid.TotalLiabilities, blMid.GetProperty("totals").GetProperty("totalCredit").GetDecimal());

            // Case 2: Multi-Year FY 2027-28 (Case A before CarryForwardYearEnd, blank asOfDate)
            var sumFy2 = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 2, asOfDate: null));
            var blFy2 = ParseJson(await obCtrl.GetModuleReport("branch-ledger", branchId: 1, financialYearId: 2, asOfDate: null));
            var bsFy2Res = await repCtrl.GetBalanceSheet(fromDate: null, toDate: null, branchId: 1, openingOnly: true, financialYearId: 2);
            var bsFy2 = Assert.IsType<BalanceSheetDto>(bsFy2Res.Value);

            Assert.Equal(130000m, bsFy2.TotalAssets);
            Assert.Equal(130000m, bsFy2.TotalLiabilities);
            Assert.Equal(bsFy2.TotalAssets, sumFy2.GetProperty("trialBalanceCheck").GetProperty("totalDebit").GetDecimal());
            Assert.Equal(bsFy2.TotalLiabilities, sumFy2.GetProperty("trialBalanceCheck").GetProperty("totalCredit").GetDecimal());
            Assert.Equal(bsFy2.TotalAssets, blFy2.GetProperty("totals").GetProperty("totalDebit").GetDecimal());
            Assert.Equal(bsFy2.TotalLiabilities, blFy2.GetProperty("totals").GetProperty("totalCredit").GetDecimal());
        }

        [Fact]
        public async Task ExcludedIncomeExpenseOb_And_BranchLedger_ManualVsAutoSyncFilters_WorkAccurately()
        {
            using var db = CreateDbContext(nameof(ExcludedIncomeExpenseOb_And_BranchLedger_ManualVsAutoSyncFilters_WorkAccurately));
            SeedChartOfAccounts(db);

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 10, OpeningBalance = 95500m, OpeningBalanceType = "Dr", Remarks = null },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 141, OpeningBalance = 6000m, OpeningBalanceType = "Dr", Remarks = "Manual provision debit" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 3, BranchID = 1, FinancialYearID = 1, LedgerID = 20, OpeningBalance = 80000m, OpeningBalanceType = "Cr", Remarks = "मुदत ठेव सुरुवातीची शिल्लक सिंक (एकूण मुद्दल)" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 4, BranchID = 1, FinancialYearID = 1, LedgerID = 30, OpeningBalance = 20000m, OpeningBalanceType = "Cr", Remarks = "Auto-migrated legacy reserve" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 5, BranchID = 1, FinancialYearID = 1, LedgerID = 400, OpeningBalance = 1500m, OpeningBalanceType = "Cr", Remarks = "Accidental income OB" }
            );
            await db.SaveChangesAsync();

            var obCtrl = CreateObController(db);

            var sumJson = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 1));
            var tb = sumJson.GetProperty("trialBalanceCheck");
            Assert.Equal(1, tb.GetProperty("excludedIncomeExpenseCount").GetInt32());
            Assert.Equal(1500m, tb.GetProperty("excludedIncomeExpenseNetDifference").GetDecimal());
            Assert.Equal(1, tb.GetProperty("contraLedgerCount").GetInt32());
            Assert.Equal(6000m, tb.GetProperty("contraTotalAmount").GetDecimal());

            // AutoSync filter: only Ledger 20 (Ledger 30 has "Auto-migrated" which is protected as Manual!)
            var syncRep = ParseJson(await obCtrl.GetModuleReport("branch-ledger", branchId: 1, financialYearId: 1, status: "AutoSync"));
            var syncRows = syncRep.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(syncRows);
            Assert.Equal(20, syncRows[0].GetProperty("ledgerId").GetInt32());
            Assert.True(syncRows[0].GetProperty("isAutoSynced").GetBoolean());
            Assert.Equal("AutoSync", syncRows[0].GetProperty("entrySource").GetString());

            // Manual filter: Ledgers 10, 141, 30, 400 (4 rows)
            var manualRep = ParseJson(await obCtrl.GetModuleReport("branch-ledger", branchId: 1, financialYearId: 1, status: "Manual"));
            Assert.Equal(4, manualRep.GetProperty("rows").GetArrayLength());

            // Contra filter: Ledger 141 (Contra Liability) + Ledger 400 (Excluded Income OB) = 2 rows
            var contraRep = ParseJson(await obCtrl.GetModuleReport("branch-ledger", branchId: 1, financialYearId: 1, status: "Contra"));
            var contraRows = contraRep.GetProperty("rows").EnumerateArray().ToList();
            Assert.Equal(2, contraRows.Count);
            Assert.Contains(contraRows, r => r.GetProperty("ledgerId").GetInt32() == 141 && r.GetProperty("isContra").GetBoolean());
            Assert.Contains(contraRows, r => r.GetProperty("ledgerId").GetInt32() == 400 && r.GetProperty("isExcludedIncomeExpense").GetBoolean());
        }
    }
}
