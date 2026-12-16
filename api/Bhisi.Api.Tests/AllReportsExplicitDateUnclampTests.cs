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
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class AllReportsExplicitDateUnclampTests
    {
        private static (ServiceProvider Provider, AppDbContext Db, IMemoryCache Cache) BuildServices(string dbName)
        {
            var services = new ServiceCollection();
            services.AddMemoryCache();
            services.AddDbContext<AppDbContext>(opts =>
                opts.UseInMemoryDatabase(dbName)
                    .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning)));

            var provider = services.BuildServiceProvider();
            return (provider, provider.GetRequiredService<AppDbContext>(), provider.GetRequiredService<IMemoryCache>());
        }

        private static ControllerContext CreateSessionContext(IServiceProvider provider, string sessionBusinessDate = "2026-06-30")
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("IsHeadOffice", "true"),
                new Claim("BusinessDate", sessionBusinessDate)
            };

            var httpContext = new DefaultHttpContext
            {
                RequestServices = provider,
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpContext.Request.Headers["X-Business-Date"] = sessionBusinessDate;

            return new ControllerContext { HttpContext = httpContext };
        }

        private static void SeedMultiModuleFixture(AppDbContext db)
        {
            db.SansthaDetails.Add(new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "टेस्ट पतसंस्था मर्या.",
                Address = "कोल्हापूर"
            });

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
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
                new AccountGroup { GroupID = 1, GroupName = "रोख व बँक शिल्लक", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "बचत ठेवी", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 3, GroupName = "व्याज उत्पन्न", NatureOfGroup = "Income" });

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 158, LedgerName = "हातातील रोख शिल्लक", AccountType = "Cash", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 46, LedgerName = "सेव्हिंग ठेव", AccountType = "Saving Deposit", GroupID = 2, IsActive = true },
                new Ledger { LedgerID = 301, LedgerName = "कर्ज व्याज उत्पन्न", AccountType = "Income", GroupID = 3, IsActive = true });

            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                LedgerID = 158,
                OpeningBalance = 10000m,
                OpeningBalanceType = "Dr"
            });
            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 2,
                BranchID = 1,
                FinancialYearID = 1,
                LedgerID = 46,
                OpeningBalance = 10000m,
                OpeningBalanceType = "Cr"
            });

            // Voucher on 20/05/2026 (before session login date 30/06/2026): Cash Receipt 2,000 into Saving GL
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 101,
                BranchID = 1,
                VoucherNo = "001-REC-26-27-00010",
                VoucherDate = new DateTime(2026, 5, 20),
                VoucherType = "Receipt",
                TotalAmount = 2000m,
                Status = "Approved",
                Narration = "मे ठेव जमा",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { VoucherID = 101, LedgerID = 158, DrCr = "Dr", Amount = 2000m },
                    new VoucherDetail { VoucherID = 101, LedgerID = 46, DrCr = "Cr", Amount = 2000m }
                }
            });

            // Voucher on 10/11/2026 (AFTER session login date 30/06/2026): Cash Receipt 5,000 Income
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 102,
                BranchID = 1,
                VoucherNo = "001-REC-26-27-00090",
                VoucherDate = new DateTime(2026, 11, 10),
                VoucherType = "Receipt",
                TotalAmount = 5000m,
                Status = "Approved",
                Narration = "नोव्हेंबर व्याज जमा",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { VoucherID = 102, LedgerID = 158, DrCr = "Dr", Amount = 5000m },
                    new VoucherDetail { VoucherID = 102, LedgerID = 301, DrCr = "Cr", Amount = 5000m }
                }
            });

            // Customer & post-session accounts (opened on 15/08/2026, AFTER 30/06/2026 login date)
            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF000001",
                FirstName = "राजेश",
                LastName = "पाटील",
                RegistrationDate = new DateTime(2026, 8, 15),
                Status = "Active"
            });

            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 10,
                BranchID = 1,
                CustomerID = 1,
                LedgerID = 46,
                AccountNo = "001-101-0000010-1",
                OpeningDate = new DateTime(2026, 8, 15),
                OpeningBalance = 0m,
                CurrentBalance = 3500m,
                Status = "Active"
            });

            db.SavingTransactions.Add(new SavingTransaction
            {
                TransactionID = 501,
                SavingAccountID = 10,
                TransactionDate = new DateTime(2026, 10, 5),
                TransactionType = "Deposit",
                Amount = 3500m,
                PaymentMode = "Cash",
                VoucherNo = "001-REC-26-27-00075",
                Narration = "ऑक्टोबर बचत जमा"
            });

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanType = "वैयक्तिक कर्ज",
                ShortName = "वैयक्तिक कर्ज",
                InterestRate = 12m
            });

            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 20,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "001-201-0000020-5",
                OpeningDate = new DateTime(2026, 8, 15),
                LoanDisbursementDate = new DateTime(2026, 8, 15),
                SanctionedAmount = 50000m,
                PrincipalBalance = 50000m,
                PurePrincipalBalance = 50000m,
                InterestRate = 12m,
                DurationMonths = 12,
                Status = "Active"
            });

            db.LoanDisbursements.Add(new LoanDisbursement
            {
                LoanDisbursementID = 301,
                LoanAccountID = 20,
                DisbursementDate = new DateTime(2026, 8, 15),
                SanctionedAmount = 50000m,
                DisbursementAmount = 50000m,
                NetAmountPaid = 50000m
            });

            db.SaveChanges();
        }

        [Fact]
        public async Task FinancialReports_HonorExplicitPostSessionToDate_And_DefaultToSessionDateWhenNull()
        {
            var (provider, db, cache) = BuildServices(nameof(FinancialReports_HonorExplicitPostSessionToDate_And_DefaultToSessionDateWhenNull));
            using (provider)
            {
                SeedMultiModuleFixture(db);

                var controller = new ReportsController(db, cache)
                {
                    ControllerContext = CreateSessionContext(provider, sessionBusinessDate: "2026-06-30")
                };

                var from = new DateTime(2026, 4, 1);
                var explicitTo = new DateTime(2026, 12, 16);

                // 1. General Ledger up to explicit 16/12/2026 must include 10/11/2026 voucher (closing = 10,000 + 2,000 + 5,000 = 17,000)
                var glRes = await controller.GetGeneralLedger(ledgerId: 158, fromDate: from, toDate: explicitTo, branchId: 1);
                var glDto = glRes.Value ?? Assert.IsType<GeneralLedgerDto>(Assert.IsType<OkObjectResult>(glRes.Result).Value);
                Assert.Equal(2, glDto.Transactions.Count);
                Assert.Equal(17000m, glDto.ClosingBalance);

                // 2. CashBookBatch up to explicit 16/12/2026 must include both 20/05/2026 and 10/11/2026 days
                var cbRes = await controller.GetCashBookBatch(date: from, toDate: explicitTo, branchId: 1);
                var cbDto = cbRes.Value ?? Assert.IsType<CashBookBatchResponseDto>(Assert.IsType<OkObjectResult>(cbRes.Result).Value);
                Assert.Equal(2, cbDto.Days.Count);
                Assert.Equal("2026-11-10", cbDto.Days.Last().Date);
                Assert.Equal(17000m, cbDto.Days.Last().Data.ClosingBalance);

                // 3. Profit & Loss up to explicit 16/12/2026 must include 5,000 income on 10/11/2026
                var pnlRes = await controller.GetProfitAndLoss(fromDate: from, toDate: explicitTo, branchId: 1);
                var pnlDto = pnlRes.Value ?? Assert.IsType<ProfitAndLossDto>(Assert.IsType<OkObjectResult>(pnlRes.Result).Value);
                Assert.Equal(5000m, pnlDto.NetProfit);

                // 4. When toDate is NULL on Profit & Loss, it must still default to Session Business Date (30/06/2026 -> 0 income)
                var pnlDefaultRes = await controller.GetProfitAndLoss(fromDate: from, toDate: null, branchId: 1);
                var pnlDefaultDto = pnlDefaultRes.Value ?? Assert.IsType<ProfitAndLossDto>(Assert.IsType<OkObjectResult>(pnlDefaultRes.Result).Value);
                Assert.Equal(0m, pnlDefaultDto.NetProfit);
            }
        }

        [Fact]
        public async Task DepositAndLoanReports_IncludePostSessionAccountsAndTransactions_WhenExplicitDateSelected()
        {
            var (provider, db, cache) = BuildServices(nameof(DepositAndLoanReports_IncludePostSessionAccountsAndTransactions_WhenExplicitDateSelected));
            using (provider)
            {
                SeedMultiModuleFixture(db);

                var controller = new ReportsController(db, cache)
                {
                    ControllerContext = CreateSessionContext(provider, sessionBusinessDate: "2026-06-30")
                };

                var from = new DateTime(2026, 4, 1);
                var explicitTo = new DateTime(2026, 12, 16);

                // 1. Saving Khatavani for account opened on 15/08/2026 with deposit on 05/10/2026
                var savRes = await controller.GetSavingKhatavani(accountId: 10, fromDate: from, toDate: explicitTo);
                var savOk = Assert.IsType<OkObjectResult>(savRes.Result);
                var savDto = Assert.IsType<SavingKhatavaniReportDto>(savOk.Value);
                Assert.Equal(3500m, savDto.ClosingBalance);
                Assert.Contains(savDto.Transactions, t => t.Credit == 3500m);

                // 2. Loan Ledger for loan disbursed on 15/08/2026
                var loanLedgerRes = await controller.GetLoanLedger(loanAccountId: 20, fromDate: from, toDate: explicitTo);
                var loanLedgerOk = Assert.IsType<OkObjectResult>(loanLedgerRes.Result);
                var loanLedgerDto = Assert.IsType<LoanLedgerReportDto>(loanLedgerOk.Value);
                Assert.Equal("001-201-0000020-5", loanLedgerDto.LoanAccountNo);
                Assert.Equal(50000m, loanLedgerDto.PrincipalBalance);

                // 3. Loan Outstanding Report asOnDate = 16/12/2026
                var loanOutRes = await controller.GetLoanOutstandingReport(asOnDate: explicitTo, loanRateId: null, branchId: 1);
                var loanOutOk = Assert.IsType<OkObjectResult>(loanOutRes.Result);
                var loanOutDto = Assert.IsType<LoanOutstandingReportResponseDto>(loanOutOk.Value);
                Assert.Single(loanOutDto.Rows);
                Assert.Equal(50000m, loanOutDto.GrandTotalOutstandingAmount);
            }
        }

        [Fact]
        public async Task AccountLists_KeepSessionCutoffForDataEntry_And_BypassCutoffForReportDropdowns()
        {
            var (provider, db, _) = BuildServices(nameof(AccountLists_KeepSessionCutoffForDataEntry_And_BypassCutoffForReportDropdowns));
            using (provider)
            {
                SeedMultiModuleFixture(db);

                var savingCtrl = new SavingAccountsController(db)
                {
                    ControllerContext = CreateSessionContext(provider, sessionBusinessDate: "2026-06-30")
                };

                // Default (Data-Entry mode: ignoreSessionCutoff = false) hides account opened on 15/08/2026
                var entryModeRes = await savingCtrl.GetSavingAccountMasters(branchId: 1, ignoreSessionCutoff: false);
                var entryModeOk = Assert.IsType<OkObjectResult>(entryModeRes.Result);
                var entryModeList = Assert.IsAssignableFrom<IEnumerable<object>>(entryModeOk.Value).ToList();
                Assert.Empty(entryModeList);

                // Report Dropdown mode (ignoreSessionCutoff = true) returns account opened on 15/08/2026
                var reportModeRes = await savingCtrl.GetSavingAccountMasters(branchId: 1, ignoreSessionCutoff: true);
                var reportModeOk = Assert.IsType<OkObjectResult>(reportModeRes.Result);
                var reportModeList = Assert.IsAssignableFrom<IEnumerable<object>>(reportModeOk.Value).ToList();
                Assert.Single(reportModeList);
            }
        }

        [Fact]
        public async Task AllReports_And_ReportDropdownLists_StrictlyExcludeTomorrowAndFutureEntries_BeyondRealToday()
        {
            var (provider, db, cache) = BuildServices(nameof(AllReports_And_ReportDropdownLists_StrictlyExcludeTomorrowAndFutureEntries_BeyondRealToday));
            using (provider)
            {
                SeedMultiModuleFixture(db);
                DateTime realToday = DateTime.Today;
                DateTime tomorrow = realToday.AddDays(1);

                // Seed tomorrow's voucher (must NEVER appear even if caller passes future toDate)
                db.Vouchers.Add(new Voucher
                {
                    VoucherID = 999,
                    BranchID = 1,
                    VoucherNo = "001-REC-26-27-09999",
                    VoucherDate = tomorrow,
                    VoucherType = "Receipt",
                    TotalAmount = 88000m,
                    Status = "Approved",
                    Narration = "उद्याची चाचणी पावती",
                    VoucherDetails = new List<VoucherDetail>
                    {
                        new VoucherDetail { VoucherID = 999, LedgerID = 158, DrCr = "Dr", Amount = 88000m },
                        new VoucherDetail { VoucherID = 999, LedgerID = 301, DrCr = "Cr", Amount = 88000m }
                    }
                });

                // Seed tomorrow's saving transaction on existing account #10
                db.SavingTransactions.Add(new SavingTransaction
                {
                    TransactionID = 999,
                    SavingAccountID = 10,
                    TransactionDate = tomorrow,
                    TransactionType = "Deposit",
                    Amount = 44000m,
                    PaymentMode = "Cash",
                    VoucherNo = "001-REC-26-27-09998",
                    Narration = "उद्याची बचत जमा"
                });

                // Seed tomorrow's new saving account & tomorrow's new loan account
                db.SavingAccountMasters.Add(new SavingAccountMaster
                {
                    SavingAccountID = 99,
                    BranchID = 1,
                    CustomerID = 1,
                    LedgerID = 46,
                    AccountNo = "001-101-0000099-9",
                    OpeningDate = tomorrow,
                    OpeningBalance = 0m,
                    CurrentBalance = 25000m,
                    Status = "Active"
                });

                db.LoanAccounts.Add(new LoanAccount
                {
                    LoanAccountID = 99,
                    BranchID = 1,
                    CustomerID = 1,
                    LoanRateID = 1,
                    LoanAccountNo = "001-201-0000099-1",
                    OpeningDate = tomorrow,
                    LoanDisbursementDate = tomorrow,
                    SanctionedAmount = 90000m,
                    PrincipalBalance = 90000m,
                    PurePrincipalBalance = 90000m,
                    InterestRate = 12m,
                    DurationMonths = 12,
                    Status = "Active"
                });

                await db.SaveChangesAsync();

                var sessionCtx = CreateSessionContext(provider, sessionBusinessDate: "2026-06-30");
                var reportsCtrl = new ReportsController(db, cache) { ControllerContext = sessionCtx };
                var savingCtrl = new SavingAccountsController(db) { ControllerContext = sessionCtx };
                var loanCtrl = new LoanAccountsController(db) { ControllerContext = sessionCtx };

                var from = new DateTime(2026, 4, 1);
                var futureRequestedTo = realToday.AddDays(10);

                // 1. General Ledger capped at Today (excludes tomorrow's 88,000)
                var glRes = await reportsCtrl.GetGeneralLedger(ledgerId: 158, fromDate: from, toDate: futureRequestedTo, branchId: 1);
                var glDto = glRes.Value ?? Assert.IsType<GeneralLedgerDto>(Assert.IsType<OkObjectResult>(glRes.Result).Value);
                Assert.Equal(2, glDto.Transactions.Count);
                Assert.Equal(17000m, glDto.ClosingBalance);

                // 2. CashBookBatch capped at Today
                var cbRes = await reportsCtrl.GetCashBookBatch(date: from, toDate: futureRequestedTo, branchId: 1);
                var cbDto = cbRes.Value ?? Assert.IsType<CashBookBatchResponseDto>(Assert.IsType<OkObjectResult>(cbRes.Result).Value);
                Assert.DoesNotContain(cbDto.Days, d => DateTime.Parse(d.Date).Date > realToday);
                Assert.Equal(17000m, cbDto.Days.Last().Data.ClosingBalance);

                // 3. Profit & Loss capped at Today (5,000 income, NOT 93,000)
                var pnlRes = await reportsCtrl.GetProfitAndLoss(fromDate: from, toDate: futureRequestedTo, branchId: 1);
                var pnlDto = pnlRes.Value ?? Assert.IsType<ProfitAndLossDto>(Assert.IsType<OkObjectResult>(pnlRes.Result).Value);
                Assert.Equal(5000m, pnlDto.NetProfit);

                // 4. Saving Khatavani capped at Today (3,500 closing, excludes tomorrow's 44,000)
                var savRes = await reportsCtrl.GetSavingKhatavani(accountId: 10, fromDate: from, toDate: futureRequestedTo);
                var savDto = Assert.IsType<SavingKhatavaniReportDto>(Assert.IsType<OkObjectResult>(savRes.Result).Value);
                Assert.Equal(3500m, savDto.ClosingBalance);
                Assert.DoesNotContain(savDto.Transactions, t => t.Credit == 44000m);

                // 5. Loan Outstanding Report capped at Today (includes 15/08/2026 loan #20, excludes tomorrow's loan #99)
                var loanOutRes = await reportsCtrl.GetLoanOutstandingReport(asOnDate: futureRequestedTo, loanRateId: null, branchId: 1);
                var loanOutDto = Assert.IsType<LoanOutstandingReportResponseDto>(Assert.IsType<OkObjectResult>(loanOutRes.Result).Value);
                Assert.Single(loanOutDto.Rows);
                Assert.Equal(50000m, loanOutDto.GrandTotalOutstandingAmount);

                // 6. Report dropdown lists (ignoreSessionCutoff = true) include post-login 15/08/2026 accounts, exclude tomorrow's accounts
                var savListRes = await savingCtrl.GetSavingAccountMasters(branchId: 1, ignoreSessionCutoff: true);
                var savList = Assert.IsAssignableFrom<IEnumerable<object>>(Assert.IsType<OkObjectResult>(savListRes.Result).Value).ToList();
                Assert.Single(savList);

                var loanListRes = await loanCtrl.GetLoanAccounts(branchId: 1, status: "Active", lightweight: true, ignoreSessionCutoff: true);
                var loanList = loanListRes.Value?.ToList() ?? Assert.IsAssignableFrom<IEnumerable<LoanAccount>>(Assert.IsType<OkObjectResult>(loanListRes.Result).Value).ToList();
                Assert.Single(loanList);
                Assert.Equal(20, loanList[0].LoanAccountID);
            }
        }
    }
}
