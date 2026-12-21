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
    public class PigmyOpeningMultiBranchTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"PigmyOpeningMultiBranch_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateUserContext(string role, int branchId)
        {
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserId", "1"),
                new Claim(ClaimTypes.Name, role == "Admin" ? "admin" : "bambavade"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString())
            };
            var identity = new ClaimsIdentity(claims, "TestAuth");
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) }
            };
        }

        private static async Task SeedBaseDataAsync(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
            });

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "बांबवडे शाखा", BranchType = "Branch", IsActive = true }
            );

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "ठेवी", NatureOfGroup = "Liabilities" },
                new AccountGroup { GroupID = 2, GroupName = "व्याज खर्च", NatureOfGroup = "Expenses" }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 301, LedgerName = "पिग्मी ठेव", GroupID = 1, AccountType = "Liability", IsActive = true },
                new Ledger { LedgerID = 302, LedgerName = "पिग्मी व्याज खर्च", GroupID = 2, AccountType = "Expense", IsActive = true },
                new Ledger { LedgerID = 303, LedgerName = "देणे पिग्मी व्याज", GroupID = 1, AccountType = "Liability", IsActive = true }
            );

            db.PigmySchemes.Add(new PigmyScheme
            {
                PigmySchemeID = 10,
                SchemeCode = "301",
                SchemeName = "दैनिक पिग्मी योजना",
                InterestRate = 6.0m,
                TenureDays = 365,
                PigmyLiabilityLedgerID = 301,
                InterestExpenseLedgerID = 302,
                InterestPayableLedgerID = 303,
                InterestPostingMethod = "CapitalizeToPrincipal",
                Status = "Active"
            });

            db.PigmyAgents.Add(new PigmyAgent
            {
                PigmyAgentID = 20,
                AgentName = "एजंट रमेश",
                Status = "Active",
                BranchID = 2
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 101, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000101", FirstName = "राजेश", LastName = "पाटील", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 102, BranchID = 2, HomeBranchID = 2, CIFNo = "CIF000102", FirstName = "महेश", LastName = "जोशी", Status = "Active", IsDeleted = false }
            );

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task ImportPigmyOpeningBalances_BranchUser_ImportsIntoLoggedInBranch_EvenIfRequestBranchIsOne()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new PigmyAccountsController(db)
            {
                ControllerContext = CreateUserContext("BranchManager", branchId: 2)
            };

            var req = new PigmyOpeningImportRequestDto
            {
                BranchID = 1, // Simulate stale request BranchID=1 while logged in as Bambavade (BranchID=2)
                FinancialYear = "2025-2026",
                AsOfDate = new DateTime(2026, 3, 31),
                Rows = new List<PigmyOpeningImportRowDto>
                {
                    new PigmyOpeningImportRowDto
                    {
                        RowNumber = 2,
                        CustomerCif = "CIF000102",
                        SchemeCodeOrName = "301 - दैनिक पिग्मी योजना",
                        AgentCodeOrName = "एजंट रमेश",
                        LegacyAccountNumber = "101",
                        OpeningDate = new DateTime(2026, 3, 31),
                        OpeningBalance = 5000m,
                        DailyDepositAmount = 100m
                    }
                }
            };

            var res = await controller.ImportPigmyOpeningBalances(req);
            var ok = Assert.IsType<OkObjectResult>(res);
            Assert.NotNull(ok.Value);

            var saved = await db.PigmyAccounts.SingleAsync();
            Assert.Equal(2, saved.BranchID);
            Assert.StartsWith("002", saved.AccountNo);

            var branch2Ob = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(x => x.BranchID == 2 && x.LedgerID == 301);
            var branch1Ob = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(x => x.BranchID == 1 && x.LedgerID == 301);
            Assert.NotNull(branch2Ob);
            Assert.Equal(5000m, branch2Ob!.OpeningBalance);
            Assert.Equal("Cr", branch2Ob.OpeningBalanceType);
            Assert.Equal(0m, branch1Ob?.OpeningBalance ?? 0m);
        }

        [Fact]
        public async Task ImportPigmyOpeningBalances_HoUser_MultiBranchExcel_ImportsEachRowIntoRespectiveBranch()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new PigmyAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var req = new PigmyOpeningImportRequestDto
            {
                BranchID = 0,
                FinancialYear = "2025-2026",
                AsOfDate = new DateTime(2026, 3, 31),
                Rows = new List<PigmyOpeningImportRowDto>
                {
                    new PigmyOpeningImportRowDto
                    {
                        RowNumber = 2,
                        BranchCodeOrName = "001 - मुख्य शाखा",
                        CustomerCif = "CIF000101",
                        SchemeCodeOrName = "301 - दैनिक पिग्मी योजना",
                        AgentCodeOrName = "एजंट रमेश",
                        LegacyAccountNumber = "101", // Same legacy no in two different branches must succeed
                        OpeningDate = new DateTime(2026, 3, 31),
                        OpeningBalance = 3000m
                    },
                    new PigmyOpeningImportRowDto
                    {
                        RowNumber = 3,
                        BranchCodeOrName = "002 - बांबवडे शाखा",
                        CustomerCif = "CIF000102",
                        SchemeCodeOrName = "301 - दैनिक पिग्मी योजना",
                        AgentCodeOrName = "एजंट रमेश",
                        LegacyAccountNumber = "101",
                        OpeningDate = new DateTime(2026, 3, 31),
                        OpeningBalance = 7000m
                    }
                }
            };

            var res = await controller.ImportPigmyOpeningBalances(req);
            Assert.IsType<OkObjectResult>(res);

            var accounts = await db.PigmyAccounts.OrderBy(a => a.BranchID).ToListAsync();
            Assert.Equal(2, accounts.Count);
            Assert.Equal(1, accounts[0].BranchID);
            Assert.StartsWith("001", accounts[0].AccountNo);
            Assert.Equal(2, accounts[1].BranchID);
            Assert.StartsWith("002", accounts[1].AccountNo);

            var b1Gl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 1 && x.LedgerID == 301);
            var b2Gl = await db.BranchLedgerOpeningBalances.FirstAsync(x => x.BranchID == 2 && x.LedgerID == 301);
            Assert.Equal(3000m, b1Gl.OpeningBalance);
            Assert.Equal("Cr", b1Gl.OpeningBalanceType);
            Assert.Equal(7000m, b2Gl.OpeningBalance);
            Assert.Equal("Cr", b2Gl.OpeningBalanceType);
        }

        [Fact]
        public async Task BulkReassignBranch_MovesAccountsFromMainToBambavade_RegeneratesAccountNoAndResyncsGl()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new PigmyAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            // First import two accounts wrongly into Main Branch (1)
            var importRes = await controller.ImportPigmyOpeningBalances(new PigmyOpeningImportRequestDto
            {
                BranchID = 1,
                FinancialYear = "2025-2026",
                AsOfDate = new DateTime(2026, 3, 31),
                Rows = new List<PigmyOpeningImportRowDto>
                {
                    new PigmyOpeningImportRowDto { RowNumber = 2, CustomerCif = "CIF000101", SchemeCodeOrName = "301", AgentCodeOrName = "एजंट रमेश", LegacyAccountNumber = "501", OpeningDate = new DateTime(2026, 3, 31), OpeningBalance = 4000m },
                    new PigmyOpeningImportRowDto { RowNumber = 3, CustomerCif = "CIF000102", SchemeCodeOrName = "301", AgentCodeOrName = "एजंट रमेश", LegacyAccountNumber = "502", OpeningDate = new DateTime(2026, 3, 31), OpeningBalance = 6000m }
                }
            });
            Assert.IsType<OkObjectResult>(importRes);

            var oldAccounts = await db.PigmyAccounts.OrderBy(a => a.PigmyAccountID).ToListAsync();
            var oldAccNos = oldAccounts.Select(a => a.AccountNo).ToList();
            Assert.All(oldAccounts, a => Assert.Equal(1, a.BranchID));

            // Bulk reassign to Bambavade Branch (2)
            var reassignRes = await controller.BulkReassignBranch(new PigmyBulkReassignBranchRequestDto
            {
                TargetBranchID = 2,
                AccountIds = oldAccounts.Select(a => a.PigmyAccountID).ToList(),
                RegenerateAccountNo = true
            });
            Assert.IsType<OkObjectResult>(reassignRes);

            var movedAccounts = await db.PigmyAccounts.OrderBy(a => a.PigmyAccountID).ToListAsync();
            for (int i = 0; i < movedAccounts.Count; i++)
            {
                Assert.Equal(2, movedAccounts[i].BranchID);
                Assert.StartsWith("002", movedAccounts[i].AccountNo);
                Assert.Equal(oldAccNos[i], movedAccounts[i].PreviousAccountNo);
            }

            var b1Gl = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(x => x.BranchID == 1 && x.LedgerID == 301);
            var b2Gl = await db.BranchLedgerOpeningBalances.FirstOrDefaultAsync(x => x.BranchID == 2 && x.LedgerID == 301);
            Assert.Equal(0m, b1Gl?.OpeningBalance ?? 0m);
            Assert.NotNull(b2Gl);
            Assert.Equal(10000m, b2Gl!.OpeningBalance);
            Assert.Equal("Cr", b2Gl.OpeningBalanceType);
        }

        [Fact]
        public async Task BulkReassignBranch_RejectsAccountWithPostMigrationCollection()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var controller = new PigmyAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var importRes = await controller.ImportPigmyOpeningBalances(new PigmyOpeningImportRequestDto
            {
                BranchID = 1,
                FinancialYear = "2025-2026",
                AsOfDate = new DateTime(2026, 3, 31),
                Rows = new List<PigmyOpeningImportRowDto>
                {
                    new PigmyOpeningImportRowDto { RowNumber = 2, CustomerCif = "CIF000101", SchemeCodeOrName = "301", AgentCodeOrName = "एजंट रमेश", LegacyAccountNumber = "701", OpeningDate = new DateTime(2026, 3, 31), OpeningBalance = 2500m }
                }
            });
            Assert.IsType<OkObjectResult>(importRes);

            var acc = await db.PigmyAccounts.SingleAsync();
            db.PigmyCollections.Add(new PigmyCollection
            {
                PigmyAccountId = acc.PigmyAccountID,
                AgentId = 20,
                OpeningBalance = 2500m,
                CollectionAmount = 100m,
                ClosingBalance = 2600m,
                ReceiptNo = "REC-TEST-1",
                CollectionDate = new DateTime(2026, 4, 2),
                CollectionSource = "APP"
            });
            await db.SaveChangesAsync();

            var res = await controller.BulkReassignBranch(new PigmyBulkReassignBranchRequestDto
            {
                TargetBranchID = 2,
                AccountIds = new List<int> { acc.PigmyAccountID },
                RegenerateAccountNo = true
            });

            Assert.IsType<BadRequestObjectResult>(res);
            var unchanged = await db.PigmyAccounts.SingleAsync();
            Assert.Equal(1, unchanged.BranchID);
        }

        [Fact]
        public async Task OpeningBalanceReport_Pigmy_InitialMode_ReturnsOpeningPayableInterestAndReconcilesGl()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            var scheme = await db.PigmySchemes.FirstAsync(s => s.PigmySchemeID == 10);
            scheme.InterestPostingMethod = "ProvisionToPayable";
            await db.SaveChangesAsync();

            var accountsCtrl = new PigmyAccountsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var importRes = await accountsCtrl.ImportPigmyOpeningBalances(new PigmyOpeningImportRequestDto
            {
                BranchID = 1,
                FinancialYear = "2025-2026",
                AsOfDate = new DateTime(2026, 3, 31),
                Rows = new List<PigmyOpeningImportRowDto>
                {
                    new PigmyOpeningImportRowDto
                    {
                        RowNumber = 2,
                        CustomerCif = "CIF000101",
                        SchemeCodeOrName = "301",
                        AgentCodeOrName = "एजंट रमेश",
                        LegacyAccountNumber = "801",
                        OpeningDate = new DateTime(2026, 3, 31),
                        OpeningBalance = 5000m,
                        OpeningPayableInterest = 250m
                    }
                }
            });
            Assert.IsType<OkObjectResult>(importRes);

            var reportCtrl = new OpeningBalanceReportsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var reportRes = await reportCtrl.GetModuleReport("pigmy", branchId: 1, financialYearId: 1);
            var ok = Assert.IsType<OkObjectResult>(reportRes);

            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            var root = doc.RootElement;
            var row = root.GetProperty("rows")[0];
            Assert.Equal("ProvisionToPayable", row.GetProperty("interestPostingMethod").GetString());
            Assert.Equal(5000m, row.GetProperty("openingBalance").GetDecimal());
            Assert.Equal(250m, row.GetProperty("openingPayableInterest").GetDecimal());
            Assert.Equal(0m, row.GetProperty("capitalizedInterest").GetDecimal());

            var totals = root.GetProperty("totals");
            Assert.Equal(250m, totals.GetProperty("openingPayableInterest").GetDecimal());
            Assert.Equal(250m, totals.GetProperty("pigmyPayableGl").GetDecimal());
            Assert.Equal(0m, totals.GetProperty("pigmyPayableDiff").GetDecimal());
        }

        [Fact]
        public async Task OpeningBalanceReport_Pigmy_AsOfMode_SeparatesCapitalizedAndProvisionedInterest()
        {
            using var db = CreateContext();
            await SeedBaseDataAsync(db);

            // Second scheme using ProvisionToPayable
            db.PigmySchemes.Add(new PigmyScheme
            {
                PigmySchemeID = 11,
                SchemeCode = "302",
                SchemeName = "पिग्मी तरतूद योजना",
                InterestRate = 7.0m,
                TenureDays = 365,
                PigmyLiabilityLedgerID = 301,
                InterestExpenseLedgerID = 302,
                InterestPayableLedgerID = 303,
                InterestPostingMethod = "ProvisionToPayable",
                Status = "Active"
            });

            var capAcc = new PigmyAccount
            {
                PigmyAccountID = 901,
                AccountNo = "00130100000011",
                CustomerID = 101,
                BranchID = 1,
                PigmySchemeID = 10, // CapitalizeToPrincipal
                PigmyAgentID = 20,
                OpeningDate = new DateTime(2026, 3, 1),
                MaturityDate = new DateTime(2027, 3, 1),
                InterestRate = 6.0m,
                TotalDepositedAmount = 5120m,
                Status = "Active"
            };
            var provAcc = new PigmyAccount
            {
                PigmyAccountID = 902,
                AccountNo = "00130200000012",
                CustomerID = 102,
                BranchID = 1,
                PigmySchemeID = 11, // ProvisionToPayable
                PigmyAgentID = 20,
                OpeningDate = new DateTime(2026, 3, 1),
                MaturityDate = new DateTime(2027, 3, 1),
                InterestRate = 7.0m,
                TotalDepositedAmount = 4000m,
                Status = "Active"
            };
            db.PigmyAccounts.AddRange(capAcc, provAcc);

            db.PigmyOpeningBalances.AddRange(
                new PigmyOpeningBalance
                {
                    PigmyAccountID = 901,
                    FinancialYear = "2025-2026",
                    AsOfDate = new DateTime(2026, 3, 31),
                    MigratedBalanceAmount = 5000m,
                    OpeningPayableInterest = 0m,
                    IsPostedToLedger = true
                },
                new PigmyOpeningBalance
                {
                    PigmyAccountID = 902,
                    FinancialYear = "2025-2026",
                    AsOfDate = new DateTime(2026, 3, 31),
                    MigratedBalanceAmount = 4000m,
                    OpeningPayableInterest = 100m,
                    IsPostedToLedger = true
                }
            );

            db.PigmyInterestLogs.AddRange(
                new PigmyInterestLog
                {
                    PigmyAccountId = 901,
                    CalculationDate = new DateTime(2026, 9, 30),
                    PeriodStartDate = new DateTime(2026, 4, 1),
                    PeriodEndDate = new DateTime(2026, 9, 30),
                    InterestAmount = 120m,
                    PostingTarget = "Principal",
                    Status = "POSTED"
                },
                new PigmyInterestLog
                {
                    PigmyAccountId = 902,
                    CalculationDate = new DateTime(2026, 9, 30),
                    PeriodStartDate = new DateTime(2026, 4, 1),
                    PeriodEndDate = new DateTime(2026, 9, 30),
                    InterestAmount = 80m,
                    PostingTarget = "Payable",
                    Status = "POSTED"
                }
            );

            await db.SaveChangesAsync();

            var reportCtrl = new OpeningBalanceReportsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            var reportRes = await reportCtrl.GetModuleReport("pigmy", branchId: 1, asOfDate: new DateTime(2027, 3, 31));
            var ok = Assert.IsType<OkObjectResult>(reportRes);

            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            var rows = doc.RootElement.GetProperty("rows").EnumerateArray().ToList();
            Assert.Equal(2, rows.Count);

            var rCap = rows.Single(r => r.GetProperty("id").GetInt32() == 901);
            var rProv = rows.Single(r => r.GetProperty("id").GetInt32() == 902);

            Assert.Equal(120m, rCap.GetProperty("capitalizedInterest").GetDecimal());
            Assert.Equal(0m, rCap.GetProperty("openingPayableInterest").GetDecimal());

            Assert.Equal(0m, rProv.GetProperty("capitalizedInterest").GetDecimal());
            Assert.Equal(180m, rProv.GetProperty("openingPayableInterest").GetDecimal());

            var totals = doc.RootElement.GetProperty("totals");
            Assert.Equal(120m, totals.GetProperty("capitalizedInterest").GetDecimal());
            Assert.Equal(180m, totals.GetProperty("openingPayableInterest").GetDecimal());
        }
    }
}
