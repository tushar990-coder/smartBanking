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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class ObRdModuleParityTests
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

        private static OpeningBalanceReportsController CreateObController(AppDbContext db)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("IsHeadOffice", "true")
            };
            return new OpeningBalanceReportsController(db)
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext
                    {
                        User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                    }
                }
            };
        }

        private static JsonElement ParseJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedBaseEnvironment(AppDbContext db)
        {
            db.FinancialYears.AddRange(
                new FinancialYear
                {
                    FinancialYearID = 1,
                    YearCode = "2026-27",
                    StartDate = new DateTime(2026, 4, 1),
                    EndDate = new DateTime(2027, 3, 31),
                    IsActive = true
                },
                new FinancialYear
                {
                    FinancialYearID = 2,
                    YearCode = "2027-28",
                    StartDate = new DateTime(2027, 4, 1),
                    EndDate = new DateTime(2028, 3, 31),
                    IsActive = false
                }
            );

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.Customers.Add(new Customer
            {
                CustomerID = 10,
                BranchID = 1,
                CIFNo = "CIF0010",
                FirstName = "राजेश",
                LastName = "पाटील",
                Status = "Active"
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "रोकड व कर्जे", NatureOfGroup = "Assets", DisplayOrder = 1 },
                new AccountGroup { GroupID = 2, GroupCode = "L1", GroupName = "ठेवी व तरतूद", NatureOfGroup = "Liabilities", DisplayOrder = 2 },
                new AccountGroup { GroupID = 3, GroupCode = "E1", GroupName = "ठेव व्याज खर्च", NatureOfGroup = "Expenses", DisplayOrder = 3 }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 1, LedgerCode = "1", LedgerName = "मुख्य रोकड", GroupID = 1, AccountType = "Cash" },
                new Ledger { LedgerID = 49, LedgerCode = "49", LedgerName = "रिकरींग ठेव", GroupID = 2, AccountType = "RD" },
                new Ledger { LedgerID = 64, LedgerCode = "64", LedgerName = "लक्षाधीश ठेव", GroupID = 2, AccountType = "RD" },
                new Ledger { LedgerID = 111, LedgerCode = "111", LedgerName = "देणे रिकरींग ठेव व्याज तरतूद", GroupID = 2, AccountType = "General" },
                new Ledger { LedgerID = 134, LedgerCode = "134", LedgerName = "रिकरींग ठेव व्याज", GroupID = 3, AccountType = "Expense" },
                new Ledger { LedgerID = 234, LedgerCode = "234", LedgerName = "रिकरींग तारण कर्जे", GroupID = 1, AccountType = "Loan" }
            );
        }

        [Fact]
        public async Task Summary_RdInterestGlReconciliation_DetectsDedicatedPayableMismatch_AndHonorsSharedFdPayableGuard()
        {
            // Part A: Dedicated RD Interest Payable Ledger (111) with mismatch (Sub-ledger 2,500 vs GL 2,000 -> Diff +500)
            using (var db = CreateDbContext(nameof(Summary_RdInterestGlReconciliation_DetectsDedicatedPayableMismatch_AndHonorsSharedFdPayableGuard) + "_Dedicated"))
            {
                SeedBaseEnvironment(db);
                db.RdSchemes.Add(new RdScheme
                {
                    RdSchemeID = 1,
                    SchemeCode = "501",
                    SchemeName = "रिकरींग ठेव 12 महिने",
                    DurationMonths = 12,
                    InterestRate = 8.0m,
                    RdLiabilityLedgerID = 49,
                    InterestPayableLedgerID = 111
                });

                db.RdAccounts.Add(new RdAccount
                {
                    RdAccountID = 101,
                    BranchID = 1,
                    CustomerID = 10,
                    RdSchemeID = 1,
                    AccountNo = "00150100000018",
                    OpeningDate = new DateTime(2025, 6, 1),
                    MaturityDate = new DateTime(2026, 6, 1),
                    InstallmentAmount = 1000m,
                    DurationMonths = 12,
                    InterestRate = 8.0m,
                    MaturityAmount = 12500m,
                    TotalPaidInstallments = 10,
                    TotalDepositedAmount = 10000m,
                    IsLegacyAccount = true,
                    LegacyAccruedInt = 2500m,
                    Status = "Active"
                });

                db.BranchLedgerOpeningBalances.AddRange(
                    new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 1, OpeningBalance = 12000m, OpeningBalanceType = "Dr" },
                    new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 49, OpeningBalance = 10000m, OpeningBalanceType = "Cr" },
                    new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 111, OpeningBalance = 2000m, OpeningBalanceType = "Cr" }
                );
                await db.SaveChangesAsync();

                var ctrl = CreateObController(db);
                var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
                var rdCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "rd");

                Assert.Equal(10000m, rdCard.GetProperty("principalTotal").GetDecimal());
                Assert.Equal(10000m, rdCard.GetProperty("glOpeningTotal").GetDecimal());
                Assert.True(rdCard.GetProperty("isMatched").GetBoolean());

                Assert.Equal(2500m, rdCard.GetProperty("secondaryTotal").GetDecimal());
                Assert.Equal(2000m, rdCard.GetProperty("interestGlTotal").GetDecimal());
                Assert.Equal(500m, rdCard.GetProperty("interestDifference").GetDecimal());
                Assert.False(rdCard.GetProperty("isInterestMatched").GetBoolean());
            }

            // Part B: Shared Interest Payable Ledger (111 shared between FD and RD) -> no false mismatch alarm
            using (var dbShared = CreateDbContext(nameof(Summary_RdInterestGlReconciliation_DetectsDedicatedPayableMismatch_AndHonorsSharedFdPayableGuard) + "_Shared"))
            {
                SeedBaseEnvironment(dbShared);
                dbShared.FdSchemes.Add(new FdScheme
                {
                    FdSchemeID = 1,
                    SchemeCode = "401",
                    SchemeName = "मुदत ठेव",
                    DurationMonths = 12,
                    InterestRate = 9.0m,
                    InterestPayableLedgerID = 111
                });
                dbShared.RdSchemes.Add(new RdScheme
                {
                    RdSchemeID = 1,
                    SchemeCode = "501",
                    SchemeName = "रिकरींग ठेव 12 महिने",
                    DurationMonths = 12,
                    InterestRate = 8.0m,
                    RdLiabilityLedgerID = 49,
                    InterestPayableLedgerID = 111
                });
                dbShared.RdAccounts.Add(new RdAccount
                {
                    RdAccountID = 101,
                    BranchID = 1,
                    CustomerID = 10,
                    RdSchemeID = 1,
                    AccountNo = "00150100000018",
                    OpeningDate = new DateTime(2025, 6, 1),
                    MaturityDate = new DateTime(2026, 6, 1),
                    InstallmentAmount = 1000m,
                    DurationMonths = 12,
                    InterestRate = 8.0m,
                    MaturityAmount = 12500m,
                    TotalPaidInstallments = 10,
                    TotalDepositedAmount = 10000m,
                    IsLegacyAccount = true,
                    LegacyAccruedInt = 2500m,
                    Status = "Active"
                });
                dbShared.BranchLedgerOpeningBalances.AddRange(
                    new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 1, OpeningBalance = 25000m, OpeningBalanceType = "Dr" },
                    new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 49, OpeningBalance = 10000m, OpeningBalanceType = "Cr" },
                    new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 111, OpeningBalance = 15000m, OpeningBalanceType = "Cr" }
                );
                await dbShared.SaveChangesAsync();

                var ctrl = CreateObController(dbShared);
                var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
                var rdCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "rd");

                Assert.Equal(JsonValueKind.Null, rdCard.GetProperty("interestGlTotal").ValueKind);
                Assert.True(rdCard.GetProperty("isInterestMatched").GetBoolean());
                Assert.Contains("सामायिक", rdCard.GetProperty("secondaryLabel").GetString());
            }
        }

        [Fact]
        public async Task NonJvRdOpLegacyAccount_ClosedWithZeroedDeposit_And_PendingClosureVoucher_PreserveExactBalances()
        {
            using var db = CreateDbContext(nameof(NonJvRdOpLegacyAccount_ClosedWithZeroedDeposit_And_PendingClosureVoucher_PreserveExactBalances));
            SeedBaseEnvironment(db);

            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 1,
                SchemeCode = "501",
                SchemeName = "रिकरींग ठेव",
                DurationMonths = 24,
                InterestRate = 8.5m,
                RdLiabilityLedgerID = 49,
                InterestPayableLedgerID = 111
            });

            // Account 201: Legacy RD WITHOUT JV-RD-OP-* voucher!
            // Had ₹12,000 on 31/03/2026, collected ₹2,000 approved installment on 10/05/2026 (reaching ₹14,000),
            // and was prematurely closed on 20/07/2026 with TotalDepositedAmount zeroed to 0 (FinalPayout ₹13,800 + Penalty ₹200 = ₹14,000).
            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 201,
                BranchID = 1,
                CustomerID = 10,
                RdSchemeID = 1,
                AccountNo = "00150100002016",
                LegacyAccountNumber = "RD-201",
                OpeningDate = new DateTime(2025, 3, 1),
                MaturityDate = new DateTime(2027, 3, 1),
                InstallmentAmount = 1000m,
                DurationMonths = 24,
                InterestRate = 8.5m,
                MaturityAmount = 26000m,
                TotalPaidInstallments = 0,
                TotalDepositedAmount = 0m, // Zeroed after closure!
                IsLegacyAccount = true,
                LegacyAccruedInt = 0m,
                Status = "Closed",
                ClosureDate = new DateTime(2026, 7, 20)
            });

            // Account 202: Legacy RD closed on 15/06/2026, BUT closure voucher is STILL PENDING!
            // As of 30/06/2026, GL still holds its ₹8,000 principal, so As-Of RD snapshot MUST keep it live!
            db.RdAccounts.Add(new RdAccount
            {
                RdAccountID = 202,
                BranchID = 1,
                CustomerID = 10,
                RdSchemeID = 1,
                AccountNo = "00150100002024",
                LegacyAccountNumber = "RD-202",
                OpeningDate = new DateTime(2025, 8, 1),
                MaturityDate = new DateTime(2027, 8, 1),
                InstallmentAmount = 1000m,
                DurationMonths = 24,
                InterestRate = 8.5m,
                MaturityAmount = 26000m,
                TotalPaidInstallments = 8,
                TotalDepositedAmount = 8000m,
                IsLegacyAccount = true,
                LegacyAccruedInt = 0m,
                Status = "Closed",
                ClosureDate = new DateTime(2026, 6, 15)
            });

            db.Vouchers.AddRange(
                new Voucher { VoucherID = 1, BranchID = 1, VoucherNo = "REC-RD-COLL-201", VoucherDate = new DateTime(2026, 5, 10), VoucherType = "Receipt", Status = "Approved", TotalAmount = 2000m },
                new Voucher { VoucherID = 2, BranchID = 1, VoucherNo = "JV-RD-PRECLOSE-201", VoucherDate = new DateTime(2026, 7, 20), VoucherType = "Payment", Status = "Approved", TotalAmount = 14000m },
                new Voucher { VoucherID = 3, BranchID = 1, VoucherNo = "JV-RD-CLOSE-202", VoucherDate = new DateTime(2026, 6, 15), VoucherType = "Payment", Status = "Pending", TotalAmount = 8000m }
            );

            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherDetailID = 1, VoucherID = 1, LedgerID = 1, DrCr = "Dr", Amount = 2000m },
                new VoucherDetail { VoucherDetailID = 2, VoucherID = 1, LedgerID = 49, DrCr = "Cr", Amount = 2000m },
                new VoucherDetail { VoucherDetailID = 3, VoucherID = 2, LedgerID = 49, DrCr = "Dr", Amount = 14000m },
                new VoucherDetail { VoucherDetailID = 4, VoucherID = 2, LedgerID = 1, DrCr = "Cr", Amount = 14000m },
                new VoucherDetail { VoucherDetailID = 5, VoucherID = 3, LedgerID = 49, DrCr = "Dr", Amount = 8000m },
                new VoucherDetail { VoucherDetailID = 6, VoucherID = 3, LedgerID = 1, DrCr = "Cr", Amount = 8000m }
            );

            db.RdTransactions.AddRange(
                new RdTransaction { RdTransactionID = 1, BranchID = 1, RdAccountID = 201, VoucherID = 1, TransactionDate = new DateTime(2026, 5, 10), TransactionType = "Installment", DebitCredit = "Cr", PrincipalAmount = 2000m },
                new RdTransaction { RdTransactionID = 2, BranchID = 1, RdAccountID = 201, VoucherID = 2, TransactionDate = new DateTime(2026, 7, 20), TransactionType = "Premature_Close", DebitCredit = "Dr", PrincipalAmount = 13800m, PenaltyAmount = 200m },
                new RdTransaction { RdTransactionID = 3, BranchID = 1, RdAccountID = 202, VoucherID = 3, TransactionDate = new DateTime(2026, 6, 15), TransactionType = "Payout", DebitCredit = "Dr", PrincipalAmount = 8000m }
            );

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 1, OpeningBalance = 20000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 49, OpeningBalance = 20000m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);

            // 1. Initial 31/03/2026 RD OB Report:
            // Account 201 recovers (13,800 + 200) - 2,000 = 12,000 with exitDate = "2026-07-20";
            // Account 202 has 8,000 -> Total = 20,000 == RD GL 20,000!
            var initRd = ParseJson(await ctrl.GetModuleReport("rd", branchId: 1, financialYearId: 1));
            Assert.Equal(20000m, initRd.GetProperty("totals").GetProperty("depositAmount").GetDecimal());
            Assert.Equal(20000m, initRd.GetProperty("totals").GetProperty("rdLiabilityGl").GetDecimal());
            Assert.Equal(0m, initRd.GetProperty("totals").GetProperty("rdLiabilityDiff").GetDecimal());

            var rowsInit = initRd.GetProperty("rows").EnumerateArray().ToList();
            var row201 = rowsInit.Single(r => r.GetProperty("id").GetInt32() == 201);
            Assert.Equal(12000m, row201.GetProperty("depositAmount").GetDecimal());
            Assert.Equal(12, row201.GetProperty("paidInstallments").GetInt32());
            Assert.Equal("2026-07-20", row201.GetProperty("exitDate").GetString());

            // 2. Custom Mid-Year As-Of 30/06/2026:
            // Account 201 has 14,000 (not closed until 20/07/2026);
            // Account 202 is STILL LIVE (8,000) because its 15/06/2026 closure voucher is Pending!
            // Total = 14,000 + 8,000 = 22,000 == As-Of RD GL (20,000 + 2,000 approved) = 22,000!
            var asOfJun = ParseJson(await ctrl.GetModuleReport("rd", branchId: 1, financialYearId: 1, asOfDate: new DateTime(2026, 6, 30)));
            Assert.Equal(22000m, asOfJun.GetProperty("totals").GetProperty("depositAmount").GetDecimal());
            Assert.Equal(22000m, asOfJun.GetProperty("totals").GetProperty("rdLiabilityGl").GetDecimal());
            Assert.Equal(0m, asOfJun.GetProperty("totals").GetProperty("rdLiabilityDiff").GetDecimal());
        }

        [Fact]
        public async Task FallbackRdLedgerResolution_ExcludesPayableExpenseAndLoanLedgers_AndSupportsSchemeGl()
        {
            using var db = CreateDbContext(nameof(FallbackRdLedgerResolution_ExcludesPayableExpenseAndLoanLedgers_AndSupportsSchemeGl));
            SeedBaseEnvironment(db);

            // Scheme 1 has RdLiabilityLedgerID = null (triggers fallback!), Scheme 2 maps explicitly to Ledger 64 (लक्षाधीश ठेव)
            db.RdSchemes.AddRange(
                new RdScheme { RdSchemeID = 1, SchemeCode = "501", SchemeName = "रिकरींग ठेव 12 महिने", DurationMonths = 12, InterestRate = 8m, RdLiabilityLedgerID = null, InterestPayableLedgerID = null },
                new RdScheme { RdSchemeID = 2, SchemeCode = "504", SchemeName = "लक्षाधीश रिकरींग ठेव", DurationMonths = 60, InterestRate = 9m, RdLiabilityLedgerID = 64, InterestPayableLedgerID = 111 }
            );

            db.RdAccounts.AddRange(
                new RdAccount { RdAccountID = 1, BranchID = 1, CustomerID = 10, RdSchemeID = 1, AccountNo = "00150100000018", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2026, 4, 1), InstallmentAmount = 1000m, DurationMonths = 12, TotalPaidInstallments = 10, TotalDepositedAmount = 10000m, IsLegacyAccount = true, LegacyAccruedInt = 0m, Status = "Active" },
                new RdAccount { RdAccountID = 2, BranchID = 1, CustomerID = 10, RdSchemeID = 2, AccountNo = "00150400000023", OpeningDate = new DateTime(2025, 4, 1), MaturityDate = new DateTime(2030, 4, 1), InstallmentAmount = 2000m, DurationMonths = 60, TotalPaidInstallments = 12, TotalDepositedAmount = 24000m, IsLegacyAccount = true, LegacyAccruedInt = 1800m, Status = "Active" }
            );

            // Seed GL balances including Payable (111 = 1,800 Cr) and RD Loan (234 = 45,000 Dr) — neither must pollute RD Liability GL!
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 49, OpeningBalance = 10000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 64, OpeningBalance = 24000m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 111, OpeningBalance = 1800m, OpeningBalanceType = "Cr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 234, OpeningBalance = 45000m, OpeningBalanceType = "Dr" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateObController(db);

            // Overall Summary & RD Module: RD Principal GL = 10,000 + 24,000 = 34,000 (excludes 1,800 Payable & 45,000 Loan!)
            var sumJson = ParseJson(await ctrl.GetSummary(branchId: 1, financialYearId: 1));
            var rdCard = sumJson.GetProperty("modules").EnumerateArray().Single(m => m.GetProperty("moduleKey").GetString() == "rd");
            Assert.Equal(34000m, rdCard.GetProperty("principalTotal").GetDecimal());
            Assert.Equal(34000m, rdCard.GetProperty("glOpeningTotal").GetDecimal());
            Assert.Equal(0m, rdCard.GetProperty("difference").GetDecimal());
            Assert.Equal(1800m, rdCard.GetProperty("interestGlTotal").GetDecimal());
            Assert.Equal(0m, rdCard.GetProperty("interestDifference").GetDecimal());

            // Scheme 2 (लक्षाधीश ठेव) exclusive scheme GL + scheme Payable GL reconciliation
            var sch2Json = ParseJson(await ctrl.GetModuleReport("rd", branchId: 1, financialYearId: 1, schemeId: 2));
            var t2 = sch2Json.GetProperty("totals");
            Assert.Equal(24000m, t2.GetProperty("schemeRdGl").GetDecimal());
            Assert.Equal(0m, t2.GetProperty("schemeRdDiff").GetDecimal());
            Assert.True(t2.GetProperty("isSchemeGlExclusive").GetBoolean());
            Assert.Equal(1800m, t2.GetProperty("schemeRdPayableGl").GetDecimal());
            Assert.Equal(0m, t2.GetProperty("schemeRdPayableDiff").GetDecimal());
        }
    }
}
