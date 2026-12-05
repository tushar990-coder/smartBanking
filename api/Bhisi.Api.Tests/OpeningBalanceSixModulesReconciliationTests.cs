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
    public class OpeningBalanceSixModulesReconciliationTests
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

        private static OpeningBalanceReportsController CreateController(AppDbContext db, int branchId = 1, bool isHo = true)
        {
            var ctrl = new OpeningBalanceReportsController(db);
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, isHo ? "Admin" : "BranchManager"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHo ? "true" : "false")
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

        private static void SeedBaseContext(AppDbContext db)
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
                new AccountGroup { GroupID = 1, GroupName = "रोकड व मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "ठेवी व भाग भांडवल", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "खर्च", NatureOfGroup = "Expenses" },
                new AccountGroup { GroupID = 50, GroupName = "स्थिर मालमत्ता व डेडस्टॉक", NatureOfGroup = "Assets" }
            );

            db.Customers.Add(new Customer
            {
                CustomerID = 10,
                CIFNo = "CIF0010",
                BranchID = 1,
                FirstName = "राजेंद्र",
                LastName = "पाटील",
                MobileNo = "9876543210"
            });
        }

        [Fact]
        public async Task Deadstock_UnmappedCategoryUsesFallbackLedger239_UsesOpeningBookValue_AndExcludesNewDepreciatedAssets()
        {
            using var db = CreateDbContext(nameof(Deadstock_UnmappedCategoryUsesFallbackLedger239_UsesOpeningBookValue_AndExcludesNewDepreciatedAssets));
            SeedBaseContext(db);

            // Category without explicit AssetLedgerID (Bambavade scenario)
            db.AssetCategories.Add(new AssetCategory { CategoryID = 1, CategoryName = "इतर साहित्य", AssetLedgerID = null });

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 239, LedgerName = "डेडस्टॉक", GroupID = 50, AccountType = "Assets", IsActive = true },
                new Ledger { LedgerID = 250, LedgerName = "येणे संगणक एडव्हान्स", GroupID = 1, AccountType = "Assets", IsActive = true }
            );

            // 1. Legacy 31/03 OB asset whose CurrentBookValue was later reduced by FY 2026-27 depreciation
            db.Assets.Add(new Asset
            {
                AssetID = 1,
                BranchID = 1,
                CategoryID = 1,
                AssetCode = "AST-OB-1",
                AssetName = "तिजोरी व कपाट",
                PurchaseDate = new DateTime(2023, 6, 10),
                OriginalCost = 500000m,
                OpeningBookValue = 399998.72m,
                AccumulatedDepreciation = 150000m,
                CurrentBookValue = 350000m,
                IsOpeningBalance = true,
                Status = "Active"
            });

            // 2. New post-01/04 asset depreciated during FY 2026-27 -> must NOT leak into 31/03 OB report!
            db.Assets.Add(new Asset
            {
                AssetID = 2,
                BranchID = 1,
                CategoryID = 1,
                AssetCode = "AST-NEW-2",
                AssetName = "नवीन संगणक",
                PurchaseDate = new DateTime(2026, 4, 18),
                OriginalCost = 80000m,
                AccumulatedDepreciation = 8000m,
                CurrentBookValue = 72000m,
                IsOpeningBalance = false,
                Status = "Active"
            });

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 239, OpeningBalance = 399998.72m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 250, OpeningBalance = 25000m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var dsCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "deadstock");

            Assert.Equal(1, dsCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(399998.72m, dsCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(100001.28m, dsCard.GetProperty("secondaryTotal").GetDecimal());
            Assert.Equal(399998.72m, dsCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, dsCard.GetProperty("difference").GetDecimal());
            Assert.True(dsCard.GetProperty("isMatched").GetBoolean());

            var modJson = ParseJson(await ctrl.GetModuleReport("deadstock", branchId: 1, financialYearId: 1));
            var totals = modJson.GetProperty("totals");
            Assert.Equal(1, totals.GetProperty("count").GetInt32());
            Assert.Equal(399998.72m, totals.GetProperty("openingBookValue").GetDecimal());
            Assert.Equal(350000m, totals.GetProperty("liveBookValue").GetDecimal());
            Assert.Equal(399998.72m, totals.GetProperty("deadstockGl").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("deadstockDiff").GetDecimal());
        }

        [Fact]
        public async Task Investment_UsesPrincipalAmountAgainstGl_ExcludesCancelled_AndReconcilesReceivableInterestGl()
        {
            using var db = CreateDbContext(nameof(Investment_UsesPrincipalAmountAgainstGl_ExcludesCancelled_AndReconcilesReceivableInterestGl));
            SeedBaseContext(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 302, LedgerName = "जिल्हा बँक मुदत ठेव गुंतवणूक", GroupID = 1, AccountType = "Investment", IsActive = true },
                new Ledger { LedgerID = 342, LedgerName = "येणे गुंतवणूक व्याज", GroupID = 1, AccountType = "Assets", IsActive = true }
            );
            db.InvestmentInstitutions.Add(new InvestmentInstitution { InstitutionID = 1, InstitutionName = "जिल्हा मध्यवर्ती बँक" });
            db.InvestmentSchemes.Add(new InvestmentScheme
            {
                SchemeID = 1,
                SchemeName = "बँक FD गुंतवणूक",
                InvestmentAssetLedgerID = 302,
                InterestReceivableLedgerID = 342,
                IsActive = true
            });

            // Legacy investment whose BookValue increased after 01/04 interest capitalization
            db.InvestmentAccounts.AddRange(
                new InvestmentAccount
                {
                    InvestmentAccountID = 1,
                    BranchID = 1,
                    InvestmentInstitutionID = 1,
                    SchemeID = 1,
                    InvestmentNo = "INV-101",
                    OldInvestmentNo = "OLD-INV-1",
                    InvestmentDate = new DateTime(2024, 9, 1),
                    MaturityDate = new DateTime(2027, 9, 1),
                    PrincipalAmount = 300000m,
                    BookValue = 324000m,
                    AccruedInterestTillMigration = 15000m,
                    ExpectedMaturityAmount = 360000m,
                    InterestRate = 7.5m,
                    IsLegacyAccount = true,
                    Status = "Active"
                },
                new InvestmentAccount
                {
                    InvestmentAccountID = 2,
                    BranchID = 1,
                    InvestmentInstitutionID = 1,
                    SchemeID = 1,
                    InvestmentNo = "INV-CANCELLED",
                    InvestmentDate = new DateTime(2024, 9, 1),
                    MaturityDate = new DateTime(2027, 9, 1),
                    PrincipalAmount = 50000m,
                    BookValue = 50000m,
                    IsLegacyAccount = true,
                    Status = "Cancelled"
                }
            );

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 302, OpeningBalance = 300000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 342, OpeningBalance = 15000m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var invCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "investment");

            Assert.Equal(1, invCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(300000m, invCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(300000m, invCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, invCard.GetProperty("difference").GetDecimal());
            Assert.True(invCard.GetProperty("isMatched").GetBoolean());
            Assert.Equal(15000m, invCard.GetProperty("interestGlTotal").GetDecimal());
            Assert.True(invCard.GetProperty("isInterestMatched").GetBoolean());

            var modJson = ParseJson(await ctrl.GetModuleReport("investment", branchId: 1, financialYearId: 1));
            var totals = modJson.GetProperty("totals");
            Assert.Equal(300000m, totals.GetProperty("principalAmount").GetDecimal());
            Assert.Equal(324000m, totals.GetProperty("bookValue").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("investmentDiff").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("interestDiff").GetDecimal());
        }

        [Fact]
        public async Task Fd_MigratedLegacyReceiptsWithPostCutoffDate_MatchSyncAndObReportAndAsOfOutstanding()
        {
            using var db = CreateDbContext(nameof(Fd_MigratedLegacyReceiptsWithPostCutoffDate_MatchSyncAndObReportAndAsOfOutstanding));
            SeedBaseContext(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 48, LedgerName = "मुदत बंद ठेव", GroupID = 2, AccountType = "FD", IsActive = true },
                new Ledger { LedgerID = 114, LedgerName = "देणे मुदत बंद ठेव व्याज", GroupID = 2, AccountType = "Liabilities", IsActive = true },
                new Ledger { LedgerID = 412, LedgerName = "आरंभिक शिल्लक स्थलांतर", GroupID = 2, AccountType = "Migration", IsActive = true }
            );

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeCode = "FD001",
                SchemeName = "मुदत बंद ठेव",
                InterestPostingMethod = "On Principal",
                FdLiabilityLedgerID = 48,
                InterestPayableLedgerID = 114,
                IsActive = true
            });

            var postCloseVoucher = new Voucher
            {
                VoucherID = 500,
                BranchID = 1,
                VoucherNo = "PAY-FD-2026-001",
                VoucherType = "Payment",
                VoucherDate = new DateTime(2026, 5, 10),
                Status = "Approved",
                TotalAmount = 100000m
            };
            db.Vouchers.Add(postCloseVoucher);

            // Kavathesar scenario: IsLegacyAccount = true with OpeningDate > 2026-03-31 (₹92,519 Active + ₹1,00,000 Closed after 01/04)
            db.FdAccounts.AddRange(
                new FdAccount
                {
                    FdAccountID = 1,
                    BranchID = 1,
                    CustomerID = 10,
                    FdSchemeID = 1,
                    AccountNo = "00140100000011",
                    LegacyAccountNumber = "3101",
                    OpeningDate = new DateTime(2025, 8, 10),
                    MaturityDate = new DateTime(2026, 8, 10),
                    DepositAmount = 500000m,
                    IsLegacyAccount = true,
                    Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 2,
                    BranchID = 1,
                    CustomerID = 10,
                    FdSchemeID = 1,
                    AccountNo = "00140100000292",
                    LegacyAccountNumber = "3164",
                    OpeningDate = new DateTime(2026, 8, 26),
                    MaturityDate = new DateTime(2027, 8, 26),
                    DepositAmount = 92519m,
                    IsLegacyAccount = true,
                    Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 3,
                    BranchID = 1,
                    CustomerID = 10,
                    FdSchemeID = 1,
                    AccountNo = "00140300001819",
                    LegacyAccountNumber = "2613",
                    OpeningDate = new DateTime(2026, 4, 22),
                    MaturityDate = new DateTime(2029, 4, 21),
                    DepositAmount = 100000m,
                    IsLegacyAccount = true,
                    Status = "Closed",
                    ModifiedDate = new DateTime(2026, 5, 10)
                },
                new FdAccount
                {
                    FdAccountID = 4,
                    BranchID = 1,
                    CustomerID = 10,
                    FdSchemeID = 1,
                    AccountNo = "00140100009991",
                    OpeningDate = new DateTime(2026, 4, 15),
                    MaturityDate = new DateTime(2027, 4, 15),
                    DepositAmount = 75000m,
                    IsLegacyAccount = false,
                    Status = "Active"
                }
            );

            db.FdTransactions.Add(new FdTransaction
            {
                FdTransactionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                FdAccountID = 3,
                VoucherID = 500,
                TransactionDate = new DateTime(2026, 5, 10),
                TransactionType = "Premature_Close",
                DebitCredit = "Dr",
                Amount = 100000m
            });
            await db.SaveChangesAsync();

            var syncRes = await FdOpeningBalanceSyncHelper.SyncAllFdOpeningBalancesAsync(db);
            Assert.True(syncRes.Success);
            Assert.Equal(692519m, syncRes.TotalDepositsSynced);

            var ctrl = CreateController(db);
            var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var fdCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "fd");

            Assert.Equal(3, fdCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(692519m, fdCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(692519m, fdCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, fdCard.GetProperty("difference").GetDecimal());
            Assert.True(fdCard.GetProperty("isMatched").GetBoolean());

            var asOf0104 = await FdDepositQueryHelper.GetLiveFdSnapshotsAsOfAsync(
                db, new DateTime(2026, 4, 1), branchId: 1, forceAsOfEvaluation: true, excludePendingVouchers: true);
            Assert.Equal(3, asOf0104.Count);
            Assert.Equal(692519m, asOf0104.Sum(x => x.DepositAmount));
        }

        [Fact]
        public async Task Loan_IncludesOverdueInterestInTotals_AndSurfacesReceivableInterestGlMismatch()
        {
            using var db = CreateDbContext(nameof(Loan_IncludesOverdueInterestInTotals_AndSurfacesReceivableInterestGlMismatch));
            SeedBaseContext(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 216, LedgerName = "मेंबर कर्जे", GroupID = 1, AccountType = "Loan", IsActive = true },
                new Ledger { LedgerID = 246, LedgerName = "येणे व्याज कर्जावरील", GroupID = 1, AccountType = "Assets", IsActive = true }
            );
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 13m,
                LoanLedgerID = 216,
                ReceivableInterestLedgerID = 246
            });

            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 1,
                BranchID = 1,
                CustomerID = 10,
                LoanRateID = 1,
                LoanAccountNo = "00150100000018",
                LegacyAccountNumber = "LN-55",
                OpeningDate = new DateTime(2025, 5, 1),
                SanctionedAmount = 200000m,
                PrincipalBalance = 150000m,
                OpeningPrincipalBalance = 150000m,
                InterestBalance = 3013m,
                OpeningInterestBalance = 3013m,
                OverdueInterestBalance = 10m,
                OpeningOverdueInterestBalance = 10m,
                IsOpeningBalance = true,
                Status = "Active"
            });

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 216, OpeningBalance = 150000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 246, OpeningBalance = 7621m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var lnCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "loan");

            Assert.Equal(150000m, lnCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(3023m, lnCard.GetProperty("secondaryTotal").GetDecimal());
            Assert.Equal(7621m, lnCard.GetProperty("interestGlTotal").GetDecimal());
            Assert.Equal(-4598m, lnCard.GetProperty("interestDifference").GetDecimal());
            Assert.False(lnCard.GetProperty("isInterestMatched").GetBoolean());

            var modJson = ParseJson(await ctrl.GetModuleReport("loan", branchId: 1, financialYearId: 1));
            var totals = modJson.GetProperty("totals");
            Assert.Equal(3013m, totals.GetProperty("interestBalance").GetDecimal());
            Assert.Equal(10m, totals.GetProperty("overdueBalance").GetDecimal());
            Assert.Equal(3023m, totals.GetProperty("totalInterestAndOverdue").GetDecimal());
            Assert.Equal(153023m, totals.GetProperty("totalOutstanding").GetDecimal());
            Assert.Equal(-4598m, totals.GetProperty("loanInterestDiff").GetDecimal());
        }

        [Fact]
        public async Task Pigmy_SyncAndReportSharePreCutoffTxSsot_SummaryExcludesInterestGlFromCombinedTotal_AndFallbackExcludesExpenseLedgers()
        {
            using var db = CreateDbContext(nameof(Pigmy_SyncAndReportSharePreCutoffTxSsot_SummaryExcludesInterestGlFromCombinedTotal_AndFallbackExcludesExpenseLedgers));
            SeedBaseContext(db);

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 47, LedgerName = "पिग्मी ( बचत ठेव)", GroupID = 2, AccountType = "Deposits", IsActive = true },
                new Ledger { LedgerID = 112, LedgerName = "देणे पिग्मी व्याज", GroupID = 2, AccountType = "Liabilities", IsActive = true },
                new Ledger { LedgerID = 512, LedgerName = "पिग्मी कमिशन खर्च", GroupID = 3, AccountType = "Expenses", IsActive = true }
            );

            // Unmapped PigmyLiabilityLedgerID initially -> fallback must pick ONLY Ledger 47 (not 112 or 512!)
            db.PigmySchemes.Add(new PigmyScheme
            {
                PigmySchemeID = 1,
                SchemeCode = "PG01",
                SchemeName = "पिग्मी ठेव",
                PigmyLiabilityLedgerID = null,
                InterestPayableLedgerID = 112,
                Status = "Active"
            });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 1, BranchID = 1, AgentName = "एजंट १" });

            db.PigmyAccounts.AddRange(
                new PigmyAccount
                {
                    PigmyAccountID = 1,
                    BranchID = 1,
                    CustomerID = 10,
                    PigmySchemeID = 1,
                    PigmyAgentID = 1,
                    AccountNo = "00130100000018",
                    LegacyAccountNumber = "101",
                    OpeningDate = new DateTime(2025, 10, 1),
                    MaturityDate = new DateTime(2026, 10, 1),
                    TotalDepositedAmount = 50000m,
                    Status = "Active"
                },
                new PigmyAccount
                {
                    PigmyAccountID = 847,
                    BranchID = 1,
                    CustomerID = 10,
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
                PigmyAccountID = 1,
                FinancialYear = "2026-27",
                AsOfDate = new DateTime(2026, 3, 31),
                MigratedBalanceAmount = 50000m,
                IsPostedToLedger = true
            });

            // Bambavade ₹4,000 scenario: Account 847 has pre-cutoff PigmyTransaction without PigmyOpeningBalances row
            db.PigmyTransactions.Add(new PigmyTransaction
            {
                PigmyTransactionID = 1,
                PigmyAccountID = 847,
                TransactionDate = new DateTime(2026, 3, 31),
                ValueDate = new DateTime(2026, 3, 31),
                TransactionType = "DEPOSIT",
                CrAmount = 4000m,
                DrAmount = 0m,
                BalanceAmount = 4000m,
                Narration = "प्री-कटऑफ पिग्मी जमा"
            });

            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1,
                FinancialYearID = 1,
                LedgerID = 112,
                OpeningBalance = 1200m,
                OpeningBalanceType = "Cr"
            });
            await db.SaveChangesAsync();

            var resolvedPigmyLedgers = await PigmyOpeningQueryHelper.ResolvePigmyLiabilityLedgerIdsAsync(db);
            Assert.Single(resolvedPigmyLedgers);
            Assert.Equal(47, resolvedPigmyLedgers[0]);

            // Sync must write 50,000 + 4,000 = ₹54,000 to Ledger 47
            await PigmyOpeningQueryHelper.SyncPigmySchemeGlOpeningBalanceAsync(db, 1);

            var ctrl = CreateController(db);
            var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var pgCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "pigmy");

            Assert.Equal(2, pgCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(54000m, pgCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(0m, pgCard.GetProperty("secondaryTotal").GetDecimal());
            Assert.Equal(54000m, pgCard.GetProperty("combinedTotal").GetDecimal());
            Assert.Equal(54000m, pgCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, pgCard.GetProperty("difference").GetDecimal());
            Assert.True(pgCard.GetProperty("isMatched").GetBoolean());
            Assert.Equal(1200m, pgCard.GetProperty("interestGlTotal").GetDecimal());
        }

        [Fact]
        public async Task Share_IncludesNominalMemberShareLedger_ExcludesFundsAndDeposits_AndSurfacesDividendGl()
        {
            using var db = CreateDbContext(nameof(Share_IncludesNominalMemberShareLedger_ExcludesFundsAndDeposits_AndSurfacesDividendGl));
            SeedBaseContext(db);

            // Padvalwadi scenario: ShareSchemes only maps Ledger 1 ("सभासद भाग"), while Ledger 2 ("नाममात्र सभासद") holds ₹800 Cr
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 1, LedgerName = "सभासद भाग", GroupID = 2, AccountType = "Share Capital", IsActive = true },
                new Ledger { LedgerID = 2, LedgerName = "नाममात्र सभासद", GroupID = 2, AccountType = "Liabilities", IsActive = true },
                new Ledger { LedgerID = 9, LedgerName = "सभासद कल्याण निधी", GroupID = 2, AccountType = "Liabilities", IsActive = true },
                new Ledger { LedgerID = 69, LedgerName = "शेअर्स एवजी ठेव", GroupID = 2, AccountType = "Deposits", IsActive = true },
                new Ledger { LedgerID = 81, LedgerName = "देणे सभासद लाभांश", GroupID = 2, AccountType = "Liabilities", IsActive = true }
            );

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                SchemeName = "नियमित सभासद भाग",
                ShareCapitalLedgerID = 1,
                ShareFaceValue = 100m,
                IsActive = true
            });

            db.Customers.Add(new Customer
            {
                CustomerID = 11,
                CIFNo = "CIF0011",
                BranchID = 1,
                FirstName = "नाममात्र",
                LastName = "सभासद",
                MobileNo = "9876543211"
            });

            db.Members.AddRange(
                new Member { MemberID = 1, CustomerID = 10, BranchID = 1, MemberCode = "M-1", MembershipType = "Regular" },
                new Member { MemberID = 2, CustomerID = 11, BranchID = 1, MemberCode = "NM-1", MembershipType = "Nominal" }
            );

            db.ShareAccounts.AddRange(
                new ShareAccount
                {
                    ShareAccountId = 1,
                    CustomerID = 10,
                    MemberId = 1,
                    AccountNo = "SH-REG-1",
                    TotalShareCount = 78564,
                    TotalShareAmount = 7856400m,
                    OpeningDate = new DateTime(2026, 3, 31),
                    Status = "Active"
                },
                new ShareAccount
                {
                    ShareAccountId = 2,
                    CustomerID = 11,
                    MemberId = 2,
                    AccountNo = "SH-NOM-1",
                    TotalShareCount = 8,
                    TotalShareAmount = 800m,
                    OpeningDate = new DateTime(2026, 3, 31),
                    Status = "Active"
                }
            );

            db.ShareTransactions.AddRange(
                new ShareTransaction
                {
                    TransactionId = 1,
                    ShareAccountId = 1,
                    TransactionDate = new DateTime(2026, 3, 31),
                    TransactionType = "OpeningBalance",
                    NumberOfShares = 78564,
                    Amount = 7856400m
                },
                new ShareTransaction
                {
                    TransactionId = 2,
                    ShareAccountId = 2,
                    TransactionDate = new DateTime(2026, 3, 31),
                    TransactionType = "OpeningBalance",
                    NumberOfShares = 8,
                    Amount = 800m
                }
            );

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 1, OpeningBalance = 7856400m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 2, OpeningBalance = 800m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 9, OpeningBalance = 360000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 69, OpeningBalance = 20000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 81, OpeningBalance = 247395m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var shCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "share");

            Assert.Equal(2, shCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(7857200m, shCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(7857200m, shCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, shCard.GetProperty("difference").GetDecimal());
            Assert.True(shCard.GetProperty("isMatched").GetBoolean());
            Assert.Equal(247395m, shCard.GetProperty("interestGlTotal").GetDecimal());
            Assert.False(shCard.GetProperty("isInterestMatched").GetBoolean());
        }
    }
}
