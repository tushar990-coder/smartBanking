using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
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
    public class FdRenewalDaysAndInterestAuditTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"BhisiFdRenewalAudit_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static DefaultHttpContext CreateHttpContext(string businessDate = "2026-06-15")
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
            var httpCtx = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpCtx.Request.Headers["X-Business-Date"] = businessDate;
            return httpCtx;
        }

        private static FdAccountsController CreateFdController(AppDbContext db, string businessDate = "2026-06-15")
        {
            var ctrl = new FdAccountsController(db);
            ctrl.ControllerContext = new ControllerContext { HttpContext = CreateHttpContext(businessDate) };
            return ctrl;
        }

        private static FdMisPayoutController CreateMisController(AppDbContext db, string businessDate = "2026-06-15")
        {
            var ctrl = new FdMisPayoutController(db);
            ctrl.ControllerContext = new ControllerContext { HttpContext = CreateHttpContext(businessDate) };
            return ctrl;
        }

        private static async Task SeedBaseAsync(AppDbContext db)
        {
            db.SansthaDetails.Add(new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "शामराव पाटील यड्रावकर पतसंस्था",
                FdRenewalReceiptPolicy = "RETAIN_ORIGINAL"
            });

            db.FinancialYears.AddRange(
                new FinancialYear
                {
                    FinancialYearID = 1,
                    YearCode = "2025-2026",
                    StartDate = new DateTime(2025, 4, 1),
                    EndDate = new DateTime(2026, 3, 31),
                    IsActive = false,
                    IsClosed = false
                },
                new FinancialYear
                {
                    FinancialYearID = 2,
                    YearCode = "2026-2027",
                    StartDate = new DateTime(2026, 4, 1),
                    EndDate = new DateTime(2027, 3, 31),
                    IsActive = true,
                    IsClosed = false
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

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "ठेवी देयता", NatureOfGroup = "Liabilities", IsActive = true },
                new AccountGroup { GroupID = 2, GroupName = "रोख व बँक", NatureOfGroup = "Assets", IsActive = true },
                new AccountGroup { GroupID = 3, GroupName = "व्याज खर्च", NatureOfGroup = "Expenses", IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 51, GroupID = 2, LedgerCode = "CASH-51", LedgerName = "हातातील रोख", AccountType = "Cash", IsActive = true },
                new Ledger { LedgerID = 101, GroupID = 1, LedgerCode = "SB-101", LedgerName = "बचत ठेव देयता", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 401, GroupID = 1, LedgerCode = "FD-401", LedgerName = "मुदत ठेव देयता", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 402, GroupID = 1, LedgerCode = "FD-PAY-402", LedgerName = "देणे मुदत ठेव व्याज", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 403, GroupID = 3, LedgerCode = "FD-EXP-403", LedgerName = "मुदत ठेव व्याज खर्च", AccountType = "Expense", IsActive = true }
            );

            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF000101",
                FirstName = "पुष्पा",
                LastName = "कुलकर्णी",
                Status = "Active"
            });

            db.FdSchemes.AddRange(
                new FdScheme
                {
                    FdSchemeID = 10,
                    SchemeCode = "405",
                    SchemeName = "दामदुप्पट ठेव योजना",
                    InterestType = "Cumulative",
                    InterestRate = 9.0m,
                    DurationType = "Months",
                    DurationMonths = 12,
                    FdLiabilityLedgerID = 401,
                    InterestPayableLedgerID = 402,
                    InterestExpenseLedgerID = 403,
                    IsActive = true
                },
                new FdScheme
                {
                    FdSchemeID = 11,
                    SchemeCode = "401",
                    SchemeName = "साधी मुदत ठेव योजना",
                    InterestType = "Simple",
                    InterestRate = 8.5m,
                    DurationType = "Days",
                    DurationMonths = 365,
                    FdLiabilityLedgerID = 401,
                    InterestPayableLedgerID = 402,
                    InterestExpenseLedgerID = 403,
                    IsActive = true
                },
                new FdScheme
                {
                    FdSchemeID = 12,
                    SchemeCode = "406",
                    SchemeName = "मासिक ठेव व्याज योजना",
                    InterestType = "MIS",
                    InterestRate = 8.5m,
                    DurationType = "Months",
                    DurationMonths = 60,
                    FdLiabilityLedgerID = 401,
                    InterestPayableLedgerID = 402,
                    InterestExpenseLedgerID = 403,
                    IsActive = true
                }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task MisPreview_RetroactiveRenewalSameChain_MarksAlreadyPaidMonthAsPaid()
        {
            using var db = CreateContext();
            await SeedBaseAsync(db);

            // Cycle 0 matured on 03/01/2026; MIS payout for 04/2026 was already posted on Cycle 0 before retroactive renewal
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 100,
                BranchID = 1,
                CustomerID = 1,
                FdSchemeID = 12,
                AccountNo = "001-406-0000163-4",
                LegacyAccountNumber = "14",
                DepositAmount = 200000m,
                InterestRate = 8.5m,
                OpeningDate = new DateTime(2021, 1, 2),
                MaturityDate = new DateTime(2026, 1, 3),
                MaturityAmount = 200000m,
                DurationType = "Months",
                DurationValue = 60,
                Status = "Renewed",
                RootFdAccountID = 100,
                RenewalCycleNo = 0
            });

            // Cycle 1 retroactively renewed from MaturityDate (03/01/2026) with RETAIN_ORIGINAL receipt number
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 101,
                BranchID = 1,
                CustomerID = 1,
                FdSchemeID = 12,
                AccountNo = "001-406-0000163-4",
                LegacyAccountNumber = "14",
                DepositAmount = 200000m,
                InterestRate = 9.0m,
                OpeningDate = new DateTime(2026, 1, 3),
                MaturityDate = new DateTime(2031, 1, 3),
                MaturityAmount = 200000m,
                DurationType = "Months",
                DurationValue = 60,
                Status = "Active",
                ParentFdAccountID = 100,
                RootFdAccountID = 100,
                RenewalCycleNo = 1
            });

            // Already paid for April 2026 on Cycle 0
            db.FdMisPayouts.Add(new FdMisPayout
            {
                PayoutID = 1,
                BranchID = 1,
                FdAccountID = 100,
                PayoutYear = 2026,
                PayoutMonth = 4,
                PayoutDate = new DateTime(2026, 5, 4),
                GrossInterest = 1417m,
                NetDisbursedAmount = 1417m,
                DisbursementMode = "Cash",
                Status = "Success"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateMisController(db, "2026-06-15");
            var res = await ctrl.Preview(new FdMisPreviewRequestDto
            {
                BranchID = 1,
                FdSchemeID = 12,
                PayoutYear = 2026,
                PayoutMonth = 4,
                PayoutDate = new DateTime(2026, 6, 15)
            });

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = JsonSerializer.Serialize(ok.Value);
            using var doc = JsonDocument.Parse(json);
            var items = doc.RootElement.GetProperty("Items");
            Assert.Equal(1, items.GetArrayLength());
            Assert.Equal(101, items[0].GetProperty("FdAccountID").GetInt32());
            Assert.True(items[0].GetProperty("IsAlreadyPaid").GetBoolean());
        }

        [Fact]
        public async Task Renew_CumulativeSimpleAndMis_ComputesExactDaysAndCeilMaturityAmount()
        {
            using var db = CreateContext();
            await SeedBaseAsync(db);

            // Seed 3 matured accounts: Cumulative (10), Simple (11), MIS (12)
            db.FdAccounts.AddRange(
                new FdAccount
                {
                    FdAccountID = 201,
                    BranchID = 1,
                    CustomerID = 1,
                    FdSchemeID = 10,
                    AccountNo = "001-405-0000201-1",
                    LegacyAccountNumber = "201",
                    DepositAmount = 100000m,
                    InterestRate = 9.0m,
                    OpeningDate = new DateTime(2025, 1, 1),
                    MaturityDate = new DateTime(2026, 1, 1),
                    MaturityAmount = 109309m,
                    DurationType = "Months",
                    DurationValue = 12,
                    Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 202,
                    BranchID = 1,
                    CustomerID = 1,
                    FdSchemeID = 11,
                    AccountNo = "001-401-0000202-2",
                    LegacyAccountNumber = "202",
                    DepositAmount = 100001m,
                    InterestRate = 8.5m,
                    OpeningDate = new DateTime(2025, 1, 1),
                    MaturityDate = new DateTime(2026, 1, 1),
                    MaturityAmount = 108502m,
                    DurationType = "Days",
                    DurationValue = 365,
                    Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 203,
                    BranchID = 1,
                    CustomerID = 1,
                    FdSchemeID = 12,
                    AccountNo = "001-406-0000203-3",
                    LegacyAccountNumber = "203",
                    DepositAmount = 200000m,
                    InterestRate = 8.5m,
                    OpeningDate = new DateTime(2021, 1, 1),
                    MaturityDate = new DateTime(2026, 1, 1),
                    MaturityAmount = 200000m,
                    DurationType = "Months",
                    DurationValue = 60,
                    Status = "Active"
                }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateFdController(db, "2026-04-10");

            // 1. Cumulative renew with RETAIN_ORIGINAL (100,000 @ 9% quarterly for 12m => 109,308.33 -> Ceiling 109,309)
            var r1 = await ctrl.Renew(201, new FdRenewalRequest
            {
                TargetSchemeID = 10,
                RenewalType = "PrincipalOnly",
                ClosureDate = new DateTime(2026, 4, 10),
                PaymentMode = "Cash",
                DurationType = "Months",
                DurationValue = 12,
                RenewalEffectiveFrom = "MaturityDate",
                ReceiptNoMode = "RETAIN_ORIGINAL",
                CustomAccruedInterest = 9309m,
                IsManualAmountOverride = true,
                ManualOverrideReason = "test"
            });
            Assert.IsType<OkObjectResult>(r1);
            var newCum = await db.FdAccounts.FirstAsync(a => a.ParentFdAccountID == 201);
            Assert.Equal("201", newCum.LegacyAccountNumber);
            Assert.Equal(new DateTime(2026, 1, 1), newCum.OpeningDate.Date);
            Assert.Equal(new DateTime(2027, 1, 1), newCum.MaturityDate.Date);
            Assert.Equal(109309m, newCum.MaturityAmount); // Ceiling of 109308.3318...

            // 2. Simple renew with RETAIN_ORIGINAL (100,001 @ 8.5% for 365 days => 108,501.085 -> Ceiling 108,502)
            var r2 = await ctrl.Renew(202, new FdRenewalRequest
            {
                TargetSchemeID = 11,
                RenewalType = "PrincipalOnly",
                ClosureDate = new DateTime(2026, 4, 10),
                PaymentMode = "Cash",
                DurationType = "Days",
                DurationValue = 365,
                RenewalEffectiveFrom = "MaturityDate",
                ReceiptNoMode = "RETAIN_ORIGINAL",
                CustomAccruedInterest = 8501m,
                IsManualAmountOverride = true,
                ManualOverrideReason = "test"
            });
            Assert.IsType<OkObjectResult>(r2);
            var newSimple = await db.FdAccounts.FirstAsync(a => a.ParentFdAccountID == 202);
            Assert.Equal("202", newSimple.LegacyAccountNumber);
            Assert.Equal(108502m, newSimple.MaturityAmount); // Ceiling of 108501.085

            // 3. MIS renew with RETAIN_ORIGINAL -> MaturityAmount == Principal
            var r3 = await ctrl.Renew(203, new FdRenewalRequest
            {
                TargetSchemeID = 12,
                RenewalType = "PrincipalOnly",
                ClosureDate = new DateTime(2026, 4, 10),
                PaymentMode = "Cash",
                DurationType = "Months",
                DurationValue = 60,
                RenewalEffectiveFrom = "MaturityDate",
                ReceiptNoMode = "RETAIN_ORIGINAL",
                CustomAccruedInterest = 0m,
                IsManualAmountOverride = true,
                ManualOverrideReason = "test"
            });
            Assert.IsType<OkObjectResult>(r3);
            var newMis = await db.FdAccounts.FirstAsync(a => a.ParentFdAccountID == 203);
            Assert.Equal("203", newMis.LegacyAccountNumber);
            Assert.Equal(200000m, newMis.MaturityAmount);
        }

        [Fact]
        public async Task AccrueInterest_ExcludesMisAndAvoidsRetroactiveOverlapDay()
        {
            using var db = CreateContext();
            await SeedBaseAsync(db);

            // Parent Simple FD matured on 01/01/2026
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 300,
                BranchID = 1,
                CustomerID = 1,
                FdSchemeID = 11,
                AccountNo = "001-401-0000300-1",
                DepositAmount = 100000m,
                InterestRate = 8.5m,
                OpeningDate = new DateTime(2025, 1, 1),
                MaturityDate = new DateTime(2026, 1, 1),
                MaturityAmount = 108500m,
                DurationType = "Days",
                DurationValue = 365,
                Status = "Renewed",
                RootFdAccountID = 300,
                RenewalCycleNo = 0
            });

            // Retroactively renewed Simple FD starting on Parent MaturityDate (01/01/2026)
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 301,
                BranchID = 1,
                CustomerID = 1,
                FdSchemeID = 11,
                AccountNo = "001-401-0000300-1",
                DepositAmount = 100000m,
                InterestRate = 8.5m,
                OpeningDate = new DateTime(2026, 1, 1),
                MaturityDate = new DateTime(2027, 1, 1),
                MaturityAmount = 108500m,
                DurationType = "Days",
                DurationValue = 365,
                Status = "Active",
                ParentFdAccountID = 300,
                RootFdAccountID = 300,
                RenewalCycleNo = 1
            });

            // Active MIS FD that MUST be excluded from AccrueInterest
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 302,
                BranchID = 1,
                CustomerID = 1,
                FdSchemeID = 12,
                AccountNo = "001-406-0000302-1",
                DepositAmount = 200000m,
                InterestRate = 8.5m,
                OpeningDate = new DateTime(2026, 1, 1),
                MaturityDate = new DateTime(2031, 1, 1),
                MaturityAmount = 200000m,
                DurationType = "Months",
                DurationValue = 60,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateFdController(db, "2026-03-31");
            var accrualDate = new DateTime(2026, 3, 31);
            var res = await ctrl.AccrueInterest(1, accrualDate, "Provision");
            Assert.IsType<OkObjectResult>(res);

            var accruals = await db.FdInterestAccruals.ToListAsync();
            // MIS account 302 must NOT be accrued
            Assert.DoesNotContain(accruals, a => a.FdAccountID == 302);
            // Retroactive renewed account 301 must have 89 days (Jan 1 to Mar 31 exclusive of overlap day Jan 1), NOT 90
            var acc301 = Assert.Single(accruals, a => a.FdAccountID == 301);
            Assert.Equal(89, acc301.CalculatedDays);
        }

        [Fact]
        public async Task PrematurePreview_RetroactiveMisRenewal_IncludesEarlierCyclePostOpeningMisPayouts()
        {
            using var db = CreateContext();
            await SeedBaseAsync(db);

            // Cycle 0 matured on 03/01/2026
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 400,
                BranchID = 1,
                CustomerID = 1,
                FdSchemeID = 12,
                AccountNo = "001-406-0000400-1",
                DepositAmount = 200000m,
                InterestRate = 8.5m,
                OpeningDate = new DateTime(2021, 1, 2),
                MaturityDate = new DateTime(2026, 1, 3),
                MaturityAmount = 200000m,
                DurationType = "Months",
                DurationValue = 60,
                Status = "Renewed",
                RootFdAccountID = 400,
                RenewalCycleNo = 0
            });

            // Cycle 1 retroactively renewed from 03/01/2026
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 401,
                BranchID = 1,
                CustomerID = 1,
                FdSchemeID = 12,
                AccountNo = "001-406-0000400-1",
                DepositAmount = 200000m,
                InterestRate = 9.0m,
                OpeningDate = new DateTime(2026, 1, 3),
                MaturityDate = new DateTime(2031, 1, 3),
                MaturityAmount = 200000m,
                DurationType = "Months",
                DurationValue = 60,
                Status = "Active",
                ParentFdAccountID = 400,
                RootFdAccountID = 400,
                RenewalCycleNo = 1
            });

            // MIS payout made on Cycle 0 AFTER 03/01/2026 (post-maturity before retroactive renewal)
            db.FdMisPayouts.Add(new FdMisPayout
            {
                PayoutID = 10,
                BranchID = 1,
                FdAccountID = 400,
                PayoutYear = 2026,
                PayoutMonth = 3,
                PayoutDate = new DateTime(2026, 4, 4),
                GrossInterest = 1400m,
                NetDisbursedAmount = 1400m,
                DisbursementMode = "Cash",
                Status = "Success"
            });

            // MIS payout made on Cycle 1
            db.FdMisPayouts.Add(new FdMisPayout
            {
                PayoutID = 11,
                BranchID = 1,
                FdAccountID = 401,
                PayoutYear = 2026,
                PayoutMonth = 4,
                PayoutDate = new DateTime(2026, 5, 4),
                GrossInterest = 1500m,
                NetDisbursedAmount = 1500m,
                DisbursementMode = "Cash",
                Status = "Success"
            });

            await db.SaveChangesAsync();

            var ctrl = CreateFdController(db, "2026-06-15");
            var res = await ctrl.GetPrematurePreview(401, new DateTime(2026, 6, 15));
            var ok = Assert.IsType<OkObjectResult>(res);
            var json = JsonSerializer.Serialize(ok.Value);
            using var doc = JsonDocument.Parse(json);
            // Total MIS paid across chain since Cycle 1 OpeningDate = 1400 + 1500 = 2900
            decimal alreadyPaid = doc.RootElement.GetProperty("alreadyAccruedInterest").GetDecimal();
            Assert.Equal(2900m, alreadyPaid);
        }
    }
}
