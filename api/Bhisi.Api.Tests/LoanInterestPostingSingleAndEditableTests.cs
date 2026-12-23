using System;
using System.Collections.Generic;
using System.Linq;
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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class LoanInterestPostingSingleAndEditableTests
    {
        private static AppDbContext GetInMemoryDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(x => x.Ignore(Microsoft.EntityFrameworkCore.Diagnostics.InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext BuildAdminContext(int branchId = 1, int userId = 1)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString())
            };

            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static async Task<(LoanAccount acc1, LoanAccount acc2)> SeedTwoActiveLoansAsync(AppDbContext db, string interestPostingType = "येणे व्याजावर")
        {
            db.Branches.Add(new Branch { BranchID = 1, BranchName = "मुख्य शाखा", BranchCode = "HQ", DefaultCashLedgerID = 1 });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "26-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "Assets", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "Income", NatureOfGroup = "Income" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 1, GroupID = 1, LedgerCode = "CSH-1", LedgerName = "रोख शिल्लक", AccountType = "Cash In Hand", IsActive = true },
                new Ledger { LedgerID = 115, GroupID = 1, LedgerCode = "LN-REC", LedgerName = "येणे कर्ज व्याज खाते", AccountType = "Asset", IsActive = true },
                new Ledger { LedgerID = 201, GroupID = 1, LedgerCode = "LN-P", LedgerName = "मेंबर कर्ज खाते", AccountType = "Asset", IsActive = true },
                new Ledger { LedgerID = 301, GroupID = 2, LedgerCode = "LN-INT", LedgerName = "कर्ज व्याज उत्पन्न", AccountType = "Income", IsActive = true },
                new Ledger { LedgerID = 305, GroupID = 2, LedgerCode = "LN-PEN", LedgerName = "दंड व्याज उत्पन्न", AccountType = "Income", IsActive = true }
            );
            db.Customers.AddRange(
                new Customer { CustomerID = 10, BranchID = 1, FirstName = "राजेश", LastName = "पाटील" },
                new Customer { CustomerID = 20, BranchID = 1, FirstName = "सुनील", LastName = "जाधव" }
            );
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanType = "मेंबर कर्ज",
                LoanCode = "LN01",
                ShortName = "मेंबर कर्ज",
                LoanLedgerID = 201,
                ReceivableInterestLedgerID = 115,
                InterestLedgerID = 301,
                OverdueInterestLedgerID = 305,
                InterestRate = 12m,
                OverdueInterestRate = 2m,
                InterestPostingType = interestPostingType,
                DurationMonths = 12,
                InstallmentCount = 12,
                IsActive = true
            });

            var acc1 = new LoanAccount
            {
                LoanAccountID = 101,
                BranchID = 1,
                CustomerID = 10,
                LoanRateID = 1,
                LoanAccountNo = "001-LN-00101",
                OpeningDate = new DateTime(2026, 4, 1),
                LoanDisbursementDate = new DateTime(2026, 4, 1),
                PrincipalBalance = 50000m,
                PurePrincipalBalance = 50000m,
                InterestBalance = 0m,
                OverdueInterestBalance = 0m,
                InterestRate = 12m,
                Status = "Active",
                ChargeInterestOnCapitalizedAmount = true
            };

            var acc2 = new LoanAccount
            {
                LoanAccountID = 102,
                BranchID = 1,
                CustomerID = 20,
                LoanRateID = 1,
                LoanAccountNo = "001-LN-00102",
                OpeningDate = new DateTime(2026, 4, 1),
                LoanDisbursementDate = new DateTime(2026, 4, 1),
                PrincipalBalance = 40000m,
                PurePrincipalBalance = 40000m,
                InterestBalance = 0m,
                OverdueInterestBalance = 0m,
                InterestRate = 12m,
                Status = "Active",
                ChargeInterestOnCapitalizedAmount = true
            };

            db.LoanAccounts.AddRange(acc1, acc2);
            await db.SaveChangesAsync();
            return (acc1, acc2);
        }

        [Fact]
        public async Task SingleAccountPost_WithEditedRegularInterest_SeparateAndCapitalize_UpdatesOnlyTargetAccount()
        {
            // Separate Interest mode
            using (var db = GetInMemoryDbContext(nameof(SingleAccountPost_WithEditedRegularInterest_SeparateAndCapitalize_UpdatesOnlyTargetAccount) + "_Sep"))
            {
                var (acc1, acc2) = await SeedTwoActiveLoansAsync(db, "येणे व्याजावर");
                var ctrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };

                var previewRes = await ctrl.PreviewInterestPosting(new LoanInterestPostingRequestDto
                {
                    BranchID = 1,
                    LoanAccountID = acc1.LoanAccountID,
                    PostingDate = new DateTime(2026, 5, 1),
                    PostingMode = "SchemeDefault"
                });
                var previewOk = Assert.IsType<OkObjectResult>(previewRes);
                var previewJson = JsonSerializer.SerializeToElement(previewOk.Value);
                Assert.Equal(1, previewJson.GetProperty("totalAccounts").GetInt32());
                var previewItem = previewJson.GetProperty("items")[0];
                Assert.Equal(previewItem.GetProperty("CalculatedInterest").GetDecimal(), previewItem.GetProperty("OriginalCalculatedInterest").GetDecimal());

                var postRes = await ctrl.PostInterestBatch(new LoanInterestPostingRequestDto
                {
                    BranchID = 1,
                    LoanAccountID = acc1.LoanAccountID,
                    PostingDate = new DateTime(2026, 5, 1),
                    PostingMode = "ForceSeparate",
                    Items = new List<LoanInterestOverrideItemDto>
                    {
                        new LoanInterestOverrideItemDto { LoanAccountID = acc1.LoanAccountID, CalculatedInterest = 750m, CalculatedPenalInterest = 0m }
                    }
                });

                var ok = Assert.IsType<OkObjectResult>(postRes);
                var json = JsonSerializer.SerializeToElement(ok.Value);
                Assert.Equal(1, json.GetProperty("processedCount").GetInt32());
                int voucherId = json.GetProperty("voucherID").GetInt32();
                string voucherNo = json.GetProperty("voucherNo").GetString()!;
                Assert.True(voucherId > 0);
                Assert.False(string.IsNullOrWhiteSpace(voucherNo));

                var savedAcc1 = await db.LoanAccounts.AsNoTracking().FirstAsync(a => a.LoanAccountID == acc1.LoanAccountID);
                var savedAcc2 = await db.LoanAccounts.AsNoTracking().FirstAsync(a => a.LoanAccountID == acc2.LoanAccountID);

                Assert.Equal(50000m, savedAcc1.PrincipalBalance);
                Assert.Equal(750m, savedAcc1.InterestBalance);
                Assert.Equal(40000m, savedAcc2.PrincipalBalance);
                Assert.Equal(0m, savedAcc2.InterestBalance);
                Assert.Null(savedAcc2.LastInstallmentPaidDate);

                var voucher = await db.Vouchers.AsNoTracking().FirstAsync(v => v.VoucherID == voucherId);
                Assert.Equal("Pending", voucher.Status);
                Assert.Equal(750m, voucher.TotalAmount);
                Assert.Contains("001-LN-00101", voucher.Narration);
                Assert.Contains("राजेश पाटील", voucher.Narration);

                var details = await db.VoucherDetails.AsNoTracking().Where(d => d.VoucherID == voucherId).ToListAsync();
                Assert.Equal(750m, details.Where(d => d.DrCr == "Dr").Sum(d => d.Amount));
                Assert.Equal(750m, details.Where(d => d.DrCr == "Cr").Sum(d => d.Amount));
                Assert.All(details, d => Assert.Equal(10, d.CustomerID));

                var audit = await db.AuditLogs.AsNoTracking()
                    .FirstAsync(a => a.Action == "LOAN_INTEREST_POSTING_BATCH" && a.EntityID == voucherNo);
                Assert.Contains(VoucherRollbackAndDeleteService.BatchSnapshotPrefix, audit.Details);
                Assert.Contains("750.00", audit.Details);
            }

            // Capitalize mode
            using (var db = GetInMemoryDbContext(nameof(SingleAccountPost_WithEditedRegularInterest_SeparateAndCapitalize_UpdatesOnlyTargetAccount) + "_Cap"))
            {
                var (acc1, acc2) = await SeedTwoActiveLoansAsync(db, "कर्जावर");
                var ctrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };

                var postRes = await ctrl.PostInterestBatch(new LoanInterestPostingRequestDto
                {
                    BranchID = 1,
                    LoanAccountID = acc1.LoanAccountID,
                    PostingDate = new DateTime(2026, 5, 1),
                    PostingMode = "ForceCapitalize",
                    Items = new List<LoanInterestOverrideItemDto>
                    {
                        new LoanInterestOverrideItemDto { LoanAccountID = acc1.LoanAccountID, CalculatedInterest = 625.50m, CalculatedPenalInterest = 0m }
                    }
                });

                var ok = Assert.IsType<OkObjectResult>(postRes);
                var json = JsonSerializer.SerializeToElement(ok.Value);
                Assert.Equal(1, json.GetProperty("processedCount").GetInt32());

                var savedAcc1 = await db.LoanAccounts.AsNoTracking().FirstAsync(a => a.LoanAccountID == acc1.LoanAccountID);
                var savedAcc2 = await db.LoanAccounts.AsNoTracking().FirstAsync(a => a.LoanAccountID == acc2.LoanAccountID);

                Assert.Equal(50625.50m, savedAcc1.PrincipalBalance);
                Assert.Equal(625.50m, savedAcc1.CapitalizedInterestAmount);
                Assert.Equal(50000m, savedAcc1.PurePrincipalBalance);
                Assert.Equal(40000m, savedAcc2.PrincipalBalance);
            }
        }

        [Fact]
        public async Task SingleAccountPost_ValidatesNegativeAndZero_AndPostsEditedPenalInterest()
        {
            using var db = GetInMemoryDbContext(nameof(SingleAccountPost_ValidatesNegativeAndZero_AndPostsEditedPenalInterest));
            var (acc1, _) = await SeedTwoActiveLoansAsync(db, "येणे व्याजावर");
            var ctrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };

            // Negative rejected
            var negRes = await ctrl.PostInterestBatch(new LoanInterestPostingRequestDto
            {
                BranchID = 1,
                LoanAccountID = acc1.LoanAccountID,
                PostingDate = new DateTime(2026, 5, 1),
                Items = new List<LoanInterestOverrideItemDto>
                {
                    new LoanInterestOverrideItemDto { LoanAccountID = acc1.LoanAccountID, CalculatedInterest = -50m, CalculatedPenalInterest = 0m }
                }
            });
            Assert.IsType<BadRequestObjectResult>(negRes);

            // Zero single-account rejected
            var zeroRes = await ctrl.PostInterestBatch(new LoanInterestPostingRequestDto
            {
                BranchID = 1,
                LoanAccountID = acc1.LoanAccountID,
                PostingDate = new DateTime(2026, 5, 1),
                Items = new List<LoanInterestOverrideItemDto>
                {
                    new LoanInterestOverrideItemDto { LoanAccountID = acc1.LoanAccountID, CalculatedInterest = 0m, CalculatedPenalInterest = 0m }
                }
            });
            Assert.IsType<BadRequestObjectResult>(zeroRes);

            // Edited regular + edited penal succeeds
            var okRes = await ctrl.PostInterestBatch(new LoanInterestPostingRequestDto
            {
                BranchID = 1,
                LoanAccountID = acc1.LoanAccountID,
                PostingDate = new DateTime(2026, 5, 1),
                PostingMode = "ForceSeparate",
                IncludePenalInterest = true,
                Items = new List<LoanInterestOverrideItemDto>
                {
                    new LoanInterestOverrideItemDto { LoanAccountID = acc1.LoanAccountID, CalculatedInterest = 100m, CalculatedPenalInterest = 45m }
                }
            });
            var ok = Assert.IsType<OkObjectResult>(okRes);
            var json = JsonSerializer.SerializeToElement(ok.Value);
            int voucherId = json.GetProperty("voucherID").GetInt32();

            var savedAcc1 = await db.LoanAccounts.AsNoTracking().FirstAsync(a => a.LoanAccountID == acc1.LoanAccountID);
            Assert.Equal(100m, savedAcc1.InterestBalance);
            Assert.Equal(45m, savedAcc1.OverdueInterestBalance);

            var voucher = await db.Vouchers.AsNoTracking().FirstAsync(v => v.VoucherID == voucherId);
            Assert.Equal(145m, voucher.TotalAmount);
            var details = await db.VoucherDetails.AsNoTracking().Where(d => d.VoucherID == voucherId).ToListAsync();
            Assert.Equal(145m, details.Where(d => d.DrCr == "Dr").Sum(d => d.Amount));
            Assert.Equal(145m, details.Where(d => d.DrCr == "Cr").Sum(d => d.Amount));
            Assert.Contains(details, d => d.DrCr == "Cr" && d.LedgerID == 301 && d.Amount == 100m);
            Assert.Contains(details, d => d.DrCr == "Cr" && d.LedgerID == 305 && d.Amount == 45m);
        }

        [Fact]
        public async Task BatchPost_HonorsEditedInterestOverridesAcrossMultipleAccounts()
        {
            using var db = GetInMemoryDbContext(nameof(BatchPost_HonorsEditedInterestOverridesAcrossMultipleAccounts));
            var (acc1, acc2) = await SeedTwoActiveLoansAsync(db, "येणे व्याजावर");
            var ctrl = new LoanAccountsController(db) { ControllerContext = BuildAdminContext() };

            var postRes = await ctrl.PostInterestBatch(new LoanInterestPostingRequestDto
            {
                BranchID = 1,
                PostingDate = new DateTime(2026, 5, 1),
                PostingMode = "ForceSeparate",
                Items = new List<LoanInterestOverrideItemDto>
                {
                    new LoanInterestOverrideItemDto { LoanAccountID = acc1.LoanAccountID, CalculatedInterest = 520m, CalculatedPenalInterest = 0m },
                    new LoanInterestOverrideItemDto { LoanAccountID = acc2.LoanAccountID, CalculatedInterest = 380m, CalculatedPenalInterest = 20m }
                }
            });

            var ok = Assert.IsType<OkObjectResult>(postRes);
            var json = JsonSerializer.SerializeToElement(ok.Value);
            Assert.Equal(2, json.GetProperty("processedCount").GetInt32());
            Assert.Equal(900m, json.GetProperty("totalBatchInterest").GetDecimal());
            Assert.Equal(20m, json.GetProperty("totalBatchPenal").GetDecimal());
            int voucherId = json.GetProperty("voucherID").GetInt32();

            var savedAcc1 = await db.LoanAccounts.AsNoTracking().FirstAsync(a => a.LoanAccountID == acc1.LoanAccountID);
            var savedAcc2 = await db.LoanAccounts.AsNoTracking().FirstAsync(a => a.LoanAccountID == acc2.LoanAccountID);
            Assert.Equal(520m, savedAcc1.InterestBalance);
            Assert.Equal(380m, savedAcc2.InterestBalance);
            Assert.Equal(20m, savedAcc2.OverdueInterestBalance);

            var voucher = await db.Vouchers.AsNoTracking().FirstAsync(v => v.VoucherID == voucherId);
            Assert.Equal(920m, voucher.TotalAmount);
            Assert.Contains("2 खाती संपादित", voucher.Narration);
        }
    }
}
