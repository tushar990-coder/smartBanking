using System;
using System.Collections.Generic;
using System.Linq;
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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class LoanScheduleGeneratorTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static LoanRatesController CreateLoanRatesController(AppDbContext db)
        {
            var ctrl = new LoanRatesController(db);
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("IsHeadOffice", "true")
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

        [Fact]
        public void Schedule_ReducingEqualPrincipal_5YearAnnual_3LakhAt15Percent_DeclinesInterestCorrectly()
        {
            var rate = new LoanRate
            {
                LoanRateID = 1,
                LoanType = "मे. मध्यममुदत कर्जे",
                InterestRate = 15m,
                InterestCalculationMethod = "Reducing (घटती पद्धत)",
                LoanInstallmentType = "कर्जावरती",
                InstallmentType = "वार्षिक",
                DurationMonths = 60,
                InstallmentCount = 5
            };

            var req = new LoanSchedulePreviewRequest
            {
                LoanRateID = 1,
                LoanAmount = 300000m,
                InterestRate = 15m,
                NoOfInstallments = 5,
                DurationMonths = 60,
                InstallmentFrequency = "वार्षिक",
                LoanDisbursementDate = new DateTime(2026, 3, 31),
                FirstInstallmentDate = new DateTime(2026, 5, 1)
            };

            var chart = LoanScheduleGenerator.GeneratePreviewSchedule(req, rate);

            Assert.Equal(5, chart.Count);
            Assert.Equal(300000m, chart.Sum(x => x.Principal));
            Assert.Equal(new[] { 45000m, 36000m, 27000m, 18000m, 9000m }, chart.Select(x => x.Interest).ToArray());
            Assert.Equal(135000m, chart.Sum(x => x.Interest));
            Assert.Equal(435000m, chart.Sum(x => x.Total));
            Assert.Equal(0m, chart.Last().ClosingBalance);
        }

        [Fact]
        public void Schedule_ReducingEmi_5YearAnnual_3LakhAt15Percent_CalculatesStandardEmi()
        {
            var rate = new LoanRate
            {
                LoanRateID = 2,
                LoanType = "समान हप्ता कर्ज",
                InterestRate = 15m,
                InterestCalculationMethod = "Reducing (घटती पद्धत)",
                LoanInstallmentType = "समान हप्ता",
                InstallmentType = "वार्षिक",
                DurationMonths = 60,
                InstallmentCount = 5
            };

            var req = new LoanSchedulePreviewRequest
            {
                LoanRateID = 2,
                LoanAmount = 300000m,
                InterestRate = 15m,
                NoOfInstallments = 5,
                DurationMonths = 60,
                InstallmentFrequency = "वार्षिक",
                LoanDisbursementDate = new DateTime(2026, 4, 1),
                FirstInstallmentDate = new DateTime(2027, 4, 1)
            };

            var chart = LoanScheduleGenerator.GeneratePreviewSchedule(req, rate);

            Assert.Equal(5, chart.Count);
            Assert.Equal(300000m, chart.Sum(x => x.Principal));
            Assert.Equal(89495m, chart[0].Total);
            Assert.InRange(chart.Sum(x => x.Interest), 147465m, 147485m);
            Assert.Equal(0m, chart.Last().ClosingBalance);
        }

        [Fact]
        public void Schedule_DailyReducing_UsesActualCalendarDays36500()
        {
            var rate = new LoanRate
            {
                LoanRateID = 3,
                LoanType = "दैनिक घटती कर्ज",
                InterestRate = 15m,
                InterestCalculationMethod = "Daily Reducing (दैनिक घटती)",
                LoanInstallmentType = "कर्जावरती",
                InstallmentType = "वार्षिक",
                DurationMonths = 60,
                InstallmentCount = 5
            };

            var req = new LoanSchedulePreviewRequest
            {
                LoanRateID = 3,
                LoanAmount = 300000m,
                InterestRate = 15m,
                NoOfInstallments = 5,
                DurationMonths = 60,
                InstallmentFrequency = "वार्षिक",
                LoanDisbursementDate = new DateTime(2026, 3, 31),
                FirstInstallmentDate = new DateTime(2026, 5, 1) // 31 days
            };

            var chart = LoanScheduleGenerator.GeneratePreviewSchedule(req, rate);

            Assert.Equal(5, chart.Count);
            Assert.Equal(31, chart[0].Days);
            // 300,000 * 31 * 15 / 36500 = 3821.92 -> 3822
            Assert.Equal(3822m, chart[0].Interest);
            Assert.Equal(300000m, chart.Sum(x => x.Principal));
            Assert.Equal(0m, chart.Last().ClosingBalance);
        }

        [Fact]
        public void Schedule_InterestOnlyBullet_ZeroPrincipalUntilFinalInstallment()
        {
            var rate = new LoanRate
            {
                LoanRateID = 4,
                LoanType = "व्याजवरती कर्ज",
                InterestRate = 12m,
                InterestCalculationMethod = "Reducing (घटती पद्धत)",
                LoanInstallmentType = "व्याजवरती",
                InstallmentType = "मासिक",
                DurationMonths = 6,
                InstallmentCount = 6
            };

            var req = new LoanSchedulePreviewRequest
            {
                LoanRateID = 4,
                LoanAmount = 100000m,
                InterestRate = 12m,
                NoOfInstallments = 6,
                DurationMonths = 6,
                InstallmentFrequency = "मासिक",
                LoanDisbursementDate = new DateTime(2026, 4, 1),
                FirstInstallmentDate = new DateTime(2026, 5, 1)
            };

            var chart = LoanScheduleGenerator.GeneratePreviewSchedule(req, rate);

            Assert.Equal(6, chart.Count);
            // Installments 1..5: Principal=0, Interest=1000, Balance=100000
            for (int i = 0; i < 5; i++)
            {
                Assert.Equal(0m, chart[i].Principal);
                Assert.Equal(1000m, chart[i].Interest);
                Assert.Equal(1000m, chart[i].Total);
                Assert.Equal(100000m, chart[i].ClosingBalance);
            }
            // Final installment: Principal=100000, Interest=1000, Total=101000, Balance=0
            Assert.Equal(100000m, chart[5].Principal);
            Assert.Equal(1000m, chart[5].Interest);
            Assert.Equal(101000m, chart[5].Total);
            Assert.Equal(0m, chart[5].ClosingBalance);
            Assert.Equal(1000m, LoanScheduleGenerator.ResolveDefaultInstallmentAmount(chart, rate));
        }

        [Fact]
        public void Schedule_FlatMethod_EqualInterestAndPrincipal()
        {
            var rate = new LoanRate
            {
                LoanRateID = 5,
                LoanType = "फ्लॅट कर्ज",
                InterestRate = 15m,
                InterestCalculationMethod = "Flat (फ्लॅट)",
                LoanInstallmentType = "फ्लॅट हप्ता",
                InstallmentType = "वार्षिक",
                DurationMonths = 60,
                InstallmentCount = 5
            };

            var req = new LoanSchedulePreviewRequest
            {
                LoanRateID = 5,
                LoanAmount = 300000m,
                InterestRate = 15m,
                NoOfInstallments = 5,
                DurationMonths = 60,
                InstallmentFrequency = "वार्षिक",
                LoanDisbursementDate = new DateTime(2026, 3, 31),
                FirstInstallmentDate = new DateTime(2026, 5, 1)
            };

            var chart = LoanScheduleGenerator.GeneratePreviewSchedule(req, rate);

            Assert.Equal(5, chart.Count);
            Assert.All(chart, row =>
            {
                Assert.Equal(60000m, row.Principal);
                Assert.Equal(45000m, row.Interest);
                Assert.Equal(105000m, row.Total);
            });
            Assert.Equal(300000m, chart.Sum(x => x.Principal));
            Assert.Equal(225000m, chart.Sum(x => x.Interest));
            Assert.Equal(525000m, chart.Sum(x => x.Total));
        }

        [Fact]
        public async Task LoanRatesController_RegenerateSchedules_UpdatesActiveLoans_PreservesPaidStatus_AndSkipsClosed()
        {
            using var db = CreateDbContext(nameof(LoanRatesController_RegenerateSchedules_UpdatesActiveLoans_PreservesPaidStatus_AndSkipsClosed));

            // Scheme switched to Reducing + Equal Principal (कर्जावरती)
            var rate = new LoanRate
            {
                LoanRateID = 10,
                LoanCode = "LN10",
                LoanType = "मे. मध्यममुदत कर्जे",
                InterestRate = 15m,
                InterestCalculationMethod = "Reducing (घटती पद्धत)",
                LoanInstallmentType = "कर्जावरती",
                InstallmentType = "वार्षिक",
                DurationMonths = 60,
                InstallmentCount = 5
            };

            // Active loan still holding stale Flat InstallmentAmount = 1,05,000 and stale Flat schedules (45,000 x 5)
            var activeLoan = new LoanAccount
            {
                LoanAccountID = 101,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 10,
                LoanAccountNo = "001-202-0000437-8",
                Status = "Active",
                IsOpeningBalance = true,
                SanctionedAmount = 300000m,
                PrincipalBalance = 240000m, // 60,000 paid -> 1st installment covered
                OpeningPrincipalBalance = 240000m,
                InterestRate = 15m,
                DurationMonths = 60,
                NoOfInstallments = 5,
                InstallmentFrequency = "वार्षिक",
                InstallmentAmount = 105000m, // Stale Flat EMI — must NOT be treated as principal!
                LoanDisbursementDate = new DateTime(2026, 3, 31),
                OpeningDate = new DateTime(2026, 3, 31),
                FirstInstallmentDate = new DateTime(2026, 5, 1)
            };

            // Closed loan — must NOT be touched!
            var closedLoan = new LoanAccount
            {
                LoanAccountID = 102,
                BranchID = 1,
                CustomerID = 2,
                LoanRateID = 10,
                LoanAccountNo = "001-202-0000999-9",
                Status = "Closed",
                SanctionedAmount = 100000m,
                PrincipalBalance = 0m,
                InterestRate = 15m,
                DurationMonths = 12,
                NoOfInstallments = 1,
                InstallmentAmount = 115000m,
                OpeningDate = new DateTime(2025, 1, 1)
            };

            db.LoanRates.Add(rate);
            db.LoanAccounts.AddRange(activeLoan, closedLoan);
            db.LoanInstallmentSchedules.AddRange(
                new LoanInstallmentSchedule { LoanAccountID = 101, InstallmentNo = 1, DueDate = new DateTime(2026, 5, 1), PrincipalAmount = 60000m, InterestAmount = 45000m, TotalAmount = 105000m, Status = "Pending" },
                new LoanInstallmentSchedule { LoanAccountID = 101, InstallmentNo = 2, DueDate = new DateTime(2027, 5, 1), PrincipalAmount = 60000m, InterestAmount = 45000m, TotalAmount = 105000m, Status = "Pending" },
                new LoanInstallmentSchedule { LoanAccountID = 102, InstallmentNo = 1, DueDate = new DateTime(2026, 1, 1), PrincipalAmount = 100000m, InterestAmount = 15000m, TotalAmount = 115000m, Status = "Paid" }
            );
            await db.SaveChangesAsync();

            var controller = CreateLoanRatesController(db);

            // Preview first
            var previewRes = await controller.PreviewRegenerateSchedules(10);
            Assert.IsType<OkObjectResult>(previewRes);

            // Execute Regeneration
            var runRes = await controller.RegenerateSchedulesForScheme(10);
            Assert.IsType<OkObjectResult>(runRes);

            // Verify Active Loan updated cleanly with Reducing declining interest & corrected InstallmentAmount (60,000)
            var reloadedActive = await db.LoanAccounts.FindAsync(101);
            Assert.Equal(60000m, reloadedActive!.InstallmentAmount);

            var activeScheds = await db.LoanInstallmentSchedules
                .Where(s => s.LoanAccountID == 101)
                .OrderBy(s => s.InstallmentNo)
                .ToListAsync();

            Assert.Equal(5, activeScheds.Count);
            Assert.Equal(new[] { 45000m, 36000m, 27000m, 18000m, 9000m }, activeScheds.Select(s => s.InterestAmount).ToArray());
            Assert.Equal("Paid", activeScheds[0].Status); // 60,000 already paid
            Assert.NotEqual("Paid", activeScheds[1].Status);

            // Verify Closed Loan untouched
            var reloadedClosed = await db.LoanAccounts.FindAsync(102);
            Assert.Equal(115000m, reloadedClosed!.InstallmentAmount);
            var closedSched = Assert.Single(await db.LoanInstallmentSchedules.Where(s => s.LoanAccountID == 102).ToListAsync());
            Assert.Equal("Paid", closedSched.Status);
            Assert.Equal(15000m, closedSched.InterestAmount);
        }
    }
}
