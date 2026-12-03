using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class BranchWiseCustomerEntryTests
    {
        private static readonly JsonSerializerOptions JsonOpts = new()
        {
            PropertyNameCaseInsensitive = true,
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
        };

        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateAuthContext(int branchId = 1, bool isHo = true)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Name, isHo ? "admin" : $"bm_branch_{branchId}"),
                new Claim(ClaimTypes.Role, isHo ? "Admin" : "BranchManager"),
                new Claim("BranchID", branchId.ToString()),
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

        private static async Task SeedBranchesAsync(AppDbContext db)
        {
            db.Branches.AddRange(
                new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true },
                new Branch { BranchID = 2, BranchCode = "BR2", BranchName = "इचलकरंजी शाखा", BranchType = "Branch", IsActive = true },
                new Branch { BranchID = 3, BranchCode = "BR3", BranchName = "बंद शाखा", BranchType = "Branch", IsActive = false }
            );
            await db.SaveChangesAsync();
        }

        private static JsonElement ParseOkJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        [Fact]
        public async Task Branch2Empty_WhenHoPopulated_StartsLegacyNoAt1_WhileCifContinuesGlobally()
        {
            using var db = CreateDbContext(nameof(Branch2Empty_WhenHoPopulated_StartsLegacyNoAt1_WhileCifContinuesGlobally));
            await SeedBranchesAsync(db);

            // HO (Branch #1) already has customers 1..5
            for (int i = 1; i <= 5; i++)
            {
                db.Customers.Add(new Customer
                {
                    CustomerID = i,
                    BranchID = 1,
                    HomeBranchID = 1,
                    CIFNo = $"CIF{i:D6}",
                    LegacyCustomerNo = i.ToString(),
                    FirstName = $"हो_{i}",
                    LastName = "पाटील",
                    Status = "Active",
                    IsDeleted = false
                });
            }
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomersController(db, cache) { ControllerContext = CreateAuthContext(branchId: 1, isHo: true) };

            // 1. Branch #2 next-cif must suggest LegacyNo = "1" and Global CIF = "CIF000006"
            var br2Next = ParseOkJson(await ctrl.GetNextCifNo(branchId: 2));
            Assert.Equal("1", br2Next.GetProperty("nextLegacyCustomerNo").GetString());
            Assert.Equal("0", br2Next.GetProperty("lastLegacyCustomerNo").GetString());
            Assert.Equal("CIF000006", br2Next.GetProperty("nextCifNo").GetString());
            Assert.Equal(0, br2Next.GetProperty("totalCustomers").GetInt32());

            // 2. check-legacy for legacyNo="1" must be FALSE on Branch #2, TRUE on Branch #1
            var br2Check = ParseOkJson(await ctrl.CheckLegacyCustomerNo(legacyNo: "1", branchId: 2));
            Assert.False(br2Check.GetProperty("exists").GetBoolean());

            var br1Check = ParseOkJson(await ctrl.CheckLegacyCustomerNo(legacyNo: "1", branchId: 1));
            Assert.True(br1Check.GetProperty("exists").GetBoolean());

            // 3. PostCustomer into Branch #2 with LegacyCustomerNo="1" succeeds with BranchID=2, HomeBranchID=2, CIF000006
            var postRes = await ctrl.PostCustomer(new Customer
            {
                BranchID = 2,
                LegacyCustomerNo = "1",
                FirstName = "नवीन",
                LastName = "देशमुख",
                Status = "Active"
            });
            var created = Assert.IsType<CreatedAtActionResult>(postRes.Result);
            var saved = Assert.IsType<Customer>(created.Value);

            Assert.Equal(2, saved.BranchID);
            Assert.Equal(2, saved.HomeBranchID);
            Assert.Equal("1", saved.LegacyCustomerNo);
            Assert.Equal("CIF000006", saved.CIFNo);

            // 4. Inactive Branch #3 must be rejected cleanly
            var badBranchRes = await ctrl.PostCustomer(new Customer
            {
                BranchID = 3,
                LegacyCustomerNo = "1",
                FirstName = "अवैध",
                LastName = "शाखा"
            });
            Assert.IsType<BadRequestObjectResult>(badBranchRes.Result);
        }

        [Fact]
        public async Task PutCustomer_HoAdminSafeBranchTransfer_AllowedWithoutAccounts_BlockedWithAccounts()
        {
            using var db = CreateDbContext(nameof(PutCustomer_HoAdminSafeBranchTransfer_AllowedWithoutAccounts_BlockedWithAccounts));
            await SeedBranchesAsync(db);

            db.Customers.AddRange(
                new Customer { CustomerID = 10, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000010", LegacyCustomerNo = "50", FirstName = "अमित", LastName = "कुलकर्णी", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 11, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000011", LegacyCustomerNo = "51", FirstName = "सुमित", LastName = "जोशी", Status = "Active", IsDeleted = false }
            );
            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 500,
                CustomerID = 11,
                BranchID = 1,
                AccountNo = "00110100000011",
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomersController(db, cache) { ControllerContext = CreateAuthContext(branchId: 1, isHo: true) };

            // 1. Customer 10 (no accounts) transfers safely from Branch #1 -> Branch #2
            var okTransfer = await ctrl.PutCustomer(10, new Customer
            {
                CustomerID = 10,
                BranchID = 2,
                LegacyCustomerNo = "1",
                FirstName = "अमित",
                LastName = "कुलकर्णी",
                Status = "Active"
            });
            Assert.IsType<OkObjectResult>(okTransfer);
            var updated10 = await db.Customers.FindAsync(10);
            Assert.Equal(2, updated10!.BranchID);
            Assert.Equal(2, updated10.HomeBranchID);
            Assert.Equal("1", updated10.LegacyCustomerNo);

            // 2. Customer 11 (has active Saving account) MUST be blocked from branch transfer
            var blockedTransfer = await ctrl.PutCustomer(11, new Customer
            {
                CustomerID = 11,
                BranchID = 2,
                LegacyCustomerNo = "2",
                FirstName = "सुमित",
                LastName = "जोशी",
                Status = "Active"
            });
            Assert.IsType<BadRequestObjectResult>(blockedTransfer);
            Assert.Equal(1, (await db.Customers.FindAsync(11))!.BranchID);
        }

        [Fact]
        public async Task DuplicateMobileAndSoftDelete_IgnoredWhenDeleted_BlockedWithBranchDetailsWhenActive()
        {
            using var db = CreateDbContext(nameof(DuplicateMobileAndSoftDelete_IgnoredWhenDeleted_BlockedWithBranchDetailsWhenActive));
            await SeedBranchesAsync(db);

            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "जुन्या", LastName = "डिलीट", MobileNo = "9000000001", Status = "Closed", IsDeleted = true },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", FirstName = "राम", LastName = "पाटील", MobileNo = "9876543210", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 3, BranchID = 2, CIFNo = "CIF000003", FirstName = "शाम", LastName = "जाधव", MobileNo = "9876543211", Status = "Active", IsDeleted = false }
            );
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomersController(db, cache) { ControllerContext = CreateAuthContext(branchId: 1, isHo: true) };

            // 1. Mobile from soft-deleted customer MUST be reusable
            var reuseDeletedMobile = await ctrl.PostCustomer(new Customer
            {
                BranchID = 2,
                LegacyCustomerNo = "1",
                FirstName = "नवीन",
                LastName = "मोरे",
                MobileNo = "9000000001"
            });
            Assert.IsType<CreatedAtActionResult>(reuseDeletedMobile.Result);

            // 2. Active duplicate mobile on POST must fail with branch name & CIF in error message
            var dupPost = await ctrl.PostCustomer(new Customer
            {
                BranchID = 2,
                LegacyCustomerNo = "2",
                FirstName = "डुप्लिकेट",
                LastName = "ग्राहक",
                MobileNo = "9876543210"
            });
            var badPost = Assert.IsType<BadRequestObjectResult>(dupPost.Result);
            string postMsg = JsonSerializer.Serialize(badPost.Value, JsonOpts);
            Assert.Contains("मुख्य शाखा", postMsg);
            Assert.Contains("CIF000002", postMsg);

            // 3. PutCustomer must ALSO reject duplicate mobile number
            var dupPut = await ctrl.PutCustomer(3, new Customer
            {
                CustomerID = 3,
                BranchID = 2,
                FirstName = "शाम",
                LastName = "जाधव",
                MobileNo = "9876543210",
                Status = "Active"
            });
            Assert.IsType<BadRequestObjectResult>(dupPut);
        }

        [Fact]
        public async Task BulkValidateLive_And_BulkSave_RespectBranchScope_AndInvalidateCustomersCache()
        {
            using var db = CreateDbContext(nameof(BulkValidateLive_And_BulkSave_RespectBranchScope_AndInvalidateCustomersCache));
            await SeedBranchesAsync(db);

            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                HomeBranchID = 1,
                CIFNo = "CIF000001",
                LegacyCustomerNo = "1",
                FirstName = "हो",
                LastName = "खातेदार",
                Status = "Active",
                IsDeleted = false
            });
            await db.SaveChangesAsync();

            var sharedCache = new MemoryCache(new MemoryCacheOptions());
            var custCtrl = new CustomersController(db, sharedCache) { ControllerContext = CreateAuthContext(branchId: 1, isHo: true) };
            var bulkCtrl = new CustomerBulkController(db, sharedCache) { ControllerContext = CreateAuthContext(branchId: 1, isHo: true) };

            // Prime CustomersController cache for Branch #2 (currently 0 rows)
            var beforeList = (await custCtrl.GetCustomers(branchId: 2)).Value!.ToList();
            Assert.Empty(beforeList);

            // ValidateLive for Branch #2 with LegacyCustomerNo="1" MUST be valid even though HO has "1"
            var candidate = new List<CustomerBulkController.BulkCustomerRowDto>
            {
                new CustomerBulkController.BulkCustomerRowDto
                {
                    RowIndex = 1,
                    ClientRowId = "r1",
                    BranchID = 2,
                    FirstName = "इचलकरंजी",
                    LastName = "पहिला",
                    LegacyCustomerNo = "1",
                    Gender = "Male",
                    CustomerType = "Individual",
                    KYCStatus = "Verified",
                    RiskCategory = "Low"
                }
            };
            var valJson = ParseOkJson(await bulkCtrl.ValidateLive(candidate, branchId: 2));
            Assert.Equal(1, valJson.GetProperty("validCount").GetInt32());
            Assert.Equal(0, valJson.GetProperty("invalidCount").GetInt32());

            // BulkSave into Branch #2 MUST immediately invalidate sharedCache so GetCustomers(branchId: 2) sees the new row
            var saveJson = ParseOkJson(await bulkCtrl.BulkSaveCustomers(new CustomerBulkController.BulkSaveRequest
            {
                BranchID = 2,
                BatchName = "Branch2Init",
                Customers = candidate
            }));
            Assert.Equal(1, saveJson.GetProperty("insertedCount").GetInt32());

            var afterList = (await custCtrl.GetCustomers(branchId: 2)).Value!.ToList();
            Assert.Single(afterList);
            Assert.Equal("CIF000002", afterList[0].CIFNo);
            Assert.Equal("1", afterList[0].LegacyCustomerNo);
        }

        [Fact]
        public async Task BranchManager_CannotViewEditOrDeleteOtherBranchCustomer_AndAlwaysSavesToOwnBranch()
        {
            using var db = CreateDbContext(nameof(BranchManager_CannotViewEditOrDeleteOtherBranchCustomer_AndAlwaysSavesToOwnBranch));
            await SeedBranchesAsync(db);

            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                HomeBranchID = 1,
                CIFNo = "CIF000001",
                LegacyCustomerNo = "1",
                FirstName = "हो",
                LastName = "ग्राहक",
                Status = "Active",
                IsDeleted = false
            });
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var br2Ctrl = new CustomersController(db, cache) { ControllerContext = CreateAuthContext(branchId: 2, isHo: false) };

            var getRes = await br2Ctrl.GetCustomer(1);
            Assert.Equal(403, Assert.IsType<ObjectResult>(getRes.Result).StatusCode);

            var putRes = await br2Ctrl.PutCustomer(1, new Customer { CustomerID = 1, FirstName = "बदल", LastName = "प्रयत्न" });
            Assert.Equal(403, Assert.IsType<ObjectResult>(putRes).StatusCode);

            var delRes = await br2Ctrl.DeleteCustomer(1);
            Assert.Equal(403, Assert.IsType<ObjectResult>(delRes).StatusCode);

            // Even if payload sends BranchID=1, Branch #2 manager MUST save strictly into Branch #2
            var postRes = await br2Ctrl.PostCustomer(new Customer
            {
                BranchID = 1,
                LegacyCustomerNo = "1",
                FirstName = "शाखादोन",
                LastName = "खातेदार"
            });
            var saved = Assert.IsType<Customer>(Assert.IsType<CreatedAtActionResult>(postRes.Result).Value);
            Assert.Equal(2, saved.BranchID);
            Assert.Equal(2, saved.HomeBranchID);
        }

        [Fact]
        public async Task CustomerBulk_OpeningEntries_DefaultTo31MarchCutoff_AndAppearIn31MarchCustomerListReport()
        {
            using var db = CreateDbContext(nameof(CustomerBulk_OpeningEntries_DefaultTo31MarchCutoff_AndAppearIn31MarchCustomerListReport));
            await SeedBranchesAsync(db);

            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-27",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });
            // Pre-existing customer mistakenly registered with today's date (to verify bulk edit to 31/03 + onlyNonOpeningDate filter)
            db.Customers.Add(new Customer
            {
                CustomerID = 10,
                BranchID = 1,
                HomeBranchID = 1,
                CIFNo = "CIF000010",
                LegacyCustomerNo = "OLD-10",
                FirstName = "जुना",
                LastName = "खातेदार",
                RegistrationDate = new DateTime(2026, 5, 15),
                Status = "Active",
                IsDeleted = false
            });
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var bulkCtrl = new CustomerBulkController(db, cache) { ControllerContext = CreateAuthContext(branchId: 1, isHo: true) };

            // 1. Metadata MUST advertise 2026-03-31 as defaultOpeningRegistrationDate
            var metaJson = ParseOkJson(await bulkCtrl.GetMetadata());
            Assert.Equal("2026-03-31", metaJson.GetProperty("defaultOpeningRegistrationDate").GetString());

            // 2. Bulk inserting new opening customer WITHOUT explicit RegistrationDate MUST default to 2026-03-31 (NOT DateTime.Today!)
            var saveJson = ParseOkJson(await bulkCtrl.BulkSaveCustomers(new CustomerBulkController.BulkSaveRequest
            {
                BranchID = 1,
                BatchName = "OpeningBatch",
                Customers = new List<CustomerBulkController.BulkCustomerRowDto>
                {
                    new()
                    {
                        RowIndex = 1,
                        ClientRowId = "open-1",
                        FirstName = "ओपनिंग",
                        LastName = "सदस्य",
                        LegacyCustomerNo = "OLD-11",
                        Gender = "Male",
                        CustomerType = "Individual",
                        KYCStatus = "Verified",
                        RiskCategory = "Low"
                    }
                }
            }));
            Assert.Equal(1, saveJson.GetProperty("insertedCount").GetInt32());

            var inserted = await db.Customers.AsNoTracking().FirstAsync(c => c.LegacyCustomerNo == "OLD-11");
            Assert.Equal(new DateTime(2026, 3, 31), inserted.RegistrationDate.Date);

            // 3. GetExistingCustomers(onlyNonOpeningDate: true) MUST return Customer #10 (registered 15/05/2026) and NOT the 31/03 customer
            var nonOpJson = ParseOkJson(await bulkCtrl.GetExistingCustomers(onlyNonOpeningDate: true));
            var nonOpList = nonOpJson.GetProperty("customers").EnumerateArray().ToList();
            Assert.Single(nonOpList);
            Assert.Equal(10, nonOpList[0].GetProperty("customerID").GetInt32());

            // 4. Bulk updating Customer #10 RegistrationDate to 2026-03-31 MUST persist cleanly
            var updJson = ParseOkJson(await bulkCtrl.BulkSaveCustomers(new CustomerBulkController.BulkSaveRequest
            {
                BranchID = 1,
                BatchName = "FixOpeningDate",
                Customers = new List<CustomerBulkController.BulkCustomerRowDto>
                {
                    new()
                    {
                        RowIndex = 1,
                        ClientRowId = "fix-10",
                        CustomerID = 10,
                        FirstName = "जुना",
                        LastName = "खातेदार",
                        LegacyCustomerNo = "OLD-10",
                        RegistrationDate = new DateTime(2026, 3, 31),
                        Gender = "Male",
                        CustomerType = "Individual",
                        KYCStatus = "Verified",
                        RiskCategory = "Low"
                    }
                }
            }));
            Assert.Equal(1, updJson.GetProperty("updatedCount").GetInt32());

            // 5. CustomerListReport as of 31/03/2026 MUST include BOTH opening customers!
            var reportsCtrl = new ReportsController(db, cache) { ControllerContext = CreateAuthContext(branchId: 1, isHo: true) };
            var repRes = await reportsCtrl.GetCustomerListReport(branchId: 1, toDate: new DateTime(2026, 3, 31));
            var repDto = Assert.IsType<CustomerReportResponseDto>(Assert.IsType<OkObjectResult>(repRes.Result).Value);
            Assert.Equal(2, repDto.TotalCustomers);
        }

        [Fact]
        public async Task CustomerBulk_HoMultiBranchExistingEdit_AllowsSameLegacyNoAcrossBranches_AndAcceptsJointFirmTypes()
        {
            using var db = CreateDbContext(nameof(CustomerBulk_HoMultiBranchExistingEdit_AllowsSameLegacyNoAcrossBranches_AndAcceptsJointFirmTypes));
            await SeedBranchesAsync(db);

            db.Customers.AddRange(
                new Customer
                {
                    CustomerID = 21, BranchID = 1, HomeBranchID = 1, CIFNo = "CIF000021",
                    LegacyCustomerNo = "1", FirstName = "शाखाएक", LastName = "संयुक्त",
                    CustomerType = "Joint", RegistrationDate = new DateTime(2026, 3, 31), Status = "Active", IsDeleted = false
                },
                new Customer
                {
                    CustomerID = 22, BranchID = 2, HomeBranchID = 2, CIFNo = "CIF000022",
                    LegacyCustomerNo = "1", FirstName = "शाखादोन", LastName = "फर्म",
                    CustomerType = "Firm", RegistrationDate = new DateTime(2026, 3, 31), Status = "Active", IsDeleted = false
                }
            );
            await db.SaveChangesAsync();

            var bulkCtrl = new CustomerBulkController(db, new MemoryCache(new MemoryCacheOptions()))
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHo: true)
            };

            var editRows = new List<CustomerBulkController.BulkCustomerRowDto>
            {
                new()
                {
                    RowIndex = 1, ClientRowId = "e1", CustomerID = 21, BranchID = 1,
                    FirstName = "शाखाएक", LastName = "संयुक्त", Village = "पुणे",
                    LegacyCustomerNo = "1", CustomerType = "Joint", KYCStatus = "Verified", RiskCategory = "Low", Gender = "Male"
                },
                new()
                {
                    RowIndex = 2, ClientRowId = "e2", CustomerID = 22, BranchID = 2,
                    FirstName = "शाखादोन", LastName = "फर्म", Village = "कोल्हापूर",
                    LegacyCustomerNo = "1", CustomerType = "Firm", KYCStatus = "Verified", RiskCategory = "Low", Gender = "Male"
                }
            };

            var valJson = ParseOkJson(await bulkCtrl.ValidateLive(editRows, branchId: 1));
            Assert.Equal(2, valJson.GetProperty("validCount").GetInt32());
            Assert.Equal(0, valJson.GetProperty("invalidCount").GetInt32());

            var saveJson = ParseOkJson(await bulkCtrl.BulkSaveCustomers(new CustomerBulkController.BulkSaveRequest
            {
                BranchID = 1,
                Customers = editRows
            }));
            Assert.Equal(2, saveJson.GetProperty("updatedCount").GetInt32());
        }

        [Fact]
        public async Task CustomerBulk_SaveValidOnly_ReturnsSavedClientRowIds_AndPreservesSkippedRow()
        {
            using var db = CreateDbContext(nameof(CustomerBulk_SaveValidOnly_ReturnsSavedClientRowIds_AndPreservesSkippedRow));
            await SeedBranchesAsync(db);

            var bulkCtrl = new CustomerBulkController(db, new MemoryCache(new MemoryCacheOptions()))
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHo: true)
            };

            var saveJson = ParseOkJson(await bulkCtrl.BulkSaveCustomers(new CustomerBulkController.BulkSaveRequest
            {
                BranchID = 1,
                SaveValidOnly = true,
                Customers = new List<CustomerBulkController.BulkCustomerRowDto>
                {
                    new() { RowIndex = 1, ClientRowId = "ok-1", FirstName = "राम", LastName = "पाटील", MobileNo = "9822000001", Gender = "Male", CustomerType = "Individual", KYCStatus = "Verified", RiskCategory = "Low" },
                    new() { RowIndex = 2, ClientRowId = "bad-2", FirstName = "शाम", LastName = "जाधव", MobileNo = "12345", Gender = "Male", CustomerType = "Individual", KYCStatus = "Verified", RiskCategory = "Low" },
                    new() { RowIndex = 3, ClientRowId = "ok-3", FirstName = "गीता", LastName = "माने", MobileNo = "9822000003", Gender = "Female", CustomerType = "Individual", KYCStatus = "Verified", RiskCategory = "Low" }
                }
            }));

            Assert.Equal(2, saveJson.GetProperty("insertedCount").GetInt32());
            Assert.Equal(1, saveJson.GetProperty("skippedCount").GetInt32());

            var savedIds = saveJson.GetProperty("savedClientRowIds").EnumerateArray().Select(x => x.GetString()).ToList();
            var skippedIds = saveJson.GetProperty("skippedClientRowIds").EnumerateArray().Select(x => x.GetString()).ToList();

            Assert.Contains("ok-1", savedIds);
            Assert.Contains("ok-3", savedIds);
            Assert.DoesNotContain("bad-2", savedIds);
            Assert.Single(skippedIds);
            Assert.Equal("bad-2", skippedIds[0]);
        }

        [Fact]
        public async Task CustomerBulk_ValidatesVerhoeffAadhaar_AndRejectsFutureRegistrationDate()
        {
            using var db = CreateDbContext(nameof(CustomerBulk_ValidatesVerhoeffAadhaar_AndRejectsFutureRegistrationDate));
            await SeedBranchesAsync(db);

            var bulkCtrl = new CustomerBulkController(db, new MemoryCache(new MemoryCacheOptions()))
            {
                ControllerContext = CreateAuthContext(branchId: 1, isHo: true)
            };

            var rows = new List<CustomerBulkController.BulkCustomerRowDto>
            {
                // Valid Verhoeff sample Aadhaar (matches Excel template) + valid 31/03 opening date
                new()
                {
                    RowIndex = 1, ClientRowId = "v1", FirstName = "वैध", LastName = "आधार",
                    AadhaarNo = "234567890124", RegistrationDate = new DateTime(2026, 3, 31),
                    Gender = "Male", CustomerType = "Individual", KYCStatus = "Verified", RiskCategory = "Low"
                },
                // Invalid Verhoeff Aadhaar
                new()
                {
                    RowIndex = 2, ClientRowId = "v2", FirstName = "अवैध", LastName = "आधार",
                    AadhaarNo = "234567890123", RegistrationDate = new DateTime(2026, 3, 31),
                    Gender = "Male", CustomerType = "Individual", KYCStatus = "Verified", RiskCategory = "Low"
                },
                // Future RegistrationDate
                new()
                {
                    RowIndex = 3, ClientRowId = "v3", FirstName = "भविष्य", LastName = "तारीख",
                    RegistrationDate = DateTime.Today.AddDays(5),
                    Gender = "Male", CustomerType = "Individual", KYCStatus = "Verified", RiskCategory = "Low"
                }
            };

            var valJson = ParseOkJson(await bulkCtrl.ValidateLive(rows, branchId: 1));
            Assert.Equal(1, valJson.GetProperty("validCount").GetInt32());
            Assert.Equal(2, valJson.GetProperty("invalidCount").GetInt32());

            var results = valJson.GetProperty("results").EnumerateArray().ToList();
            Assert.True(results[0].GetProperty("isValid").GetBoolean());
            Assert.False(results[1].GetProperty("isValid").GetBoolean());
            Assert.False(results[2].GetProperty("isValid").GetBoolean());
        }
    }
}
