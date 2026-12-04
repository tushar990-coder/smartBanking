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
    public class CustomerBulkLoadAndAddressTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"CustomerBulkLoadAddr_{Guid.NewGuid():N}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ClaimsPrincipal BuildPrincipal(int branchId, bool isHoAdmin)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, isHoAdmin ? "admin" : "branchmgr"),
                new Claim(ClaimTypes.Role, isHoAdmin ? "Admin" : "BranchManager"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHoAdmin ? "true" : "false"),
                new Claim("BusinessDate", "2026-04-01")
            };
            return new ClaimsPrincipal(new ClaimsIdentity(claims, "TestJwt"));
        }

        private static void AttachUser(ControllerBase controller, ClaimsPrincipal principal)
        {
            controller.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = principal }
            };
        }

        private static JsonElement ToJson(object? value)
        {
            string json = JsonSerializer.Serialize(value);
            return JsonDocument.Parse(json).RootElement;
        }

        private static async Task SeedBranchesAsync(AppDbContext db)
        {
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "शाखा २", BranchType = "Branch", IsActive = true }
            );
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31)
            });
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task GetExistingCustomers_LoadAll_ReturnsAllCustomersBeyond500Cap()
        {
            await using var db = CreateContext();
            await SeedBranchesAsync(db);

            for (int i = 1; i <= 560; i++)
            {
                db.Customers.Add(new Customer
                {
                    CustomerID = i,
                    BranchID = 1,
                    CIFNo = $"CIF{i:D6}",
                    FirstName = $"ग्राहक{i}",
                    LastName = "पाटील",
                    RegistrationDate = new DateTime(2026, 3, 31)
                });
            }
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomerBulkController(db, cache);
            AttachUser(ctrl, BuildPrincipal(branchId: 1, isHoAdmin: true));

            // 1) Standard paged call respects limit = 100
            var pagedRes = Assert.IsType<OkObjectResult>(await ctrl.GetExistingCustomers(page: 1, limit: 100, loadAll: false));
            var pagedJson = ToJson(pagedRes.Value);
            Assert.Equal(100, pagedJson.GetProperty("totalLoaded").GetInt32());
            Assert.Equal(560, pagedJson.GetProperty("totalMatching").GetInt32());
            Assert.False(pagedJson.GetProperty("loadedAll").GetBoolean());

            // 2) loadAll = true returns ALL 560 customers in one call
            var allRes = Assert.IsType<OkObjectResult>(await ctrl.GetExistingCustomers(page: 1, limit: 0, loadAll: true));
            var allJson = ToJson(allRes.Value);
            Assert.Equal(560, allJson.GetProperty("totalLoaded").GetInt32());
            Assert.Equal(560, allJson.GetProperty("totalMatching").GetInt32());
            Assert.True(allJson.GetProperty("loadedAll").GetBoolean());
        }

        [Fact]
        public async Task BulkUpdateAddress_OnlyBlank_UpdatesOnlyEmptyFields_PreservesExisting()
        {
            await using var db = CreateContext();
            await SeedBranchesAsync(db);

            db.Customers.AddRange(
                new Customer
                {
                    CustomerID = 1,
                    BranchID = 1,
                    CIFNo = "CIF000001",
                    FirstName = "राम",
                    LastName = "जाधव",
                    Address = null,
                    Village = null,
                    Taluka = null,
                    District = null
                },
                new Customer
                {
                    CustomerID = 2,
                    BranchID = 1,
                    CIFNo = "CIF000002",
                    FirstName = "सीता",
                    LastName = "माने",
                    Address = "खास पत्ता कोल्हापूर",
                    Village = "कोल्हापूर",
                    Taluka = null,
                    District = "कोल्हापूर"
                }
            );
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomerBulkController(db, cache);
            AttachUser(ctrl, BuildPrincipal(branchId: 1, isHoAdmin: true));

            var res = Assert.IsType<OkObjectResult>(await ctrl.BulkUpdateAddress(new CustomerBulkController.BulkAddressUpdateRequest
            {
                Address = "मु.पो. पडवळवाडी",
                Village = "पडवळवाडी",
                Taluka = "पन्हाळा",
                District = "कोल्हापूर",
                UpdateMode = "OnlyBlank"
            }));

            var json = ToJson(res.Value);
            Assert.True(json.GetProperty("success").GetBoolean());
            Assert.Equal(2, json.GetProperty("updatedCount").GetInt32());

            var c1 = await db.Customers.AsNoTracking().SingleAsync(c => c.CustomerID == 1);
            var c2 = await db.Customers.AsNoTracking().SingleAsync(c => c.CustomerID == 2);

            Assert.Equal("मु.पो. पडवळवाडी", c1.Address);
            Assert.Equal("पडवळवाडी", c1.Village);
            Assert.Equal("पन्हाळा", c1.Taluka);
            Assert.Equal("कोल्हापूर", c1.District);

            // Customer 2's existing address/village preserved; only blank Taluka filled
            Assert.Equal("खास पत्ता कोल्हापूर", c2.Address);
            Assert.Equal("कोल्हापूर", c2.Village);
            Assert.Equal("पन्हाळा", c2.Taluka);
            Assert.Equal("कोल्हापूर", c2.District);
        }

        [Fact]
        public async Task BulkUpdateAddress_OverwriteAll_UpdatesAllBranchCustomers_RespectsBranchIsolation()
        {
            await using var db = CreateContext();
            await SeedBranchesAsync(db);

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "शाखा१", LastName = "खातेदार", Address = "जुना पत्ता १", Village = "जुने गाव" },
                new Customer { CustomerID = 2, BranchID = 2, CIFNo = "CIF000002", FirstName = "शाखा२", LastName = "खातेदार", Address = "जुना पत्ता २", Village = "दुसरे गाव" }
            );
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomerBulkController(db, cache);
            // Non-HO BranchManager of Branch 1 attempting to pass BranchID = 2 MUST stay locked to Branch 1
            AttachUser(ctrl, BuildPrincipal(branchId: 1, isHoAdmin: false));

            var res = Assert.IsType<OkObjectResult>(await ctrl.BulkUpdateAddress(new CustomerBulkController.BulkAddressUpdateRequest
            {
                BranchID = 2,
                Address = "नवीन पत्ता शाखा १",
                Village = "पडवळवाडी",
                UpdateMode = "OverwriteAll"
            }));

            var json = ToJson(res.Value);
            Assert.Equal(1, json.GetProperty("updatedCount").GetInt32());

            var b1 = await db.Customers.AsNoTracking().SingleAsync(c => c.CustomerID == 1);
            var b2 = await db.Customers.AsNoTracking().SingleAsync(c => c.CustomerID == 2);

            Assert.Equal("नवीन पत्ता शाखा १", b1.Address);
            Assert.Equal("पडवळवाडी", b1.Village);
            Assert.Equal("जुना पत्ता २", b2.Address); // Branch 2 untouched!
            Assert.Equal("दुसरे गाव", b2.Village);

            Assert.Single(await db.AuditLogs.AsNoTracking().Where(a => a.Action == "BULK_CUSTOMER_ADDRESS_UPDATE").ToListAsync());
        }

        [Fact]
        public async Task BulkUpdateAddress_Preview_ReturnsAccurateAffectedCount_WithoutMutatingDb()
        {
            await using var db = CreateContext();
            await SeedBranchesAsync(db);

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "एक", LastName = "खातेदार", Address = "पडवळवाडी" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "दोन", LastName = "खातेदार", Address = null },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF000003", FirstName = "तीन", LastName = "खातेदार", Address = "" }
            );
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomerBulkController(db, cache);
            AttachUser(ctrl, BuildPrincipal(branchId: 1, isHoAdmin: true));

            var res = Assert.IsType<OkObjectResult>(await ctrl.PreviewBulkUpdateAddress(new CustomerBulkController.BulkAddressUpdateRequest
            {
                Address = "नवीन पत्ता",
                UpdateMode = "OnlyBlank"
            }));

            var json = ToJson(res.Value);
            Assert.Equal(3, json.GetProperty("totalMatchingCustomers").GetInt32());
            Assert.Equal(2, json.GetProperty("willUpdateCount").GetInt32());
            Assert.Equal(1, json.GetProperty("unchangedCount").GetInt32());

            // Ensure DB was NOT mutated by preview
            Assert.Null((await db.Customers.AsNoTracking().SingleAsync(c => c.CustomerID == 2)).Address);
        }

        [Fact]
        public async Task BulkSaveCustomers_LargeBatchOver500_ChunkedLookupSucceeds()
        {
            await using var db = CreateContext();
            await SeedBranchesAsync(db);

            var payloadRows = new List<CustomerBulkController.BulkCustomerRowDto>();
            for (int i = 1; i <= 540; i++)
            {
                db.Customers.Add(new Customer
                {
                    CustomerID = i,
                    BranchID = 1,
                    CIFNo = $"CIF{i:D6}",
                    FirstName = $"ग्राहक{i}",
                    LastName = "सुर्वे",
                    RegistrationDate = new DateTime(2026, 3, 31)
                });
                payloadRows.Add(new CustomerBulkController.BulkCustomerRowDto
                {
                    RowIndex = i,
                    ClientRowId = $"row_{i}",
                    CustomerID = i,
                    BranchID = 1,
                    CIFNo = $"CIF{i:D6}",
                    FirstName = $"ग्राहक{i}",
                    LastName = "सुर्वे",
                    RegistrationDate = new DateTime(2026, 3, 31),
                    Address = "मु.पो. पडवळवाडी",
                    Village = "पडवळवाडी",
                    Taluka = "पन्हाळा",
                    District = "कोल्हापूर"
                });
            }
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomerBulkController(db, cache);
            AttachUser(ctrl, BuildPrincipal(branchId: 1, isHoAdmin: true));

            var res = Assert.IsType<OkObjectResult>(await ctrl.BulkSaveCustomers(new CustomerBulkController.BulkSaveRequest
            {
                BatchName = "LargeUpdate540",
                BranchID = 1,
                SaveValidOnly = true,
                Customers = payloadRows
            }));

            var json = ToJson(res.Value);
            Assert.True(json.GetProperty("success").GetBoolean());
            Assert.Equal(540, json.GetProperty("updatedCount").GetInt32());
            Assert.Equal(540, await db.Customers.AsNoTracking().CountAsync(c => c.Address == "मु.पो. पडवळवाडी"));
        }
    }
}
