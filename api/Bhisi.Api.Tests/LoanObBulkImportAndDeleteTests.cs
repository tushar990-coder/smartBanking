using System;
using System.Collections.Generic;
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
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class LoanObBulkImportAndDeleteTests
    {
        private static AppDbContext CreateContext(string name)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"{name}_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext BuildContext(string role, int branchId, bool isHo = false)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "5"),
                new Claim(ClaimTypes.Name, "clerk"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHo ? "true" : "false")
            };
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static async Task SeedBaseAsync(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsOpeningBalanceLocked = false
            });
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "बांबवडे शाखा", BranchType = "Branch", IsActive = true }
            );
            db.AccountGroups.Add(new AccountGroup { GroupID = 1, GroupName = "कर्ज व अग्रिमे", NatureOfGroup = "Assets", IsActive = true });
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 201, GroupID = 1, LedgerCode = "LN-201", LedgerName = "पगार तारण कर्ज", AccountType = "Loan", IsActive = true },
                new Ledger { LedgerID = 202, GroupID = 1, LedgerCode = "LN-INT-202", LedgerName = "येणे व्याज", AccountType = "Asset", IsActive = true }
            );
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 10,
                LoanCode = "301",
                LoanType = "पगार तारण",
                ShortName = "पगार तारण",
                InterestRate = 15m,
                DurationMonths = 60,
                InstallmentCount = 60,
                InstallmentType = "मासिक",
                LoanLedgerID = 201,
                ReceivableInterestLedgerID = 202,
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 101,
                BranchID = 1,
                CIFNo = "CIF002041",
                FirstName = "सागर",
                LastName = "परिट",
                Status = "Active"
            });
            await db.SaveChangesAsync();
        }

        private static LoanOpeningBalanceDto MakeValidDto() => new()
        {
            BranchID = 1,
            CustomerID = 101,
            LoanRateID = 10,
            LegacyAccountNumber = "1",
            OpeningDate = new DateTime(2026, 3, 31),
            LoanDisbursementDate = new DateTime(2020, 4, 16),
            SanctionedAmount = 100000m,
            DisbursedAmount = 100000m,
            PrincipalBalance = 50000m,
            PurePrincipalBalance = 50000m,
            InterestRate = 15m,
            DurationMonths = 60,
            NoOfInstallments = 60,
            InstallmentFrequency = "मासिक"
        };

        [Fact]
        public async Task BulkImport_DurationMonths46000_Returns400WithRowErrors_Not500()
        {
            await using var db = CreateContext(nameof(BulkImport_DurationMonths46000_Returns400WithRowErrors_Not500));
            await SeedBaseAsync(db);
            var ctrl = new LoanAccountsController(db) { ControllerContext = BuildContext("Admin", 1, isHo: true) };

            var dto = MakeValidDto();
            dto.DurationMonths = 46000;

            var res = await ctrl.BulkImportOpeningBalances(new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 1,
                Items = new List<LoanOpeningBalanceDto> { dto }
            });

            var badReq = Assert.IsType<BadRequestObjectResult>(res);
            var json = JsonSerializer.Serialize(badReq.Value);
            Assert.Contains("rowErrors", json);
            Assert.Contains("46000", json);
            Assert.Empty(db.LoanAccounts);
        }

        [Fact]
        public async Task BulkImport_NoOfInstallmentsTooLarge_Returns400()
        {
            await using var db = CreateContext(nameof(BulkImport_NoOfInstallmentsTooLarge_Returns400));
            await SeedBaseAsync(db);
            var ctrl = new LoanAccountsController(db) { ControllerContext = BuildContext("Admin", 1, isHo: true) };

            var dto = MakeValidDto();
            dto.NoOfInstallments = 5000;

            var res = await ctrl.BulkImportOpeningBalances(new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 1,
                Items = new List<LoanOpeningBalanceDto> { dto }
            });

            var badReq = Assert.IsType<BadRequestObjectResult>(res);
            var json = JsonSerializer.Serialize(badReq.Value);
            Assert.Contains("rowErrors", json);
            Assert.Contains("5000", json);
        }

        [Fact]
        public async Task BulkImport_OutOfRangeMaturityYear_Returns400()
        {
            await using var db = CreateContext(nameof(BulkImport_OutOfRangeMaturityYear_Returns400));
            await SeedBaseAsync(db);
            var ctrl = new LoanAccountsController(db) { ControllerContext = BuildContext("Admin", 1, isHo: true) };

            var dto = MakeValidDto();
            dto.MaturityDate = new DateTime(2500, 1, 1);

            var res = await ctrl.BulkImportOpeningBalances(new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 1,
                Items = new List<LoanOpeningBalanceDto> { dto }
            });

            var badReq = Assert.IsType<BadRequestObjectResult>(res);
            var json = JsonSerializer.Serialize(badReq.Value);
            Assert.Contains("2500", json);
        }

        [Fact]
        public void GeneratePreviewSchedule_HugeDurationMonths_DoesNotThrowAndClamps()
        {
            var loanRate = new LoanRate
            {
                LoanRateID = 10,
                LoanCode = "301",
                LoanType = "पगार तारण",
                InterestRate = 15m,
                DurationMonths = 60,
                InstallmentType = "मासिक"
            };

            var schedule = LoanScheduleGenerator.GeneratePreviewSchedule(new LoanSchedulePreviewRequest
            {
                LoanRateID = 10,
                LoanAmount = 100000m,
                InterestRate = 15m,
                DurationMonths = 99999,
                NoOfInstallments = 0,
                InstallmentFrequency = "मासिक",
                LoanDisbursementDate = new DateTime(2025, 1, 1)
            }, loanRate);

            Assert.NotNull(schedule);
            Assert.NotEmpty(schedule);
            Assert.InRange(schedule.Count, 1, 1200);
        }

        [Fact]
        public async Task Clerk_CannotDelete_OtherBranch_LoanAccount_ReturnsForbid()
        {
            await using var db = CreateContext(nameof(Clerk_CannotDelete_OtherBranch_LoanAccount_ReturnsForbid));
            await SeedBaseAsync(db);
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 500,
                BranchID = 1,
                CustomerID = 101,
                LoanRateID = 10,
                LoanAccountNo = "001-301-0000500-1",
                OpeningDate = new DateTime(2026, 3, 31),
                SanctionedAmount = 50000m,
                PrincipalBalance = 25000m,
                IsOpeningBalance = true,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var ctrl = new LoanAccountsController(db) { ControllerContext = BuildContext("Clerk", branchId: 2, isHo: false) };

            var resById = await ctrl.DeleteLoanAccount(500);
            Assert.IsType<ForbidResult>(resById);

            var resByNo = await ctrl.DeleteLoanAccountByNo("001-301-0000500-1");
            Assert.IsType<ForbidResult>(resByNo);
        }
    }
}
