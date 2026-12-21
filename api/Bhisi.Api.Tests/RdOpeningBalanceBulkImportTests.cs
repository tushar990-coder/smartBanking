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
    public class RdOpeningBalanceBulkImportTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"RdOpeningBulk_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateHoAdminContext()
        {
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", "1")
            };
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
                }
            };
        }

        private static async Task SeedEnvironmentAsync(AppDbContext db)
        {
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "बांबवडे शाखा", BranchType = "Branch", IsActive = true }
            );

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.AccountGroups.Add(new AccountGroup
            {
                GroupID = 1,
                GroupName = "ठेवी",
                NatureOfGroup = "Liabilities"
            });

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 601, LedgerName = "आरडी ठेव योजना १", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 602, LedgerName = "देणे आरडी व्याज १", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 603, LedgerName = "आरडी ठेव योजना २", GroupID = 1, AccountType = "Liability", IsActive = true }
            );

            db.Customers.AddRange(
                new Customer { CustomerID = 81, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000081", FirstName = "अजय", LastName = "पाटील", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 82, BranchID = 2, HomeBranchID = 2, CIFNo = "CIF000082", FirstName = "विजय", LastName = "कुलकर्णी", Status = "Active", IsDeleted = false }
            );

            db.RdSchemes.AddRange(
                new RdScheme
                {
                    RdSchemeID = 31,
                    SchemeCode = "501",
                    SchemeCodeNumeric = 501,
                    SchemeName = "आवर्ती तरतूद योजना",
                    DurationMonths = 12,
                    MinimumInstallment = 500m,
                    MaximumInstallment = 50000m,
                    InterestRate = 8.0m,
                    InterestMethod = "Compound",
                    CompoundingFrequency = "Quarterly",
                    InterestPostingMethod = "ProvisionToPayable",
                    RdLiabilityLedgerID = 601,
                    InterestPayableLedgerID = 602,
                    IsActive = true
                },
                new RdScheme
                {
                    RdSchemeID = 32,
                    SchemeCode = "502",
                    SchemeCodeNumeric = 502,
                    SchemeName = "आवर्ती मुद्दल जमा योजना",
                    DurationMonths = 24,
                    MinimumInstallment = 500m,
                    MaximumInstallment = 50000m,
                    InterestRate = 8.5m,
                    InterestMethod = "Compound",
                    CompoundingFrequency = "Quarterly",
                    InterestPostingMethod = "CapitalizeToPrincipal",
                    RdLiabilityLedgerID = 603,
                    InterestPayableLedgerID = null,
                    IsActive = true
                }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task ImportRdOpeningBalances_MultiBranchAndMultiScheme_PersistsAccountsSchedulesAccrualAndSyncsGl()
        {
            using var db = CreateContext();
            await SeedEnvironmentAsync(db);

            var controller = new RdAccountsController(db) { ControllerContext = CreateHoAdminContext() };

            var res = await controller.ImportRdOpeningBalances(new RdAccountsController.RdOpeningImportRequestDto
            {
                BranchID = 1,
                Rows = new List<RdAccountsController.RdOpeningImportRowDto>
                {
                    new RdAccountsController.RdOpeningImportRowDto
                    {
                        RowNumber = 2,
                        BranchCodeOrName = "मुख्य शाखा",
                        CustomerCif = "CIF000081",
                        SchemeCodeOrName = "501 - आवर्ती तरतूद योजना",
                        LegacyAccountNumber = "RD-OLD-1",
                        OpeningDate = new DateTime(2025, 10, 1),
                        InstallmentAmount = 1000m,
                        TotalPaidInstallments = 6,
                        TotalDepositedAmount = 6000m,
                        LegacyAccruedInt = 240m
                    },
                    new RdAccountsController.RdOpeningImportRowDto
                    {
                        RowNumber = 3,
                        BranchCodeOrName = "002",
                        CustomerCif = "CIF000082",
                        SchemeCodeOrName = "502",
                        LegacyAccountNumber = "RD-OLD-1",
                        OpeningDate = new DateTime(2025, 7, 1),
                        InstallmentAmount = 500m,
                        TotalPaidInstallments = 9,
                        TotalDepositedAmount = 4500m,
                        LegacyAccruedInt = 0m
                    }
                }
            });

            Assert.IsType<OkObjectResult>(res);

            var accs = await db.RdAccounts.OrderBy(a => a.BranchID).ToListAsync();
            Assert.Equal(2, accs.Count);

            var acc1 = accs[0];
            Assert.Equal(1, acc1.BranchID);
            Assert.Equal(31, acc1.RdSchemeID);
            Assert.Equal(6000m, acc1.TotalDepositedAmount);
            Assert.Equal(240m, acc1.LegacyAccruedInt);
            Assert.True(acc1.IsLegacyAccount);

            var acc2 = accs[1];
            Assert.Equal(2, acc2.BranchID);
            Assert.Equal(32, acc2.RdSchemeID);
            Assert.Equal(4500m, acc2.TotalDepositedAmount);

            Assert.Contains(await db.RdTransactions.ToListAsync(), t =>
                t.RdAccountID == acc1.RdAccountID &&
                t.TransactionType == "Accrual" &&
                t.InterestAmount == 240m &&
                t.Narration != null &&
                t.Narration.Contains("मायग्रेटेड आरडी संचित व्याज"));

            Assert.NotEmpty(await db.RDInstallmentSchedules.Where(s => s.RdAccountID == acc1.RdAccountID).ToListAsync());
            Assert.NotEmpty(await db.RDInstallmentSchedules.Where(s => s.RdAccountID == acc2.RdAccountID).ToListAsync());
        }

        [Fact]
        public async Task ImportRdOpeningBalances_MissingPayableLedgerOrDuplicateLegacy_RejectsAtomically()
        {
            using var db = CreateContext();
            await SeedEnvironmentAsync(db);

            // Scheme 33 is ProvisionToPayable with NO InterestPayableLedgerID
            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 33,
                SchemeCode = "503",
                SchemeCodeNumeric = 503,
                SchemeName = "अपूर्ण तरतूद RD योजना",
                DurationMonths = 12,
                MinimumInstallment = 500m,
                MaximumInstallment = 50000m,
                InterestRate = 7.5m,
                InterestPostingMethod = "ProvisionToPayable",
                RdLiabilityLedgerID = 601,
                InterestPayableLedgerID = null,
                IsActive = true
            });
            await db.SaveChangesAsync();

            var controller = new RdAccountsController(db) { ControllerContext = CreateHoAdminContext() };

            // Missing payable ledger on ProvisionToPayable scheme
            var missingPayRes = await controller.ImportRdOpeningBalances(new RdAccountsController.RdOpeningImportRequestDto
            {
                BranchID = 1,
                Rows = new List<RdAccountsController.RdOpeningImportRowDto>
                {
                    new RdAccountsController.RdOpeningImportRowDto
                    {
                        RowNumber = 2,
                        CustomerCif = "CIF000081",
                        RdSchemeID = 31,
                        LegacyAccountNumber = "OK-1",
                        InstallmentAmount = 1000m,
                        TotalPaidInstallments = 5
                    },
                    new RdAccountsController.RdOpeningImportRowDto
                    {
                        RowNumber = 3,
                        CustomerCif = "CIF000081",
                        RdSchemeID = 33,
                        LegacyAccountNumber = "BAD-1",
                        InstallmentAmount = 1000m,
                        TotalPaidInstallments = 5
                    }
                }
            });
            Assert.IsType<BadRequestObjectResult>(missingPayRes);
            Assert.Empty(await db.RdAccounts.ToListAsync());

            // Duplicate LegacyAccountNumber in same branch + scheme inside same Excel file
            var dupRes = await controller.ImportRdOpeningBalances(new RdAccountsController.RdOpeningImportRequestDto
            {
                BranchID = 1,
                Rows = new List<RdAccountsController.RdOpeningImportRowDto>
                {
                    new RdAccountsController.RdOpeningImportRowDto
                    {
                        RowNumber = 2,
                        CustomerCif = "CIF000081",
                        RdSchemeID = 31,
                        LegacyAccountNumber = "DUP-1",
                        InstallmentAmount = 1000m,
                        TotalPaidInstallments = 5
                    },
                    new RdAccountsController.RdOpeningImportRowDto
                    {
                        RowNumber = 3,
                        CustomerCif = "CIF000081",
                        RdSchemeID = 31,
                        LegacyAccountNumber = "DUP-1",
                        InstallmentAmount = 1000m,
                        TotalPaidInstallments = 3
                    }
                }
            });
            Assert.IsType<BadRequestObjectResult>(dupRes);
            Assert.Empty(await db.RdAccounts.ToListAsync());
        }

        [Fact]
        public async Task ImportRdOpeningBalances_WithLegacyAccruedInt_IsRecognizedByClosureSettlementHelper()
        {
            using var db = CreateContext();
            await SeedEnvironmentAsync(db);

            var controller = new RdAccountsController(db) { ControllerContext = CreateHoAdminContext() };
            var res = await controller.ImportRdOpeningBalances(new RdAccountsController.RdOpeningImportRequestDto
            {
                BranchID = 1,
                Rows = new List<RdAccountsController.RdOpeningImportRowDto>
                {
                    new RdAccountsController.RdOpeningImportRowDto
                    {
                        RowNumber = 2,
                        CustomerCif = "CIF000081",
                        RdSchemeID = 31,
                        LegacyAccountNumber = "CLO-CHK-1",
                        OpeningDate = new DateTime(2025, 4, 1),
                        InstallmentAmount = 1000m,
                        TotalPaidInstallments = 10,
                        TotalDepositedAmount = 10000m,
                        LegacyAccruedInt = 350m
                    }
                }
            });
            Assert.IsType<OkObjectResult>(res);

            var imported = await db.RdAccounts.SingleAsync();
            var (glProvisioned, subLedgerAccrued) = await RdClosureSettlementHelper.ComputeRdAccrualStateAsync(db, imported);

            // Exact narration phrase prevents double-counting: glProvisioned MUST be 350 (NOT 700!)
            Assert.Equal(350m, glProvisioned);
            Assert.Equal(350m, subLedgerAccrued);
        }
    }
}
