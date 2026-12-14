using System;
using System.Collections.Generic;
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
    public class BulkCustomerRegistrationDateTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"BulkCustomerDate_{Guid.NewGuid():N}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static void AttachUser(ControllerBase controller, string role = "Admin", bool isHo = true, DateTime? bizDate = null)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, isHo ? "ho_admin" : "cashier1"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", "1"),
                new Claim("IsHeadOffice", isHo ? "true" : "false")
            };
            if (bizDate.HasValue)
            {
                claims.Add(new Claim("BusinessDate", bizDate.Value.ToString("yyyy-MM-dd")));
            }
            controller.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestJwt"))
                }
            };
        }

        [Fact]
        public async Task ApplyBulkRegistrationDate_OnlyAfterTarget_PreservesOlderDatesAndFixesNewerCustomers()
        {
            using var db = CreateContext();
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "जुना", LastName = "खातेदार", RegistrationDate = new DateTime(2024, 6, 15) },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF002", FirstName = "नवीन", LastName = "खातेदार", RegistrationDate = DateTime.Today },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF003", FirstName = "दुसरा", LastName = "खातेदार", RegistrationDate = DateTime.Today }
            );
            await db.SaveChangesAsync();

            var controller = new CustomersController(db, cache);
            AttachUser(controller, role: "Admin", isHo: true);

            var targetDate = new DateTime(2026, 3, 31);
            var applyRes = await controller.ApplyBulkRegistrationDate(new BulkCustomerDateRequestDto
            {
                TargetDate = targetDate,
                BranchID = null,
                Mode = "onlyAfterTarget"
            });

            Assert.IsType<OkObjectResult>(applyRes);

            // Customer 1 (2024-06-15) preserved; Customers 2 & 3 updated to 2026-03-31
            var c1 = await db.Customers.SingleAsync(c => c.CustomerID == 1);
            var c2 = await db.Customers.SingleAsync(c => c.CustomerID == 2);
            var c3 = await db.Customers.SingleAsync(c => c.CustomerID == 3);
            Assert.Equal(new DateTime(2024, 6, 15), c1.RegistrationDate.Date);
            Assert.Equal(targetDate, c2.RegistrationDate.Date);
            Assert.Equal(targetDate, c3.RegistrationDate.Date);

            // AuditLog recorded
            Assert.True(await db.AuditLogs.AnyAsync(a => a.Action == "BULK_CUSTOMER_REGISTRATION_DATE_UPDATE"));
        }

        [Fact]
        public async Task ApplyBulkRegistrationDate_AllMode_UpdatesAllAndBlocksNonAdmin()
        {
            using var db = CreateContext();
            using var cache = new MemoryCache(new MemoryCacheOptions());

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF001", FirstName = "अ", LastName = "ब", RegistrationDate = new DateTime(2024, 6, 15) },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF002", FirstName = "क", LastName = "ड", RegistrationDate = DateTime.Today }
            );
            await db.SaveChangesAsync();

            var controller = new CustomersController(db, cache);

            // Non-admin must be blocked with 403
            AttachUser(controller, role: "Cashier", isHo: false);
            var forbidRes = await controller.ApplyBulkRegistrationDate(new BulkCustomerDateRequestDto
            {
                TargetDate = new DateTime(2026, 4, 1),
                Mode = "all"
            });
            var statusObj = Assert.IsType<ObjectResult>(forbidRes);
            Assert.Equal(403, statusObj.StatusCode);

            // Admin with Mode="all" updates all
            AttachUser(controller, role: "Admin", isHo: true);
            var targetDate = new DateTime(2026, 4, 1);
            var okRes = await controller.ApplyBulkRegistrationDate(new BulkCustomerDateRequestDto
            {
                TargetDate = targetDate,
                Mode = "all"
            });
            Assert.IsType<OkObjectResult>(okRes);

            var allCustomers = await db.Customers.ToListAsync();
            Assert.All(allCustomers, c => Assert.Equal(targetDate, c.RegistrationDate.Date));
        }
    }
}
