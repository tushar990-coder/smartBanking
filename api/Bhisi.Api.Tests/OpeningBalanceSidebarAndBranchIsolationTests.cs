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
    public class OpeningBalanceSidebarAndBranchIsolationTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase($"ObSidebarBranchTests_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateUserContext(string role, int branchId, int userId = 99)
        {
            var claims = new[]
            {
                new Claim(ClaimTypes.NameIdentifier, userId.ToString()),
                new Claim(ClaimTypes.Name, $"{role}_{branchId}"),
                new Claim(ClaimTypes.Role, role),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString())
            };
            var identity = new ClaimsIdentity(claims, "TestAuth");
            return new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(identity)
                }
            };
        }

        private static async Task SeedAsync(AppDbContext db)
        {
            db.SansthaDetails.Add(new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "श्री चाचणी नागरी सहकारी पतसंस्था मर्या.",
                ShowOpeningBalanceInSidebar = true
            });

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false,
                IsOpeningBalanceLocked = false
            });

            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "001", BranchName = "मुख्य शाखा", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "002", BranchName = "गोटखिंडी शाखा", IsActive = true }
            );

            db.AccountGroups.Add(new AccountGroup
            {
                GroupID = 1,
                GroupName = "Personal Accounts",
                NatureOfGroup = "Assets"
            });

            db.Ledgers.Add(new Ledger
            {
                LedgerID = 10,
                GroupID = 1,
                LedgerName = "इतर खातेदार येणे",
                AccountType = "Personal Account",
                OpeningBalanceType = "Dr",
                IsActive = true
            });

            db.Customers.AddRange(
                new Customer { CustomerID = 101, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000101", FirstName = "राम", LastName = "जाधव", Status = "Active" },
                new Customer { CustomerID = 102, BranchID = 2, HomeBranchID = 2, CIFNo = "CIF000102", FirstName = "शाम", LastName = "पाटील", Status = "Active" }
            );

            db.Members.AddRange(
                new Member { MemberID = 201, BranchID = 1, CustomerID = 101, MemberCode = "MEM001", JoiningDate = new DateTime(2025, 4, 1), Status = "Active" },
                new Member { MemberID = 202, BranchID = 2, CustomerID = 102, MemberCode = "MEM002", JoiningDate = new DateTime(2025, 4, 1), Status = "Active" }
            );

            db.ShareAccounts.AddRange(
                new ShareAccount { ShareAccountId = 301, MemberId = 201, CustomerID = 101, TotalShareCount = 10, TotalShareAmount = 1000m, Status = "Active", OpeningDate = new DateTime(2026, 3, 31) },
                new ShareAccount { ShareAccountId = 302, MemberId = 202, CustomerID = 102, TotalShareCount = 5, TotalShareAmount = 500m, Status = "Active", OpeningDate = new DateTime(2026, 3, 31) }
            );

            db.ShareCertificates.AddRange(
                new ShareCertificate { CertificateId = 351, ShareAccountId = 301, CertificateNo = "SC001", NumberOfShares = 10, FaceValue = 100m, IssueDate = new DateTime(2026, 3, 31), Status = "OpeningBalance" },
                new ShareCertificate { CertificateId = 352, ShareAccountId = 302, CertificateNo = "SC002", NumberOfShares = 5, FaceValue = 100m, IssueDate = new DateTime(2026, 3, 31), Status = "OpeningBalance" }
            );

            db.CustomerOpeningBalances.AddRange(
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 401, BranchID = 1, CustomerID = 101, LedgerID = 10, Amount = 1500m, BalanceType = "Dr", SourceModule = "CustomerOpeningBalance" },
                new CustomerOpeningBalance { CustomerOpeningBalanceID = 402, BranchID = 2, CustomerID = 102, LedgerID = 10, Amount = 2500m, BalanceType = "Dr", SourceModule = "CustomerOpeningBalance" }
            );

            db.FdSchemes.Add(new FdScheme
            {
                FdSchemeID = 1,
                SchemeCode = "FD01",
                SchemeName = "ग्लोबल मुदत ठेव",
                BranchID = null,
                IsActive = true
            });

            db.RdSchemes.Add(new RdScheme
            {
                RdSchemeID = 1,
                SchemeCode = "RD01",
                SchemeName = "ग्लोबल आवर्ती ठेव",
                BranchID = null,
                IsActive = true
            });

            db.AssetCategories.Add(new AssetCategory
            {
                CategoryID = 1,
                CategoryCode = "FURN",
                CategoryName = "फर्निचर",
                UsefulLifeMonths = 120,
                DepreciationRate = 10m
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task SansthaDetails_OpeningBalanceMenuVisibility_AdminCanToggle_And_BranchUserBlocked()
        {
            using var db = CreateContext();
            await SeedAsync(db);

            var adminCtrl = new SansthaDetailsController(db)
            {
                ControllerContext = CreateUserContext("Admin", branchId: 1)
            };

            // Admin hides Opening Balance from Sidebar
            var hideRes = await adminCtrl.SetOpeningBalanceMenuVisibility(new SansthaDetailsController.ToggleOpeningBalanceMenuRequest
            {
                ShowInSidebar = false
            });
            Assert.IsType<OkObjectResult>(hideRes);
            Assert.False((await db.SansthaDetails.FirstAsync()).ShowOpeningBalanceInSidebar);

            // Editing Sanstha profile preserves false when payload keeps it false
            await adminCtrl.PutSansthaDetail(1, new SansthaDetail
            {
                SansthaID = 1,
                SansthaName = "श्री चाचणी नागरी सहकारी पतसंस्था मर्या.",
                ShowOpeningBalanceInSidebar = false
            });
            Assert.False((await db.SansthaDetails.FirstAsync()).ShowOpeningBalanceInSidebar);

            // Admin shows Opening Balance back in Sidebar
            var showRes = await adminCtrl.SetOpeningBalanceMenuVisibility(new SansthaDetailsController.ToggleOpeningBalanceMenuRequest
            {
                ShowInSidebar = true
            });
            Assert.IsType<OkObjectResult>(showRes);
            Assert.True((await db.SansthaDetails.FirstAsync()).ShowOpeningBalanceInSidebar);

            // Branch Manager cannot toggle visibility
            var branchCtrl = new SansthaDetailsController(db)
            {
                ControllerContext = CreateUserContext("Branch_Manager", branchId: 2)
            };
            var deniedRes = await branchCtrl.SetOpeningBalanceMenuVisibility(new SansthaDetailsController.ToggleOpeningBalanceMenuRequest
            {
                ShowInSidebar = false
            });
            Assert.IsType<ForbidResult>(deniedRes);
            Assert.True((await db.SansthaDetails.FirstAsync()).ShowOpeningBalanceInSidebar);

            // Auditor cannot toggle visibility
            var auditorCtrl = new SansthaDetailsController(db)
            {
                ControllerContext = CreateUserContext("Auditor", branchId: 1)
            };
            var auditorDenied = await auditorCtrl.SetOpeningBalanceMenuVisibility(new SansthaDetailsController.ToggleOpeningBalanceMenuRequest
            {
                ShowInSidebar = false
            });
            Assert.IsType<ForbidResult>(auditorDenied);
        }

        [Fact]
        public async Task OpeningBalanceControllers_StrictlyBlockCrossBranchWrites_ForBranchUsers()
        {
            using var db = CreateContext();
            await SeedAsync(db);
            var b2Ctx = CreateUserContext("Branch_Manager", branchId: 2);

            // 1. CustomerOpeningBalancesController
            var custObCtrl = new CustomerOpeningBalancesController(db) { ControllerContext = b2Ctx };
            var listRes = await custObCtrl.GetCustomerOpeningBalances("CustomerOpeningBalance");
            Assert.Single(listRes.Value!);
            Assert.Equal(402, listRes.Value!.First().CustomerOpeningBalanceID);

            var postCrossCust = await custObCtrl.PostCustomerOpeningBalance(new CustomerOpeningBalance
            {
                BranchID = 1,
                CustomerID = 101,
                LedgerID = 10,
                Amount = 500m,
                BalanceType = "Dr"
            });
            Assert.Equal(403, Assert.IsType<ObjectResult>(postCrossCust.Result).StatusCode);

            var delCrossCust = await custObCtrl.DeleteCustomerOpeningBalance(401);
            Assert.Equal(403, Assert.IsType<ObjectResult>(delCrossCust).StatusCode);

            // 2. SavingAccountsController.MigrateSavingAccountMaster
            var savingCtrl = new SavingAccountsController(db) { ControllerContext = b2Ctx };
            var savRes = await savingCtrl.MigrateSavingAccountMaster(new SavingAccountsController.CreateSavingAccountDto
            {
                BranchID = 1,
                CustomerID = 101,
                LedgerID = 10,
                OpeningBalance = 1000m
            });
            Assert.Equal(403, Assert.IsType<ObjectResult>(savRes.Result).StatusCode);

            // 3. FdAccountsController.MigrateFdAccount & BulkMigrateFdAccounts
            var fdCtrl = new FdAccountsController(db) { ControllerContext = b2Ctx };
            var fdSingle = await fdCtrl.MigrateFdAccount(new FdAccount
            {
                BranchID = 1,
                CustomerID = 101,
                FdSchemeID = 1,
                DepositAmount = 10000m,
                OpeningDate = new DateTime(2026, 3, 1),
                MaturityDate = new DateTime(2027, 3, 1)
            });
            Assert.Equal(403, Assert.IsType<ObjectResult>(fdSingle.Result).StatusCode);

            var fdBulk = await fdCtrl.BulkMigrateFdAccounts(new BulkMigrateFdRequest
            {
                Items = new List<BulkMigrateFdItemDto>
                {
                    new BulkMigrateFdItemDto
                    {
                        BranchID = 1,
                        CustomerID = 101,
                        FdSchemeID = 1,
                        DepositAmount = 10000m,
                        OpeningDate = new DateTime(2026, 3, 1),
                        MaturityDate = new DateTime(2027, 3, 1)
                    }
                }
            });
            Assert.Equal(403, Assert.IsType<ObjectResult>(fdBulk).StatusCode);

            // 4. RdAccountsController.MigrateRdAccount
            var rdCtrl = new RdAccountsController(db) { ControllerContext = b2Ctx };
            var rdRes = await rdCtrl.MigrateRdAccount(new RdAccount
            {
                BranchID = 1,
                CustomerID = 101,
                RdSchemeID = 1,
                InstallmentAmount = 500m,
                OpeningDate = new DateTime(2026, 3, 1),
                MaturityDate = new DateTime(2027, 3, 1)
            });
            Assert.Equal(403, Assert.IsType<ObjectResult>(rdRes.Result).StatusCode);

            // 5. AssetsController.PostOpeningBatch
            var assetCtrl = new AssetsController(db) { ControllerContext = b2Ctx };
            var assetRes = await assetCtrl.PostOpeningBatch(new AssetOpeningBatchDto
            {
                BranchID = 1,
                CategoryID = 1,
                AssetCode = "AST-001",
                AssetName = "टेबल",
                PurchaseDate = new DateTime(2026, 3, 1),
                OriginalCost = 2000m
            });
            Assert.Equal(403, Assert.IsType<ObjectResult>(assetRes.Result).StatusCode);

            // 6. BranchLedgerOpeningBalancesController.BulkSaveOpeningBalances
            var branchLedgerCtrl = new BranchLedgerOpeningBalancesController(db) { ControllerContext = b2Ctx };
            var blRes = await branchLedgerCtrl.BulkSaveOpeningBalances(new BranchLedgerOpeningBalancesController.BulkSaveOpeningBalanceRequest
            {
                BranchID = 1,
                FinancialYearID = 1,
                Items = new List<BranchLedgerOpeningBalancesController.BranchLedgerOpeningDto>
                {
                    new BranchLedgerOpeningBalancesController.BranchLedgerOpeningDto { LedgerID = 10, OpeningBalance = 1000m, OpeningBalanceType = "Dr" }
                }
            });
            Assert.IsType<ForbidResult>(blRes);

            // 7. ShareAccountsController.CreateOpeningBalance & GetOpeningBalances
            var shareCtrl = new ShareAccountsController(db, new VoucherRollbackAndDeleteService(db)) { ControllerContext = b2Ctx };
            var shareListRes = Assert.IsType<OkObjectResult>(await shareCtrl.GetOpeningBalances());
            var shareList = Assert.IsAssignableFrom<IEnumerable<object>>(shareListRes.Value);
            Assert.Single(shareList);

            var shareCreateRes = await shareCtrl.CreateOpeningBalance(new ShareAccountsController.ShareOpeningBalanceRequest
            {
                MemberId = 201,
                CustomerId = 101,
                LedgerId = 10,
                ShareQuantity = 5,
                FaceValue = 100m,
                OpeningDate = new DateTime(2026, 3, 31)
            });
            Assert.Equal(403, Assert.IsType<ObjectResult>(shareCreateRes).StatusCode);
            // 8. BranchLedgerOpeningBalancesController.GetLockStatus(light: true / false)
            db.BranchLedgerOpeningBalances.AddRange(
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 10, OpeningBalance = 1000m, OpeningBalanceType = "Dr" },
                new BranchLedgerOpeningBalance { BranchID = 1, FinancialYearID = 1, LedgerID = 11, OpeningBalance = 700m, OpeningBalanceType = "Cr" }
            );
            await db.SaveChangesAsync();

            var lightLock = Assert.IsType<OkObjectResult>(await branchLedgerCtrl.GetLockStatus(1, light: true));
            Assert.Equal("2026-27", lightLock.Value!.GetType().GetProperty("yearCode")!.GetValue(lightLock.Value));
            Assert.Equal(0m, Convert.ToDecimal(lightLock.Value!.GetType().GetProperty("totalDr")!.GetValue(lightLock.Value)));

            var fullLock = Assert.IsType<OkObjectResult>(await branchLedgerCtrl.GetLockStatus(1, light: false));
            Assert.Equal(1000m, Convert.ToDecimal(fullLock.Value!.GetType().GetProperty("totalDr")!.GetValue(fullLock.Value)));
            Assert.Equal(700m, Convert.ToDecimal(fullLock.Value!.GetType().GetProperty("totalCr")!.GetValue(fullLock.Value)));
            Assert.Equal(300m, Convert.ToDecimal(fullLock.Value!.GetType().GetProperty("difference")!.GetValue(fullLock.Value)));
            Assert.False((bool)fullLock.Value!.GetType().GetProperty("isBalanced")!.GetValue(fullLock.Value)!);
        }
    }
}
