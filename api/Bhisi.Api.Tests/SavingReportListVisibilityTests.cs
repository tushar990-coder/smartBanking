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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class SavingReportListVisibilityTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"SavingReportListVisibility_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateUserContext(string role, int branchId, string businessDate)
        {
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString()),
                new Claim("BusinessDate", businessDate)
            };
            var identity = new ClaimsIdentity(claims, "TestAuth");
            var httpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) };
            httpContext.Request.Headers["X-Business-Date"] = businessDate;
            return new ControllerContext { HttpContext = httpContext };
        }

        [Fact]
        public async Task GetSavingAccountMasters_IgnoreSessionCutoff_IncludesFutureOpeningDate_ZeroBranch_AndNormalizesBlankStatus()
        {
            using var db = CreateContext();

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "बांबवडे शाखा", BranchType = "Branch", IsActive = true }
            );

            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupName = "बचत ठेवी", NatureOfGroup = "Liabilities" });
            db.Ledgers.Add(new Ledger { LedgerID = 46, LedgerName = "सेव्हिंग ठेव", GroupID = 1, AccountType = "Savings", IsActive = true });
            db.SavingInterestSettings.Add(new SavingInterestSetting
            {
                SettingID = 1,
                SchemeCode = "101",
                SchemeName = "सर्वसाधारण बचत ठेव",
                InterestRate = 4.0m,
                SavingLiabilityLedgerID = 46,
                LedgerID = 46,
                EffectiveDate = new DateTime(2025, 4, 1)
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF002224", FirstName = "सीमा", LastName = "जाधव", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000010", FirstName = "अनिल", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 3, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000002", FirstName = "रमेश", LastName = "कदम", Status = "Active" },
                new Customer { CustomerID = 4, BranchID = 2, HomeBranchID = 2, CIFNo = "CIF000100", FirstName = "सुरेश", LastName = "माने", Status = "Active" }
            );

            db.SavingAccountMasters.AddRange(
                // Future opening date + blank status + lower AccountNo (should appear last in CIF sort!)
                new SavingAccountMaster
                {
                    SavingAccountID = 1,
                    BranchID = 1,
                    CustomerID = 1,
                    AccountNo = "00110100000121",
                    LedgerID = 46,
                    SavingSchemeID = 1,
                    OpeningDate = DateTime.Today.AddDays(15),
                    CurrentBalance = 2490m,
                    Status = ""
                },
                // Legacy BranchID = 0 + lowercase status
                new SavingAccountMaster
                {
                    SavingAccountID = 2,
                    BranchID = 0,
                    CustomerID = 2,
                    AccountNo = "00110100000501",
                    LedgerID = 46,
                    SavingSchemeID = 1,
                    OpeningDate = new DateTime(2026, 3, 31),
                    CurrentBalance = 1500m,
                    Status = "active"
                },
                // Highest AccountNo but lowest CIF (should appear FIRST in CIF sort!)
                new SavingAccountMaster
                {
                    SavingAccountID = 3,
                    BranchID = 1,
                    CustomerID = 3,
                    AccountNo = "00110100000909",
                    LedgerID = 46,
                    SavingSchemeID = 1,
                    OpeningDate = new DateTime(2026, 3, 10),
                    CurrentBalance = 5000m,
                    Status = "Active"
                },
                // Branch 2 account (must stay isolated from Branch 1 and not receive BranchID=0)
                new SavingAccountMaster
                {
                    SavingAccountID = 4,
                    BranchID = 2,
                    CustomerID = 4,
                    AccountNo = "00210100000011",
                    LedgerID = 46,
                    SavingSchemeID = 1,
                    OpeningDate = new DateTime(2026, 3, 10),
                    CurrentBalance = 3000m,
                    Status = "Active"
                }
            );

            await db.SaveChangesAsync();

            var controller = new SavingAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1, businessDate: "2026-03-13")
            };

            // 1. Main Branch (1) with ignoreSessionCutoff=true, sortBy=cif
            var resB1 = await controller.GetSavingAccountMasters(branchId: 1, ignoreSessionCutoff: true, sortBy: "cif");
            var okB1 = Assert.IsType<OkObjectResult>(resB1.Result);
            var jsonB1 = JsonSerializer.SerializeToElement(okB1.Value);
            Assert.Equal(3, jsonB1.GetArrayLength());

            var cifListB1 = jsonB1.EnumerateArray().Select(e => e.GetProperty("CIFNo").GetString()).ToList();
            Assert.Equal(new[] { "CIF000002", "CIF000010", "CIF002224" }, cifListB1);

            var statusListB1 = jsonB1.EnumerateArray().Select(e => e.GetProperty("Status").GetString()).ToList();
            Assert.All(statusListB1, st => Assert.Equal("Active", st));

            // 2. Branch 2 must see ONLY its own account (no BranchID=0 leak)
            var resB2 = await controller.GetSavingAccountMasters(branchId: 2, ignoreSessionCutoff: true, sortBy: "cif");
            var okB2 = Assert.IsType<OkObjectResult>(resB2.Result);
            var jsonB2 = JsonSerializer.SerializeToElement(okB2.Value);
            Assert.Equal(1, jsonB2.GetArrayLength());
            Assert.Equal("CIF000100", jsonB2[0].GetProperty("CIFNo").GetString());
        }
    }
}
