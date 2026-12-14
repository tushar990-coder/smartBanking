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
    public class FdClosureTodaySummaryAndPaginationTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"FdClosureTodaySummary_{Guid.NewGuid():N}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static void AttachAdmin(ControllerBase controller, DateTime bizDate, int branchId = 1)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "ho_admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("IsHeadOffice", "true"),
                new Claim("BusinessDate", bizDate.ToString("yyyy-MM-dd"))
            };
            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestJwt"));
            controller.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = principal }
            };
        }

        [Fact]
        public async Task ClosureTodaySummary_AggregatesCashBankRenewals_ExcludesRejectedAndSchemeLedgers()
        {
            using var db = CreateContext();
            var bizDate = DateTime.Today;

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "दुसरी शाखा", IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 12, GroupID = 2, LedgerCode = "12", LedgerName = "मुदत ठेव देयता", AccountType = "Fixed Deposit", IsActive = true },
                new Ledger { LedgerID = 23, GroupID = 3, LedgerCode = "23", LedgerName = "देणे मुदत ठेव व्याज", AccountType = "Payable", IsActive = true },
                new Ledger { LedgerID = 51, GroupID = 5, LedgerCode = "51", LedgerName = "हातातील रोख शिल्लक", AccountType = "Cash", IsActive = true },
                new Ledger { LedgerID = 61, GroupID = 5, LedgerCode = "61", LedgerName = "जिल्हा बँक चालू खाते", AccountType = "Bank Accounts", IsActive = true },
                new Ledger { LedgerID = 132, GroupID = 6, LedgerCode = "132", LedgerName = "मुदत ठेव व्याज खर्च", AccountType = "Expenses", IsActive = true }
            );

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeName = "वार्षिक मुदत ठेव",
                SchemeCode = "FD01",
                InterestRate = 9m,
                DurationMonths = 12,
                FdLiabilityLedgerID = 12,
                InterestPayableLedgerID = 23,
                InterestExpenseLedgerID = 132,
                PrematurePenaltyLedgerID = 132
            });

            db.Customers.Add(new Customer
            {
                CustomerID = 101,
                BranchID = 1,
                CIFNo = "CIF000101",
                FirstName = "शामराव",
                LastName = "सुर्वे",
                Status = "Active"
            });

            // FD 1: Closed today via Cash (10,900)
            // FD 2: Premature closed today via Bank (20,500 net + 300 reversal Cr to scheme ledger 132 which must be excluded!)
            // FD 3: Renewed today (Full Roll -> Cr to FD Liability ledger 12 which must be excluded from cash/bank!)
            // FD 4: Renewed child FD opened today
            // FD 5: Branch 2 Cash closure (15,000) -> must be isolated from Branch 1
            // FD 6: Rejected voucher closure -> must be ignored
            db.FdAccounts.AddRange(
                new FdAccount { FdAccountID = 1, BranchID = 1, CustomerID = 101, FdSchemeID = 1, AccountNo = "00100300000011", LegacyAccountNumber = "101", OpeningDate = bizDate.AddYears(-1), MaturityDate = bizDate, DepositAmount = 10000m, MaturityAmount = 10900m, InterestRate = 9m, Status = "Closed" },
                new FdAccount { FdAccountID = 2, BranchID = 1, CustomerID = 101, FdSchemeID = 1, AccountNo = "00100300000022", LegacyAccountNumber = "102", OpeningDate = bizDate.AddMonths(-8), MaturityDate = bizDate.AddMonths(4), DepositAmount = 20000m, MaturityAmount = 21800m, InterestRate = 9m, Status = "Closed" },
                new FdAccount { FdAccountID = 3, BranchID = 1, CustomerID = 101, FdSchemeID = 1, AccountNo = "00100300000033", LegacyAccountNumber = "103", OpeningDate = bizDate.AddYears(-1), MaturityDate = bizDate, DepositAmount = 30000m, MaturityAmount = 32700m, InterestRate = 9m, Status = "Renewed" },
                new FdAccount { FdAccountID = 4, BranchID = 1, CustomerID = 101, FdSchemeID = 1, AccountNo = "00100300000044", LegacyAccountNumber = "104", ParentFdAccountID = 3, RenewalCycleNo = 1, OpeningDate = bizDate, MaturityDate = bizDate.AddYears(1), DepositAmount = 32700m, MaturityAmount = 35643m, InterestRate = 9m, Status = "Active" },
                new FdAccount { FdAccountID = 5, BranchID = 2, CustomerID = 101, FdSchemeID = 1, AccountNo = "00200300000055", LegacyAccountNumber = "205", OpeningDate = bizDate.AddYears(-1), MaturityDate = bizDate, DepositAmount = 15000m, MaturityAmount = 15000m, InterestRate = 9m, Status = "Closed" },
                new FdAccount { FdAccountID = 6, BranchID = 1, CustomerID = 101, FdSchemeID = 1, AccountNo = "00100300000066", LegacyAccountNumber = "106", OpeningDate = bizDate.AddYears(-1), MaturityDate = bizDate, DepositAmount = 12000m, MaturityAmount = 12900m, InterestRate = 9m, Status = "Active" }
            );

            db.Vouchers.AddRange(
                new Voucher { VoucherID = 501, BranchID = 1, VoucherNo = "PAY-FD-CLOSE-1", VoucherDate = bizDate, VoucherType = "Payment", Status = "Posted", TotalAmount = 10900m },
                new Voucher { VoucherID = 502, BranchID = 1, VoucherNo = "PAY-FD-PRECLOSE-2", VoucherDate = bizDate, VoucherType = "Payment", Status = "Pending", TotalAmount = 20800m },
                new Voucher { VoucherID = 503, BranchID = 1, VoucherNo = "JV-FD-REN-3", VoucherDate = bizDate, VoucherType = "Journal", Status = "Pending", TotalAmount = 32700m },
                new Voucher { VoucherID = 505, BranchID = 2, VoucherNo = "PAY-FD-CLOSE-5", VoucherDate = bizDate, VoucherType = "Payment", Status = "Posted", TotalAmount = 15000m },
                new Voucher { VoucherID = 506, BranchID = 1, VoucherNo = "PAY-FD-CLOSE-6", VoucherDate = bizDate, VoucherType = "Payment", Status = "Rejected", TotalAmount = 12900m }
            );

            db.VoucherDetails.AddRange(
                // Voucher 501: Cash closure 10,900
                new VoucherDetail { VoucherDetailID = 1, VoucherID = 501, LedgerID = 12, DrCr = "Dr", Amount = 10000m },
                new VoucherDetail { VoucherDetailID = 2, VoucherID = 501, LedgerID = 132, DrCr = "Dr", Amount = 900m },
                new VoucherDetail { VoucherDetailID = 3, VoucherID = 501, LedgerID = 51, DrCr = "Cr", Amount = 10900m },

                // Voucher 502: Bank premature closure 20,500 + 300 reversal Cr to ledger 132 (scheme expense reversal)
                new VoucherDetail { VoucherDetailID = 4, VoucherID = 502, LedgerID = 12, DrCr = "Dr", Amount = 20000m },
                new VoucherDetail { VoucherDetailID = 5, VoucherID = 502, LedgerID = 23, DrCr = "Dr", Amount = 800m },
                new VoucherDetail { VoucherDetailID = 6, VoucherID = 502, LedgerID = 61, DrCr = "Cr", Amount = 20500m },
                new VoucherDetail { VoucherDetailID = 7, VoucherID = 502, LedgerID = 132, DrCr = "Cr", Amount = 300m },

                // Voucher 503: Full-roll renewal JV (Cr to FD Liability 12 -> must NOT inflate todayBank!)
                new VoucherDetail { VoucherDetailID = 8, VoucherID = 503, LedgerID = 12, DrCr = "Dr", Amount = 30000m },
                new VoucherDetail { VoucherDetailID = 9, VoucherID = 503, LedgerID = 132, DrCr = "Dr", Amount = 2700m },
                new VoucherDetail { VoucherDetailID = 10, VoucherID = 503, LedgerID = 12, DrCr = "Cr", Amount = 32700m },

                // Voucher 505: Branch 2 cash closure
                new VoucherDetail { VoucherDetailID = 11, VoucherID = 505, LedgerID = 12, DrCr = "Dr", Amount = 15000m },
                new VoucherDetail { VoucherDetailID = 12, VoucherID = 505, LedgerID = 51, DrCr = "Cr", Amount = 15000m },

                // Voucher 506: Rejected voucher
                new VoucherDetail { VoucherDetailID = 13, VoucherID = 506, LedgerID = 12, DrCr = "Dr", Amount = 12900m },
                new VoucherDetail { VoucherDetailID = 14, VoucherID = 506, LedgerID = 51, DrCr = "Cr", Amount = 12900m }
            );

            db.FdTransactions.AddRange(
                new FdTransaction { FdTransactionID = 1, BranchID = 1, FdAccountID = 1, VoucherID = 501, TransactionDate = bizDate, TransactionType = "Payout", DebitCredit = "Dr", Amount = 10000m },
                new FdTransaction { FdTransactionID = 2, BranchID = 1, FdAccountID = 2, VoucherID = 502, TransactionDate = bizDate, TransactionType = "Premature_Close", DebitCredit = "Dr", Amount = 20000m },
                new FdTransaction { FdTransactionID = 3, BranchID = 1, FdAccountID = 3, VoucherID = 503, TransactionDate = bizDate, TransactionType = "Renewal", DebitCredit = "Dr", Amount = 30000m },
                new FdTransaction { FdTransactionID = 4, BranchID = 2, FdAccountID = 5, VoucherID = 505, TransactionDate = bizDate, TransactionType = "Payout", DebitCredit = "Dr", Amount = 15000m },
                new FdTransaction { FdTransactionID = 5, BranchID = 1, FdAccountID = 6, VoucherID = 506, TransactionDate = bizDate, TransactionType = "Payout", DebitCredit = "Dr", Amount = 12000m }
            );

            await db.SaveChangesAsync();

            var controller = new FdAccountsController(db);
            AttachAdmin(controller, bizDate, branchId: 1);

            var actionResult = await controller.GetClosureTodaySummary(branchId: 1, date: bizDate);
            var ok = Assert.IsType<OkObjectResult>(actionResult.Result);
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            var root = doc.RootElement;

            Assert.Equal(10900m, root.GetProperty("todayCash").GetDecimal());
            Assert.Equal(20500m, root.GetProperty("todayBank").GetDecimal());
            Assert.Equal(2, root.GetProperty("todayClosureCount").GetInt32());
            Assert.Equal(1, root.GetProperty("todayRenewalCount").GetInt32());
            Assert.Equal(3, root.GetProperty("totalClosedOrRenewedCount").GetInt32());
        }

        [Fact]
        public async Task GetFdAccounts_ClosedOnlyPaginationAndSearch_ReturnsExpectedRowsAndTotalHeader()
        {
            using var db = CreateContext();
            var bizDate = DateTime.Today;

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", IsActive = true });
            db.FdSchemes.Add(new FdScheme { FdSchemeID = 1, SchemeName = "मुदत ठेव", SchemeCode = "FD01", InterestRate = 9m, DurationMonths = 12 });
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "राजेश", MiddleName = "निवृत्ती", LastName = "कांबळे", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "युवराज", MiddleName = "शशिकांत", LastName = "शिंदे", Status = "Active" }
            );

            db.FdAccounts.AddRange(
                new FdAccount { FdAccountID = 10, BranchID = 1, CustomerID = 1, FdSchemeID = 1, AccountNo = "00100300000101", LegacyAccountNumber = "1451", OpeningDate = bizDate.AddYears(-1), MaturityDate = bizDate, DepositAmount = 10000m, Status = "Active" },
                new FdAccount { FdAccountID = 11, BranchID = 1, CustomerID = 1, FdSchemeID = 1, AccountNo = "00100300000102", LegacyAccountNumber = "1452", OpeningDate = bizDate.AddYears(-1), MaturityDate = bizDate, DepositAmount = 15000m, Status = "Closed", ModifiedDate = bizDate.AddDays(-2) },
                new FdAccount { FdAccountID = 12, BranchID = 1, CustomerID = 2, FdSchemeID = 1, AccountNo = "00100300000103", LegacyAccountNumber = "1455", OpeningDate = bizDate.AddYears(-1), MaturityDate = bizDate, DepositAmount = 25000m, Status = "Renewed", ModifiedDate = bizDate.AddDays(-1) },
                new FdAccount { FdAccountID = 13, BranchID = 1, CustomerID = 2, FdSchemeID = 1, AccountNo = "00100300000104", LegacyAccountNumber = "1499", OpeningDate = bizDate.AddYears(-1), MaturityDate = bizDate, DepositAmount = 35000m, Status = "Closed", ModifiedDate = bizDate }
            );
            await db.SaveChangesAsync();

            var controller = new FdAccountsController(db);
            AttachAdmin(controller, bizDate, branchId: 1);

            // 1) Page 1 with pageSize = 2 on closedOnly=true -> total 3 closed/renewed accounts, ordered by ModifiedDate DESC (IDs 13, 12)
            var pagedRes = await controller.GetFdAccounts(
                branchId: 1,
                light: true,
                closedOnly: true,
                page: 1,
                pageSize: 2);
            var pagedOk = Assert.IsType<OkObjectResult>(pagedRes.Result);
            Assert.Equal("3", controller.Response.Headers["X-Total-Count"].ToString());

            using (var doc = JsonDocument.Parse(JsonSerializer.Serialize(pagedOk.Value)))
            {
                var arr = doc.RootElement;
                Assert.Equal(2, arr.GetArrayLength());
                Assert.Equal(13, arr[0].GetProperty("FdAccountID").GetInt32());
                Assert.Equal("युवराज शशिकांत शिंदे", arr[0].GetProperty("CustomerName").GetString());
                Assert.Equal(12, arr[1].GetProperty("FdAccountID").GetInt32());
            }

            // Single GetFdAccount also includes full 3-part MiddleName
            var singleRes = await controller.GetFdAccount(10);
            var singleOk = Assert.IsType<OkObjectResult>(singleRes.Result);
            using (var singleDoc = JsonDocument.Parse(JsonSerializer.Serialize(singleOk.Value)))
            {
                Assert.Equal("राजेश निवृत्ती कांबळे", singleDoc.RootElement.GetProperty("CustomerName").GetString());
            }

            // 2) Search by legacy receipt number "1455" -> strictly 1 match (ID 12)
            var searchRes = await controller.GetFdAccounts(
                branchId: 1,
                light: true,
                closedOnly: true,
                search: "1455",
                page: 1,
                pageSize: 10);
            var searchOk = Assert.IsType<OkObjectResult>(searchRes.Result);
            Assert.Equal("1", controller.Response.Headers["X-Total-Count"].ToString());

            using (var doc = JsonDocument.Parse(JsonSerializer.Serialize(searchOk.Value)))
            {
                var arr = doc.RootElement;
                Assert.Equal(1, arr.GetArrayLength());
                Assert.Equal(12, arr[0].GetProperty("FdAccountID").GetInt32());
            }

            // 3) activeOnly=true -> strictly 1 active FD (ID 10)
            var activeRes = await controller.GetFdAccounts(
                branchId: 1,
                light: true,
                activeOnly: true);
            var activeOk = Assert.IsType<OkObjectResult>(activeRes.Result);
            using (var doc = JsonDocument.Parse(JsonSerializer.Serialize(activeOk.Value)))
            {
                var arr = doc.RootElement;
                Assert.Equal(1, arr.GetArrayLength());
                Assert.Equal(10, arr[0].GetProperty("FdAccountID").GetInt32());
            }
        }
    }
}
