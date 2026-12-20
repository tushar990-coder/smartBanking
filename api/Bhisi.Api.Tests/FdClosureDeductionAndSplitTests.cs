using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class FdClosureDeductionAndSplitTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"BhisiFdClosureAlloc_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static FdAccountsController CreateController(AppDbContext db, string businessDate = "2026-12-18")
        {
            var ctrl = new FdAccountsController(db);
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
            var httpCtx = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpCtx.Request.Headers["X-Business-Date"] = businessDate;
            ctrl.ControllerContext = new ControllerContext
            {
                HttpContext = httpCtx
            };
            return ctrl;
        }

        private static async Task SeedBaseEnvironmentAsync(AppDbContext db)
        {
            db.SansthaDetails.Add(new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "शामराव पाटील यड्रावकर पतसंस्था",
                FdRenewalReceiptPolicy = "NEW_RECEIPT"
            });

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
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "ठेवी देयता", NatureOfGroup = "Liabilities", IsActive = true },
                new AccountGroup { GroupID = 2, GroupName = "रोख व बँक", NatureOfGroup = "Assets", IsActive = true },
                new AccountGroup { GroupID = 3, GroupName = "व्याज खर्च", NatureOfGroup = "Expenses", IsActive = true },
                new AccountGroup { GroupID = 4, GroupName = "इतर उत्पन्न व कर", NatureOfGroup = "Liabilities", IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 51, GroupID = 2, LedgerCode = "CASH-51", LedgerName = "हातातील रोख शिल्लक मेन शाखा", AccountType = "Cash", IsActive = true },
                new Ledger { LedgerID = 101, GroupID = 1, LedgerCode = "SB-101", LedgerName = "बचत ठेव देयता खाते", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 401, GroupID = 1, LedgerCode = "FD-401", LedgerName = "मुदत ठेव देयता खाते", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 402, GroupID = 1, LedgerCode = "FD-PAY-402", LedgerName = "देणे मुदत ठेव व्याज (POSTING_INTR)", AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 403, GroupID = 3, LedgerCode = "FD-EXP-403", LedgerName = "मुदत ठेवीवरील व्याज खर्च", AccountType = "Expense", IsActive = true },
                new Ledger { LedgerID = 505, GroupID = 4, LedgerCode = "TDS-505", LedgerName = "टीडीएस / इतर कपात देय खाते", AccountType = "Liability", IsActive = true }
            );

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 10,
                SchemeCode = "405",
                SchemeName = "मुदत ठेव योजना",
                InterestType = "Cumulative",
                SchemeDurationModel = "Fixed",
                DurationType = "Months",
                DurationMonths = 12,
                InterestRate = 9.0m,
                SeniorCitizenInterestRate = 9.5m,
                AllowOverdueInterest = true,
                OverdueInterestRate = 3.0m,
                FdLiabilityLedgerID = 401,
                InterestPayableLedgerID = 402,
                InterestExpenseLedgerID = 403,
                PrematurePenaltyLedgerID = 403,
                IsActive = true
            });

            db.Customers.Add(new Customer
            {
                CustomerID = 100,
                BranchID = 1,
                CIFNo = "CIF000100",
                FirstName = "लक्ष्मीबाई",
                LastName = "बिराजदार",
                Status = "Active"
            });

            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 1,
                BranchID = 1,
                CustomerID = 100,
                AccountNo = "00110100001001",
                LedgerID = 101,
                CurrentBalance = 5000m,
                Status = "Active",
                OpeningDate = new DateTime(2025, 1, 1)
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task MaturedClose_WithSplitInterestAndTdsDeduction_CreditsNetToSavingAndBalancesVoucher()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            var fd = new FdAccount
            {
                FdAccountID = 1,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-405-0000001-1",
                ReceiptNo = "31",
                OpeningDate = new DateTime(2025, 12, 18),
                MaturityDate = new DateTime(2026, 12, 18),
                DepositAmount = 100000m,
                InterestRate = 9.0m,
                MaturityAmount = 109000m,
                DurationType = "Months",
                DurationValue = 12,
                DurationInDays = 365,
                Status = "Active"
            };
            db.FdAccounts.Add(fd);

            // Seed ₹3,000 verified posted provision (POSTING_INTR)
            var provVch = new Voucher
            {
                VoucherID = 10,
                BranchID = 1,
                VoucherNo = "JV-PROV-1",
                VoucherDate = new DateTime(2026, 3, 31),
                VoucherType = "Journal",
                TotalAmount = 3000m,
                Status = "Passed",
                Narration = "FD Provision"
            };
            db.Vouchers.Add(provVch);
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherID = 10, LedgerID = 403, DrCr = "Dr", Amount = 3000m, CustomerID = 100 },
                new VoucherDetail { VoucherID = 10, LedgerID = 402, DrCr = "Cr", Amount = 3000m, CustomerID = 100 }
            );
            db.FdTransactions.Add(new FdTransaction
            {
                BranchID = 1,
                FdAccountID = 1,
                VoucherID = 10,
                TransactionDate = new DateTime(2026, 3, 31),
                TransactionType = "Accrual",
                DebitCredit = "Cr",
                Amount = 3000m
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, "2026-12-18");
            var res = await ctrl.MaturedClose(1, new FdClosureRequest
            {
                ClosureDate = new DateTime(2026, 12, 18),
                PaymentMode = "Transfer",
                SavingAccountID = 1,
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 3000m,
                ExpenseInterestDebitAmount = 6000m,
                Deductions = new List<FdSettlementDeductionDto>
                {
                    new FdSettlementDeductionDto { LedgerID = 505, Amount = 900m, Remarks = "TDS 10%" }
                }
            });

            Assert.IsType<OkObjectResult>(res);

            var sav = await db.SavingAccountMasters.FindAsync(1);
            Assert.NotNull(sav);
            // Initial 5,000 + Net Payout (1,09,000 - 900 = 1,08,100) = 1,13,100
            Assert.Equal(113100m, sav!.CurrentBalance);

            var closeVoucher = await db.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo.Contains("JV-FD-CLOSE"));
            Assert.NotNull(closeVoucher);
            var lines = await db.VoucherDetails.Where(d => d.VoucherID == closeVoucher!.VoucherID).ToListAsync();

            decimal totalDr = lines.Where(l => l.DrCr == "Dr").Sum(l => l.Amount);
            decimal totalCr = lines.Where(l => l.DrCr == "Cr").Sum(l => l.Amount);
            Assert.Equal(109000m, totalDr);
            Assert.Equal(109000m, totalCr);
            Assert.Contains(lines, l => l.LedgerID == 401 && l.DrCr == "Dr" && l.Amount == 100000m);
            Assert.Contains(lines, l => l.LedgerID == 402 && l.DrCr == "Dr" && l.Amount == 3000m);
            Assert.Contains(lines, l => l.LedgerID == 403 && l.DrCr == "Dr" && l.Amount == 6000m);
            Assert.Contains(lines, l => l.LedgerID == 101 && l.DrCr == "Cr" && l.Amount == 108100m);
            Assert.Contains(lines, l => l.LedgerID == 505 && l.DrCr == "Cr" && l.Amount == 900m);
        }

        [Fact]
        public async Task PrematureClose_CashWithDeduction_PostsBalancedLinkedCashPaymentAndReceiptVouchers()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 2,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-405-0000002-9",
                ReceiptNo = "32",
                OpeningDate = new DateTime(2026, 4, 1),
                MaturityDate = new DateTime(2027, 4, 1),
                DepositAmount = 80000m,
                InterestRate = 9.0m,
                MaturityAmount = 87446m,
                DurationType = "Months",
                DurationValue = 12,
                DurationInDays = 365,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, "2026-12-18");
            var res = await ctrl.PrematureClose(2, null, new FdClosureRequest
            {
                ClosureDate = new DateTime(2026, 12, 18),
                PaymentMode = "Cash",
                IsManualAmountOverride = true,
                CustomAccruedInterest = 5000m,
                ManualOverrideReason = "थेट सेटलमेंट संपादन",
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 0m,
                ExpenseInterestDebitAmount = 5000m,
                Deductions = new List<FdSettlementDeductionDto>
                {
                    new FdSettlementDeductionDto { LedgerID = 505, Amount = 500m, Remarks = "सेवा शुल्क" }
                }
            });

            Assert.IsType<OkObjectResult>(res);

            var payVch = await db.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo.StartsWith("PAY-FD-PRECLOSE"));
            var recVch = await db.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo.StartsWith("REC-FD-PRECLOSE-REV"));
            Assert.NotNull(payVch);
            Assert.NotNull(recVch);
            Assert.Equal(recVch!.VoucherID, payVch!.RelatedVoucherID);

            var payLines = await db.VoucherDetails.Where(d => d.VoucherID == payVch.VoucherID).ToListAsync();
            Assert.Equal(85000m, payLines.Where(l => l.DrCr == "Dr").Sum(l => l.Amount));
            Assert.Equal(85000m, payLines.Where(l => l.DrCr == "Cr").Sum(l => l.Amount));

            var recLines = await db.VoucherDetails.Where(d => d.VoucherID == recVch.VoucherID).ToListAsync();
            Assert.Equal(500m, recLines.Where(l => l.DrCr == "Dr").Sum(l => l.Amount));
            Assert.Equal(500m, recLines.Where(l => l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Contains(recLines, l => l.LedgerID == 505 && l.DrCr == "Cr" && l.Amount == 500m);
        }

        [Fact]
        public async Task Renew_PrincipalPlusInterest_WithTdsDeduction_ReducesNewFdDepositAndBalancesVoucher()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 3,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-405-0000003-7",
                ReceiptNo = "33",
                OpeningDate = new DateTime(2025, 12, 18),
                MaturityDate = new DateTime(2026, 12, 18),
                DepositAmount = 100000m,
                InterestRate = 8.5m,
                MaturityAmount = 108500m,
                DurationType = "Months",
                DurationValue = 12,
                DurationInDays = 365,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, "2026-12-18");
            var res = await ctrl.Renew(3, new FdRenewalRequest
            {
                TargetSchemeID = 10,
                RenewalType = "PrincipalPlusInterest",
                ClosureDate = new DateTime(2026, 12, 18),
                DurationType = "Months",
                DurationValue = 12,
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 0m,
                ExpenseInterestDebitAmount = 8500m,
                Deductions = new List<FdSettlementDeductionDto>
                {
                    new FdSettlementDeductionDto { LedgerID = 505, Amount = 850m, Remarks = "नूतनीकरण TDS" }
                }
            });

            Assert.IsType<OkObjectResult>(res);

            var newFd = await db.FdAccounts.FirstOrDefaultAsync(a => a.ParentFdAccountID == 3);
            Assert.NotNull(newFd);
            Assert.Equal(107650m, newFd!.DepositAmount);

            var renVch = await db.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo.StartsWith("JV-FD-REN"));
            Assert.NotNull(renVch);
            var renLines = await db.VoucherDetails.Where(d => d.VoucherID == renVch!.VoucherID).ToListAsync();
            Assert.Equal(108500m, renLines.Where(l => l.DrCr == "Dr").Sum(l => l.Amount));
            Assert.Equal(108500m, renLines.Where(l => l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Contains(renLines, l => l.LedgerID == 401 && l.DrCr == "Cr" && l.Amount == 107650m);
            Assert.Contains(renLines, l => l.LedgerID == 505 && l.DrCr == "Cr" && l.Amount == 850m);
        }

        [Fact]
        public async Task Renew_PrincipalOnly_WithTdsDeduction_CreditsNetInterestToSavingAndBalancesBothVouchers()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 4,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-405-0000004-5",
                ReceiptNo = "34",
                OpeningDate = new DateTime(2025, 12, 18),
                MaturityDate = new DateTime(2026, 12, 18),
                DepositAmount = 100000m,
                InterestRate = 8.5m,
                MaturityAmount = 108500m,
                DurationType = "Months",
                DurationValue = 12,
                DurationInDays = 365,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, "2026-12-18");
            var res = await ctrl.Renew(4, new FdRenewalRequest
            {
                TargetSchemeID = 10,
                RenewalType = "PrincipalOnly",
                ClosureDate = new DateTime(2026, 12, 18),
                PaymentMode = "Transfer",
                SavingAccountID = 1,
                DurationType = "Months",
                DurationValue = 12,
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 0m,
                ExpenseInterestDebitAmount = 8500m,
                Deductions = new List<FdSettlementDeductionDto>
                {
                    new FdSettlementDeductionDto { LedgerID = 505, Amount = 850m, Remarks = "व्याजावर TDS" }
                }
            });

            Assert.IsType<OkObjectResult>(res);

            var newFd = await db.FdAccounts.FirstOrDefaultAsync(a => a.ParentFdAccountID == 4);
            Assert.NotNull(newFd);
            Assert.Equal(100000m, newFd!.DepositAmount);

            var sav = await db.SavingAccountMasters.FindAsync(1);
            Assert.NotNull(sav);
            // 5,000 + (8,500 - 850 = 7,650) = 12,650
            Assert.Equal(12650m, sav!.CurrentBalance);

            var intVch = await db.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo.StartsWith("JV-FD-INT"));
            Assert.NotNull(intVch);
            var intLines = await db.VoucherDetails.Where(d => d.VoucherID == intVch!.VoucherID).ToListAsync();
            Assert.Equal(8500m, intLines.Where(l => l.DrCr == "Dr").Sum(l => l.Amount));
            Assert.Equal(8500m, intLines.Where(l => l.DrCr == "Cr").Sum(l => l.Amount));
            Assert.Contains(intLines, l => l.LedgerID == 101 && l.DrCr == "Cr" && l.Amount == 7650m);
            Assert.Contains(intLines, l => l.LedgerID == 505 && l.DrCr == "Cr" && l.Amount == 850m);
        }

        [Fact]
        public async Task GetFdAccounts_LightMaturedOnly_ReturnsOnlyUnclosedMaturedDeposits()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            db.FdAccounts.AddRange(
                new FdAccount
                {
                    FdAccountID = 11,
                    InstitutionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CustomerID = 100,
                    FdSchemeID = 10,
                    AccountNo = "001-405-0000011-0",
                    OpeningDate = new DateTime(2025, 1, 1),
                    MaturityDate = new DateTime(2026, 1, 1),
                    DepositAmount = 50000m,
                    InterestRate = 8.5m,
                    MaturityAmount = 54250m,
                    Status = "Matured"
                },
                new FdAccount
                {
                    FdAccountID = 12,
                    InstitutionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CustomerID = 100,
                    FdSchemeID = 10,
                    AccountNo = "001-405-0000012-8",
                    OpeningDate = new DateTime(2026, 6, 1),
                    MaturityDate = new DateTime(2027, 6, 1),
                    DepositAmount = 60000m,
                    InterestRate = 8.5m,
                    MaturityAmount = 65100m,
                    Status = "Active"
                },
                new FdAccount
                {
                    FdAccountID = 13,
                    InstitutionID = 1,
                    BranchID = 1,
                    FinancialYearID = 1,
                    CustomerID = 100,
                    FdSchemeID = 10,
                    AccountNo = "001-405-0000013-6",
                    OpeningDate = new DateTime(2024, 1, 1),
                    MaturityDate = new DateTime(2025, 1, 1),
                    DepositAmount = 70000m,
                    InterestRate = 8.5m,
                    MaturityAmount = 75950m,
                    Status = "Closed"
                }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db, "2026-12-18");
            var res = await ctrl.GetFdAccounts(
                branchId: 1,
                light: true,
                activeOnly: true,
                maturedOnly: true,
                maturedAsOfDate: new DateTime(2026, 12, 18));

            var ok = Assert.IsType<OkObjectResult>(res.Result);
            var list = Assert.IsAssignableFrom<IEnumerable<object>>(ok.Value).ToList();
            Assert.Single(list);
        }

        [Fact]
        public async Task ResolveVerifiedPostingBreakdown_IgnoresRejectedAccrualVoucher_ReturnsZeroPostedInterest()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            var fd = new FdAccount
            {
                FdAccountID = 21,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-405-0000021-9",
                ReceiptNo = "4",
                OpeningDate = new DateTime(2025, 4, 1),
                MaturityDate = new DateTime(2026, 4, 1),
                DepositAmount = 50000m,
                InterestRate = 9.0m,
                MaturityAmount = 54500m,
                Status = "Active"
            };
            db.FdAccounts.Add(fd);

            db.Vouchers.Add(new Voucher
            {
                VoucherID = 210,
                BranchID = 1,
                VoucherNo = "JV-PROV-REJ",
                VoucherDate = new DateTime(2026, 3, 31),
                VoucherType = "Journal",
                TotalAmount = 2500m,
                Status = "Rejected",
                Narration = "Rejected FD Provision"
            });
            db.VoucherDetails.AddRange(
                new VoucherDetail { VoucherID = 210, LedgerID = 403, DrCr = "Dr", Amount = 2500m, CustomerID = 100 },
                new VoucherDetail { VoucherID = 210, LedgerID = 402, DrCr = "Cr", Amount = 2500m, CustomerID = 100 }
            );
            db.FdTransactions.Add(new FdTransaction
            {
                BranchID = 1,
                FdAccountID = 21,
                VoucherID = 210,
                TransactionDate = new DateTime(2026, 3, 31),
                TransactionType = "Accrual",
                DebitCredit = "Cr",
                Amount = 2500m
            });
            await db.SaveChangesAsync();

            var breakdown = await FdInterestSettlementHelper.ResolveVerifiedPostingBreakdownAsync(db, fd.FdAccountID, 402);

            Assert.Equal(0m, breakdown.VerifiedProvision);
            Assert.Equal(0m, breakdown.VerifiedCapitalized);
        }

        [Fact]
        public async Task PrematurePreview_RoundsUpRecalculatedInterestToWholeRupee()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            var scheme = await db.FdSchemes.FindAsync(10);
            scheme!.PrematureInterestRate = 7.0m;

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 22,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-405-0000022-7",
                ReceiptNo = "31",
                OpeningDate = new DateTime(2026, 1, 14),
                MaturityDate = new DateTime(2033, 11, 26),
                DepositAmount = 80000m,
                InterestRate = 9.0m,
                MaturityAmount = 157646m,
                DurationType = "Months",
                DurationValue = 94,
                DurationInDays = 2873,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            // 80,000 * 7% * 338 / 36500 = 5185.7534... -> Math.Ceiling = 5186
            var ctrl = CreateController(db, "2026-12-18");
            var res = await ctrl.GetPrematurePreview(22, new DateTime(2026, 12, 18));

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = System.Text.Json.JsonSerializer.Serialize(ok.Value);
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            var recalc = doc.RootElement.GetProperty("recalculatedInterest").GetDecimal();
            Assert.Equal(5186m, recalc);
        }

        [Fact]
        public async Task PrematureClose_WithLegacyPostedAndCurrentInterestAndReversal_ComputesExactNetPayoutAndBalancesVoucher()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 23,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-405-0000023-4",
                ReceiptNo = "230423",
                OpeningDate = new DateTime(2025, 11, 8),
                MaturityDate = new DateTime(2026, 12, 8),
                DepositAmount = 40000m,
                InterestRate = 9.0m,
                MaturityAmount = 43600m,
                LegacyAccruedInt = 1411m,
                DurationType = "Months",
                DurationValue = 13,
                DurationInDays = 395,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            // Principal = 40,000, Posted = 1,411, Current Expense = 1,105, Deduction/Reversal = 1,105 -> NetPayout = 41,411
            var ctrl = CreateController(db, "2026-04-25");
            var res = await ctrl.PrematureClose(23, new DateTime(2026, 4, 25), new FdClosureRequest
            {
                ClosureDate = new DateTime(2026, 4, 25),
                PaymentMode = "Transfer",
                SavingAccountID = 1,
                IsManualAmountOverride = true,
                CustomAccruedInterest = 1411m,
                ManualOverrideReason = "थेट सेटलमेंट संपादन",
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 1411m,
                ExpenseInterestDebitAmount = 1105m,
                ReversePostedInterestAmount = 1105m
            });

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = System.Text.Json.JsonSerializer.Serialize(ok.Value);
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            Assert.Equal(41411m, doc.RootElement.GetProperty("NetPayout").GetDecimal());

            var vch = await db.Vouchers.Include(v => v.VoucherDetails).FirstAsync();
            decimal sumDr = vch.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
            decimal sumCr = vch.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
            Assert.Equal(sumDr, sumCr);
        }

        [Fact]
        public async Task PrematureClose_OnInterestCapitalizedScheme_AutoReversal_DoesNotDoubleCountAndBalancesVoucher()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            var scheme = await db.FdSchemes.FindAsync(10);
            scheme!.InterestPostingMethod = "On Interest";
            scheme.PrematureInterestRate = 7.0m;

            db.Vouchers.Add(new Voucher
            {
                VoucherID = 301,
                BranchID = 1,
                VoucherNo = "JV-FD-CAP-001",
                VoucherDate = new DateTime(2026, 3, 31),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 4899m,
                Narration = "Capitalized Interest"
            });

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 24,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-405-0000004-1",
                ReceiptNo = "4",
                OpeningDate = new DateTime(2019, 4, 3),
                MaturityDate = new DateTime(2027, 2, 3),
                DepositAmount = 5000m,
                InterestRate = 10.0m,
                MaturityAmount = 10000m,
                LegacyAccruedInt = 4899m,
                DurationType = "Months",
                DurationValue = 94,
                DurationInDays = 2863,
                Status = "Active"
            });

            db.FdTransactions.Add(new FdTransaction
            {
                FdAccountID = 24,
                VoucherID = 301,
                TransactionDate = new DateTime(2026, 3, 31),
                TransactionType = "Interest_Capitalized",
                DebitCredit = "Cr",
                Amount = 4899m
            });
            await db.SaveChangesAsync();

            // Principal = 5,000, Capitalized = 4,899 (total FD liability = 9,899), Eligible Premature = 2,702, Reversal = 2,197 -> Net = 7,702
            var ctrl = CreateController(db, "2026-12-19");
            var res = await ctrl.PrematureClose(24, new DateTime(2026, 12, 19), new FdClosureRequest
            {
                ClosureDate = new DateTime(2026, 12, 19),
                PaymentMode = "Transfer",
                SavingAccountID = 1,
                IsManualAmountOverride = true,
                CustomAccruedInterest = 2702m,
                ManualOverrideReason = "थेट सेटलमेंट संपादन",
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 0m,
                ExpenseInterestDebitAmount = 0m,
                ReversePostedInterestAmount = 2197m
            });

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = System.Text.Json.JsonSerializer.Serialize(ok.Value);
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            Assert.Equal(7702m, doc.RootElement.GetProperty("NetPayout").GetDecimal());

            var vch = await db.Vouchers.Include(v => v.VoucherDetails)
                .OrderByDescending(v => v.VoucherID)
                .FirstAsync();
            decimal sumDr = vch.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
            decimal sumCr = vch.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
            Assert.Equal(9899m, sumDr);
            Assert.Equal(9899m, sumCr);
            // Must NOT debit Interest Payable (Ledger 402) — zero double-counting of capitalized interest
            Assert.DoesNotContain(vch.VoucherDetails, d => d.LedgerID == 402 && d.DrCr == "Dr");
        }

        [Fact]
        public async Task PrematureClose_OnInterestCapitalizedScheme_FullCapitalizedReversal_ReturnsPrincipalOnly()
        {
            using var db = CreateContext();
            await SeedBaseEnvironmentAsync(db);

            var scheme = await db.FdSchemes.FindAsync(10);
            scheme!.InterestPostingMethod = "On Interest";
            scheme.PrematureInterestRate = 7.0m;

            db.Vouchers.Add(new Voucher
            {
                VoucherID = 302,
                BranchID = 1,
                VoucherNo = "JV-FD-CAP-002",
                VoucherDate = new DateTime(2026, 3, 31),
                VoucherType = "Journal",
                Status = "Approved",
                TotalAmount = 4899m,
                Narration = "Capitalized Interest"
            });

            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 25,
                InstitutionID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                CustomerID = 100,
                FdSchemeID = 10,
                AccountNo = "001-405-0000005-1",
                ReceiptNo = "5",
                OpeningDate = new DateTime(2019, 4, 3),
                MaturityDate = new DateTime(2027, 2, 3),
                DepositAmount = 5000m,
                InterestRate = 10.0m,
                MaturityAmount = 10000m,
                LegacyAccruedInt = 4899m,
                DurationType = "Months",
                DurationValue = 94,
                DurationInDays = 2863,
                Status = "Active"
            });

            db.FdTransactions.Add(new FdTransaction
            {
                FdAccountID = 25,
                VoucherID = 302,
                TransactionDate = new DateTime(2026, 3, 31),
                TransactionType = "Interest_Capitalized",
                DebitCredit = "Cr",
                Amount = 4899m
            });
            await db.SaveChangesAsync();

            // Manual full reversal of 4,899 -> NetPayout = 5,000 (Principal only)
            var ctrl = CreateController(db, "2026-12-19");
            var res = await ctrl.PrematureClose(25, new DateTime(2026, 12, 19), new FdClosureRequest
            {
                ClosureDate = new DateTime(2026, 12, 19),
                PaymentMode = "Transfer",
                SavingAccountID = 1,
                IsManualAmountOverride = true,
                CustomAccruedInterest = 0m,
                ManualOverrideReason = "थेट सेटलमेंट संपादन",
                InterestDebitMode = "Split",
                PostedInterestDebitAmount = 0m,
                ExpenseInterestDebitAmount = 0m,
                ReversePostedInterestAmount = 4899m
            });

            var ok = Assert.IsType<OkObjectResult>(res);
            var json = System.Text.Json.JsonSerializer.Serialize(ok.Value);
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            Assert.Equal(5000m, doc.RootElement.GetProperty("NetPayout").GetDecimal());

            var vch = await db.Vouchers.Include(v => v.VoucherDetails)
                .OrderByDescending(v => v.VoucherID)
                .FirstAsync();
            decimal sumDr = vch.VoucherDetails.Where(d => d.DrCr == "Dr").Sum(d => d.Amount);
            decimal sumCr = vch.VoucherDetails.Where(d => d.DrCr == "Cr").Sum(d => d.Amount);
            Assert.Equal(9899m, sumDr);
            Assert.Equal(9899m, sumCr);
        }
    }
}
