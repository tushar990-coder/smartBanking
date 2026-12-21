using System;
using System.Security.Claims;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class FdAccountKhatavaniModalTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"FdAccountKhatavani_{Guid.NewGuid()}")
                .Options;
            return new AppDbContext(options);
        }

        private static ReportsController CreateController(AppDbContext db)
        {
            var ctrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1")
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

        private static async Task SeedCommonAsync(AppDbContext db)
        {
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.Customers.Add(new Customer
            {
                CustomerID = 100,
                BranchID = 1,
                HomeBranchID = 1,
                CIFNo = "CIF001556",
                FirstName = "देवरज",
                MiddleName = "सुनील",
                LastName = "खोत",
                Status = "Active",
                IsDeleted = false
            });
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task GetFdAccountKhatavani_OnInterestScheme_CapitalizesInterestIntoCombinedBalance()
        {
            using var db = CreateContext();
            await SeedCommonAsync(db);

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeCode = "FD005",
                SchemeName = "दामदुप्पट ठेव योजना",
                InterestRate = 10m,
                DurationMonths = 94,
                InterestType = "Maturity",
                InterestPostingMethod = "On Interest"
            });

            db.Vouchers.AddRange(
                new Voucher { VoucherID = 10, BranchID = 1, VoucherNo = "REC-FD-001", VoucherDate = new DateTime(2019, 4, 3), VoucherType = "Receipt", Status = "Approved", TotalAmount = 5000m },
                new Voucher { VoucherID = 11, BranchID = 1, VoucherNo = "JV-FD-CAP-001", VoucherDate = new DateTime(2026, 3, 31), VoucherType = "Journal", Status = "Approved", TotalAmount = 4899m }
            );

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 501,
                BranchID = 1,
                CustomerID = 100,
                FdSchemeID = 1,
                AccountNo = "001-405-0000004-1",
                ReceiptNo = "4",
                LegacyAccountNumber = "4",
                OpeningDate = new DateTime(2019, 4, 3),
                MaturityDate = new DateTime(2027, 2, 3),
                DepositAmount = 5000m,
                InterestRate = 10m,
                MaturityAmount = 10560m,
                Status = "Active"
            });

            db.FdTransactions.AddRange(
                new FdTransaction { FdTransactionID = 1, FdAccountID = 501, VoucherID = 10, TransactionDate = new DateTime(2019, 4, 3), TransactionType = "Opening", DebitCredit = "Cr", Amount = 5000m },
                new FdTransaction { FdTransactionID = 2, FdAccountID = 501, VoucherID = 11, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "Interest_Capitalized", DebitCredit = "Cr", Amount = 4899m }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var res = await ctrl.GetFdAccountKhatavani(501);

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = JsonSerializer.Serialize(ok.Value);
            using var doc = JsonDocument.Parse(json);

            Assert.True(doc.RootElement.GetProperty("isOnInterest").GetBoolean());
            Assert.Equal("On Interest", doc.RootElement.GetProperty("interestPostingMethod").GetString());
            Assert.Equal(5000m, doc.RootElement.GetProperty("closingPrincipalBalance").GetDecimal());
            Assert.Equal(4899m, doc.RootElement.GetProperty("closingInterestBalance").GetDecimal());
            Assert.Equal(9899m, doc.RootElement.GetProperty("closingCombinedBalance").GetDecimal());
        }

        [Fact]
        public async Task GetFdAccountKhatavani_OnPrincipalScheme_KeepsPrincipalIntactAndTracksInterestSeparately()
        {
            using var db = CreateContext();
            await SeedCommonAsync(db);

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 2,
                SchemeCode = "FD001",
                SchemeName = "१ वर्ष मुदतबंद ठेव",
                InterestRate = 9m,
                DurationMonths = 12,
                InterestType = "Maturity",
                InterestPostingMethod = "On Principal"
            });

            db.Vouchers.AddRange(
                new Voucher { VoucherID = 20, BranchID = 1, VoucherNo = "REC-FD-002", VoucherDate = new DateTime(2025, 11, 8), VoucherType = "Receipt", Status = "Approved", TotalAmount = 40000m },
                new Voucher { VoucherID = 21, BranchID = 1, VoucherNo = "JV-FD-INT-002", VoucherDate = new DateTime(2026, 3, 31), VoucherType = "Journal", Status = "Approved", TotalAmount = 1411m }
            );

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 502,
                BranchID = 1,
                CustomerID = 100,
                FdSchemeID = 2,
                AccountNo = "001-401-0000022-1",
                ReceiptNo = "230423",
                OpeningDate = new DateTime(2025, 11, 8),
                MaturityDate = new DateTime(2026, 12, 8),
                DepositAmount = 40000m,
                InterestRate = 9m,
                MaturityAmount = 43600m,
                Status = "Active"
            });

            db.FdTransactions.AddRange(
                new FdTransaction { FdTransactionID = 11, FdAccountID = 502, VoucherID = 20, TransactionDate = new DateTime(2025, 11, 8), TransactionType = "Opening", DebitCredit = "Cr", Amount = 40000m },
                new FdTransaction { FdTransactionID = 12, FdAccountID = 502, VoucherID = 21, TransactionDate = new DateTime(2026, 3, 31), TransactionType = "Accrual", DebitCredit = "Cr", Amount = 1411m }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);
            var res = await ctrl.GetFdAccountKhatavani(502);

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = JsonSerializer.Serialize(ok.Value);
            using var doc = JsonDocument.Parse(json);

            Assert.False(doc.RootElement.GetProperty("isOnInterest").GetBoolean());
            Assert.Equal("On Principal", doc.RootElement.GetProperty("interestPostingMethod").GetString());
            Assert.Equal(40000m, doc.RootElement.GetProperty("closingPrincipalBalance").GetDecimal());
            Assert.Equal(1411m, doc.RootElement.GetProperty("closingInterestBalance").GetDecimal());
        }
    }
}
