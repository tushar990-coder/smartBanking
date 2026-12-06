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
    public class ObPigmyModuleParityTests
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

        private static PigmyAccountsController CreatePigmyController(AppDbContext db)
            => new PigmyAccountsController(db) { ControllerContext = CreateHoControllerContext() };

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

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "रोकड व कर्जे", NatureOfGroup = "Assets", DisplayOrder = 1 },
                new AccountGroup { GroupID = 2, GroupCode = "L1", GroupName = "ठेवी व तरतूद", NatureOfGroup = "Liabilities", DisplayOrder = 2 },
                new AccountGroup { GroupID = 3, GroupCode = "E1", GroupName = "खर्च", NatureOfGroup = "Expenses", DisplayOrder = 3 }
            );

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF0001", FirstName = "संतोष", LastName = "जाधव", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF0002", FirstName = "अर्चना", LastName = "पाटील", Status = "Active" }
            );
        }

        [Fact]
        public async Task Bambavade_TransactionBackedOpening_MatchesAcrossReport_GlSync_AndMasterReconciliation()
        {
            using var db = CreateDbContext(nameof(Bambavade_TransactionBackedOpening_MatchesAcrossReport_GlSync_AndMasterReconciliation));
            SeedBaseEnvironment(db);

            db.Ledgers.Add(new Ledger { LedgerID = 47, LedgerCode = "47", LedgerName = "पिग्मी ठेव", GroupID = 2, AccountType = "Pigmy", IsActive = true });
            db.PigmySchemes.Add(new PigmyScheme
            {
                PigmySchemeID = 1,
                SchemeCode = "301",
                SchemeName = "पिग्मी ठेव",
                DurationMonths = 12,
                InterestRate = 5m,
                PigmyLiabilityLedgerID = 47,
                Status = "Active"
            });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 1, BranchID = 1, AgentName = "एजंट अ", Status = "Active" });

            // Account 1: Explicit PigmyOpeningBalances = ₹26,54,161
            // Account 2 (Bambavade 00130100008478 / Legacy 2379): NO PigmyOpeningBalances row, but approved 31/03/2026 deposit = ₹4,000!
            db.PigmyAccounts.AddRange(
                new PigmyAccount
                {
                    PigmyAccountID = 101,
                    BranchID = 1,
                    CustomerID = 1,
                    PigmySchemeID = 1,
                    PigmyAgentID = 1,
                    AccountNo = "00130100000001",
                    LegacyAccountNumber = "1",
                    OpeningDate = new DateTime(2025, 6, 1),
                    MaturityDate = new DateTime(2026, 6, 1),
                    TotalDepositedAmount = 2654161m,
                    Status = "Active"
                },
                new PigmyAccount
                {
                    PigmyAccountID = 102,
                    BranchID = 1,
                    CustomerID = 2,
                    PigmySchemeID = 1,
                    PigmyAgentID = 1,
                    AccountNo = "00130100008478",
                    LegacyAccountNumber = "2379",
                    OpeningDate = new DateTime(2026, 3, 31),
                    MaturityDate = new DateTime(2027, 3, 31),
                    TotalDepositedAmount = 4000m,
                    Status = "Active"
                }
            );
            db.PigmyOpeningBalances.Add(new PigmyOpeningBalance
            {
                PigmyOpeningBalanceID = 1,
                PigmyAccountID = 101,
                FinancialYear = "2026-27",
                AsOfDate = new DateTime(2026, 3, 31),
                MigratedBalanceAmount = 2654161m,
                IsPostedToLedger = true
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 501,
                BranchID = 1,
                VoucherNo = "RV-PG-2379",
                VoucherType = "Receipt",
                VoucherDate = new DateTime(2026, 3, 31),
                TotalAmount = 4000m,
                Status = "Approved"
            });
            db.PigmyTransactions.Add(new PigmyTransaction
            {
                PigmyTransactionID = 501,
                PigmyAccountID = 102,
                TransactionDate = new DateTime(2026, 3, 31),
                ValueDate = new DateTime(2026, 3, 31),
                TransactionType = "DEPOSIT",
                CrAmount = 4000m,
                DrAmount = 0m,
                BalanceAmount = 4000m,
                ReferenceId = "RV-PG-2379",
                Narration = "31/03 Deposit"
            });
            await db.SaveChangesAsync();

            // 1. Run GL Sync -> MUST sync ₹26,54,161 + ₹4,000 = ₹26,58,161.00 to Ledger 47!
            await PigmyOpeningQueryHelper.SyncPigmySchemeGlOpeningBalanceAsync(db, 1);
            var glRow = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.LedgerID == 47 && b.BranchID == 1);
            Assert.Equal(2658161m, glRow.OpeningBalance);
            Assert.Equal("Cr", glRow.OpeningBalanceType);

            // 2. SumLatestPigmyOpeningBalancesAsync MUST also return ₹26,58,161.00 via SSOT
            decimal helperSum = await PigmyOpeningQueryHelper.SumLatestPigmyOpeningBalancesAsync(
                db,
                new List<int> { 101, 102 },
                new DateTime(2026, 3, 31),
                new Dictionary<int, DateTime>());
            Assert.Equal(2658161m, helperSum);

            // 3. PigmyAccountsController.GetGlReconciliation MUST report 2 accounts, ₹26,58,161.00 SL == ₹26,58,161.00 GL, ₹0.00 diff!
            var pigmyCtrl = CreatePigmyController(db);
            var reconAction = await pigmyCtrl.GetGlReconciliation(branchId: 1);
            var reconOk = Assert.IsType<OkObjectResult>(reconAction.Result);
            var reconDto = Assert.IsType<PigmyGlReconciliationResponseDto>(reconOk.Value);
            Assert.Equal(2, reconDto.Summary.TotalAccountsCount);
            Assert.Equal(2658161m, reconDto.Summary.SlTotalMigratedBalance);
            Assert.Equal(2658161m, reconDto.Summary.GlLiabilityOpeningBalance);
            Assert.Equal(0m, reconDto.Summary.Difference);
            Assert.Equal("Reconciled", reconDto.Summary.Status);

            // 4. OpeningBalanceReportsController Summary & Module MUST also show ₹26,58,161.00 and ₹0.00 diff!
            var obCtrl = CreateObController(db);
            var sumJson = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 1));
            var pgCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "pigmy");
            Assert.Equal(2, pgCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(2658161m, pgCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(2658161m, pgCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, pgCard.GetProperty("difference").GetDecimal());
            Assert.True(pgCard.GetProperty("isMatched").GetBoolean());
        }

        [Fact]
        public async Task KavathesarLoanExclusion_And_YadravFourSchemesWithAgentDualFilter_ReconcilesCleanly()
        {
            using var db = CreateDbContext(nameof(KavathesarLoanExclusion_And_YadravFourSchemesWithAgentDualFilter_ReconcilesCleanly));
            SeedBaseEnvironment(db);

            // Ledgers mirroring Yadrav ('पिग्मी' + 'पिग्मि' spellings) + Kavathesar's 'पिग्मी तारण कर्जे' (₹85,244 Dr) + Payable + Expense
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 47, LedgerCode = "47", LedgerName = "पिग्मी ठेव 1", GroupID = 2, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 45, LedgerCode = "45", LedgerName = "पिग्मि ठेव 2", GroupID = 2, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 44, LedgerCode = "44", LedgerName = "पिग्मि ठेव 3", GroupID = 2, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 43, LedgerCode = "43", LedgerName = "पिग्मि ठेव 4", GroupID = 2, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 112, LedgerCode = "112", LedgerName = "देणे पिग्मी ठेव व्याज तरतूद", GroupID = 2, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 155, LedgerCode = "155", LedgerName = "पिग्मी कमिशन खर्च", GroupID = 3, AccountType = "Expense", IsActive = true },
                // Kavathesar trap: Asset/Loan ledger named 'पिग्मी तारण कर्जे' even if AccountType='General'
                new Ledger { LedgerID = 235, LedgerCode = "235", LedgerName = "पिग्मी तारण कर्जे", GroupID = 1, AccountType = "General", IsActive = true }
            );

            // Verify pure ledger classifier directly (including Kavathesar loan exclusion & Yadrav 'पिग्मि' spelling)
            Assert.True(PigmyOpeningQueryHelper.IsPigmyDepositLiabilityLedger("पिग्मी ठेव 1", "General", "Liabilities"));
            Assert.True(PigmyOpeningQueryHelper.IsPigmyDepositLiabilityLedger("पिग्मि ठेव 4", "General", "Liabilities"));
            Assert.False(PigmyOpeningQueryHelper.IsPigmyDepositLiabilityLedger("पिग्मी तारण कर्जे", "General", "Assets"));
            Assert.False(PigmyOpeningQueryHelper.IsPigmyDepositLiabilityLedger("पिग्मी तारण कर्जे", "General", null));
            Assert.False(PigmyOpeningQueryHelper.IsPigmyDepositLiabilityLedger("देणे पिग्मी ठेव व्याज तरतूद", "General", "Liabilities"));
            Assert.False(PigmyOpeningQueryHelper.IsPigmyDepositLiabilityLedger("पिग्मी कमिशन खर्च", "Expense", "Expenses"));

            // Scheme 4 left unmapped (PigmyLiabilityLedgerID = null) temporarily to prove fallback resolves 'पिग्मि' & ignores 235!
            db.PigmySchemes.AddRange(
                new PigmyScheme { PigmySchemeID = 1, SchemeCode = "301", SchemeName = "पिग्मी ठेव 1", DurationMonths = 12, InterestRate = 4m, PigmyLiabilityLedgerID = 47, Status = "Active" },
                new PigmyScheme { PigmySchemeID = 2, SchemeCode = "302", SchemeName = "पिग्मि ठेव 2", DurationMonths = 24, InterestRate = 5m, PigmyLiabilityLedgerID = 45, Status = "Active" },
                new PigmyScheme { PigmySchemeID = 3, SchemeCode = "303", SchemeName = "पिग्मि ठेव 3", DurationMonths = 36, InterestRate = 6m, PigmyLiabilityLedgerID = 44, Status = "Active" },
                new PigmyScheme { PigmySchemeID = 4, SchemeCode = "304", SchemeName = "पिग्मि ठेव 4", DurationMonths = 60, InterestRate = 7m, PigmyLiabilityLedgerID = 43, Status = "Active" }
            );
            db.PigmyAgents.AddRange(
                new PigmyAgent { PigmyAgentID = 11, BranchID = 1, AgentName = "महेश कुलकर्णी", Status = "Active" },
                new PigmyAgent { PigmyAgentID = 12, BranchID = 1, AgentName = "सुनील शिंदे", Status = "Active" }
            );

            db.PigmyAccounts.AddRange(
                new PigmyAccount { PigmyAccountID = 201, BranchID = 1, CustomerID = 1, PigmySchemeID = 1, PigmyAgentID = 11, AccountNo = "00130100000201", OpeningDate = new DateTime(2025, 5, 1), MaturityDate = new DateTime(2026, 5, 1), TotalDepositedAmount = 10240m, Status = "Active" },
                new PigmyAccount { PigmyAccountID = 202, BranchID = 1, CustomerID = 2, PigmySchemeID = 2, PigmyAgentID = 12, AccountNo = "00130200000202", OpeningDate = new DateTime(2025, 5, 1), MaturityDate = new DateTime(2027, 5, 1), TotalDepositedAmount = 27000m, Status = "Active" },
                new PigmyAccount { PigmyAccountID = 203, BranchID = 1, CustomerID = 1, PigmySchemeID = 3, PigmyAgentID = 11, AccountNo = "00130300000203", OpeningDate = new DateTime(2025, 5, 1), MaturityDate = new DateTime(2028, 5, 1), TotalDepositedAmount = 895m, Status = "Active" },
                new PigmyAccount { PigmyAccountID = 204, BranchID = 1, CustomerID = 1, PigmySchemeID = 4, PigmyAgentID = 11, AccountNo = "00130400000204", OpeningDate = new DateTime(2025, 5, 1), MaturityDate = new DateTime(2030, 5, 1), TotalDepositedAmount = 200000m, Status = "Active" },
                new PigmyAccount { PigmyAccountID = 205, BranchID = 1, CustomerID = 2, PigmySchemeID = 4, PigmyAgentID = 12, AccountNo = "00130400000205", OpeningDate = new DateTime(2025, 5, 1), MaturityDate = new DateTime(2030, 5, 1), TotalDepositedAmount = 101170m, Status = "Active" }
            );
            db.PigmyOpeningBalances.AddRange(
                new PigmyOpeningBalance { PigmyOpeningBalanceID = 201, PigmyAccountID = 201, FinancialYear = "2026-27", AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 10240m, IsPostedToLedger = true },
                new PigmyOpeningBalance { PigmyOpeningBalanceID = 202, PigmyAccountID = 202, FinancialYear = "2026-27", AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 27000m, IsPostedToLedger = true },
                new PigmyOpeningBalance { PigmyOpeningBalanceID = 203, PigmyAccountID = 203, FinancialYear = "2026-27", AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 895m, IsPostedToLedger = true },
                new PigmyOpeningBalance { PigmyOpeningBalanceID = 204, PigmyAccountID = 204, FinancialYear = "2026-27", AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 200000m, IsPostedToLedger = true },
                new PigmyOpeningBalance { PigmyOpeningBalanceID = 205, PigmyAccountID = 205, FinancialYear = "2026-27", AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 101170m, IsPostedToLedger = true }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 47, OpeningBalance = 10240m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 45, OpeningBalance = 27000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 3, BranchID = 1, FinancialYearID = 1, LedgerID = 44, OpeningBalance = 895m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 4, BranchID = 1, FinancialYearID = 1, LedgerID = 43, OpeningBalance = 301170m, OpeningBalanceType = "Cr" },
                // Kavathesar ₹85,244 Dr on Ledger 235 MUST NOT reduce Pigmy Liability GL!
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 5, BranchID = 1, FinancialYearID = 1, LedgerID = 235, OpeningBalance = 85244m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);

            // 1. Unfiltered Pigmy report: ₹3,39,305.00 == GL ₹3,39,305.00 (Ledger 235 ₹85,244 Dr excluded!), 4 scheme options + 2 agent options
            var allJson = ParseJson(await ctrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 1));
            Assert.Equal("पिग्मी योजना", allJson.GetProperty("filterLabel").GetString());
            Assert.Equal(4, allJson.GetProperty("filterOptions").GetArrayLength());
            Assert.Equal(2, allJson.GetProperty("agentOptions").GetArrayLength());
            Assert.Equal(339305m, allJson.GetProperty("totals").GetProperty("openingBalance").GetDecimal());
            Assert.Equal(339305m, allJson.GetProperty("totals").GetProperty("pigmyLiabilityGl").GetDecimal());
            Assert.Equal(0m, allJson.GetProperty("totals").GetProperty("pigmyLiabilityDiff").GetDecimal());

            // 2. Filter by Scheme 4 ('304 - पिग्मि ठेव 4') -> ₹3,01,170.00 == schemePigmyGl ₹3,01,170.00, diff ₹0.00!
            var s4Json = ParseJson(await ctrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 1, schemeId: 4));
            var s4Totals = s4Json.GetProperty("totals");
            Assert.Equal(2, s4Totals.GetProperty("count").GetInt32());
            Assert.Equal(301170m, s4Totals.GetProperty("openingBalance").GetDecimal());
            Assert.Equal(301170m, s4Totals.GetProperty("schemePigmyGl").GetDecimal());
            Assert.Equal(0m, s4Totals.GetProperty("schemePigmyDiff").GetDecimal());
            Assert.True(s4Totals.GetProperty("isSchemeGlExclusive").GetBoolean());

            // 3. Dual filter: Scheme 4 + Agent 12 -> 1 row (₹1,01,170.00), and schemePigmyGl suppressed when agent-filtered
            var s4Agent12Json = ParseJson(await ctrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 1, schemeId: 4, agentId: 12));
            var s4Agent12Totals = s4Agent12Json.GetProperty("totals");
            Assert.Equal(1, s4Agent12Totals.GetProperty("count").GetInt32());
            Assert.Equal(101170m, s4Agent12Totals.GetProperty("openingBalance").GetDecimal());
            Assert.Equal(JsonValueKind.Null, s4Agent12Totals.GetProperty("schemePigmyGl").ValueKind);
        }

        [Fact]
        public async Task Padvalwadi_PayableGlProvision_IsInfoOnlyInSummary_And_PostCutoffClosurePopulatesExitDate()
        {
            using var db = CreateDbContext(nameof(Padvalwadi_PayableGlProvision_IsInfoOnlyInSummary_And_PostCutoffClosurePopulatesExitDate));
            SeedBaseEnvironment(db);

            // Padvalwadi: Ledger 47 (₹7,34,255 Cr) + unmapped/mapped Ledger 112 (देणे पिग्मी ठेव व्याज तरतूद = ₹29,316 Cr)
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 47, LedgerCode = "47", LedgerName = "पिग्मी (जोर्तलिंग ठेव)", GroupID = 2, AccountType = "Pigmy", IsActive = true },
                new Ledger { LedgerID = 112, LedgerCode = "112", LedgerName = "देणे पिग्मी ठेव व्याज तरतूद", GroupID = 2, AccountType = "General", IsActive = true }
            );
            db.PigmySchemes.Add(new PigmyScheme
            {
                PigmySchemeID = 1,
                SchemeCode = "301",
                SchemeName = "पिग्मी (जोर्तलिंग ठेव)",
                DurationMonths = 12,
                InterestRate = 5m,
                PigmyLiabilityLedgerID = 47,
                InterestPayableLedgerID = 112,
                Status = "Active"
            });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 1, BranchID = 1, AgentName = "एजंट १", Status = "Active" });

            db.PigmyAccounts.Add(new PigmyAccount
            {
                PigmyAccountID = 301,
                BranchID = 1,
                CustomerID = 1,
                PigmySchemeID = 1,
                PigmyAgentID = 1,
                AccountNo = "00130100000301",
                LegacyAccountNumber = "105",
                OpeningDate = new DateTime(2025, 6, 1),
                MaturityDate = new DateTime(2026, 6, 1),
                TotalDepositedAmount = 0m,
                Status = "Closed"
            });
            db.PigmyOpeningBalances.Add(new PigmyOpeningBalance
            {
                PigmyOpeningBalanceID = 301,
                PigmyAccountID = 301,
                FinancialYear = "2026-27",
                AsOfDate = new DateTime(2026, 3, 31),
                MigratedBalanceAmount = 734255m,
                IsPostedToLedger = true
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 3001,
                BranchID = 1,
                VoucherNo = "PV-PG-CLO-301",
                VoucherType = "Payment",
                VoucherDate = new DateTime(2026, 6, 18),
                TotalAmount = 750000m,
                Status = "Approved"
            });
            db.PigmyAccountClosures.Add(new PigmyAccountClosure
            {
                PigmyClosureID = 301,
                PigmyAccountID = 301,
                BranchID = 1,
                ClosureDate = new DateTime(2026, 6, 18),
                GrossDepositBalance = 734255m,
                NetPayableAmount = 750000m,
                VoucherID = 3001,
                VoucherNo = "PV-PG-CLO-301"
            });
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 47, OpeningBalance = 734255m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 112, OpeningBalance = 29316m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);

            // 1. Summary card MUST NOT raise a false red interest mismatch for ₹29,316 Cr!
            var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var pgCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "pigmy");
            Assert.Equal(734255m, pgCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(734255m, pgCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.True(pgCard.GetProperty("isMatched").GetBoolean());
            Assert.Equal(29316m, pgCard.GetProperty("interestGlTotal").GetDecimal());
            Assert.Equal(JsonValueKind.Null, pgCard.GetProperty("interestDifference").ValueKind);
            Assert.True(pgCard.GetProperty("isInterestMatched").GetBoolean());
            Assert.True(pgCard.GetProperty("isInterestInfoOnly").GetBoolean());

            // 2. Module report MUST populate exitDate="2026-06-18" on post-cutoff closed account!
            var modJson = ParseJson(await ctrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 1));
            var row = Assert.Single(modJson.GetProperty("rows").EnumerateArray());
            Assert.Equal("Active", row.GetProperty("status").GetString());
            Assert.Equal("Closed", row.GetProperty("currentStatus").GetString());
            Assert.Equal("2026-06-18", row.GetProperty("exitDate").GetString());
            Assert.Equal(29316m, modJson.GetProperty("totals").GetProperty("pigmyPayableGl").GetDecimal());
        }
    }
}
