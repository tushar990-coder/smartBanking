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
    public class DaybookExplicitDateRangeTests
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

        private static void SeedDaybookFixture(AppDbContext db)
        {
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
                new AccountGroup { GroupID = 2, GroupName = "बचत ठेवी", NatureOfGroup = "Liabilities" });

            db.Ledgers.AddRange(
                new Ledger
                {
                    LedgerID = 158,
                    LedgerName = "हातातील रोख शिल्लक",
                    AccountType = "Cash",
                    GroupID = 1,
                    IsActive = true
                },
                new Ledger
                {
                    LedgerID = 46,
                    LedgerName = "सेव्हिंग ठेव",
                    AccountType = "Saving Deposit",
                    GroupID = 2,
                    IsActive = true
                });

            db.BranchLedgerOpeningBalances.Add(new BranchLedgerOpeningBalance
            {
                BranchLedgerOpeningBalanceID = 1,
                BranchID = 1,
                FinancialYearID = 1,
                LedgerID = 158,
                OpeningBalance = 10000m,
                OpeningBalanceType = "Dr"
            });

            AddCashVoucher(db, 101, "001-REC-26-27-00001", new DateTime(2026, 4, 1), isReceipt: true, amount: 2000m);
            AddCashVoucher(db, 102, "001-REC-26-27-00050", new DateTime(2026, 6, 30), isReceipt: true, amount: 3000m);
            AddCashVoucher(db, 103, "001-PAY-26-27-00080", new DateTime(2026, 9, 15), isReceipt: false, amount: 1500m);
            AddCashVoucher(db, 104, "001-REC-26-27-00120", new DateTime(2026, 12, 16), isReceipt: true, amount: 4000m);

            db.SaveChanges();
        }

        private static void AddCashVoucher(AppDbContext db, int voucherId, string voucherNo, DateTime date, bool isReceipt, decimal amount)
        {
            db.Vouchers.Add(new Voucher
            {
                VoucherID = voucherId,
                BranchID = 1,
                VoucherNo = voucherNo,
                VoucherDate = date,
                VoucherType = isReceipt ? "Receipt" : "Payment",
                TotalAmount = amount,
                Status = "Approved",
                Narration = isReceipt ? "बचत ठेव रोख जमा" : "बचत ठेव रोख नावे",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail
                    {
                        VoucherID = voucherId,
                        LedgerID = 158,
                        DrCr = isReceipt ? "Dr" : "Cr",
                        Amount = amount
                    },
                    new VoucherDetail
                    {
                        VoucherID = voucherId,
                        LedgerID = 46,
                        DrCr = isReceipt ? "Cr" : "Dr",
                        Amount = amount
                    }
                }
            });
        }

        [Fact]
        public async Task DaybookBatch_Legacy_And_Summary_ReturnFullExplicitDateRange_WhenSessionDateIsEarlier()
        {
            var (provider, db, cache) = BuildServices(nameof(DaybookBatch_Legacy_And_Summary_ReturnFullExplicitDateRange_WhenSessionDateIsEarlier));
            using (provider)
            {
                SeedDaybookFixture(db);

                // Logged in at 30/06/2026 while requesting 01/04/2026 to 16/12/2026
                var controller = new ReportsController(db, cache)
                {
                    ControllerContext = CreateSessionContext(provider, sessionBusinessDate: "2026-06-30")
                };

                var from = new DateTime(2026, 4, 1);
                var to = new DateTime(2026, 12, 16);

                var daybookRes = await controller.GetDaybookBatch(from, to, branchId: 1, voucherStatus: "approved");
                var daybookOk = Assert.IsType<OkObjectResult>(daybookRes.Result);
                var daybookBatch = Assert.IsType<DaybookBatchResponseDto>(daybookOk.Value);

                Assert.Equal(4, daybookBatch.Days.Count);
                Assert.Equal(new[] { "2026-04-01", "2026-06-30", "2026-09-15", "2026-12-16" }, daybookBatch.Days.Select(d => d.Date).ToArray());
                Assert.Equal(10000m, daybookBatch.Days[0].Data.OpeningBalance);
                Assert.Equal(12000m, daybookBatch.Days[0].Data.ClosingBalance);
                Assert.Equal(15000m, daybookBatch.Days[1].Data.ClosingBalance);
                Assert.Equal(13500m, daybookBatch.Days[2].Data.ClosingBalance);
                Assert.Equal(17500m, daybookBatch.Days[3].Data.ClosingBalance);

                var legacyRes = await controller.GetLegacyDaybookBatch(from, to, branchId: 1, voucherStatus: "approved");
                var legacyOk = Assert.IsType<OkObjectResult>(legacyRes.Result);
                var legacyBatch = Assert.IsType<DaybookBatchResponseDto>(legacyOk.Value);
                Assert.Equal(4, legacyBatch.Days.Count);
                Assert.Equal("2026-12-16", legacyBatch.Days.Last().Date);

                var summaryRes = await controller.GetDaybookSummaryBatch(from, to, branchId: 1, voucherStatus: "approved");
                var summaryOk = Assert.IsType<OkObjectResult>(summaryRes.Result);
                var summaryBatch = Assert.IsType<DaybookSummaryBatchResponseDto>(summaryOk.Value);
                Assert.Equal(4, summaryBatch.Days.Count);
                Assert.Equal("2026-12-16", summaryBatch.Days.Last().Date);
                Assert.Equal(17500m, summaryBatch.Days.Last().Data.ClosingBalance);
            }
        }

        [Fact]
        public async Task Daybook_RangeStartingAfterSessionLoginDate_IncludesPostSessionPriorCashMovementsInOpeningBalance()
        {
            var (provider, db, cache) = BuildServices(nameof(Daybook_RangeStartingAfterSessionLoginDate_IncludesPostSessionPriorCashMovementsInOpeningBalance));
            using (provider)
            {
                SeedDaybookFixture(db);
                // Add an August cash receipt (after login date 30/06/2026, before requested startDate 15/09/2026)
                AddCashVoucher(db, 105, "001-REC-26-27-00065", new DateTime(2026, 8, 10), isReceipt: true, amount: 5000m);
                await db.SaveChangesAsync();

                var controller = new ReportsController(db, cache)
                {
                    ControllerContext = CreateSessionContext(provider, sessionBusinessDate: "2026-06-30")
                };

                // Prior cash before 15/09/2026 = 10,000 (OB) + 2,000 (Apr) + 3,000 (Jun) + 5,000 (Aug) = 20,000
                var batchRes = await controller.GetDaybookBatch(new DateTime(2026, 9, 15), new DateTime(2026, 12, 16), branchId: 1, voucherStatus: "approved");
                var batchOk = Assert.IsType<OkObjectResult>(batchRes.Result);
                var batch = Assert.IsType<DaybookBatchResponseDto>(batchOk.Value);

                Assert.Equal(2, batch.Days.Count);
                Assert.Equal(20000m, batch.Days[0].Data.OpeningBalance);
                Assert.Equal(18500m, batch.Days[0].Data.ClosingBalance);
                Assert.Equal(22500m, batch.Days[1].Data.ClosingBalance);

                var singleDayRes = await controller.GetDaybook(new DateTime(2026, 9, 15), null, branchId: 1, voucherStatus: "approved");
                var singleOk = Assert.IsType<OkObjectResult>(singleDayRes.Result);
                var single = Assert.IsType<DaybookResponseDto>(singleOk.Value);
                Assert.Equal(20000m, single.OpeningBalance);
                Assert.Equal(18500m, single.ClosingBalance);
            }
        }

        [Fact]
        public async Task Daybook_StrictlyExcludesTomorrowAndFutureDates_EvenWhenRequestedToDateExceedsToday()
        {
            var (provider, db, cache) = BuildServices(nameof(Daybook_StrictlyExcludesTomorrowAndFutureDates_EvenWhenRequestedToDateExceedsToday));
            using (provider)
            {
                SeedDaybookFixture(db);
                DateTime realToday = DateTime.Today;
                DateTime tomorrow = realToday.AddDays(1);

                // Seed a tomorrow cash voucher (e.g. 17/12/2026) that must NEVER leak into reports
                AddCashVoucher(db, 199, "001-REC-26-27-00999", tomorrow, isReceipt: true, amount: 99000m);
                await db.SaveChangesAsync();

                var controller = new ReportsController(db, cache)
                {
                    ControllerContext = CreateSessionContext(provider, sessionBusinessDate: "2026-06-30")
                };

                var from = new DateTime(2026, 4, 1);
                var futureRequestedTo = realToday.AddDays(15);

                var daybookRes = await controller.GetDaybookBatch(from, futureRequestedTo, branchId: 1, voucherStatus: "approved");
                var daybookOk = Assert.IsType<OkObjectResult>(daybookRes.Result);
                var daybookBatch = Assert.IsType<DaybookBatchResponseDto>(daybookOk.Value);

                Assert.DoesNotContain(daybookBatch.Days, d => DateTime.Parse(d.Date).Date > realToday);
                Assert.Equal(17500m, daybookBatch.Days.Last().Data.ClosingBalance);

                var legacyRes = await controller.GetLegacyDaybookBatch(from, futureRequestedTo, branchId: 1, voucherStatus: "approved");
                var legacyBatch = Assert.IsType<DaybookBatchResponseDto>(Assert.IsType<OkObjectResult>(legacyRes.Result).Value);
                Assert.DoesNotContain(legacyBatch.Days, d => DateTime.Parse(d.Date).Date > realToday);

                var summaryRes = await controller.GetDaybookSummaryBatch(from, futureRequestedTo, branchId: 1, voucherStatus: "approved");
                var summaryBatch = Assert.IsType<DaybookSummaryBatchResponseDto>(Assert.IsType<OkObjectResult>(summaryRes.Result).Value);
                Assert.DoesNotContain(summaryBatch.Days, d => DateTime.Parse(d.Date).Date > realToday);
                Assert.Equal(17500m, summaryBatch.Days.Last().Data.ClosingBalance);
            }
        }
    }
}
