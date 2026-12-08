using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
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
    public class FdSchemePostingMethodChangeTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static void AttachAdmin(ControllerBase controller, DateTime businessDate)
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
            var httpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpContext.Request.Headers["X-Business-Date"] = businessDate.ToString("yyyy-MM-dd");
            controller.ControllerContext = new ControllerContext { HttpContext = httpContext };
        }

        private static async Task SeedYadravFd002EnvironmentAsync(AppDbContext db, bool compoundClosedReceipt = false, bool lockOpeningBalance = false)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                DefaultCashLedgerID = 158,
                IsActive = true
            });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsOpeningBalanceLocked = lockOpeningBalance
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 48, LedgerCode = "48", LedgerName = "मुदत बंद ठेव", AccountType = "FD", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 114, LedgerCode = "114", LedgerName = "देणे मुदत बंद ठेव व्याज", AccountType = "Interest Payable", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 158, LedgerCode = "158", LedgerName = "रोख शिल्लक", AccountType = "Cash", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 333, LedgerCode = "333", LedgerName = "मुदत ठेवीवरील व्याज", AccountType = "Expenses", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 412, LedgerCode = "412", LedgerName = "आरंभिक शिल्लक स्थलांतर", AccountType = "Migration", GroupID = 2, IsActive = true }
            );

            db.Customers.AddRange(
                new Customer { CustomerID = 18, BranchID = 1, CIFNo = "CIF000018", FirstName = "राजेंद्र", MiddleName = "पाटील", LastName = "यड्राव", Status = "Active" },
                new Customer { CustomerID = 25, BranchID = 1, CIFNo = "CIF000025", FirstName = "सुनीता", MiddleName = "खोत", LastName = "यड्राव", Status = "Active" }
            );

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 2,
                SchemeCode = "FD002",
                SchemeName = "48 महीने",
                DurationMonths = 48,
                DurationType = "Months",
                SchemeDurationModel = "Fixed",
                InterestRate = 9m,
                SeniorCitizenInterestRate = 9.5m,
                PrematureInterestRate = 7m,
                InterestType = "Simple",
                InterestPostingMethod = "On Interest", // Mistakenly entered as On Interest
                InterestCompoundingFrequency = "N/A",
                InterestPayoutFrequency = "Half-Yearly",
                InterestCalculationMethod = "Monthly",
                MinimumAmount = 1000m,
                MaximumAmount = 5000000m,
                EffectiveDate = new DateTime(2020, 4, 1),
                IsActive = true,
                FdLiabilityLedgerID = 48,
                InterestPayableLedgerID = 114,
                InterestExpenseLedgerID = 333
            });

            // 1. Closed legacy receipt '141' (00140200000184) closed post-cutoff on 05/04/2026
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 18,
                BranchID = 1,
                CustomerID = 18,
                FdSchemeID = 2,
                AccountNo = "00140200000184",
                ReceiptNo = "141",
                LegacyAccountNumber = "141",
                OpeningDate = new DateTime(2023, 6, 10),
                MaturityDate = new DateTime(2027, 6, 10),
                LastInterestPostingDate = new DateTime(2026, 3, 31),
                DepositAmount = 100000m,
                InterestRate = 9m,
                LegacyAccruedInt = 7643m,
                MaturityAmount = 136000m,
                IsLegacyAccount = true,
                Status = "Closed",
                CreatedBy = 1
            });

            decimal closedLiabOpAmt = compoundClosedReceipt ? 107643m : 100000m;
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 101,
                BranchID = 1,
                VoucherNo = "JV-FD-OP-00140200000184",
                VoucherType = "Journal",
                VoucherDate = new DateTime(2026, 3, 31),
                TotalAmount = closedLiabOpAmt,
                Status = "Approved",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { VoucherDetailID = 1001, VoucherID = 101, LedgerID = 412, DrCr = "Dr", Amount = closedLiabOpAmt },
                    new VoucherDetail { VoucherDetailID = 1002, VoucherID = 101, LedgerID = 48, CustomerID = 18, DrCr = "Cr", Amount = closedLiabOpAmt }
                }
            });

            var closeDetails = compoundClosedReceipt
                ? new List<VoucherDetail>
                {
                    new VoucherDetail { VoucherDetailID = 2001, VoucherID = 821, LedgerID = 48, CustomerID = 18, DrCr = "Dr", Amount = 107643m },
                    new VoucherDetail { VoucherDetailID = 2002, VoucherID = 821, LedgerID = 158, DrCr = "Cr", Amount = 107643m }
                }
                : new List<VoucherDetail>
                {
                    new VoucherDetail { VoucherDetailID = 2001, VoucherID = 821, LedgerID = 48, CustomerID = 18, DrCr = "Dr", Amount = 100000m },
                    new VoucherDetail { VoucherDetailID = 2002, VoucherID = 821, LedgerID = 114, CustomerID = 18, DrCr = "Dr", Amount = 7643m },
                    new VoucherDetail { VoucherDetailID = 2003, VoucherID = 821, LedgerID = 158, DrCr = "Cr", Amount = 107643m }
                };

            db.Vouchers.Add(new Voucher
            {
                VoucherID = 821,
                BranchID = 1,
                VoucherNo = compoundClosedReceipt ? "JV-FD-CLOSE-999" : "JV-FD-PRECLOSE-821",
                VoucherType = "Journal",
                VoucherDate = new DateTime(2026, 4, 5),
                TotalAmount = 107643m,
                Status = "Approved",
                VoucherDetails = closeDetails
            });

            db.FdTransactions.AddRange(
                new FdTransaction
                {
                    FdTransactionID = 1,
                    BranchID = 1,
                    FdAccountID = 18,
                    VoucherID = 101,
                    TransactionDate = new DateTime(2023, 6, 10),
                    TransactionType = "Deposit",
                    DebitCredit = "Cr",
                    Amount = 100000m,
                    CreatedBy = 1
                },
                new FdTransaction
                {
                    FdTransactionID = 2,
                    BranchID = 1,
                    FdAccountID = 18,
                    VoucherID = 101,
                    TransactionDate = new DateTime(2026, 3, 31),
                    TransactionType = compoundClosedReceipt ? "Interest_Capitalized" : "Accrual",
                    DebitCredit = "Cr",
                    Amount = 7643m,
                    CreatedBy = 1
                },
                new FdTransaction
                {
                    FdTransactionID = 3,
                    BranchID = 1,
                    FdAccountID = 18,
                    VoucherID = 821,
                    TransactionDate = new DateTime(2026, 4, 5),
                    TransactionType = "Premature_Close",
                    DebitCredit = "Dr",
                    Amount = 107643m,
                    CreatedBy = 1
                }
            );

            // 2. Active legacy receipt '201' (00140200000251) with Deposit = 50,000, LegacyAccruedInt = 4,499
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 25,
                BranchID = 1,
                CustomerID = 25,
                FdSchemeID = 2,
                AccountNo = "00140200000251",
                ReceiptNo = "201",
                LegacyAccountNumber = "201",
                OpeningDate = new DateTime(2025, 4, 1),
                MaturityDate = new DateTime(2029, 4, 1),
                LastInterestPostingDate = new DateTime(2026, 3, 31),
                DepositAmount = 50000m,
                InterestRate = 9m,
                LegacyAccruedInt = 4499m,
                MaturityAmount = 68025m, // Simple interest maturity
                IsLegacyAccount = true,
                Status = "Active",
                CreatedBy = 1
            });

            db.Vouchers.Add(new Voucher
            {
                VoucherID = 102,
                BranchID = 1,
                VoucherNo = "JV-FD-OP-00140200000251",
                VoucherType = "Journal",
                VoucherDate = new DateTime(2026, 3, 31),
                TotalAmount = 54499m,
                Status = "Approved",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { VoucherDetailID = 1003, VoucherID = 102, LedgerID = 412, DrCr = "Dr", Amount = 54499m },
                    new VoucherDetail { VoucherDetailID = 1004, VoucherID = 102, LedgerID = 48, CustomerID = 25, DrCr = "Cr", Amount = 54499m }
                }
            });

            db.FdTransactions.AddRange(
                new FdTransaction
                {
                    FdTransactionID = 4,
                    BranchID = 1,
                    FdAccountID = 25,
                    VoucherID = 102,
                    TransactionDate = new DateTime(2025, 4, 1),
                    TransactionType = "Deposit",
                    DebitCredit = "Cr",
                    Amount = 50000m,
                    CreatedBy = 1
                },
                new FdTransaction
                {
                    FdTransactionID = 5,
                    BranchID = 1,
                    FdAccountID = 25,
                    VoucherID = 102,
                    TransactionDate = new DateTime(2026, 3, 31),
                    TransactionType = "Interest_Capitalized",
                    DebitCredit = "Cr",
                    Amount = 4499m,
                    CreatedBy = 1
                }
            );

            await db.SaveChangesAsync();
            if (!lockOpeningBalance)
            {
                await FdOpeningBalanceSyncHelper.SyncAllFdOpeningBalancesAsync(db);
            }
        }

        private static FdScheme BuildPutPayload(string postingMethod)
        {
            return new FdScheme
            {
                FdSchemeID = 2,
                SchemeCode = "FD002",
                SchemeName = "48 महीने",
                DurationMonths = 48,
                DurationType = "Months",
                SchemeDurationModel = "Fixed",
                InterestRate = 9m,
                SeniorCitizenInterestRate = 9.5m,
                PrematureInterestRate = 7m,
                InterestType = postingMethod == "On Interest" ? "Cumulative" : "Simple",
                InterestPostingMethod = postingMethod,
                InterestCompoundingFrequency = postingMethod == "On Interest" ? "Quarterly" : "N/A",
                InterestPayoutFrequency = "Half-Yearly",
                InterestCalculationMethod = "Monthly",
                MinimumAmount = 1000m,
                MaximumAmount = 5000000m,
                EffectiveDate = new DateTime(2020, 4, 1),
                IsActive = true,
                FdLiabilityLedgerID = 48,
                InterestPayableLedgerID = 114,
                InterestExpenseLedgerID = 333
            };
        }

        private static string ExtractBadRequestMessage(BadRequestObjectResult badReq)
        {
            if (badReq.Value is string s) return s;
            string json = JsonSerializer.Serialize(badReq.Value);
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("message", out var msgEl))
            {
                return msgEl.GetString() ?? json;
            }
            return json;
        }

        [Fact]
        public async Task PutFdScheme_OnInterestToOnPrincipal_AllowsOnPrincipalClosedLegacyReceipts_AndSyncsAllReportsAndVouchers()
        {
            using var db = CreateDbContext(nameof(PutFdScheme_OnInterestToOnPrincipal_AllowsOnPrincipalClosedLegacyReceipts_AndSyncsAllReportsAndVouchers));
            await SeedYadravFd002EnvironmentAsync(db, compoundClosedReceipt: false);

            // Verify baseline before edit: active receipt 25 is On Interest (54,499 in Ledger 48), closed receipt 18 is On Principal-closed (1,00,000 in 48, 7,643 in 114)
            var preOb48 = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.BranchID == 1 && b.LedgerID == 48);
            var preOb114 = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.BranchID == 1 && b.LedgerID == 114);
            Assert.Equal(154499m, preOb48.OpeningBalance);
            Assert.Equal(7643m, preOb114.OpeningBalance);

            var controller = new FdSchemesController(db);
            AttachAdmin(controller, new DateTime(2026, 4, 9));

            // Switch FD002 from On Interest -> On Principal
            var res = await controller.PutFdScheme(2, BuildPutPayload("On Principal"));
            Assert.IsType<NoContentResult>(res);

            // 1. BranchLedgerOpeningBalances: 4,499 shifts cleanly from Ledger 48 to Ledger 114 (Total 1,62,142 Cr unchanged!)
            var postOb48 = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.BranchID == 1 && b.LedgerID == 48);
            var postOb114 = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.BranchID == 1 && b.LedgerID == 114);
            Assert.Equal(150000m, postOb48.OpeningBalance);
            Assert.Equal("Cr", postOb48.OpeningBalanceType);
            Assert.Equal(12142m, postOb114.OpeningBalance);
            Assert.Equal("Cr", postOb114.OpeningBalanceType);
            Assert.Equal(162142m, postOb48.OpeningBalance + postOb114.OpeningBalance);

            // 2. CustomerOpeningBalances & MemberOpeningBalances for active customer 25 updated
            var cust25Liab = await db.CustomerOpeningBalances.SingleAsync(c => c.CustomerID == 25 && c.LedgerID == 48);
            var cust25Pay = await db.CustomerOpeningBalances.SingleAsync(c => c.CustomerID == 25 && c.LedgerID == 114);
            Assert.Equal(50000m, cust25Liab.Amount);
            Assert.Equal(4499m, cust25Pay.Amount);

            // 3. JV-FD-OP-* & FdTransactions updated so FD Khatavani Report also shows Accrual instead of Interest_Capitalized
            var opVch25 = await db.Vouchers.Include(v => v.VoucherDetails).SingleAsync(v => v.VoucherNo == "JV-FD-OP-00140200000251");
            Assert.Equal(50000m, opVch25.TotalAmount);
            Assert.All(opVch25.VoucherDetails, vd => Assert.Equal(50000m, vd.Amount));
            var intTx25 = await db.FdTransactions.SingleAsync(t => t.FdAccountID == 25 && t.Amount == 4499m);
            Assert.Equal("Accrual", intTx25.TransactionType);

            // 4. MaturityAmount untouched
            var acc25 = await db.FdAccounts.SingleAsync(a => a.FdAccountID == 25);
            Assert.Equal(68025m, acc25.MaturityAmount);

            // 5. FD Opening Balance Report snapshot 100% reconciled with GL
            var snaps = await FdOpeningQueryHelper.GetInitialOpeningSnapshotsAsync(db, 1, new DateTime(2026, 3, 31));
            Assert.Equal(2, snaps.Count);
            Assert.Equal(150000m, snaps.Sum(s => s.DepositAmount));
            Assert.Equal(0m, snaps.Sum(s => s.CapitalizedInterest));
            Assert.Equal(12142m, snaps.Sum(s => s.ProvisionInterest));
            Assert.Equal(150000m, snaps.Sum(s => s.CapitalizedTotal));

            // 6. Flipping back On Principal -> On Interest preserves closed receipt 141's On Principal split while capitalizing active receipt 201
            var flipBackRes = await controller.PutFdScheme(2, BuildPutPayload("On Interest"));
            Assert.IsType<NoContentResult>(flipBackRes);
            var backOb48 = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.BranchID == 1 && b.LedgerID == 48);
            var backOb114 = await db.BranchLedgerOpeningBalances.SingleAsync(b => b.BranchID == 1 && b.LedgerID == 114);
            Assert.Equal(154499m, backOb48.OpeningBalance);
            Assert.Equal(7643m, backOb114.OpeningBalance);
        }

        [Fact]
        public async Task PutFdScheme_OnInterestToOnPrincipal_BlocksTrueCompoundClosedLegacyReceipt_WithExactVoucherNo()
        {
            using var db = CreateDbContext(nameof(PutFdScheme_OnInterestToOnPrincipal_BlocksTrueCompoundClosedLegacyReceipt_WithExactVoucherNo));
            await SeedYadravFd002EnvironmentAsync(db, compoundClosedReceipt: true);

            var controller = new FdSchemesController(db);
            AttachAdmin(controller, new DateTime(2026, 4, 9));

            var res = await controller.PutFdScheme(2, BuildPutPayload("On Principal"));
            var badReq = Assert.IsType<BadRequestObjectResult>(res);
            string msg = ExtractBadRequestMessage(badReq);
            Assert.Contains("141", msg);
            Assert.Contains("JV-FD-CLOSE-999", msg);
        }

        [Fact]
        public async Task PutFdScheme_PendingAccrualVoucher_ReportsExactPendingVoucher_AndAllowsAfterReject()
        {
            using var db = CreateDbContext(nameof(PutFdScheme_PendingAccrualVoucher_ReportsExactPendingVoucher_AndAllowsAfterReject));
            await SeedYadravFd002EnvironmentAsync(db, compoundClosedReceipt: false);

            // Seed Yadrav's unapproved Pending capitalization voucher JV-FD-CAP-BR1-20260331-144955
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 421,
                BranchID = 1,
                VoucherNo = "JV-FD-CAP-BR1-20260331-144955",
                VoucherType = "Journal",
                VoucherDate = new DateTime(2026, 3, 31),
                TotalAmount = 4499m,
                Status = "Pending"
            });
            db.FdInterestAccruals.Add(new FdInterestAccrual
            {
                AccrualID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                FdAccountID = 25,
                AccrualDate = new DateTime(2026, 3, 31),
                CalculatedDays = 365,
                InterestAmount = 4499m,
                IsPosted = true,
                PostingTarget = "Principal",
                VoucherID = 421
            });
            await db.SaveChangesAsync();

            var controller = new FdSchemesController(db);
            AttachAdmin(controller, new DateTime(2026, 4, 9));

            // 1. Blocked with clear Pending voucher No.
            var blockedRes = await controller.PutFdScheme(2, BuildPutPayload("On Principal"));
            var badReq = Assert.IsType<BadRequestObjectResult>(blockedRes);
            string msg = ExtractBadRequestMessage(badReq);
            Assert.Contains("JV-FD-CAP-BR1-20260331-144955", msg);
            Assert.Contains("Pending", msg);

            // 2. Once admin deletes/rejects that Pending 31/03/2026 voucher via Voucher Passing ('सर्व तारखा पहा'),
            //    it hard-deletes cleanly, preserves legacy LastInterestPostingDate = 31/03/2026, and scheme edit succeeds!
            var rollbackSvc = new VoucherRollbackAndDeleteService(db);
            var delRes = await rollbackSvc.DeleteVoucherWithRollbackAsync(421, new VoucherDeleteRequestContext
            {
                UserId = 1,
                Username = "admin",
                UserRole = "Admin",
                UserBranchId = 1,
                IsHeadOfficeAdmin = true,
                Reason = "चुकून ३१/०३/२०२६ चे चक्रवाढ व्याज व्हाउचर तयार झाले होते ते रद्द केले"
            });
            Assert.True(delRes.Success, delRes.Message);

            var acc25AfterDel = await db.FdAccounts.AsNoTracking().SingleAsync(a => a.FdAccountID == 25);
            Assert.Equal(new DateTime(2026, 3, 31), acc25AfterDel.LastInterestPostingDate);

            var okRes = await controller.PutFdScheme(2, BuildPutPayload("On Principal"));
            Assert.IsType<NoContentResult>(okRes);
        }

        [Fact]
        public async Task PutFdScheme_WhenOpeningBalanceIsLocked_BlocksPostingMethodChangeWithUnlockMessage()
        {
            using var db = CreateDbContext(nameof(PutFdScheme_WhenOpeningBalanceIsLocked_BlocksPostingMethodChangeWithUnlockMessage));
            await SeedYadravFd002EnvironmentAsync(db, compoundClosedReceipt: false, lockOpeningBalance: true);

            var controller = new FdSchemesController(db);
            AttachAdmin(controller, new DateTime(2026, 4, 9));

            var res = await controller.PutFdScheme(2, BuildPutPayload("On Principal"));
            var badReq = Assert.IsType<BadRequestObjectResult>(res);
            string msg = ExtractBadRequestMessage(badReq);
            Assert.Contains("आरंभिक शिल्लक लॉक (Freeze)", msg);

            // Scheme remains unchanged (zero silent GL desync)
            var scheme = await db.FdSchemes.AsNoTracking().SingleAsync(s => s.FdSchemeID == 2);
            Assert.Equal("On Interest", scheme.InterestPostingMethod);
        }
    }
}
