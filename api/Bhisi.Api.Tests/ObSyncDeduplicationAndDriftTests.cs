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
    public class ObSyncDeduplicationAndDriftTests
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

        private static OpeningBalanceReportsController CreateReportsController(AppDbContext db)
        {
            var ctrl = new OpeningBalanceReportsController(db);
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

        private static JsonElement ParseJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedCommon(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsOpeningBalanceLocked = false
            });

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता व येणी", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "ठेवी व देयता", NatureOfGroup = "Liabilities" }
            );

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "किरण", LastName = "यादव", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "संदीप", LastName = "कुंभार", Status = "Active" }
            );
        }

        [Fact]
        public async Task FdSync_Deduplicates_Legacy_CustomerOpeningBalance_Rows_And_Zeroes_Switched_Compound_Payable_Ledger()
        {
            using var db = CreateDbContext(nameof(FdSync_Deduplicates_Legacy_CustomerOpeningBalance_Rows_And_Zeroes_Switched_Compound_Payable_Ledger));
            SeedCommon(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 46, LedgerName = "बचत ठेव", GroupID = 2, AccountType = "Saving" },
                new Ledger { LedgerID = 48, LedgerName = "मुदत बंद ठेव", GroupID = 2, AccountType = "FD" },
                new Ledger { LedgerID = 50, LedgerName = "दामदुप्पट ठेव", GroupID = 2, AccountType = "FD" },
                new Ledger { LedgerID = 114, LedgerName = "देणे मुदत बंद ठेव व्याज", GroupID = 2, AccountType = "General" },
                new Ledger { LedgerID = 115, LedgerName = "देणे दामदुप्पट ठेव व्याज", GroupID = 2, AccountType = "General" }
            );

            db.SavingInterestSettings.Add(new SavingInterestSetting
            {
                SettingID = 1,
                SchemeName = "नियमित बचत",
                SavingLiabilityLedgerID = 46
            });
            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 1,
                BranchID = 1,
                CustomerID = 2,
                LedgerID = 46,
                AccountNo = "001-101-0000001-5",
                OpeningDate = new DateTime(2025, 1, 1),
                OpeningBalance = 25000m,
                CurrentBalance = 25000m,
                IsLegacyAccount = true,
                Status = "Active"
            });

            // Scheme 1 & Scheme 5 both 'On Interest' (compound capitalized onto Liability Ledger 48 & 50)
            db.FdSchemes.AddRange(
                new FdScheme { FdSchemeID = 1, SchemeName = "मुदतबंद ठेव", FdLiabilityLedgerID = 48, InterestPayableLedgerID = 114, InterestPostingMethod = "On Interest" },
                new FdScheme { FdSchemeID = 5, SchemeName = "दामदुप्पट ठेव योजना", FdLiabilityLedgerID = 50, InterestPayableLedgerID = 115, InterestPostingMethod = "On Interest" }
            );

            db.FdAccounts.AddRange(
                new FdAccount
                {
                    FdAccountID = 1,
                    BranchID = 1,
                    CustomerID = 1,
                    FdSchemeID = 1,
                    AccountNo = "001-401-0000001-1",
                    OpeningDate = new DateTime(2024, 6, 1),
                    MaturityDate = new DateTime(2027, 6, 1),
                    DepositAmount = 100000m,
                    LegacyAccruedInt = 12000m,
                    IsLegacyAccount = true,
                    Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 2,
                    BranchID = 1,
                    CustomerID = 1,
                    FdSchemeID = 5,
                    AccountNo = "001-405-0000001-9",
                    OpeningDate = new DateTime(2023, 4, 1),
                    MaturityDate = new DateTime(2029, 4, 1),
                    DepositAmount = 50000m,
                    LegacyAccruedInt = 15000m,
                    IsLegacyAccount = true,
                    Status = "Active"
                }
            );

            // Simulate Padvalwadi pre-fix state:
            // Co-existing 'CustomerOpeningBalance' + 'FD' duplicate rows on Ledger 48 & 50,
            // plus leftover stale 'CustomerOpeningBalance' row on Ledger 115 from before Scheme 5 was switched to 'On Interest',
            // plus a Saving row on Ledger 46 that MUST NOT be touched!
            db.CustomerOpeningBalances.AddRange(
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 1, CustomerID = 1, BranchID = 1, LedgerID = 48, Amount = 100000m, BalanceType = "Cr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 2, CustomerID = 1, BranchID = 1, LedgerID = 48, Amount = 112000m, BalanceType = "Cr", SourceModule = "FD" },
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 3, CustomerID = 1, BranchID = 1, LedgerID = 50, Amount = 50000m, BalanceType = "Cr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 4, CustomerID = 1, BranchID = 1, LedgerID = 50, Amount = 65000m, BalanceType = "Cr", SourceModule = "FD" },
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 5, CustomerID = 1, BranchID = 1, LedgerID = 115, Amount = 15000m, BalanceType = "Cr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 6, CustomerID = 2, BranchID = 1, LedgerID = 46, Amount = 25000m, BalanceType = "Cr", SourceModule = "CustomerOpeningBalance" }
            );

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 48, FinancialYearID = 1, OpeningBalance = 212000m, OpeningBalanceType = "Cr", Remarks = "मुदत ठेव सुरुवातीची शिल्लक व साचलेले व्याज सिंक" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 50, FinancialYearID = 1, OpeningBalance = 115000m, OpeningBalanceType = "Cr", Remarks = "मुदत ठेव सुरुवातीची शिल्लक व साचलेले व्याज सिंक" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 115, FinancialYearID = 1, OpeningBalance = 15000m, OpeningBalanceType = "Cr", Remarks = "Auto-migrated from legacy ledger opening balance to Head Office" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 46, FinancialYearID = 1, OpeningBalance = 25000m, OpeningBalanceType = "Cr", Remarks = "बचत सुरुवातीची शिल्लक सिंक" }
            );

            await db.SaveChangesAsync();

            var syncRes = await FdOpeningBalanceSyncHelper.SyncAllFdOpeningBalancesAsync(db);
            Assert.True(syncRes.Success);

            var cob48 = await db.CustomerOpeningBalances.Where(c => c.LedgerID == 48).ToListAsync();
            var cob50 = await db.CustomerOpeningBalances.Where(c => c.LedgerID == 50).ToListAsync();
            var cob115 = await db.CustomerOpeningBalances.Where(c => c.LedgerID == 115).ToListAsync();
            var cob46 = await db.CustomerOpeningBalances.Where(c => c.LedgerID == 46).ToListAsync();

            Assert.Single(cob48);
            Assert.Equal("FD", cob48[0].SourceModule);
            Assert.Equal(112000m, cob48[0].Amount);

            Assert.Single(cob50);
            Assert.Equal("FD", cob50[0].SourceModule);
            Assert.Equal(65000m, cob50[0].Amount);

            Assert.Empty(cob115);
            Assert.Single(cob46); // Saving row untouched!
            Assert.Equal(25000m, cob46[0].Amount);

            var gl48 = await db.BranchLedgerOpeningBalances.FirstAsync(b => b.LedgerID == 48);
            var gl50 = await db.BranchLedgerOpeningBalances.FirstAsync(b => b.LedgerID == 50);
            var gl115 = await db.BranchLedgerOpeningBalances.FirstAsync(b => b.LedgerID == 115);

            Assert.Equal(112000m, gl48.OpeningBalance);
            Assert.Equal(65000m, gl50.OpeningBalance);
            Assert.Equal(0m, gl115.OpeningBalance);

            var ctrl = CreateReportsController(db);
            var summary = ParseJson(await ctrl.GetSummary(1, 1, null));
            var fdCard = summary.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "fd");
            Assert.Equal(177000m, fdCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, fdCard.GetProperty("difference").GetDecimal());
            Assert.True(fdCard.GetProperty("isMatched").GetBoolean());
            Assert.True(fdCard.GetProperty("isInterestMatched").GetBoolean());
        }

        [Fact]
        public async Task RdSync_Deduplicates_Legacy_CustomerOpeningBalance_Rows_While_Preserving_Shared_Fd_Payable()
        {
            using var db = CreateDbContext(nameof(RdSync_Deduplicates_Legacy_CustomerOpeningBalance_Rows_While_Preserving_Shared_Fd_Payable));
            SeedCommon(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 49, LedgerName = "आवर्ती ठेव", GroupID = 2, AccountType = "RD" },
                new Ledger { LedgerID = 120, LedgerName = "देणे सभासद ठेव व्याज", GroupID = 2, AccountType = "General" }
            );

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeName = "मुदत ठेव",
                FdLiabilityLedgerID = 48,
                InterestPayableLedgerID = 120,
                InterestPostingMethod = "On Principal"
            });

            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 1,
                SchemeName = "नियमित आवर्ती ठेव",
                RdLiabilityLedgerID = 49,
                InterestPayableLedgerID = 120
            });

            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                RdSchemeID = 1,
                AccountNo = "001-301-0000001-2",
                OpeningDate = new DateTime(2025, 4, 1),
                MaturityDate = new DateTime(2027, 4, 1),
                InstallmentAmount = 1000m,
                DurationMonths = 24,
                InterestRate = 8m,
                MaturityAmount = 26000m,
                TotalDepositedAmount = 12000m,
                LegacyAccruedInt = 500m,
                IsLegacyAccount = true,
                Status = "Active"
            });

            // Duplicate 'CustomerOpeningBalance' + 'RD' on dedicated RD Liability Ledger 49,
            // plus an FD customer's 'FD' row on shared Payable Ledger 120
            db.CustomerOpeningBalances.AddRange(
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 1, CustomerID = 1, BranchID = 1, LedgerID = 49, Amount = 12000m, BalanceType = "Cr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 2, CustomerID = 1, BranchID = 1, LedgerID = 49, Amount = 12000m, BalanceType = "Cr", SourceModule = "RD" },
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 3, CustomerID = 2, BranchID = 1, LedgerID = 120, Amount = 3400m, BalanceType = "Cr", SourceModule = "FD" }
            );

            await db.SaveChangesAsync();

            var rdCtrl = new RdAccountsController(db);
            var res = await rdCtrl.SyncRdOpeningBalances();
            Assert.IsType<OkObjectResult>(res);

            var cob49 = await db.CustomerOpeningBalances.Where(c => c.LedgerID == 49).ToListAsync();
            Assert.Single(cob49);
            Assert.Equal("RD", cob49[0].SourceModule);
            Assert.Equal(12000m, cob49[0].Amount);

            var gl49 = await db.BranchLedgerOpeningBalances.FirstAsync(b => b.LedgerID == 49);
            Assert.Equal(12000m, gl49.OpeningBalance); // Not doubled to 24,000!

            var cob120 = await db.CustomerOpeningBalances.Where(c => c.LedgerID == 120).ToListAsync();
            Assert.Equal(2, cob120.Count);
            Assert.Contains(cob120, c => c.CustomerID == 2 && c.SourceModule == "FD" && c.Amount == 3400m);
            Assert.Contains(cob120, c => c.CustomerID == 1 && c.SourceModule == "RD" && c.Amount == 500m);
        }

        [Fact]
        public async Task LoanGlSync_Backfills_OpeningSnapshot_Refreshes_Stale_Principal_And_Preserves_AutoMigrated_Manual_Interest_Gl()
        {
            using var db = CreateDbContext(nameof(LoanGlSync_Backfills_OpeningSnapshot_Refreshes_Stale_Principal_And_Preserves_AutoMigrated_Manual_Interest_Gl));
            SeedCommon(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 232, LedgerName = "मुदत ठेव तारण कर्जे", GroupID = 1, AccountType = "Loan" },
                new Ledger { LedgerID = 246, LedgerName = "येणे व्याज कर्जावरील", GroupID = 1, AccountType = "General" }
            );

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 4,
                LoanCode = "LN04",
                LoanType = "ठेव तारण",
                InterestRate = 11m,
                LoanLedgerID = 232,
                ReceivableInterestLedgerID = 246
            });

            // Simulate post-01/04 collection having lowered PrincipalBalance from 94,53,401 -> 84,06,265 before OpeningPrincipalBalance was backfilled
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 10,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 4,
                LoanAccountNo = "001-204-0000010-3",
                SanctionedAmount = 10000000m,
                OpeningDate = new DateTime(2025, 5, 10),
                MaturityDate = new DateTime(2027, 5, 10),
                IsOpeningBalance = true,
                PrincipalBalance = 8406265m,
                OpeningPrincipalBalance = null,
                InterestBalance = 0m,
                OpeningInterestBalance = null,
                OverdueInterestBalance = 0m,
                OpeningOverdueInterestBalance = null,
                Status = "Active"
            });

            db.AuditLogs.Add(new AuditLog
            {
                AuditLogID = 1,
                UserID = 1,
                Username = "admin",
                Action = "LOAN_OPENING_BALANCE_CREATED",
                EntityName = "LoanAccount",
                EntityID = "10",
                Timestamp = new DateTime(2026, 4, 2),
                Details = "Loan Opening Balance Created. Payload: {\"PrincipalBalance\":9453401,\"PurePrincipalBalance\":9453401,\"CapitalizedInterestAmount\":0,\"InterestBalance\":0,\"OverdueInterestBalance\":0}",
                Status = "Success"
            });

            // Ledger 232 has stale auto-synced principal (84,06,265 Dr);
            // Ledger 246 has Bambavade-style legacy manual Balance Sheet row ('Auto-migrated...') of 18,44,534 Dr while LoanAccounts interest = 0!
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance
                {
                    BranchID = 1,
                    LedgerID = 232,
                    FinancialYearID = 1,
                    OpeningBalance = 8406265m,
                    OpeningBalanceType = "Dr",
                    Remarks = "कर्ज सुरुवातीची शिल्लक सिंक"
                },
                new BranchLedgerOpeningBalance
                {
                    BranchID = 1,
                    LedgerID = 246,
                    FinancialYearID = 1,
                    OpeningBalance = 1844534m,
                    OpeningBalanceType = "Dr",
                    Remarks = "Auto-migrated from legacy ledger opening balance to Head Office"
                }
            );

            await db.SaveChangesAsync();

            Assert.False(BranchLedgerBalanceHelper.IsAutoSyncRemark("Auto-migrated from legacy ledger opening balance to Head Office"));

            var loanCtrl = new LoanAccountsController(db);
            var syncRes = await loanCtrl.SyncAllGlOpeningBalances();
            Assert.IsType<OkObjectResult>(syncRes);

            var gl232 = await db.BranchLedgerOpeningBalances.FirstAsync(b => b.LedgerID == 232);
            var gl246 = await db.BranchLedgerOpeningBalances.FirstAsync(b => b.LedgerID == 246);

            Assert.Equal(9453401m, gl232.OpeningBalance); // Updated to true 31/03 OpeningPrincipalBalance!
            Assert.Equal(1844534m, gl246.OpeningBalance); // Manual legacy Balance Sheet row 100% preserved!
        }

        [Fact]
        public async Task SummaryReport_Surfaces_MissingBalanceSheetHints_When_OpeningTrialBalance_Unbalanced()
        {
            using var db = CreateDbContext(nameof(SummaryReport_Surfaces_MissingBalanceSheetHints_When_OpeningTrialBalance_Unbalanced));
            SeedCommon(db);

            db.Ledgers.Add(new Ledger { LedgerID = 48, LedgerName = "मुदत बंद ठेव", GroupID = 2, AccountType = "FD" });
            db.FdSchemes.Add(new FdScheme { FdSchemeID = 1, SchemeName = "मुदत ठेव", FdLiabilityLedgerID = 48, InterestPostingMethod = "On Principal" });
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 1,
                BranchID = 1,
                CustomerID = 1,
                FdSchemeID = 1,
                AccountNo = "001-401-0000001-1",
                OpeningDate = new DateTime(2025, 1, 1),
                MaturityDate = new DateTime(2027, 1, 1),
                DepositAmount = 500000m,
                IsLegacyAccount = true,
                Status = "Active"
            });

            // Only Cr liability entered; Dr side (Cash, Bank, Loans, Investments, Deadstock) & Reserve Funds still ₹0
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1,
                LedgerID = 48,
                FinancialYearID = 1,
                OpeningBalance = 500000m,
                OpeningBalanceType = "Cr",
                Remarks = "मुदत ठेव सुरुवातीची शिल्लक सिंक"
            });

            await db.SaveChangesAsync();

            var ctrl = CreateReportsController(db);
            var summary = ParseJson(await ctrl.GetSummary(1, 1, null));
            var tb = summary.GetProperty("trialBalanceCheck");

            Assert.False(tb.GetProperty("isBalanced").GetBoolean());
            Assert.Contains("नावे (Dr / मालमत्ता)", tb.GetProperty("shortfallSummary").GetString());

            var hints = tb.GetProperty("missingBalanceSheetHints").EnumerateArray().Select(x => x.GetString() ?? "").ToList();
            Assert.Contains(hints, h => h.Contains("रोख शिल्लक"));
            Assert.Contains(hints, h => h.Contains("बँक शिल्लक"));
            Assert.Contains(hints, h => h.Contains("कर्ज येणे बाकी"));
            Assert.Contains(hints, h => h.Contains("गुंतवणूक"));
            Assert.Contains(hints, h => h.Contains("डेडस्टॉक"));
            Assert.Contains(hints, h => h.Contains("राखीव निधी"));
        }
    }
}
