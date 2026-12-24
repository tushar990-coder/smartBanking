using System;
using System.Collections.Generic;
using System.Security.Claims;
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
    public class RdPrematureCloseSerializationTests
    {
        private static readonly JsonSerializerOptions AspNetCamelCase = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        };

        private static AppDbContext CreateContext(string name)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"{name}_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ClaimsPrincipal BuildAdminPrincipal()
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
            return new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"));
        }

        private static async Task SeedRdBaseAsync(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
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
                DefaultCashLedgerID = 158,
                IsActive = true
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "ठेवी", NatureOfGroup = "Liabilities", IsActive = true },
                new AccountGroup { GroupID = 31, GroupName = "हातावरील रोख शिल्लक", NatureOfGroup = "Assets", IsActive = true }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 49, GroupID = 1, LedgerCode = "49", LedgerName = "मेंबर आरडी ठेव", AccountType = "Recurring Deposit", IsActive = true },
                new Ledger { LedgerID = 158, GroupID = 31, LedgerCode = "158", LedgerName = "हाता. रोख शिल्लक मेन शाखा", AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 48, GroupID = 1, LedgerCode = "48", LedgerName = "मुदत ठेव", AccountType = "Fixed Deposit", IsActive = true }
            );
            db.Customers.Add(new Customer
            {
                CustomerID = 1263,
                BranchID = 1,
                CIFNo = "CIF001263",
                FirstName = "मंगल",
                LastName = "कुंभार",
                Status = "Active"
            });
            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 3,
                SchemeCode = "503",
                SchemeName = "रिकारींग ठेव - 12 महीने",
                DurationMonths = 12,
                InterestRate = 10m,
                PrematurePenaltyRate = 0m,
                RdLiabilityLedgerID = 49
            });
            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeCode = "401",
                SchemeName = "मुदत ठेव - 12 महीने",
                DurationMonths = 12,
                InterestRate = 8m,
                InterestType = "Cumulative",
                FdLiabilityLedgerID = 48
            });
            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 35,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                RdSchemeID = 3,
                CustomerID = 1263,
                AccountNo = "001-503-0000035-6",
                OpeningDate = new DateTime(2025, 3, 13),
                MaturityDate = new DateTime(2026, 3, 13),
                InstallmentAmount = 1500m,
                DurationMonths = 12,
                InterestRate = 10m,
                TotalPaidInstallments = 2,
                TotalDepositedAmount = 3000m,
                Status = "Active"
            });
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task RdPrematureClose_SerializesCleanlyWithCamelCasePolicy()
        {
            await using var db = CreateContext(nameof(RdPrematureClose_SerializesCleanlyWithCamelCasePolicy));
            await SeedRdBaseAsync(db);

            var res = await RdClosureSettlementHelper.ExecutePrematureCloseAsync(
                db,
                BuildAdminPrincipal(),
                id: 35,
                closureDate: new DateTime(2026, 6, 1),
                customPrematureRate: null,
                paymentMode: "Cash",
                bankLedgerId: null,
                savingAccountId: null,
                customPayoutAmount: 3000m,
                remarks: null);

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = JsonSerializer.Serialize(ok.Value, AspNetCamelCase);
            using var doc = JsonDocument.Parse(json);
            Assert.True(doc.RootElement.TryGetProperty("message", out _));
            Assert.Equal(3000m, doc.RootElement.GetProperty("netPayout").GetDecimal());
            Assert.True(doc.RootElement.GetProperty("voucherId").GetInt32() > 0);

            var updated = await db.RdAccounts.FindAsync(35);
            Assert.Equal("Closed", updated!.Status);
        }

        [Fact]
        public async Task RdRenew_SerializesCleanlyWithCamelCasePolicy()
        {
            await using var db = CreateContext(nameof(RdRenew_SerializesCleanlyWithCamelCasePolicy));
            await SeedRdBaseAsync(db);

            var res = await RdClosureSettlementHelper.ExecuteRenewAsync(
                db,
                BuildAdminPrincipal(),
                id: 35,
                targetSchemeId: 1,
                closureDate: new DateTime(2026, 6, 1),
                customPayoutAmount: 3000m,
                remarks: null);

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = JsonSerializer.Serialize(ok.Value, AspNetCamelCase);
            using var doc = JsonDocument.Parse(json);
            Assert.False(string.IsNullOrWhiteSpace(doc.RootElement.GetProperty("fdAccountNo").GetString()));
            Assert.Equal(3000m, doc.RootElement.GetProperty("transferredAmount").GetDecimal());
        }

        [Fact]
        public async Task PigmyAccounts_GetAccountsByAgent_SerializesCleanlyWithCamelCasePolicy()
        {
            await using var db = CreateContext(nameof(PigmyAccounts_GetAccountsByAgent_SerializesCleanlyWithCamelCasePolicy));
            await SeedRdBaseAsync(db);
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 1, BranchID = 1, AgentName = "एजंट १", Status = "Active" });
            db.PigmySchemes.Add(new PigmyScheme { PigmySchemeID = 1, SchemeCode = "301", SchemeName = "दैनिक ठेव", InterestRate = 4m, DurationMonths = 12 });
            db.PigmyAccounts.Add(new PigmyAccount
            {
                PigmyAccountID = 1,
                BranchID = 1,
                CustomerID = 1263,
                PigmySchemeID = 1,
                PigmyAgentID = 1,
                AccountNo = "001-301-0000001-1",
                OpeningDate = new DateTime(2026, 4, 1),
                MaturityDate = new DateTime(2027, 4, 1),
                DailyDepositAmount = 100m,
                TotalDepositedAmount = 500m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var ctrl = new PigmyAccountsController(db)
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext { User = BuildAdminPrincipal() }
                }
            };

            var res = await ctrl.GetAccountsByAgent(1);
            var ok = Assert.IsType<OkObjectResult>(res.Result);
            var json = JsonSerializer.Serialize(ok.Value, AspNetCamelCase);
            using var doc = JsonDocument.Parse(json);
            Assert.Equal(JsonValueKind.Array, doc.RootElement.ValueKind);
            Assert.Equal(1, doc.RootElement.GetArrayLength());
            Assert.Equal("001-301-0000001-1", doc.RootElement[0].GetProperty("accountNo").GetString());
        }
    }
}
