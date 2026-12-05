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
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class FdPrematureInterestReversalAndCashDaybookTests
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

        private static async Task SeedYadravStyleEnvironmentAsync(AppDbContext db, DateTime businessDate, int? penaltyLedgerId = 48)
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
                IsActive = true
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "मालमत्ता", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "देयता", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "खर्च", NatureOfGroup = "Expenses" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 46, LedgerCode = "46", LedgerName = "सेव्हिंग ठेव", AccountType = "Saving Deposit", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 48, LedgerCode = "48", LedgerName = "मुदत बंद ठेव", AccountType = "Fixed Deposit", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 114, LedgerCode = "114", LedgerName = "देणे मुदत बंद ठेव व्याज", AccountType = "Interest Payable", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 158, LedgerCode = "158", LedgerName = "हाता. रोख शिल्लक मेन शाखा", AccountType = "Cash", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 333, LedgerCode = "333", LedgerName = "मुदतठेवीवरील व्याज", AccountType = "Expenses", GroupID = 3, IsActive = true },
                new Ledger { LedgerID = 201, LedgerCode = "201", LedgerName = "वैयक्तिक कर्ज", AccountType = "Loan", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 1, LedgerCode = "1", LedgerName = "सभासद भाग", AccountType = "Share Capital", GroupID = 2, IsActive = true }
            );
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchID = 1,
                LedgerID = 158,
                FinancialYearID = 1,
                OpeningBalance = 100000m,
                OpeningBalanceType = "Dr"
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 1120,
                BranchID = 1,
                CIFNo = "CIF001120",
                FirstName = "बापू",
                LastName = "आळते",
                Status = "Active"
            });
            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 500,
                AccountNo = "00110100001120",
                CustomerID = 1120,
                BranchID = 1,
                LedgerID = 46,
                CurrentBalance = 6467m,
                OpeningBalance = 6467m,
                Status = "Active",
                OpeningDate = new DateTime(2025, 4, 1)
            });
            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeCode = "FD-12M",
                SchemeName = "मुदतबंद ठेव 12 महीने",
                DurationMonths = 12,
                InterestRate = 9.5m,
                PrematureInterestRate = 6.5m,
                InterestType = "Simple",
                InterestPostingMethod = "On Principal",
                FdLiabilityLedgerID = 48,
                InterestPayableLedgerID = 114,
                InterestExpenseLedgerID = 333,
                PrematurePenaltyLedgerID = penaltyLedgerId, // Deliberately test invalid 48 = FD Liability!
                IsActive = true
            });
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 78,
                BranchID = 1,
                CustomerID = 1120,
                FdSchemeID = 1,
                AccountNo = "001-401-0000103-5",
                LegacyAccountNumber = "499",
                OpeningDate = new DateTime(2025, 7, 14),
                MaturityDate = new DateTime(2026, 8, 18),
                DepositAmount = 33500m,
                InterestRate = 9.5m,
                LegacyAccruedInt = 2267m,
                IsLegacyAccount = true,
                Status = "Active"
            });
            db.CustomerOpeningBalances.AddRange(
                new CustomerOpeningBalance { CustomerID = 1120, BranchID = 1, LedgerID = 48, BalanceType = "Cr", Amount = 33500m, SourceModule = "FD" },
                new CustomerOpeningBalance { CustomerID = 1120, BranchID = 1, LedgerID = 114, BalanceType = "Cr", Amount = 2267m, SourceModule = "FD" }
            );
            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task PrematureClose_TransferToSaving_PostsExact4LineReversal_AndIgnoresInvalidPenaltyLedger48()
        {
            using var db = CreateDbContext(nameof(PrematureClose_TransferToSaving_PostsExact4LineReversal_AndIgnoresInvalidPenaltyLedger48));
            var closureDate = new DateTime(2026, 4, 22);
            await SeedYadravStyleEnvironmentAsync(db, closureDate, penaltyLedgerId: 48);

            var fdCtrl = new FdAccountsController(db);
            AttachAdmin(fdCtrl, closureDate);

            // Execute Premature Close with Transfer to Saving (recalculated premature interest = ₹2,063 -> net payout ₹35,563, reversal ₹204)
            var res = await fdCtrl.PrematureClose(78, closureDate, new FdClosureRequest
            {
                ClosureDate = closureDate,
                PaymentMode = "Transfer",
                SavingAccountID = 500,
                IsManualAmountOverride = true,
                CustomAccruedInterest = 2063m,
                ManualOverrideReason = "याद्रव 22/04/2026 मुदतपूर्व बंद",
                InterestDebitMode = "Split"
            });
            Assert.IsType<OkObjectResult>(res);

            var voucher = await db.Vouchers.Include(v => v.VoucherDetails)
                .SingleAsync(v => v.VoucherNo == "JV-FD-PRECLOSE-001-401-0000103-5");

            Assert.Equal("Journal", voucher.VoucherType);
            Assert.Equal(35767m, voucher.TotalAmount);
            Assert.Equal(4, voucher.VoucherDetails!.Count);

            // Dr 1: मुदत ठेव = 33,500
            Assert.Equal(33500m, voucher.VoucherDetails.Where(d => d.LedgerID == 48 && d.DrCr == "Dr").Sum(d => d.Amount));
            // Dr 2: देणे मुदत ठेव व्याज = 2,267
            Assert.Equal(2267m, voucher.VoucherDetails.Where(d => d.LedgerID == 114 && d.DrCr == "Dr").Sum(d => d.Amount));
            // Cr 1: सेव्हिंग ठेव = 35,563
            Assert.Equal(35563m, voucher.VoucherDetails.Where(d => d.LedgerID == 46 && d.DrCr == "Cr").Sum(d => d.Amount));
            // Cr 2: मुदत ठेवीवरील व्याज = 204 (NOT corrupted into Ledger 48!)
            Assert.Equal(204m, voucher.VoucherDetails.Where(d => d.LedgerID == 333 && d.DrCr == "Cr").Sum(d => d.Amount));
            Assert.Equal(0m, voucher.VoucherDetails.Where(d => d.LedgerID == 48 && d.DrCr == "Cr").Sum(d => d.Amount));
            Assert.Equal(0m, voucher.VoucherDetails.Where(d => d.LedgerID == 333 && d.DrCr == "Dr").Sum(d => d.Amount));
        }

        [Fact]
        public async Task PrematureClose_SameExpenseAndReversalLedger_AutoNetsRedundantGrossDrCrIntoSingleCr57()
        {
            using var db = CreateDbContext(nameof(PrematureClose_SameExpenseAndReversalLedger_AutoNetsRedundantGrossDrCrIntoSingleCr57));
            var closureDate = new DateTime(2026, 4, 22);
            await SeedYadravStyleEnvironmentAsync(db, closureDate, penaltyLedgerId: null);

            // Replicate Yadrav Vch #685: Principal 50,000, Posted 1,064, Recalc 1,007 -> operator submits gross Dr 1,007 + Cr 1,064 on same ledger 333
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 108,
                BranchID = 1,
                CustomerID = 1120,
                FdSchemeID = 1,
                AccountNo = "001-403-0000138-9",
                OpeningDate = new DateTime(2026, 1, 6),
                MaturityDate = new DateTime(2031, 2, 6),
                DepositAmount = 50000m,
                InterestRate = 9.5m,
                LegacyAccruedInt = 1064m,
                IsLegacyAccount = true,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var fdCtrl = new FdAccountsController(db);
            AttachAdmin(fdCtrl, closureDate);

            var res = await fdCtrl.PrematureClose(108, closureDate, new FdClosureRequest
            {
                ClosureDate = closureDate,
                PaymentMode = "Transfer",
                SavingAccountID = 500,
                IsManualAmountOverride = true,
                CustomAccruedInterest = 1007m,
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 1064m,
                ExpenseInterestDebitAmount = 1007m,
                ReversePostedInterestAmount = 1064m
            });
            Assert.IsType<OkObjectResult>(res);

            var voucher = await db.Vouchers.Include(v => v.VoucherDetails)
                .SingleAsync(v => v.VoucherNo == "JV-FD-PRECLOSE-001-403-0000138-9");

            Assert.Equal(51064m, voucher.TotalAmount);
            Assert.Contains("57", voucher.Narration ?? "");
            Assert.DoesNotContain("1064", voucher.Narration ?? "");
            Assert.Equal(4, voucher.VoucherDetails!.Count);
            Assert.Equal(50000m, voucher.VoucherDetails.Where(d => d.LedgerID == 48 && d.DrCr == "Dr").Sum(d => d.Amount));
            Assert.Equal(1064m, voucher.VoucherDetails.Where(d => d.LedgerID == 114 && d.DrCr == "Dr").Sum(d => d.Amount));
            Assert.Equal(51007m, voucher.VoucherDetails.Where(d => d.LedgerID == 46 && d.DrCr == "Cr").Sum(d => d.Amount));
            Assert.Equal(57m, voucher.VoucherDetails.Where(d => d.LedgerID == 333 && d.DrCr == "Cr").Sum(d => d.Amount));
            Assert.Equal(0m, voucher.VoucherDetails.Where(d => d.LedgerID == 333 && d.DrCr == "Dr").Sum(d => d.Amount));
        }

        [Fact]
        public async Task PrematureClose_CashMode_DaybookAndCashBookShow100PercentCashWithExactNetClosingBalance()
        {
            using var db = CreateDbContext(nameof(PrematureClose_CashMode_DaybookAndCashBookShow100PercentCashWithExactNetClosingBalance));
            var closureDate = new DateTime(2026, 4, 22);
            await SeedYadravStyleEnvironmentAsync(db, closureDate, penaltyLedgerId: 48);

            var fdCtrl = new FdAccountsController(db);
            AttachAdmin(fdCtrl, closureDate);

            var res = await fdCtrl.PrematureClose(78, closureDate, new FdClosureRequest
            {
                ClosureDate = closureDate,
                PaymentMode = "Cash",
                IsManualAmountOverride = true,
                CustomAccruedInterest = 2063m,
                InterestDebitMode = "Split"
            });
            Assert.IsType<OkObjectResult>(res);

            // Verify CBS Dual Linked Cash Vouchers (PAY-FD-PRECLOSE + REC-FD-PRECLOSE-REV linked via RelatedVoucherID)
            var payVoucher = await db.Vouchers.Include(v => v.VoucherDetails)
                .SingleAsync(v => v.VoucherNo == "PAY-FD-PRECLOSE-001-401-0000103-5");
            var revVoucher = await db.Vouchers.Include(v => v.VoucherDetails)
                .SingleAsync(v => v.VoucherNo == "REC-FD-PRECLOSE-REV-001-401-0000103-5");

            Assert.Equal("Payment", payVoucher.VoucherType);
            Assert.Equal(35767m, payVoucher.TotalAmount);
            Assert.Equal(revVoucher.VoucherID, payVoucher.RelatedVoucherID);
            Assert.Equal(33500m, payVoucher.VoucherDetails!.Where(d => d.LedgerID == 48 && d.DrCr == "Dr").Sum(d => d.Amount));
            Assert.Equal(2267m, payVoucher.VoucherDetails!.Where(d => d.LedgerID == 114 && d.DrCr == "Dr").Sum(d => d.Amount));
            Assert.Equal(35767m, payVoucher.VoucherDetails!.Where(d => d.LedgerID == 158 && d.DrCr == "Cr").Sum(d => d.Amount));

            Assert.Equal("Receipt", revVoucher.VoucherType);
            Assert.Equal(204m, revVoucher.TotalAmount);
            Assert.Equal(payVoucher.VoucherID, revVoucher.RelatedVoucherID);
            Assert.Equal(204m, revVoucher.VoucherDetails!.Where(d => d.LedgerID == 158 && d.DrCr == "Dr").Sum(d => d.Amount));
            Assert.Equal(204m, revVoucher.VoucherDetails!.Where(d => d.LedgerID == 333 && d.DrCr == "Cr").Sum(d => d.Amount));

            // Approve both linked vouchers so Daybook, DaybookSummary & CashBook pick them up
            payVoucher.Status = "Approved";
            revVoucher.Status = "Approved";
            await db.SaveChangesAsync();

            var reportsCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
            AttachAdmin(reportsCtrl, closureDate);

            // 1. Verify GetDaybook
            var daybookRes = await reportsCtrl.GetDaybook(closureDate, closureDate, branchId: 1);
            var daybook = Assert.IsType<DaybookResponseDto>(Assert.IsType<OkObjectResult>(daybookRes.Result).Value);

            var fdNave = daybook.Payments.Single(g => g.LedgerId == 48);
            Assert.Equal(33500m, fdNave.TotalCash);
            Assert.Equal(0m, fdNave.TotalTransfer);

            var payNave = daybook.Payments.Single(g => g.LedgerId == 114);
            Assert.Equal(2267m, payNave.TotalCash);
            Assert.Equal(0m, payNave.TotalTransfer);

            var revJama = daybook.Receipts.Single(g => g.LedgerId == 333);
            Assert.Equal(204m, revJama.TotalCash);
            Assert.Equal(0m, revJama.TotalTransfer);

            // Opening 1,00,000 + Cash Receipt 204 - Cash Payment (33,500 + 2,267) = 64,437 == 1,00,000 - 35,563!
            Assert.Equal(64437m, daybook.ClosingBalance);

            // 2. Verify GetDaybookSummary matches GetDaybook 100%
            var summaryRes = await reportsCtrl.GetDaybookSummary(closureDate, closureDate, branchId: 1);
            var summary = Assert.IsType<DaybookSummaryResponseDto>(Assert.IsType<OkObjectResult>(summaryRes.Result).Value);
            var summaryLedgers = summary.Groups.SelectMany(g => g.Ledgers).ToList();
            Assert.Equal(33500m, summaryLedgers.Single(l => l.LedgerId == 48).PaymentCash);
            Assert.Equal(0m, summaryLedgers.Single(l => l.LedgerId == 48).PaymentTransfer);
            Assert.Equal(2267m, summaryLedgers.Single(l => l.LedgerId == 114).PaymentCash);
            Assert.Equal(204m, summaryLedgers.Single(l => l.LedgerId == 333).ReceiptCash);
            Assert.Equal(0m, summaryLedgers.Single(l => l.LedgerId == 333).ReceiptTransfer);

            // 3. Verify GetCashBook
            var cashBookRes = await reportsCtrl.GetCashBook(closureDate, closureDate, branchId: 1);
            var cashBook = Assert.IsType<CashBookResponseDto>(Assert.IsType<OkObjectResult>(cashBookRes.Result).Value);

            Assert.Equal(204m, cashBook.TotalReceipts);
            Assert.Equal(35767m, cashBook.TotalPayments);
            Assert.Equal(64437m, cashBook.ClosingBalance);
        }

        [Fact]
        public async Task Daybook_CashLoanDisbursementWithShareDeduction_StillKeepsShareInTransferColumn()
        {
            using var db = CreateDbContext(nameof(Daybook_CashLoanDisbursementWithShareDeduction_StillKeepsShareInTransferColumn));
            var txnDate = new DateTime(2026, 4, 22);
            await SeedYadravStyleEnvironmentAsync(db, txnDate, penaltyLedgerId: null);

            var loanVch = new Voucher
            {
                BranchID = 1,
                VoucherNo = "001-PAY-26-27-00100",
                VoucherDate = txnDate,
                VoucherType = "Payment",
                Status = "Approved",
                TotalAmount = 50000m,
                Narration = "Loan Disbursement Cash with Share Deduction",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 201, DrCr = "Dr", Amount = 50000m, CustomerID = 1120 },
                    new VoucherDetail { LedgerID = 1, DrCr = "Cr", Amount = 2500m, CustomerID = 1120 },
                    new VoucherDetail { LedgerID = 158, DrCr = "Cr", Amount = 47500m, CustomerID = 1120 }
                }
            };
            db.Vouchers.Add(loanVch);
            await db.SaveChangesAsync();

            var reportsCtrl = new ReportsController(db, new MemoryCache(new MemoryCacheOptions()));
            AttachAdmin(reportsCtrl, txnDate);

            var daybookRes = await reportsCtrl.GetDaybook(txnDate, txnDate, branchId: 1);
            var daybook = Assert.IsType<DaybookResponseDto>(Assert.IsType<OkObjectResult>(daybookRes.Result).Value);

            var loanNave = daybook.Payments.Single(g => g.LedgerId == 201);
            Assert.Equal(47500m, loanNave.TotalCash);
            Assert.Equal(2500m, loanNave.TotalTransfer);

            var shareJama = daybook.Receipts.Single(g => g.LedgerId == 1);
            Assert.Equal(0m, shareJama.TotalCash);
            Assert.Equal(2500m, shareJama.TotalTransfer);
            Assert.Equal(52500m, daybook.ClosingBalance);

            // GetDaybookSummary must match GetDaybook's exact Cash vs Transfer split
            var summaryRes = await reportsCtrl.GetDaybookSummary(txnDate, txnDate, branchId: 1);
            var summary = Assert.IsType<DaybookSummaryResponseDto>(Assert.IsType<OkObjectResult>(summaryRes.Result).Value);
            var summaryLedgers = summary.Groups.SelectMany(g => g.Ledgers).ToList();
            Assert.Equal(47500m, summaryLedgers.Single(l => l.LedgerId == 201).PaymentCash);
            Assert.Equal(2500m, summaryLedgers.Single(l => l.LedgerId == 201).PaymentTransfer);
            Assert.Equal(0m, summaryLedgers.Single(l => l.LedgerId == 1).ReceiptCash);
            Assert.Equal(2500m, summaryLedgers.Single(l => l.LedgerId == 1).ReceiptTransfer);
        }

        [Fact]
        public async Task ResolveVerifiedPostingBreakdown_ExcludesOpeningMigrationVouchers_PreventsDoubleCount()
        {
            using var db = CreateDbContext(nameof(ResolveVerifiedPostingBreakdown_ExcludesOpeningMigrationVouchers_PreventsDoubleCount));
            var closureDate = new DateTime(2026, 4, 22);
            await SeedYadravStyleEnvironmentAsync(db, closureDate, penaltyLedgerId: null);

            // Seed an Opening Migration voucher JV-FD-OP-499 that ALSO credits Ledger 114 for 2,267
            // alongside CustomerOpeningBalances (Cr 114 = 2,267). Must NOT double-count to 4,534!
            var opVoucher = new Voucher
            {
                BranchID = 1,
                VoucherNo = "JV-FD-OP-499",
                VoucherDate = new DateTime(2026, 3, 31),
                VoucherType = "Opening",
                Status = "Approved",
                TotalAmount = 2267m,
                Narration = "FD Opening Accrued Interest Migration",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 333, DrCr = "Dr", Amount = 2267m, CustomerID = 1120 },
                    new VoucherDetail { LedgerID = 114, DrCr = "Cr", Amount = 2267m, CustomerID = 1120 }
                }
            };
            db.Vouchers.Add(opVoucher);
            await db.SaveChangesAsync();

            db.FdTransactions.Add(new FdTransaction
            {
                BranchID = 1,
                FdAccountID = 78,
                VoucherID = opVoucher.VoucherID,
                TransactionDate = new DateTime(2026, 3, 31),
                TransactionType = "Accrual",
                DebitCredit = "Cr",
                Amount = 2267m
            });
            await db.SaveChangesAsync();

            var breakdown = await Helpers.FdInterestSettlementHelper.ResolveVerifiedPostingBreakdownAsync(db, 78, 114);
            Assert.Equal(0m, breakdown.VerifiedProvision);
            Assert.Equal(2267m, breakdown.BackedLegacyProvision);
            Assert.Equal(2267m, breakdown.EffectiveProvision);
        }

        [Fact]
        public void ResolveClosureInterestAllocation_ManualReversalEdit_PreservesFullPostingIntrAndRejectsUnbalancedShrink()
        {
            // Valid manual reversal edit: POSTING_INTR stays 2,267, Reversal = 251, Target = 2,016 -> valid & balanced!
            var validRes = Helpers.FdInterestSettlementHelper.ResolveClosureInterestAllocation(new Helpers.FdInterestAllocationRequest
            {
                TargetInterest = 2016m,
                VerifiedProvision = 2267m,
                IsPremature = true,
                IsPeriodicPayout = false,
                InterestDebitMode = "Split",
                ReversePostedInterestAmount = 251m,
                ExpenseLedgerID = 333,
                ReversalCreditLedgerID = 333
            });
            Assert.True(validRes.IsValid);
            Assert.Equal(2267m, validRes.PostedInterestDebitAmount);
            Assert.Equal(0m, validRes.ExpenseInterestDebitAmount);
            Assert.Equal(251m, validRes.ReversePostedInterestAmount);

            // Unbalanced edit attempting to leave POSTING_INTR shrunk (Target = 2,016, Reversal = 204 when POSTING_INTR = 2,267) -> must NOT silently reduce POSTING_INTR to 2,220!
            var invalidRes = Helpers.FdInterestSettlementHelper.ResolveClosureInterestAllocation(new Helpers.FdInterestAllocationRequest
            {
                TargetInterest = 2016m,
                VerifiedProvision = 2267m,
                IsPremature = true,
                IsPeriodicPayout = false,
                InterestDebitMode = "Split",
                ReversePostedInterestAmount = 204m,
                ExpenseLedgerID = 333,
                ReversalCreditLedgerID = 333
            });
            Assert.False(invalidRes.IsValid);
        }

        [Fact]
        public async Task PrematureClose_NonMisSchemeWithSeparatePenaltyIncomeLedger_DefaultsReversalToInterestExpense()
        {
            using var db = CreateDbContext(nameof(PrematureClose_NonMisSchemeWithSeparatePenaltyIncomeLedger_DefaultsReversalToInterestExpense));
            var closureDate = new DateTime(2026, 4, 22);
            await SeedYadravStyleEnvironmentAsync(db, closureDate, penaltyLedgerId: null);

            // Configure a separate Penalty Income ledger (503) on the Non-MIS scheme
            db.Ledgers.Add(new Ledger { LedgerID = 503, LedgerCode = "503", LedgerName = "मुदतपूर्व दंड उत्पन्न", AccountType = "Income", GroupID = 2, IsActive = true });
            var scheme = await db.FdSchemes.SingleAsync(s => s.FdSchemeID == 1);
            scheme.PrematurePenaltyLedgerID = 503;
            await db.SaveChangesAsync();

            var fdCtrl = new FdAccountsController(db);
            AttachAdmin(fdCtrl, closureDate);

            var res = await fdCtrl.PrematureClose(78, closureDate, new FdClosureRequest
            {
                ClosureDate = closureDate,
                PaymentMode = "Transfer",
                SavingAccountID = 500,
                IsManualAmountOverride = true,
                CustomAccruedInterest = 2063m,
                InterestDebitMode = "Split"
            });
            Assert.IsType<OkObjectResult>(res);

            var voucher = await db.Vouchers.Include(v => v.VoucherDetails)
                .SingleAsync(v => v.VoucherNo == "JV-FD-PRECLOSE-001-401-0000103-5");

            // Non-MIS excess posted interest reversal MUST credit Interest Expense (333), NOT Penalty Income (503)
            Assert.Equal(204m, voucher.VoucherDetails!.Where(d => d.LedgerID == 333 && d.DrCr == "Cr").Sum(d => d.Amount));
            Assert.Equal(0m, voucher.VoucherDetails!.Where(d => d.LedgerID == 503).Sum(d => d.Amount));
        }
    }
}
