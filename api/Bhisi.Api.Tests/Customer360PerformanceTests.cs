using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading;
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
    public class Customer360PerformanceTests
    {
        private static (ServiceProvider Provider, AppDbContext Db, IMemoryCache Cache) BuildTestServices(string dbName)
        {
            var services = new ServiceCollection();
            services.AddMemoryCache();
            services.AddDbContext<AppDbContext>(opts =>
                opts.UseInMemoryDatabase(dbName)
                    .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning)));

            var provider = services.BuildServiceProvider();
            var db = provider.GetRequiredService<AppDbContext>();
            var cache = provider.GetRequiredService<IMemoryCache>();
            return (provider, db, cache);
        }

        private static ControllerContext CreateScopedControllerContext(
            IServiceProvider serviceProvider,
            string businessDate = "2026-06-15",
            int userId = 1,
            string role = "Admin",
            int branchId = 1,
            bool isHo = true)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim("UserID", userId.ToString()),
                new Claim(ClaimTypes.Name, $"user{userId}"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHo ? "true" : "false"),
                new Claim("BusinessDate", businessDate)
            };

            var httpContext = new DefaultHttpContext
            {
                RequestServices = serviceProvider,
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpContext.Request.Headers["X-Business-Date"] = businessDate;

            return new ControllerContext { HttpContext = httpContext };
        }

        private static void SeedCustomer360Fixture(AppDbContext db)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.AccountGroups.Add(new AccountGroup
            {
                GroupID = 1,
                GroupName = "भाग भांडवल व निधी",
                NatureOfGroup = "Liabilities"
            });

            db.Ledgers.AddRange(
                new Ledger
                {
                    LedgerID = 501,
                    LedgerName = "वसूल भाग भांडवल",
                    AccountType = "Share Capital",
                    GroupID = 1,
                    IsActive = true
                },
                new Ledger
                {
                    LedgerID = 502,
                    LedgerName = "देणे लाभांश",
                    AccountType = "Dividend Payable",
                    GroupID = 1,
                    IsActive = true
                },
                new Ledger
                {
                    LedgerID = 503,
                    LedgerName = "बचत ठेव खाते",
                    AccountType = "Saving Deposit",
                    GroupID = 1,
                    IsActive = true
                });

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeName = "मुदत ठेव १ वर्ष",
                InterestRate = 9m,
                DurationMonths = 12,
                IsActive = true
            });

            // Primary Customer #101 + Borrower Customer #102 (for Guarantor2 index-seek test)
            db.Customers.AddRange(
                new Customer
                {
                    CustomerID = 101,
                    BranchID = 1,
                    CIFNo = "CIF000101",
                    LegacyCustomerNo = "OLD-101",
                    FirstName = "राजेंद्र",
                    MiddleName = "शंकर",
                    LastName = "पाटील",
                    MobileNo = "9876543210",
                    AadhaarNo = "123456789012",
                    PANNo = "ABCDE1234F",
                    NomineeName = "सुनिता पाटील",
                    Status = "Active",
                    RegistrationDate = new DateTime(2024, 4, 1)
                },
                new Customer
                {
                    CustomerID = 102,
                    BranchID = 1,
                    CIFNo = "CIF000102",
                    FirstName = "महेश",
                    LastName = "जाधव",
                    MobileNo = "9822001122",
                    Status = "Active",
                    RegistrationDate = new DateTime(2024, 5, 1)
                });

            db.Members.Add(new Member
            {
                MemberID = 101,
                CustomerID = 101,
                BranchID = 1,
                MemberCode = "M-101",
                MembershipType = "Regular",
                Status = "Active",
                JoiningDate = new DateTime(2024, 4, 1)
            });

            // Share & Dividend via MemberOpeningBalances (tests cached LedgerID index-seek path!)
            db.MemberOpeningBalances.AddRange(
                new MemberOpeningBalance
                {
                    MemberOpeningBalanceID = 1,
                    MemberID = 101,
                    CustomerID = 101,
                    LedgerID = 501,
                    Amount = 2500m,
                    BalanceType = "Cr"
                },
                new MemberOpeningBalance
                {
                    MemberOpeningBalanceID = 2,
                    MemberID = 101,
                    CustomerID = 101,
                    LedgerID = 502,
                    Amount = 375m,
                    BalanceType = "Cr"
                });

            // Saving Account + Transaction
            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 10,
                BranchID = 1,
                CustomerID = 101,
                LedgerID = 503,
                AccountNo = "001-101-0000010-1",
                OldAccountNo = "SB-10",
                CurrentBalance = 15000m,
                InterestRate = 4m,
                Status = "Active",
                OpeningDate = new DateTime(2025, 1, 10)
            });
            db.SavingTransactions.Add(new SavingTransaction
            {
                TransactionID = 1001,
                SavingAccountID = 10,
                CustomerID = 101,
                BranchID = 1,
                TransactionDate = new DateTime(2026, 6, 10, 11, 30, 0),
                TransactionType = "Deposit",
                PaymentMode = "Cash",
                Amount = 5000m,
                VoucherNo = "V-SB-1001"
            });

            // FD Account + Transaction
            db.FdAccounts.Add(new FdAccount
            {
                FdAccountID = 20,
                BranchID = 1,
                CustomerID = 101,
                FdSchemeID = 1,
                AccountNo = "001-401-0000020-5",
                LegacyAccountNumber = "FD-20",
                DepositAmount = 50000m,
                MaturityAmount = 54500m,
                InterestRate = 9m,
                OpeningDate = new DateTime(2025, 6, 1),
                MaturityDate = new DateTime(2026, 7, 1),
                Status = "Active",
                IsLienMarked = true,
                LienAmount = 50000m,
                LienLoanAccountNo = "001-201-0000030-9"
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 2001,
                BranchID = 1,
                VoucherNo = "V-FD-2001",
                VoucherDate = new DateTime(2025, 6, 1),
                VoucherType = "Receipt",
                TotalAmount = 50000m,
                Status = "Approved"
            });

            db.FdTransactions.Add(new FdTransaction
            {
                FdTransactionID = 2001,
                FdAccountID = 20,
                VoucherID = 2001,
                TransactionDate = new DateTime(2025, 6, 1, 10, 0, 0),
                TransactionType = "Opening",
                DebitCredit = "Cr",
                Amount = 50000m
            });

            // Loan Scheme (Daily Reducing)
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanType = "मुदत ठेव तारण कर्ज",
                ShortName = "मुदत ठेव तारण",
                InterestRate = 11m,
                InterestCalculationMethod = "Daily Reducing"
            });

            // 1 Active Loan + 1 Closed Loan (with residual balance that must NOT inflate TotalLoansOutstanding) + 1 Guarantor2 Loan
            db.LoanAccounts.AddRange(
                new LoanAccount
                {
                    LoanAccountID = 30,
                    BranchID = 1,
                    CustomerID = 101,
                    MemberID = 101,
                    LoanRateID = 1,
                    LoanAccountNo = "001-201-0000030-9",
                    SanctionedAmount = 40000m,
                    PrincipalBalance = 30000m,
                    InterestBalance = 0m,
                    OverdueInterestBalance = 0m,
                    InterestRate = 11m,
                    OpeningDate = new DateTime(2026, 4, 1),
                    LoanDisbursementDate = new DateTime(2026, 4, 1),
                    LastInstallmentPaidDate = new DateTime(2026, 6, 15),
                    MaturityDate = new DateTime(2027, 4, 1),
                    Status = "Active"
                },
                new LoanAccount
                {
                    LoanAccountID = 31,
                    BranchID = 1,
                    CustomerID = 101,
                    MemberID = 101,
                    LoanRateID = 1,
                    LoanAccountNo = "001-201-0000031-2",
                    SanctionedAmount = 20000m,
                    PrincipalBalance = 0m,
                    Status = "Closed",
                    OpeningDate = new DateTime(2024, 4, 1)
                },
                new LoanAccount
                {
                    LoanAccountID = 32,
                    BranchID = 1,
                    CustomerID = 102,
                    LoanRateID = 1,
                    LoanAccountNo = "001-201-0000032-4",
                    SanctionedAmount = 80000m,
                    PrincipalBalance = 60000m,
                    InterestBalance = 1200m,
                    OverdueInterestBalance = 500m,
                    Status = "Active",
                    Guarantor2CustomerID = 101,
                    OpeningDate = new DateTime(2025, 10, 1)
                });

            db.LoanCollections.Add(new LoanCollection
            {
                LoanCollectionID = 3001,
                LoanAccountID = 30,
                BranchID = 1,
                CollectionDate = new DateTime(2026, 6, 15, 14, 0, 0),
                TotalAmountReceived = 10450m,
                ReceiptNo = "RC-3001"
            });

            db.SaveChanges();
        }

        [Fact]
        public async Task GetMember360_SummaryModeWithoutTransactions_ComputesAllBalancesLastTxDatesAndGuarantor2Correctly()
        {
            var (provider, db, cache) = BuildTestServices(nameof(GetMember360_SummaryModeWithoutTransactions_ComputesAllBalancesLastTxDatesAndGuarantor2Correctly));
            using (provider)
            {
                SeedCustomer360Fixture(db);

                var controller = new ReportsController(db, cache)
                {
                    ControllerContext = CreateScopedControllerContext(provider)
                };

                var res = await controller.GetMember360(
                    memberId: null,
                    customerId: 101,
                    asOfDate: new DateTime(2026, 6, 15),
                    refresh: false,
                    includeTransactions: false);

                var ok = Assert.IsType<OkObjectResult>(res.Result);
                var dto = Assert.IsType<Member360Dto>(ok.Value);

                // Summary mode skips heavy RecentTransactions list while preserving accurate LastTxDate per module!
                Assert.Empty(dto.RecentTransactions);
                Assert.Equal("2026-06-10", dto.Portfolio.Savings.LastTxDate);
                Assert.Equal("2025-06-01", dto.Portfolio.FixedDeposits.LastTxDate);
                Assert.Equal("2026-06-15", dto.Portfolio.Loans.LastTxDate);

                // Verify deposits, loans, shares (from cached LedgerID MemberOpeningBalances), lien & Guarantor2 exposure
                Assert.Equal(65000m, dto.Balances.TotalDeposits); // 15,000 SB + 50,000 FD
                Assert.Equal(30000m, dto.Balances.TotalLoansOutstanding);
                Assert.Equal(2500m, dto.Balances.ShareCapital);
                Assert.Equal(375m, dto.Balances.DividendPayable);
                Assert.Equal(50000m, dto.Balances.LienLockedDeposits);
                Assert.Equal(61700m, dto.Balances.GuarantorExposure); // 60,000 + 1,200 + 500

                Assert.Single(dto.GuarantorLoans);
                Assert.Equal("जामीनदार २", dto.GuarantorLoans[0].GuarantorRole);
                Assert.Equal("महेश जाधव", dto.GuarantorLoans[0].BorrowerName);
                Assert.True(dto.GuarantorLoans[0].IsOverdue);
            }
        }

        [Fact]
        public async Task GetMember360RecentTransactions_LoadsTransactionsOnDemand_AndSortedDescending()
        {
            var (provider, db, cache) = BuildTestServices(nameof(GetMember360RecentTransactions_LoadsTransactionsOnDemand_AndSortedDescending));
            using (provider)
            {
                SeedCustomer360Fixture(db);

                var controller = new ReportsController(db, cache)
                {
                    ControllerContext = CreateScopedControllerContext(provider)
                };

                // 1. First call summary mode (no transactions)
                var summaryRes = await controller.GetMember360(null, 101, includeTransactions: false);
                var summaryOk = Assert.IsType<OkObjectResult>(summaryRes.Result);
                Assert.Empty(Assert.IsType<Member360Dto>(summaryOk.Value).RecentTransactions);

                // 2. Now fetch recent transactions on-demand
                var txRes = await controller.GetMember360RecentTransactions(null, 101);
                var txOk = Assert.IsType<OkObjectResult>(txRes.Result);
                var txList = Assert.IsType<List<RecentTransactionDto>>(txOk.Value);

                Assert.Equal(3, txList.Count);
                Assert.Equal("loans", txList[0].ModuleKey);   // 2026-06-15 14:00
                Assert.Equal("savings", txList[1].ModuleKey); // 2026-06-10 11:30
                Assert.Equal("fd", txList[2].ModuleKey);      // 2025-06-01 10:00
            }
        }

        [Fact]
        public async Task CustomersController_LightweightTrue_ReturnsCompactListWithTotalHeader()
        {
            var (provider, db, cache) = BuildTestServices(nameof(CustomersController_LightweightTrue_ReturnsCompactListWithTotalHeader));
            using (provider)
            {
                SeedCustomer360Fixture(db);

                var controller = new CustomersController(db, cache)
                {
                    ControllerContext = CreateScopedControllerContext(provider)
                };

                var res = await controller.GetCustomers(branchId: 1, lightweight: true);
                var ok = Assert.IsType<OkObjectResult>(res.Result);
                var items = Assert.IsAssignableFrom<IEnumerable<object>>(ok.Value).ToList();

                Assert.Equal(2, items.Count);
                Assert.Equal("2", controller.Response.Headers["X-Total-Count"].ToString());
            }
        }
    }
}
