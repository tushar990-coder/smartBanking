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
    public class DeadstockConsolidatedQuantityTests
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

        private static ControllerContext CreateControllerContext(int userId = 1, string role = "Admin", int branchId = 1, bool isHo = true)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("UserID", userId.ToString()),
                new Claim(ClaimTypes.Name, $"user{userId}"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHo ? "true" : "false")
            };
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static JsonElement ParseIActionResult(IActionResult actionResult)
        {
            var objRes = Assert.IsAssignableFrom<ObjectResult>(actionResult);
            var json = JsonSerializer.Serialize(objRes.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedDeadstockEnvironment(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
            });

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                DefaultCashLedgerID = 158,
                IsActive = true
            });

            db.AccountGroups.Add(new AccountGroup
            {
                GroupID = 10,
                GroupName = "स्थिर मालमत्ता",
                NatureOfGroup = "Assets"
            });

            db.Ledgers.Add(new Ledger
            {
                LedgerID = 239,
                LedgerName = "डेडस्टॉक",
                LedgerNameEnglish = "Deadstock",
                GroupID = 10,
                AccountType = "Asset",
                IsActive = true
            });

            db.AssetCategories.Add(new AssetCategory
            {
                CategoryID = 1,
                CategoryName = "डेडस्टॉक",
                DepreciationMethod = "WDV",
                DepreciationRate = 10m,
                AssetLedgerID = 239
            });

            db.SaveChanges();
        }

        [Fact]
        public async Task PostOpeningBatch_CreatesSingleConsolidatedRow_WithExactQuantityAndZeroRoundingDrift()
        {
            using var db = CreateDbContext(nameof(PostOpeningBatch_CreatesSingleConsolidatedRow_WithExactQuantityAndZeroRoundingDrift));
            SeedDeadstockEnvironment(db);

            var controller = new AssetsController(db)
            {
                ControllerContext = CreateControllerContext()
            };

            // 1. लोखंडी टेबल व तिजोरी — 2 नग, एकूण किंमत ₹2,088.00
            var res1 = await controller.PostOpeningBatch(new AssetOpeningBatchDto
            {
                BranchID = 1,
                CategoryID = 1,
                AssetCode = "1",
                AssetName = "लोखंडी टेबल व तिजोरी",
                PurchaseDate = new DateTime(2026, 3, 31),
                Quantity = 2,
                CostMode = "total",
                OriginalCost = 2088m,
                AccumulatedDepreciation = 0m,
                IsOpeningBalance = true,
                CreatedBy = 1
            });
            Assert.IsType<OkObjectResult>(res1.Result);

            // 2. चॅनेल गेट — 3 नग, एकूण किंमत ₹12,013.00 (12013 / 3 is non-terminating, must NOT split or drift!)
            var res2 = await controller.PostOpeningBatch(new AssetOpeningBatchDto
            {
                BranchID = 1,
                CategoryID = 1,
                AssetCode = "5",
                AssetName = "चॅनेल गेट",
                PurchaseDate = new DateTime(2026, 3, 31),
                Quantity = 3,
                CostMode = "total",
                OriginalCost = 12013m,
                AccumulatedDepreciation = 0m,
                IsOpeningBalance = true,
                CreatedBy = 1
            });
            Assert.IsType<OkObjectResult>(res2.Result);

            var allAssets = await db.Assets.OrderBy(a => a.AssetID).ToListAsync();
            Assert.Equal(2, allAssets.Count);

            Assert.Equal("1", allAssets[0].AssetCode);
            Assert.Equal("लोखंडी टेबल व तिजोरी", allAssets[0].AssetName);
            Assert.Equal(2, allAssets[0].Quantity);
            Assert.Equal(2088m, allAssets[0].OriginalCost);
            Assert.Equal(2088m, allAssets[0].OpeningBookValue);

            Assert.Equal("5", allAssets[1].AssetCode);
            Assert.Equal("चॅनेल गेट", allAssets[1].AssetName);
            Assert.Equal(3, allAssets[1].Quantity);
            Assert.Equal(12013m, allAssets[1].OriginalCost);
            Assert.Equal(12013m, allAssets[1].OpeningBookValue);

            var glOb = await db.BranchLedgerOpeningBalances
                .FirstOrDefaultAsync(b => b.BranchID == 1 && b.LedgerID == 239 && b.FinancialYearID == 1);
            Assert.NotNull(glOb);
            Assert.Equal(14101m, glOb!.OpeningBalance);
            Assert.Equal("Dr", glOb.OpeningBalanceType);
        }

        [Fact]
        public async Task LegacySplitOpeningBalanceRows_AutoConsolidateOnReportAndGetAssets_WithZeroGlDrift()
        {
            using var db = CreateDbContext(nameof(LegacySplitOpeningBalanceRows_AutoConsolidateOnReportAndGetAssets_WithZeroGlDrift));
            SeedDeadstockEnvironment(db);

            // Seed legacy split rows exactly as observed in Kavathesar Sanstha DB:
            // 1-001 | लोखंडी टेबल व तिजोरी - 1 | 1,044.00
            // 1-002 | लोखंडी टेबल व तिजोरी - 2 | 1,044.00
            db.Assets.AddRange(
                new Asset
                {
                    InstitutionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CategoryID = 1,
                    AssetCode = "1-001",
                    AssetName = "लोखंडी टेबल व तिजोरी - 1",
                    Quantity = 1,
                    PurchaseDate = new DateTime(2026, 3, 31),
                    OriginalCost = 1044m,
                    AccumulatedDepreciation = 0m,
                    CurrentBookValue = 1044m,
                    OpeningBookValue = 1044m,
                    Status = "Active",
                    IsOpeningBalance = true
                },
                new Asset
                {
                    InstitutionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CategoryID = 1,
                    AssetCode = "1-002",
                    AssetName = "लोखंडी टेबल व तिजोरी - 2",
                    Quantity = 1,
                    PurchaseDate = new DateTime(2026, 3, 31),
                    OriginalCost = 1044m,
                    AccumulatedDepreciation = 0m,
                    CurrentBookValue = 1044m,
                    OpeningBookValue = 1044m,
                    Status = "Active",
                    IsOpeningBalance = true
                },
                new Asset
                {
                    InstitutionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CategoryID = 1,
                    AssetCode = "5-001",
                    AssetName = "चॅनेल गेट - 1",
                    Quantity = 1,
                    PurchaseDate = new DateTime(2026, 3, 31),
                    OriginalCost = 4004.33m,
                    AccumulatedDepreciation = 0m,
                    CurrentBookValue = 4004.33m,
                    OpeningBookValue = 4004.33m,
                    Status = "Active",
                    IsOpeningBalance = true
                },
                new Asset
                {
                    InstitutionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CategoryID = 1,
                    AssetCode = "5-002",
                    AssetName = "चॅनेल गेट - 2",
                    Quantity = 1,
                    PurchaseDate = new DateTime(2026, 3, 31),
                    OriginalCost = 4004.33m,
                    AccumulatedDepreciation = 0m,
                    CurrentBookValue = 4004.33m,
                    OpeningBookValue = 4004.33m,
                    Status = "Active",
                    IsOpeningBalance = true
                },
                new Asset
                {
                    InstitutionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CategoryID = 1,
                    AssetCode = "5-003",
                    AssetName = "चॅनेल गेट - 3",
                    Quantity = 1,
                    PurchaseDate = new DateTime(2026, 3, 31),
                    OriginalCost = 4004.34m,
                    AccumulatedDepreciation = 0m,
                    CurrentBookValue = 4004.34m,
                    OpeningBookValue = 4004.34m,
                    Status = "Active",
                    IsOpeningBalance = true
                });
            await db.SaveChangesAsync();
            await DeadstockLedgerHelper.SyncDeadstockOpeningBalancesAsync(db, 1);

            var reportController = new OpeningBalanceReportsController(db)
            {
                ControllerContext = CreateControllerContext()
            };

            var reportRes = await reportController.GetModuleReport("deadstock", branchId: 1);
            var payload = ParseIActionResult(reportRes);

            // Verify DB automatically healed to 2 consolidated rows
            var dbAssets = await db.Assets.OrderBy(a => a.AssetID).ToListAsync();
            Assert.Equal(2, dbAssets.Count);

            Assert.Equal("1", dbAssets[0].AssetCode);
            Assert.Equal("लोखंडी टेबल व तिजोरी", dbAssets[0].AssetName);
            Assert.Equal(2, dbAssets[0].Quantity);
            Assert.Equal(2088m, dbAssets[0].OriginalCost);
            Assert.Equal(2088m, dbAssets[0].OpeningBookValue);

            Assert.Equal("5", dbAssets[1].AssetCode);
            Assert.Equal("चॅनेल गेट", dbAssets[1].AssetName);
            Assert.Equal(3, dbAssets[1].Quantity);
            Assert.Equal(12013m, dbAssets[1].OriginalCost);
            Assert.Equal(12013m, dbAssets[1].OpeningBookValue);

            // Verify Report Payload totals & row quantities
            var totals = payload.GetProperty("totals");
            Assert.Equal(2, totals.GetProperty("count").GetInt32());
            Assert.Equal(5, totals.GetProperty("totalQuantity").GetInt32());
            Assert.Equal(14101m, totals.GetProperty("openingBookValue").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("deadstockDiff").GetDecimal());

            var rows = payload.GetProperty("rows").EnumerateArray().ToList();
            Assert.Equal(2, rows.Count);
            Assert.Equal("1", rows[0].GetProperty("assetCode").GetString());
            Assert.Equal("लोखंडी टेबल व तिजोरी", rows[0].GetProperty("assetName").GetString());
            Assert.Equal(2, rows[0].GetProperty("quantity").GetInt32());
            Assert.Equal(2088m, rows[0].GetProperty("openingBookValue").GetDecimal());

            Assert.Equal("5", rows[1].GetProperty("assetCode").GetString());
            Assert.Equal("चॅनेल गेट", rows[1].GetProperty("assetName").GetString());
            Assert.Equal(3, rows[1].GetProperty("quantity").GetInt32());
            Assert.Equal(12013m, rows[1].GetProperty("openingBookValue").GetDecimal());
        }

        [Fact]
        public async Task LegacySplitRowsWithDownstreamDepreciation_ArePreservedUntouched()
        {
            using var db = CreateDbContext(nameof(LegacySplitRowsWithDownstreamDepreciation_ArePreservedUntouched));
            SeedDeadstockEnvironment(db);

            var a1 = new Asset
            {
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CategoryID = 1,
                AssetCode = "2-001",
                AssetName = "गोदरेज कुलुप - 1",
                Quantity = 1,
                PurchaseDate = new DateTime(2026, 3, 31),
                OriginalCost = 37.50m,
                CurrentBookValue = 33.75m,
                OpeningBookValue = 37.50m,
                Status = "Active",
                IsOpeningBalance = true
            };
            var a2 = new Asset
            {
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CategoryID = 1,
                AssetCode = "2-002",
                AssetName = "गोदरेज कुलुप - 2",
                Quantity = 1,
                PurchaseDate = new DateTime(2026, 3, 31),
                OriginalCost = 37.50m,
                CurrentBookValue = 37.50m,
                OpeningBookValue = 37.50m,
                Status = "Active",
                IsOpeningBalance = true
            };
            db.Assets.AddRange(a1, a2);
            await db.SaveChangesAsync();

            db.AssetDepreciations.Add(new AssetDepreciation
            {
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                AssetID = a1.AssetID,
                CalculationDate = new DateTime(2027, 3, 31),
                BookValueBefore = 37.50m,
                DepreciationAmount = 3.75m,
                BookValueAfter = 33.75m
            });
            await db.SaveChangesAsync();

            int merged = await DeadstockLedgerHelper.ConsolidateSplitOpeningBalanceAssetsAsync(db, 1);
            Assert.Equal(0, merged);
            Assert.Equal(2, await db.Assets.CountAsync());
        }

        [Fact]
        public async Task PostAssetPurchase_MultiQuantity_CreatesSingleConsolidatedRowMatchingInvoiceTotal()
        {
            using var db = CreateDbContext(nameof(PostAssetPurchase_MultiQuantity_CreatesSingleConsolidatedRowMatchingInvoiceTotal));
            SeedDeadstockEnvironment(db);

            var controller = new AssetPurchasesController(db)
            {
                ControllerContext = CreateControllerContext()
            };

            var res = await controller.PostAssetPurchase(new AssetPurchasesController.AssetPurchaseRequest
            {
                CategoryID = 1,
                Quantity = 3,
                AssetCodePrefix = "CG-2026",
                AssetName = "चॅनेल गेट",
                PostVoucher = false,
                Purchase = new AssetPurchase
                {
                    InstitutionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    InvoiceNo = "INV-101",
                    InvoiceDate = new DateTime(2026, 5, 10),
                    SupplierName = "महालक्ष्मी फॅब्रिकेशन",
                    TaxableAmount = 12013m,
                    GstAmount = 0m,
                    TotalAmount = 12013m,
                    PaymentMode = "Cash",
                    CreatedBy = 1
                }
            });

            Assert.IsType<CreatedAtActionResult>(res.Result);

            var assets = await db.Assets.ToListAsync();
            Assert.Single(assets);
            Assert.Equal("CG-2026", assets[0].AssetCode);
            Assert.Equal("चॅनेल गेट", assets[0].AssetName);
            Assert.Equal(3, assets[0].Quantity);
            Assert.Equal(12013m, assets[0].OriginalCost);
            Assert.Equal(12013m, assets[0].CurrentBookValue);
            Assert.False(assets[0].IsOpeningBalance);
        }
    }
}
