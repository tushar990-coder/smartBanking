using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Encodings.Web;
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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class ObCashAndBankModuleParityTests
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

        private static ControllerContext CreateHoControllerContext()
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
            => new OpeningBalanceReportsController(db) { ControllerContext = CreateHoControllerContext() };

        private static JsonElement ParseJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedChartOfAccounts(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 10, GroupName = "ठेवी", NatureOfGroup = "Liabilities", ParentGroupID = null },
                new AccountGroup { GroupID = 11, GroupName = "बचत ठेवी", NatureOfGroup = "Liabilities", ParentGroupID = 10 },
                new AccountGroup { GroupID = 15, GroupName = "बँक कर्जे", NatureOfGroup = "Liabilities", ParentGroupID = null },
                new AccountGroup { GroupID = 16, GroupName = "जिल्हा मध्यवर्ती बँक कर्जे", NatureOfGroup = "Liabilities", ParentGroupID = 15 },
                new AccountGroup { GroupID = 31, GroupName = "हातावरील रोख शिल्लक", NatureOfGroup = "Assets", ParentGroupID = null },
                new AccountGroup { GroupID = 32, GroupName = "बँकेतील शिल्लक", NatureOfGroup = "Assets", ParentGroupID = null },
                new AccountGroup { GroupID = 33, GroupName = "करंट खाते", NatureOfGroup = "Assets", ParentGroupID = 32 },
                new AccountGroup { GroupID = 34, GroupName = "बचत खाते", NatureOfGroup = "Assets", ParentGroupID = 32 },
                new AccountGroup { GroupID = 35, GroupName = "गुंतवणूक", NatureOfGroup = "Assets", ParentGroupID = null },
                new AccountGroup { GroupID = 36, GroupName = "जिल्हा मध्यवर्ती शेअर्स", NatureOfGroup = "Assets", ParentGroupID = 35 },
                new AccountGroup { GroupID = 39, GroupName = "बँक रिझर्व फंड", NatureOfGroup = "Assets", ParentGroupID = 35 },
                new AccountGroup { GroupID = 52, GroupName = "इतर येणे", NatureOfGroup = "Assets", ParentGroupID = null },
                new AccountGroup { GroupID = 56, GroupName = "इतर येणे", NatureOfGroup = "Assets", ParentGroupID = 52 },
                new AccountGroup { GroupID = 70, GroupName = "इतर खर्च", NatureOfGroup = "Expenses", ParentGroupID = null }
            );
        }

        [Fact]
        public async Task BankOb_CapturesGlLedgersInGroup33AndGroup34_WhileExcludingInvestmentSchemesAndCustomerDeposits()
        {
            using var db = CreateDbContext(nameof(BankOb_CapturesGlLedgersInGroup33AndGroup34_WhileExcludingInvestmentSchemesAndCustomerDeposits));
            SeedChartOfAccounts(db);

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                DefaultCashLedgerID = 158,
                IsActive = true
            });

            // Reproduces ritemployee + maharshiyadrav + kavathesarvidyasagar live patterns
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 158, LedgerName = "हाता. रोख शिल्लक मेन शाखा", GroupID = 31, AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 169, LedgerName = "जिल्हा मध्यवर्ती बचत खाते", GroupID = 34, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 170, LedgerName = "बँक ऑफ इंडिया", GroupID = 33, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 171, LedgerName = "सांगली जि. म. सह बँक 51", GroupID = 33, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 172, LedgerName = "राजाराम बापू बँक खाते 12", GroupID = 33, AccountType = "GL", IsActive = true }, // Mapped to InvestmentScheme!
                new Ledger { LedgerID = 173, LedgerName = "राजाराम बापू खाते 25", GroupID = 33, AccountType = "GL", IsActive = true },     // Mapped to InvestmentScheme!
                new Ledger { LedgerID = 190, LedgerName = "जिल्हा मध्यवर्ती बँक शेअर्स", GroupID = 36, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 193, LedgerName = "के डी सी सी बँक रिजर्व फंड", GroupID = 39, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 260, LedgerName = "बँक टी डी एस", GroupID = 56, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 41, LedgerName = "सभासद बचत ठेवी", GroupID = 11, AccountType = "GL", IsActive = true }
            );

            db.InvestmentSchemes.AddRange(
                new InvestmentScheme { SchemeID = 1, SchemeName = "1 वर्ष मुदत ठेव", InvestmentAssetLedgerID = 172, InterestReceivableLedgerID = 248 },
                new InvestmentScheme { SchemeID = 2, SchemeName = "1 वर्ष मुदत ठेव clg", InvestmentAssetLedgerID = 173, InterestReceivableLedgerID = 248 }
            );

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 158, OpeningBalance = 10000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 169, OpeningBalance = 460000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 170, OpeningBalance = 144681m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 171, OpeningBalance = 115913.79m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 172, OpeningBalance = 2214214m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 173, OpeningBalance = 2663531m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 190, OpeningBalance = 20000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 193, OpeningBalance = 233000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 260, OpeningBalance = 1048m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 41, OpeningBalance = 500000m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);
            var summaryJson = ParseJson(await ctrl.GetSummary());
            var bankCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "bank");

            // Expected Bank = 169 (4,60,000) + 170 (1,44,681) + 171 (1,15,913.79) = 7,20,594.79 Dr (3 accounts; 172 & 173 excluded!)
            Assert.Equal(3, bankCard.GetProperty("accountCount").GetInt32());
            Assert.Equal("Dr", bankCard.GetProperty("balanceSide").GetString());
            Assert.Equal(720594.79m, bankCard.GetProperty("principalTotal").GetDecimal());

            var bankModJson = ParseJson(await ctrl.GetModuleReport("bank"));
            Assert.Equal(3, bankModJson.GetProperty("totals").GetProperty("count").GetInt32());
            Assert.Equal(720594.79m, bankModJson.GetProperty("totals").GetProperty("netBalance").GetDecimal());
            var returnedIds = bankModJson.GetProperty("rows").EnumerateArray().Select(r => r.GetProperty("ledgerId").GetInt32()).OrderBy(x => x).ToList();
            Assert.Equal(new[] { 169, 170, 171 }, returnedIds);
        }

        [Fact]
        public async Task CashOb_IntegratesDefaultCashLedger_Cashier_MainVault_AndGroup31_WhileExcludingShortage()
        {
            using var db = CreateDbContext(nameof(CashOb_IntegratesDefaultCashLedger_Cashier_MainVault_AndGroup31_WhileExcludingShortage));
            SeedChartOfAccounts(db);

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", DefaultCashLedgerID = 158, IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "गोटखिंडी शाखा", BranchType = "Branch", DefaultCashLedgerID = 161, IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 158, LedgerName = "हाता. रोख शिल्लक मेन शाखा", GroupID = 31, AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 161, LedgerName = "गोटखिंडी शिल्लक खाते", GroupID = 31, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 305, LedgerName = "काउंटर १ खाते", GroupID = 31, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 306, LedgerName = "मुख्य तिजोरी खाते", GroupID = 31, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 307, LedgerName = "रोख तफावत खर्च खाते", GroupID = 70, AccountType = "GL", IsActive = true }
            );

            db.Cashiers.Add(new Cashier { Id = 1, BranchId = 1, CashierName = "रोखपाल १", CounterNumber = "काउंटर १", CashLedgerId = 305, IsActive = true });
            db.CashManagementSettings.Add(new CashManagementSetting
            {
                Id = 1,
                BranchId = 1,
                MainVaultLedgerId = 306,
                CashShortageLedgerId = 307
            });

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 158, OpeningBalance = 60350m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 2, FinancialYearID = 1, LedgerID = 161, OpeningBalance = 25000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 305, OpeningBalance = 10000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 306, OpeningBalance = 50000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 307, OpeningBalance = 500m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);
            var summaryJson = ParseJson(await ctrl.GetSummary());
            var cashCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "cash");

            // 60350 + 25000 + 10000 + 50000 = 145350 Dr (307 shortage excluded!)
            Assert.Equal(4, cashCard.GetProperty("accountCount").GetInt32());
            Assert.Equal("Dr", cashCard.GetProperty("balanceSide").GetString());
            Assert.Equal(145350m, cashCard.GetProperty("principalTotal").GetDecimal());

            var cashModJson = ParseJson(await ctrl.GetModuleReport("cash"));
            Assert.Equal(4, cashModJson.GetProperty("totals").GetProperty("count").GetInt32());
            Assert.Equal(145350m, cashModJson.GetProperty("totals").GetProperty("netBalance").GetDecimal());
        }

        [Fact]
        public async Task BankOb_SummaryAndModule_DisplayDynamicCrSide_ForNetOverdraft_AndExcludeNormalTermBorrowings()
        {
            using var db = CreateDbContext(nameof(BankOb_SummaryAndModule_DisplayDynamicCrSide_ForNetOverdraft_AndExcludeNormalTermBorrowings));
            SeedChartOfAccounts(db);

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 168, LedgerName = "जिल्हा बँक चालू खाते", GroupID = 33, AccountType = "Bank Account", IsActive = true },
                new Ledger { LedgerID = 210, LedgerName = "जिल्हा बँक कॅश क्रेडिट खाते", GroupID = 16, AccountType = "CC Account", IsActive = true },
                new Ledger { LedgerID = 211, LedgerName = "जिल्हा बँक मध्यम मुदत कर्ज", GroupID = 16, AccountType = "GL", IsActive = true } // Term Loan -> NOT Bank OB!
            );

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 168, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 210, OpeningBalance = 450000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 211, OpeningBalance = 1000000m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);
            var summaryJson = ParseJson(await ctrl.GetSummary());
            var bankCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "bank");

            // Net = 1,00,000 Dr - 4,50,000 Cr = -3,50,000 -> 3,50,000 Cr! Secondary shows 1,00,000 Dr!
            Assert.Equal(2, bankCard.GetProperty("accountCount").GetInt32());
            Assert.Equal("Cr", bankCard.GetProperty("balanceSide").GetString());
            Assert.Equal(350000m, bankCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(100000m, bankCard.GetProperty("secondaryTotal").GetDecimal());

            var bankModJson = ParseJson(await ctrl.GetModuleReport("bank"));
            Assert.Equal("Cr", bankModJson.GetProperty("totals").GetProperty("netBalanceType").GetString());
            Assert.Equal(350000m, bankModJson.GetProperty("totals").GetProperty("netBalance").GetDecimal());
            Assert.Equal(100000m, bankModJson.GetProperty("totals").GetProperty("totalDebit").GetDecimal());
            Assert.Equal(450000m, bankModJson.GetProperty("totals").GetProperty("totalCredit").GetDecimal());
        }

        [Fact]
        public async Task AsOfMode_SummaryEqualsCashAndBankModules_ExcludesPendingVouchers_AndKeepsInactiveHistoricalLedger()
        {
            using var db = CreateDbContext(nameof(AsOfMode_SummaryEqualsCashAndBankModules_ExcludesPendingVouchers_AndKeepsInactiveHistoricalLedger));
            SeedChartOfAccounts(db);

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", DefaultCashLedgerID = 158, IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "गोटखिंडी शाखा", BranchType = "Branch", DefaultCashLedgerID = 161, IsActive = true }
            );

            // Note: Ledger 172 was closed later in August (IsActive = false), yet had OB on 31/03!
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 158, LedgerName = "हाता. रोख शिल्लक मेन शाखा", GroupID = 31, AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 161, LedgerName = "हात शिल्लक गोटखिंडी शाखा", GroupID = 31, AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 172, LedgerName = "अपना बँक करंट", GroupID = 33, AccountType = "GL", IsActive = false }
            );

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 158, OpeningBalance = 60000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 2, FinancialYearID = 1, LedgerID = 161, OpeningBalance = 25000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 172, OpeningBalance = 77637.80m, OpeningBalanceType = "Dr" }
            );

            // Approved voucher on 10/05/2026: Cash 158 Cr 20,000 -> Bank 172 Dr 20,000
            var vApproved = new Voucher
            {
                VoucherID = 1,
                BranchID = 1,
                VoucherNo = "CON-001",
                VoucherDate = new DateTime(2026, 5, 10),
                VoucherType = "Contra",
                Status = "Approved",
                TotalAmount = 20000m
            };
            // Pending voucher on 12/05/2026: Bank 172 Cr 5,000 -> Cash 158 Dr 5,000 (MUST BE IGNORED!)
            var vPending = new Voucher
            {
                VoucherID = 2,
                BranchID = 1,
                VoucherNo = "CON-002",
                VoucherDate = new DateTime(2026, 5, 12),
                VoucherType = "Contra",
                Status = "Pending",
                TotalAmount = 5000m
            };
            db.Vouchers.AddRange(vApproved, vPending);
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherDetailID = 1, VoucherID = 1, LedgerID = 172, DrCr = "Dr", Amount = 20000m },
                new VoucherDetail { VoucherDetailID = 2, VoucherID = 1, LedgerID = 158, DrCr = "Cr", Amount = 20000m },
                new VoucherDetail { VoucherDetailID = 3, VoucherID = 2, LedgerID = 158, DrCr = "Dr", Amount = 5000m },
                new VoucherDetail { VoucherDetailID = 4, VoucherID = 2, LedgerID = 172, DrCr = "Cr", Amount = 5000m }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);

            // 1. Historical 31/03 mode keeps inactive Ledger 172 (77,637.80 Dr)
            var histBankJson = ParseJson(await ctrl.GetModuleReport("bank"));
            Assert.Equal(77637.80m, histBankJson.GetProperty("totals").GetProperty("netBalance").GetDecimal());

            // 2. As-Of 15/05/2026: Cash = (60,000 - 20,000) + 25,000 = 65,000 Dr; Bank = 77,637.80 + 20,000 = 97,637.80 Dr
            DateTime asOf = new DateTime(2026, 5, 15);
            var asOfSummary = ParseJson(await ctrl.GetSummary(asOfDate: asOf));
            var sumCashCard = asOfSummary.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "cash");
            var sumBankCard = asOfSummary.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "bank");

            var asOfCashMod = ParseJson(await ctrl.GetModuleReport("cash", asOfDate: asOf));
            var asOfBankMod = ParseJson(await ctrl.GetModuleReport("bank", asOfDate: asOf));

            Assert.Equal(65000m, sumCashCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(65000m, asOfCashMod.GetProperty("totals").GetProperty("netBalance").GetDecimal());

            Assert.Equal(97637.80m, sumBankCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(97637.80m, asOfBankMod.GetProperty("totals").GetProperty("netBalance").GetDecimal());

            // Dedicated cash branch names resolved even when All Branches is queried in As-Of mode
            var cashRows = asOfCashMod.GetProperty("rows").EnumerateArray().ToList();
            Assert.Equal("मुख्य शाखा", cashRows.First(r => r.GetProperty("ledgerId").GetInt32() == 158).GetProperty("branchName").GetString());
            Assert.Equal("गोटखिंडी शाखा", cashRows.First(r => r.GetProperty("ledgerId").GetInt32() == 161).GetProperty("branchName").GetString());
        }
    }
}
