using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class LoanApplicationLegacyNumberTests
    {
        private static (ServiceProvider Provider, AppDbContext Db) BuildServices(string dbName)
        {
            var services = new ServiceCollection();
            services.AddDbContext<AppDbContext>(opts =>
                opts.UseInMemoryDatabase(dbName)
                    .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning)));

            var provider = services.BuildServiceProvider();
            return (provider, provider.GetRequiredService<AppDbContext>());
        }

        private static ControllerContext CreateAuthContext(IServiceProvider provider)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1"),
                new Claim("IsHeadOffice", "true"),
                new Claim("BusinessDate", "2026-06-30")
            };

            var httpContext = new DefaultHttpContext
            {
                RequestServices = provider,
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpContext.Request.Headers["X-Business-Date"] = "2026-06-30";

            return new ControllerContext { HttpContext = httpContext };
        }

        private static void SeedFixture(AppDbContext db)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanCode = "201",
                LoanType = "मेंबर कर्जे",
                ShortName = "मेंबर कर्जे",
                InterestRate = 15m,
                IsActive = true
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "संगीता", LastName = "चौगले", Status = "Active" },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "राजेश", LastName = "पाटील", Status = "Active" });

            // Existing Opening Balance Loan Account with LegacyAccountNumber = "1400"
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 10,
                BranchID = 1,
                CustomerID = 1,
                LoanRateID = 1,
                LoanAccountNo = "00120100000105",
                LegacyAccountNumber = "1400",
                IsOpeningBalance = true,
                OpeningDate = new DateTime(2026, 3, 31),
                SanctionedAmount = 100000m,
                PrincipalBalance = 80000m,
                PurePrincipalBalance = 80000m,
                InterestRate = 15m,
                DurationMonths = 12,
                Status = "Active"
            });

            // A Rejected application with "1500" must NOT advance sequence or block numbers
            db.LoanApplications.Add(new LoanApplication
            {
                LoanApplicationID = 50,
                BranchID = 1,
                CustomerID = 2,
                LoanRateID = 1,
                ApplicationNo = "APP-001-2606-050",
                ApplicationDate = new DateTime(2026, 6, 1),
                RequestedAmount = 25000m,
                InterestRate = 15m,
                DurationMonths = 12,
                NoOfInstallments = 12,
                InstallmentFrequency = "मासिक",
                LegacyAccountNumber = "1500",
                SanctionStatus = "Rejected"
            });

            db.SaveChanges();
        }

        [Fact]
        public async Task NextAccountNo_ContinuesFromOpeningBalance_And_PendingApplications_WithDuplicateGuard()
        {
            var (provider, db) = BuildServices(nameof(NextAccountNo_ContinuesFromOpeningBalance_And_PendingApplications_WithDuplicateGuard));
            using (provider)
            {
                SeedFixture(db);
                var ctx = CreateAuthContext(provider);
                var loanAccCtrl = new LoanAccountsController(db) { ControllerContext = ctx };
                var loanAppCtrl = new LoanApplicationsController(db) { ControllerContext = ctx };

                // 1. After OB "1400" (ignoring Rejected "1500"), next legacy must be "1401"
                var next1Res = await loanAccCtrl.GetNextAccountNo(branchId: 1, loanRateId: 1);
                var next1Obj = Assert.IsType<OkObjectResult>(next1Res.Result).Value!;
                using (var doc = JsonDocument.Parse(JsonSerializer.Serialize(next1Obj)))
                {
                    Assert.Equal("1400", doc.RootElement.GetProperty("lastLegacyAccountNo").GetString());
                    Assert.Equal("1401", doc.RootElement.GetProperty("nextLegacyAccountNo").GetString());
                }

                // 2. Save LoanApplication #1 with LegacyAccountNumber = "1401"
                var app1 = new LoanApplication
                {
                    BranchID = 1,
                    CustomerID = 1,
                    LoanRateID = 1,
                    ApplicationDate = new DateTime(2026, 6, 30),
                    RequestedAmount = 60000m,
                    InterestRate = 15m,
                    DurationMonths = 12,
                    NoOfInstallments = 1,
                    InstallmentFrequency = "वार्षिक",
                    LegacyAccountNumber = "1401"
                };
                var post1Res = await loanAppCtrl.PostLoanApplication(app1);
                var savedApp1 = Assert.IsType<LoanApplication>(Assert.IsType<OkObjectResult>(post1Res.Result).Value);
                Assert.Equal("1401", savedApp1.LegacyAccountNumber);

                // 3. Before disbursement, next-account-no must now suggest "1402"
                var next2Res = await loanAccCtrl.GetNextAccountNo(branchId: 1, loanRateId: 1);
                var next2Obj = Assert.IsType<OkObjectResult>(next2Res.Result).Value!;
                using (var doc = JsonDocument.Parse(JsonSerializer.Serialize(next2Obj)))
                {
                    Assert.Equal("1401", doc.RootElement.GetProperty("lastLegacyAccountNo").GetString());
                    Assert.Equal("1402", doc.RootElement.GetProperty("nextLegacyAccountNo").GetString());
                }

                // 4. Duplicate "1401" (already reserved on active Application #1) must be rejected
                var dupApp = new LoanApplication
                {
                    BranchID = 1,
                    CustomerID = 2,
                    LoanRateID = 1,
                    ApplicationDate = new DateTime(2026, 6, 30),
                    RequestedAmount = 40000m,
                    InterestRate = 15m,
                    DurationMonths = 12,
                    NoOfInstallments = 12,
                    InstallmentFrequency = "मासिक",
                    LegacyAccountNumber = "1401"
                };
                var dupRes = await loanAppCtrl.PostLoanApplication(dupApp);
                Assert.IsType<BadRequestObjectResult>(dupRes.Result);

                // 5. Duplicate "1400" (already used in Opening Balance) must also be rejected
                dupApp.LegacyAccountNumber = "1400";
                var dupObRes = await loanAppCtrl.PostLoanApplication(dupApp);
                Assert.IsType<BadRequestObjectResult>(dupObRes.Result);

                // 6. Editing Application #1 with its own "1401" must succeed
                db.ChangeTracker.Clear();
                savedApp1.RequestedAmount = 65000m;
                var putRes = await loanAppCtrl.PutLoanApplication(savedApp1.LoanApplicationID, savedApp1);
                Assert.IsType<NoContentResult>(putRes);

                // 7. excludeApplicationId must omit Application #1 from next-account-no calculation
                var exclRes = await loanAccCtrl.GetNextAccountNo(branchId: 1, loanRateId: 1, excludeApplicationId: savedApp1.LoanApplicationID);
                var exclObj = Assert.IsType<OkObjectResult>(exclRes.Result).Value!;
                using (var doc = JsonDocument.Parse(JsonSerializer.Serialize(exclObj)))
                {
                    Assert.Equal("1400", doc.RootElement.GetProperty("lastLegacyAccountNo").GetString());
                    Assert.Equal("1401", doc.RootElement.GetProperty("nextLegacyAccountNo").GetString());
                }
            }
        }
    }
}
