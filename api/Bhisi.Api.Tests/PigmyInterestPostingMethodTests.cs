using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Security.Claims;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Bhisi.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class PigmyInterestPostingMethodTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"PigmyInterestPosting_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateAdminControllerContext()
        {
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1")
            };
            var identity = new ClaimsIdentity(claims, "TestAuth");
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) }
            };
        }

        private static async Task<(PigmyScheme scheme, PigmyAccount account)> SeedPigmyAsync(
            AppDbContext db,
            string postingMethod,
            int? payableLedgerId = 303)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "ठेवी", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 2, GroupName = "व्याज खर्च", NatureOfGroup = "Expenses" },
                new AccountGroup { GroupID = 3, GroupName = "रोकड व बँक", NatureOfGroup = "Assets" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 301, LedgerName = "पिग्मी ठेव", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 302, LedgerName = "पिग्मी व्याज खर्च", GroupID = 2, AccountType = "Expense", IsActive = true },
                new Ledger { LedgerID = 303, LedgerName = "देणे पिग्मी व्याज", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 304, LedgerName = "हातातील रोख शिल्लक", GroupID = 3, AccountType = "Cash in Hand", IsActive = true }
            );

            db.Customers.Add(new Customer
            {
                CustomerID = 50,
                BranchID = 1,
                HomeBranchID = 1,
                CIFNo = "CIF000050",
                FirstName = "सुरेश",
                LastName = "कुलकर्णी",
                Status = "Active",
                IsDeleted = false
            });

            var scheme = new PigmyScheme
            {
                PigmySchemeID = 10,
                SchemeCode = "1",
                SchemeName = postingMethod == "ProvisionToPayable" ? "पिग्मी तरतूद योजना" : "पिग्मी मुद्दल जमा योजना",
                InterestRate = 6.0m,
                DurationMonths = 12,
                TenureDays = 365,
                InterestDaysInYear = 365,
                InterestCalculationMethod = "Flat (फ्लॅट)",
                InterestPostingFrequency = "Yearly",
                InterestPostingMethod = postingMethod,
                Status = "Active",
                PigmyLiabilityLedgerID = 301,
                InterestExpenseLedgerID = 302,
                InterestPayableLedgerID = payableLedgerId,
                Slabs = new List<PigmySchemeInterestSlab>
                {
                    new PigmySchemeInterestSlab
                    {
                        FromDays = 0,
                        ToDays = 365,
                        InterestRate = 6.0m,
                        PenaltyRate = 0m,
                        IsActive = true
                    }
                }
            };
            db.PigmySchemes.Add(scheme);

            db.PigmyAgents.Add(new PigmyAgent
            {
                PigmyAgentID = 1,
                BranchID = 1,
                AgentName = "महेश प्रतिनिधी",
                Username = "AG001",
                Status = "Active"
            });

            var account = new PigmyAccount
            {
                PigmyAccountID = 100,
                BranchID = 1,
                CustomerID = 50,
                PigmySchemeID = 10,
                PigmyAgentID = 1,
                AccountNo = "PG-001-0001",
                OpeningDate = new DateTime(2025, 4, 1),
                EffectiveStartDate = new DateTime(2025, 4, 1),
                MaturityDate = new DateTime(2026, 4, 1),
                TotalDepositedAmount = 10000m,
                Status = "Active"
            };
            db.PigmyAccounts.Add(account);

            await db.SaveChangesAsync();
            return (scheme, account);
        }

        [Fact]
        public async Task PostInterest_CapitalizeToPrincipal_CreditsLiabilityAndIncreasesBalance()
        {
            using var db = CreateContext();
            var (_, account) = await SeedPigmyAsync(db, "CapitalizeToPrincipal");

            var controller = new PigmyInterestController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            var result = await controller.PostInterest(new PigmyInterestController.PostInterestRequest
            {
                StartDate = new DateTime(2025, 4, 1),
                EndDate = new DateTime(2026, 3, 31),
                PostingDate = new DateTime(2026, 3, 31),
                BranchId = 1
            });

            Assert.IsType<OkObjectResult>(result);

            var updatedAccount = await db.PigmyAccounts.FindAsync(account.PigmyAccountID);
            Assert.NotNull(updatedAccount);
            Assert.True(updatedAccount!.TotalDepositedAmount > 10000m);

            var log = await db.PigmyInterestLogs.SingleAsync();
            Assert.Equal("Principal", log.PostingTarget);
            Assert.Equal(updatedAccount.TotalDepositedAmount - 10000m, log.InterestAmount);

            var voucher = await db.Vouchers.Include(v => v.VoucherDetails).SingleAsync();
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 302 && d.DrCr == "Dr" && d.Amount == log.InterestAmount);
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 301 && d.DrCr == "Cr" && d.Amount == log.InterestAmount);

            var txn = await db.PigmyTransactions.SingleAsync();
            Assert.Equal("INTEREST", txn.TransactionType);
            Assert.Equal(log.InterestAmount, txn.CrAmount);
        }

        [Fact]
        public async Task PostInterest_ProvisionToPayable_CreditsPayableWithCustomerId_LeavesPrincipalUnchanged_AndClosureDoesNotDoubleCount()
        {
            using var db = CreateContext();
            var (_, account) = await SeedPigmyAsync(db, "ProvisionToPayable", payableLedgerId: 303);

            var controller = new PigmyInterestController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            var result = await controller.PostInterest(new PigmyInterestController.PostInterestRequest
            {
                StartDate = new DateTime(2025, 4, 1),
                EndDate = new DateTime(2026, 3, 31),
                PostingDate = new DateTime(2026, 3, 31),
                BranchId = 1
            });

            Assert.IsType<OkObjectResult>(result);

            var updatedAccount = await db.PigmyAccounts
                .Include(a => a.PigmyScheme)
                .SingleAsync(a => a.PigmyAccountID == account.PigmyAccountID);
            Assert.Equal(10000m, updatedAccount.TotalDepositedAmount);

            var log = await db.PigmyInterestLogs.SingleAsync();
            Assert.Equal("Payable", log.PostingTarget);
            Assert.True(log.InterestAmount > 0m);

            var voucher = await db.Vouchers.Include(v => v.VoucherDetails).SingleAsync();
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 302 && d.DrCr == "Dr" && d.Amount == log.InterestAmount);
            Assert.Contains(voucher.VoucherDetails, d => d.LedgerID == 303 && d.CustomerID == 50 && d.DrCr == "Cr" && d.Amount == log.InterestAmount);
            Assert.DoesNotContain(voucher.VoucherDetails, d => d.LedgerID == 301);

            var txn = await db.PigmyTransactions.SingleAsync();
            Assert.Equal("INTEREST_PROVISION", txn.TransactionType);
            Assert.Equal(0m, txn.CrAmount);
            Assert.Equal(10000m, txn.BalanceAmount);

            voucher.Status = "Approved";
            await db.SaveChangesAsync();

            var closureController = new PigmyClosureController(db);
            var method = typeof(PigmyClosureController).GetMethod(
                "GetPigmyPostedInterestContextAsync",
                BindingFlags.NonPublic | BindingFlags.Instance);
            Assert.NotNull(method);

            var task = (Task<(decimal CapitalizedInterest, decimal ProvisionedInterest)>)method!.Invoke(
                closureController,
                new object[] { updatedAccount })!;
            var (capitalized, provisioned) = await task;

            Assert.Equal(0m, capitalized);
            Assert.Equal(log.InterestAmount, provisioned);
        }

        [Fact]
        public async Task ProvisionToPayable_WithoutPayableLedger_IsRejectedInSchemeMasterAndPosting()
        {
            using var db = CreateContext();
            await SeedPigmyAsync(db, "ProvisionToPayable", payableLedgerId: null);

            var schemeController = new PigmySchemesController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            var createRes = await schemeController.PostPigmyScheme(new PigmyScheme
            {
                SchemeName = "अपूर्ण तरतूद योजना",
                InterestRate = 6m,
                DurationMonths = 12,
                InterestPostingMethod = "ProvisionToPayable",
                PigmyLiabilityLedgerID = 301,
                InterestExpenseLedgerID = 302,
                InterestPayableLedgerID = null
            });
            Assert.IsType<BadRequestObjectResult>(createRes.Result);

            var interestController = new PigmyInterestController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            var postRes = await interestController.PostInterest(new PigmyInterestController.PostInterestRequest
            {
                StartDate = new DateTime(2025, 4, 1),
                EndDate = new DateTime(2026, 3, 31),
                PostingDate = new DateTime(2026, 3, 31),
                BranchId = 1
            });
            Assert.IsType<BadRequestObjectResult>(postRes);
        }

        [Fact]
        public async Task Rollback_ProvisionToPayableVoucher_PreservesPrincipalAndDeletesProvisionTxn()
        {
            using var db = CreateContext();
            var (_, account) = await SeedPigmyAsync(db, "ProvisionToPayable", payableLedgerId: 303);

            var interestController = new PigmyInterestController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            var postRes = await interestController.PostInterest(new PigmyInterestController.PostInterestRequest
            {
                StartDate = new DateTime(2025, 4, 1),
                EndDate = new DateTime(2026, 3, 31),
                PostingDate = new DateTime(2026, 3, 31),
                BranchId = 1
            });
            Assert.IsType<OkObjectResult>(postRes);

            var voucher = await db.Vouchers.SingleAsync();
            var rollbackSvc = new VoucherRollbackAndDeleteService(db);
            var delRes = await rollbackSvc.DeleteVoucherWithRollbackAsync(
                voucher.VoucherID,
                new VoucherDeleteRequestContext
                {
                    UserId = 1,
                    Username = "admin",
                    UserRole = "Admin",
                    UserBranchId = 1,
                    IsHeadOfficeAdmin = true,
                    Reason = "चुकीच्या तारखेची तरतूद रद्द"
                });

            Assert.True(delRes.Success, delRes.Message);

            var refreshedAcc = await db.PigmyAccounts.FindAsync(account.PigmyAccountID);
            Assert.NotNull(refreshedAcc);
            Assert.Equal(10000m, refreshedAcc!.TotalDepositedAmount);
            Assert.Empty(await db.PigmyInterestLogs.ToListAsync());
            Assert.Empty(await db.PigmyTransactions.ToListAsync());
        }

        [Fact]
        public async Task CloseAccount_WithPartialProvisionAndAdditionalInterest_SplitsDrPayableAndDrExpense()
        {
            using var db = CreateContext();
            await SeedPigmyAsync(db, "ProvisionToPayable", payableLedgerId: 303);

            // Seed ₹300 approved standing provision for customer #50
            db.Vouchers.Add(new Voucher
            {
                BranchID = 1,
                VoucherNo = "VCH-INT-20260331-0001",
                VoucherDate = new DateTime(2026, 3, 31),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 300m,
                Narration = "पिग्मी देणे व्याज तरतूद",
                CreatedBy = 1,
                CreatedOn = DateTime.Now,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 302, DrCr = "Dr", Amount = 300m },
                    new VoucherDetail { LedgerID = 303, CustomerID = 50, DrCr = "Cr", Amount = 300m }
                }
            });
            await db.SaveChangesAsync();

            var closureController = new PigmyClosureController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            // Close with ₹450 total payable interest (₹300 standing provision + ₹150 current expense)
            var closeRes = await closureController.CloseAccount(new PigmyClosureController.ClosureRequest
            {
                AccountNo = "PG-001-0001",
                BranchId = 1,
                ClosureDate = new DateTime(2026, 7, 15),
                PaymentMode = "Cash",
                CustomPenaltyAmount = 0m,
                CustomInterestAmount = 450m,
                InterestDebitMode = "Auto",
                OverrideReason = "तपासणी"
            });

            Assert.IsType<OkObjectResult>(closeRes);

            var cloVoucher = await db.Vouchers
                .Include(v => v.VoucherDetails)
                .SingleAsync(v => v.VoucherNo.StartsWith("VCH-CLO-"));

            decimal totalDr = cloVoucher.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
            decimal totalCr = cloVoucher.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
            Assert.Equal(totalDr, totalCr);
            Assert.Equal(10450m, totalDr);

            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 301 && d.DrCr == "Dr" && d.Amount == 10000m);
            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 303 && d.CustomerID == 50 && d.DrCr == "Dr" && d.Amount == 300m);
            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 302 && d.DrCr == "Dr" && d.Amount == 150m);
            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 304 && d.DrCr == "Cr" && d.Amount == 10450m);
        }

        [Fact]
        public async Task CloseAccount_WithExcessProvision_DebitsFullProvisionAndCreditsExpenseReversal()
        {
            using var db = CreateContext();
            var (_, account) = await SeedPigmyAsync(db, "ProvisionToPayable", payableLedgerId: 303);

            // Seed ₹300 approved standing provision for customer #50
            db.Vouchers.Add(new Voucher
            {
                BranchID = 1,
                VoucherNo = "VCH-INT-20260331-0001",
                VoucherDate = new DateTime(2026, 3, 31),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 300m,
                Narration = "पिग्मी देणे व्याज तरतूद",
                CreatedBy = 1,
                CreatedOn = DateTime.Now,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 302, DrCr = "Dr", Amount = 300m },
                    new VoucherDetail { LedgerID = 303, CustomerID = 50, DrCr = "Cr", Amount = 300m }
                }
            });
            await db.SaveChangesAsync();

            var closureController = new PigmyClosureController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            // Premature close where payable interest is only ₹200 (₹100 excess provision must reverse to Cr Expense!)
            var closeRes = await closureController.CloseAccount(new PigmyClosureController.ClosureRequest
            {
                AccountNo = "PG-001-0001",
                BranchId = 1,
                ClosureDate = new DateTime(2026, 3, 31),
                PaymentMode = "Cash",
                CustomPenaltyAmount = 0m,
                CustomInterestAmount = 200m,
                InterestDebitMode = "Auto",
                OverrideReason = "मुदतपूर्व बंद"
            });

            Assert.IsType<OkObjectResult>(closeRes);

            var cloVoucher = await db.Vouchers
                .Include(v => v.VoucherDetails)
                .SingleAsync(v => v.VoucherNo.StartsWith("VCH-CLO-"));

            decimal totalDr = cloVoucher.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
            decimal totalCr = cloVoucher.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
            Assert.Equal(10300m, totalDr);
            Assert.Equal(10300m, totalCr);

            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 303 && d.CustomerID == 50 && d.DrCr == "Dr" && d.Amount == 300m);
            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 302 && d.DrCr == "Cr" && d.Amount == 100m);
            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 304 && d.DrCr == "Cr" && d.Amount == 10200m);

            // Once approved, customer's standing payable balance must be ₹0.00!
            cloVoucher.Status = "Approved";
            await db.SaveChangesAsync();

            var loadedAcc = await db.PigmyAccounts.Include(a => a.PigmyScheme).SingleAsync(a => a.PigmyAccountID == account.PigmyAccountID);
            var method = typeof(PigmyClosureController).GetMethod("GetPigmyPostedInterestContextAsync", BindingFlags.NonPublic | BindingFlags.Instance)!;
            var (_, remainingProvisioned) = await (Task<(decimal, decimal)>)method.Invoke(closureController, new object[] { loadedAcc })!;
            Assert.Equal(0m, remainingProvisioned);
        }

        [Fact]
        public async Task PigmyKhatavani_ShowsMarathiProvisionLabel_AndTotalProvisionedInterest()
        {
            using var db = CreateContext();
            var (_, account) = await SeedPigmyAsync(db, "ProvisionToPayable", payableLedgerId: 303);

            db.PigmyTransactions.Add(new PigmyTransaction
            {
                PigmyAccountID = account.PigmyAccountID,
                TransactionDate = new DateTime(2025, 4, 1),
                ValueDate = new DateTime(2025, 4, 1),
                TransactionType = "OPENING_BALANCE",
                DrAmount = 0m,
                CrAmount = 10000m,
                BalanceAmount = 10000m,
                Narration = "आरंभीची शिल्लक",
                PostedOn = new DateTime(2025, 4, 1)
            });
            await db.SaveChangesAsync();

            var interestController = new PigmyInterestController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };
            await interestController.PostInterest(new PigmyInterestController.PostInterestRequest
            {
                StartDate = new DateTime(2025, 4, 1),
                EndDate = new DateTime(2026, 3, 31),
                PostingDate = new DateTime(2026, 3, 31),
                BranchId = 1
            });

            using var cache = new MemoryCache(new MemoryCacheOptions());
            var reportsController = new ReportsController(db, cache)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            var khatavaniAction = await reportsController.GetPigmyKhatavani(
                account.PigmyAccountID,
                new DateTime(2025, 4, 1),
                new DateTime(2026, 4, 1));

            var ok = Assert.IsType<OkObjectResult>(khatavaniAction.Result);
            var dto = Assert.IsType<PigmyKhatavaniReportDto>(ok.Value);

            Assert.Equal("ProvisionToPayable", dto.InterestPostingMethod);
            Assert.True(dto.TotalProvisionedInterest > 0m);
            Assert.Equal(10000m, dto.ClosingBalance);
            Assert.Contains(dto.Transactions, t =>
                t.TransactionType == "INTEREST_PROVISION" &&
                t.Particulars.Contains("देणे व्याज तरतूद") &&
                !t.Particulars.StartsWith("INTEREST_PROVISION"));
        }

        [Fact]
        public async Task MigrateAccount_WithOpeningPayableInterest_IntegratesWithClosureSplitAndZeroesPayable()
        {
            using var db = CreateContext();
            await SeedPigmyAsync(db, "ProvisionToPayable", payableLedgerId: 303);

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            await db.SaveChangesAsync();

            var accountsController = new PigmyAccountsController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            var migrateRes = await accountsController.MigrateAccount(new PigmyOpenAccountDto
            {
                CustomerID = 50,
                BranchID = 1,
                PigmySchemeID = 10,
                PigmyAgentID = 1,
                LegacyAccountNumber = "LEG-OP-1",
                OpeningDate = new DateTime(2025, 4, 1),
                AsOfDate = new DateTime(2026, 3, 31),
                FinancialYear = "2025-26",
                OpeningBalance = 10000m,
                OpeningPayableInterest = 300m
            });

            var created = Assert.IsType<CreatedAtActionResult>(migrateRes.Result);
            var migratedAcc = Assert.IsType<PigmyAccount>(created.Value);
            Assert.Equal(10000m, migratedAcc.TotalDepositedAmount);

            var ob = await db.PigmyOpeningBalances.SingleAsync(o => o.PigmyAccountID == migratedAcc.PigmyAccountID);
            Assert.Equal(10000m, ob.MigratedBalanceAmount);
            Assert.Equal(300m, ob.OpeningPayableInterest);

            // Principal passbook transaction must NOT include opening payable interest
            var opTxn = await db.PigmyTransactions.SingleAsync(t => t.PigmyAccountID == migratedAcc.PigmyAccountID);
            Assert.Equal(10000m, opTxn.CrAmount);
            Assert.Equal(10000m, opTxn.BalanceAmount);

            var closureController = new PigmyClosureController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            var closeRes = await closureController.CloseAccount(new PigmyClosureController.ClosureRequest
            {
                AccountNo = migratedAcc.AccountNo,
                BranchId = 1,
                ClosureDate = new DateTime(2026, 7, 15),
                PaymentMode = "Cash",
                CustomPenaltyAmount = 0m,
                CustomInterestAmount = 450m,
                InterestDebitMode = "Auto",
                OverrideReason = "तपासणी"
            });

            Assert.IsType<OkObjectResult>(closeRes);

            var cloVoucher = await db.Vouchers
                .Include(v => v.VoucherDetails)
                .SingleAsync(v => v.VoucherNo.StartsWith("VCH-CLO-"));

            decimal totalDr = cloVoucher.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
            decimal totalCr = cloVoucher.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
            Assert.Equal(10450m, totalDr);
            Assert.Equal(10450m, totalCr);

            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 303 && d.CustomerID == 50 && d.DrCr == "Dr" && d.Amount == 300m);
            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 302 && d.DrCr == "Dr" && d.Amount == 150m);
            Assert.Contains(cloVoucher.VoucherDetails, d => d.LedgerID == 304 && d.DrCr == "Cr" && d.Amount == 10450m);

            cloVoucher.Status = "Approved";
            await db.SaveChangesAsync();

            var loadedAcc = await db.PigmyAccounts
                .Include(a => a.PigmyScheme)
                .SingleAsync(a => a.PigmyAccountID == migratedAcc.PigmyAccountID);
            var method = typeof(PigmyClosureController).GetMethod("GetPigmyPostedInterestContextAsync", BindingFlags.NonPublic | BindingFlags.Instance)!;
            var (_, remainingProvisioned) = await (Task<(decimal, decimal)>)method.Invoke(closureController, new object[] { loadedAcc })!;
            Assert.Equal(0m, remainingProvisioned);
        }

        [Fact]
        public async Task ImportPigmyOpeningBalances_WithOpeningPayableInterest_SavesAndValidatesPayableLedger()
        {
            using var db = CreateContext();
            await SeedPigmyAsync(db, "ProvisionToPayable", payableLedgerId: 303);

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            await db.SaveChangesAsync();

            var accountsController = new PigmyAccountsController(db)
            {
                ControllerContext = CreateAdminControllerContext()
            };

            var importRes = await accountsController.ImportPigmyOpeningBalances(new PigmyOpeningImportRequestDto
            {
                BranchID = 1,
                FinancialYear = "2025-26",
                AsOfDate = new DateTime(2026, 3, 31),
                Rows = new List<PigmyOpeningImportRowDto>
                {
                    new PigmyOpeningImportRowDto
                    {
                        RowNumber = 2,
                        CustomerID = 50,
                        PigmySchemeID = 10,
                        PigmyAgentID = 1,
                        LegacyAccountNumber = "IMP-PAY-1",
                        OpeningDate = new DateTime(2025, 4, 1),
                        AsOfDate = new DateTime(2026, 3, 31),
                        OpeningBalance = 8000m,
                        OpeningPayableInterest = 250m,
                        DailyDepositAmount = 100m,
                        FinancialYear = "2025-26"
                    }
                }
            });

            Assert.IsType<OkObjectResult>(importRes);

            var importedAcc = await db.PigmyAccounts.SingleAsync(a => a.LegacyAccountNumber == "IMP-PAY-1");
            Assert.Equal(8000m, importedAcc.TotalDepositedAmount);

            var ob = await db.PigmyOpeningBalances.SingleAsync(o => o.PigmyAccountID == importedAcc.PigmyAccountID);
            Assert.Equal(250m, ob.OpeningPayableInterest);

            using var cache = new MemoryCache(new MemoryCacheOptions());
            var reportsController = new ReportsController(db, cache)
            {
                ControllerContext = CreateAdminControllerContext()
            };
            var khatavaniAction = await reportsController.GetPigmyKhatavani(
                importedAcc.PigmyAccountID,
                new DateTime(2025, 4, 1),
                new DateTime(2026, 4, 1));
            var ok = Assert.IsType<OkObjectResult>(khatavaniAction.Result);
            var dto = Assert.IsType<PigmyKhatavaniReportDto>(ok.Value);
            Assert.Equal(250m, dto.TotalProvisionedInterest);

            // Missing payable ledger on a ProvisionToPayable scheme must be rejected during Excel import
            db.PigmySchemes.Add(new PigmyScheme
            {
                PigmySchemeID = 11,
                SchemeCode = "2",
                SchemeName = "अपूर्ण तरतूद आयात योजना",
                InterestRate = 6.0m,
                DurationMonths = 12,
                TenureDays = 365,
                InterestDaysInYear = 365,
                InterestPostingMethod = "ProvisionToPayable",
                Status = "Active",
                PigmyLiabilityLedgerID = 301,
                InterestExpenseLedgerID = 302,
                InterestPayableLedgerID = null
            });
            await db.SaveChangesAsync();

            var badImportRes = await accountsController.ImportPigmyOpeningBalances(new PigmyOpeningImportRequestDto
            {
                BranchID = 1,
                FinancialYear = "2025-26",
                AsOfDate = new DateTime(2026, 3, 31),
                Rows = new List<PigmyOpeningImportRowDto>
                {
                    new PigmyOpeningImportRowDto
                    {
                        RowNumber = 2,
                        CustomerID = 50,
                        PigmySchemeID = 11,
                        PigmyAgentID = 1,
                        LegacyAccountNumber = "IMP-BAD-1",
                        OpeningBalance = 5000m,
                        OpeningPayableInterest = 100m
                    }
                }
            });

            Assert.IsType<BadRequestObjectResult>(badImportRes);
        }
    }
}
