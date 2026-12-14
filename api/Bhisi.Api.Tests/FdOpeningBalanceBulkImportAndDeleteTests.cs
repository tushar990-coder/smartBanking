using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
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
    public class FdOpeningBalanceBulkImportAndDeleteTests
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

        private static async Task SeedBaseEnvironmentAsync(AppDbContext db)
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
                IsOpeningBalanceLocked = false
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 48, LedgerCode = "48", LedgerName = "दामदुप्पट ठेव योजना", AccountType = "FD", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 49, LedgerCode = "49", LedgerName = "साधी मुदत ठेव योजना", AccountType = "FD", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 114, LedgerCode = "114", LedgerName = "देणे मुदत ठेव व्याज", AccountType = "Interest Payable", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 158, LedgerCode = "158", LedgerName = "रोख शिल्लक", AccountType = "Cash", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 412, LedgerCode = "412", LedgerName = "आरंभिक शिल्लक स्थलांतर", AccountType = "Migration", GroupID = 2, IsActive = true }
            );

            db.Customers.AddRange(
                new Customer { CustomerID = 101, BranchID = 1, CIFNo = "CIF001722", FirstName = "रामचंद्र", MiddleName = "संभाजी", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 102, BranchID = 1, CIFNo = "CIF000804", FirstName = "भगवान", MiddleName = "दादू", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 103, BranchID = 1, CIFNo = "CIF000883", FirstName = "बळवंत", MiddleName = "ज्ञानू", LastName = "लकुटे", Status = "Active" }
            );

            // Scheme 4: Damduppat 8 Years (Compound / On Interest)
            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 4,
                SchemeCode = "404",
                SchemeName = "दामदुप्पट ठेव योजना 8 वर्षे",
                DurationMonths = 96,
                DurationType = "Months",
                InterestRate = 9.5m,
                InterestType = "Compound",
                InterestPostingMethod = "On Interest",
                InterestCompoundingFrequency = "Quarterly",
                FdLiabilityLedgerID = 48,
                InterestPayableLedgerID = 114,
                IsActive = true
            });

            // Scheme 5: Simple 12 Months (Simple / On Principal)
            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 5,
                SchemeCode = "405",
                SchemeName = "साधी मुदत ठेव 1 वर्ष",
                DurationMonths = 12,
                DurationType = "Months",
                InterestRate = 8.0m,
                InterestType = "Simple",
                InterestPostingMethod = "On Principal",
                FdLiabilityLedgerID = 49,
                InterestPayableLedgerID = 114,
                IsActive = true
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task BulkMigrate_ImportsCompoundAndSimpleReceipts_Assigns14DigitAccounts_AndSyncsGlLedgers()
        {
            using var db = CreateDbContext(nameof(BulkMigrate_ImportsCompoundAndSimpleReceipts_Assigns14DigitAccounts_AndSyncsGlLedgers));
            await SeedBaseEnvironmentAsync(db);

            var controller = new FdAccountsController(db);
            AttachAdmin(controller, new DateTime(2026, 4, 1));

            var req = new BulkMigrateFdRequest
            {
                Items = new List<BulkMigrateFdItemDto>
                {
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1,
                        CustomerID = 101,
                        FdSchemeID = 4,
                        LegacyAccountNumber = "12303",
                        OpeningDate = new DateTime(2019, 5, 30),
                        MaturityDate = new DateTime(2027, 5, 30),
                        DepositAmount = 10000m,
                        InterestRate = 9.5m,
                        DurationType = "Months",
                        DurationValue = 96,
                        MaturityAmount = 20000m,
                        LegacyAccruedInt = 7780m,
                        LastInterestPostingDate = new DateTime(2026, 3, 31)
                    },
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1,
                        CustomerID = 102,
                        FdSchemeID = 4,
                        LegacyAccountNumber = "12304",
                        OpeningDate = new DateTime(2020, 3, 31),
                        MaturityDate = new DateTime(2028, 3, 31),
                        DepositAmount = 1000m,
                        InterestRate = 9.5m,
                        DurationType = "Months",
                        DurationValue = 96,
                        MaturityAmount = 2000m,
                        LegacyAccruedInt = 772m,
                        LastInterestPostingDate = new DateTime(2026, 3, 31)
                    },
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1,
                        CustomerID = 103,
                        FdSchemeID = 5,
                        LegacyAccountNumber = "5001",
                        OpeningDate = new DateTime(2025, 10, 1),
                        MaturityDate = new DateTime(2026, 10, 1),
                        DepositAmount = 25000m,
                        InterestRate = 8.0m,
                        DurationType = "Months",
                        DurationValue = 12,
                        MaturityAmount = 27000m,
                        LegacyAccruedInt = 1000m,
                        LastInterestPostingDate = new DateTime(2026, 3, 31)
                    }
                }
            };

            var actionRes = await controller.BulkMigrateFdAccounts(req);
            var okRes = Assert.IsType<OkObjectResult>(actionRes);
            Assert.NotNull(okRes.Value);

            var accounts = await db.FdAccounts.OrderBy(a => a.FdAccountID).ToListAsync();
            Assert.Equal(3, accounts.Count);
            Assert.All(accounts, a =>
            {
                Assert.True(a.IsLegacyAccount);
                Assert.Equal(14, a.AccountNo.Length);
                Assert.Equal(a.FdAccountID, a.RootFdAccountID);
            });
            Assert.Equal(3, accounts.Select(a => a.AccountNo).Distinct().Count());

            // Verify balanced JV-FD-OP-* vouchers & FdTransactions
            var vouchers = await db.Vouchers.Include(v => v.VoucherDetails).ToListAsync();
            Assert.Equal(3, vouchers.Count);
            Assert.All(vouchers, v =>
            {
                Assert.Equal("Approved", v.Status);
                var dr = v.VoucherDetails!.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
                var cr = v.VoucherDetails!.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
                Assert.Equal(dr, cr);
            });

            // Verify GL Sync:
            // Scheme 4 ("On Interest" Compound, Ledger 48) = (10000 + 7780) + (1000 + 772) = 19552 Cr
            // Scheme 5 ("On Principal" Simple, Ledger 49) = 25000 Cr, Interest Payable (Ledger 114) = 1000 Cr
            var gl48 = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(b => b.BranchID == 1 && b.LedgerID == 48);
            var gl49 = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(b => b.BranchID == 1 && b.LedgerID == 49);
            var gl114 = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(b => b.BranchID == 1 && b.LedgerID == 114);

            Assert.NotNull(gl48);
            Assert.Equal(19552m, gl48!.OpeningBalance);
            Assert.Equal("Cr", gl48.OpeningBalanceType);

            Assert.NotNull(gl49);
            Assert.Equal(25000m, gl49!.OpeningBalance);
            Assert.Equal("Cr", gl49.OpeningBalanceType);

            Assert.NotNull(gl114);
            Assert.Equal(1000m, gl114!.OpeningBalance);
            Assert.Equal("Cr", gl114.OpeningBalanceType);
        }

        [Fact]
        public async Task BulkMigrate_RejectsDuplicateReceiptOrFutureDate_WithZeroPartialInserts()
        {
            using var db = CreateDbContext(nameof(BulkMigrate_RejectsDuplicateReceiptOrFutureDate_WithZeroPartialInserts));
            await SeedBaseEnvironmentAsync(db);

            var controller = new FdAccountsController(db);
            AttachAdmin(controller, new DateTime(2026, 4, 1));

            // 1. Intra-batch duplicate receipt no "12303" under same scheme
            var dupReq = new BulkMigrateFdRequest
            {
                Items = new List<BulkMigrateFdItemDto>
                {
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1, CustomerID = 101, FdSchemeID = 4, LegacyAccountNumber = "12303",
                        OpeningDate = new DateTime(2019, 5, 30), MaturityDate = new DateTime(2027, 5, 30), DepositAmount = 10000m
                    },
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1, CustomerID = 102, FdSchemeID = 4, LegacyAccountNumber = "12303",
                        OpeningDate = new DateTime(2020, 3, 31), MaturityDate = new DateTime(2028, 3, 31), DepositAmount = 5000m
                    }
                }
            };

            var dupRes = await controller.BulkMigrateFdAccounts(dupReq);
            Assert.IsType<BadRequestObjectResult>(dupRes);
            Assert.Equal(0, await db.FdAccounts.CountAsync());

            // 2. Future OpeningDate (> DateTime.Today)
            var futureDate = DateTime.Today.AddDays(30);
            var futureReq = new BulkMigrateFdRequest
            {
                Items = new List<BulkMigrateFdItemDto>
                {
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1, CustomerID = 101, FdSchemeID = 4, LegacyAccountNumber = "12399",
                        OpeningDate = futureDate, MaturityDate = futureDate.AddYears(8), DepositAmount = 10000m
                    }
                }
            };

            var futureRes = await controller.BulkMigrateFdAccounts(futureReq);
            Assert.IsType<BadRequestObjectResult>(futureRes);
            Assert.Equal(0, await db.FdAccounts.CountAsync());
        }

        [Fact]
        public async Task BulkDeleteLegacy_DeletesUntouchedReceipts_ProtectsLienReceipt_AndResyncsGl()
        {
            using var db = CreateDbContext(nameof(BulkDeleteLegacy_DeletesUntouchedReceipts_ProtectsLienReceipt_AndResyncsGl));
            await SeedBaseEnvironmentAsync(db);

            var controller = new FdAccountsController(db);
            AttachAdmin(controller, new DateTime(2026, 4, 1));

            // Import 3 receipts into Scheme 4 (Compound, Ledger 48)
            var importReq = new BulkMigrateFdRequest
            {
                Items = new List<BulkMigrateFdItemDto>
                {
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1, CustomerID = 101, FdSchemeID = 4, LegacyAccountNumber = "12303",
                        OpeningDate = new DateTime(2019, 5, 30), MaturityDate = new DateTime(2027, 5, 30),
                        DepositAmount = 10000m, LegacyAccruedInt = 7780m
                    },
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1, CustomerID = 102, FdSchemeID = 4, LegacyAccountNumber = "12304",
                        OpeningDate = new DateTime(2020, 3, 31), MaturityDate = new DateTime(2028, 3, 31),
                        DepositAmount = 1000m, LegacyAccruedInt = 772m
                    },
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1, CustomerID = 103, FdSchemeID = 4, LegacyAccountNumber = "13052",
                        OpeningDate = new DateTime(2020, 4, 17), MaturityDate = new DateTime(2028, 4, 17),
                        DepositAmount = 5000m, LegacyAccruedInt = 3691m
                    }
                }
            };

            Assert.IsType<OkObjectResult>(await controller.BulkMigrateFdAccounts(importReq));

            var allImported = await db.FdAccounts.OrderBy(a => a.FdAccountID).ToListAsync();
            Assert.Equal(3, allImported.Count);

            // Mark receipt #2 (12304: 1000 + 772 = 1772) as Lien-marked for an active loan
            var lienReceipt = allImported[1];
            lienReceipt.IsLienMarked = true;
            lienReceipt.LienLoanAccountNo = "LN-101";
            await db.SaveChangesAsync();

            // Attempt bulk delete on all 3 receipts
            var delRes = await controller.BulkDeleteLegacyFdAccounts(new BulkDeleteLegacyFdRequest
            {
                FdAccountIds = allImported.Select(a => a.FdAccountID).ToList()
            });

            var okDel = Assert.IsType<OkObjectResult>(delRes);
            Assert.NotNull(okDel.Value);

            // Only the 1 lien-marked receipt must survive!
            var remaining = await db.FdAccounts.ToListAsync();
            Assert.Single(remaining);
            Assert.Equal("12304", remaining[0].LegacyAccountNumber);

            // Orphaned opening vouchers & transactions for the 2 deleted receipts must be cleaned up
            Assert.Single(await db.Vouchers.ToListAsync());

            // GL Ledger 48 must now reflect strictly the remaining receipt (1000 + 772 = 1772 Cr)
            var gl48After = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(b => b.BranchID == 1 && b.LedgerID == 48);
            Assert.NotNull(gl48After);
            Assert.Equal(1772m, gl48After!.OpeningBalance);
            Assert.Equal("Cr", gl48After.OpeningBalanceType);
        }
    }
}
