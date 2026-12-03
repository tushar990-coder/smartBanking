using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class BalanceSheetOpeningImmutabilityTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ClaimsPrincipal CreatePrincipal(int userId = 1, string role = "Admin", int branchId = 1, bool isHo = true)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Name, isHo ? "admin" : $"branch{branchId}"),
                new Claim("UserID", userId.ToString()),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHo ? "true" : "false")
            };
            return new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"));
        }

        private static T WithUser<T>(T ctrl, int userId = 1, string role = "Admin", int branchId = 1, bool isHo = true) where T : ControllerBase
        {
            ctrl.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = CreatePrincipal(userId, role, branchId, isHo) }
            };
            return ctrl;
        }

        [Fact]
        public async Task GetBalanceSheet_DoesNotMutateDeadstockOpeningBalance_AfterDepreciationAndDisposal()
        {
            using var db = CreateDbContext(nameof(GetBalanceSheet_DoesNotMutateDeadstockOpeningBalance_AfterDepreciationAndDisposal));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            var assetGroup = new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" };
            var liabGroup = new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" };
            var expGroup = new AccountGroup { GroupID = 3, GroupName = "खर्च", NatureOfGroup = "Expenses" };
            db.AccountGroups.AddRange(assetGroup, liabGroup, expGroup);

            var deadstockLedger = new Ledger { LedgerID = 239, LedgerCode = "239", LedgerName = "डेडस्टॉक (फर्निचर व उपकरणे)", GroupID = 1, IsActive = true };
            var cashLedger = new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true };
            var capitalLedger = new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true };
            var depExpLedger = new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "घसारा खर्च", GroupID = 3, IsActive = true };
            db.Ledgers.AddRange(deadstockLedger, cashLedger, capitalLedger, depExpLedger);

            var cat = new AssetCategory { CategoryID = 1, CategoryName = "फर्निचर", AssetLedgerID = 239, DepreciationRate = 15m };
            db.AssetCategories.Add(cat);

            // Asset 1: ₹1,00,000 opening book value, post-01/04 depreciated by ₹15,000 -> CurrentBookValue = ₹85,000
            // Asset 2: ₹50,000 opening book value, post-01/04 disposed -> Status = Disposed, CurrentBookValue = 0
            db.Assets.AddRange(
                new Asset
                {
                    AssetID = 1, BranchID = 1, FinancialYearID = 1, CategoryID = 1,
                    AssetCode = "FUR-001", AssetName = "टेबल", PurchaseDate = new DateTime(2024, 5, 1),
                    OriginalCost = 100000m, AccumulatedDepreciation = 15000m, CurrentBookValue = 85000m,
                    OpeningBookValue = 100000m, Status = "Active", IsOpeningBalance = true
                },
                new Asset
                {
                    AssetID = 2, BranchID = 1, FinancialYearID = 1, CategoryID = 1,
                    AssetCode = "FUR-002", AssetName = "कपाट", PurchaseDate = new DateTime(2023, 4, 1),
                    OriginalCost = 50000m, AccumulatedDepreciation = 0m, CurrentBookValue = 0m,
                    OpeningBookValue = 50000m, Status = "Disposed", IsOpeningBalance = true
                });

            // Balanced 31/03 Opening Balance: Deadstock Dr 1,50,000 = Capital Cr 1,50,000
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 239, FinancialYearID = 1, OpeningBalance = 150000m, OpeningBalanceType = "Dr", Remarks = "डेडस्टॉक सुरुवातीची शिल्लक सिंक" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 150000m, OpeningBalanceType = "Cr" }
            );

            // Post-01/04 Depreciation Voucher (₹15,000) & Disposal Sale Voucher (₹50,000 cash)
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "JV-1", VoucherType = "Journal", VoucherDate = new DateTime(2026, 6, 30),
                    BranchID = 1, Status = "Approved", TotalAmount = 15000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 301, DrCr = "Dr", Amount = 15000m },
                        new VoucherDetail { LedgerID = 239, DrCr = "Cr", Amount = 15000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 7, 15),
                    BranchID = 1, Status = "Approved", TotalAmount = 50000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 50000m },
                        new VoucherDetail { LedgerID = 239, DrCr = "Cr", Amount = 50000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            // 1. Call GET BalanceSheet (must be 100% read-only and never overwrite OB)
            var reportsCtrl = WithUser(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var bsResult = await reportsCtrl.GetBalanceSheet(new DateTime(2026, 4, 1), new DateTime(2026, 8, 1), branchId: 1);
            var bs = Assert.IsType<BalanceSheetDto>(bsResult.Value);

            Assert.True(bs.IsTallied);
            Assert.True(bs.IsPreviousYearTallied);
            Assert.Equal(150000m, bs.TotalPreviousYearAssets); // 31/03 Opening intact!

            var deadstockNode = bs.Assets.SelectMany(g => g.Children).First(n => n.Id == 239);
            Assert.Equal(150000m, deadstockNode.PreviousYearAmount);
            Assert.Equal(85000m, deadstockNode.Amount); // 1,50,000 - 15,000 dep - 50,000 disposal = 85,000 (NO double deduction!)

            // 2. Even if explicit DeadstockLedgerHelper sync is run later, immutable OpeningBookValue preserves ₹1,50,000!
            await DeadstockLedgerHelper.SyncDeadstockOpeningBalancesAsync(db, 1);
            var obRow = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 1 && b.LedgerID == 239 && b.FinancialYearID == 1);
            Assert.Equal(150000m, obRow.OpeningBalance);
        }

        [Fact]
        public async Task SyncInvestmentOpeningBalances_PreservesOpening_AfterLegacyMaturityAndRenewal()
        {
            using var db = CreateDbContext(nameof(SyncInvestmentOpeningBalances_PreservesOpening_AfterLegacyMaturityAndRenewal));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.InvestmentSchemes.Add(new InvestmentScheme
            {
                SchemeID = 1,
                SchemeName = "जिल्हा बँक मुदत ठेव",
                InvestmentAssetLedgerID = 501,
                InterestReceivableLedgerID = 502
            });

            // Legacy investment matured/renewed after 01/04 + newly created renewed child (IsLegacyAccount = false)
            db.InvestmentAccounts.AddRange(
                new InvestmentAccount
                {
                    InvestmentAccountID = 1, BranchID = 1, FinancialYearID = 1, InvestmentInstitutionID = 1, SchemeID = 1,
                    InvestmentNo = "INV-OLD-1", PrincipalAmount = 500000m, AccruedInterestTillMigration = 12500m,
                    BookValue = 500000m, InterestRate = 7.5m, InvestmentDate = new DateTime(2025, 6, 1),
                    MaturityDate = new DateTime(2026, 6, 1), IsLegacyAccount = true, Status = "Matured"
                },
                new InvestmentAccount
                {
                    InvestmentAccountID = 2, BranchID = 1, FinancialYearID = 1, InvestmentInstitutionID = 1, SchemeID = 1,
                    InvestmentNo = "INV-REN-2", PrincipalAmount = 550000m, AccruedInterestTillMigration = 0m,
                    BookValue = 550000m, InterestRate = 7.75m, InvestmentDate = new DateTime(2026, 6, 1),
                    MaturityDate = new DateTime(2027, 6, 1), IsLegacyAccount = false, Status = "Active"
                });
            await db.SaveChangesAsync();

            var invCtrl = WithUser(new InvestmentAccountsController(db));
            await invCtrl.SyncOpeningBalances(1);

            var assetOb = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 1 && b.LedgerID == 501 && b.FinancialYearID == 1);
            var intOb = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 1 && b.LedgerID == 502 && b.FinancialYearID == 1);

            Assert.Equal(500000m, assetOb.OpeningBalance); // Matured legacy account preserved, renewed child NOT double-counted!
            Assert.Equal(12500m, intOb.OpeningBalance);
        }

        [Fact]
        public async Task ShareOpeningSync_IgnoresPostAprilSharePurchasesAndDividendPayouts()
        {
            using var db = CreateDbContext(nameof(ShareOpeningSync_IgnoresPostAprilSharePurchasesAndDividendPayouts));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            var liabGroup = new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" };
            db.AccountGroups.Add(liabGroup);
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 601, LedgerCode = "601", LedgerName = "सभासद भागभांडवल", AccountType = "Share Capital", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 602, LedgerCode = "602", LedgerName = "देणे लाभांश", GroupID = 2, IsActive = true }
            );
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, FirstName = "राम", LastName = "पाटील" });
            db.Members.Add(new Member { MemberID = 1, CustomerID = 1, BranchID = 1 });

            // Opening balance = ₹1,000 shares + ₹250 dividend payable
            // Post-01/04: bought ₹500 additional shares (TotalShareAmount = 1,500) & paid ₹150 dividend (DividendPayableBalance = 100)
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 1,
                AccountNo = "SH-001",
                MemberId = 1,
                CustomerID = 1,
                TotalShareCount = 15,
                TotalShareAmount = 1500m,
                DividendPayableBalance = 100m,
                OpeningDividendPayable = 250m,
                Status = "Active",
                OpeningDate = new DateTime(2026, 3, 31),
                Transactions = new List<ShareTransaction>
                {
                    new ShareTransaction { TransactionType = "OpeningBalance", TransactionDate = new DateTime(2026, 3, 31), NumberOfShares = 10, Amount = 1000m },
                    new ShareTransaction { TransactionType = "Purchase", TransactionDate = new DateTime(2026, 5, 10), NumberOfShares = 5, Amount = 500m }
                }
            });
            await db.SaveChangesAsync();

            var rollbackService = new VoucherRollbackAndDeleteService(db);
            var shareCtrl = WithUser(new ShareAccountsController(db, rollbackService));
            var reconcileRes = await shareCtrl.SyncImportedBalances(new ShareAccountsController.SyncShareBalancesRequest { LedgerId = 601 });
            Assert.IsType<OkObjectResult>(reconcileRes);

            // Verify 31/03 Opening Balance stays strictly ₹1,000 (shares) and ₹250 (dividend) — live ₹1,500 / ₹100 preserved on account!
            var shareOb = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 1 && b.LedgerID == 601 && b.FinancialYearID == 1);
            var divOb = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 1 && b.LedgerID == 602 && b.FinancialYearID == 1);
            var accAfter = await db.ShareAccounts.AsNoTracking().FirstAsync(s => s.ShareAccountId == 1);

            Assert.Equal(1000m, shareOb.OpeningBalance);
            Assert.Equal(250m, divOb.OpeningBalance);
            Assert.Equal(1500m, accAfter.TotalShareAmount);
            Assert.Equal(15, accAfter.TotalShareCount);
        }

        [Fact]
        public async Task FdAndRdSharedInterestLedger_DoNotOverwriteEachOther_AndRespectAccountBranch()
        {
            using var db = CreateDbContext(nameof(FdAndRdSharedInterestLedger_DoNotOverwriteEachOther_AndRespectAccountBranch));

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "शाखा २" }
            );
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.AccountGroups.Add(new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" });

            // Shared Interest Payable Ledger (703) used by BOTH FD and RD!
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 701, LedgerCode = "701", LedgerName = "मुदत ठेव खाते", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 702, LedgerCode = "702", LedgerName = "आवर्ती ठेव खाते", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 703, LedgerCode = "703", LedgerName = "देणे ठेव व्याज", GroupID = 2, IsActive = true }
            );

            // Customer belongs to Branch 1 in CustomerMaster, holds RD in Branch 1 and FD in Branch 2!
            db.Customers.Add(new Customer { CustomerID = 1, BranchID = 1, FirstName = "सुरेश", LastName = "देशमुख" });

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1, SchemeName = "मुदत ठेव", InterestRate = 8m, InterestPostingMethod = "Simple",
                FdLiabilityLedgerID = 701, InterestPayableLedgerID = 703
            });
            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 1, SchemeName = "आवर्ती ठेव", InterestRate = 7.5m,
                RdLiabilityLedgerID = 702, InterestPayableLedgerID = 703
            });

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 1, BranchID = 2, CustomerID = 1, FdSchemeID = 1,
                AccountNo = "FD-001", DepositAmount = 100000m, LegacyAccruedInt = 2000m,
                InterestRate = 8m, OpeningDate = new DateTime(2025, 1, 1), MaturityDate = new DateTime(2027, 1, 1),
                IsLegacyAccount = true, Status = "Active"
            });
            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 1, BranchID = 1, CustomerID = 1, RdSchemeID = 1,
                AccountNo = "RD-001", InstallmentAmount = 1000m, TotalDepositedAmount = 12000m, LegacyAccruedInt = 1200m,
                InterestRate = 7.5m, OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2027, 4, 1),
                IsLegacyAccount = true, Status = "Active"
            });
            await db.SaveChangesAsync();

            // Run FD sync first, then RD sync (historically RD wiped FD's shared interest row!)
            await FdOpeningBalanceSyncHelper.SyncAllFdOpeningBalancesAsync(db);
            var rdCtrl = WithUser(new RdAccountsController(db));
            await rdCtrl.SyncRdOpeningBalances();

            // Verify both FD (Branch 2 = ₹2,000) and RD (Branch 1 = ₹1,200) rows coexist intact on Ledger 703!
            var cobRows = await db.CustomerOpeningBalances.AsNoTracking().Where(c => c.LedgerID == 703).ToListAsync();
            Assert.Equal(2, cobRows.Count);
            Assert.Contains(cobRows, c => c.SourceModule == "FD" && c.BranchID == 2 && c.Amount == 2000m);
            Assert.Contains(cobRows, c => c.SourceModule == "RD" && c.BranchID == 1 && c.Amount == 1200m);

            // Verify BranchLedgerOpeningBalances routes FD interest strictly to Branch 2 and RD interest strictly to Branch 1
            var b1Int = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 1 && b.LedgerID == 703 && b.FinancialYearID == 1);
            var b2Int = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 2 && b.LedgerID == 703 && b.FinancialYearID == 1);
            Assert.Equal(1200m, b1Int.OpeningBalance);
            Assert.Equal(2000m, b2Int.OpeningBalance);

            // Now change Customer's branch in CustomerMaster to Branch 2 and re-sync: RD stays in Branch 1, FD stays in Branch 2!
            var cust = await db.Customers.FirstAsync(c => c.CustomerID == 1);
            cust.BranchID = 2;
            await db.SaveChangesAsync();

            await BranchLedgerBalanceHelper.SyncCustomerOpeningBalancesToBranchAsync(db, new[] { 703 }, "रिसिंक");
            await db.SaveChangesAsync();

            var b1After = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 1 && b.LedgerID == 703 && b.FinancialYearID == 1);
            var b2After = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 2 && b.LedgerID == 703 && b.FinancialYearID == 1);
            Assert.Equal(1200m, b1After.OpeningBalance);
            Assert.Equal(2000m, b2After.OpeningBalance);
        }

        [Fact]
        public async Task MultiYearCaseA_OpeningOnlyBalanceSheet_Tallies100Percent_BeforeCarryForward()
        {
            using var db = CreateDbContext(nameof(MultiYearCaseA_OpeningOnlyBalanceSheet_Tallies100Percent_BeforeCarryForward));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.AddRange(
                new FinancialYear { FinancialYearID = 1, YearCode = "2025-2026", StartDate = new DateTime(2025, 4, 1), EndDate = new DateTime(2026, 3, 31), IsActive = false },
                new FinancialYear { FinancialYearID = 2, YearCode = "2026-2027", StartDate = new DateTime(2026, 4, 1), EndDate = new DateTime(2027, 3, 31), IsActive = true }
            );

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" },
                new AccountGroup { GroupID = 4, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 202, LedgerCode = "202", LedgerName = "नफा तोटा खाते", AccountType = "Profit and Loss", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 401, LedgerCode = "401", LedgerName = "पगार खर्च", GroupID = 4, IsActive = true }
            );

            // FY1 (2025-26) Opening: Cash Dr 1,00,000 = Capital Cr 1,00,000 (FY2 has NO CarryForward rows yet -> Case A!)
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Cr" }
            );

            // FY1 Approved Vouchers: Interest Income ₹30,000 (Cash Dr 30k), Salary Expense ₹10,000 (Cash Cr 10k)
            // Net FY1 Profit = ₹20,000; Expected FY2 Opening Cash = ₹1,20,000; Expected FY2 Opening Liabilities = Capital 1,00,000 + P&L 20,000 = 1,20,000!
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2025, 10, 15),
                    BranchID = 1, Status = "Approved", TotalAmount = 30000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 30000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 30000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "PV-1", VoucherType = "Payment", VoucherDate = new DateTime(2026, 2, 10),
                    BranchID = 1, Status = "Approved", TotalAmount = 10000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 401, DrCr = "Dr", Amount = 10000m },
                        new VoucherDetail { LedgerID = 101, DrCr = "Cr", Amount = 10000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var reportsCtrl = WithUser(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await reportsCtrl.GetBalanceSheet(
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 3, 31),
                branchId: 1,
                openingOnly: true,
                financialYearId: 2);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.True(bs.IsTallied);
            Assert.Equal(0m, bs.Difference);
            Assert.Equal(120000m, bs.TotalAssets);
            Assert.Equal(120000m, bs.TotalLiabilities);
        }

        [Fact]
        public async Task OpeningBalanceFreezeLock_BlocksSyncAndManualEdits_AndWritesAuditLogs()
        {
            using var db = CreateDbContext(nameof(OpeningBalanceFreezeLock_BlocksSyncAndManualEdits_AndWritesAuditLogs));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsOpeningBalanceLocked = false
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true }
            );
            await db.SaveChangesAsync();

            var ctrl = WithUser(new BranchLedgerOpeningBalancesController(db));

            // 1. Unlocked state: bulk save succeeds & writes AuditLogs
            var saveRes = await ctrl.BulkSaveOpeningBalances(new BranchLedgerOpeningBalancesController.BulkSaveOpeningBalanceRequest
            {
                BranchID = 1,
                FinancialYearID = 1,
                RequireBalanced = true,
                Items = new List<BranchLedgerOpeningBalancesController.BranchLedgerOpeningDto>
                {
                    new() { LedgerID = 101, OpeningBalance = 50000m, OpeningBalanceType = "Dr", Remarks = "Manual OB" },
                    new() { LedgerID = 201, OpeningBalance = 50000m, OpeningBalanceType = "Cr", Remarks = "Manual OB" }
                }
            });
            Assert.IsType<OkObjectResult>(saveRes);
            Assert.Equal(2, await db.AuditLogs.CountAsync(a => a.Action == "UPDATE_BRANCH_LEDGER_OB"));

            // 2. Lock Opening Balance for FY1
            var lockRes = await ctrl.ToggleOpeningBalanceLock(new BranchLedgerOpeningBalancesController.ToggleOpeningBalanceLockRequest
            {
                FinancialYearID = 1,
                Lock = true,
                Reason = "31/03 Audit Tallied"
            });
            Assert.IsType<OkObjectResult>(lockRes);
            Assert.True(await BranchLedgerBalanceHelper.IsOpeningBalanceLockedAsync(db, 1));
            Assert.Equal(1, await db.AuditLogs.CountAsync(a => a.Action == "LOCK_OPENING_BALANCE"));

            // 3. Manual bulk edit MUST be blocked with 409 Conflict
            var blockedManualRes = await ctrl.BulkSaveOpeningBalances(new BranchLedgerOpeningBalancesController.BulkSaveOpeningBalanceRequest
            {
                BranchID = 1,
                FinancialYearID = 1,
                Items = new List<BranchLedgerOpeningBalancesController.BranchLedgerOpeningDto>
                {
                    new() { LedgerID = 101, OpeningBalance = 99999m, OpeningBalanceType = "Dr" }
                }
            });
            Assert.IsType<ConflictObjectResult>(blockedManualRes);

            // 4. Module auto-sync call MUST be silently blocked & logged without changing value
            await BranchLedgerBalanceHelper.SetBranchLedgerOpeningBalanceAsync(
                db, 1, 101, 12345m, "Dr", "Auto Sync Attempt", financialYearId: 1);
            await db.SaveChangesAsync();

            var cashOb = await db.BranchLedgerOpeningBalances.AsNoTracking().FirstAsync(b => b.BranchID == 1 && b.LedgerID == 101 && b.FinancialYearID == 1);
            Assert.Equal(50000m, cashOb.OpeningBalance); // Unchanged!
            Assert.True(await db.AuditLogs.AnyAsync(a => a.Action == "BLOCKED_OB_SYNC_LOCKED"));
        }
    }
}
