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
    public class RevolvingLoanLimitTests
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

        private static ControllerContext CreateControllerContext(int userId = 1, string role = "Admin", int branchId = 1, bool isHo = true)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("UserID", userId.ToString()),
                new Claim(ClaimTypes.Name, $"user{userId}"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHo ? "true" : "false")
            };
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static JsonElement ParseActionResult<T>(ActionResult<T> actionResult)
        {
            object? val = actionResult.Value;
            if (val == null)
            {
                var objRes = Assert.IsAssignableFrom<ObjectResult>(actionResult.Result);
                val = objRes.Value;
            }
            var json = JsonSerializer.Serialize(val, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedEnvironment(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 2,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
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
                new AccountGroup { GroupID = 1, GroupCode = "A1", GroupName = "तारणी कर्जे", NatureOfGroup = "Assets", DisplayOrder = 1 },
                new AccountGroup { GroupID = 2, GroupCode = "I1", GroupName = "कर्ज व्याज", NatureOfGroup = "Income", DisplayOrder = 2 },
                new AccountGroup { GroupID = 3, GroupCode = "A2", GroupName = "येणे कर्ज व्याज", NatureOfGroup = "Assets", DisplayOrder = 3 },
                new AccountGroup { GroupID = 4, GroupCode = "C1", GroupName = "रोख शिल्लक", NatureOfGroup = "Assets", DisplayOrder = 4 },
                new AccountGroup { GroupID = 5, GroupCode = "L1", GroupName = "भाग भांडवल", NatureOfGroup = "Liabilities", DisplayOrder = 5 }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 158, LedgerName = "हाता. रोख शिल्लक मेन शाखा", GroupID = 4, AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 202, LedgerName = "मुदत ठेव तारण कर्ज", GroupID = 1, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 302, LedgerName = "मुदत ठेव कर्ज व्याज", GroupID = 2, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 402, LedgerName = "येणे मुदत ठेव कर्ज व्याज", GroupID = 3, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 501, LedgerName = "सभासद भाग भांडवल", GroupID = 5, AccountType = "Share Capital", IsActive = true }
            );

            // Scheme 1: Standard Term Loan (IsRevolvingLimit = false)
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "201",
                LoanType = "साधे मुदत कर्ज",
                InterestRate = 11m,
                DurationMonths = 36,
                InstallmentCount = 3,
                InstallmentType = "वार्षिक",
                InterestCalculationMethod = "Daily Reducing (दैनिक घटती पद्धत)",
                LoanLedgerID = 202,
                InterestLedgerID = 302,
                ReceivableInterestLedgerID = 402,
                IsRevolvingLimit = false,
                IsActive = true
            });

            // Scheme 2: Revolving FD Collateral Loan (IsRevolvingLimit = true)
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 2,
                LoanCode = "202",
                LoanType = "मुदत ठेव तारण",
                InterestRate = 11m,
                DurationMonths = 36,
                InstallmentCount = 3,
                InstallmentType = "वार्षिक",
                InterestCalculationMethod = "Daily Reducing (दैनिक घटती पद्धत)",
                LoanLedgerID = 202,
                InterestLedgerID = 302,
                ReceivableInterestLedgerID = 402,
                IsRevolvingLimit = true,
                IsActive = true
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 463, BranchID = 1, CIFNo = "CIF000463", FirstName = "शबाना", MiddleName = "शब्बीर", LastName = "महाबरी", Status = "Active" },
                new Customer { CustomerID = 464, BranchID = 1, CIFNo = "CIF000464", FirstName = "अजय", LastName = "कुलकर्णी", Status = "Active" }
            );
        }

        [Fact]
        public async Task RevolvingScheme_AllowsRedrawUpToSanctionedMinusCurrentPrincipal_UpdatesScheduleCleanly_AndReversesAccurately()
        {
            using var db = CreateDbContext(nameof(RevolvingScheme_AllowsRedrawUpToSanctionedMinusCurrentPrincipal_UpdatesScheduleCleanly_AndReversesAccurately));
            SeedEnvironment(db);

            // Exact Kavathesar scenario: Sanctioned = ₹1,00,000, OB Disbursed = ₹1,00,000, Current 31/03 Principal = ₹83,152
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 10,
                BranchID = 1,
                CustomerID = 463,
                LoanRateID = 2, // Revolving = true
                LoanAccountNo = "00120200000103",
                LegacyAccountNumber = "1400",
                OpeningDate = new DateTime(2025, 4, 2),
                LoanDisbursementDate = new DateTime(2025, 4, 2),
                MaturityDate = new DateTime(2028, 4, 2),
                SanctionedAmount = 100000m,
                PrincipalBalance = 83152m,
                PurePrincipalBalance = 83152m,
                OpeningPrincipalBalance = 83152m,
                OpeningPurePrincipalBalance = 83152m,
                InterestRate = 11m,
                DurationMonths = 36,
                NoOfInstallments = 3,
                InstallmentFrequency = "वार्षिक",
                IsOpeningBalance = true,
                InitialNpaClassification = "Standard",
                Status = "Active"
            });
            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 1,
                LoanAccountID = 10,
                BranchID = 1,
                DisbursementDate = new DateTime(2025, 4, 2),
                SanctionedAmount = 100000m,
                DisbursementAmount = 100000m,
                NetAmountPaid = 100000m,
                PaymentMode = "Opening Balance",
                Remarks = "Opening Balance"
            });
            // Pre-existing Paid installment #1 to verify schedule regeneration produces zero duplicates
            db.LoanInstallmentSchedules.Add(new LoanInstallmentSchedule
            {
                LoanAccountID = 10,
                InstallmentNo = 1,
                DueDate = new DateTime(2026, 4, 2),
                PrincipalAmount = 16848m,
                InterestAmount = 11000m,
                TotalAmount = 27848m,
                Status = "Paid",
                PaidDate = new DateTime(2026, 3, 25)
            });

            // Non-Revolving Term Loan with identical balances -> MUST NOT appear in pending-tranches
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 11,
                BranchID = 1,
                CustomerID = 464,
                LoanRateID = 1, // Revolving = false
                LoanAccountNo = "00120100000111",
                LegacyAccountNumber = "1401",
                OpeningDate = new DateTime(2025, 4, 2),
                LoanDisbursementDate = new DateTime(2025, 4, 2),
                MaturityDate = new DateTime(2028, 4, 2),
                SanctionedAmount = 100000m,
                PrincipalBalance = 83152m,
                PurePrincipalBalance = 83152m,
                OpeningPrincipalBalance = 83152m,
                OpeningPurePrincipalBalance = 83152m,
                InterestRate = 11m,
                DurationMonths = 36,
                NoOfInstallments = 3,
                IsOpeningBalance = true,
                Status = "Active"
            });
            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 2,
                LoanAccountID = 11,
                BranchID = 1,
                DisbursementDate = new DateTime(2025, 4, 2),
                SanctionedAmount = 100000m,
                DisbursementAmount = 100000m,
                NetAmountPaid = 100000m,
                PaymentMode = "Opening Balance",
                Remarks = "Opening Balance"
            });

            await db.SaveChangesAsync();

            var loanCtrl = new LoanAccountsController(db) { ControllerContext = CreateControllerContext() };
            var disbCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateControllerContext() };

            // 1. pending-tranches returns ONLY Account #10 (Revolving) with ₹16,848 available limit
            var pendingJson = ParseActionResult(await loanCtrl.GetPendingTrancheAccounts(branchId: 1));
            Assert.Equal(1, pendingJson.GetArrayLength());
            var revItem = pendingJson[0];
            Assert.Equal(10, revItem.GetProperty("loanAccountID").GetInt32());
            Assert.True(revItem.GetProperty("isRevolvingLimit").GetBoolean());
            Assert.Equal(83152m, revItem.GetProperty("alreadyDisbursedAmount").GetDecimal());
            Assert.Equal(16848m, revItem.GetProperty("pendingSanctionedAmount").GetDecimal());

            // 2. Non-revolving Account #11 blocks re-draw
            var termFail = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                LoanAccountID = 11,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 5, 2),
                SanctionedAmount = 100000m,
                DisbursementAmount = 10000m,
                NetAmountPaid = 10000m,
                PaymentMode = "Cash"
            });
            Assert.IsType<BadRequestObjectResult>(termFail.Result);

            // 3. Revolving Account #10 blocks over-limit (₹20,000 > ₹16,848)
            var overLimitRes = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                LoanAccountID = 10,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 5, 2),
                SanctionedAmount = 100000m,
                DisbursementAmount = 20000m,
                NetAmountPaid = 20000m,
                PaymentMode = "Cash"
            });
            Assert.IsType<BadRequestObjectResult>(overLimitRes.Result);

            // 4. Valid Revolving Top-up of ₹16,848 succeeds cleanly
            var okTopUpRes = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                LoanAccountID = 10,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 5, 2),
                SanctionedAmount = 100000m,
                DisbursementAmount = 16848m,
                NetAmountPaid = 16848m,
                PaymentMode = "Cash",
                Remarks = "मुदत ठेव तारण पुन्हा उचल"
            });
            var topUpJson = ParseActionResult(okTopUpRes);
            Assert.True(topUpJson.GetProperty("voucherId").GetInt32() > 0);
            int createdDisbId = (await db.LoanDisbursements.AsNoTracking().OrderByDescending(d => d.LoanDisbursementID).FirstAsync(d => d.LoanAccountID == 10)).LoanDisbursementID;

            var accAfterTopUp = await db.LoanAccounts.AsNoTracking().FirstAsync(a => a.LoanAccountID == 10);
            Assert.Equal(100000m, accAfterTopUp.PrincipalBalance);
            Assert.Equal(83152m, accAfterTopUp.OpeningPrincipalBalance); // 31/03 OB immutable!

            // Verify zero duplicate InstallmentNo rows in schedule
            var schedulesAfterTopUp = await db.LoanInstallmentSchedules
                .AsNoTracking()
                .Where(s => s.LoanAccountID == 10)
                .OrderBy(s => s.InstallmentNo)
                .ToListAsync();
            Assert.NotEmpty(schedulesAfterTopUp);
            Assert.Equal(schedulesAfterTopUp.Count, schedulesAfterTopUp.Select(s => s.InstallmentNo).Distinct().Count());

            // Now PrincipalBalance == SanctionedAmount (₹1,00,000), so pending-tranches is 0
            var afterFullJson = ParseActionResult(await loanCtrl.GetPendingTrancheAccounts(branchId: 1));
            Assert.Equal(0, afterFullJson.GetArrayLength());

            // 5. Reversing/Deleting the top-up restores PrincipalBalance back to ₹83,152 with duplicate-free schedule
            var delRes = await disbCtrl.DeleteLoanDisbursement(createdDisbId);
            Assert.IsNotType<BadRequestObjectResult>(delRes);

            var accAfterReverse = await db.LoanAccounts.AsNoTracking().FirstAsync(a => a.LoanAccountID == 10);
            Assert.Equal(83152m, accAfterReverse.PrincipalBalance);

            var schedulesAfterReverse = await db.LoanInstallmentSchedules
                .AsNoTracking()
                .Where(s => s.LoanAccountID == 10)
                .ToListAsync();
            Assert.Equal(schedulesAfterReverse.Count, schedulesAfterReverse.Select(s => s.InstallmentNo).Distinct().Count());
        }

        [Fact]
        public async Task RevolvingScheme_BlocksExpiredMaturityAndNpaAccounts()
        {
            using var db = CreateDbContext(nameof(RevolvingScheme_BlocksExpiredMaturityAndNpaAccounts));
            SeedEnvironment(db);

            // Expired maturity Revolving Loan
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 20,
                BranchID = 1,
                CustomerID = 463,
                LoanRateID = 2,
                LoanAccountNo = "00120200000202",
                OpeningDate = new DateTime(2023, 1, 1),
                MaturityDate = new DateTime(2026, 1, 1), // Expired!
                SanctionedAmount = 100000m,
                PrincipalBalance = 50000m,
                PurePrincipalBalance = 50000m,
                InterestRate = 11m,
                DurationMonths = 36,
                InitialNpaClassification = "Standard",
                Status = "Active"
            });

            // NPA Revolving Loan
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 21,
                BranchID = 1,
                CustomerID = 464,
                LoanRateID = 2,
                LoanAccountNo = "00120200000210",
                OpeningDate = new DateTime(2025, 1, 1),
                MaturityDate = new DateTime(2028, 1, 1),
                SanctionedAmount = 100000m,
                PrincipalBalance = 60000m,
                PurePrincipalBalance = 60000m,
                InterestRate = 11m,
                DurationMonths = 36,
                InitialNpaClassification = "SubStandard", // NPA!
                Status = "Active"
            });

            await db.SaveChangesAsync();

            var loanCtrl = new LoanAccountsController(db) { ControllerContext = CreateControllerContext() };
            var disbCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateControllerContext() };

            // Neither expired nor NPA account appears in pending-tranches
            var pendingJson = ParseActionResult(await loanCtrl.GetPendingTrancheAccounts(branchId: 1));
            Assert.Equal(0, pendingJson.GetArrayLength());

            // Both are blocked if PostLoanDisbursement is called directly
            var expiredRes = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                LoanAccountID = 20,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 5, 2),
                SanctionedAmount = 100000m,
                DisbursementAmount = 10000m,
                NetAmountPaid = 10000m,
                PaymentMode = "Cash"
            });
            Assert.IsType<BadRequestObjectResult>(expiredRes.Result);

            var npaRes = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                LoanAccountID = 21,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 5, 2),
                SanctionedAmount = 100000m,
                DisbursementAmount = 10000m,
                NetAmountPaid = 10000m,
                PaymentMode = "Cash"
            });
            Assert.IsType<BadRequestObjectResult>(npaRes.Result);
        }
    }
}
