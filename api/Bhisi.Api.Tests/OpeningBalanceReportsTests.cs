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
    public class OpeningBalanceReportsTests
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

        private static async Task SeedAllModulesAsync(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "BR2", BranchName = "शाखा २", BranchType = "Branch", IsActive = true }
            );

            var assetGrp = new AccountGroup { GroupID = 1, GroupName = "रोकड व मालमत्ता", NatureOfGroup = "Assets" };
            var liabGrp = new AccountGroup { GroupID = 2, GroupName = "ठेवी व भाग भांडवल", NatureOfGroup = "Liabilities" };
            db.AccountGroups.AddRange(assetGrp, liabGrp);

            // GL Ledgers
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerName = "रोख शिल्लक", GroupID = 1, AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 102, LedgerName = "जिल्हा बँक खाते", GroupID = 1, AccountType = "Bank Account", IsActive = true },
                new Ledger { LedgerID = 201, LedgerName = "बचत ठेव देयता", GroupID = 2, AccountType = "Deposits", IsActive = true },
                new Ledger { LedgerID = 202, LedgerName = "मुदत ठेव देयता", GroupID = 2, AccountType = "Deposits", IsActive = true },
                new Ledger { LedgerID = 203, LedgerName = "आवर्ती ठेव देयता", GroupID = 2, AccountType = "Deposits", IsActive = true },
                new Ledger { LedgerID = 204, LedgerName = "पिग्मी ठेव देयता", GroupID = 2, AccountType = "Deposits", IsActive = true },
                new Ledger { LedgerID = 205, LedgerName = "भाग भांडवल खाते", GroupID = 2, AccountType = "Liabilities", IsActive = true },
                new Ledger { LedgerID = 301, LedgerName = "वैयक्तिक कर्ज खाते", GroupID = 1, AccountType = "Loan", IsActive = true },
                new Ledger { LedgerID = 302, LedgerName = "बँक गुंतवणूक खाते", GroupID = 1, AccountType = "Assets", IsActive = true },
                new Ledger { LedgerID = 303, LedgerName = "फर्निचर व डेडस्टॉक", GroupID = 1, AccountType = "Assets", IsActive = true }
            );

            db.Customers.AddRange(
                new Customer { CustomerID = 10, CIFNo = "CIF0010", BranchID = 1, FirstName = "संतोष", LastName = "जोशी", MobileNo = "9999999991" },
                new Customer { CustomerID = 20, CIFNo = "CIF0020", BranchID = 2, FirstName = "महेश", LastName = "देशमुख", MobileNo = "9999999992" }
            );

            db.Members.Add(new Member { MemberID = 10, CustomerID = 10, BranchID = 1, MemberCode = "M0010", LegacyMemberNo = "LM-10" });

            // Schemes
            db.SavingInterestSettings.Add(new SavingInterestSetting { SettingID = 1, SchemeName = "साधारण बचत", LedgerID = 201, SavingLiabilityLedgerID = 201, InterestRate = 4m });
            db.FdSchemes.Add(new FdScheme { FdSchemeID = 1, SchemeCode = "FD1", SchemeName = "मुदतबंद ठेव", InterestPostingMethod = "On Interest", FdLiabilityLedgerID = 202, IsActive = true });
            db.RdSchemes.Add(new RdScheme { RdSchemeID = 1, SchemeCode = "RD1", SchemeName = "मासिक आवर्ती ठेव", RdLiabilityLedgerID = 203, IsActive = true });
            db.PigmySchemes.Add(new PigmyScheme { PigmySchemeID = 1, SchemeCode = "PG1", SchemeName = "दैनंदिन पिग्मी", PigmyLiabilityLedgerID = 204, Status = "Active" });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 1, BranchID = 1, AgentName = "अजय कुलकर्णी" });
            db.LoanRates.Add(new LoanRate { LoanRateID = 1, LoanType = "वैयक्तिक कर्ज", InterestRate = 12m, LoanLedgerID = 301 });
            db.ShareSchemes.Add(new ShareScheme { ShareSchemeId = 1, SchemeName = "सभासद शेअर्स", ShareCapitalLedgerID = 205, IsActive = true });
            db.InvestmentInstitutions.Add(new InvestmentInstitution { InstitutionID = 1, InstitutionName = "जिल्हा मध्यवर्ती बँक" });
            db.InvestmentSchemes.Add(new InvestmentScheme { SchemeID = 1, SchemeName = "बँक मुदत ठेव", InvestmentAssetLedgerID = 302, IsActive = true });
            db.AssetCategories.Add(new AssetCategory { CategoryID = 1, CategoryName = "फर्निचर", AssetLedgerID = 303 });

            // 1. Saving OB (Branch 1: ₹10,000; Branch 2: ₹5,000)
            db.SavingAccountMasters.AddRange(
                new SavingAccountMaster { SavingAccountID = 1, BranchID = 1, CustomerID = 10, AccountNo = "SB-001", LegacyAccountNumber = "OSB-1", SavingSchemeID = 1, LedgerID = 201, OpeningDate = new DateTime(2025, 4, 1), OpeningBalance = 10000m, CurrentBalance = 12000m, IsLegacyAccount = true, Status = "Active" },
                new SavingAccountMaster { SavingAccountID = 2, BranchID = 2, CustomerID = 20, AccountNo = "SB-002", SavingSchemeID = 1, LedgerID = 201, OpeningDate = new DateTime(2025, 4, 1), OpeningBalance = 5000m, CurrentBalance = 5000m, IsLegacyAccount = true, Status = "Active" }
            );

            // 2. FD OB (₹50,000 + ₹4,000 compound accrued = ₹54,000)
            db.FdAccounts.Add(new FdAccount { FdAccountID = 1, BranchID = 1, CustomerID = 10, FdSchemeID = 1, AccountNo = "00100100000011", LegacyAccountNumber = "OFD-1", OpeningDate = new DateTime(2025, 1, 1), DepositAmount = 50000m, LegacyAccruedInt = 4000m, InterestRate = 9m, MaturityDate = new DateTime(2027, 1, 1), MaturityAmount = 60000m, IsLegacyAccount = true, Status = "Active" });

            // 3. RD OB (₹12,000 + ₹600 accrued)
            db.RdAccounts.Add(new RdAccount { RdAccountID = 1, BranchID = 1, CustomerID = 10, RdSchemeID = 1, AccountNo = "RD-001", LegacyAccountNumber = "ORD-1", OpeningDate = new DateTime(2025, 4, 1), InstallmentAmount = 1000m, DurationMonths = 24, TotalPaidInstallments = 12, TotalDepositedAmount = 12000m, LegacyAccruedInt = 600m, InterestRate = 8m, MaturityDate = new DateTime(2027, 4, 1), MaturityAmount = 26000m, IsLegacyAccount = true, Status = "Active" });

            // 4. Pigmy OB (₹8,000)
            db.PigmyAccounts.Add(new PigmyAccount { PigmyAccountID = 1, BranchID = 1, CustomerID = 10, PigmySchemeID = 1, PigmyAgentID = 1, AccountNo = "PG-001", LegacyAccountNumber = "OPG-1", OpeningDate = new DateTime(2025, 10, 1), MaturityDate = new DateTime(2026, 10, 1), TotalDepositedAmount = 9500m, Status = "Active" });
            db.PigmyOpeningBalances.Add(new PigmyOpeningBalance { PigmyOpeningBalanceID = 1, PigmyAccountID = 1, FinancialYear = "2026-27", AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 8000m, IsPostedToLedger = true });

            // 5. Loan OB (₹40,000 principal + ₹2,500 interest + ₹500 overdue)
            db.LoanAccounts.Add(new LoanAccount { LoanAccountID = 1, BranchID = 1, CustomerID = 10, MemberID = 10, LoanRateID = 1, LoanAccountNo = "LN-001", LegacyAccountNumber = "OLN-1", OpeningDate = new DateTime(2025, 6, 1), SanctionedAmount = 60000m, PrincipalBalance = 40000m, InterestBalance = 2500m, OverdueInterestBalance = 500m, InterestRate = 12m, DurationMonths = 36, IsOpeningBalance = true, Status = "Active" });

            // 6. Share OB (₹16,000 share capital + ₹1,200 dividend)
            db.ShareAccounts.Add(new ShareAccount { ShareAccountId = 1, CustomerID = 10, MemberId = 10, AccountNo = "SH-001", TotalShareCount = 160, TotalShareAmount = 16000m, DividendPayableBalance = 1200m, OpeningDate = new DateTime(2026, 3, 31), Status = "Active" });
            db.ShareCertificates.Add(new ShareCertificate { CertificateId = 1, ShareAccountId = 1, CertificateNo = "CERT-01", NumberOfShares = 160, FaceValue = 100m, FromShareNo = 1, ToShareNo = 160, IssueDate = new DateTime(2026, 3, 31), Status = "OpeningBalance" });

            // 7. Investment OB (₹30,000 book value + ₹1,800 accrued)
            db.InvestmentAccounts.Add(new InvestmentAccount { InvestmentAccountID = 1, BranchID = 1, InvestmentInstitutionID = 1, SchemeID = 1, InvestmentNo = "INV-001", OldInvestmentNo = "OINV-1", InvestmentDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2027, 4, 1), PrincipalAmount = 30000m, BookValue = 30000m, AccruedInterestTillMigration = 1800m, InterestRate = 7.5m, ExpectedMaturityAmount = 34500m, IsLegacyAccount = true, Status = "Active" });

            // 8. Deadstock OB (Original ₹15,000 - Dep ₹5,000 = WDV ₹10,000)
            db.Assets.Add(new Asset { AssetID = 1, BranchID = 1, CategoryID = 1, AssetCode = "AST-01", AssetName = "लोखंडी कपाट", PurchaseDate = new DateTime(2024, 5, 1), OriginalCost = 15000m, AccumulatedDepreciation = 5000m, CurrentBookValue = 10000m, Location = "मुख्य हॉल", IsOpeningBalance = true, Status = "Active" });

            // 9-11. Balanced BranchLedgerOpeningBalances for Branch 1:
            // Cr = 10000 (Saving) + 54000 (FD) + 12000 (RD) + 8000 (Pigmy) + 16000 (Share) = ₹1,00,000
            // Dr = 40000 (Loan) + 30000 (Inv) + 10000 (Deadstock) + 5000 (Cash) + 15000 (Bank) = ₹1,00,000
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 201, OpeningBalance = 10000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 202, OpeningBalance = 54000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 3, BranchID = 1, FinancialYearID = 1, LedgerID = 203, OpeningBalance = 12000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 4, BranchID = 1, FinancialYearID = 1, LedgerID = 204, OpeningBalance = 8000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 5, BranchID = 1, FinancialYearID = 1, LedgerID = 205, OpeningBalance = 16000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 6, BranchID = 1, FinancialYearID = 1, LedgerID = 301, OpeningBalance = 40000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 7, BranchID = 1, FinancialYearID = 1, LedgerID = 302, OpeningBalance = 30000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 8, BranchID = 1, FinancialYearID = 1, LedgerID = 303, OpeningBalance = 10000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 9, BranchID = 1, FinancialYearID = 1, LedgerID = 101, OpeningBalance = 5000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 10, BranchID = 1, FinancialYearID = 1, LedgerID = 102, OpeningBalance = 15000m, OpeningBalanceType = "Dr" }
            );

            // 12. Customer Opening Balance
            db.CustomerOpeningBalances.Add(new CustomerOpeningBalance
            {
                CustomerOpeningBalanceID = 1,
                CustomerID = 10,
                LedgerID = 201,
                Amount = 10000m,
                BalanceType = "Cr",
                SourceModule = "Saving"
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task Summary_ReturnsAll12Modules_ReconcilesWithGl_AndChecksTrialBalance()
        {
            using var db = CreateDbContext(nameof(Summary_ReturnsAll12Modules_ReconcilesWithGl_AndChecksTrialBalance));
            await SeedAllModulesAsync(db);
            var ctrl = CreateController(db, branchId: 1, isHo: true);

            var data = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));

            var tb = data.GetProperty("trialBalanceCheck");
            Assert.True(tb.GetProperty("isBalanced").GetBoolean());
            Assert.Equal(100000m, tb.GetProperty("totalDebit").GetDecimal());
            Assert.Equal(100000m, tb.GetProperty("totalCredit").GetDecimal());
            Assert.Equal(0m, tb.GetProperty("difference").GetDecimal());

            var modules = data.GetProperty("modules").EnumerateArray().ToList();
            Assert.Equal(12, modules.Count);

            foreach (var mod in modules)
            {
                Assert.True(mod.GetProperty("isMatched").GetBoolean(), $"Module {mod.GetProperty("moduleKey").GetString()} should match GL!");
                Assert.True(mod.GetProperty("accountCount").GetInt32() >= 1);
            }
        }

        [Fact]
        public async Task ModuleReport_WorksForAll12Modules_AndRejectsInvalidModuleKey()
        {
            using var db = CreateDbContext(nameof(ModuleReport_WorksForAll12Modules_AndRejectsInvalidModuleKey));
            await SeedAllModulesAsync(db);
            var ctrl = CreateController(db, branchId: 1, isHo: true);

            string[] validKeys =
            {
                "saving", "fd", "rd", "pigmy", "loan", "share",
                "investment", "deadstock", "cash", "bank", "branch-ledger", "customer"
            };

            foreach (var key in validKeys)
            {
                var doc = ParseJson(await ctrl.GetModuleReport(key, branchId: 1, financialYearId: 1));
                Assert.Equal(key, doc.GetProperty("moduleKey").GetString());
                Assert.True(doc.GetProperty("rows").GetArrayLength() >= 1, $"Expected rows for module '{key}'");
            }

            var badRes = await ctrl.GetModuleReport("invalid-module", branchId: 1);
            Assert.IsType<BadRequestObjectResult>(badRes);
        }

        [Fact]
        public async Task BranchScope_NonHoUser_CannotSeeOtherBranchOpeningBalances()
        {
            using var db = CreateDbContext(nameof(BranchScope_NonHoUser_CannotSeeOtherBranchOpeningBalances));
            await SeedAllModulesAsync(db);
            var ctrl = CreateController(db, branchId: 1, isHo: false);

            // Non-HO Branch 1 user tries requesting Branch 2 -> must remain strictly scoped to Branch 1
            var savingDoc = ParseJson(await ctrl.GetModuleReport("saving", branchId: 2, financialYearId: 1));
            var rows = savingDoc.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(rows);
            Assert.Equal("SB-001", rows[0].GetProperty("accountNo").GetString());
        }

        [Fact]
        public async Task Meta_ReturnsFinancialYearsAndBranchScope_AndSqlFiltersWork()
        {
            using var db = CreateDbContext(nameof(Meta_ReturnsFinancialYearsAndBranchScope_AndSqlFiltersWork));
            await SeedAllModulesAsync(db);
            var ctrl = CreateController(db, branchId: 1, isHo: true);

            var metaDoc = ParseJson(await ctrl.GetMeta(branchId: 1));
            Assert.Equal(1, metaDoc.GetProperty("branchId").GetInt32());
            Assert.Equal("मुख्य शाखा", metaDoc.GetProperty("branchName").GetString());
            Assert.Equal(1, metaDoc.GetProperty("financialYearId").GetInt32());
            Assert.Single(metaDoc.GetProperty("financialYears").EnumerateArray());

            // Verify SQL status filter excludes Closed when only Active exists, while keeping filterOptions intact
            var closedSavingDoc = ParseJson(await ctrl.GetModuleReport("saving", branchId: 1, status: "Closed"));
            Assert.Empty(closedSavingDoc.GetProperty("rows").EnumerateArray());
            Assert.Single(closedSavingDoc.GetProperty("filterOptions").EnumerateArray());

            var activeSavingDoc = ParseJson(await ctrl.GetModuleReport("saving", branchId: 1, schemeId: 1, status: "Active"));
            Assert.Single(activeSavingDoc.GetProperty("rows").EnumerateArray());
        }

        [Fact]
        public async Task RdOpeningBalance_StaysImmutable_AfterPostCutoffInstallment()
        {
            using var db = CreateDbContext(nameof(RdOpeningBalance_StaysImmutable_AfterPostCutoffInstallment));
            await SeedAllModulesAsync(db);

            // Simulate post-31/03/2026 RD installment collection on 05/04/2026 (₹1,000)
            var rdAcc = await db.RdAccounts.FindAsync(1);
            Assert.NotNull(rdAcc);
            rdAcc!.TotalDepositedAmount = 13000m;
            rdAcc.TotalPaidInstallments = 13;

            db.RdTransactions.Add(new RdTransaction
            {
                RdTransactionID = 101,
                BranchID = 1,
                FinancialYearID = 1,
                RdAccountID = 1,
                TransactionDate = new DateTime(2026, 4, 5),
                TransactionType = "Installment",
                InstallmentNo = 13,
                DebitCredit = "Cr",
                PrincipalAmount = 1000m,
                BalanceAfterTxn = 13000m
            });
            await db.SaveChangesAsync();

            var obCtrl = CreateController(db, branchId: 1, isHo: true);

            // 1. OpeningBalanceReports summary must stay frozen at ₹12,000 and match GL (Diff = 0)
            var summary = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 1));
            var rdSummary = summary.GetProperty("modules").EnumerateArray()
                .Single(m => m.GetProperty("moduleKey").GetString() == "rd");
            Assert.Equal(12000m, rdSummary.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(12000m, rdSummary.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, rdSummary.GetProperty("difference").GetDecimal());
            Assert.True(rdSummary.GetProperty("isMatched").GetBoolean());

            // 2. OpeningBalanceReports module/rd must show depositAmount=₹12,000 (OB) & currentBalance=₹13,000
            var rdReport = ParseJson(await obCtrl.GetModuleReport("rd", branchId: 1, financialYearId: 1));
            var rdRow = Assert.Single(rdReport.GetProperty("rows").EnumerateArray());
            Assert.Equal(12000m, rdRow.GetProperty("depositAmount").GetDecimal());
            Assert.Equal(12, rdRow.GetProperty("paidInstallments").GetInt32());
            Assert.Equal(13000m, rdRow.GetProperty("currentBalance").GetDecimal());

            // 3. GET /api/RdAccounts must expose frozen openingBalance=₹12,000 alongside live totalDepositedAmount=₹13,000
            var rdCtrl = new RdAccountsController(db);
            rdCtrl.ControllerContext = obCtrl.ControllerContext;
            var rdListRes = await rdCtrl.GetRdAccounts(branchId: 1);
            var rdListDoc = ParseJson(rdListRes.Result!);
            var accRow = Assert.Single(rdListDoc.EnumerateArray());
            Assert.Equal(12000m, accRow.GetProperty("openingBalance").GetDecimal());
            Assert.Equal(12, accRow.GetProperty("openingPaidInstallments").GetInt32());
            Assert.Equal(13000m, accRow.GetProperty("totalDepositedAmount").GetDecimal());
            Assert.Equal(13, accRow.GetProperty("totalPaidInstallments").GetInt32());
        }

        [Fact]
        public async Task PigmyOpeningBalance_DoesNotLeakPostCutoffNewAccountCollections()
        {
            using var db = CreateDbContext(nameof(PigmyOpeningBalance_DoesNotLeakPostCutoffNewAccountCollections));
            await SeedAllModulesAsync(db);

            // Add brand-new Pigmy account opened on 05/04/2026 with ₹500 collection (no PigmyOpeningBalance)
            db.PigmyAccounts.Add(new PigmyAccount
            {
                PigmyAccountID = 2,
                BranchID = 1,
                CustomerID = 10,
                PigmySchemeID = 1,
                PigmyAgentID = 1,
                AccountNo = "PG-NEW-002",
                OpeningDate = new DateTime(2026, 4, 5),
                MaturityDate = new DateTime(2027, 4, 5),
                TotalDepositedAmount = 500m,
                Status = "Active"
            });
            db.PigmyTransactions.Add(new PigmyTransaction
            {
                PigmyTransactionID = 201,
                PigmyAccountID = 2,
                TransactionDate = new DateTime(2026, 4, 5),
                ValueDate = new DateTime(2026, 4, 5),
                TransactionType = "DEPOSIT",
                CrAmount = 500m,
                DrAmount = 0m,
                BalanceAmount = 500m,
                Narration = "Post-FY collection"
            });
            await db.SaveChangesAsync();

            var obCtrl = CreateController(db, branchId: 1, isHo: true);
            var pgCtrl = new PigmyAccountsController(db);
            pgCtrl.ControllerContext = obCtrl.ControllerContext;

            // All accounts: migrated account has OB=8000, new post-FY account must have OB=0 (NOT 500!)
            var allRes = await pgCtrl.GetPigmyAccounts(agentId: null, branchId: 1, customerId: null, status: null);
            var allList = allRes.Value!.ToList();
            Assert.Equal(2, allList.Count);
            Assert.Equal(8000m, allList.Single(a => a.PigmyAccountID == 1).OpeningBalance);
            Assert.Equal(0m, allList.Single(a => a.PigmyAccountID == 2).OpeningBalance);

            // excludeClosed=true must ALSO preserve immutable OB (never fall back to TotalDepositedAmount)
            var activeRes = await pgCtrl.GetPigmyAccounts(agentId: null, branchId: 1, customerId: null, status: null, excludeClosed: true);
            var activeList = activeRes.Value!.ToList();
            Assert.Equal(8000m, activeList.Single(a => a.PigmyAccountID == 1).OpeningBalance);
            Assert.Equal(0m, activeList.Single(a => a.PigmyAccountID == 2).OpeningBalance);

            // migratedOnly=true must exclude the new 05/04/2026 account completely
            var migRes = await pgCtrl.GetPigmyAccounts(agentId: null, branchId: 1, customerId: null, status: null, migratedOnly: true);
            var migList = migRes.Value!.ToList();
            Assert.Single(migList);
            Assert.Equal(1, migList[0].PigmyAccountID);
            Assert.Equal(8000m, migList[0].OpeningBalance);
        }

        [Fact]
        public async Task PigmyOpeningBalance_PreservedInGlSyncAndRecon_WhenAccountClosedAfterCutoff()
        {
            using var db = CreateDbContext(nameof(PigmyOpeningBalance_PreservedInGlSyncAndRecon_WhenAccountClosedAfterCutoff));
            await SeedAllModulesAsync(db);

            // Close the migrated Pigmy account on 10/04/2026 (AFTER 31/03/2026 cutoff)
            var pgAcc = await db.PigmyAccounts.FindAsync(1);
            Assert.NotNull(pgAcc);
            pgAcc!.Status = "Closed";
            pgAcc.TotalDepositedAmount = 0m;
            db.PigmyAccountClosures.Add(new PigmyAccountClosure
            {
                PigmyClosureID = 1,
                PigmyAccountID = 1,
                BranchID = 1,
                ClosureDate = new DateTime(2026, 4, 10),
                GrossDepositBalance = 9500m,
                NetPayableAmount = 9500m,
                PaymentMode = "Cash"
            });
            await db.SaveChangesAsync();

            var obCtrl = CreateController(db, branchId: 1, isHo: true);
            var pgCtrl = new PigmyAccountsController(db);
            pgCtrl.ControllerContext = obCtrl.ControllerContext;

            // 1. GL Reconciliation must STILL include the closed-after-cutoff account's ₹8,000 OB
            var reconRes = await pgCtrl.GetGlReconciliation(branchId: 1);
            var reconDoc = ParseJson(reconRes.Result!);
            var reconSummary = reconDoc.GetProperty("summary");
            Assert.Equal(8000m, reconSummary.GetProperty("slTotalMigratedBalance").GetDecimal());
            Assert.Equal(8000m, reconSummary.GetProperty("glLiabilityOpeningBalance").GetDecimal());
            Assert.Equal(0m, reconSummary.GetProperty("difference").GetDecimal());
            Assert.Equal("Reconciled", reconSummary.GetProperty("status").GetString());

            // 2. SyncAllGlOpeningBalances must NOT wipe BranchLedgerOpeningBalance (204) to 0
            await pgCtrl.SyncAllGlOpeningBalances();
            var glRow = await db.BranchLedgerOpeningBalances.AsNoTracking()
                .FirstOrDefaultAsync(b => b.BranchID == 1 && b.FinancialYearID == 1 && b.LedgerID == 204);
            Assert.NotNull(glRow);
            Assert.Equal(8000m, glRow!.OpeningBalance);

            // 3. OpeningBalanceReports summary must STILL show ₹8,000 matched
            var summary = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 1));
            var pgSummary = summary.GetProperty("modules").EnumerateArray()
                .Single(m => m.GetProperty("moduleKey").GetString() == "pigmy");
            Assert.Equal(8000m, pgSummary.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(8000m, pgSummary.GetProperty("glOpeningTotal").GetDecimal());
            Assert.True(pgSummary.GetProperty("isMatched").GetBoolean());
        }

        [Fact]
        public async Task MidYearOpeningDate_30June2025_RdAndPigmyOpeningBalancesPreserved()
        {
            using var db = CreateDbContext(nameof(MidYearOpeningDate_30June2025_RdAndPigmyOpeningBalancesPreserved));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2025-26",
                StartDate = new DateTime(2025, 4, 1),
                EndDate = new DateTime(2026, 3, 31),
                IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities" });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 203, LedgerName = "आवर्ती ठेव देयता", GroupID = 2, AccountType = "Deposits", IsActive = true },
                new Ledger { LedgerID = 204, LedgerName = "पिग्मी ठेव देयता", GroupID = 2, AccountType = "Deposits", IsActive = true }
            );
            db.Customers.Add(new Customer { CustomerID = 10, CIFNo = "CIF0010", BranchID = 1, FirstName = "संतोष", LastName = "जोशी", MobileNo = "9999999991" });
            db.RdSchemes.Add(new RdScheme { RdSchemeID = 1, SchemeCode = "RD1", SchemeName = "मासिक आरडी", RdLiabilityLedgerID = 203, IsActive = true });
            db.PigmySchemes.Add(new PigmyScheme { PigmySchemeID = 1, SchemeCode = "PG1", SchemeName = "दैनंदिन पिग्मी", PigmyLiabilityLedgerID = 204, Status = "Active" });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 1, BranchID = 1, AgentName = "अजय कुलकर्णी" });

            // Mid-year RD migrated on 30/06/2025 (₹15,000, 15 installments) + post-migration collection on 15/07/2025 (+₹1,000)
            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 10,
                RdSchemeID = 1,
                AccountNo = "RD-MID-01",
                OpeningDate = new DateTime(2025, 6, 30),
                MaturityDate = new DateTime(2027, 6, 30),
                InstallmentAmount = 1000m,
                DurationMonths = 24,
                TotalPaidInstallments = 16,
                TotalDepositedAmount = 16000m,
                InterestRate = 8m,
                MaturityAmount = 26000m,
                IsLegacyAccount = true,
                Status = "Active"
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 1,
                BranchID = 1,
                VoucherNo = "JV-RD-OP-RD-MID-01",
                VoucherDate = new DateTime(2025, 6, 30),
                VoucherType = "Journal",
                TotalAmount = 15000m,
                Status = "Approved"
            });
            db.RdTransactions.AddRange(
                new RdTransaction
                {
                    RdTransactionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    RdAccountID = 1,
                    VoucherID = 1,
                    TransactionDate = new DateTime(2025, 6, 30),
                    TransactionType = "Installment",
                    InstallmentNo = 15,
                    DebitCredit = "Cr",
                    PrincipalAmount = 15000m,
                    BalanceAfterTxn = 15000m,
                    Narration = "मायग्रेटेड आरडी खाते सुरुवाती शिल्लक: RD-MID-01"
                },
                new RdTransaction
                {
                    RdTransactionID = 2,
                    BranchID = 1,
                    FinancialYearID = 1,
                    RdAccountID = 1,
                    TransactionDate = new DateTime(2025, 7, 15),
                    TransactionType = "Installment",
                    InstallmentNo = 16,
                    DebitCredit = "Cr",
                    PrincipalAmount = 1000m,
                    BalanceAfterTxn = 16000m,
                    Narration = "आरडी हप्ता भरणा"
                }
            );

            // Mid-year Pigmy migrated on 30/06/2025 (₹6,000), collected on 15/07/2025 (+₹500), then closed on 01/08/2025
            db.PigmyAccounts.Add(new PigmyAccount
            {
                PigmyAccountID = 1,
                BranchID = 1,
                CustomerID = 10,
                PigmySchemeID = 1,
                PigmyAgentID = 1,
                AccountNo = "PG-MID-01",
                OpeningDate = new DateTime(2025, 6, 30),
                MaturityDate = new DateTime(2026, 6, 30),
                TotalDepositedAmount = 0m,
                Status = "Closed"
            });
            db.PigmyOpeningBalances.Add(new PigmyOpeningBalance
            {
                PigmyOpeningBalanceID = 1,
                PigmyAccountID = 1,
                FinancialYear = "2025-26",
                AsOfDate = new DateTime(2025, 6, 30),
                MigratedBalanceAmount = 6000m,
                IsPostedToLedger = true
            });
            db.PigmyAccountClosures.Add(new PigmyAccountClosure
            {
                PigmyClosureID = 1,
                PigmyAccountID = 1,
                BranchID = 1,
                ClosureDate = new DateTime(2025, 8, 1),
                GrossDepositBalance = 6500m,
                NetPayableAmount = 6500m,
                PaymentMode = "Cash"
            });
            await db.SaveChangesAsync();

            var obCtrl = CreateController(db, branchId: 1, isHo: true);
            var rdCtrl = new RdAccountsController(db) { ControllerContext = obCtrl.ControllerContext };
            var pgCtrl = new PigmyAccountsController(db) { ControllerContext = obCtrl.ControllerContext };

            // Sync RD & Pigmy GL Opening Balances — must capture 30/06/2025 amounts cleanly
            await rdCtrl.SyncRdOpeningBalances();
            await pgCtrl.SyncAllGlOpeningBalances();

            // 1. Summary must show RD=₹15,000 & Pigmy=₹6,000 both matched with GL
            var summary = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 1));
            var mods = summary.GetProperty("modules").EnumerateArray().ToList();
            var rdMod = mods.Single(m => m.GetProperty("moduleKey").GetString() == "rd");
            var pgMod = mods.Single(m => m.GetProperty("moduleKey").GetString() == "pigmy");
            Assert.Equal(15000m, rdMod.GetProperty("principalTotal").GetDecimal());
            Assert.True(rdMod.GetProperty("isMatched").GetBoolean());
            Assert.Equal(6000m, pgMod.GetProperty("principalTotal").GetDecimal());
            Assert.True(pgMod.GetProperty("isMatched").GetBoolean());

            // 2. RD module report must show 30/06/2025 OB=₹15,000 (15 inst) & live=₹16,000
            var rdRep = ParseJson(await obCtrl.GetModuleReport("rd", branchId: 1, financialYearId: 1));
            var rdRow = Assert.Single(rdRep.GetProperty("rows").EnumerateArray());
            Assert.Equal(15000m, rdRow.GetProperty("depositAmount").GetDecimal());
            Assert.Equal(15, rdRow.GetProperty("paidInstallments").GetInt32());
            Assert.Equal("2025-06-30", rdRow.GetProperty("asOfDate").GetString());
            Assert.Equal(16000m, rdRow.GetProperty("currentBalance").GetDecimal());
        }

        [Fact]
        public async Task MultiYear_2027_2028_AndCustomAsOfDate_ComputesExactCutoffBalances()
        {
            using var db = CreateDbContext(nameof(MultiYear_2027_2028_AndCustomAsOfDate_ComputesExactCutoffBalances));
            await SeedAllModulesAsync(db);

            // Add FY 2027-28 (starting 2027-04-01 -> cutoff 2027-03-31)
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 2,
                YearCode = "2027-28",
                StartDate = new DateTime(2027, 4, 1),
                EndDate = new DateTime(2028, 3, 31),
                IsActive = false
            });

            // RD #1 (OB ₹12,000 on 31/03/2026) + ₹1,000 on 05/10/2026 + ₹1,000 on 05/04/2027 -> live ₹14,000
            var rdAcc = await db.RdAccounts.FindAsync(1);
            rdAcc!.TotalDepositedAmount = 14000m;
            rdAcc.TotalPaidInstallments = 14;
            db.RdTransactions.AddRange(
                new RdTransaction
                {
                    RdTransactionID = 201, BranchID = 1, FinancialYearID = 1, RdAccountID = 1,
                    TransactionDate = new DateTime(2026, 10, 5), TransactionType = "Installment",
                    InstallmentNo = 13, DebitCredit = "Cr", PrincipalAmount = 1000m, BalanceAfterTxn = 13000m
                },
                new RdTransaction
                {
                    RdTransactionID = 202, BranchID = 1, FinancialYearID = 2, RdAccountID = 1,
                    TransactionDate = new DateTime(2027, 4, 5), TransactionType = "Installment",
                    InstallmentNo = 14, DebitCredit = "Cr", PrincipalAmount = 1000m, BalanceAfterTxn = 14000m
                }
            );

            // Pigmy #1 (OB ₹8,000 on 31/03/2026) + ₹1,500 on 05/10/2026 + ₹500 on 05/04/2027 -> live ₹10,000
            var pgAcc = await db.PigmyAccounts.FindAsync(1);
            pgAcc!.TotalDepositedAmount = 10000m;
            db.PigmyTransactions.AddRange(
                new PigmyTransaction
                {
                    PigmyTransactionID = 301, PigmyAccountID = 1, TransactionDate = new DateTime(2026, 3, 31),
                    ValueDate = new DateTime(2026, 3, 31), TransactionType = "OPENING_BALANCE",
                    CrAmount = 8000m, DrAmount = 0m, BalanceAmount = 8000m, Narration = "Opening"
                },
                new PigmyTransaction
                {
                    PigmyTransactionID = 302, PigmyAccountID = 1, TransactionDate = new DateTime(2026, 10, 5),
                    ValueDate = new DateTime(2026, 10, 5), TransactionType = "DEPOSIT",
                    CrAmount = 1500m, DrAmount = 0m, BalanceAmount = 9500m, Narration = "FY 26-27 collection"
                },
                new PigmyTransaction
                {
                    PigmyTransactionID = 303, PigmyAccountID = 1, TransactionDate = new DateTime(2027, 4, 5),
                    ValueDate = new DateTime(2027, 4, 5), TransactionType = "DEPOSIT",
                    CrAmount = 500m, DrAmount = 0m, BalanceAmount = 10000m, Narration = "FY 27-28 collection"
                }
            );
            await db.SaveChangesAsync();

            var obCtrl = CreateController(db, branchId: 1, isHo: true);

            // 1. Selecting FY 2027-28 (financialYearId=2) automatically computes cutoff 2027-03-31:
            //    RD = ₹13,000 (excludes 05/04/2027), Pigmy = ₹9,500 (excludes 05/04/2027)
            var rd2027 = ParseJson(await obCtrl.GetModuleReport("rd", branchId: 1, financialYearId: 2));
            Assert.Equal("2027-03-31", rd2027.GetProperty("effectiveCutoffDate").GetString());
            var rd2027Row = Assert.Single(rd2027.GetProperty("rows").EnumerateArray());
            Assert.Equal(13000m, rd2027Row.GetProperty("depositAmount").GetDecimal());
            Assert.Equal(14000m, rd2027Row.GetProperty("currentBalance").GetDecimal());

            var pg2027 = ParseJson(await obCtrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 2));
            Assert.Equal("2027-03-31", pg2027.GetProperty("effectiveCutoffDate").GetString());
            var pg2027Row = Assert.Single(pg2027.GetProperty("rows").EnumerateArray());
            Assert.Equal(9500m, pg2027Row.GetProperty("openingBalance").GetDecimal());
            Assert.Equal(10000m, pg2027Row.GetProperty("currentBalance").GetDecimal());

            // 2. Custom asOfDate = 2026-10-01 (before 05/10/2026 collections) returns ₹12,000 (RD) & ₹8,000 (Pigmy)
            var rdOct1 = ParseJson(await obCtrl.GetModuleReport("rd", branchId: 1, financialYearId: 1, asOfDate: new DateTime(2026, 10, 1)));
            Assert.Equal(12000m, Assert.Single(rdOct1.GetProperty("rows").EnumerateArray()).GetProperty("depositAmount").GetDecimal());

            var pgOct1 = ParseJson(await obCtrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 1, asOfDate: new DateTime(2026, 10, 1)));
            Assert.Equal(8000m, Assert.Single(pgOct1.GetProperty("rows").EnumerateArray()).GetProperty("openingBalance").GetDecimal());
        }

        [Fact]
        public async Task GetBalanceSheet_OpeningOnlyMode_ShowsStrictlyOpeningBalances_IgnoresPostOpeningVouchers()
        {
            using var db = CreateDbContext(nameof(GetBalanceSheet_OpeningOnlyMode_ShowsStrictlyOpeningBalances_IgnoresPostOpeningVouchers));

            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true },
                new FinancialYear { FinancialYearID = 2, YearCode = "2027-28", StartDate = new DateTime(2027, 4, 1), EndDate = new DateTime(2028, 3, 31), IsActive = false }
            );
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "BR2", BranchName = "शाखा २", BranchType = "Branch", IsActive = true }
            );

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "रोख व बँक शिल्लक", NatureOfGroup = "Assets", DisplayOrder = 1 },
                new AccountGroup { GroupID = 2, GroupName = "ठेवी व भाग भांडवल", NatureOfGroup = "Liabilities", DisplayOrder = 1 },
                new AccountGroup { GroupID = 3, GroupName = "व्याज उत्पन्न", NatureOfGroup = "Income", DisplayOrder = 1 }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "बचत ठेव", GroupID = 2, AccountType = "Deposits", IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "कर्ज व्याज उत्पन्न", GroupID = 3, AccountType = "Income", IsActive = true }
            );

            // Opening balances for FY 2026-27: Branch 1 = ₹5,00,000, Branch 2 = ₹1,00,000
            // Opening balances for FY 2027-28: Branch 1 = ₹7,00,000
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 101, OpeningBalance = 500000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 201, OpeningBalance = 500000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 3, BranchID = 2, FinancialYearID = 1, LedgerID = 101, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 4, BranchID = 2, FinancialYearID = 1, LedgerID = 201, OpeningBalance = 100000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 5, BranchID = 1, FinancialYearID = 2, LedgerID = 101, OpeningBalance = 700000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 6, BranchID = 1, FinancialYearID = 2, LedgerID = 201, OpeningBalance = 700000m, OpeningBalanceType = "Cr" }
            );

            // Post-opening approved voucher on 05/04/2026: Cash Dr ₹1,25,000, Saving Cr ₹1,00,000, Interest Income Cr ₹25,000
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 500,
                VoucherNo = "RV-2026-001",
                VoucherDate = new DateTime(2026, 4, 5),
                VoucherType = "Receipt",
                BranchID = 1,
                TotalAmount = 125000m,
                Status = "Approved",
                Narration = "Post-opening live receipt"
            });
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherDetailID = 5001, VoucherID = 500, LedgerID = 101, DrCr = "Dr", Amount = 125000m },
                new VoucherDetail { VoucherDetailID = 5002, VoucherID = 500, LedgerID = 201, DrCr = "Cr", Amount = 100000m },
                new VoucherDetail { VoucherDetailID = 5003, VoucherID = 500, LedgerID = 301, DrCr = "Cr", Amount = 25000m }
            );
            await db.SaveChangesAsync();

            var reportsCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()))
            {
                ControllerContext = CreateController(db, branchId: 1, isHo: true).ControllerContext
            };

            // 1. openingOnly=true on Branch 1 FY 2026-27 MUST show strictly ₹5,00,000 (ignores ₹1,25,000 live voucher & ₹25,000 P&L)
            var obRes = await reportsCtrl.GetBalanceSheet(fromDate: null, toDate: null, branchId: 1, openingOnly: true, financialYearId: 1);
            var obDto = Assert.IsType<BalanceSheetDto>(obRes.Value);
            Assert.Equal(500000m, obDto.TotalAssets);
            Assert.Equal(500000m, obDto.TotalLiabilities);
            Assert.True(obDto.IsTallied);
            Assert.Equal("31/03/2026", obDto.CurrentYearLabel);
            Assert.Equal(0, obDto.PendingVouchersCount);

            // 2. openingOnly=true on Branch 2 FY 2026-27 shows strictly ₹1,00,000; All branches (branchId=null) shows ₹6,00,000
            var obBr2 = Assert.IsType<BalanceSheetDto>((await reportsCtrl.GetBalanceSheet(null, null, branchId: 2, openingOnly: true, financialYearId: 1)).Value);
            Assert.Equal(100000m, obBr2.TotalAssets);
            Assert.Equal(100000m, obBr2.TotalLiabilities);

            var obAll = Assert.IsType<BalanceSheetDto>((await reportsCtrl.GetBalanceSheet(null, null, branchId: null, openingOnly: true, financialYearId: 1)).Value);
            Assert.Equal(600000m, obAll.TotalAssets);
            Assert.Equal(600000m, obAll.TotalLiabilities);

            // 3. openingOnly=true on FY 2027-28 (financialYearId=2) shows strictly ₹7,00,000 with 31/03/2027 label
            var obFy27 = Assert.IsType<BalanceSheetDto>((await reportsCtrl.GetBalanceSheet(null, null, branchId: 1, openingOnly: true, financialYearId: 2)).Value);
            Assert.Equal(700000m, obFy27.TotalAssets);
            Assert.Equal(700000m, obFy27.TotalLiabilities);
            Assert.Equal("31/03/2027", obFy27.CurrentYearLabel);

            // 4. Normal live Balance Sheet (openingOnly=false) still includes the ₹1,25,000 voucher + ₹25,000 Net Profit = ₹6,25,000
            var liveDto = Assert.IsType<BalanceSheetDto>((await reportsCtrl.GetBalanceSheet(
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 4, 30),
                branchId: 1,
                openingOnly: false)).Value);
            Assert.Equal(625000m, liveDto.TotalAssets);
            Assert.Equal(625000m, liveDto.TotalLiabilities);
            Assert.True(liveDto.IsTallied);
        }

        [Fact]
        public async Task GetModuleReport_AllTwelveModules_AlwaysReturnEffectiveCutoffDate_ForDefaultFyCustomDateAndNextFy()
        {
            using var db = CreateDbContext(nameof(GetModuleReport_AllTwelveModules_AlwaysReturnEffectiveCutoffDate_ForDefaultFyCustomDateAndNextFy));

            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true },
                new FinancialYear { FinancialYearID = 2, YearCode = "2027-28", StartDate = new DateTime(2027, 4, 1), EndDate = new DateTime(2028, 3, 31), IsActive = false }
            );
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);
            string[] allModules =
            {
                "saving", "fd", "rd", "pigmy", "loan", "share",
                "investment", "deadstock", "cash", "bank", "branch-ledger", "customer"
            };

            foreach (var mod in allModules)
            {
                var fy1Json = ParseJson(await ctrl.GetModuleReport(mod, branchId: 1, financialYearId: 1));
                Assert.Equal("2026-03-31", fy1Json.GetProperty("effectiveCutoffDate").GetString());
                Assert.Equal("2026-27", fy1Json.GetProperty("financialYearCode").GetString());
                Assert.False(fy1Json.GetProperty("isAsOfMode").GetBoolean());

                var customJson = ParseJson(await ctrl.GetModuleReport(mod, branchId: 1, financialYearId: 1, asOfDate: new DateTime(2025, 6, 30)));
                if (mod == "customer")
                {
                    Assert.Equal("2026-03-31", customJson.GetProperty("effectiveCutoffDate").GetString());
                    Assert.Equal("2025-06-30", customJson.GetProperty("requestedCutoffDate").GetString());
                    Assert.True(customJson.GetProperty("isHistoricalBaselineOnly").GetBoolean());
                }
                else
                {
                    Assert.Equal("2025-06-30", customJson.GetProperty("effectiveCutoffDate").GetString());
                    Assert.True(customJson.GetProperty("isAsOfMode").GetBoolean());
                }

                var fy2Json = ParseJson(await ctrl.GetModuleReport(mod, branchId: 1, financialYearId: 2));
                if (mod == "customer")
                {
                    Assert.Equal("2026-03-31", fy2Json.GetProperty("effectiveCutoffDate").GetString());
                    Assert.Equal("2027-03-31", fy2Json.GetProperty("requestedCutoffDate").GetString());
                    Assert.Equal("2027-28", fy2Json.GetProperty("financialYearCode").GetString());
                    Assert.True(fy2Json.GetProperty("isHistoricalBaselineOnly").GetBoolean());
                }
                else
                {
                    Assert.Equal("2027-03-31", fy2Json.GetProperty("effectiveCutoffDate").GetString());
                    Assert.Equal("2027-28", fy2Json.GetProperty("financialYearCode").GetString());
                    Assert.True(fy2Json.GetProperty("isAsOfMode").GetBoolean());
                }
            }
        }

        [Fact]
        public async Task LoanOpeningBalance_RemainsImmutable_AfterPostOpeningCollectionClosureAndGlSync()
        {
            using var db = CreateDbContext(nameof(LoanOpeningBalance_RemainsImmutable_AfterPostOpeningCollectionClosureAndGlSync));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupName = "कर्जे व येणी", NatureOfGroup = "Assets", DisplayOrder = 1 });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 501, LedgerCode = "501", LedgerName = "हमी कर्ज खाते", GroupID = 1, AccountType = "Loan", IsActive = true },
                new Ledger { LedgerID = 502, LedgerCode = "502", LedgerName = "येणे कर्ज व्याज खाते", GroupID = 1, AccountType = "Receivable", IsActive = true }
            );
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 10,
                LoanCode = "LN01",
                LoanType = "हमी कर्ज",
                LoanLedgerID = 501,
                ReceivableInterestLedgerID = 502,
                InterestRate = 12m,
                IsActive = true
            });
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "राम", LastName = "पाटील" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "शाम", LastName = "जाधव" }
            );

            // Two legacy opening loans as of 31/03/2026:
            // Loan 1: Opening Principal ₹1,00,000 (Pure ₹90k + CapInt ₹10k), Interest ₹5,000, Overdue ₹1,000 -> AFTER 10/04 recovery, live balance drops to ₹80,000 / ₹0 / ₹0
            // Loan 2: Opening Principal ₹50,000, Interest ₹2,000 -> AFTER 15/04 OTS closure, live balance drops to ₹0 and Status = "Closed_OTS"
            db.LoanAccounts.AddRange(
                new LoanAccount
                {
                    LoanAccountID = 101,
                    BranchID = 1,
                    CustomerID = 1,
                    LoanRateID = 10,
                    LoanAccountNo = "00120100000011",
                    LegacyAccountNumber = "1",
                    OpeningDate = new DateTime(2026, 3, 31),
                    LoanDisbursementDate = new DateTime(2024, 5, 10),
                    MaturityDate = new DateTime(2027, 5, 10),
                    SanctionedAmount = 120000m,
                    InterestRate = 12m,
                    OpeningPrincipalBalance = 100000m,
                    OpeningPurePrincipalBalance = 90000m,
                    OpeningCapitalizedInterestAmount = 10000m,
                    OpeningInterestBalance = 5000m,
                    OpeningOverdueInterestBalance = 1000m,
                    OpeningInterestProvisionBalance = 3000m,
                    PrincipalBalance = 80000m, // mutated by 10/04 collection
                    PurePrincipalBalance = 80000m,
                    CapitalizedInterestAmount = 0m,
                    InterestBalance = 0m,
                    OverdueInterestBalance = 0m,
                    InterestProvisionBalance = 0m,
                    InitialNpaClassification = "SubStandard",
                    IsOpeningBalance = true,
                    Status = "Active"
                },
                new LoanAccount
                {
                    LoanAccountID = 102,
                    BranchID = 1,
                    CustomerID = 2,
                    LoanRateID = 10,
                    LoanAccountNo = "00120100000022",
                    LegacyAccountNumber = "2",
                    OpeningDate = new DateTime(2026, 3, 31),
                    LoanDisbursementDate = new DateTime(2023, 8, 1),
                    MaturityDate = new DateTime(2026, 8, 1),
                    SanctionedAmount = 60000m,
                    InterestRate = 12m,
                    OpeningPrincipalBalance = 50000m,
                    OpeningPurePrincipalBalance = 50000m,
                    OpeningCapitalizedInterestAmount = 0m,
                    OpeningInterestBalance = 2000m,
                    OpeningOverdueInterestBalance = 0m,
                    OpeningInterestProvisionBalance = 0m,
                    PrincipalBalance = 0m, // mutated by 15/04 OTS closure
                    PurePrincipalBalance = 0m,
                    InterestBalance = 0m,
                    OverdueInterestBalance = 0m,
                    IsOpeningBalance = true,
                    Status = "Closed_OTS"
                }
            );
            db.LoanCollections.AddRange(
                new LoanCollection { LoanCollectionID = 1, LoanAccountID = 101, BranchID = 1, CollectionDate = new DateTime(2026, 4, 10), PrincipalCollected = 20000m, ReceivableInterestCollected = 5000m, TotalAmountReceived = 26000m },
                new LoanCollection { LoanCollectionID = 2, LoanAccountID = 102, BranchID = 1, CollectionDate = new DateTime(2026, 4, 15), PrincipalCollected = 45000m, TotalAmountReceived = 45000m, IsOTS = true }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 501, OpeningBalance = 150000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 502, OpeningBalance = 8000m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var obCtrl = CreateController(db, branchId: 1, isHo: true);

            // 1. Summary MUST report ₹1,50,000 Principal (matching GL ₹1,50,000 with ₹0 diff) & ₹8,000 Interest+Overdue — NOT ₹80,000!
            var summaryJson = ParseJson(await obCtrl.GetSummary(branchId: 1, financialYearId: 1));
            var loanCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "loan");
            Assert.Equal(2, loanCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(150000m, loanCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(8000m, loanCard.GetProperty("secondaryTotal").GetDecimal());
            Assert.Equal(150000m, loanCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, loanCard.GetProperty("difference").GetDecimal());
            Assert.True(loanCard.GetProperty("isMatched").GetBoolean());

            // 2. Module report MUST show immutable opening figures alongside live currentPrincipalBalance and StatusAsOf="Active"
            var modJson = ParseJson(await obCtrl.GetModuleReport("loan", branchId: 1, financialYearId: 1));
            var totals = modJson.GetProperty("totals");
            Assert.Equal(150000m, totals.GetProperty("principalBalance").GetDecimal());
            Assert.Equal(80000m, totals.GetProperty("currentPrincipalBalance").GetDecimal());
            Assert.Equal(7000m, totals.GetProperty("interestBalance").GetDecimal());
            Assert.Equal(1000m, totals.GetProperty("overdueBalance").GetDecimal());
            Assert.Equal(158000m, totals.GetProperty("totalOutstanding").GetDecimal());
            Assert.Equal(3000m, totals.GetProperty("interestProvision").GetDecimal());

            var rows = modJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Equal(2, rows.Count);
            Assert.Equal("Active", rows[1].GetProperty("status").GetString());
            Assert.Equal("Closed_OTS", rows[1].GetProperty("currentStatus").GetString());

            // 3. Re-running SyncAllGlOpeningBalances MUST keep 31/03 GL at ₹1,50,000 & ₹8,000 (ZERO double-deduction corruption!)
            var loanCtrl = new LoanAccountsController(db) { ControllerContext = obCtrl.ControllerContext };
            await loanCtrl.SyncAllGlOpeningBalances();
            var glPrin = await db.BranchLedgerOpeningBalances.FirstAsync(b => b.LedgerID == 501);
            var glInt = await db.BranchLedgerOpeningBalances.FirstAsync(b => b.LedgerID == 502);
            Assert.Equal(150000m, glPrin.OpeningBalance);
            Assert.Equal(8000m, glInt.OpeningBalance);
        }

        [Fact]
        public async Task LoanOpeningBalance_AsOfAndNextFyMode_IncludesNewLoansAndComputesExactPointInTimeBalance()
        {
            using var db = CreateDbContext(nameof(LoanOpeningBalance_AsOfAndNextFyMode_IncludesNewLoansAndComputesExactPointInTimeBalance));

            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true },
                new FinancialYear { FinancialYearID = 2, YearCode = "2027-28", StartDate = new DateTime(2027, 4, 1), EndDate = new DateTime(2028, 3, 31), IsActive = false }
            );
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.LoanRates.Add(new LoanRate { LoanRateID = 10, LoanCode = "LN01", LoanType = "हमी कर्ज", InterestRate = 12m, IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "अमित", LastName = "कुलकर्णी" });

            // Legacy OB loan (opened 31/03/2026, ₹1,00,000): ₹30,000 collected on 10/11/2026 -> ₹70,000 as of 31/03/2027
            // New live loan (disbursed 15/06/2026, ₹50,000): ₹10,000 collected on 10/10/2026, ₹20,000 collected on 05/04/2027 -> ₹40,000 as of 31/03/2027
            // Legacy OB loan closed BEFORE 31/03/2027 (₹25,000 collected on 20/12/2026) -> excluded as of 31/03/2027
            db.LoanAccounts.AddRange(
                new LoanAccount
                {
                    LoanAccountID = 201, BranchID = 1, CustomerID = 1, LoanRateID = 10, LoanAccountNo = "1",
                    OpeningDate = new DateTime(2026, 3, 31), SanctionedAmount = 100000m,
                    OpeningPrincipalBalance = 100000m, OpeningPurePrincipalBalance = 100000m,
                    PrincipalBalance = 70000m, IsOpeningBalance = true, Status = "Active"
                },
                new LoanAccount
                {
                    LoanAccountID = 202, BranchID = 1, CustomerID = 1, LoanRateID = 10, LoanAccountNo = "2",
                    OpeningDate = new DateTime(2026, 6, 15), LoanDisbursementDate = new DateTime(2026, 6, 15),
                    SanctionedAmount = 50000m, PrincipalBalance = 20000m, IsOpeningBalance = false, Status = "Active"
                },
                new LoanAccount
                {
                    LoanAccountID = 203, BranchID = 1, CustomerID = 1, LoanRateID = 10, LoanAccountNo = "3",
                    OpeningDate = new DateTime(2026, 3, 31), SanctionedAmount = 25000m,
                    OpeningPrincipalBalance = 25000m, OpeningPurePrincipalBalance = 25000m,
                    PrincipalBalance = 0m, IsOpeningBalance = true, Status = "Closed"
                }
            );
            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 1, LoanAccountID = 202, DisbursementDate = new DateTime(2026, 6, 15),
                SanctionedAmount = 50000m, DisbursementAmount = 50000m, NetAmountPaid = 50000m, PaymentMode = "Cash"
            });
            db.LoanCollections.AddRange(
                new LoanCollection { LoanCollectionID = 1, LoanAccountID = 201, BranchID = 1, CollectionDate = new DateTime(2026, 11, 10), PrincipalCollected = 30000m, TotalAmountReceived = 30000m },
                new LoanCollection { LoanCollectionID = 2, LoanAccountID = 202, BranchID = 1, CollectionDate = new DateTime(2026, 10, 10), PrincipalCollected = 10000m, TotalAmountReceived = 10000m },
                new LoanCollection { LoanCollectionID = 3, LoanAccountID = 202, BranchID = 1, CollectionDate = new DateTime(2027, 4, 5), PrincipalCollected = 20000m, TotalAmountReceived = 20000m },
                new LoanCollection { LoanCollectionID = 4, LoanAccountID = 203, BranchID = 1, CollectionDate = new DateTime(2026, 12, 20), PrincipalCollected = 25000m, TotalAmountReceived = 25000m }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);

            // FY 2027-28 (as of 31/03/2027): Loan 201 = ₹70,000 + Loan 202 (new!) = ₹40,000 -> Total ₹1,10,000 (Loan 203 closed before cutoff excluded)
            var fy2Json = ParseJson(await ctrl.GetModuleReport("loan", branchId: 1, financialYearId: 2));
            Assert.Equal("2027-03-31", fy2Json.GetProperty("effectiveCutoffDate").GetString());
            Assert.True(fy2Json.GetProperty("isAsOfMode").GetBoolean());
            Assert.Equal(2, fy2Json.GetProperty("totals").GetProperty("count").GetInt32());
            Assert.Equal(110000m, fy2Json.GetProperty("totals").GetProperty("principalBalance").GetDecimal());
        }

        [Fact]
        public async Task LoanOpeningBalance_AutoBackfill_RestoresOriginalOpeningFromAuditLogSnapshot()
        {
            using var db = CreateDbContext(nameof(LoanOpeningBalance_AutoBackfill_RestoresOriginalOpeningFromAuditLogSnapshot));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.LoanRates.Add(new LoanRate { LoanRateID = 10, LoanCode = "LN01", LoanType = "हमी कर्ज", InterestRate = 12m, IsActive = true });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 301,
                BranchID = 1,
                LoanRateID = 10,
                LoanAccountNo = "301",
                OpeningDate = new DateTime(2026, 3, 31),
                SanctionedAmount = 120000m,
                PrincipalBalance = 60000m, // reduced by post-opening collections before upgrade
                PurePrincipalBalance = 60000m,
                InterestBalance = 0m,
                OverdueInterestBalance = 0m,
                OpeningPrincipalBalance = null, // pre-upgrade legacy row
                IsOpeningBalance = true,
                Status = "Active"
            });
            db.AuditLogs.Add(new AuditLog
            {
                UserID = 1,
                Username = "Admin",
                Action = "LOAN_OPENING_BALANCE_CREATED",
                EntityName = "LoanAccount",
                EntityID = "301",
                Timestamp = new DateTime(2026, 3, 31, 10, 0, 0),
                Details = "Loan Opening Balance Created | Payload: {\"PrincipalBalance\":100000.00,\"PurePrincipalBalance\":92000.00,\"CapitalizedInterestAmount\":8000.00,\"InterestBalance\":4500.00,\"OverdueInterestBalance\":750.00,\"InterestProvisionBalance\":2000.00}"
            });
            await db.SaveChangesAsync();

            int backfilled = await Bhisi.Api.Helpers.LoanOpeningQueryHelper.BackfillMissingOpeningSnapshotsAsync(db);
            Assert.Equal(1, backfilled);

            var reloaded = await db.LoanAccounts.AsNoTracking().FirstAsync(l => l.LoanAccountID == 301);
            Assert.Equal(100000m, reloaded.OpeningPrincipalBalance);
            Assert.Equal(92000m, reloaded.OpeningPurePrincipalBalance);
            Assert.Equal(8000m, reloaded.OpeningCapitalizedInterestAmount);
            Assert.Equal(4500m, reloaded.OpeningInterestBalance);
            Assert.Equal(750m, reloaded.OpeningOverdueInterestBalance);
            Assert.Equal(2000m, reloaded.OpeningInterestProvisionBalance);
            Assert.Equal(60000m, reloaded.PrincipalBalance); // live balance untouched!
        }

        [Fact]
        public async Task LoanOpeningBalance_StatusFilterClosed_IncludesBothClosedAndClosedOts()
        {
            using var db = CreateDbContext(nameof(LoanOpeningBalance_StatusFilterClosed_IncludesBothClosedAndClosedOts));

            db.FinancialYears.Add(new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.LoanRates.Add(new LoanRate { LoanRateID = 10, LoanCode = "LN01", LoanType = "हमी कर्ज", InterestRate = 12m, IsActive = true });
            db.LoanAccounts.AddRange(
                new LoanAccount { LoanAccountID = 401, BranchID = 1, LoanRateID = 10, LoanAccountNo = "10", OpeningDate = new DateTime(2026, 3, 31), OpeningPrincipalBalance = 50000m, PrincipalBalance = 50000m, IsOpeningBalance = true, Status = "Active" },
                new LoanAccount { LoanAccountID = 402, BranchID = 1, LoanRateID = 10, LoanAccountNo = "2", OpeningDate = new DateTime(2026, 3, 31), OpeningPrincipalBalance = 30000m, PrincipalBalance = 0m, IsOpeningBalance = true, Status = "Closed" },
                new LoanAccount { LoanAccountID = 403, BranchID = 1, LoanRateID = 10, LoanAccountNo = "3", OpeningDate = new DateTime(2026, 3, 31), OpeningPrincipalBalance = 40000m, PrincipalBalance = 0m, IsOpeningBalance = true, Status = "Closed_OTS" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);
            var closedJson = ParseJson(await ctrl.GetModuleReport("loan", branchId: 1, financialYearId: 1, status: "Closed"));
            var closedRows = closedJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Equal(2, closedRows.Count);
            Assert.Contains(closedRows, r => r.GetProperty("currentStatus").GetString() == "Closed");
            Assert.Contains(closedRows, r => r.GetProperty("currentStatus").GetString() == "Closed_OTS");
        }

        [Fact]
        public async Task LoanOpeningBalance_UsesShortNameAndCode_InFilterDropdownAndReportRows()
        {
            using var db = CreateDbContext(nameof(LoanOpeningBalance_UsesShortNameAndCode_InFilterDropdownAndReportRows));

            db.FinancialYears.Add(new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.LoanRates.AddRange(
                new LoanRate { LoanRateID = 11, LoanCode = "LN01", LoanType = "तारणी", ShortName = "सोने तारण कर्ज", InterestRate = 11m, IsActive = true },
                new LoanRate { LoanRateID = 12, LoanCode = "LN02", LoanType = "बिनतारणी", ShortName = "", InterestRate = 13m, IsActive = true }
            );
            db.LoanAccounts.AddRange(
                new LoanAccount { LoanAccountID = 501, BranchID = 1, LoanRateID = 11, LoanAccountNo = "1", LegacyAccountNumber = "105", OpeningDate = new DateTime(2026, 3, 31), OpeningPrincipalBalance = 75000m, PrincipalBalance = 75000m, IsOpeningBalance = true, Status = "Active" },
                new LoanAccount { LoanAccountID = 502, BranchID = 1, LoanRateID = 12, LoanAccountNo = "2", LegacyAccountNumber = null, LegacyAccountId = 208, OpeningDate = new DateTime(2026, 3, 31), OpeningPrincipalBalance = 25000m, PrincipalBalance = 25000m, IsOpeningBalance = true, Status = "Active" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);
            var json = ParseJson(await ctrl.GetModuleReport("loan", branchId: 1, financialYearId: 1));

            var options = json.GetProperty("filterOptions").EnumerateArray().ToList();
            Assert.Equal(2, options.Count);
            Assert.Equal("LN01 - सोने तारण कर्ज", options[0].GetProperty("name").GetString());
            Assert.Equal("LN02 - बिनतारणी", options[1].GetProperty("name").GetString());

            var rows = json.GetProperty("rows").EnumerateArray().ToList();
            var goldRow = rows.First(r => r.GetProperty("id").GetInt32() == 501);
            Assert.Equal("सोने तारण कर्ज", goldRow.GetProperty("schemeName").GetString());
            Assert.Equal("LN01", goldRow.GetProperty("loanCode").GetString());
            Assert.Equal("तारणी", goldRow.GetProperty("loanType").GetString());
            Assert.Equal("105", goldRow.GetProperty("legacyAccountNo").GetString());

            var unsecuredRow = rows.First(r => r.GetProperty("id").GetInt32() == 502);
            Assert.Equal("बिनतारणी", unsecuredRow.GetProperty("schemeName").GetString());
            Assert.Equal("LN02", unsecuredRow.GetProperty("loanCode").GetString());
            Assert.Equal("208", unsecuredRow.GetProperty("legacyAccountNo").GetString());
        }

        [Fact]
        public async Task RdOpeningBalance_ClosedAfterCutoff_ShowsActiveAsOf_ZeroCurrentBalance_AndPreservesOpeningTotal()
        {
            using var db = CreateDbContext(nameof(RdOpeningBalance_ClosedAfterCutoff_ShowsActiveAsOf_ZeroCurrentBalance_AndPreservesOpeningTotal));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities", DisplayOrder = 1 });
            db.Ledgers.Add(new Ledger { LedgerID = 203, LedgerCode = "RD01", LedgerName = "आवर्ती ठेव देयता", GroupID = 2, AccountType = "RD", IsActive = true });
            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 10,
                SchemeCode = "RD01",
                SchemeName = "मासिक आवर्ती ठेव",
                DurationMonths = 24,
                InterestRate = 8m,
                RdLiabilityLedgerID = 203,
                IsActive = true
            });
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "अशोक", LastName = "शिंदे" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "प्रवीण", LastName = "काळे" }
            );

            // Account 601: Legacy RD with ₹12,000 OB on 31/03/2026; closed AFTER cutoff on 10/05/2026
            // (RdClosureSettlementHelper preserves TotalDepositedAmount = 14000 for audit history)
            // Account 602: Legacy RD closed BEFORE cutoff on 20/03/2026 -> MUST be excluded from 31/03/2026 OB report!
            db.RdAccounts.AddRange(
                new RdAccount
                {
                    RdAccountID = 601,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CustomerID = 1,
                    RdSchemeID = 10,
                    AccountNo = "00100300000011",
                    LegacyAccountNumber = "101",
                    OpeningDate = new DateTime(2025, 4, 1),
                    InstallmentAmount = 1000m,
                    DurationMonths = 24,
                    InterestRate = 8m,
                    MaturityDate = new DateTime(2027, 4, 1),
                    MaturityAmount = 26000m,
                    TotalPaidInstallments = 14,
                    TotalDepositedAmount = 14000m,
                    LegacyAccruedInt = 550m,
                    IsLegacyAccount = true,
                    Status = "Closed",
                    ClosureDate = new DateTime(2026, 5, 10)
                },
                new RdAccount
                {
                    RdAccountID = 602,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CustomerID = 2,
                    RdSchemeID = 10,
                    AccountNo = "00100300000022",
                    LegacyAccountNumber = "102",
                    OpeningDate = new DateTime(2024, 4, 1),
                    InstallmentAmount = 1000m,
                    DurationMonths = 24,
                    InterestRate = 8m,
                    MaturityDate = new DateTime(2026, 4, 1),
                    MaturityAmount = 26000m,
                    TotalPaidInstallments = 12,
                    TotalDepositedAmount = 12000m,
                    LegacyAccruedInt = 400m,
                    IsLegacyAccount = true,
                    Status = "Closed",
                    ClosureDate = new DateTime(2026, 3, 20)
                }
            );
            db.Vouchers.AddRange(
                new Voucher { VoucherID = 6001, BranchID = 1, VoucherNo = "JV-RD-OP-601", VoucherType = "Journal", VoucherDate = new DateTime(2026, 3, 31), TotalAmount = 12000m, Status = "Approved" },
                new Voucher { VoucherID = 6002, BranchID = 1, VoucherNo = "JV-RD-OP-602", VoucherType = "Journal", VoucherDate = new DateTime(2026, 3, 31), TotalAmount = 12000m, Status = "Approved" }
            );
            db.RdTransactions.AddRange(
                new RdTransaction { RdTransactionID = 6001, BranchID = 1, FinancialYearID = 1, RdAccountID = 601, VoucherID = 6001, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "Installment", DebitCredit = "Cr", PrincipalAmount = 12000m, Narration = "Opening Migration" },
                new RdTransaction { RdTransactionID = 6002, BranchID = 1, FinancialYearID = 1, RdAccountID = 602, VoucherID = 6002, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "Installment", DebitCredit = "Cr", PrincipalAmount = 12000m, Narration = "Opening Migration" }
            );
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                LedgerID = 203,
                OpeningBalance = 12000m,
                OpeningBalanceType = "Cr"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);

            // 1. Summary MUST count only Account 601 (₹12,000) and exclude pre-cutoff closed Account 602
            var summaryJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var rdCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "rd");
            Assert.Equal(1, rdCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(12000m, rdCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(550m, rdCard.GetProperty("secondaryTotal").GetDecimal());
            Assert.Equal(12000m, rdCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, rdCard.GetProperty("difference").GetDecimal());
            Assert.True(rdCard.GetProperty("isMatched").GetBoolean());

            // 2. Module report with status="Active" MUST still include Account 601 (was Active as of 31/03/2026),
            //    with status="Active", currentStatus="Closed", depositAmount=12000, currentBalance=0 (NOT stale 14000!)
            var activeJson = ParseJson(await ctrl.GetModuleReport("rd", branchId: 1, financialYearId: 1, status: "Active"));
            var activeRows = activeJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(activeRows);
            Assert.Equal(601, activeRows[0].GetProperty("id").GetInt32());
            Assert.Equal("Active", activeRows[0].GetProperty("status").GetString());
            Assert.Equal("Closed", activeRows[0].GetProperty("currentStatus").GetString());
            Assert.Equal(12000m, activeRows[0].GetProperty("depositAmount").GetDecimal());
            Assert.Equal(0m, activeRows[0].GetProperty("currentBalance").GetDecimal());
            Assert.Equal(550m, activeRows[0].GetProperty("legacyAccruedInt").GetDecimal());

            // 3. status="Closed" filter also matches Account 601 via currentStatus="Closed"
            var closedJson = ParseJson(await ctrl.GetModuleReport("rd", branchId: 1, financialYearId: 1, status: "Closed"));
            var closedRows = closedJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(closedRows);
            Assert.Equal(601, closedRows[0].GetProperty("id").GetInt32());
        }

        [Fact]
        public async Task RdOpeningBalance_NextFyAsOfMode_IncludesAccruedInterest_AndExcludesPendingInstallments()
        {
            using var db = CreateDbContext(nameof(RdOpeningBalance_NextFyAsOfMode_IncludesAccruedInterest_AndExcludesPendingInstallments));

            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true },
                new FinancialYear { FinancialYearID = 2, YearCode = "2027-28", StartDate = new DateTime(2027, 4, 1), EndDate = new DateTime(2028, 3, 31), IsActive = false }
            );
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 10,
                SchemeCode = "RD01",
                SchemeName = "मासिक आवर्ती ठेव",
                DurationMonths = 24,
                InterestRate = 8m,
                IsActive = true
            });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "समीर", LastName = "कुलकर्णी" });

            // New live RD opened 01/06/2026 (non-legacy):
            // - Approved Installment: ₹5,000 on 01/06/2026
            // - Pending (Unapproved) Installment: ₹1,000 on 15/03/2027 -> MUST be excluded from 31/03/2027 As-Of balance!
            // - Approved Accrual: ₹350 on 31/12/2026 -> MUST be included in 31/03/2027 Accrued Interest!
            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 701,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 1,
                RdSchemeID = 10,
                AccountNo = "00100300000071",
                OpeningDate = new DateTime(2026, 6, 1),
                InstallmentAmount = 1000m,
                DurationMonths = 24,
                InterestRate = 8m,
                MaturityDate = new DateTime(2028, 6, 1),
                MaturityAmount = 26000m,
                TotalPaidInstallments = 6,
                TotalDepositedAmount = 6000m, // includes ₹1,000 pending voucher
                LegacyAccruedInt = 0m,
                CumulativeInterestAccrued = 350m,
                IsLegacyAccount = false,
                Status = "Active"
            });
            db.Vouchers.AddRange(
                new Voucher { VoucherID = 7001, BranchID = 1, VoucherNo = "RV-RD-701", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 6, 1), TotalAmount = 5000m, Status = "Approved" },
                new Voucher { VoucherID = 7002, BranchID = 1, VoucherNo = "RV-RD-702", VoucherType = "Receipt", VoucherDate = new DateTime(2027, 3, 15), TotalAmount = 1000m, Status = "Pending" },
                new Voucher { VoucherID = 7003, BranchID = 1, VoucherNo = "JV-RD-ACC-701", VoucherType = "Journal", VoucherDate = new DateTime(2026, 12, 31), TotalAmount = 350m, Status = "Approved" }
            );
            db.RdTransactions.AddRange(
                new RdTransaction { RdTransactionID = 7001, BranchID = 1, FinancialYearID = 1, RdAccountID = 701, VoucherID = 7001, TransactionDate = new DateTime(2026, 6, 1), TransactionType = "Installment", DebitCredit = "Cr", PrincipalAmount = 5000m },
                new RdTransaction { RdTransactionID = 7002, BranchID = 1, FinancialYearID = 1, RdAccountID = 701, VoucherID = 7002, TransactionDate = new DateTime(2027, 3, 15), TransactionType = "Installment", DebitCredit = "Cr", PrincipalAmount = 1000m },
                new RdTransaction { RdTransactionID = 7003, BranchID = 1, FinancialYearID = 1, RdAccountID = 701, VoucherID = 7003, TransactionDate = new DateTime(2026, 12, 31), TransactionType = "Accrual", DebitCredit = "Cr", PrincipalAmount = 0m, InterestAmount = 350m }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);
            var fy2Json = ParseJson(await ctrl.GetModuleReport("rd", branchId: 1, financialYearId: 2));

            Assert.Equal("2027-03-31", fy2Json.GetProperty("effectiveCutoffDate").GetString());
            Assert.True(fy2Json.GetProperty("isAsOfMode").GetBoolean());
            var rows = fy2Json.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(rows);
            Assert.Equal(5000m, rows[0].GetProperty("depositAmount").GetDecimal());
            Assert.Equal(350m, rows[0].GetProperty("legacyAccruedInt").GetDecimal());
            Assert.Equal(5000m, fy2Json.GetProperty("totals").GetProperty("depositAmount").GetDecimal());
            Assert.Equal(350m, fy2Json.GetProperty("totals").GetProperty("legacyAccruedInt").GetDecimal());
        }

        [Fact]
        public async Task RdOpeningBalance_LegacyAccountIdFallback_SchemeCodeDropdown_AndDefaultGlFallback()
        {
            using var db = CreateDbContext(nameof(RdOpeningBalance_LegacyAccountIdFallback_SchemeCodeDropdown_AndDefaultGlFallback));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities", DisplayOrder = 1 });

            // Default RD ledger present in Chart of Accounts, while RdScheme.RdLiabilityLedgerID is NULL
            db.Ledgers.Add(new Ledger { LedgerID = 305, LedgerCode = "13", LedgerName = "१३ मेंबर आरडी ठेव", GroupID = 2, AccountType = "Deposits", IsActive = true });
            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 11,
                SchemeCode = "RD01",
                SchemeName = "मासिक आवर्ती ठेव",
                DurationMonths = 24,
                InterestRate = 8.5m,
                RdLiabilityLedgerID = null,
                IsActive = true
            });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "सुनीता", LastName = "पवार" });
            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 801,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 1,
                RdSchemeID = 11,
                AccountNo = "801",
                LegacyAccountNumber = null,
                LegacyAccountId = 412,
                OpeningDate = new DateTime(2025, 4, 1),
                InstallmentAmount = 1000m,
                DurationMonths = 24,
                InterestRate = 8.5m,
                MaturityDate = new DateTime(2027, 4, 1),
                MaturityAmount = 26200m,
                TotalPaidInstallments = 12,
                TotalDepositedAmount = 12000m,
                LegacyAccruedInt = 450m,
                IsLegacyAccount = true,
                Status = "Active"
            });
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                LedgerID = 305,
                OpeningBalance = 12000m,
                OpeningBalanceType = "Cr"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);

            // 1. Summary MUST resolve fallback RD ledger "१३ मेंबर आरडी ठेव" and reconcile with ₹0 diff
            var summaryJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var rdCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "rd");
            Assert.Equal(12000m, rdCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(12000m, rdCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, rdCard.GetProperty("difference").GetDecimal());
            Assert.True(rdCard.GetProperty("isMatched").GetBoolean());

            // 2. Module report MUST format dropdown with SchemeCode - SchemeName, fallback LegacyAccountId="412", and expose schemeCode
            var modJson = ParseJson(await ctrl.GetModuleReport("rd", branchId: 1, financialYearId: 1));
            var options = modJson.GetProperty("filterOptions").EnumerateArray().ToList();
            Assert.Single(options);
            Assert.Equal("RD01 - मासिक आवर्ती ठेव", options[0].GetProperty("name").GetString());

            var rows = modJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(rows);
            Assert.Equal("412", rows[0].GetProperty("legacyAccountNo").GetString());
            Assert.Equal("RD01", rows[0].GetProperty("schemeCode").GetString());
            Assert.Equal("मासिक आवर्ती ठेव", rows[0].GetProperty("schemeName").GetString());
        }

        [Fact]
        public async Task PigmyOpeningBalance_ClosedAfterCutoff_ShowsActiveAsOf_ZeroCurrentBalance_AndExcludesPreCutoffClosure()
        {
            using var db = CreateDbContext(nameof(PigmyOpeningBalance_ClosedAfterCutoff_ShowsActiveAsOf_ZeroCurrentBalance_AndExcludesPreCutoffClosure));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities", DisplayOrder = 1 });
            db.Ledgers.Add(new Ledger { LedgerID = 204, LedgerCode = "PG01", LedgerName = "पिग्मी ठेव देयता", GroupID = 2, AccountType = "Pigmy", IsActive = true });
            db.PigmySchemes.Add(new PigmyScheme
            {
                PigmySchemeID = 20,
                SchemeCode = "PG01",
                SchemeName = "दैनंदिन पिग्मी",
                DurationMonths = 12,
                InterestRate = 5m,
                PigmyLiabilityLedgerID = 204,
                Status = "Active"
            });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 20, BranchID = 1, AgentName = "राजेश मोरे", Status = "Active" });
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "संदिप", LastName = "जाधव" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "दिनेश", LastName = "पवार" }
            );

            // Account 901: ₹8,000 OB as of 31/03/2026, closed AFTER cutoff on 10/05/2026 (Approved voucher)
            // Account 902: ₹5,000 OB, closed BEFORE cutoff on 20/03/2026 (Approved voucher) -> MUST be excluded!
            db.PigmyAccounts.AddRange(
                new PigmyAccount
                {
                    PigmyAccountID = 901, BranchID = 1, CustomerID = 1, PigmySchemeID = 20, PigmyAgentID = 20,
                    AccountNo = "00130100000011", LegacyAccountNumber = "51",
                    OpeningDate = new DateTime(2025, 10, 1), MaturityDate = new DateTime(2026, 10, 1),
                    InterestRate = 5m, TotalDepositedAmount = 9500m, Status = "Closed"
                },
                new PigmyAccount
                {
                    PigmyAccountID = 902, BranchID = 1, CustomerID = 2, PigmySchemeID = 20, PigmyAgentID = 20,
                    AccountNo = "00130100000022", LegacyAccountNumber = "52",
                    OpeningDate = new DateTime(2025, 3, 1), MaturityDate = new DateTime(2026, 3, 1),
                    InterestRate = 5m, TotalDepositedAmount = 0m, Status = "Closed"
                }
            );
            db.PigmyOpeningBalances.AddRange(
                new PigmyOpeningBalance { PigmyOpeningBalanceID = 901, PigmyAccountID = 901, FinancialYear = "2026-27", AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 8000m, IsPostedToLedger = true },
                new PigmyOpeningBalance { PigmyOpeningBalanceID = 902, PigmyAccountID = 902, FinancialYear = "2026-27", AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 5000m, IsPostedToLedger = true }
            );
            db.Vouchers.AddRange(
                new Voucher { VoucherID = 9001, BranchID = 1, VoucherNo = "PV-CLO-901", VoucherType = "Payment", VoucherDate = new DateTime(2026, 5, 10), TotalAmount = 9500m, Status = "Approved" },
                new Voucher { VoucherID = 9002, BranchID = 1, VoucherNo = "PV-CLO-902", VoucherType = "Payment", VoucherDate = new DateTime(2026, 3, 20), TotalAmount = 5000m, Status = "Approved" }
            );
            db.PigmyAccountClosures.AddRange(
                new PigmyAccountClosure { PigmyClosureID = 901, PigmyAccountID = 901, BranchID = 1, ClosureDate = new DateTime(2026, 5, 10), GrossDepositBalance = 9500m, NetPayableAmount = 9500m, VoucherID = 9001, VoucherNo = "PV-CLO-901" },
                new PigmyAccountClosure { PigmyClosureID = 902, PigmyAccountID = 902, BranchID = 1, ClosureDate = new DateTime(2026, 3, 20), GrossDepositBalance = 5000m, NetPayableAmount = 5000m, VoucherID = 9002, VoucherNo = "PV-CLO-902" }
            );
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 204, OpeningBalance = 8000m, OpeningBalanceType = "Cr"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);

            // 1. Summary MUST count only Account 901 (₹8,000) and exclude pre-cutoff closed Account 902
            var summaryJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var pgCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "pigmy");
            Assert.Equal(1, pgCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(8000m, pgCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(8000m, pgCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, pgCard.GetProperty("difference").GetDecimal());
            Assert.True(pgCard.GetProperty("isMatched").GetBoolean());

            // 2. status="Active" MUST include Account 901 (was Active on 31/03/2026) with status="Active", currentStatus="Closed", currentBalance=0
            var activeJson = ParseJson(await ctrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 1, status: "Active"));
            var activeRows = activeJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(activeRows);
            Assert.Equal(901, activeRows[0].GetProperty("id").GetInt32());
            Assert.Equal("Active", activeRows[0].GetProperty("status").GetString());
            Assert.Equal("Closed", activeRows[0].GetProperty("currentStatus").GetString());
            Assert.Equal(8000m, activeRows[0].GetProperty("openingBalance").GetDecimal());
            Assert.Equal(0m, activeRows[0].GetProperty("currentBalance").GetDecimal());

            // 3. status="Closed" also matches Account 901 via currentStatus="Closed"
            var closedJson = ParseJson(await ctrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 1, status: "Closed"));
            var closedRows = closedJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(closedRows);
            Assert.Equal(901, closedRows[0].GetProperty("id").GetInt32());
        }

        [Fact]
        public async Task PigmyOpeningBalance_NextFyAsOfMode_PreservesOpeningWithoutOpTx_AndIgnoresPendingClosureOrWithdrawal()
        {
            using var db = CreateDbContext(nameof(PigmyOpeningBalance_NextFyAsOfMode_PreservesOpeningWithoutOpTx_AndIgnoresPendingClosureOrWithdrawal));

            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true },
                new FinancialYear { FinancialYearID = 2, YearCode = "2027-28", StartDate = new DateTime(2027, 4, 1), EndDate = new DateTime(2028, 3, 31), IsActive = false }
            );
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.PigmySchemes.Add(new PigmyScheme { PigmySchemeID = 20, SchemeCode = "PG01", SchemeName = "दैनंदिन पिग्मी", DurationMonths = 24, InterestRate = 5m, Status = "Active" });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 20, BranchID = 1, AgentName = "प्रदीप शिंदे", Status = "Active" });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "अजय", LastName = "सावंत" });

            // Migrated account with PigmyOpeningBalances = ₹10,000 on 31/03/2026 (NO OPENING_BALANCE passbook row!)
            // + ₹1,500 collection on 10/06/2026
            // + PENDING closure on 15/03/2027 (Voucher.Status = "Pending") -> MUST be ignored in 31/03/2027 As-Of report!
            db.PigmyAccounts.Add(new PigmyAccount
            {
                PigmyAccountID = 951, BranchID = 1, CustomerID = 1, PigmySchemeID = 20, PigmyAgentID = 20,
                AccountNo = "00130100000951", OpeningDate = new DateTime(2025, 10, 1), MaturityDate = new DateTime(2027, 10, 1),
                InterestRate = 5m, TotalDepositedAmount = 0m, Status = "Closed"
            });
            db.PigmyOpeningBalances.Add(new PigmyOpeningBalance
            {
                PigmyOpeningBalanceID = 951, PigmyAccountID = 951, FinancialYear = "2026-27",
                AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 10000m, IsPostedToLedger = true
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 9501, BranchID = 1, VoucherNo = "PV-CLO-PEND-951", VoucherType = "Payment",
                VoucherDate = new DateTime(2027, 3, 15), TotalAmount = 11500m, Status = "Pending"
            });
            db.PigmyTransactions.AddRange(
                new PigmyTransaction
                {
                    PigmyTransactionID = 9501, PigmyAccountID = 951, TransactionDate = new DateTime(2026, 6, 10),
                    ValueDate = new DateTime(2026, 6, 10), TransactionType = "DEPOSIT", CrAmount = 1500m, DrAmount = 0m,
                    BalanceAmount = 11500m, Narration = "Agent Collection"
                },
                new PigmyTransaction
                {
                    PigmyTransactionID = 9502, PigmyAccountID = 951, TransactionDate = new DateTime(2027, 3, 15),
                    ValueDate = new DateTime(2027, 3, 15), TransactionType = "WITHDRAWAL", CrAmount = 0m, DrAmount = 11500m,
                    BalanceAmount = 0m, Narration = "Pending Closure Payout", ReferenceId = "PV-CLO-PEND-951"
                }
            );
            db.PigmyAccountClosures.Add(new PigmyAccountClosure
            {
                PigmyClosureID = 951, PigmyAccountID = 951, BranchID = 1, ClosureDate = new DateTime(2027, 3, 15),
                GrossDepositBalance = 11500m, NetPayableAmount = 11500m, VoucherID = 9501, VoucherNo = "PV-CLO-PEND-951"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);
            var fy2Json = ParseJson(await ctrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 2));

            Assert.Equal("2027-03-31", fy2Json.GetProperty("effectiveCutoffDate").GetString());
            Assert.True(fy2Json.GetProperty("isAsOfMode").GetBoolean());
            var rows = fy2Json.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(rows);
            // Preserves ₹10,000 OB + ₹1,500 collection = ₹11,500, and ignores the Pending closure!
            Assert.Equal(11500m, rows[0].GetProperty("openingBalance").GetDecimal());
            Assert.Equal("Active", rows[0].GetProperty("status").GetString());
        }

        [Fact]
        public async Task PigmyOpeningBalance_LegacyFallbacks_14DigitFormat_AndDefaultGlFallback()
        {
            using var db = CreateDbContext(nameof(PigmyOpeningBalance_LegacyFallbacks_14DigitFormat_AndDefaultGlFallback));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities", DisplayOrder = 1 });
            db.Ledgers.Add(new Ledger { LedgerID = 310, LedgerCode = "PG", LedgerName = "पिग्मी ठेव खाते", GroupID = 2, AccountType = "Deposits", IsActive = true });
            db.PigmySchemes.Add(new PigmyScheme
            {
                PigmySchemeID = 21, SchemeCode = "PG02", SchemeName = "दैनिक ठेव योजना", DurationMonths = 12, InterestRate = 5m,
                PigmyLiabilityLedgerID = null, Status = "Active"
            });
            db.PigmyAgents.Add(new PigmyAgent { PigmyAgentID = 21, BranchID = 1, AgentName = "विजय कदम", Status = "Active" });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "मीना", LastName = "देशमुख" });
            db.PigmyAccounts.Add(new PigmyAccount
            {
                PigmyAccountID = 961, BranchID = 1, CustomerID = 1, PigmySchemeID = 21, PigmyAgentID = 21,
                AccountNo = "00130100000961", LegacyAccountNumber = null, OldAccountNo = null, PreviousAccountNo = null, LegacyAccountId = 325,
                OpeningDate = new DateTime(2025, 10, 1), MaturityDate = new DateTime(2026, 10, 1),
                InterestRate = 5m, TotalDepositedAmount = 9000m, Status = "Active"
            });
            db.PigmyOpeningBalances.Add(new PigmyOpeningBalance
            {
                PigmyOpeningBalanceID = 961, PigmyAccountID = 961, FinancialYear = "2026-27",
                AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 9000m, IsPostedToLedger = true
            });
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 310, OpeningBalance = 9000m, OpeningBalanceType = "Cr"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);

            // 1. Summary MUST resolve default Pigmy GL ledger when PigmyLiabilityLedgerID is null
            var summaryJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var pgCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "pigmy");
            Assert.Equal(9000m, pgCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(9000m, pgCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, pgCard.GetProperty("difference").GetDecimal());
            Assert.True(pgCard.GetProperty("isMatched").GetBoolean());

            // 2. Module report MUST format 14-digit CBS accountNo and fallback LegacyAccountId="325"
            var modJson = ParseJson(await ctrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 1));
            var rows = modJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(rows);
            Assert.Equal("325", rows[0].GetProperty("legacyAccountNo").GetString());
            Assert.Equal("001-301-0000096-1", rows[0].GetProperty("accountNo").GetString());
            Assert.Equal("PG02", rows[0].GetProperty("schemeCode").GetString());
        }

        [Fact]
        public async Task PutPigmyAccount_BlocksOpeningEditAfterPostMigrationTxn_AndResyncsOldSchemeGl()
        {
            using var db = CreateDbContext(nameof(PutPigmyAccount_BlocksOpeningEditAfterPostMigrationTxn_AndResyncsOldSchemeGl));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities", DisplayOrder = 1 });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 401, LedgerCode = "PG1", LedgerName = "पिग्मी योजना १", GroupID = 2, AccountType = "Pigmy", IsActive = true },
                new Ledger { LedgerID = 402, LedgerCode = "PG2", LedgerName = "पिग्मी योजना २", GroupID = 2, AccountType = "Pigmy", IsActive = true }
            );
            db.PigmySchemes.AddRange(
                new PigmyScheme { PigmySchemeID = 31, SchemeCode = "PG1", SchemeName = "पिग्मी १", DurationMonths = 12, InterestRate = 5m, PigmyLiabilityLedgerID = 401, Status = "Active" },
                new PigmyScheme { PigmySchemeID = 32, SchemeCode = "PG2", SchemeName = "पिग्मी २", DurationMonths = 24, InterestRate = 6m, PigmyLiabilityLedgerID = 402, Status = "Active" }
            );
            db.PigmyAgents.AddRange(
                new PigmyAgent { PigmyAgentID = 31, BranchID = 1, AgentName = "एजंट १", Status = "Active" },
                new PigmyAgent { PigmyAgentID = 32, BranchID = 1, AgentName = "एजंट २", Status = "Active" }
            );
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "नितीन", LastName = "भोसले" });
            db.PigmyAccounts.Add(new PigmyAccount
            {
                PigmyAccountID = 971, BranchID = 1, CustomerID = 1, PigmySchemeID = 31, PigmyAgentID = 31,
                AccountNo = "00130100000971", OpeningDate = new DateTime(2025, 10, 1), MaturityDate = new DateTime(2026, 10, 1),
                InterestRate = 5m, TotalDepositedAmount = 15000m, Status = "Active"
            });
            db.PigmyOpeningBalances.Add(new PigmyOpeningBalance
            {
                PigmyOpeningBalanceID = 971, PigmyAccountID = 971, FinancialYear = "2026-27",
                AsOfDate = new DateTime(2026, 3, 31), MigratedBalanceAmount = 8000m, IsPostedToLedger = true
            });
            db.PigmyTransactions.AddRange(
                new PigmyTransaction { PigmyTransactionID = 9701, PigmyAccountID = 971, TransactionDate = new DateTime(2026, 3, 31), ValueDate = new DateTime(2026, 3, 31), TransactionType = "OPENING_BALANCE", CrAmount = 8000m, DrAmount = 0m, BalanceAmount = 8000m, ReferenceId = "SYS-OP-BAL", Narration = "Opening" },
                new PigmyTransaction { PigmyTransactionID = 9702, PigmyAccountID = 971, TransactionDate = new DateTime(2026, 4, 10), ValueDate = new DateTime(2026, 4, 10), TransactionType = "DEPOSIT", CrAmount = 7000m, DrAmount = 0m, BalanceAmount = 15000m, Narration = "Post-migration collection" }
            );
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 401, OpeningBalance = 8000m, OpeningBalanceType = "Cr"
            });
            await db.SaveChangesAsync();

            var pgCtrl = new PigmyAccountsController(db) { ControllerContext = CreateController(db, branchId: 1, isHo: true).ControllerContext };

            // 1. Attempting to edit OpeningBalance after post-migration collection MUST be rejected!
            var blockedRes = await pgCtrl.PutPigmyAccount(971, new PigmyAccountsController.PigmyAccountUpdateDto
            {
                PigmyAccountID = 971,
                PigmyAgentID = 31,
                PigmySchemeID = 31,
                OpeningBalance = 9500m,
                TotalDepositedAmount = 15000m,
                Status = "Active"
            });
            Assert.IsType<BadRequestObjectResult>(blockedRes);

            // 2. Metadata-only edit (changing Agent + Scheme, passing live TotalDepositedAmount without OpeningBalance)
            //    MUST NOT overwrite PigmyOpeningBalances (₹8,000 stays ₹8,000, live stays ₹15,000) AND MUST resync BOTH old & new Scheme GLs!
            var okRes = await pgCtrl.PutPigmyAccount(971, new PigmyAccountsController.PigmyAccountUpdateDto
            {
                PigmyAccountID = 971,
                PigmyAgentID = 32,
                PigmySchemeID = 32,
                OpeningBalance = null,
                TotalDepositedAmount = 15000m,
                Status = "Active"
            });
            Assert.IsType<OkObjectResult>(okRes);

            var updatedAcc = await db.PigmyAccounts.AsNoTracking().FirstAsync(a => a.PigmyAccountID == 971);
            var updatedOb = await db.PigmyOpeningBalances.AsNoTracking().FirstAsync(o => o.PigmyAccountID == 971);
            Assert.Equal(8000m, updatedOb.MigratedBalanceAmount); // NOT overwritten by 15000!
            Assert.Equal(15000m, updatedAcc.TotalDepositedAmount); // NOT double-counted to 22000!
            Assert.Equal(32, updatedAcc.PigmyAgentID);
            Assert.Equal(32, updatedAcc.PigmySchemeID);

            var oldSchemeGl = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.LedgerID == 401);
            var newSchemeGl = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.LedgerID == 402);
            Assert.Equal(0m, oldSchemeGl.OpeningBalance);    // Old scheme GL re-synced to ₹0!
            Assert.Equal(8000m, newSchemeGl.OpeningBalance); // New scheme GL synced to ₹8,000!
        }

        [Fact]
        public async Task FdOpeningBalance_ClosedAndRenewedAfterCutoff_ShowsActiveAsOf_ExcludesPreCutoffClosure_AndMatchesGl()
        {
            using var db = CreateDbContext(nameof(FdOpeningBalance_ClosedAndRenewedAfterCutoff_ShowsActiveAsOf_ExcludesPreCutoffClosure_AndMatchesGl));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities", DisplayOrder = 1 });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 501, LedgerCode = "FD1", LedgerName = "मुदत ठेव देयता", GroupID = 2, AccountType = "FD", IsActive = true },
                new Ledger { LedgerID = 502, LedgerCode = "FDINT", LedgerName = "देणे मुदत ठेव व्याज", GroupID = 2, AccountType = "Liabilities", IsActive = true }
            );
            db.FdSchemes.AddRange(
                new FdScheme { FdSchemeID = 41, SchemeCode = "FD01", SchemeName = "दामदुप्पट ठेव", InterestPostingMethod = "On Interest", DurationMonths = 60, InterestRate = 9m, FdLiabilityLedgerID = 501, InterestPayableLedgerID = 502, IsActive = true },
                new FdScheme { FdSchemeID = 42, SchemeCode = "FD02", SchemeName = "साधारण मुदत ठेव", InterestPostingMethod = "On Principal", DurationMonths = 24, InterestRate = 8m, FdLiabilityLedgerID = 501, InterestPayableLedgerID = 502, IsActive = true }
            );
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "प्रशांत", LastName = "कुलकर्णी" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "अनिता", LastName = "जोशी" },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF000003", FirstName = "विकास", LastName = "राणे" }
            );

            // FD 1001: Compound ₹50,000 + ₹4,000 = ₹54,000, closed AFTER cutoff on 15/05/2026
            // FD 1002: Simple ₹30,000 + ₹1,500 accrued, renewed AFTER cutoff on 20/05/2026
            // FD 1003: Closed BEFORE cutoff on 20/03/2026 -> MUST be excluded!
            db.FdAccounts.AddRange(
                new FdAccount
                {
                    FdAccountID = 1001, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 41,
                    AccountNo = "00100200000011", LegacyAccountNumber = "F-101",
                    OpeningDate = new DateTime(2024, 4, 1), MaturityDate = new DateTime(2029, 4, 1),
                    InterestRate = 9m, DepositAmount = 50000m, LegacyAccruedInt = 4000m, MaturityAmount = 100000m,
                    IsLegacyAccount = true, Status = "Closed"
                },
                new FdAccount
                {
                    FdAccountID = 1002, BranchID = 1, FinancialYearID = 1, CustomerID = 2, FdSchemeID = 42,
                    AccountNo = "00100200000022", LegacyAccountNumber = "F-102",
                    OpeningDate = new DateTime(2024, 5, 1), MaturityDate = new DateTime(2026, 5, 1),
                    InterestRate = 8m, DepositAmount = 30000m, LegacyAccruedInt = 1500m, MaturityAmount = 34800m,
                    IsLegacyAccount = true, Status = "Renewed"
                },
                new FdAccount
                {
                    FdAccountID = 1003, BranchID = 1, FinancialYearID = 1, CustomerID = 3, FdSchemeID = 42,
                    AccountNo = "00100200000033", LegacyAccountNumber = "F-103",
                    OpeningDate = new DateTime(2024, 3, 1), MaturityDate = new DateTime(2026, 3, 1),
                    InterestRate = 8m, DepositAmount = 25000m, LegacyAccruedInt = 0m, MaturityAmount = 29000m,
                    IsLegacyAccount = true, Status = "Closed"
                }
            );
            db.Vouchers.AddRange(
                new Voucher { VoucherID = 10001, BranchID = 1, VoucherNo = "PAY-FD-CLOSE-1001", VoucherType = "Payment", VoucherDate = new DateTime(2026, 5, 15), TotalAmount = 54000m, Status = "Approved" },
                new Voucher { VoucherID = 10002, BranchID = 1, VoucherNo = "JV-FD-REN-1002", VoucherType = "Journal", VoucherDate = new DateTime(2026, 5, 20), TotalAmount = 30000m, Status = "Approved" },
                new Voucher { VoucherID = 10003, BranchID = 1, VoucherNo = "PAY-FD-CLOSE-1003", VoucherType = "Payment", VoucherDate = new DateTime(2026, 3, 20), TotalAmount = 25000m, Status = "Approved" }
            );
            db.VoucherDetails.Add(new VoucherDetail { VoucherDetailID = 10001, VoucherID = 10001, LedgerID = 501, DrCr = "Dr", Amount = 54000m });
            db.FdTransactions.AddRange(
                new FdTransaction { FdTransactionID = 10001, BranchID = 1, FinancialYearID = 1, FdAccountID = 1001, VoucherID = 10001, TransactionDate = new DateTime(2026, 5, 15), TransactionType = "Premature_Close", DebitCredit = "Dr", Amount = 54000m },
                new FdTransaction { FdTransactionID = 10002, BranchID = 1, FinancialYearID = 1, FdAccountID = 1002, VoucherID = 10002, TransactionDate = new DateTime(2026, 5, 20), TransactionType = "Renewal", DebitCredit = "Dr", Amount = 30000m },
                new FdTransaction { FdTransactionID = 10003, BranchID = 1, FinancialYearID = 1, FdAccountID = 1003, VoucherID = 10003, TransactionDate = new DateTime(2026, 3, 20), TransactionType = "Matured_Close", DebitCredit = "Dr", Amount = 25000m }
            );
            // GL = 54,000 (FD 1001 compound) + 30,000 (FD 1002 principal) = 84,000 Cr; Interest Payable GL = 1,500 Cr
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 501, OpeningBalance = 84000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 502, OpeningBalance = 1500m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);

            // 1. Summary MUST count only FD 1001 + FD 1002 (exclude pre-cutoff closed FD 1003) and reconcile BOTH FD Liability GL (₹84,000) & Interest Payable GL (₹1,500) with ₹0 diff!
            var summaryJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var fdCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "fd");
            Assert.Equal(2, fdCard.GetProperty("accountCount").GetInt32());
            Assert.Equal(84000m, fdCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(80000m, fdCard.GetProperty("rawPrincipalTotal").GetDecimal());
            Assert.Equal(4000m, fdCard.GetProperty("capitalizedInterestTotal").GetDecimal());
            Assert.Equal(1500m, fdCard.GetProperty("secondaryTotal").GetDecimal());
            Assert.Equal(84000m, fdCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, fdCard.GetProperty("difference").GetDecimal());
            Assert.True(fdCard.GetProperty("isMatched").GetBoolean());
            Assert.Equal(1500m, fdCard.GetProperty("interestGlTotal").GetDecimal());
            Assert.Equal(0m, fdCard.GetProperty("interestDifference").GetDecimal());
            Assert.True(fdCard.GetProperty("isInterestMatched").GetBoolean());

            // 2. status="Active" MUST include both FD 1001 & FD 1002 (both Active on 31/03/2026), with currentBalance=0 and currentStatus="Closed"/"Renewed"
            var activeJson = ParseJson(await ctrl.GetModuleReport("fd", branchId: 1, financialYearId: 1, status: "Active"));
            var activeRows = activeJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Equal(2, activeRows.Count);
            Assert.All(activeRows, r =>
            {
                Assert.Equal("Active", r.GetProperty("status").GetString());
                Assert.Equal(0m, r.GetProperty("currentBalance").GetDecimal());
            });
            Assert.Contains(activeRows, r => r.GetProperty("id").GetInt32() == 1001 && r.GetProperty("currentStatus").GetString() == "Closed");
            Assert.Contains(activeRows, r => r.GetProperty("id").GetInt32() == 1002 && r.GetProperty("currentStatus").GetString() == "Renewed");

            // 3. status="Closed" matches both post-cutoff Closed and Renewed rows
            var closedJson = ParseJson(await ctrl.GetModuleReport("fd", branchId: 1, financialYearId: 1, status: "Closed"));
            Assert.Equal(2, closedJson.GetProperty("rows").GetArrayLength());
        }

        [Fact]
        public async Task FdOpeningBalance_NextFyAsOfMode_IncludesNewFdsAndAccruals_AndIgnoresPendingOpenOrCloseVouchers()
        {
            using var db = CreateDbContext(nameof(FdOpeningBalance_NextFyAsOfMode_IncludesNewFdsAndAccruals_AndIgnoresPendingOpenOrCloseVouchers));

            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true },
                new FinancialYear { FinancialYearID = 2, YearCode = "2027-28", StartDate = new DateTime(2027, 4, 1), EndDate = new DateTime(2028, 3, 31), IsActive = false }
            );
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.FdSchemes.Add(new FdScheme { FdSchemeID = 43, SchemeCode = "FD01", SchemeName = "मुदत ठेव", InterestPostingMethod = "On Principal", DurationMonths = 24, InterestRate = 8m, IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "संतोष", LastName = "नाईक" });

            // FD 1101: New FY 2026-27 FD (₹40,000 Approved) + Approved Provision Accrual ₹2,400 on 31/12/2026 -> MUST appear in FY 2027-28!
            // FD 1102: New FY 2026-27 FD (₹15,000 Pending opening voucher) -> MUST be excluded!
            // FD 1103: Legacy FD (₹20,000) with PENDING closure on 25/03/2027 -> MUST stay included as Active on 31/03/2027!
            db.FdAccounts.AddRange(
                new FdAccount
                {
                    FdAccountID = 1101, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 43,
                    AccountNo = "00100200001101", OpeningDate = new DateTime(2026, 6, 1), MaturityDate = new DateTime(2028, 6, 1),
                    InterestRate = 8m, DepositAmount = 40000m, MaturityAmount = 46400m, IsLegacyAccount = false, Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 1102, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 43,
                    AccountNo = "00100200001102", OpeningDate = new DateTime(2027, 3, 28), MaturityDate = new DateTime(2029, 3, 28),
                    InterestRate = 8m, DepositAmount = 15000m, MaturityAmount = 17400m, IsLegacyAccount = false, Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 1103, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 43,
                    AccountNo = "00100200001103", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2027, 4, 1),
                    InterestRate = 8m, DepositAmount = 20000m, LegacyAccruedInt = 1000m, MaturityAmount = 23200m, IsLegacyAccount = true, Status = "Closed"
                }
            );
            db.Vouchers.AddRange(
                new Voucher { VoucherID = 11001, BranchID = 1, VoucherNo = "REC-FD-1101", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 6, 1), TotalAmount = 40000m, Status = "Approved" },
                new Voucher { VoucherID = 11002, BranchID = 1, VoucherNo = "JV-FD-ACC-1101", VoucherType = "Journal", VoucherDate = new DateTime(2026, 12, 31), TotalAmount = 2400m, Status = "Approved" },
                new Voucher { VoucherID = 11003, BranchID = 1, VoucherNo = "REC-FD-1102", VoucherType = "Receipt", VoucherDate = new DateTime(2027, 3, 28), TotalAmount = 15000m, Status = "Pending" },
                new Voucher { VoucherID = 11004, BranchID = 1, VoucherNo = "PAY-FD-CLOSE-1103", VoucherType = "Payment", VoucherDate = new DateTime(2027, 3, 25), TotalAmount = 21000m, Status = "Pending" }
            );
            db.FdTransactions.AddRange(
                new FdTransaction { FdTransactionID = 11001, BranchID = 1, FinancialYearID = 1, FdAccountID = 1101, VoucherID = 11001, TransactionDate = new DateTime(2026, 6, 1), TransactionType = "Opening", DebitCredit = "Cr", Amount = 40000m },
                new FdTransaction { FdTransactionID = 11002, BranchID = 1, FinancialYearID = 1, FdAccountID = 1102, VoucherID = 11003, TransactionDate = new DateTime(2027, 3, 28), TransactionType = "Opening", DebitCredit = "Cr", Amount = 15000m },
                new FdTransaction { FdTransactionID = 11003, BranchID = 1, FinancialYearID = 1, FdAccountID = 1103, VoucherID = 11004, TransactionDate = new DateTime(2027, 3, 25), TransactionType = "Premature_Close", DebitCredit = "Dr", Amount = 20000m }
            );
            db.FdInterestAccruals.Add(new FdInterestAccrual
            {
                AccrualID = 11001, BranchID = 1, FinancialYearID = 1, FdAccountID = 1101, VoucherID = 11002,
                AccrualDate = new DateTime(2026, 12, 31), CalculatedDays = 214, InterestAmount = 2400m,
                IsPosted = true, PostingTarget = "Provision"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);
            var fy2Json = ParseJson(await ctrl.GetModuleReport("fd", branchId: 1, financialYearId: 2));

            Assert.Equal("2027-03-31", fy2Json.GetProperty("effectiveCutoffDate").GetString());
            Assert.True(fy2Json.GetProperty("isAsOfMode").GetBoolean());

            var rows = fy2Json.GetProperty("rows").EnumerateArray().ToList();
            Assert.Equal(2, rows.Count); // FD 1101 + FD 1103 (FD 1102 Pending opening excluded!)

            var row1101 = rows.First(r => r.GetProperty("id").GetInt32() == 1101);
            Assert.Equal(40000m, row1101.GetProperty("depositAmount").GetDecimal());
            Assert.Equal(2400m, row1101.GetProperty("legacyAccruedInt").GetDecimal());

            var row1103 = rows.First(r => r.GetProperty("id").GetInt32() == 1103);
            Assert.Equal(20000m, row1103.GetProperty("depositAmount").GetDecimal());
            Assert.Equal("Active", row1103.GetProperty("status").GetString());
        }

        [Fact]
        public async Task FdOpeningBalance_LegacyAccountIdFallback_SchemeCodeDropdown_AndDefaultGlFallback()
        {
            using var db = CreateDbContext(nameof(FdOpeningBalance_LegacyAccountIdFallback_SchemeCodeDropdown_AndDefaultGlFallback));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities", DisplayOrder = 1 });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 520, LedgerCode = "FD", LedgerName = "मुदत बंद ठेव खाते", GroupID = 2, AccountType = "Deposits", IsActive = true },
                new Ledger { LedgerID = 521, LedgerCode = "FDINT", LedgerName = "देणे मुदत ठेव व्याज", GroupID = 2, AccountType = "Liabilities", IsActive = true }
            );
            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 44, SchemeCode = "FD01", SchemeName = "मुदतबंद ठेव", InterestPostingMethod = "On Principal",
                DurationMonths = 24, InterestRate = 8.5m, FdLiabilityLedgerID = null, InterestPayableLedgerID = null, IsActive = true
            });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "कविता", LastName = "माने" });
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 1201, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 44,
                AccountNo = "00100200001201", LegacyAccountNumber = null, ReceiptNo = null, LegacyAccountId = 715,
                OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2027, 4, 1),
                InterestRate = 8.5m, DepositAmount = 50000m, LegacyAccruedInt = 2500m, MaturityAmount = 58500m,
                IsLegacyAccount = true, Status = "Active"
            });
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 520, OpeningBalance = 50000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 521, OpeningBalance = 2500m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);

            // 1. Summary MUST resolve default FD GL ledger ("मुदत बंद ठेव खाते") and payable interest GL ("देणे मुदत ठेव व्याज")
            var summaryJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var fdCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "fd");
            Assert.Equal(50000m, fdCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(50000m, fdCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, fdCard.GetProperty("difference").GetDecimal());
            Assert.True(fdCard.GetProperty("isMatched").GetBoolean());
            Assert.Contains("2,500.00", fdCard.GetProperty("secondaryLabel").GetString());

            // 2. Module report MUST format SchemeCode - SchemeName dropdown and fallback LegacyAccountId="715"
            var modJson = ParseJson(await ctrl.GetModuleReport("fd", branchId: 1, financialYearId: 1));
            var options = modJson.GetProperty("filterOptions").EnumerateArray().ToList();
            Assert.Single(options);
            Assert.Equal("FD01 - मुदतबंद ठेव", options[0].GetProperty("name").GetString());

            var rows = modJson.GetProperty("rows").EnumerateArray().ToList();
            Assert.Single(rows);
            Assert.Equal("715", rows[0].GetProperty("legacyAccountNo").GetString());
            Assert.Equal("FD01", rows[0].GetProperty("schemeCode").GetString());
        }

        [Fact]
        public async Task PutFdAccount_BlocksLegacyAmountEdit_WhenPostedAccrualOrMisExists()
        {
            using var db = CreateDbContext(nameof(PutFdAccount_BlocksLegacyAmountEdit_WhenPostedAccrualOrMisExists));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.FdSchemes.Add(new FdScheme { FdSchemeID = 45, SchemeCode = "FD01", SchemeName = "मुदत ठेव", InterestPostingMethod = "On Principal", DurationMonths = 24, InterestRate = 8m, IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "अशोक", LastName = "गडकरी" });
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 1301, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 45,
                AccountNo = "00100200001301", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2027, 4, 1),
                InterestRate = 8m, DepositAmount = 50000m, LegacyAccruedInt = 2000m, MaturityAmount = 58000m,
                NomineeName = "जुना वारस", IsLegacyAccount = true, Status = "Active"
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 13001, BranchID = 1, VoucherNo = "JV-FD-ACC-1301", VoucherType = "Journal",
                VoucherDate = new DateTime(2026, 6, 30), TotalAmount = 1000m, Status = "Approved"
            });
            db.FdInterestAccruals.Add(new FdInterestAccrual
            {
                AccrualID = 13001, BranchID = 1, FinancialYearID = 1, FdAccountID = 1301, VoucherID = 13001,
                AccrualDate = new DateTime(2026, 6, 30), CalculatedDays = 91, InterestAmount = 1000m, IsPosted = true, PostingTarget = "Provision"
            });
            await db.SaveChangesAsync();

            var fdCtrl = new FdAccountsController(db) { ControllerContext = CreateController(db, branchId: 1, isHo: true).ControllerContext };

            // 1. Changing DepositAmount / LegacyAccruedInt after posted accrual MUST be rejected
            var blocked = await fdCtrl.PutFdAccount(1301, new FdAccount
            {
                FdAccountID = 1301, BranchID = 1, CustomerID = 1, FdSchemeID = 45,
                AccountNo = "00100200001301", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2027, 4, 1),
                InterestRate = 8m, DepositAmount = 60000m, LegacyAccruedInt = 2000m, MaturityAmount = 68000m,
                NomineeName = "जुना वारस", IsLegacyAccount = true, Status = "Active"
            });
            Assert.IsType<BadRequestObjectResult>(blocked);

            // 2. Non-financial edit (NomineeName / Remarks only) MUST succeed while preserving DepositAmount & LegacyAccruedInt
            var allowed = await fdCtrl.PutFdAccount(1301, new FdAccount
            {
                FdAccountID = 1301, BranchID = 1, CustomerID = 1, FdSchemeID = 45,
                AccountNo = "00100200001301", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2027, 4, 1),
                InterestRate = 8m, DepositAmount = 50000m, LegacyAccruedInt = 2000m, MaturityAmount = 58000m,
                NomineeName = "नवीन वारस", Remarks = "अद्ययावत शेरा", IsLegacyAccount = true, Status = "Active"
            });
            Assert.IsType<OkObjectResult>(allowed);

            var reloaded = await db.FdAccounts.AsNoTracking().FirstAsync(a => a.FdAccountID == 1301);
            Assert.Equal("नवीन वारस", reloaded.NomineeName);
            Assert.Equal(50000m, reloaded.DepositAmount);
            Assert.Equal(2000m, reloaded.LegacyAccruedInt);
        }

        [Fact]
        public async Task FdOpeningBalance_InitialOB_MixedOnInterestAndOnPrincipal_SplitsCapitalizedAndProvision_MatchesBothGLs()
        {
            using var db = CreateDbContext(nameof(FdOpeningBalance_InitialOB_MixedOnInterestAndOnPrincipal_SplitsCapitalizedAndProvision_MatchesBothGLs));

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true
            });
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities", DisplayOrder = 1 });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 601, LedgerCode = "FDL", LedgerName = "मुदत ठेव दायित्व", GroupID = 2, AccountType = "FD", IsActive = true },
                new Ledger { LedgerID = 602, LedgerCode = "FDP", LedgerName = "देणे मुदत ठेव व्याज", GroupID = 2, AccountType = "Liabilities", IsActive = true }
            );
            db.FdSchemes.AddRange(
                new FdScheme { FdSchemeID = 51, SchemeCode = "FD-C", SchemeName = "दामदुप्पट चक्रवाढ", InterestPostingMethod = "On Interest", DurationMonths = 60, InterestRate = 9m, FdLiabilityLedgerID = 601, InterestPayableLedgerID = 602, IsActive = true },
                new FdScheme { FdSchemeID = 52, SchemeCode = "FD-S", SchemeName = "साधारण मुदत ठेव", InterestPostingMethod = "On Principal", DurationMonths = 24, InterestRate = 8m, FdLiabilityLedgerID = 601, InterestPayableLedgerID = 602, IsActive = true }
            );
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "राजेश", LastName = "पाटील" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "सुनीता", LastName = "देशमुख" }
            );
            db.FdAccounts.AddRange(
                new FdAccount
                {
                    FdAccountID = 1401, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 51,
                    AccountNo = "00100200001401", OpeningDate = new DateTime(2024, 4, 1), MaturityDate = new DateTime(2029, 4, 1),
                    InterestRate = 9m, DepositAmount = 100000m, LegacyAccruedInt = 15000m, MaturityAmount = 200000m,
                    IsLegacyAccount = true, Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 1402, BranchID = 1, FinancialYearID = 1, CustomerID = 2, FdSchemeID = 52,
                    AccountNo = "00100200001402", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2027, 4, 1),
                    InterestRate = 8m, DepositAmount = 100000m, LegacyAccruedInt = 10000m, MaturityAmount = 116000m,
                    IsLegacyAccount = true, Status = "Active"
                }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 601, OpeningBalance = 215000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 602, OpeningBalance = 10000m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);
            var modJson = ParseJson(await ctrl.GetModuleReport("fd", branchId: 1, financialYearId: 1));
            var totals = modJson.GetProperty("totals");
            Assert.Equal(200000m, totals.GetProperty("depositAmount").GetDecimal());
            Assert.Equal(15000m, totals.GetProperty("capitalizedInterest").GetDecimal());
            Assert.Equal(10000m, totals.GetProperty("provisionInterest").GetDecimal());
            Assert.Equal(215000m, totals.GetProperty("capitalizedTotal").GetDecimal());
            Assert.Equal(215000m, totals.GetProperty("fdLiabilityGl").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("fdLiabilityDiff").GetDecimal());
            Assert.Equal(10000m, totals.GetProperty("fdPayableGl").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("fdPayableDiff").GetDecimal());

            var rows = modJson.GetProperty("rows").EnumerateArray().ToList();
            var r1 = rows.First(r => r.GetProperty("id").GetInt32() == 1401);
            Assert.Equal(15000m, r1.GetProperty("capitalizedInterest").GetDecimal());
            Assert.Equal(0m, r1.GetProperty("provisionInterest").GetDecimal());
            Assert.Equal(115000m, r1.GetProperty("capitalizedTotal").GetDecimal());

            var r2 = rows.First(r => r.GetProperty("id").GetInt32() == 1402);
            Assert.Equal(0m, r2.GetProperty("capitalizedInterest").GetDecimal());
            Assert.Equal(10000m, r2.GetProperty("provisionInterest").GetDecimal());
            Assert.Equal(100000m, r2.GetProperty("capitalizedTotal").GetDecimal());
        }

        [Fact]
        public async Task FdOpeningBalance_AsOfSnapshot_AfterPrincipalAndProvisionInterestPosting_MatchesBothGLs()
        {
            using var db = CreateDbContext(nameof(FdOpeningBalance_AsOfSnapshot_AfterPrincipalAndProvisionInterestPosting_MatchesBothGLs));

            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true },
                new FinancialYear { FinancialYearID = 2, YearCode = "2027-28", StartDate = new DateTime(2027, 4, 1), EndDate = new DateTime(2028, 3, 31), IsActive = false }
            );
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 2, GroupName = "ठेवी", NatureOfGroup = "Liabilities", DisplayOrder = 1 },
                new AccountGroup { GroupID = 4, GroupName = "खर्च", NatureOfGroup = "Expenses", DisplayOrder = 2 }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 611, LedgerCode = "FDL", LedgerName = "मुदत ठेव दायित्व", GroupID = 2, AccountType = "FD", IsActive = true },
                new Ledger { LedgerID = 612, LedgerCode = "FDP", LedgerName = "देणे मुदत ठेव व्याज", GroupID = 2, AccountType = "Liabilities", IsActive = true },
                new Ledger { LedgerID = 613, LedgerCode = "FDE", LedgerName = "मुदत ठेव व्याज खर्च", GroupID = 4, AccountType = "Expense", IsActive = true }
            );
            db.FdSchemes.AddRange(
                new FdScheme { FdSchemeID = 53, SchemeCode = "FD-C", SchemeName = "चक्रवाढ ठेव", InterestPostingMethod = "On Interest", DurationMonths = 36, InterestRate = 9m, FdLiabilityLedgerID = 611, InterestPayableLedgerID = 612, InterestExpenseLedgerID = 613, IsActive = true },
                new FdScheme { FdSchemeID = 54, SchemeCode = "FD-S", SchemeName = "साधे ठेव", InterestPostingMethod = "On Principal", DurationMonths = 36, InterestRate = 8m, FdLiabilityLedgerID = 611, InterestPayableLedgerID = 612, InterestExpenseLedgerID = 613, IsActive = true }
            );
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "महेश", LastName = "जाधव" });

            // Baseline 31/03/2026: FD 1501 (On Interest ₹50,000 + ₹5,000 = ₹55,000 FD GL), FD 1502 (On Principal ₹40,000 FD GL + ₹2,000 Payable GL)
            db.FdAccounts.AddRange(
                new FdAccount
                {
                    FdAccountID = 1501, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 53,
                    AccountNo = "00100200001501", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2028, 4, 1),
                    InterestRate = 9m, DepositAmount = 50000m, LegacyAccruedInt = 5000m, MaturityAmount = 70000m, IsLegacyAccount = true, Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 1502, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 54,
                    AccountNo = "00100200001502", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2028, 4, 1),
                    InterestRate = 8m, DepositAmount = 40000m, LegacyAccruedInt = 2000m, MaturityAmount = 50000m, IsLegacyAccount = true, Status = "Active"
                }
            );
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 1, BranchID = 1, FinancialYearID = 1, LedgerID = 611, OpeningBalance = 95000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchLedgerOpeningBalanceID = 2, BranchID = 1, FinancialYearID = 1, LedgerID = 612, OpeningBalance = 2000m, OpeningBalanceType = "Cr" }
            );

            // Live FY 2026-27 Interest Posting Runs:
            // 1) JV-FD-CAP (Principal target): ₹4,500 Cr to FD Liability GL (611)
            // 2) JV-FD-PROV (Provision target): ₹3,200 Cr to Interest Payable GL (612)
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 15001, BranchID = 1, VoucherNo = "JV-FD-CAP-BR1-20270331", VoucherType = "Journal",
                    VoucherDate = new DateTime(2027, 3, 31), TotalAmount = 4500m, Status = "Approved",
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 613, DrCr = "Dr", Amount = 4500m },
                        new VoucherDetail { LedgerID = 611, DrCr = "Cr", Amount = 4500m }
                    }
                },
                new Voucher
                {
                    VoucherID = 15002, BranchID = 1, VoucherNo = "JV-FD-PROV-BR1-20270331", VoucherType = "Journal",
                    VoucherDate = new DateTime(2027, 3, 31), TotalAmount = 3200m, Status = "Approved",
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 613, DrCr = "Dr", Amount = 3200m },
                        new VoucherDetail { LedgerID = 612, DrCr = "Cr", Amount = 3200m }
                    }
                }
            );
            db.FdInterestAccruals.AddRange(
                new FdInterestAccrual { AccrualID = 15001, BranchID = 1, FinancialYearID = 1, FdAccountID = 1501, VoucherID = 15001, AccrualDate = new DateTime(2027, 3, 31), CalculatedDays = 365, InterestAmount = 4500m, IsPosted = true, PostingTarget = "Principal" },
                new FdInterestAccrual { AccrualID = 15002, BranchID = 1, FinancialYearID = 1, FdAccountID = 1502, VoucherID = 15002, AccrualDate = new DateTime(2027, 3, 31), CalculatedDays = 365, InterestAmount = 3200m, IsPosted = true, PostingTarget = "Provision" }
            );
            await db.SaveChangesAsync();

            // Check FY 2027-28 OB (31/03/2027 As-Of):
            // FD Liability GL = 95,000 + 4,500 = 99,500 | Interest Payable GL = 2,000 + 3,200 = 5,200
            var ctrl = CreateController(db, branchId: 1, isHo: true);
            var summaryJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 2));
            var fdCard = summaryJson.GetProperty("modules").EnumerateArray().First(m => m.GetProperty("moduleKey").GetString() == "fd");
            Assert.Equal(99500m, fdCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(90000m, fdCard.GetProperty("rawPrincipalTotal").GetDecimal());
            Assert.Equal(9500m, fdCard.GetProperty("capitalizedInterestTotal").GetDecimal());
            Assert.Equal(5200m, fdCard.GetProperty("secondaryTotal").GetDecimal());
            Assert.Equal(99500m, fdCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, fdCard.GetProperty("difference").GetDecimal());
            Assert.True(fdCard.GetProperty("isMatched").GetBoolean());
            Assert.Equal(5200m, fdCard.GetProperty("interestGlTotal").GetDecimal());
            Assert.Equal(0m, fdCard.GetProperty("interestDifference").GetDecimal());
            Assert.True(fdCard.GetProperty("isInterestMatched").GetBoolean());
        }

        [Fact]
        public async Task FdOpeningBalance_AsOfSnapshot_ExcludesOrphanDeletedVoucherAccruals_AndPendingVouchers()
        {
            using var db = CreateDbContext(nameof(FdOpeningBalance_AsOfSnapshot_ExcludesOrphanDeletedVoucherAccruals_AndPendingVouchers));

            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2026-27", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true },
                new FinancialYear { FinancialYearID = 2, YearCode = "2027-28", StartDate = new DateTime(2027, 4, 1), EndDate = new DateTime(2028, 3, 31), IsActive = false }
            );
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.FdSchemes.Add(new FdScheme { FdSchemeID = 55, SchemeCode = "FD1", SchemeName = "मुदत ठेव", InterestPostingMethod = "On Principal", DurationMonths = 24, InterestRate = 8m, IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "संजय", LastName = "शिंदे" });
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 1601, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 55,
                AccountNo = "00100200001601", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2028, 4, 1),
                InterestRate = 8m, DepositAmount = 50000m, LegacyAccruedInt = 1000m, MaturityAmount = 60000m, IsLegacyAccount = true, Status = "Active"
            });
            // Voucher 16001 is Pending -> excluded. Voucher 99999 does NOT exist (deleted orphan!) -> MUST ALSO be excluded!
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 16001, BranchID = 1, VoucherNo = "JV-FD-PROV-PENDING", VoucherType = "Journal",
                VoucherDate = new DateTime(2026, 12, 31), TotalAmount = 2000m, Status = "Pending"
            });
            db.FdInterestAccruals.AddRange(
                new FdInterestAccrual { AccrualID = 16001, BranchID = 1, FinancialYearID = 1, FdAccountID = 1601, VoucherID = 16001, AccrualDate = new DateTime(2026, 12, 31), CalculatedDays = 90, InterestAmount = 2000m, IsPosted = true, PostingTarget = "Provision" },
                new FdInterestAccrual { AccrualID = 16002, BranchID = 1, FinancialYearID = 1, FdAccountID = 1601, VoucherID = 99999, AccrualDate = new DateTime(2026, 9, 30), CalculatedDays = 90, InterestAmount = 1800m, IsPosted = true, PostingTarget = "Principal" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, branchId: 1, isHo: true);
            var fy2Json = ParseJson(await ctrl.GetModuleReport("fd", branchId: 1, financialYearId: 2));
            var row = fy2Json.GetProperty("rows").EnumerateArray().Single();

            // ONLY LegacyAccruedInt ₹1,000 remains (both Pending ₹2,000 and Orphan Deleted-Voucher ₹1,800 excluded!)
            Assert.Equal(0m, row.GetProperty("capitalizedInterest").GetDecimal());
            Assert.Equal(1000m, row.GetProperty("provisionInterest").GetDecimal());
            Assert.Equal(50000m, row.GetProperty("capitalizedTotal").GetDecimal());
        }

        [Fact]
        public async Task CalculateInterestPreview_LegacyCompoundFd_DoesNotDoubleCountLegacyAccruedInt()
        {
            using var db = CreateDbContext(nameof(CalculateInterestPreview_LegacyCompoundFd_DoesNotDoubleCountLegacyAccruedInt));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.FdSchemes.Add(new FdScheme { FdSchemeID = 56, SchemeCode = "FD-C", SchemeName = "दामदुप्पट ठेव", InterestPostingMethod = "On Interest", DurationMonths = 60, InterestRate = 10m, IsActive = true });
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "अमित", LastName = "कुलकर्णी" });
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 1701, BranchID = 1, FinancialYearID = 1, CustomerID = 1, FdSchemeID = 56,
                AccountNo = "00100200001701", OpeningDate = new DateTime(2024, 4, 1), MaturityDate = new DateTime(2029, 4, 1),
                LastInterestPostingDate = new DateTime(2026, 3, 31),
                InterestRate = 10m, DepositAmount = 100000m, LegacyAccruedInt = 15000m, MaturityAmount = 200000m,
                IsLegacyAccount = true, Status = "Active"
            });
            // Migration created JV-FD-OP-* voucher + Interest_Capitalized transaction of ₹15,000 (mirroring CreateOpeningBalance)
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 17001, BranchID = 1, VoucherNo = "JV-FD-OP-00100200001701", VoucherType = "Journal",
                VoucherDate = new DateTime(2024, 4, 1), TotalAmount = 115000m, Status = "Approved"
            });
            db.FdTransactions.Add(new FdTransaction
            {
                FdTransactionID = 17001, BranchID = 1, FinancialYearID = 1, FdAccountID = 1701, VoucherID = 17001,
                TransactionDate = new DateTime(2026, 3, 31), TransactionType = "Interest_Capitalized", DebitCredit = "Cr", Amount = 15000m
            });
            await db.SaveChangesAsync();

            var fdCtrl = new FdAccountsController(db) { ControllerContext = CreateController(db, branchId: 1, isHo: true).ControllerContext };
            var res = await fdCtrl.CalculateInterestPreview(new FdInterestPreviewRequestDto
            {
                BranchID = 1,
                AccrualDate = new DateTime(2026, 6, 30),
                CalculationMethod = "OnInterest"
            });
            var ok = Assert.IsType<OkObjectResult>(res);
            var items = Assert.IsAssignableFrom<IEnumerable<FdInterestPreviewItemDto>>(ok.Value).ToList();
            var item = Assert.Single(items);

            // MUST be ₹15,000 (NOT double-counted ₹30,000!) and EffectivePrincipal MUST be ₹1,15,000 (NOT ₹1,30,000!)
            Assert.Equal(15000m, item.AlreadyAccruedInterest);
            Assert.Equal(115000m, item.EffectivePrincipal);
        }
    }
}
