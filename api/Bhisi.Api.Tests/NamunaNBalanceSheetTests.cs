using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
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
    public class NamunaNBalanceSheetTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static T WithHoAdmin<T>(T ctrl) where T : ControllerBase
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("DefaultBranchID", "1"),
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

        [Fact]
        public async Task GetBalanceSheet_MultiYearFY2BeforeCarryForwardWithoutPlLedger_TalliesBothCurrentAndPreviousYear()
        {
            using var db = CreateDbContext(nameof(GetBalanceSheet_MultiYearFY2BeforeCarryForwardWithoutPlLedger_TalliesBothCurrentAndPreviousYear));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.AddRange(
                new FinancialYear
                {
                    FinancialYearID = 1,
                    YearCode = "2026-2027",
                    StartDate = new DateTime(2026, 4, 1),
                    EndDate = new DateTime(2027, 3, 31),
                    IsActive = false
                },
                new FinancialYear
                {
                    FinancialYearID = 2,
                    YearCode = "2027-2028",
                    StartDate = new DateTime(2027, 4, 1),
                    EndDate = new DateTime(2028, 3, 31),
                    IsActive = true
                }
            );
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" },
                new AccountGroup { GroupID = 4, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );
            // Intentionally NO PL-RESERVE / संचित नफा ledger in Chart of Accounts!
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "व्याज उत्पन्न", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 401, LedgerCode = "401", LedgerName = "पगार खर्च", GroupID = 4, IsActive = true }
            );

            // FY1 Opening Balances only (Carry Forward to FY2 NOT run yet -> Case A!)
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Cr" }
            );

            // FY1 transactions: Income 30,000, Expense 10,000 => FY1 Net Profit = 20,000; Cash at 31/03/2027 = 1,20,000
            // FY2 transaction on 15/05/2027: Income 15,000 => FY2 Net Profit = 15,000; Cash at 30/06/2027 = 1,35,000
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "FY1-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 9, 10),
                    BranchID = 1, Status = "Approved", TotalAmount = 30000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 30000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 30000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "FY1-PV-1", VoucherType = "Payment", VoucherDate = new DateTime(2026, 12, 5),
                    BranchID = 1, Status = "Approved", TotalAmount = 10000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 401, DrCr = "Dr", Amount = 10000m },
                        new VoucherDetail { LedgerID = 101, DrCr = "Cr", Amount = 10000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 3, VoucherNo = "FY2-RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2027, 5, 15),
                    BranchID = 1, Status = "Approved", TotalAmount = 15000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 15000m },
                        new VoucherDetail { LedgerID = 301, DrCr = "Cr", Amount = 15000m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetBalanceSheet(
                fromDate: new DateTime(2027, 4, 1),
                toDate: new DateTime(2027, 6, 30),
                branchId: 1,
                openingOnly: false,
                financialYearId: 2,
                includeFormNDisclosures: true);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.True(bs.IsPreviousYearTallied, $"Prev year diff was {bs.PreviousYearDifference}");
            Assert.True(bs.IsTallied, $"Current year diff was {bs.Difference}");
            Assert.Equal(120000m, bs.TotalPreviousYearAssets);
            Assert.Equal(120000m, bs.TotalPreviousYearLiabilities);
            Assert.Equal(135000m, bs.TotalAssets);
            Assert.Equal(135000m, bs.TotalLiabilities);
            Assert.Contains(bs.Liabilities, l => l.Name.Contains("मागील वर्षाचा नफा") && l.PreviousYearAmount == 20000m && l.Amount == 20000m);
        }

        [Fact]
        public async Task GetBalanceSheet_LiveModeOutOfTallyWithIncomeOpeningBalance_PopulatesExcludedOpeningLedgers()
        {
            using var db = CreateDbContext(nameof(GetBalanceSheet_LiveModeOutOfTallyWithIncomeOpeningBalance_PopulatesExcludedOpeningLedgers));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerCode = "301", LedgerName = "चुकून आलेले व्याज उत्पन्न", GroupID = 3, IsActive = true }
            );

            // OB Dr = 1,00,000 vs Cr = 95,000 (Liability) + 5,000 (Income ledger -> excluded from BS -> Out of Tally by 5,000!)
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 95000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 301, FinancialYearID = 1, OpeningBalance = 5000m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetBalanceSheet(
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 6, 30),
                branchId: 1,
                openingOnly: false,
                financialYearId: 1,
                includeFormNDisclosures: true);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.False(bs.IsTallied);
            Assert.Equal(5000m, bs.Difference);
            Assert.Single(bs.ExcludedOpeningLedgers);
            Assert.Equal(301, bs.ExcludedOpeningLedgers[0].LedgerID);
            Assert.Equal("Income", bs.ExcludedOpeningLedgers[0].RootNature);
            Assert.Equal(5000m, bs.ExcludedOpeningNetDifference);
        }

        [Fact]
        public async Task GetBalanceSheet_AuthorizedCapitalWithoutSansthaFaceValue_UsesShareSchemeFaceValue()
        {
            using var db = CreateDbContext(nameof(GetBalanceSheet_AuthorizedCapitalWithoutSansthaFaceValue_UsesShareSchemeFaceValue));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            // Sanstha has ShareFaceValue = 0 (unset), while active ShareScheme defines ₹10 per share
            db.SansthaDetails.Add(new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "बांबवडे अर्बन",
                RegistrationNo = "SNG/PLU/2018/101",
                RegistrationDate = new DateTime(2018, 12, 17),
                AuthorizedShareCapital = 500000m,
                ShareFaceValue = 0m,
                AuthorizedShareCount = 0
            });
            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                SchemeCode = "SHR-REG",
                SchemeName = "सामान्य सभासद भाग",
                ShareFaceValue = 10m,
                MinSharesCount = 1,
                MaxSharesCount = 100000,
                IsActive = true
            });
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetBalanceSheet(
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 6, 30),
                branchId: 1,
                includeFormNDisclosures: true);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.NotNull(bs.AuthorizedCapital);
            Assert.Equal(10m, bs.AuthorizedCapital!.ShareFaceValue);
            Assert.Equal(50000, bs.AuthorizedCapital.CurrentYearShareCount);
        }

        [Fact]
        public async Task GetBalanceSheet_IncludeFormNDisclosures_ReturnsOverdueLoansAndSec101ContingentClaims()
        {
            using var db = CreateDbContext(nameof(GetBalanceSheet_IncludeFormNDisclosures_ReturnsOverdueLoansAndSec101ContingentClaims));

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "उपशाखा" }
            );
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.SansthaDetails.Add(new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "टेस्ट पतसंस्था",
                RegistrationNo = "REG-2026-99",
                RegistrationDate = new DateTime(2020, 1, 15)
            });

            // Branch 1: 1 standard active loan (50k) + 1 overdue active loan (30k, overdueInt 2,400) + 1 closed loan (ignored)
            // Branch 2: 1 overdue loan (80k) — must be excluded when filtering branchId = 1!
            db.LoanAccounts.AddRange(
                new LoanAccount
                {
                    LoanAccountID = 1, BranchID = 1, LoanRateID = 1, LoanAccountNo = "LN-001",
                    PrincipalBalance = 50000m, InterestBalance = 1200m, OverdueInterestBalance = 0m,
                    OpeningDate = new DateTime(2026, 1, 1), MaturityDate = new DateTime(2028, 1, 1), Status = "Active"
                },
                new LoanAccount
                {
                    LoanAccountID = 2, BranchID = 1, LoanRateID = 1, LoanAccountNo = "LN-002",
                    PrincipalBalance = 30000m, InterestBalance = 3000m, OverdueInterestBalance = 2400m,
                    OpeningDate = new DateTime(2024, 1, 1), MaturityDate = new DateTime(2026, 3, 1), Status = "Active"
                },
                new LoanAccount
                {
                    LoanAccountID = 3, BranchID = 1, LoanRateID = 1, LoanAccountNo = "LN-003",
                    PrincipalBalance = 10000m, InterestBalance = 500m, OverdueInterestBalance = 500m,
                    OpeningDate = new DateTime(2023, 1, 1), Status = "Closed"
                },
                new LoanAccount
                {
                    LoanAccountID = 4, BranchID = 2, LoanRateID = 1, LoanAccountNo = "LN-B2",
                    PrincipalBalance = 80000m, InterestBalance = 4000m, OverdueInterestBalance = 5000m,
                    OpeningDate = new DateTime(2024, 1, 1), Status = "Active"
                }
            );

            // Branch 1: 1 active SEC_101 case (42,500) + 1 CLOSED_RECOVERED case (excluded)
            // Branch 2: 1 active SEC_101 case (90,000 — excluded for branch 1)
            db.Sec101CaseMasters.AddRange(
                new Sec101CaseMaster
                {
                    CaseId = 1, BranchId = 1, LoanAccountId = 2, CaseNumber = "101/2026/001",
                    TotalClaimAmount = 42500m, Status = "FILED"
                },
                new Sec101CaseMaster
                {
                    CaseId = 2, BranchId = 1, LoanAccountId = 3, CaseNumber = "101/2025/002",
                    TotalClaimAmount = 18000m, Status = "CLOSED_RECOVERED"
                },
                new Sec101CaseMaster
                {
                    CaseId = 3, BranchId = 2, LoanAccountId = 4, CaseNumber = "101/2026/003",
                    TotalClaimAmount = 90000m, Status = "HEARING"
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetBalanceSheet(
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 6, 30),
                branchId: 1,
                financialYearId: 1,
                includeFormNDisclosures: true);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.NotNull(bs.FormNDisclosures);
            var disc = bs.FormNDisclosures!;
            Assert.Equal("REG-2026-99", disc.RegistrationNo);
            Assert.Equal("2026-2027", disc.FinancialYearCode);
            Assert.Equal(2, disc.ActiveLoanAccountsCount);
            Assert.Equal(80000m, disc.TotalLoanPrincipalOutstanding);
            Assert.Equal(1, disc.OverdueLoanAccountsCount);
            Assert.Equal(30000m, disc.OverdueLoanPrincipalAmount);
            Assert.Equal(4200m, disc.ReceivableInterestAmount);
            Assert.Equal(2400m, disc.OverdueInterestAmount);
            Assert.Equal(1, disc.ActiveLegalCasesCount);
            Assert.Equal(42500m, disc.ActiveLegalCasesClaimAmount);
        }

        [Fact]
        public async Task GetBalanceSheet_DateLabels_UseInvariantDdMmYyyyFormat()
        {
            using var db = CreateDbContext(nameof(GetBalanceSheet_DateLabels_UseInvariantDdMmYyyyFormat));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetBalanceSheet(
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 12, 3),
                branchId: 1);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.Equal("31/03/2026", bs.PreviousYearLabel);
            Assert.Equal("03/12/2026", bs.CurrentYearLabel);
        }

        [Fact]
        public async Task GetBalanceSheet_SqlGroupByAggregation_PreservesSignedContraPreviousYearAndMidYearTotals()
        {
            using var db = CreateDbContext(nameof(GetBalanceSheet_SqlGroupByAggregation_PreservesSignedContraPreviousYearAndMidYearTotals));

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा" });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 101, LedgerCode = "101", LedgerName = "रोख शिल्लक", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "भागभांडवल", GroupID = 2, IsActive = true },
                // Contra Liability ledger (has Dr opening balance => signed negative under Liabilities!)
                new Ledger { LedgerID = 202, LedgerCode = "202", LedgerName = "अनामत विपरीत (Contra)", GroupID = 2, IsActive = true }
            );

            // Opening: Cash 80,000 Dr + Contra Liability 20,000 Dr = Share Capital 1,00,000 Cr
            // Net Liabilities = 1,00,000 + (-20,000) = 80,000 == Assets (80,000)
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 101, FinancialYearID = 1, OpeningBalance = 80000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 201, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 202, FinancialYearID = 1, OpeningBalance = 20000m, OpeningBalanceType = "Dr" }
            );

            // Pre-cutoff mid-year voucher on 10/04/2026: Cash +5,000 Dr, Contra Liability +5,000 Cr (reduces contra to -15,000)
            // Period voucher on 15/06/2026: Cash +10,000 Dr, Capital +10,000 Cr
            // Also a Rejected voucher on 20/06/2026 (must be ignored!)
            db.Vouchers.AddRange(
                new Voucher
                {
                    VoucherID = 1, VoucherNo = "RV-1", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 4, 10),
                    BranchID = 1, Status = "Approved", TotalAmount = 5000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 5000m },
                        new VoucherDetail { LedgerID = 202, DrCr = "Cr", Amount = 5000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 2, VoucherNo = "RV-2", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 6, 15),
                    BranchID = 1, Status = "Approved", TotalAmount = 10000m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 10000m },
                        new VoucherDetail { LedgerID = 201, DrCr = "Cr", Amount = 10000m }
                    }
                },
                new Voucher
                {
                    VoucherID = 3, VoucherNo = "RV-REJ", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 6, 20),
                    BranchID = 1, Status = "Rejected", TotalAmount = 99999m,
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { LedgerID = 101, DrCr = "Dr", Amount = 99999m },
                        new VoucherDetail { LedgerID = 201, DrCr = "Cr", Amount = 99999m }
                    }
                }
            );
            await db.SaveChangesAsync();

            var ctrl = WithHoAdmin(new ReportsController(db, new MemoryCache(new MemoryCacheOptions())));
            var res = await ctrl.GetBalanceSheet(
                fromDate: new DateTime(2026, 6, 1),
                toDate: new DateTime(2026, 6, 30),
                branchId: 1);

            var bs = Assert.IsType<BalanceSheetDto>(res.Value);
            Assert.True(bs.IsPreviousYearTallied);
            Assert.True(bs.IsTallied);
            Assert.Equal(85000m, bs.TotalPreviousYearAssets);
            Assert.Equal(85000m, bs.TotalPreviousYearLiabilities);
            Assert.Equal(95000m, bs.TotalAssets);
            Assert.Equal(95000m, bs.TotalLiabilities);

            var contraNode = bs.Liabilities.SelectMany(g => g.Children).First(c => c.Id == 202);
            Assert.Equal(-15000m, contraNode.PreviousYearAmount);
            Assert.Equal(-15000m, contraNode.Amount);
        }
    }
}
