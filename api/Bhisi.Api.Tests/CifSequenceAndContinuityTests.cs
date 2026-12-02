using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
using Bhisi.Api.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class CifSequenceAndContinuityTests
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

        private static CustomersController CreateController(AppDbContext db, int branchId = 1, bool isHo = true)
        {
            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomersController(db, cache);
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim("UserID", "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, isHo ? "Admin" : "BranchManager"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHo ? "true" : "false")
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

        private static JsonElement ParseOkJson(IActionResult result)
        {
            var ok = Assert.IsType<OkObjectResult>(result);
            var json = JsonSerializer.Serialize(ok.Value, JsonOpts);
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.Clone();
        }

        [Fact]
        public async Task PostCustomer_WithCustomerIdIdentityGap_StillAssignsSequentialCif()
        {
            using var db = CreateDbContext(nameof(PostCustomer_WithCustomerIdIdentityGap_StillAssignsSequentialCif));
            // Simulate a SQL Server IDENTITY gap: IDs #868 and #875 exist, while CIFs are sequential (CIF000868, CIF000869)
            db.Customers.AddRange(
                new Customer { CustomerID = 868, BranchID = 1, CIFNo = "CIF000868", LegacyCustomerNo = "868", FirstName = "लता", LastName = "जामदार", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 875, BranchID = 1, CIFNo = "CIF000869", LegacyCustomerNo = "869", FirstName = "पांडुरंग", LastName = "चौगुले", Status = "Active", IsDeleted = false }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);

            // 1. Preview (/next-cif) must suggest CIF000870 (NOT CIF000876 from CustomerID 875!)
            var nextCifResult = await ctrl.GetNextCifNo();
            var nextCifJson = ParseOkJson(nextCifResult);
            Assert.Equal("CIF000870", nextCifJson.GetProperty("nextCifNo").GetString());
            Assert.Equal("870", nextCifJson.GetProperty("nextLegacyCustomerNo").GetString());

            // 2. Creating next customer (even with explicit/higher CustomerID 880 simulating an IDENTITY jump)
            //    must keep CIF000870 and NEVER overwrite it with CIF000880
            var newCustomer = new Customer
            {
                CustomerID = 880,
                BranchID = 1,
                LegacyCustomerNo = "870",
                FirstName = "मंगल",
                LastName = "चौगुले",
                Status = "Active"
            };
            var postResult = await ctrl.PostCustomer(newCustomer);
            var created = Assert.IsType<CreatedAtActionResult>(postResult.Result);
            var saved = Assert.IsType<Customer>(created.Value);

            Assert.Equal(880, saved.CustomerID);
            Assert.Equal("CIF000870", saved.CIFNo);
            Assert.Equal("870", saved.LegacyCustomerNo);
        }

        [Fact]
        public async Task PostCustomer_FailedDuplicateCheck_DoesNotAdvanceCifSequence()
        {
            using var db = CreateDbContext(nameof(PostCustomer_FailedDuplicateCheck_DoesNotAdvanceCifSequence));
            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF000001",
                LegacyCustomerNo = "1",
                FirstName = "राम",
                LastName = "पाटील",
                MobileNo = "9876543210",
                Status = "Active",
                IsDeleted = false
            });
            db.CifSequences.Add(new CifSequence
            {
                SequenceCode = "CORE_CIF_SEQ",
                Prefix = "CIF",
                CurrentValue = 1,
                PaddingLength = 6
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);

            // Duplicate LegacyCustomerNo must fail cleanly without burning CIF000002
            var dupResult = await ctrl.PostCustomer(new Customer
            {
                BranchID = 1,
                LegacyCustomerNo = "1",
                FirstName = "शाम",
                LastName = "पाटील"
            });
            Assert.IsType<BadRequestObjectResult>(dupResult.Result);

            var seqAfterFail = await db.CifSequences.AsNoTracking().FirstAsync(s => s.SequenceCode == "CORE_CIF_SEQ");
            Assert.Equal(1, seqAfterFail.CurrentValue);

            // Next valid customer must still receive CIF000002
            var okResult = await ctrl.PostCustomer(new Customer
            {
                BranchID = 1,
                LegacyCustomerNo = "2",
                FirstName = "शाम",
                LastName = "पाटील"
            });
            var created = Assert.IsType<CreatedAtActionResult>(okResult.Result);
            var saved = Assert.IsType<Customer>(created.Value);
            Assert.Equal("CIF000002", saved.CIFNo);
        }

        [Fact]
        public async Task DeleteLatestCustomer_RewindsCifSequence_SoNextCustomerReusesCif()
        {
            using var db = CreateDbContext(nameof(DeleteLatestCustomer_RewindsCifSequence_SoNextCustomerReusesCif));
            var ctrl = CreateController(db);

            var r1 = await ctrl.PostCustomer(new Customer { BranchID = 1, LegacyCustomerNo = "1", FirstName = "अ", LastName = "कुलकर्णी" });
            var c1 = Assert.IsType<Customer>(Assert.IsType<CreatedAtActionResult>(r1.Result).Value);
            Assert.Equal("CIF000001", c1.CIFNo);

            var r2 = await ctrl.PostCustomer(new Customer { BranchID = 1, LegacyCustomerNo = "2", FirstName = "ब", LastName = "देशमुख" });
            var c2 = Assert.IsType<Customer>(Assert.IsType<CreatedAtActionResult>(r2.Result).Value);
            Assert.Equal("CIF000002", c2.CIFNo);

            // Delete latest customer (#2)
            var delResult = await ctrl.DeleteCustomer(c2.CustomerID);
            Assert.IsType<OkObjectResult>(delResult);

            // Sequence must rewind back to 1, and next customer must get CIF000002 (no gap!)
            var seq = await db.CifSequences.AsNoTracking().FirstAsync(s => s.SequenceCode == "CORE_CIF_SEQ");
            Assert.Equal(1, seq.CurrentValue);

            var nextJson = ParseOkJson(await ctrl.GetNextCifNo());
            Assert.Equal("CIF000002", nextJson.GetProperty("nextCifNo").GetString());

            var r3 = await ctrl.PostCustomer(new Customer { BranchID = 1, LegacyCustomerNo = "2", FirstName = "क", LastName = "जोशी" });
            var c3 = Assert.IsType<Customer>(Assert.IsType<CreatedAtActionResult>(r3.Result).Value);
            Assert.Equal("CIF000002", c3.CIFNo);
        }

        [Fact]
        public async Task HarmonizeCifs_ClosesExistingGapsSequentially_WithoutChangingCustomerIdOrBreakingMembers()
        {
            using var db = CreateDbContext(nameof(HarmonizeCifs_ClosesExistingGapsSequentially_WithoutChangingCustomerIdOrBreakingMembers));
            // Simulate exact jankalyankop scenario: gap after 1 (#2 missing -> #3 has CIF000003, #4 has CIF000004) + a soft-deleted row
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", LegacyCustomerNo = "1", FirstName = "लता", LastName = "जामदार", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 2, BranchID = 1, CIFNo = "CIF000002", LegacyCustomerNo = "deleted", FirstName = "जुन्या", LastName = "डिलीट", Status = "Closed", IsDeleted = true },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF000003", LegacyCustomerNo = "2", FirstName = "पांडुरंग", LastName = "चौगुले", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 4, BranchID = 1, CIFNo = "CIF000004", LegacyCustomerNo = "3", FirstName = "मंगल", LastName = "चौगुले", Status = "Active", IsDeleted = false }
            );
            db.Members.Add(new Member
            {
                MemberID = 10,
                CustomerID = 3,
                BranchID = 1,
                MemberCode = "M003",
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);

            // 1. Preview must detect 2 affected active customers and 1 gap
            var previewJson = ParseOkJson(await ctrl.PreviewHarmonizeCifs());
            Assert.Equal(3, previewJson.GetProperty("totalActiveCustomers").GetInt32());
            Assert.Equal(2, previewJson.GetProperty("affectedCount").GetInt32());
            Assert.Equal(1, previewJson.GetProperty("gapCount").GetInt32());
            Assert.True(previewJson.GetProperty("hasChanges").GetBoolean());
            Assert.Equal("CIF000004", previewJson.GetProperty("nextCifAfter").GetString());

            // 2. Execute Harmonize
            var harmonizeJson = ParseOkJson(await ctrl.HarmonizeCifs());
            Assert.Equal(3, harmonizeJson.GetProperty("totalCustomers").GetInt32());
            Assert.Equal("CIF000004", harmonizeJson.GetProperty("nextCifNo").GetString());

            // 3. Verify CustomerIDs are 100% unchanged, CIFs are now sequential CIF000001..CIF000003,
            //    soft-deleted row moved off CIF namespace, and Member.CIFNo synced!
            var c1 = await db.Customers.FindAsync(1);
            var c2Del = await db.Customers.FindAsync(2);
            var c3 = await db.Customers.FindAsync(3);
            var c4 = await db.Customers.FindAsync(4);
            var member = await db.Members.Include(m => m.Customer).FirstAsync(m => m.MemberID == 10);

            Assert.Equal("CIF000001", c1!.CIFNo);
            Assert.Equal("DEL2", c2Del!.CIFNo);
            Assert.Equal("CIF000002", c3!.CIFNo);
            Assert.Equal("CIF000003", c4!.CIFNo);
            Assert.Equal(3, member.CustomerID);
            Assert.Equal("CIF000002", member.Customer!.CIFNo);

            // 4. Subsequent Preview must report zero changes needed
            var previewAfterJson = ParseOkJson(await ctrl.PreviewHarmonizeCifs());
            Assert.False(previewAfterJson.GetProperty("hasChanges").GetBoolean());
            Assert.Equal(0, previewAfterJson.GetProperty("affectedCount").GetInt32());
        }

        [Fact]
        public async Task ReserveNextCifBlockAsync_InterleavesCleanlyBetweenSingleAndBulkRegistrations()
        {
            using var db = CreateDbContext(nameof(ReserveNextCifBlockAsync_InterleavesCleanlyBetweenSingleAndBulkRegistrations));
            db.Customers.Add(new Customer
            {
                CustomerID = 50, // Deliberately higher CustomerID than CIF
                BranchID = 1,
                CIFNo = "CIF000010",
                FirstName = "एक",
                LastName = "ग्राहक",
                Status = "Active",
                IsDeleted = false
            });
            await db.SaveChangesAsync();

            var (startCif, endCif, bulkList) = await AccountNumberHelper.ReserveNextCifBlockAsync(db, 3);
            Assert.Equal("CIF000011", startCif);
            Assert.Equal("CIF000013", endCif);
            Assert.Equal(new[] { "CIF000011", "CIF000012", "CIF000013" }, bulkList);
        }

        [Fact]
        public async Task EmployeeBankDetails_WhenCustomerIdDiffersFromCif_NeverLeaksWrongCustomerBank()
        {
            using var db = CreateDbContext(nameof(EmployeeBankDetails_WhenCustomerIdDiffersFromCif_NeverLeaksWrongCustomerBank));
            // Customer #870 has CIF000869 (no bank details yet).
            // Customer #871 has CIF000870 (HAS bank details).
            // Previously, fallbackCif = "CIF000870" on Customer #870 would wrongly leak Customer #871's bank account!
            db.Customers.AddRange(
                new Customer { CustomerID = 870, BranchID = 1, CIFNo = "CIF000869", FirstName = "पांडुरंग", LastName = "चौगुले", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 871, BranchID = 1, CIFNo = "CIF000870", FirstName = "मंगल", LastName = "चौगुले", Status = "Active", IsDeleted = false }
            );
            db.EmployeeBankDetails.Add(new EmployeeBankDetail
            {
                EmployeeBankDetailID = 1,
                CustomerID = 871,
                CIFNo = "CIF000870",
                EmployeeID = "EMP871",
                BankName = "SBI",
                IFSCCode = "SBIN0001234",
                AccountNumber = "12345678901",
                AccountType = "Savings",
                EmployeeStatus = "Active"
            });
            await db.SaveChangesAsync();

            var bankCtrl = new EmployeeBankDetailsController(db)
            {
                ControllerContext = CreateController(db).ControllerContext
            };

            var actionRes = await bankCtrl.GetEmployeeBankDetails();
            var ok = Assert.IsType<OkObjectResult>(actionRes.Result);
            var rows = Assert.IsAssignableFrom<IEnumerable<EmployeeBankDetailsController.EmployeeBankDetailDto>>(ok.Value).ToList();

            var row870 = rows.Single(r => r.CustomerID == 870);
            var row871 = rows.Single(r => r.CustomerID == 871);

            // Customer #870 must NOT receive Customer #871's bank account!
            Assert.Null(row870.EmployeeBankDetailID);
            Assert.Equal(string.Empty, row870.BankName);
            Assert.Equal(string.Empty, row870.AccountNumber);

            // Customer #871 must receive its own bank account cleanly
            Assert.Equal(1, row871.EmployeeBankDetailID);
            Assert.Equal("SBI", row871.BankName);
            Assert.Equal("12345678901", row871.AccountNumber);
            Assert.Equal("EMP871", row871.EmployeeID);
        }

        [Fact]
        public async Task HarmonizeCifs_AtomicallySyncsEmployeeBankDetailsAndDemandMemberDetails_ZeroCrossCustomerSwap()
        {
            using var db = CreateDbContext(nameof(HarmonizeCifs_AtomicallySyncsEmployeeBankDetailsAndDemandMemberDetails_ZeroCrossCustomerSwap));
            // Gap at #2: #1 (CIF000001), #3 (CIF000003), #4 (CIF000004)
            // Bank detail for #3 is legacy (CustomerID == null, matched by CIF000003); bank detail for #4 has CustomerID == 4.
            db.Customers.AddRange(
                new Customer { CustomerID = 1, BranchID = 1, CIFNo = "CIF000001", FirstName = "लता", LastName = "जामदार", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 3, BranchID = 1, CIFNo = "CIF000003", FirstName = "पांडुरंग", LastName = "चौगुले", Status = "Active", IsDeleted = false },
                new Customer { CustomerID = 4, BranchID = 1, CIFNo = "CIF000004", FirstName = "मंगल", LastName = "चौगुले", Status = "Active", IsDeleted = false }
            );
            db.EmployeeBankDetails.AddRange(
                new EmployeeBankDetail
                {
                    EmployeeBankDetailID = 101,
                    CustomerID = null, // legacy un-backfilled row
                    CIFNo = "CIF000003",
                    EmployeeID = "EMP_PANDURANG",
                    BankName = "Bank of Maharashtra",
                    IFSCCode = "MAHB0000123",
                    AccountNumber = "30000000003",
                    AccountType = "Savings",
                    EmployeeStatus = "Active"
                },
                new EmployeeBankDetail
                {
                    EmployeeBankDetailID = 102,
                    CustomerID = 4,
                    CIFNo = "CIF000004",
                    EmployeeID = "EMP_MANGAL",
                    BankName = "SBI",
                    IFSCCode = "SBIN0000456",
                    AccountNumber = "40000000004",
                    AccountType = "Savings",
                    EmployeeStatus = "Active"
                }
            );
            db.DemandMemberDetails.AddRange(
                new DemandMemberDetail { DemandMemberDetailId = 201, DemandNoticeId = 1, CustomerId = 3, CIFNo = "CIF000003", MemberName = "पांडुरंग चौगुले" },
                new DemandMemberDetail { DemandMemberDetailId = 202, DemandNoticeId = 1, CustomerId = 4, CIFNo = "CIF000004", MemberName = "मंगल चौगुले" }
            );
            await db.SaveChangesAsync();

            var ctrl = CreateController(db);

            // Preview must report linked bank & demand counts
            var previewJson = ParseOkJson(await ctrl.PreviewHarmonizeCifs());
            Assert.Equal(2, previewJson.GetProperty("linkedEmployeeBankCount").GetInt32());
            Assert.Equal(2, previewJson.GetProperty("linkedDemandDetailCount").GetInt32());

            // Run Harmonize
            var harmonizeJson = ParseOkJson(await ctrl.HarmonizeCifs());
            Assert.Equal(3, harmonizeJson.GetProperty("totalCustomers").GetInt32());

            // Verify Customer #3 -> CIF000002 & Customer #4 -> CIF000003
            var c3 = await db.Customers.FindAsync(3);
            var c4 = await db.Customers.FindAsync(4);
            Assert.Equal("CIF000002", c3!.CIFNo);
            Assert.Equal("CIF000003", c4!.CIFNo);

            // Verify EmployeeBankDetails stayed strictly attached to their true owners AND updated CIFNo
            var b3 = await db.EmployeeBankDetails.FindAsync(101);
            var b4 = await db.EmployeeBankDetails.FindAsync(102);
            Assert.Equal(3, b3!.CustomerID);
            Assert.Equal("CIF000002", b3.CIFNo);
            Assert.Equal("30000000003", b3.AccountNumber);
            Assert.Equal("EMP_PANDURANG", b3.EmployeeID);

            Assert.Equal(4, b4!.CustomerID);
            Assert.Equal("CIF000003", b4.CIFNo);
            Assert.Equal("40000000004", b4.AccountNumber);
            Assert.Equal("EMP_MANGAL", b4.EmployeeID);

            // Verify DemandMemberDetails also synced cleanly
            var d3 = await db.DemandMemberDetails.FindAsync(201);
            var d4 = await db.DemandMemberDetails.FindAsync(202);
            Assert.Equal("CIF000002", d3!.CIFNo);
            Assert.Equal("CIF000003", d4!.CIFNo);
        }

        [Fact]
        public async Task EmployeeBankDetailsBulkUpsert_And_DemandPayrollHelper_PersistAndResolveByCustomerId()
        {
            using var db = CreateDbContext(nameof(EmployeeBankDetailsBulkUpsert_And_DemandPayrollHelper_PersistAndResolveByCustomerId));
            db.Customers.Add(new Customer
            {
                CustomerID = 900,
                BranchID = 1,
                CIFNo = "CIF000898",
                FirstName = "सुनील",
                LastName = "पाटील",
                Status = "Active",
                IsDeleted = false
            });
            await db.SaveChangesAsync();

            var bankCtrl = new EmployeeBankDetailsController(db)
            {
                ControllerContext = CreateController(db).ControllerContext
            };

            var upsertRes = await bankCtrl.BulkUpsert(new List<EmployeeBankDetailsController.EmployeeBankDetailDto>
            {
                new EmployeeBankDetailsController.EmployeeBankDetailDto
                {
                    CustomerID = 900,
                    CIFNo = "CIF000898",
                    CustomerName = "सुनील पाटील",
                    EmployeeID = "EMP900",
                    BankName = "HDFC Bank",
                    IFSCCode = "HDFC0001234",
                    AccountNumber = "900123456789",
                    AccountType = "Savings",
                    EmployeeStatus = "Active"
                }
            });
            Assert.IsType<OkObjectResult>(upsertRes);

            var savedDetail = await db.EmployeeBankDetails.SingleAsync();
            Assert.Equal(900, savedDetail.CustomerID);
            Assert.Equal("CIF000898", savedDetail.CIFNo);

            var cust = await db.Customers.FindAsync(900);
            cust!.EmployeeCode = null; // Force lookup via empBankCodeByCustomerId
            var resolvedCode = DemandPayrollHelper.ResolveEmpCode(
                cust,
                new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase),
                new Dictionary<int, string> { [900] = "EMP900" }
            );
            Assert.Equal("EMP900", resolvedCode);
        }

        [Fact]
        public async Task DemandNoticeGrid_ProjectsLiveCustomerCif_WithoutAnyMemberRecord()
        {
            using var db = CreateDbContext(nameof(DemandNoticeGrid_ProjectsLiveCustomerCif_WithoutAnyMemberRecord));
            db.Branches.Add(new Branch { BranchID = 1, BranchCode = "HO", BranchName = "मुख्य शाखा", BranchType = "HeadOffice", IsActive = true });
            db.EmployerMasters.Add(new EmployerMaster { Id = 1, Name = "जिल्हा परिषद", IsActive = true });
            db.Customers.Add(new Customer
            {
                CustomerID = 870,
                BranchID = 1,
                EmployerId = 1,
                CIFNo = "CIF000869", // Live updated CIF after harmonization
                FirstName = "पांडुरंग",
                LastName = "चौगुले",
                Status = "Active",
                IsDeleted = false
            });
            db.DemandNotices.Add(new DemandNotice
            {
                DemandNoticeId = 50,
                BranchId = 1,
                EmployerId = 1,
                NoticeNumber = "DEM-2026-10",
                Month = 10,
                Year = 2026,
                DemandDate = new DateTime(2026, 10, 31),
                Status = "Pending",
                TotalDemandAmount = 500m
            });
            // Historical DemandMemberDetail still holds stale CIF000870 snapshot, NO Member record exists at all
            db.DemandMemberDetails.Add(new DemandMemberDetail
            {
                DemandMemberDetailId = 501,
                DemandNoticeId = 50,
                CustomerId = 870,
                EmpCode = "869",
                CIFNo = "CIF000870", // stale snapshot!
                MemberName = "जुने नाव",
                TotalDeduction = 500m,
                RecoveryStatus = "Pending"
            });
            await db.SaveChangesAsync();

            var demandCtrl = new DemandNoticesController(db)
            {
                ControllerContext = CreateController(db).ControllerContext
            };

            var gridRes = await demandCtrl.GetDemandNoticeGrid(50);
            var gridJson = ParseOkJson(gridRes.Result!);
            var row = gridJson.GetProperty("rows")[0];

            Assert.Equal(870, row.GetProperty("customerId").GetInt32());
            Assert.Equal("CIF000869", row.GetProperty("cifNo").GetString());
            Assert.Equal("पांडुरंग चौगुले", row.GetProperty("memberName").GetString());
            Assert.False(row.TryGetProperty("memberId", out _));
        }
    }
}
