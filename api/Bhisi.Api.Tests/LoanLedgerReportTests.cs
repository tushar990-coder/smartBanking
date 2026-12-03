using System;
using System.Collections.Generic;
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
    public class LoanLedgerReportTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ReportsController CreateController(AppDbContext db, int branchId = 1, bool isHo = true)
        {
            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new ReportsController(db, cache);
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Role, isHo ? "Admin" : "BranchManager"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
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

        private static async Task<(Branch b1, Branch b2, LoanRate rate, Customer cust, LoanAccount loan)> SeedBaseOpeningLoanAsync(
            AppDbContext db,
            string status = "Active",
            decimal principalBalance = 400500m,
            decimal openingPrincipal = 400500m)
        {
            var b1 = new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा (Main Branch)" };
            var b2 = new Branch { BranchID = 2, BranchCode = "002", BranchName = "शाखा क्र. २" };
            var rate = new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "202",
                LoanType = "मे. मध्यममुदत कर्जे",
                ShortName = "मे. मध्यममुदत कर्जे",
                InterestRate = 15m,
                SecurityType = "तारणी"
            };
            var cust = new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                HomeBranchID = 1,
                CIFNo = "CIF000487",
                LegacyCustomerNo = "487",
                FirstName = "श्रीमंत",
                MiddleName = "धोंडीबा",
                LastName = "हिप्परकर",
                MobileNo = "9876543210"
            };
            var g1 = new Customer
            {
                CustomerID = 2,
                BranchID = 1,
                HomeBranchID = 1,
                CIFNo = "CIF000488",
                FirstName = "राजू",
                MiddleName = "रामचंद्र",
                LastName = "पाटील"
            };

            var loan = new LoanAccount
            {
                LoanAccountID = 10,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "001-202-0000435-2",
                LegacyAccountNumber = "24",
                Status = status,
                IsOpeningBalance = true,
                SanctionedAmount = 500000m,
                PrincipalBalance = principalBalance,
                OpeningPrincipalBalance = openingPrincipal,
                PurePrincipalBalance = principalBalance,
                OpeningPurePrincipalBalance = openingPrincipal,
                InterestBalance = 0m,
                OverdueInterestBalance = 0m,
                InterestRate = 15m,
                LoanDisbursementDate = new DateTime(2022, 1, 17),
                OpeningDate = new DateTime(2026, 3, 31),
                MaturityDate = new DateTime(2027, 1, 17),
                DurationMonths = 60,
                InstallmentAmount = 175000m,
                Guarantor1CustomerID = 2
            };

            db.Branches.AddRange(b1, b2);
            db.LoanRates.Add(rate);
            db.Customers.AddRange(cust, g1);
            db.LoanAccounts.Add(loan);
            await db.SaveChangesAsync();

            return (b1, b2, rate, cust, loan);
        }

        [Fact]
        public async Task LoanLedger_OpeningLoan_ReconcilesOpeningBalance_AndAnchorsInterestAtOpeningDate()
        {
            using var db = CreateDbContext(nameof(LoanLedger_OpeningLoan_ReconcilesOpeningBalance_AndAnchorsInterestAtOpeningDate));
            await SeedBaseOpeningLoanAsync(db);

            var controller = CreateController(db, branchId: 1, isHo: true);
            var actionResult = await controller.GetLoanLedger(
                loanAccountId: 10,
                fromDate: new DateTime(2026, 4, 1),
                toDate: new DateTime(2026, 6, 30));

            var ok = Assert.IsType<OkObjectResult>(actionResult.Result);
            var report = Assert.IsType<LoanLedgerReportDto>(ok.Value);

            // Opening balance row reconciles 100% (Date=31/03/2026, Dr=0, Balance=4,00,500 — NEVER Sanctioned 5,00,000)
            var openingRow = Assert.Single(report.Transactions);
            Assert.True(openingRow.IsOpeningRow);
            Assert.Equal(new DateTime(2026, 3, 31), openingRow.Date);
            Assert.Equal("31/03/2026 ची बाकी", openingRow.Particulars);
            Assert.Equal(0m, openingRow.LoanDisbursement);
            Assert.Equal(400500m, openingRow.Balance);
            Assert.Equal(400500m, report.OpeningPrincipalBalance);

            // Interest must anchor at OpeningDate (31/03/2026) -> 91 days -> ₹14,978 (NEVER 17/01/2022 -> ₹2,93,133!)
            Assert.Equal(new DateTime(2026, 3, 31), report.InterestFromDate);
            Assert.Equal(new DateTime(2026, 6, 30), report.InterestToDate);
            Assert.Equal(91, report.InterestDaysToDate);
            Assert.Equal(14978m, report.CalculatedInterestToDate);
            Assert.Equal(400500m + 14978m, report.TotalPayableAsOfToDate);

            // Guarantor full name preserves MiddleName consistently
            var guarantor = Assert.Single(report.Guarantors);
            Assert.Equal("राजू रामचंद्र पाटील", guarantor.Name);
        }

        [Fact]
        public async Task LoanLedger_ComputesTrueOverduePrincipalAndSinceDate_AsOfToDate_AndZeroForClosed()
        {
            using var db = CreateDbContext(nameof(LoanLedger_ComputesTrueOverduePrincipalAndSinceDate_AsOfToDate_AndZeroForClosed));
            await SeedBaseOpeningLoanAsync(db);

            db.LoanInstallmentSchedules.AddRange(
                new LoanInstallmentSchedule { LoanAccountID = 10, InstallmentNo = 1, DueDate = new DateTime(2026, 4, 17), PrincipalAmount = 25000m, InterestAmount = 5000m, TotalAmount = 30000m, Status = "Paid" },
                new LoanInstallmentSchedule { LoanAccountID = 10, InstallmentNo = 2, DueDate = new DateTime(2026, 5, 17), PrincipalAmount = 25000m, InterestAmount = 5000m, TotalAmount = 30000m, Status = "Pending" },
                new LoanInstallmentSchedule { LoanAccountID = 10, InstallmentNo = 3, DueDate = new DateTime(2026, 6, 17), PrincipalAmount = 25000m, InterestAmount = 5000m, TotalAmount = 30000m, Status = "Pending" },
                new LoanInstallmentSchedule { LoanAccountID = 10, InstallmentNo = 4, DueDate = new DateTime(2026, 7, 17), PrincipalAmount = 25000m, InterestAmount = 5000m, TotalAmount = 30000m, Status = "Pending" }
            );
            await db.SaveChangesAsync();

            var controller = CreateController(db, branchId: 1, isHo: true);
            var activeRes = await controller.GetLoanLedger(10, new DateTime(2026, 4, 1), new DateTime(2026, 6, 30));
            var activeReport = Assert.IsType<LoanLedgerReportDto>(Assert.IsType<OkObjectResult>(activeRes.Result).Value);

            // Only installments #2 (17/05/2026) and #3 (17/06/2026) are due <= 30/06/2026 and unpaid
            Assert.Equal(2, activeReport.OverdueInstallmentCount);
            Assert.Equal(50000m, activeReport.OverduePrincipal);
            Assert.Equal(new DateTime(2026, 5, 17), activeReport.OverdueSinceDate);

            // Closed loan must report 0 overdue, 0 interest, and null OverdueSinceDate
            var loan = await db.LoanAccounts.FindAsync(10);
            loan!.Status = "Closed";
            loan.PrincipalBalance = 0m;
            loan.OpeningPrincipalBalance = 0m;
            await db.SaveChangesAsync();

            var closedRes = await controller.GetLoanLedger(10, new DateTime(2026, 4, 1), new DateTime(2026, 6, 30));
            var closedReport = Assert.IsType<LoanLedgerReportDto>(Assert.IsType<OkObjectResult>(closedRes.Result).Value);

            Assert.Equal(0, closedReport.OverdueInstallmentCount);
            Assert.Equal(0m, closedReport.OverduePrincipal);
            Assert.Null(closedReport.OverdueSinceDate);
            Assert.Equal(0m, closedReport.CalculatedInterestToDate);
            Assert.Equal(0, closedReport.InterestDaysToDate);
        }

        [Fact]
        public async Task LoanLedger_IncludesTimestampedToDateTransactions_ExcludesRejectedVouchers_AndSeparatesChargeDebits()
        {
            using var db = CreateDbContext(nameof(LoanLedger_IncludesTimestampedToDateTransactions_ExcludesRejectedVouchers_AndSeparatesChargeDebits));
            await SeedBaseOpeningLoanAsync(db);

            var approvedVoucher = new Voucher { VoucherID = 101, BranchID = 1, VoucherNo = "RV-101", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 6, 30), Status = "Approved" };
            var rejectedVoucher = new Voucher { VoucherID = 102, BranchID = 1, VoucherNo = "RV-102", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 6, 15), Status = "Rejected" };
            var chargeVoucher = new Voucher { VoucherID = 103, BranchID = 1, VoucherNo = "JV-103", VoucherType = "Journal", VoucherDate = new DateTime(2026, 5, 10), Status = "Approved" };
            db.Vouchers.AddRange(approvedVoucher, rejectedVoucher, chargeVoucher);

            // Capitalized recovery charge debit (should go into LoanDisbursement Dr ONLY, NOT RecoveryCharges credit column)
            db.Sec101LegalExpenses.Add(new Sec101LegalExpense
            {
                ExpenseId = 50,
                LoanAccountId = 10,
                ExpenseDate = new DateTime(2026, 5, 10),
                ExpenseType = "Postage",
                PaidTo = "पोस्टेज खर्च",
                Amount = 500m,
                IsDebitedToLoan = true,
                CapitalizeToLoanPrincipal = true,
                IsPrincipalApplied = true,
                VoucherId = 103
            });

            // Rejected collection (must be ignored!)
            db.LoanCollections.Add(new LoanCollection
            {
                LoanCollectionID = 201,
                LoanAccountID = 10,
                BranchID = 1,
                CollectionDate = new DateTime(2026, 6, 15, 11, 0, 0),
                ReceiptNo = "REC-REJ",
                PrincipalCollected = 50000m,
                TotalAmountReceived = 50000m,
                VoucherID = 102
            });

            // Approved collection on toDate with afternoon timestamp (must be INCLUDED!)
            db.LoanCollections.Add(new LoanCollection
            {
                LoanCollectionID = 202,
                LoanAccountID = 10,
                BranchID = 1,
                CollectionDate = new DateTime(2026, 6, 30, 15, 30, 0),
                ReceiptNo = "REC-OK",
                PrincipalCollected = 10000m,
                InterestCollected = 5000m,
                ExpensesCollected = 200m,
                TotalAmountReceived = 15200m,
                VoucherID = 101
            });

            await db.SaveChangesAsync();

            var controller = CreateController(db, branchId: 1, isHo: true);
            var res = await controller.GetLoanLedger(10, new DateTime(2026, 4, 1), new DateTime(2026, 6, 30));
            var report = Assert.IsType<LoanLedgerReportDto>(Assert.IsType<OkObjectResult>(res.Result).Value);

            // 3 rows: Opening (31/03), Postage Charge Debit (10/05), Approved Collection (30/06 15:30). Rejected row excluded!
            Assert.Equal(3, report.Transactions.Count);
            Assert.DoesNotContain(report.Transactions, t => t.ReceiptNo == "REC-REJ");

            var chargeRow = report.Transactions[1];
            Assert.Equal(500m, chargeRow.LoanDisbursement);
            Assert.Equal(0m, chargeRow.RecoveryCharges); // Not duplicated into collection expense column
            Assert.Equal(401000m, chargeRow.Balance);

            var colRow = report.Transactions[2];
            Assert.Equal("REC-OK", colRow.ReceiptNo);
            Assert.Equal(10000m, colRow.PrincipalDeposit);
            Assert.Equal(200m, colRow.RecoveryCharges);
            Assert.Equal(391000m, colRow.Balance); // 400,500 + 500 - 10,000 = 391,000 exact!
        }

        [Fact]
        public async Task LoanLedger_BlocksCrossBranchAccess_ForBranchUsers()
        {
            using var db = CreateDbContext(nameof(LoanLedger_BlocksCrossBranchAccess_ForBranchUsers));
            await SeedBaseOpeningLoanAsync(db); // Loan #10 belongs to Branch 1

            // Branch #2 operator must receive 403 Forbid
            var branch2Controller = CreateController(db, branchId: 2, isHo: false);
            var forbiddenResult = await branch2Controller.GetLoanLedger(10, new DateTime(2026, 4, 1), new DateTime(2026, 6, 30));
            Assert.IsType<ForbidResult>(forbiddenResult.Result);

            // Branch #1 operator can view Branch #1 loan
            var branch1Controller = CreateController(db, branchId: 1, isHo: false);
            var okResult = await branch1Controller.GetLoanLedger(10, new DateTime(2026, 4, 1), new DateTime(2026, 6, 30));
            Assert.IsType<OkObjectResult>(okResult.Result);
        }
    }
}
