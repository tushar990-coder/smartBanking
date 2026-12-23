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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class SavingAccountListAsOfDateTests
    {
        private static AppDbContext CreateDbContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"SavingListAsOf_{Guid.NewGuid():N}")
                .Options;
            return new AppDbContext(options);
        }

        private static SavingAccountsController CreateController(AppDbContext db)
        {
            var controller = new SavingAccountsController(db);
            var identity = new ClaimsIdentity(new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1")
            }, "TestAuth");
            controller.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) }
            };
            return controller;
        }

        [Fact]
        public async Task GetSavingAccountMasters_WithExplicitAsOfDate_ReturnsPointInTimeBalancesAndStatus()
        {
            using var db = CreateDbContext();

            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", IsActive = true });
            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupName = "ठेवी", NatureOfGroup = "Liabilities", IsActive = true });
            db.Ledgers.Add(new Ledger { LedgerID = 10, LedgerName = "बचत ठेव", GroupID = 1, AccountType = "Saving", IsActive = true });
            db.SavingInterestSettings.Add(new SavingInterestSetting
            {
                SettingID = 1,
                SchemeCode = "SB01",
                SchemeName = "सर्वसाधारण बचत ठेव",
                InterestRate = 4m,
                MinimumBalance = 500m,
                EffectiveDate = new DateTime(2025, 4, 1),
                LedgerID = 10,
                SavingLiabilityLedgerID = 10
            });
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "राजेश", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "सुनिता", LastName = "जाधव", Status = "Active" }
            );

            // Account A: Legacy opened 2026-03-31 with ₹1,000 opening balance, later closed on 2026-04-25
            db.SavingAccountMasters.AddRange(
                new SavingAccountMaster
                {
                    SavingAccountID = 101,
                    BranchID = 1,
                    CustomerID = 1,
                    SavingSchemeID = 1,
                    LedgerID = 10,
                    AccountNo = "00110100000011",
                    AccountType = "Personal",
                    OpeningDate = new DateTime(2026, 3, 31),
                    OpeningBalance = 1000m,
                    CurrentBalance = 0m,
                    Status = "Closed",
                    ClosingDate = new DateTime(2026, 4, 25),
                    IsLegacyAccount = true
                },
                // Account B: New account opened 2026-04-15 with ₹2,500 deposit
                new SavingAccountMaster
                {
                    SavingAccountID = 102,
                    BranchID = 1,
                    CustomerID = 2,
                    SavingSchemeID = 1,
                    LedgerID = 10,
                    AccountNo = "00110100000022",
                    AccountType = "Personal",
                    OpeningDate = new DateTime(2026, 4, 15),
                    OpeningBalance = 2500m,
                    CurrentBalance = 2500m,
                    Status = "Active",
                    IsLegacyAccount = false
                }
            );

            db.Vouchers.AddRange(
                new Voucher { VoucherID = 1, BranchID = 1, VoucherNo = "REC-SB-10", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 4, 10), TotalAmount = 5000m, Status = "Approved" },
                new Voucher { VoucherID = 2, BranchID = 1, VoucherNo = "REC-SB-PEND", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 4, 12), TotalAmount = 9999m, Status = "Pending" },
                new Voucher { VoucherID = 3, BranchID = 1, VoucherNo = "REC-SB-15", VoucherType = "Receipt", VoucherDate = new DateTime(2026, 4, 15), TotalAmount = 2500m, Status = "Approved" },
                new Voucher { VoucherID = 4, BranchID = 1, VoucherNo = "PAY-SB-20", VoucherType = "Payment", VoucherDate = new DateTime(2026, 4, 20), TotalAmount = 2000m, Status = "Approved" },
                new Voucher { VoucherID = 5, BranchID = 1, VoucherNo = "PAY-SB-CLS", VoucherType = "Payment", VoucherDate = new DateTime(2026, 4, 25), TotalAmount = 4000m, Status = "Approved" }
            );

            db.SavingTransactions.AddRange(
                new SavingTransaction { TransactionID = 1, SavingAccountID = 101, CustomerID = 1, BranchID = 1, TransactionDate = new DateTime(2026, 4, 10), TransactionType = "Deposit", PaymentMode = "Cash", Amount = 5000m, VoucherNo = "REC-SB-10" },
                new SavingTransaction { TransactionID = 2, SavingAccountID = 101, CustomerID = 1, BranchID = 1, TransactionDate = new DateTime(2026, 4, 12), TransactionType = "Deposit", PaymentMode = "Cash", Amount = 9999m, VoucherNo = "REC-SB-PEND" },
                new SavingTransaction { TransactionID = 3, SavingAccountID = 102, CustomerID = 2, BranchID = 1, TransactionDate = new DateTime(2026, 4, 15), TransactionType = "Deposit", PaymentMode = "Cash", Amount = 2500m, VoucherNo = "REC-SB-15" },
                new SavingTransaction { TransactionID = 4, SavingAccountID = 101, CustomerID = 1, BranchID = 1, TransactionDate = new DateTime(2026, 4, 20), TransactionType = "Withdrawal", PaymentMode = "Cash", Amount = 2000m, VoucherNo = "PAY-SB-20" },
                new SavingTransaction { TransactionID = 5, SavingAccountID = 101, CustomerID = 1, BranchID = 1, TransactionDate = new DateTime(2026, 4, 25), TransactionType = "Withdrawal", PaymentMode = "Cash", Amount = 4000m, VoucherNo = "PAY-SB-CLS" }
            );

            db.SavingAccountClosings.Add(new SavingAccountClosing
            {
                ClosingID = 1,
                SavingAccountID = 101,
                CustomerID = 1,
                ClosureDate = new DateTime(2026, 4, 25),
                GrossBalance = 4000m,
                NetPayable = 4000m,
                PaymentMode = "Cash",
                VoucherNo = "PAY-SB-CLS"
            });

            await db.SaveChangesAsync();

            var controller = CreateController(db);

            static List<JsonElement> ParseRows(ActionResult<IEnumerable<object>> result)
            {
                var ok = Assert.IsType<OkObjectResult>(result.Result);
                var json = JsonSerializer.Serialize(ok.Value, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
                return JsonSerializer.Deserialize<List<JsonElement>>(json) ?? new List<JsonElement>();
            }

            // 1) As of 2026-04-05: Only Account A (₹1,000, Active); Account B opened later must be excluded
            var rowsApr05 = ParseRows(await controller.GetSavingAccountMasters(branchId: 1, ignoreSessionCutoff: true, lightweight: true, asOfDate: new DateTime(2026, 4, 5)));
            Assert.Single(rowsApr05);
            Assert.Equal(101, rowsApr05[0].GetProperty("savingAccountID").GetInt32());
            Assert.Equal(1000m, rowsApr05[0].GetProperty("currentBalance").GetDecimal());
            Assert.Equal("Active", rowsApr05[0].GetProperty("status").GetString());

            // 2) As of 2026-04-15: Account A (₹6,000 Active, pending ₹9,999 excluded) + Account B (₹2,500 Active)
            var rowsApr15 = ParseRows(await controller.GetSavingAccountMasters(branchId: 1, ignoreSessionCutoff: true, lightweight: true, asOfDate: new DateTime(2026, 4, 15)));
            Assert.Equal(2, rowsApr15.Count);
            var a15 = rowsApr15.Single(r => r.GetProperty("savingAccountID").GetInt32() == 101);
            var b15 = rowsApr15.Single(r => r.GetProperty("savingAccountID").GetInt32() == 102);
            Assert.Equal(6000m, a15.GetProperty("currentBalance").GetDecimal());
            Assert.Equal("Active", a15.GetProperty("status").GetString());
            Assert.Equal(2500m, b15.GetProperty("currentBalance").GetDecimal());
            Assert.Equal("Active", b15.GetProperty("status").GetString());

            // 3) As of 2026-04-22: Account A (₹4,000, Active) + Account B (₹2,500, Active)
            var rowsApr22 = ParseRows(await controller.GetSavingAccountMasters(branchId: 1, ignoreSessionCutoff: true, lightweight: true, asOfDate: new DateTime(2026, 4, 22)));
            Assert.Equal(2, rowsApr22.Count);
            var a22 = rowsApr22.Single(r => r.GetProperty("savingAccountID").GetInt32() == 101);
            Assert.Equal(4000m, a22.GetProperty("currentBalance").GetDecimal());
            Assert.Equal("Active", a22.GetProperty("status").GetString());

            // 4) As of 2026-04-26: Account A (₹0, Closed — retained for Closed/All list!) + Account B (₹2,500, Active)
            var rowsApr26 = ParseRows(await controller.GetSavingAccountMasters(branchId: 1, ignoreSessionCutoff: true, lightweight: true, asOfDate: new DateTime(2026, 4, 26)));
            Assert.Equal(2, rowsApr26.Count);
            var a26 = rowsApr26.Single(r => r.GetProperty("savingAccountID").GetInt32() == 101);
            Assert.Equal(0m, a26.GetProperty("currentBalance").GetDecimal());
            Assert.Equal("Closed", a26.GetProperty("status").GetString());
        }
    }
}
