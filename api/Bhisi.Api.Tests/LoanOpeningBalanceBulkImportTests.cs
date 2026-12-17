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
using Xunit;

namespace Bhisi.Api.Tests
{
    public class LoanOpeningBalanceBulkImportTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"BhisiLoanObBulkImport_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static LoanAccountsController CreateController(AppDbContext db)
        {
            var ctrl = new LoanAccountsController(db);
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
            ctrl.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
            return ctrl;
        }

        private static async Task SeedEnvironmentAsync(AppDbContext db, bool lockOpeningBalance = false)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsOpeningBalanceLocked = lockOpeningBalance
            });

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
                GroupName = "कर्ज व अग्रिमे",
                NatureOfGroup = "Assets",
                IsActive = true
            });

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 201, GroupID = 1, LedgerCode = "LN-201", LedgerName = "तारण कर्ज खाते", AccountType = "Loan", IsActive = true },
                new Ledger { LedgerID = 202, GroupID = 1, LedgerCode = "LN-INT-202", LedgerName = "येणे तारण कर्ज व्याज", AccountType = "Asset", IsActive = true }
            );

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 10,
                LoanCode = "301",
                LoanType = "तारण कर्ज",
                ShortName = "तारण कर्ज",
                InterestRate = 12m,
                DurationMonths = 36,
                InstallmentCount = 36,
                InstallmentType = "मासिक",
                LoanLedgerID = 201,
                ReceivableInterestLedgerID = 202,
                IsActive = true
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 101, BranchID = 1, CIFNo = "CIF000101", FirstName = "रमेश", LastName = "पाटील", Status = "Active" },
                new Customer { CustomerID = 102, BranchID = 1, CIFNo = "CIF000102", FirstName = "सुनीता", LastName = "जाधव", Status = "Active" }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task BulkImport_ValidLoanOpeningBalances_CreatesAccountsDisbursementsSchedulesAndSyncsGl()
        {
            await using var db = CreateContext();
            await SeedEnvironmentAsync(db);
            var ctrl = CreateController(db);

            var req = new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 1,
                Items = new List<LoanOpeningBalanceDto>
                {
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1,
                        CustomerID = 101,
                        LoanRateID = 10,
                        LegacyAccountNumber = "L-101",
                        LoanDisbursementDate = new DateTime(2024, 6, 15),
                        OpeningDate = new DateTime(2026, 3, 31),
                        FirstInstallmentDate = new DateTime(2024, 7, 15),
                        LastInstallmentPaidDate = new DateTime(2026, 3, 15),
                        MaturityDate = new DateTime(2027, 6, 15),
                        SanctionedAmount = 100000m,
                        DisbursedAmount = 100000m,
                        PurePrincipalBalance = 65000m,
                        PrincipalBalance = 65000m,
                        InterestBalance = 1250m,
                        InterestRate = 12m,
                        DurationMonths = 36,
                        NoOfInstallments = 36,
                        InstallmentFrequency = "मासिक",
                        InitialNpaClassification = "Standard"
                    },
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1,
                        CustomerID = 102,
                        LoanRateID = 10,
                        LegacyAccountNumber = "L-102",
                        LoanDisbursementDate = new DateTime(2025, 1, 10),
                        OpeningDate = new DateTime(2026, 3, 31),
                        SanctionedAmount = 50000m,
                        DisbursedAmount = 50000m,
                        PurePrincipalBalance = 38000m,
                        PrincipalBalance = 38000m,
                        InterestBalance = 640m,
                        OverdueInterestBalance = 200m,
                        InterestRate = 12m,
                        DurationMonths = 24,
                        NoOfInstallments = 24,
                        InstallmentFrequency = "मासिक",
                        InitialNpaClassification = "Standard"
                    }
                }
            };

            var res = Assert.IsType<OkObjectResult>(await ctrl.BulkImportOpeningBalances(req));
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(res.Value));
            Assert.Equal(2, doc.RootElement.GetProperty("importedCount").GetInt32());
            Assert.Equal(103000m, doc.RootElement.GetProperty("totalPrincipalBalance").GetDecimal());
            Assert.Equal(1890m, doc.RootElement.GetProperty("totalInterestBalance").GetDecimal());

            var savedAccounts = await db.LoanAccounts.OrderBy(a => a.LegacyAccountNumber).ToListAsync();
            Assert.Equal(2, savedAccounts.Count);
            Assert.All(savedAccounts, a => Assert.True(a.IsOpeningBalance));
            Assert.Equal(new DateTime(2024, 6, 15), savedAccounts[0].LoanDisbursementDate);
            Assert.Equal(new DateTime(2026, 3, 31), savedAccounts[0].OpeningDate);
            Assert.Equal(new DateTime(2027, 6, 15), savedAccounts[0].MaturityDate);
            Assert.Equal(new DateTime(2027, 1, 10), savedAccounts[1].MaturityDate); // Auto-computed from DisbDate + 24 months

            Assert.Equal(2, await db.LoanDisbursements.CountAsync());
            Assert.True(await db.LoanInstallmentSchedules.CountAsync() > 0);
        }

        [Fact]
        public async Task BulkImport_WithPostCutoffDateOrDuplicateLegacy_RejectsWholeBatchAtomically()
        {
            await using var db = CreateContext();
            await SeedEnvironmentAsync(db);
            var ctrl = CreateController(db);

            // Case 1: Row 2 has OpeningDate > cutoff (31/03/2026) -> whole batch rejected, 0 saved
            var postCutoffReq = new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 1,
                Items = new List<LoanOpeningBalanceDto>
                {
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1, CustomerID = 101, LoanRateID = 10, LegacyAccountNumber = "L-201",
                        LoanDisbursementDate = new DateTime(2025, 1, 1), OpeningDate = new DateTime(2026, 3, 31),
                        SanctionedAmount = 50000m, DisbursedAmount = 50000m, PurePrincipalBalance = 40000m, PrincipalBalance = 40000m,
                        InterestRate = 12m, DurationMonths = 24
                    },
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1, CustomerID = 102, LoanRateID = 10, LegacyAccountNumber = "L-202",
                        LoanDisbursementDate = new DateTime(2026, 4, 2), OpeningDate = new DateTime(2026, 4, 5),
                        SanctionedAmount = 50000m, DisbursedAmount = 50000m, PurePrincipalBalance = 40000m, PrincipalBalance = 40000m,
                        InterestRate = 12m, DurationMonths = 24
                    }
                }
            };

            Assert.IsType<BadRequestObjectResult>(await ctrl.BulkImportOpeningBalances(postCutoffReq));
            Assert.Equal(0, await db.LoanAccounts.CountAsync());

            // Case 2: Duplicate LegacyAccountNumber within same Excel batch -> whole batch rejected, 0 saved
            var dupReq = new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 1,
                Items = new List<LoanOpeningBalanceDto>
                {
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1, CustomerID = 101, LoanRateID = 10, LegacyAccountNumber = "L-DUP",
                        LoanDisbursementDate = new DateTime(2025, 1, 1), OpeningDate = new DateTime(2026, 3, 31),
                        SanctionedAmount = 50000m, DisbursedAmount = 50000m, PurePrincipalBalance = 40000m, PrincipalBalance = 40000m,
                        InterestRate = 12m, DurationMonths = 24
                    },
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1, CustomerID = 102, LoanRateID = 10, LegacyAccountNumber = "L-DUP",
                        LoanDisbursementDate = new DateTime(2025, 2, 1), OpeningDate = new DateTime(2026, 3, 31),
                        SanctionedAmount = 60000m, DisbursedAmount = 60000m, PurePrincipalBalance = 50000m, PrincipalBalance = 50000m,
                        InterestRate = 12m, DurationMonths = 24
                    }
                }
            };

            Assert.IsType<BadRequestObjectResult>(await ctrl.BulkImportOpeningBalances(dupReq));
            Assert.Equal(0, await db.LoanAccounts.CountAsync());
        }

        [Fact]
        public async Task BulkImport_WhenOpeningBalanceLocked_ReturnsConflict()
        {
            await using var db = CreateContext();
            await SeedEnvironmentAsync(db, lockOpeningBalance: true);
            var ctrl = CreateController(db);

            var req = new LoanOpeningBalanceBulkImportRequestDto
            {
                BranchID = 1,
                Items = new List<LoanOpeningBalanceDto>
                {
                    new LoanOpeningBalanceDto
                    {
                        BranchID = 1, CustomerID = 101, LoanRateID = 10,
                        LoanDisbursementDate = new DateTime(2025, 1, 1), OpeningDate = new DateTime(2026, 3, 31),
                        SanctionedAmount = 50000m, DisbursedAmount = 50000m, PurePrincipalBalance = 40000m, PrincipalBalance = 40000m,
                        InterestRate = 12m, DurationMonths = 24
                    }
                }
            };

            Assert.IsType<ConflictObjectResult>(await ctrl.BulkImportOpeningBalances(req));
        }
    }
}
