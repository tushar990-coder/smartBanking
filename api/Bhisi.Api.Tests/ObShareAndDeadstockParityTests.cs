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
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class ObShareAndDeadstockParityTests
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

        private static ShareAccountsController CreateShareController(AppDbContext db)
            => new ShareAccountsController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = CreateHoControllerContext() };

        private static JsonElement ParseJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedBaseEnvironment(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF0001", FirstName = "दत्तात्रय", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF0002", FirstName = "सीमा", LastName = "कुलकर्णी", Status = "Active" }
            );
        }

        [Fact]
        public async Task Deadstock_CapturesSoftwareAndElectricFixedAssetLedgers_ExcludesAdvancesAndInvestments_AndReturnsEmptyRegisterBreakdown()
        {
            using var db = CreateDbContext(nameof(Deadstock_CapturesSoftwareAndElectricFixedAssetLedgers_ExcludesAdvancesAndInvestments_AndReturnsEmptyRegisterBreakdown));
            SeedBaseEnvironment(db);

            // Groups mirroring Yadrav & Sahyadri Karmachari + Padvalwadi/Bambavade non-deadstock asset traps
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 49, GroupCode = "FA1", GroupName = "डेडस्टॉक", NatureOfGroup = "Assets", DisplayOrder = 1 },
                new AccountGroup { GroupID = 50, GroupCode = "FA2", GroupName = "संगणक", NatureOfGroup = "Assets", DisplayOrder = 2 },
                new AccountGroup { GroupID = 51, GroupCode = "FA3", GroupName = "अन्य  मालमत्ता", NatureOfGroup = "Assets", DisplayOrder = 3 },
                new AccountGroup { GroupID = 41, GroupCode = "INV", GroupName = "अन्य गुंतवणूक", NatureOfGroup = "Assets", DisplayOrder = 4 },
                new AccountGroup { GroupID = 56, GroupCode = "ADV", GroupName = "इतर येणे", NatureOfGroup = "Assets", DisplayOrder = 5 },
                new AccountGroup { GroupID = 10, GroupCode = "L1", GroupName = "इमारत निधी", NatureOfGroup = "Liabilities", DisplayOrder = 6 }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 238, LedgerCode = "238", LedgerName = "फर्निचर व फिकचर", GroupID = 49, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 239, LedgerCode = "239", LedgerName = "डेडस्टॉक", GroupID = 49, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 240, LedgerCode = "240", LedgerName = "संगणक व प्रिंटर", GroupID = 50, AccountType = "GL", IsActive = true },
                // Yadrav ₹40,000 Software Purchase under Group 50 ('संगणक')
                new Ledger { LedgerID = 241, LedgerCode = "241", LedgerName = "सॉफ्टवेअर खरेदी", GroupID = 50, AccountType = "GL", IsActive = true },
                // Sahyadri Karmachari ₹7,000 Electric Fitting under Group 51 ('अन्य  मालमत्ता')
                new Ledger { LedgerID = 243, LedgerCode = "243", LedgerName = "इलेक्ट्रिक फिटिंग", GroupID = 51, AccountType = "GL", IsActive = true },
                // Non-deadstock traps that MUST be excluded:
                new Ledger { LedgerID = 211, LedgerCode = "211", LedgerName = "लॉकर डिपॉजिट", GroupID = 41, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 214, LedgerCode = "214", LedgerName = "इमारत निधी गुंतवणूक", GroupID = 41, AccountType = "GL", IsActive = true },
                new Ledger { LedgerID = 250, LedgerCode = "250", LedgerName = "येणे संगणक एडव्हान्स", GroupID = 56, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 6, LedgerCode = "6", LedgerName = "इमारत निधी", GroupID = 10, AccountType = "GL", IsActive = true }
            );

            // Empty Assets register (0 items), while GL holds 11,745 + 24,485 + 56,425 + 40,000 + 7,000 = ₹1,39,655.00 Dr!
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 238, OpeningBalance = 11745m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 239, OpeningBalance = 24485m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 3, BranchID = 1, FinancialYearID = 1, LedgerID = 240, OpeningBalance = 56425m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 4, BranchID = 1, FinancialYearID = 1, LedgerID = 241, OpeningBalance = 40000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 5, BranchID = 1, FinancialYearID = 1, LedgerID = 243, OpeningBalance = 7000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 6, BranchID = 1, FinancialYearID = 1, LedgerID = 211, OpeningBalance = 5000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 7, BranchID = 1, FinancialYearID = 1, LedgerID = 214, OpeningBalance = 1029664m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 8, BranchID = 1, FinancialYearID = 1, LedgerID = 250, OpeningBalance = 25000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 9, BranchID = 1, FinancialYearID = 1, LedgerID = 6, OpeningBalance = 4878368.50m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);

            // 1. Summary MUST detect ₹1,39,655.00 Dr on Deadstock GL and flag -₹1,39,655.00 mismatch (never falsely ✓ ₹0.00!)
            var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var dsCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "deadstock");
            Assert.Equal(0, dsCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(0m, dsCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(139655m, dsCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(-139655m, dsCard.GetProperty("difference").GetDecimal());
            Assert.False(dsCard.GetProperty("isMatched").GetBoolean());

            // 2. Module report MUST return all 5 Deadstock GL ledgers in glLedgerBreakdown so operator knows exactly what to register!
            var modJson = ParseJson(await ctrl.GetModuleReport("deadstock", branchId: 1, financialYearId: 1));
            var totals = modJson.GetProperty("totals");
            Assert.Equal(139655m, totals.GetProperty("deadstockGl").GetDecimal());
            Assert.Equal(-139655m, totals.GetProperty("deadstockDiff").GetDecimal());
            var breakdown = totals.GetProperty("glLedgerBreakdown").EnumerateArray().ToList();
            Assert.Equal(5, breakdown.Count);
            Assert.Contains(breakdown, b => b.GetProperty("ledgerId").GetInt32() == 241 && b.GetProperty("amount").GetDecimal() == 40000m);
            Assert.Contains(breakdown, b => b.GetProperty("ledgerId").GetInt32() == 243 && b.GetProperty("amount").GetDecimal() == 7000m);
        }

        [Fact]
        public async Task Deadstock_AutoBackfillsNullOpeningBookValueBeforePostCutoffDepreciation_AndPopulatesDisposalExitDate()
        {
            using var db = CreateDbContext(nameof(Deadstock_AutoBackfillsNullOpeningBookValueBeforePostCutoffDepreciation_AndPopulatesDisposalExitDate));
            SeedBaseEnvironment(db);

            db.AccountGroups.Add(new AccountGroup { GroupID = 49, GroupCode = "FA1", GroupName = "डेडस्टॉक", NatureOfGroup = "Assets", DisplayOrder = 1 });
            db.Ledgers.Add(new Ledger { LedgerID = 239, LedgerCode = "239", LedgerName = "डेडस्टॉक", GroupID = 49, AccountType = "GL", IsActive = true });
            db.AssetCategories.Add(new AssetCategory { CategoryID = 1, CategoryName = "फर्निचर", AssetLedgerID = 239 });

            // Asset 101: Legacy OB asset with OpeningBookValue == NULL, depreciated on 31/03/2027 from ₹40,000 -> ₹32,000, and later disposed on 15/07/2026!
            // Asset 102: Brand-new post-01/04 purchase (15/08/2026) with ₹10,000 depreciation -> MUST NOT leak into 31/03/2026 OB report!
            db.Assets.AddRange(
                new Asset
                {
                    AssetID = 101,
                    BranchID = 1,
                    CategoryID = 1,
                    AssetCode = "AST-101",
                    AssetName = "जुना संगणक",
                    PurchaseDate = new DateTime(2024, 6, 1),
                    OriginalCost = 50000m,
                    AccumulatedDepreciation = 18000m,
                    CurrentBookValue = 32000m,
                    OpeningBookValue = null,
                    IsOpeningBalance = true,
                    Status = "Disposed"
                },
                new Asset
                {
                    AssetID = 102,
                    BranchID = 1,
                    CategoryID = 1,
                    AssetCode = "AST-102",
                    AssetName = "नवीन झेरॉक्स मशीन",
                    PurchaseDate = new DateTime(2026, 8, 15),
                    OriginalCost = 100000m,
                    AccumulatedDepreciation = 10000m,
                    CurrentBookValue = 90000m,
                    IsOpeningBalance = false,
                    Status = "Active"
                }
            );
            db.AssetDepreciations.Add(new AssetDepreciation
            {
                DepreciationID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                AssetID = 101,
                CalculationDate = new DateTime(2026, 6, 30),
                Rate = 20m,
                DepreciationAmount = 8000m,
                BookValueBefore = 40000m,
                BookValueAfter = 32000m
            });
            db.AssetDisposals.Add(new AssetDisposal
            {
                DisposalID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                AssetID = 101,
                DisposalDate = new DateTime(2026, 7, 15),
                DisposalType = "Sale",
                BookValueAtDisposal = 32000m,
                SaleAmount = 25000m
            });
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                LedgerID = 239,
                OpeningBalance = 40000m,
                OpeningBalanceType = "Dr"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);
            var modJson = ParseJson(await ctrl.GetModuleReport("deadstock", branchId: 1, financialYearId: 1));
            var totals = modJson.GetProperty("totals");

            // Restores ₹40,000 OpeningBookValue (matching GL ₹40,000), excludes Asset 102, and populates exitDate = 2026-07-15!
            Assert.Equal(1, totals.GetProperty("count").GetInt32());
            Assert.Equal(40000m, totals.GetProperty("openingBookValue").GetDecimal());
            Assert.Equal(32000m, totals.GetProperty("liveBookValue").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("deadstockDiff").GetDecimal());

            var row = Assert.Single(modJson.GetProperty("rows").EnumerateArray());
            Assert.Equal("Active", row.GetProperty("status").GetString());
            Assert.Equal("Disposed", row.GetProperty("currentStatus").GetString());
            Assert.Equal("2026-07-15", row.GetProperty("exitDate").GetString());
        }

        [Fact]
        public async Task Share_ExposesRegularAndNominalGlSplit_SyncSeparatesNominalToLedger2_AndSurfacesRitemployeeDividendGap()
        {
            using var db = CreateDbContext(nameof(Share_ExposesRegularAndNominalGlSplit_SyncSeparatesNominalToLedger2_AndSurfacesRitemployeeDividendGap));
            SeedBaseEnvironment(db);

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupCode = "SC", GroupName = "भाग भांडवल", NatureOfGroup = "Liabilities", DisplayOrder = 1 },
                new AccountGroup { GroupID = 2, GroupCode = "DV", GroupName = "सभासद लाभांश", NatureOfGroup = "Liabilities", DisplayOrder = 2 }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 1, LedgerCode = "1", LedgerName = "सभासद भाग", GroupID = 1, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 2, LedgerCode = "2", LedgerName = "नाममात्र सभासद", GroupID = 1, AccountType = "Personal Account", IsActive = true },
                new Ledger { LedgerID = 81, LedgerCode = "81", LedgerName = "देणे सभासद लाभांश", GroupID = 2, AccountType = "Personal Account", IsActive = true }
            );
            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                SchemeName = "नियमित शेअर योजना",
                ShareFaceValue = 100m,
                ShareCapitalLedgerID = 1,
                DividendPayableLedgerID = 81,
                IsActive = true
            });

            // Phase A (Padvalwadi / Kavathesar initial state): 1 Regular member (₹78,50,400, later withdrawn on 20/06/2026!) + 0 Nominal members,
            // while Ledger 1 = ₹78,50,400 Cr, Ledger 2 = ₹800 Cr, and Ledger 81 = ₹46,100 Cr (Ritemployee unentered dividend!)
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1, MemberCode = "M001", MembershipType = "Regular" });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SH-001",
                MemberId = 1,
                CustomerID = 1,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 0,
                TotalShareAmount = 0m,
                OpeningDividendPayable = 0m,
                DividendPayableBalance = 0m,
                Status = "Closed"
            });
            db.ShareTransactions.AddRange(
                new ShareTransaction { TransactionId = 1, ShareAccountId = 1, CustomerID = 1, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "OpeningBalance", NumberOfShares = 78504, Amount = 7850400m },
                new ShareTransaction { TransactionId = 2, ShareAccountId = 1, CustomerID = 1, TransactionDate = new DateTime(2026, 6, 20), TransactionType = "Withdrawal", NumberOfShares = 78504, Amount = 7850400m }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 1, OpeningBalance = 7850400m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 2, OpeningBalance = 800m, OpeningBalanceType = "Cr", Remarks = "Auto-migrated from legacy ledger opening balance" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 3, BranchID = 1, FinancialYearID = 1, LedgerID = 81, OpeningBalance = 46100m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var obCtrl = CreateObController(db);

            // 1. Even with 0 Nominal accounts, filterOptions MUST include Nominal (count=0), totals MUST split regularShareGl & nominalShareGl,
            //    exitDate MUST be "2026-06-20", and dividendPayableDiff MUST be -₹46,100!
            var modJson = ParseJson(await obCtrl.GetModuleReport("share", branchId: 1, financialYearId: 1));
            var opts = modJson.GetProperty("filterOptions").EnumerateArray().ToList();
            Assert.Contains(opts, o => o.GetProperty("id").GetInt32() == 1 && o.GetProperty("count").GetInt32() == 1);
            Assert.Contains(opts, o => o.GetProperty("id").GetInt32() == 2 && o.GetProperty("count").GetInt32() == 0);

            var totals = modJson.GetProperty("totals");
            Assert.Equal(7850400m, totals.GetProperty("regularShareGl").GetDecimal());
            Assert.Equal(800m, totals.GetProperty("nominalShareGl").GetDecimal());
            Assert.Equal(7851200m, totals.GetProperty("shareCapitalGl").GetDecimal());
            Assert.Equal(-800m, totals.GetProperty("shareCapitalDiff").GetDecimal());
            Assert.Equal(46100m, totals.GetProperty("dividendPayableGl").GetDecimal());
            Assert.Equal(-46100m, totals.GetProperty("dividendPayableDiff").GetDecimal());

            var row = Assert.Single(modJson.GetProperty("rows").EnumerateArray());
            Assert.Equal("2026-06-20", row.GetProperty("exitDate").GetString());

            // Selecting Nominal filter (schemeId=2) shows 0 rows vs schemeShareGl = ₹800 (-₹800 diff)
            var nomFilterJson = ParseJson(await obCtrl.GetModuleReport("share", branchId: 1, financialYearId: 1, schemeId: 2));
            Assert.Equal(0, nomFilterJson.GetProperty("totals").GetProperty("count").GetInt32());
            Assert.Equal(800m, nomFilterJson.GetProperty("totals").GetProperty("schemeShareGl").GetDecimal());
            Assert.Equal(-800m, nomFilterJson.GetProperty("totals").GetProperty("schemeShareDiff").GetDecimal());

            // 2. Phase B: Add Nominal member (₹800) and run SyncImportedBalances(LedgerId=1)
            //    -> MUST route Regular (₹78,50,400) to Ledger 1 AND Nominal (₹800) to Ledger 2 (ZERO double-counting!), while preserving manual ₹46,100 on Ledger 81!
            db.Members.Add(new Member { MemberID = 2, CustomerID = 2, BranchID = 1, MemberCode = "NM001", MembershipType = "Nominal" });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 2,
                AccountNo = "SH-NOM-001",
                MemberId = 2,
                CustomerID = 2,
                OpeningDate = new DateTime(2026, 3, 31),
                TotalShareCount = 8,
                TotalShareAmount = 800m,
                Status = "Active"
            });
            db.ShareTransactions.Add(new ShareTransaction
            {
                TransactionId = 3,
                ShareAccountId = 2,
                CustomerID = 2,
                TransactionDate = new DateTime(2026, 3, 31),
                TransactionType = "OpeningBalance",
                NumberOfShares = 8,
                Amount = 800m
            });
            await db.SaveChangesAsync();

            var shareCtrl = CreateShareController(db);
            var syncRes = await shareCtrl.SyncImportedBalances(new ShareAccountsController.SyncShareBalancesRequest { LedgerId = 1 });
            Assert.IsType<OkObjectResult>(syncRes);

            var l1 = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.LedgerID == 1 && b.BranchID == 1);
            var l2 = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.LedgerID == 2 && b.BranchID == 1);
            var l81 = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.LedgerID == 81 && b.BranchID == 1);
            Assert.Equal(7850400m, l1.OpeningBalance);
            Assert.Equal(800m, l2.OpeningBalance);
            Assert.Equal(46100m, l81.OpeningBalance); // Manual dividend GL preserved!

            var afterSyncMod = ParseJson(await obCtrl.GetModuleReport("share", branchId: 1, financialYearId: 1));
            Assert.Equal(0m, afterSyncMod.GetProperty("totals").GetProperty("shareCapitalDiff").GetDecimal());
        }
    }
}
