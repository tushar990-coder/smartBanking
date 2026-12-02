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
                Assert.Equal("2025-06-30", customJson.GetProperty("effectiveCutoffDate").GetString());
                Assert.True(customJson.GetProperty("isAsOfMode").GetBoolean());

                var fy2Json = ParseJson(await ctrl.GetModuleReport(mod, branchId: 1, financialYearId: 2));
                Assert.Equal("2027-03-31", fy2Json.GetProperty("effectiveCutoffDate").GetString());
                Assert.Equal("2027-28", fy2Json.GetProperty("financialYearCode").GetString());
                Assert.True(fy2Json.GetProperty("isAsOfMode").GetBoolean());
            }
        }
    }
}
