using System;
using System.Collections.Generic;
using System.Security.Claims;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class LedgerInfoAsOfDateTests
    {
        private static AppDbContext CreateContext(string name)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"{name}_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext BuildHoAdminContext()
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("DefaultBranchID", "1"),
                new Claim("IsHeadOffice", "true")
            };
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static async Task SeedBaseAsync(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "बांबवडे शाखा", BranchType = "Branch", IsActive = true }
            );
            db.AccountGroups.Add(new AccountGroup
            {
                GroupID = 31,
                GroupName = "हातावरील रोख शिल्लक",
                NatureOfGroup = "Assets",
                IsActive = true
            });
            db.Ledgers.Add(new Ledger
            {
                LedgerID = 158,
                GroupID = 31,
                LedgerCode = "158",
                LedgerName = "हाता. रोख शिल्लक मेन शाखा",
                AccountType = "Cash In Hand",
                OpeningBalance = 0m,
                OpeningBalanceType = "Dr",
                IsActive = true
            });
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task GetLedgerInfo_AsOfDate_MatchesDaybookAndReportsLatestBalanceWhenFutureVouchersExist()
        {
            await using var db = CreateContext(nameof(GetLedgerInfo_AsOfDate_MatchesDaybookAndReportsLatestBalanceWhenFutureVouchersExist));
            await SeedBaseAsync(db);

            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1,
                LedgerID = 158,
                FinancialYearID = 1,
                OpeningBalance = 3056503m,
                OpeningBalanceType = "Dr"
            });

            // Approved up to 07/04/2026: Dr 3442985, Cr 2325590 -> 4173898 Dr
            var vApr7 = new Voucher
            {
                VoucherID = 1,
                BranchID = 1,
                VoucherNo = "V-APR7",
                VoucherDate = new DateTime(2026, 4, 7),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 3442985m
            };
            db.Vouchers.Add(vApr7);
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherDetailID = 1, VoucherID = 1, LedgerID = 158, DrCr = "Dr", Amount = 3442985m },
                new VoucherDetail { VoucherDetailID = 2, VoucherID = 1, LedgerID = 158, DrCr = "Cr", Amount = 2325590m }
            );

            // Approved after 07/04/2026 (up to 06/05/2026): Dr 5052081, Cr 9177479 -> 48500 Dr total
            var vMay6 = new Voucher
            {
                VoucherID = 2,
                BranchID = 1,
                VoucherNo = "V-MAY6",
                VoucherDate = new DateTime(2026, 5, 6),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 9177479m
            };
            db.Vouchers.Add(vMay6);
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherDetailID = 3, VoucherID = 2, LedgerID = 158, DrCr = "Dr", Amount = 5052081m },
                new VoucherDetail { VoucherDetailID = 4, VoucherID = 2, LedgerID = 158, DrCr = "Cr", Amount = 9177479m }
            );

            // Pending voucher on 02/04/2026 — must be excluded
            var vPending = new Voucher
            {
                VoucherID = 3,
                BranchID = 1,
                VoucherNo = "V-PEND",
                VoucherDate = new DateTime(2026, 4, 2),
                VoucherType = "Payment",
                Status = "Pending",
                TotalAmount = 570244m
            };
            db.Vouchers.Add(vPending);
            db.VoucherDetails.Add(new VoucherDetail { VoucherDetailID = 5, VoucherID = 3, LedgerID = 158, DrCr = "Cr", Amount = 570244m });

            await db.SaveChangesAsync();

            var ctrl = new LedgersController(db) { ControllerContext = BuildHoAdminContext() };

            // Query as of 07/04/2026
            var resApr7 = await ctrl.GetLedgerInfo(158, branchId: 1, asOfDate: new DateTime(2026, 4, 7));
            using var docApr7 = JsonDocument.Parse(JsonSerializer.Serialize(resApr7.Value));
            Assert.Equal(4173898m, docApr7.RootElement.GetProperty("Balance").GetDecimal());
            Assert.Equal("Dr", docApr7.RootElement.GetProperty("BalanceType").GetString());
            Assert.Equal("2026-04-07", docApr7.RootElement.GetProperty("AsOfDate").GetString());
            Assert.Equal(48500m, docApr7.RootElement.GetProperty("LatestBalance").GetDecimal());
            Assert.Equal("Dr", docApr7.RootElement.GetProperty("LatestBalanceType").GetString());
            Assert.True(docApr7.RootElement.GetProperty("HasFutureVouchers").GetBoolean());

            // Query as of 06/05/2026
            var resMay6 = await ctrl.GetLedgerInfo(158, branchId: 1, asOfDate: new DateTime(2026, 5, 6));
            using var docMay6 = JsonDocument.Parse(JsonSerializer.Serialize(resMay6.Value));
            Assert.Equal(48500m, docMay6.RootElement.GetProperty("Balance").GetDecimal());
            Assert.Equal("Dr", docMay6.RootElement.GetProperty("BalanceType").GetString());
            Assert.False(docMay6.RootElement.GetProperty("HasFutureVouchers").GetBoolean());
        }

        [Fact]
        public async Task GetLedgerInfo_Branch2_DoesNotConfuseBranchIdWithFinancialYearId()
        {
            await using var db = CreateContext(nameof(GetLedgerInfo_Branch2_DoesNotConfuseBranchIdWithFinancialYearId));
            await SeedBaseAsync(db);

            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, LedgerID = 158, FinancialYearID = 1, OpeningBalance = 100000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 2, LedgerID = 158, FinancialYearID = 1, OpeningBalance = 25000m, OpeningBalanceType = "Dr" }
            );
            db.Vouchers.AddRange(
                new Voucher { VoucherID = 1, BranchID = 1, VoucherNo = "B1-1", VoucherDate = new DateTime(2026, 4, 5), VoucherType = "Receipt", Status = "Approved", TotalAmount = 5000m },
                new Voucher { VoucherID = 2, BranchID = 2, VoucherNo = "B2-1", VoucherDate = new DateTime(2026, 4, 5), VoucherType = "Receipt", Status = "Approved", TotalAmount = 3000m }
            );
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherDetailID = 1, VoucherID = 1, LedgerID = 158, DrCr = "Dr", Amount = 5000m },
                new VoucherDetail { VoucherDetailID = 2, VoucherID = 2, LedgerID = 158, DrCr = "Dr", Amount = 3000m }
            );
            await db.SaveChangesAsync();

            var ctrl = new LedgersController(db) { ControllerContext = BuildHoAdminContext() };
            var res = await ctrl.GetLedgerInfo(158, branchId: 2, asOfDate: new DateTime(2026, 4, 7));

            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(res.Value));
            Assert.Equal(28000m, doc.RootElement.GetProperty("Balance").GetDecimal());
            Assert.Equal("Dr", doc.RootElement.GetProperty("BalanceType").GetString());
        }

        [Fact]
        public async Task GetLedgerInfo_ExcludesPendingVouchers()
        {
            await using var db = CreateContext(nameof(GetLedgerInfo_ExcludesPendingVouchers));
            await SeedBaseAsync(db);

            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1,
                LedgerID = 158,
                FinancialYearID = 1,
                OpeningBalance = 50000m,
                OpeningBalanceType = "Dr"
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 1,
                BranchID = 1,
                VoucherNo = "PEND-1",
                VoucherDate = new DateTime(2026, 4, 7),
                VoucherType = "Payment",
                Status = "Pending",
                TotalAmount = 12000m
            });
            db.VoucherDetails.Add(new VoucherDetail { VoucherDetailID = 1, VoucherID = 1, LedgerID = 158, DrCr = "Cr", Amount = 12000m });
            await db.SaveChangesAsync();

            var ctrl = new LedgersController(db) { ControllerContext = BuildHoAdminContext() };
            var res = await ctrl.GetLedgerInfo(158, branchId: 1, asOfDate: new DateTime(2026, 4, 7));

            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(res.Value));
            Assert.Equal(50000m, doc.RootElement.GetProperty("Balance").GetDecimal());
            Assert.Equal(50000m, doc.RootElement.GetProperty("LatestBalance").GetDecimal());
            Assert.False(doc.RootElement.GetProperty("HasFutureVouchers").GetBoolean());
        }

        private static async Task SeedPaymentScenarioAsync(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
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
                new AccountGroup { GroupID = 31, GroupName = "हातावरील रोख शिल्लक", NatureOfGroup = "Assets", IsActive = true },
                new AccountGroup { GroupID = 32, GroupName = "बँकेतील शिल्लक", NatureOfGroup = "Assets", IsActive = true },
                new AccountGroup { GroupID = 34, GroupName = "बचत खाते", ParentGroupID = 32, NatureOfGroup = "Assets", IsActive = true }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 158, GroupID = 31, LedgerCode = "158", LedgerName = "हाता. रोख शिल्लक मेन शाखा", AccountType = "Cash In Hand", OpeningBalance = 0m, OpeningBalanceType = "Dr", IsActive = true },
                new Ledger { LedgerID = 174, GroupID = 34, LedgerCode = "174", LedgerName = "बँक ऑफ महाराष्ट्र", AccountType = "Bank Account", OpeningBalance = 0m, OpeningBalanceType = "Dr", IsActive = true }
            );
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1,
                LedgerID = 158,
                FinancialYearID = 1,
                OpeningBalance = 3056503m,
                OpeningBalanceType = "Dr"
            });

            // Approved 07/04/2026 -> net cash = 41,73,898 Dr
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 1,
                BranchID = 1,
                VoucherNo = "V-APR7",
                VoucherDate = new DateTime(2026, 4, 7),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 3442985m
            });
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherDetailID = 1, VoucherID = 1, LedgerID = 158, DrCr = "Dr", Amount = 3442985m },
                new VoucherDetail { VoucherDetailID = 2, VoucherID = 1, LedgerID = 158, DrCr = "Cr", Amount = 2325590m }
            );

            // Approved 06/05/2026 -> net cash overall drops to 48,500 Dr
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 2,
                BranchID = 1,
                VoucherNo = "V-MAY6",
                VoucherDate = new DateTime(2026, 5, 6),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 9177479m
            });
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherDetailID = 3, VoucherID = 2, LedgerID = 158, DrCr = "Dr", Amount = 5052081m },
                new VoucherDetail { VoucherDetailID = 4, VoucherID = 2, LedgerID = 158, DrCr = "Cr", Amount = 9177479m }
            );
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task PostVoucher_BackdatedPayment_ChecksCashAsOfVoucherDate_SucceedsWhenAsOfCashSufficient()
        {
            await using var db = CreateContext(nameof(PostVoucher_BackdatedPayment_ChecksCashAsOfVoucherDate_SucceedsWhenAsOfCashSufficient));
            await SeedPaymentScenarioAsync(db);

            var ctrl = new VouchersController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = BuildHoAdminContext()
            };

            var voucher = new Voucher
            {
                BranchID = 1,
                VoucherNo = "AUTO",
                VoucherDate = new DateTime(2026, 4, 7),
                VoucherType = "Payment",
                Narration = "Bank deposit from cash",
                TotalAmount = 100000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 158, DrCr = "Cr", Amount = 100000m },
                    new VoucherDetail { LedgerID = 174, DrCr = "Dr", Amount = 100000m }
                }
            };

            var res = await ctrl.PostVoucher(voucher);
            var created = Assert.IsType<CreatedAtActionResult>(res.Result);
            var saved = Assert.IsType<Voucher>(created.Value);
            Assert.Equal("Pending", saved.Status);
        }

        [Fact]
        public async Task PostVoucher_PaymentExceedingAsOfDateCash_Returns400WithMessage()
        {
            await using var db = CreateContext(nameof(PostVoucher_PaymentExceedingAsOfDateCash_Returns400WithMessage));
            await SeedPaymentScenarioAsync(db);

            var ctrl = new VouchersController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = BuildHoAdminContext()
            };

            var voucher = new Voucher
            {
                BranchID = 1,
                VoucherNo = "AUTO",
                VoucherDate = new DateTime(2026, 4, 7),
                VoucherType = "Payment",
                Narration = "Excess cash payment",
                TotalAmount = 5000000m,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 158, DrCr = "Cr", Amount = 5000000m },
                    new VoucherDetail { LedgerID = 174, DrCr = "Dr", Amount = 5000000m }
                }
            };

            var res = await ctrl.PostVoucher(voucher);
            var badReq = Assert.IsType<BadRequestObjectResult>(res.Result);
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(badReq.Value));
            var msg = doc.RootElement.GetProperty("message").GetString() ?? string.Empty;
            Assert.True(msg.Contains("07/04/2026") || msg.Contains("07-04-2026"), $"Unexpected date format in: {msg}");
            Assert.True(msg.Contains("4,173,898") || msg.Contains("41,73,898"), $"Unexpected balance format in: {msg}");
        }
    }
}
