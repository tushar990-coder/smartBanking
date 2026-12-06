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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class ObCustomerModuleParityTests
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

        private static CustomerOpeningBalancesController CreateCustObController(AppDbContext db)
            => new CustomerOpeningBalancesController(db) { ControllerContext = CreateHoControllerContext() };

        private static JsonElement ParseJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedBaseMasters(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "गोटखिंडी शाखा", BranchType = "Branch", IsActive = true }
            );

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 10, GroupName = "ठेवी", NatureOfGroup = "Liabilities", ParentGroupID = null },
                new AccountGroup { GroupID = 11, GroupName = "बचत ठेवी", NatureOfGroup = "Liabilities", ParentGroupID = 10 },
                new AccountGroup { GroupID = 12, GroupName = "मुदती ठेवी", NatureOfGroup = "Liabilities", ParentGroupID = 10 },
                new AccountGroup { GroupID = 13, GroupName = "आवर्ती ठेवी", NatureOfGroup = "Liabilities", ParentGroupID = 10 },
                new AccountGroup { GroupID = 14, GroupName = "इतर ठेवी", NatureOfGroup = "Liabilities", ParentGroupID = 10 },
                new AccountGroup { GroupID = 19, GroupName = "सभासद लाभांश", NatureOfGroup = "Liabilities", ParentGroupID = null },
                new AccountGroup { GroupID = 52, GroupName = "इतर येणे", NatureOfGroup = "Assets", ParentGroupID = null },
                new AccountGroup { GroupID = 56, GroupName = "इतर येणे", NatureOfGroup = "Assets", ParentGroupID = 52 }
            );

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "राजेंद्र", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF002", FirstName = "सुनीता", LastName = "जाधव", Status = "Active" },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF003", FirstName = "महेश", LastName = "शिंदे", Status = "Active" },
                new Customer { CustomerID = 4, BranchID = 2, CIFNo = "CIF004", FirstName = "अमोल", LastName = "माने", Status = "Active" }
            );
        }

        [Fact]
        public async Task CustomerOb_ExcludesSavingFdRdAutoSyncedRows_AndSeparatesCrDepositsFromDrAdvances_BambavadePattern()
        {
            using var db = CreateDbContext(nameof(CustomerOb_ExcludesSavingFdRdAutoSyncedRows_AndSeparatesCrDepositsFromDrAdvances_BambavadePattern));
            SeedBaseMasters(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 46, LedgerName = "सेव्हिंग ठेव", GroupID = 11, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 48, LedgerName = "मुदत बंद ठेव", GroupID = 12, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 49, LedgerName = "रिकरींग ठेव", GroupID = 13, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 70, LedgerName = "चालु ठेव", GroupID = 14, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 250, LedgerName = "येणे संगणक एडव्हान्स", GroupID = 56, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 254, LedgerName = "येणे नोकर पगार एडव्हान्स", GroupID = 56, AccountType = "Personal Account", IsActive = true }
            );

            // Auto-mirrored rows from Saving/FD/RD + 4 standalone CustomerOpeningBalance rows (exact bambavadeurban pattern!)
            db.CustomerOpeningBalances.AddRange(
                new CustomerOpeningBalance { CustomerID = 1, BranchID = 1, LedgerID = 46, Amount = 677033m, BalanceType = "Cr", SourceModule = "Saving" },
                new CustomerOpeningBalance { CustomerID = 1, BranchID = 1, LedgerID = 48, Amount = 13990977m, BalanceType = "Cr", SourceModule = "FD" },
                new CustomerOpeningBalance { CustomerID = 1, BranchID = 1, LedgerID = 49, Amount = 773640m, BalanceType = "Cr", SourceModule = "RD" },
                new CustomerOpeningBalance { CustomerID = 1, BranchID = 1, LedgerID = 70, Amount = 306250m, BalanceType = "Cr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerID = 2, BranchID = 1, LedgerID = 250, Amount = 15000m, BalanceType = "Dr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerID = 3, BranchID = 1, LedgerID = 250, Amount = 10000m, BalanceType = "Dr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerID = 3, BranchID = 1, LedgerID = 254, Amount = 133810m, BalanceType = "Dr", SourceModule = "CustomerOpeningBalance" }
            );

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 46, OpeningBalance = 677033m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 48, OpeningBalance = 13990977m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 49, OpeningBalance = 773640m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 70, OpeningBalance = 306250m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 250, OpeningBalance = 25000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 254, OpeningBalance = 133810m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);
            var summaryJson = ParseJson(await ctrl.GetSummary());
            var custCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "customer");

            // Only 4 standalone records; Primary Cr = 3,06,250 (NOT Dr+Cr 4,65,060 or 1,59,06,710!); Secondary Dr = 1,58,810!
            Assert.Equal(4, custCard.GetProperty("accountCount").GetInt32());
            Assert.Equal("Cr", custCard.GetProperty("balanceSide").GetString());
            Assert.Equal(306250m, custCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(306250m, custCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.True(custCard.GetProperty("isMatched").GetBoolean());
            Assert.Equal(158810m, custCard.GetProperty("secondaryTotal").GetDecimal());
            Assert.Equal(158810m, custCard.GetProperty("interestGlTotal").GetDecimal());
            Assert.True(custCard.GetProperty("isInterestMatched").GetBoolean());

            // Default module view shows 4 standalone rows; INCLUDE_SYNCED shows all 7 rows
            var defaultMod = ParseJson(await ctrl.GetModuleReport("customer"));
            Assert.Equal(4, defaultMod.GetProperty("totals").GetProperty("count").GetInt32());
            Assert.Equal(0, defaultMod.GetProperty("totals").GetProperty("unmatchedLedgerCount").GetInt32());
            Assert.Equal(3, defaultMod.GetProperty("totals").GetProperty("ledgerBreakdown").GetArrayLength());

            var allSourcesMod = ParseJson(await ctrl.GetModuleReport("customer", status: "INCLUDE_SYNCED"));
            Assert.Equal(7, allSourcesMod.GetProperty("totals").GetProperty("count").GetInt32());
        }

        [Fact]
        public async Task CustomerOb_DetectsOppositeSignGlDiscrepancy_SahyadriKarmachari40000Pattern()
        {
            using var db = CreateDbContext(nameof(CustomerOb_DetectsOppositeSignGlDiscrepancy_SahyadriKarmachari40000Pattern));
            SeedBaseMasters(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 68, LedgerName = "सभासद वर्गणी ठेव", GroupID = 14, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 69, LedgerName = "शेअर्स एवजी ठेव", GroupID = 14, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 82, LedgerName = "देणे वर्गणी ठेवीवरील व्याज", GroupID = 19, AccountType = "Personal Account", IsActive = true }
            );

            // Ledger 69 wrongly entered as Dr 20,000 in CustomerOpeningBalances while GL is Cr 20,000!
            db.CustomerOpeningBalances.AddRange(
                new CustomerOpeningBalance { CustomerID = 1, BranchID = 1, LedgerID = 68, Amount = 672300m, BalanceType = "Cr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerID = 2, BranchID = 1, LedgerID = 82, Amount = 47968m, BalanceType = "Cr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerID = 3, BranchID = 1, LedgerID = 69, Amount = 20000m, BalanceType = "Dr", SourceModule = "CustomerOpeningBalance" }
            );

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 68, OpeningBalance = 672300m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 82, OpeningBalance = 47968m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 69, OpeningBalance = 20000m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);
            var summaryJson = ParseJson(await ctrl.GetSummary());
            var custCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "customer");

            Assert.False(custCard.GetProperty("isMatched").GetBoolean());
            Assert.Equal(-40000m, custCard.GetProperty("difference").GetDecimal());

            var mismatchMod = ParseJson(await ctrl.GetModuleReport("customer", status: "MISMATCH"));
            Assert.Equal(1, mismatchMod.GetProperty("totals").GetProperty("count").GetInt32());
            Assert.Equal(69, mismatchMod.GetProperty("rows")[0].GetProperty("ledgerId").GetInt32());
        }

        [Fact]
        public async Task CustomerOb_PreventsOppositeErrorsAcrossTwoLedgersFromCancellingToZero()
        {
            using var db = CreateDbContext(nameof(CustomerOb_PreventsOppositeErrorsAcrossTwoLedgersFromCancellingToZero));
            SeedBaseMasters(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 70, LedgerName = "चालु ठेव", GroupID = 14, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 250, LedgerName = "येणे पगार एडव्हान्स", GroupID = 56, AccountType = "Personal Account", IsActive = true }
            );

            // Ledger 70: Sub = 1,10,000 Cr vs GL = 1,00,000 Cr (+10,000 Cr excess)
            // Ledger 250: Sub = 60,000 Dr vs GL = 50,000 Dr (+10,000 Dr excess)
            // Combined (Cr - Dr) = 50,000 Cr in BOTH Sub and GL, yet BOTH ledgers are off by 10,000!
            db.CustomerOpeningBalances.AddRange(
                new CustomerOpeningBalance { CustomerID = 1, BranchID = 1, LedgerID = 70, Amount = 110000m, BalanceType = "Cr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerID = 2, BranchID = 1, LedgerID = 250, Amount = 60000m, BalanceType = "Dr", SourceModule = "CustomerOpeningBalance" }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 70, OpeningBalance = 100000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 250, OpeningBalance = 50000m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);
            var summaryJson = ParseJson(await ctrl.GetSummary());
            var custCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "customer");

            Assert.False(custCard.GetProperty("isMatched").GetBoolean());
            Assert.False(custCard.GetProperty("isInterestMatched").GetBoolean());

            var modJson = ParseJson(await ctrl.GetModuleReport("customer"));
            Assert.Equal(2, modJson.GetProperty("totals").GetProperty("unmatchedLedgerCount").GetInt32());
            Assert.Equal(20000m, modJson.GetProperty("totals").GetProperty("customerGlDiff").GetDecimal());
        }

        [Fact]
        public async Task CustomerOpeningBalancesController_PutChangingLedger_ReSyncsBothOldAndNewLedgers_AndStampsBranch()
        {
            using var db = CreateDbContext(nameof(CustomerOpeningBalancesController_PutChangingLedger_ReSyncsBothOldAndNewLedgers_AndStampsBranch));
            SeedBaseMasters(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 68, LedgerName = "सभासद वर्गणी ठेव", GroupID = 14, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 69, LedgerName = "शेअर्स एवजी ठेव", GroupID = 14, AccountType = "Personal Account", IsActive = true }
            );
            await db.SaveChangesAsync();

            var custCtrl = CreateCustObController(db);

            // 1. POST for Customer 4 (belongs to Branch 2) without explicit BranchID -> stamps BranchID = 2 and syncs Ledger 69
            var postRes = await custCtrl.PostCustomerOpeningBalance(new CustomerOpeningBalance
            {
                CustomerID = 4,
                LedgerID = 69,
                Amount = 5000m,
                BalanceType = "Cr"
            });
            var created = Assert.IsType<CreatedAtActionResult>(postRes.Result);
            var savedRow = Assert.IsType<CustomerOpeningBalance>(created.Value);
            Assert.Equal(2, savedRow.BranchID);

            var oldGlBefore = await db.BranchLedgerOpeningBalances.AsNoTracking()
                .FirstOrDefaultAsync(b => b.BranchID == 2 && b.LedgerID == 69);
            Assert.NotNull(oldGlBefore);
            Assert.Equal(5000m, oldGlBefore!.OpeningBalance);

            // 2. PUT changing LedgerID from 69 -> 68 -> must zero out Ledger 69 GL and set Ledger 68 GL = 5000 Cr!
            var putRes = await custCtrl.PutCustomerOpeningBalance(savedRow.CustomerOpeningBalanceID, new CustomerOpeningBalance
            {
                CustomerOpeningBalanceID = savedRow.CustomerOpeningBalanceID,
                CustomerID = 4,
                LedgerID = 68,
                Amount = 5000m,
                BalanceType = "Cr"
            });
            Assert.IsType<NoContentResult>(putRes);

            var oldGlAfter = await db.BranchLedgerOpeningBalances.AsNoTracking()
                .FirstOrDefaultAsync(b => b.BranchID == 2 && b.LedgerID == 69);
            Assert.True(oldGlAfter == null || oldGlAfter.OpeningBalance == 0m);

            var newGlAfter = await db.BranchLedgerOpeningBalances.AsNoTracking()
                .FirstOrDefaultAsync(b => b.BranchID == 2 && b.LedgerID == 68);
            Assert.NotNull(newGlAfter);
            Assert.Equal(5000m, newGlAfter!.OpeningBalance);
            Assert.Equal("Cr", newGlAfter.OpeningBalanceType);

            // 3. Even if Customer 4's BranchID is later changed to 1, Branch 2 OB report still retains the Branch 2 record!
            var cust4 = await db.Customers.FindAsync(4);
            cust4!.BranchID = 1;
            await db.SaveChangesAsync();

            var obCtrl = CreateObController(db);
            var br2Mod = ParseJson(await obCtrl.GetModuleReport("customer", branchId: 2));
            Assert.Equal(1, br2Mod.GetProperty("totals").GetProperty("count").GetInt32());
            Assert.Equal(0m, br2Mod.GetProperty("totals").GetProperty("customerGlDiff").GetDecimal());
        }
    }
}
