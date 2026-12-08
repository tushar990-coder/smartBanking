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
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class LoanSubsequentTrancheObAndPerfTests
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

        private static JsonElement ParseIActionResult(IActionResult result)
        {
            var objRes = Assert.IsAssignableFrom<ObjectResult>(result);
            var json = JsonSerializer.Serialize(objRes.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        private static void SeedLoanEnvironment(AppDbContext db)
        {
            db.FinancialYears.AddRange(
                new FinancialYear
                {
                    FinancialYearID = 1,
                    YearCode = "2025-26",
                    StartDate = new DateTime(2025, 4, 1),
                    EndDate = new DateTime(2026, 3, 31),
                    IsActive = false,
                    IsClosed = false
                },
                new FinancialYear
                {
                    FinancialYearID = 2,
                    YearCode = "2026-27",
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
                new Ledger { LedgerID = 201, LedgerName = "गृह बांधकाम कर्ज", GroupID = 1, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 301, LedgerName = "गृह कर्ज व्याज जमा", GroupID = 2, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 401, LedgerName = "येणे गृह कर्ज व्याज", GroupID = 3, AccountType = "General", IsActive = true },
                new Ledger { LedgerID = 501, LedgerName = "सभासद भाग भांडवल", GroupID = 5, AccountType = "Share Capital", IsActive = true }
            );

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "LN01",
                LoanType = "गृह कर्ज",
                ShortName = "गृह बांधकाम कर्ज १२%",
                InterestRate = 12m,
                OverdueInterestRate = 2m,
                DurationMonths = 60,
                InstallmentCount = 60,
                InstallmentType = "मासिक",
                LoanInstallmentType = "समान हप्ता",
                InterestCalculationMethod = "Daily Reducing (दैनिक घटती पद्धत)",
                InterestPostingFrequency = "मासिक (Monthly)",
                InterestPostingType = "येणे व्याजावर",
                LoanLedgerID = 201,
                InterestLedgerID = 301,
                ReceivableInterestLedgerID = 401,
                IsActive = true
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF0001", FirstName = "रमेश", LastName = "जाधव", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF0002", FirstName = "सुनील", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF0003", FirstName = "महेश", LastName = "शिंदे", Status = "Active" }
            );

            db.Members.AddRange(
                new Member { MemberID = 1, CustomerID = 1, MemberCode = "MEM0001", MembershipType = "Regular", Status = "Active" },
                new Member { MemberID = 2, CustomerID = 2, MemberCode = "MEM0002", MembershipType = "Regular", Status = "Active" },
                new Member { MemberID = 3, CustomerID = 3, MemberCode = "MEM0003", MembershipType = "Regular", Status = "Active" }
            );
        }

        [Fact]
        public async Task PendingTranches_Includes31MarchObPartialTrancheLoans_AndExcludesFullyDisbursedAndClosedLoans()
        {
            using var db = CreateDbContext(nameof(PendingTranches_Includes31MarchObPartialTrancheLoans_AndExcludesFullyDisbursedAndClosedLoans));
            SeedLoanEnvironment(db);

            // Account 1: 31/03 OB Loan where Sanctioned = ₹5,00,000, Tranche 1 (OB Disbursed) = ₹2,00,000, 31/03 Principal Balance = ₹1,85,000
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 101,
                BranchID = 1,
                CustomerID = 1,
                MemberID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120100001014",
                LegacyAccountNumber = "45",
                OpeningDate = new DateTime(2026, 3, 31),
                LoanDisbursementDate = new DateTime(2026, 1, 10),
                SanctionedAmount = 500000m,
                PrincipalBalance = 185000m,
                PurePrincipalBalance = 185000m,
                OpeningPrincipalBalance = 185000m,
                OpeningPurePrincipalBalance = 185000m,
                InterestRate = 12m,
                DurationMonths = 60,
                NoOfInstallments = 60,
                IsOpeningBalance = true,
                Status = "Active"
            });
            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 1,
                LoanAccountID = 101,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 1, 10),
                SanctionedAmount = 500000m,
                DisbursementAmount = 200000m,
                NetAmountPaid = 200000m,
                PaymentMode = "Opening Balance",
                Remarks = "Opening Balance (मागील येणे कर्ज)"
            });

            // Account 2: Legacy SQL-imported 31/03 OB Loan WITHOUT a LoanDisbursements row (Sanctioned = ₹4,00,000, OB Principal = ₹1,50,000)
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 102,
                BranchID = 1,
                CustomerID = 2,
                MemberID = 2,
                LoanRateID = 1,
                LoanAccountNo = "00120100001022",
                LegacyAccountNumber = "46",
                OpeningDate = new DateTime(2026, 3, 31),
                SanctionedAmount = 400000m,
                PrincipalBalance = 150000m,
                PurePrincipalBalance = 150000m,
                OpeningPrincipalBalance = 150000m,
                OpeningPurePrincipalBalance = 150000m,
                InterestRate = 12m,
                DurationMonths = 60,
                NoOfInstallments = 60,
                IsOpeningBalance = true,
                Status = "Active"
            });

            // Account 3: Fully disbursed 31/03 OB Loan (Sanctioned = ₹3,00,000, Disbursed = ₹3,00,000, Remaining Balance = ₹1,20,000 -> 0 pending tranche!)
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 103,
                BranchID = 1,
                CustomerID = 3,
                MemberID = 3,
                LoanRateID = 1,
                LoanAccountNo = "00120100001030",
                LegacyAccountNumber = "47",
                OpeningDate = new DateTime(2026, 3, 31),
                SanctionedAmount = 300000m,
                PrincipalBalance = 120000m,
                PurePrincipalBalance = 120000m,
                OpeningPrincipalBalance = 120000m,
                OpeningPurePrincipalBalance = 120000m,
                InterestRate = 12m,
                DurationMonths = 60,
                NoOfInstallments = 60,
                IsOpeningBalance = true,
                Status = "Active"
            });
            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 2,
                LoanAccountID = 103,
                BranchID = 1,
                DisbursementDate = new DateTime(2025, 11, 5),
                SanctionedAmount = 300000m,
                DisbursementAmount = 300000m,
                NetAmountPaid = 300000m,
                PaymentMode = "Opening Balance",
                Remarks = "Opening Balance"
            });

            await db.SaveChangesAsync();

            var loanCtrl = new LoanAccountsController(db) { ControllerContext = CreateControllerContext() };
            var json = ParseActionResult(await loanCtrl.GetPendingTrancheAccounts(branchId: 1));
            Assert.Equal(2, json.GetArrayLength());

            var items = json.EnumerateArray().ToList();
            var acc101 = Assert.Single(items, x => x.GetProperty("loanAccountID").GetInt32() == 101);
            Assert.True(acc101.GetProperty("isOpeningBalance").GetBoolean());
            Assert.Equal(200000m, acc101.GetProperty("alreadyDisbursedAmount").GetDecimal());
            Assert.Equal(300000m, acc101.GetProperty("pendingSanctionedAmount").GetDecimal());
            Assert.Equal(2, acc101.GetProperty("nextTrancheNo").GetInt32());

            var acc102 = Assert.Single(items, x => x.GetProperty("loanAccountID").GetInt32() == 102);
            Assert.Equal(150000m, acc102.GetProperty("alreadyDisbursedAmount").GetDecimal());
            Assert.Equal(250000m, acc102.GetProperty("pendingSanctionedAmount").GetDecimal());
            Assert.Equal(2, acc102.GetProperty("nextTrancheNo").GetInt32());

            // Also verify GetNextAccountNo returns existingLegacyAccounts (45, 46, 47) without needing GetLoanAccounts
            var nextNoJson = ParseActionResult(await loanCtrl.GetNextAccountNo(branchId: 1, loanRateId: 1));
            Assert.Equal("48", nextNoJson.GetProperty("nextLegacyAccountNo").GetString());
            Assert.Equal(3, nextNoJson.GetProperty("existingLegacyAccounts").GetArrayLength());
        }

        [Fact]
        public async Task SecondTrancheInNextFinancialYear_On31MarchObLoan_UpdatesCurrentBalance_AndPreserves31MarchOpeningSnapshot()
        {
            using var db = CreateDbContext(nameof(SecondTrancheInNextFinancialYear_On31MarchObLoan_UpdatesCurrentBalance_AndPreserves31MarchOpeningSnapshot));
            SeedLoanEnvironment(db);

            DateTime obDate = new DateTime(2026, 3, 31);
            DateTime tranche2Date = new DateTime(2026, 6, 20); // Next Financial Year 2026-27 (not in future vs 2026-12-07)

            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 201,
                BranchID = 1,
                CustomerID = 1,
                MemberID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120100002010",
                LegacyAccountNumber = "101",
                OpeningDate = obDate,
                LoanDisbursementDate = new DateTime(2026, 1, 15),
                SanctionedAmount = 500000m,
                PrincipalBalance = 185000m,
                PurePrincipalBalance = 185000m,
                OpeningPrincipalBalance = 185000m,
                OpeningPurePrincipalBalance = 185000m,
                InterestRate = 12m,
                DurationMonths = 60,
                NoOfInstallments = 60,
                IsOpeningBalance = true,
                Status = "Active"
            });
            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 10,
                LoanAccountID = 201,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 1, 15),
                SanctionedAmount = 500000m,
                DisbursementAmount = 200000m,
                NetAmountPaid = 200000m,
                PaymentMode = "Opening Balance",
                Remarks = "Opening Balance"
            });
            await db.SaveChangesAsync();

            var disbCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateControllerContext(userId: 2, role: "Clerk", branchId: 1, isHo: false) };
            var postCtrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = CreateControllerContext(userId: 1, role: "Admin", branchId: 1, isHo: true) };
            var loanCtrl = new LoanAccountsController(db) { ControllerContext = CreateControllerContext() };

            // 1. Over-limit guard: trying to disburse ₹3,50,000 (> ₹3,00,000 remaining limit) MUST fail
            var overLimitRes = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                LoanAccountID = 201,
                BranchID = 1,
                DisbursementDate = tranche2Date,
                SanctionedAmount = 500000m,
                DisbursementAmount = 350000m,
                NetAmountPaid = 350000m,
                PaymentMode = "Cash"
            });
            Assert.IsType<BadRequestObjectResult>(overLimitRes.Result);

            // 2. Valid Tranche 2 disbursement of ₹3,00,000 on 20/06/2026
            var okDisbRes = await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                LoanAccountID = 201,
                BranchID = 1,
                DisbursementDate = tranche2Date,
                SanctionedAmount = 500000m,
                DisbursementAmount = 300000m,
                NetAmountPaid = 300000m,
                PaymentMode = "Cash",
                Remarks = "दुसरा टप्पा वाटप"
            });
            var createdJson = ParseActionResult(okDisbRes);
            int voucherId = createdJson.GetProperty("voucherId").GetInt32();
            Assert.True(voucherId > 0);

            // Pass the Tranche 2 voucher
            var passJson = ParseIActionResult(await postCtrl.PostVouchers(new VoucherPostingController.PostVouchersRequest
            {
                VoucherIds = new List<int> { voucherId },
                BusinessDate = tranche2Date
            }));
            Assert.Equal(1, passJson.GetProperty("postedCount").GetInt32());

            // 3. Verify LoanAccount balances & immutable 31/03 OpeningDate / OpeningPrincipalBalance
            var updatedAcc = await db.LoanAccounts.AsNoTracking().FirstAsync(l => l.LoanAccountID == 201);
            Assert.Equal(obDate, updatedAcc.OpeningDate.Date); // MUST NOT be overwritten to 20/06/2026!
            Assert.Equal(185000m, updatedAcc.OpeningPrincipalBalance);
            Assert.Equal(485000m, updatedAcc.PrincipalBalance); // ₹1,85,000 + ₹3,00,000
            Assert.Equal(485000m, updatedAcc.PurePrincipalBalance);

            // 4. Since ₹2,00,000 + ₹3,00,000 == ₹5,00,000, pending-tranches must now be empty!
            var pendingAfter = ParseActionResult(await loanCtrl.GetPendingTrancheAccounts(branchId: 1));
            Assert.Equal(0, pendingAfter.GetArrayLength());

            // 5. Verify 31/03/2026 Initial OB Snapshot stays ₹1,85,000 while As-Of 30/06/2026 Snapshot reflects ₹4,85,000!
            var ob31March = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(db, branchId: 1, effectiveCutoffDate: obDate, useAsOfSnapshot: false);
            var snap31March = Assert.Single(ob31March);
            Assert.Equal(185000m, snap31March.OpeningPrincipalBalance);

            var asOfJune = await LoanOpeningQueryHelper.GetLoanSnapshotsAsync(
                db,
                branchId: 1,
                effectiveCutoffDate: new DateTime(2026, 6, 30),
                useAsOfSnapshot: true);
            var snapJune = Assert.Single(asOfJune);
            Assert.Equal(485000m, snapJune.OpeningPrincipalBalance);
        }

        [Fact]
        public async Task RejectingPendingSecondTrancheOnObLoan_RestoresPrincipalAndPendingLimit_WithoutDeletingObAccount()
        {
            using var db = CreateDbContext(nameof(RejectingPendingSecondTrancheOnObLoan_RestoresPrincipalAndPendingLimit_WithoutDeletingObAccount));
            SeedLoanEnvironment(db);

            DateTime obDate = new DateTime(2026, 3, 31);
            DateTime tranche2Date = new DateTime(2026, 6, 20);

            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 301,
                BranchID = 1,
                CustomerID = 1,
                MemberID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120100003018",
                LegacyAccountNumber = "201",
                OpeningDate = obDate,
                SanctionedAmount = 500000m,
                PrincipalBalance = 185000m,
                PurePrincipalBalance = 185000m,
                OpeningPrincipalBalance = 185000m,
                OpeningPurePrincipalBalance = 185000m,
                InterestRate = 12m,
                DurationMonths = 60,
                NoOfInstallments = 60,
                IsOpeningBalance = true,
                Status = "Active"
            });
            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 20,
                LoanAccountID = 301,
                BranchID = 1,
                DisbursementDate = new DateTime(2026, 1, 15),
                SanctionedAmount = 500000m,
                DisbursementAmount = 200000m,
                NetAmountPaid = 200000m,
                PaymentMode = "Opening Balance",
                Remarks = "Opening Balance"
            });
            await db.SaveChangesAsync();

            var disbCtrl = new LoanDisbursementsController(db) { ControllerContext = CreateControllerContext(userId: 2, role: "Clerk", branchId: 1, isHo: false) };
            var postCtrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = CreateControllerContext(userId: 1, role: "Admin", branchId: 1, isHo: true) };
            var loanCtrl = new LoanAccountsController(db) { ControllerContext = CreateControllerContext() };

            // Submit a Pending Tranche 2 of ₹1,00,000
            var createdJson = ParseActionResult(await disbCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                LoanAccountID = 301,
                BranchID = 1,
                DisbursementDate = tranche2Date,
                SanctionedAmount = 500000m,
                DisbursementAmount = 100000m,
                NetAmountPaid = 100000m,
                PaymentMode = "Cash"
            }));
            int voucherId = createdJson.GetProperty("voucherId").GetInt32();

            // Reject the pending Tranche 2 voucher
            var rejectRes = await postCtrl.RejectVoucher(voucherId, reason: "चुकून टाकलेली रक्कम रद्द");
            Assert.IsType<OkObjectResult>(rejectRes);

            // Verify 31/03 OB account was NOT deleted, Principal returned to ₹1,85,000, and pending tranche limit returned to ₹3,00,000!
            var accAfter = await db.LoanAccounts.AsNoTracking().FirstOrDefaultAsync(l => l.LoanAccountID == 301);
            Assert.NotNull(accAfter);
            Assert.Equal("Active", accAfter!.Status);
            Assert.Equal(185000m, accAfter.PrincipalBalance);
            Assert.Equal(185000m, accAfter.PurePrincipalBalance);
            Assert.Equal(185000m, accAfter.OpeningPrincipalBalance);

            var pendingList = ParseActionResult(await loanCtrl.GetPendingTrancheAccounts(branchId: 1));
            var item = Assert.Single(pendingList.EnumerateArray());
            Assert.Equal(301, item.GetProperty("loanAccountID").GetInt32());
            Assert.Equal(200000m, item.GetProperty("alreadyDisbursedAmount").GetDecimal());
            Assert.Equal(300000m, item.GetProperty("pendingSanctionedAmount").GetDecimal());
        }
    }
}
