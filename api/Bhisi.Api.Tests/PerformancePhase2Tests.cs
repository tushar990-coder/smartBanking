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
    public class PerformancePhase2Tests
    {
        private static AppDbContext CreateContext(string name)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"{name}_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext BuildAdminContext()
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("DefaultBranchID", "1"),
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

        [Fact]
        public async Task PigmyCollections_WithoutDateFilter_CapsAt200Rows()
        {
            await using var db = CreateContext(nameof(PigmyCollections_WithoutDateFilter_CapsAt200Rows));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "राम", LastName = "पाटील", Status = "Active" });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 1, BranchID = 1, AgentName = "एजंट १", Status = "Active" });
            db.PigmyAccounts.Add(new PigmyAccount { PigmyAccountID = 1, BranchID = 1, CustomerID = 1, PigmyAgentID = 1, AccountNo = "001-PG-0001", Status = "Active" });

            for (int i = 1; i <= 210; i++)
            {
                db.PigmyCollections.Add(new PigmyCollection
                {
                    CollectionId = i,
                    PigmyAccountId = 1,
                    AgentId = 1,
                    CollectionDate = DateTime.Today.AddDays(-(i % 30)),
                    CollectionAmount = 100m,
                    ReceiptNo = $"PG-{i:D4}",
                    CollectionSource = "MANUAL",
                    PaymentMode = "CASH"
                });
            }
            await db.SaveChangesAsync();

            var ctrl = new PigmyCollectionsController(db) { ControllerContext = BuildAdminContext() };
            var res = await ctrl.GetPigmyCollections(null, null, null, null, null, null, null);

            var ok = Assert.IsType<OkObjectResult>(res.Result);
            var list = Assert.IsAssignableFrom<IEnumerable<object>>(ok.Value);
            Assert.Equal(200, list.Count());
            Assert.Equal("210", ctrl.Response.Headers["X-Total-Count"].ToString());
        }

        [Fact]
        public async Task LedgersController_GetLedgers_UsesMemoryCacheAndInvalidatesOnWrite()
        {
            await using var db = CreateContext(nameof(LedgersController_GetLedgers_UsesMemoryCacheAndInvalidatesOnWrite));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupName = "रोख", NatureOfGroup = "Assets", IsActive = true });
            db.Ledgers.Add(new Ledger { LedgerID = 1, GroupID = 1, LedgerCode = "L1", LedgerName = "रोख खाते", AccountType = "Cash In Hand", IsActive = true });
            await db.SaveChangesAsync();

            var ctrl = new LedgersController(db, cache) { ControllerContext = BuildAdminContext() };

            var first = await ctrl.GetLedgers();
            Assert.Single(first.Value!);

            // Direct DB insert bypasses controller invalidation -> second GET must return cached count (1)
            db.Ledgers.Add(new Ledger { LedgerID = 2, GroupID = 1, LedgerCode = "L2", LedgerName = "डायरेक्ट लेजर", AccountType = "Asset", IsActive = true });
            await db.SaveChangesAsync();

            var cachedResult = await ctrl.GetLedgers();
            Assert.Single(cachedResult.Value!);

            // Controller write invalidates cache -> next GET returns all 3
            await ctrl.PostLedger(new Ledger { LedgerID = 0, GroupID = 1, LedgerCode = "L3", LedgerName = "नवीन लेजर", AccountType = "Asset", IsActive = true });

            var refreshed = await ctrl.GetLedgers();
            Assert.Equal(3, refreshed.Value!.Count());
        }

        [Fact]
        public async Task BranchesController_GetBranches_UsesMemoryCacheAndInvalidatesOnWrite()
        {
            await using var db = CreateContext(nameof(BranchesController_GetBranches_UsesMemoryCacheAndInvalidatesOnWrite));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            await db.SaveChangesAsync();

            var ctrl = new BranchesController(db, cache) { ControllerContext = BuildAdminContext() };

            var first = await ctrl.GetBranches();
            Assert.Single(first.Value!);

            // Direct DB insert -> still returns cached count (1)
            db.Branches.Add(new Branch { BranchID = 2, BranchCode = "002", BranchName = "डायरेक्ट शाखा", BranchType = "Branch", IsActive = true });
            await db.SaveChangesAsync();

            var cachedResult = await ctrl.GetBranches();
            Assert.Single(cachedResult.Value!);

            // Controller write invalidates cache
            await ctrl.PostBranch(new Branch { BranchCode = "003", BranchName = "नवीन शाखा", BranchType = "Branch", DefaultCashLedgerID = 1, IsActive = true });

            var refreshed = await ctrl.GetBranches();
            Assert.Equal(3, refreshed.Value!.Count());
        }

        [Fact]
        public async Task SansthaDetailsController_GetSansthaDetails_UsesMemoryCacheAndInvalidatesOnWrite()
        {
            await using var db = CreateContext(nameof(SansthaDetailsController_GetSansthaDetails_UsesMemoryCacheAndInvalidatesOnWrite));
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.SansthaDetails.Add(new SansthaDetail { SansthaID = 1, SansthaName = "जुनी संस्था" });
            await db.SaveChangesAsync();

            var ctrl = new SansthaDetailsController(db, cache) { ControllerContext = BuildAdminContext() };

            var first = await ctrl.GetSansthaDetails();
            Assert.Equal("जुनी संस्था", first.Value!.Single().SansthaName);

            // Direct DB update -> still returns cached old name
            var direct = await db.SansthaDetails.FindAsync(1);
            direct!.SansthaName = "डायरेक्ट बदल";
            await db.SaveChangesAsync();

            var cachedResult = await ctrl.GetSansthaDetails();
            Assert.Equal("जुनी संस्था", cachedResult.Value!.Single().SansthaName);

            // Controller PUT invalidates cache
            await ctrl.PutSansthaDetail(1, new SansthaDetail { SansthaID = 1, SansthaName = "नवीन संस्था" });

            var refreshed = await ctrl.GetSansthaDetails();
            Assert.Equal("नवीन संस्था", refreshed.Value!.Single().SansthaName);
        }
    }
}
