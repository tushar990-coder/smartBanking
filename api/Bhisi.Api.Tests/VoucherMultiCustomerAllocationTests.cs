using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class VoucherMultiCustomerAllocationTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext BuildAdminContext(int branchId = 1, int userId = 1)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("UserID", userId.ToString()),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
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

        private static async Task SeedVoucherChartAsync(AppDbContext db)
        {
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", DefaultCashLedgerID = 158, IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "शाखा २", BranchType = "Branch", DefaultCashLedgerID = 159, IsActive = true }
            );

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "हातावरील रोख शिल्लक", NatureOfGroup = "Assets", IsActive = true },
                new AccountGroup { GroupID = 2, GroupCode = "L1", GroupName = "इतर ठेवी", NatureOfGroup = "Liabilities", IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 158, GroupID = 1, LedgerCode = "CSH-158", LedgerName = "हाता. रोख शिल्लक मेन शाखा", AccountType = "Cash In Hand", ReportType = "ताळेबंद", IsActive = true },
                new Ledger { LedgerID = 159, GroupID = 1, LedgerCode = "CSH-159", LedgerName = "हाता. रोख शिल्लक शाखा २", AccountType = "Cash In Hand", ReportType = "ताळेबंद", IsActive = true },
                new Ledger { LedgerID = 73, GroupID = 2, LedgerCode = "DEP-73", LedgerName = "अनामत ठेव (Security Deposit)", AccountType = "General", ReportType = "ताळेबंद", IsActive = true }
            );

            db.Customers.AddRange(
                new Customer { CustomerID = 16, BranchID = 1, CIFNo = "CIF000016", LegacyCustomerNo = "16", FirstName = "उत्तम", MiddleName = "दत्तू", LastName = "खोत" },
                new Customer { CustomerID = 24, BranchID = 1, CIFNo = "CIF000024", LegacyCustomerNo = "24", FirstName = "संजय", MiddleName = "रामचंद्र", LastName = "पाटील" },
                new Customer { CustomerID = 31, BranchID = 1, CIFNo = "CIF000031", LegacyCustomerNo = "31", FirstName = "महेश", MiddleName = "गणपत", LastName = "जाधव" },
                new Customer { CustomerID = 99, BranchID = 2, CIFNo = "CIF000099", LegacyCustomerNo = "99", FirstName = "परशाखा", MiddleName = "", LastName = "खातेदार" }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task PostAndPutVoucher_MultipleCustomersUnderSameLedger_SavesAndUpdatesAllCustomerAllocationsCleanly()
        {
            using var db = CreateDbContext(nameof(PostAndPutVoucher_MultipleCustomersUnderSameLedger_SavesAndUpdatesAllCustomerAllocationsCleanly));
            await SeedVoucherChartAsync(db);

            var ctrl = new VouchersController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = BuildAdminContext() };

            var voucher = new Voucher
            {
                VoucherNo = "AUTO",
                VoucherDate = new DateTime(2026, 6, 30),
                VoucherType = "Receipt",
                BranchID = 1,
                Narration = "अनामत ठेव तीन खातेदारांकडून जमा",
                TotalAmount = 3000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 73, DrCr = "Cr", CustomerID = 16, Amount = 1000m },
                    new VoucherDetail { LedgerID = 73, DrCr = "Cr", CustomerID = 24, Amount = 1500m },
                    new VoucherDetail { LedgerID = 73, DrCr = "Cr", CustomerID = 31, Amount = 500m },
                    new VoucherDetail { LedgerID = 158, DrCr = "Dr", CustomerID = null, Amount = 3000m }
                }
            };

            var postRes = await ctrl.PostVoucher(voucher);
            var created = Assert.IsType<CreatedAtActionResult>(postRes.Result);
            var saved = Assert.IsType<Voucher>(created.Value);

            Assert.Equal("Pending", saved.Status);
            Assert.Equal(3000m, saved.TotalAmount);

            var fetchedRes = await ctrl.GetVoucher(saved.VoucherID);
            var fetched = Assert.IsType<Voucher>(fetchedRes.Value);
            var crRows = fetched.VoucherDetails.Where(d => d.LedgerID == 73 && d.DrCr == "Cr").OrderBy(d => d.CustomerID).ToList();
            Assert.Equal(3, crRows.Count);
            Assert.Equal(1000m, crRows[0].Amount);
            Assert.Equal("उत्तम", crRows[0].Customer?.FirstName);
            Assert.Equal(1500m, crRows[1].Amount);
            Assert.Equal("संजय", crRows[1].Customer?.FirstName);
            Assert.Equal(500m, crRows[2].Amount);
            Assert.Equal("महेश", crRows[2].Customer?.FirstName);

            // Update (PUT) the pending multi-customer voucher to 2 customers with revised amounts
            var updatedPayload = new Voucher
            {
                VoucherID = saved.VoucherID,
                VoucherNo = saved.VoucherNo,
                VoucherDate = saved.VoucherDate,
                VoucherType = "Receipt",
                BranchID = 1,
                Narration = "अनामत ठेव सुधारित",
                TotalAmount = 2200m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 73, DrCr = "Cr", CustomerID = 16, Amount = 1200m },
                    new VoucherDetail { LedgerID = 73, DrCr = "Cr", CustomerID = 24, Amount = 1000m },
                    new VoucherDetail { LedgerID = 158, DrCr = "Dr", CustomerID = null, Amount = 2200m }
                }
            };

            var putRes = await ctrl.PutVoucher(saved.VoucherID, updatedPayload);
            Assert.IsType<NoContentResult>(putRes);

            var afterPut = (await ctrl.GetVoucher(saved.VoucherID)).Value!;
            Assert.Equal(2200m, afterPut.TotalAmount);
            Assert.Equal(2, afterPut.VoucherDetails.Count(d => d.LedgerID == 73 && d.DrCr == "Cr"));
        }

        [Fact]
        public async Task PostVoucher_RejectsDuplicateSameCustomerUnderSameLedgerSide_AndRejectsCrossBranchCustomer()
        {
            using var db = CreateDbContext(nameof(PostVoucher_RejectsDuplicateSameCustomerUnderSameLedgerSide_AndRejectsCrossBranchCustomer));
            await SeedVoucherChartAsync(db);

            var ctrl = new VouchersController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = BuildAdminContext() };

            // 1. Duplicate CustomerID=16 twice under LedgerID=73 Cr must be rejected
            var dupCustVoucher = new Voucher
            {
                VoucherNo = "AUTO",
                VoucherDate = new DateTime(2026, 6, 30),
                VoucherType = "Receipt",
                BranchID = 1,
                TotalAmount = 2000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 73, DrCr = "Cr", CustomerID = 16, Amount = 1000m },
                    new VoucherDetail { LedgerID = 73, DrCr = "Cr", CustomerID = 16, Amount = 1000m },
                    new VoucherDetail { LedgerID = 158, DrCr = "Dr", Amount = 2000m }
                }
            };
            var dupRes = await ctrl.PostVoucher(dupCustVoucher);
            Assert.IsType<BadRequestObjectResult>(dupRes.Result);

            // 2. Cross-branch customer (CustomerID=99 belongs to Branch 2) in Branch 1 voucher must be rejected
            var crossBranchVoucher = new Voucher
            {
                VoucherNo = "AUTO",
                VoucherDate = new DateTime(2026, 6, 30),
                VoucherType = "Receipt",
                BranchID = 1,
                TotalAmount = 2000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 73, DrCr = "Cr", CustomerID = 16, Amount = 1000m },
                    new VoucherDetail { LedgerID = 73, DrCr = "Cr", CustomerID = 99, Amount = 1000m },
                    new VoucherDetail { LedgerID = 158, DrCr = "Dr", Amount = 2000m }
                }
            };
            var crossRes = await ctrl.PostVoucher(crossBranchVoucher);
            Assert.IsType<BadRequestObjectResult>(crossRes.Result);
        }
    }
}
