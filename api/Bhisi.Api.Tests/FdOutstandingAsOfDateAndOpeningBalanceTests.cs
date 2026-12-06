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
    public class FdOutstandingAsOfDateAndOpeningBalanceTests
    {
        private static readonly JsonSerializerOptions JsonOpts = new()
        {
            PropertyNameCaseInsensitive = true,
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

        private static ReportsController CreateController(AppDbContext db)
        {
            var ctrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("IsHeadOffice", "true")
            };
            ctrl.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
            return ctrl;
        }

        private static async Task SeedBaseFdDataAsync(AppDbContext db)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "HO",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.Customers.Add(new Customer
            {
                CustomerID = 10,
                CIFNo = "CIF0010",
                BranchID = 1,
                FirstName = "राजेश",
                LastName = "पाटील",
                MobileNo = "9876543210"
            });

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeCode = "FD-COMP",
                SchemeName = "दामदुप्पट मुदतबंद ठेव",
                InterestPostingMethod = "On Interest",
                InterestType = "Cumulative",
                InterestPayoutFrequency = "At Maturity",
                IsActive = true
            });

            // 1. Legacy Opening Balance FD #1: opened 2025-01-10, closed later on 2026-07-15
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 101,
                BranchID = 1,
                CustomerID = 10,
                FdSchemeID = 1,
                AccountNo = "00100100001011",
                LegacyAccountNumber = "OLD-101",
                OpeningDate = new DateTime(2025, 1, 10),
                DepositAmount = 50000m,
                InterestRate = 9.0m,
                MaturityDate = new DateTime(2027, 1, 10),
                MaturityAmount = 60000m,
                IsLegacyAccount = true,
                LegacyAccruedInt = 4000m,
                LastInterestPostingDate = new DateTime(2026, 3, 31),
                Status = "Closed",
                ModifiedDate = new DateTime(2026, 7, 15)
            });

            // 2. Legacy Opening Balance FD #2: opened 2025-06-01, still Active, plus post-cutoff interest on 2026-09-30
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 102,
                BranchID = 1,
                CustomerID = 10,
                FdSchemeID = 1,
                AccountNo = "00100100001022",
                LegacyAccountNumber = "OLD-102",
                OpeningDate = new DateTime(2025, 6, 1),
                DepositAmount = 30000m,
                InterestRate = 8.5m,
                MaturityDate = new DateTime(2028, 6, 1),
                MaturityAmount = 38000m,
                IsLegacyAccount = true,
                LegacyAccruedInt = 1500m,
                LastInterestPostingDate = new DateTime(2026, 3, 31),
                Status = "Active"
            });

            // 3. New CBS FD #3: opened AFTER 2026-04-01 (on 2026-05-20)
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 103,
                BranchID = 1,
                CustomerID = 10,
                FdSchemeID = 1,
                AccountNo = "00100100001033",
                OpeningDate = new DateTime(2026, 5, 20),
                DepositAmount = 25000m,
                InterestRate = 8.0m,
                MaturityDate = new DateTime(2027, 5, 20),
                MaturityAmount = 27000m,
                IsLegacyAccount = false,
                LegacyAccruedInt = 0m,
                Status = "Active"
            });

            // Close transaction for FD #1 on 2026-07-15
            db.FdTransactions.Add(new FdTransaction
            {
                FdTransactionID = 1,
                BranchID = 1,
                FdAccountID = 101,
                TransactionDate = new DateTime(2026, 7, 15),
                TransactionType = "Premature_Close",
                DebitCredit = "Dr",
                Amount = 54000m
            });

            // Post-cutoff interest accrual for FD #2 on 2026-09-30 (must NOT appear as of 2026-04-01, MUST appear as of 2026-10-15)
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 500,
                BranchID = 1,
                VoucherNo = "JV-FD-INT-500",
                VoucherDate = new DateTime(2026, 9, 30),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 2000m
            });
            db.FdInterestAccruals.Add(new FdInterestAccrual
            {
                AccrualID = 1,
                BranchID = 1,
                FdAccountID = 102,
                VoucherID = 500,
                AccrualDate = new DateTime(2026, 9, 30),
                CalculatedDays = 183,
                InterestAmount = 2000m,
                IsPosted = true,
                PostingTarget = "Principal"
            });

            await db.SaveChangesAsync();
        }

        private static List<JsonElement> DeserializeRows(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.EnumerateArray().Select(e => e.Clone()).ToList();
        }

        [Fact]
        public async Task FdOutstanding_AsOfDate_ReconstructsHistoricalBalancesAndExcludesFutureOpeningsAndAccruals()
        {
            using var db = CreateDbContext(nameof(FdOutstanding_AsOfDate_ReconstructsHistoricalBalancesAndExcludesFutureOpeningsAndAccruals));
            await SeedBaseFdDataAsync(db);
            var ctrl = CreateController(db);

            // As of 2026-04-01: FD #1 (closed later on 2026-07-15) & FD #2 are live; FD #3 (opened 2026-05-20) is excluded
            var aprilRows = DeserializeRows(await ctrl.GetFdOutstanding(branchID: 1, fdSchemeID: null, asOfDate: new DateTime(2026, 4, 1)));
            Assert.Equal(2, aprilRows.Count);

            var fd1 = aprilRows.Single(r => r.GetProperty("FdAccountID").GetInt32() == 101);
            Assert.True(fd1.GetProperty("IsLegacyAccount").GetBoolean());
            Assert.Equal("Active", fd1.GetProperty("StatusAsOfDate").GetString());
            Assert.Equal("Closed", fd1.GetProperty("CurrentStatus").GetString());
            Assert.Equal("2026-07-15", fd1.GetProperty("ExitDate").GetString());
            Assert.Equal(4000m, fd1.GetProperty("PostedInterest").GetDecimal());
            Assert.Equal(54000m, fd1.GetProperty("TotalOutstandingWithInterest").GetDecimal());

            var fd2April = aprilRows.Single(r => r.GetProperty("FdAccountID").GetInt32() == 102);
            // Only ₹1,500 legacy accrued interest as of 2026-04-01; ₹2,000 accrual on 2026-09-30 is NOT included yet
            Assert.Equal(1500m, fd2April.GetProperty("PostedInterest").GetDecimal());
            Assert.Equal(31500m, fd2April.GetProperty("TotalOutstandingWithInterest").GetDecimal());

            // As of 2026-10-15: FD #1 is closed (excluded), FD #2 includes ₹1,500 + ₹2,000 = ₹3,500 interest, and FD #3 is included
            var octRows = DeserializeRows(await ctrl.GetFdOutstanding(branchID: 1, fdSchemeID: null, asOfDate: new DateTime(2026, 10, 15)));
            Assert.Equal(2, octRows.Count);
            Assert.DoesNotContain(octRows, r => r.GetProperty("FdAccountID").GetInt32() == 101);

            var fd2Oct = octRows.Single(r => r.GetProperty("FdAccountID").GetInt32() == 102);
            Assert.Equal(3500m, fd2Oct.GetProperty("PostedInterest").GetDecimal());
            Assert.Equal(33500m, fd2Oct.GetProperty("TotalOutstandingWithInterest").GetDecimal());

            var fd3Oct = octRows.Single(r => r.GetProperty("FdAccountID").GetInt32() == 103);
            Assert.False(fd3Oct.GetProperty("IsLegacyAccount").GetBoolean());
            Assert.Equal(25000m, fd3Oct.GetProperty("TotalOutstandingWithInterest").GetDecimal());
        }

        [Fact]
        public async Task FdOutstanding_SourceFilter_SeparatesOpeningBalanceListAndNewAccounts_AndSupportsFullOpeningHistory()
        {
            using var db = CreateDbContext(nameof(FdOutstanding_SourceFilter_SeparatesOpeningBalanceListAndNewAccounts_AndSupportsFullOpeningHistory));
            await SeedBaseFdDataAsync(db);
            var ctrl = CreateController(db);

            // Live Opening Balance list as of 2026-10-15 -> only FD #2
            var liveObRows = DeserializeRows(await ctrl.GetFdOutstanding(
                branchID: 1, fdSchemeID: null, asOfDate: new DateTime(2026, 10, 15),
                sourceFilter: "OPENING_BALANCE", includeAllOpeningHistory: false));
            Assert.Single(liveObRows);
            Assert.Equal(102, liveObRows[0].GetProperty("FdAccountID").GetInt32());

            // Complete Opening Balance list (including closed) as of 2026-10-15 -> FD #1 (Closed) + FD #2 (Active)
            var fullObRows = DeserializeRows(await ctrl.GetFdOutstanding(
                branchID: 1, fdSchemeID: null, asOfDate: new DateTime(2026, 10, 15),
                sourceFilter: "OPENING_BALANCE", includeAllOpeningHistory: true));
            Assert.Equal(2, fullObRows.Count);
            Assert.Equal("Closed", fullObRows.Single(r => r.GetProperty("FdAccountID").GetInt32() == 101).GetProperty("StatusAsOfDate").GetString());
            Assert.Equal("Active", fullObRows.Single(r => r.GetProperty("FdAccountID").GetInt32() == 102).GetProperty("StatusAsOfDate").GetString());

            // New CBS accounts only as of 2026-10-15 -> only FD #3
            var newRows = DeserializeRows(await ctrl.GetFdOutstanding(
                branchID: 1, fdSchemeID: null, asOfDate: new DateTime(2026, 10, 15),
                sourceFilter: "NEW_ONLY"));
            Assert.Single(newRows);
            Assert.Equal(103, newRows[0].GetProperty("FdAccountID").GetInt32());
        }

        [Fact]
        public async Task FdMigrated_SupportsAsOfDateAndOnlyLiveFilter()
        {
            using var db = CreateDbContext(nameof(FdMigrated_SupportsAsOfDateAndOnlyLiveFilter));
            await SeedBaseFdDataAsync(db);
            var ctrl = CreateController(db);

            // Live migrated accounts as of 2026-04-01 -> FD #1 & FD #2
            var liveApril = DeserializeRows(await ctrl.GetFdMigratedReport(
                branchID: 1, fromDate: null, toDate: null, fdSchemeID: null,
                asOfDate: new DateTime(2026, 4, 1), onlyLiveAsOfDate: true));
            Assert.Equal(2, liveApril.Count);

            // Live migrated accounts as of 2026-10-15 -> only FD #2
            var liveOct = DeserializeRows(await ctrl.GetFdMigratedReport(
                branchID: 1, fromDate: null, toDate: null, fdSchemeID: null,
                asOfDate: new DateTime(2026, 10, 15), onlyLiveAsOfDate: true));
            Assert.Single(liveOct);
            Assert.Equal(102, liveOct[0].GetProperty("FdAccountID").GetInt32());
        }
    }
}
