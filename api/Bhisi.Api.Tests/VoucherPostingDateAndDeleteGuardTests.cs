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
    public class VoucherPostingDateAndDeleteGuardTests
    {
        private static AppDbContext CreateDbContext(string dbName)
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateUserContext(int branchId, DateTime businessDate, bool isHoAdmin = true)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, isHoAdmin ? "1" : "2"),
                new Claim(ClaimTypes.Name, isHoAdmin ? "admin" : "branch_mgr"),
                new Claim("UserID", isHoAdmin ? "1" : "2"),
                new Claim(ClaimTypes.Role, isHoAdmin ? "Admin" : "Manager"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
                new Claim("IsHeadOffice", isHoAdmin ? "true" : "false"),
                new Claim("BusinessDate", businessDate.ToString("yyyy-MM-dd"))
            };

            var httpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpContext.Request.Headers["X-Business-Date"] = businessDate.ToString("yyyy-MM-dd");

            return new ControllerContext { HttpContext = httpContext };
        }

        private static async Task SeedBaseAsync(AppDbContext db)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                DefaultCashLedgerID = 47,
                IsActive = true
            });
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true,
                IsClosed = false
            });
            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "रोख व बँक", NatureOfGroup = "Assets" },
                new AccountGroup { GroupID = 2, GroupName = "उत्पन्न", NatureOfGroup = "Income" }
            );
            db.Ledgers.AddRange(
                new Ledger { LedgerID = 47, LedgerCode = "47", LedgerName = "रोख खाते", AccountType = "Cash", GroupID = 1, IsActive = true },
                new Ledger { LedgerID = 80, LedgerCode = "80", LedgerName = "इतर उत्पन्न", AccountType = "Income", GroupID = 2, IsActive = true }
            );
            await db.SaveChangesAsync();
        }

        private static Voucher BuildBalancedVoucher(int id, string voucherNo, DateTime date, string status, int branchId = 1)
        {
            return new Voucher
            {
                VoucherID = id,
                BranchID = branchId,
                VoucherNo = voucherNo,
                VoucherDate = date,
                VoucherType = "Receipt",
                Status = status,
                TotalAmount = 1500m,
                Narration = $"Test Voucher {voucherNo}",
                CreatedBy = 99,
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 47, DrCr = "Dr", Amount = 1500m },
                    new VoucherDetail { LedgerID = 80, DrCr = "Cr", Amount = 1500m }
                }
            };
        }

        [Fact]
        public async Task RejectVoucher_And_BulkReject_BlockOffDatePendingVoucher_EvenForHeadOfficeAdmin()
        {
            using var db = CreateDbContext(nameof(RejectVoucher_And_BulkReject_BlockOffDatePendingVoucher_EvenForHeadOfficeAdmin));
            await SeedBaseAsync(db);

            var oldDate = new DateTime(2026, 12, 10);
            var loginDate = new DateTime(2026, 12, 13);

            db.Vouchers.Add(BuildBalancedVoucher(1001, "REC-OLD-001", oldDate, "Pending"));
            await db.SaveChangesAsync();

            var ctrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = CreateUserContext(1, loginDate, isHoAdmin: true)
            };

            // 1. Single DELETE on off-date Pending voucher MUST be blocked (403 Forbidden) even for Admin/HO
            var singleRes = await ctrl.RejectVoucher(1001, new VoucherPostingController.VoucherRejectDto
            {
                Reason = "Attempting to delete previous date voucher",
                BusinessDate = loginDate
            });
            var singleObj = Assert.IsType<ObjectResult>(singleRes);
            Assert.Equal(StatusCodes.Status403Forbidden, singleObj.StatusCode);
            Assert.NotNull(await db.Vouchers.FindAsync(1001));

            // 2. BulkReject on off-date Pending voucher MUST also be blocked (403 Forbidden)
            var bulkRes = await ctrl.BulkRejectVouchers(new VoucherPostingController.BulkRejectVouchersRequest
            {
                VoucherIds = new List<int> { 1001 },
                Reason = "Attempting bulk delete of previous date voucher",
                BusinessDate = loginDate
            });
            var bulkObj = Assert.IsType<ObjectResult>(bulkRes);
            Assert.Equal(StatusCodes.Status403Forbidden, bulkObj.StatusCode);
            Assert.NotNull(await db.Vouchers.FindAsync(1001));
        }

        [Fact]
        public async Task RejectVoucher_BlocksClosedDayEndVoucher_EvenForHeadOfficeAdmin_OnExactOrEarlierClosedDate()
        {
            using var db = CreateDbContext(nameof(RejectVoucher_BlocksClosedDayEndVoucher_EvenForHeadOfficeAdmin_OnExactOrEarlierClosedDate));
            await SeedBaseAsync(db);

            var targetVoucherDate = new DateTime(2026, 12, 10);
            var laterClosedDate = new DateTime(2026, 12, 11);

            db.BranchDayEndStatuses.Add(new BranchDayEndStatus
            {
                BranchID = 1,
                BusinessDate = laterClosedDate,
                IsDayClosed = true
            });
            db.Vouchers.Add(BuildBalancedVoucher(1002, "REC-EOD-001", targetVoucherDate, "Pending"));
            await db.SaveChangesAsync();

            // Even if Admin logs in on the exact voucher date (2026-12-10), EOD closed on 2026-12-11 MUST block deletion!
            var ctrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = CreateUserContext(1, targetVoucherDate, isHoAdmin: true)
            };

            var res = await ctrl.RejectVoucher(1002, new VoucherPostingController.VoucherRejectDto
            {
                Reason = "Admin trying to delete voucher on closed EOD period",
                BusinessDate = targetVoucherDate
            });
            var objRes = Assert.IsType<ObjectResult>(res);
            Assert.Equal(StatusCodes.Status400BadRequest, objRes.StatusCode);
            Assert.Contains("डे-एंड (EOD) बंद", objRes.Value?.ToString() ?? string.Empty);
            Assert.NotNull(await db.Vouchers.FindAsync(1002));
        }

        [Fact]
        public async Task UnpassVouchers_BlocksOffDateAndClosedDayEnd_EvenForHeadOfficeAdmin()
        {
            using var db = CreateDbContext(nameof(UnpassVouchers_BlocksOffDateAndClosedDayEnd_EvenForHeadOfficeAdmin));
            await SeedBaseAsync(db);

            var oldDate = new DateTime(2026, 12, 10);
            var closedDate = new DateTime(2026, 12, 12);
            var loginDate = new DateTime(2026, 12, 13);

            db.BranchDayEndStatuses.Add(new BranchDayEndStatus
            {
                BranchID = 1,
                BusinessDate = closedDate,
                IsDayClosed = true
            });
            db.Vouchers.Add(BuildBalancedVoucher(1003, "REC-APP-OLD", oldDate, "Approved"));
            await db.SaveChangesAsync();

            // Case A: Logged in on 13/12/2026 -> Unpass of 10/12/2026 voucher blocked with 403 Forbidden
            var ctrlToday = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = CreateUserContext(1, loginDate, isHoAdmin: true)
            };
            var offDateRes = await ctrlToday.UnpassVouchers(new VoucherPostingController.UnpassVouchersRequest
            {
                VoucherIds = new List<int> { 1003 },
                Reason = "Trying to unpass off-date approved voucher",
                BusinessDate = loginDate
            });
            var offDateObj = Assert.IsType<ObjectResult>(offDateRes);
            Assert.Equal(StatusCodes.Status403Forbidden, offDateObj.StatusCode);
            Assert.Equal("Approved", (await db.Vouchers.AsNoTracking().SingleAsync(v => v.VoucherID == 1003)).Status);

            // Case B: Even if Admin logs in on 10/12/2026 -> Closed Day-End (12/12/2026) blocks Unpass with 400 BadRequest
            var ctrlOldDate = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = CreateUserContext(1, oldDate, isHoAdmin: true)
            };
            var eodRes = await ctrlOldDate.UnpassVouchers(new VoucherPostingController.UnpassVouchersRequest
            {
                VoucherIds = new List<int> { 1003 },
                Reason = "Trying to unpass closed EOD voucher",
                BusinessDate = oldDate
            });
            var badReq = Assert.IsType<BadRequestObjectResult>(eodRes);
            Assert.Contains("दिवसअखेर (EOD) पूर्ण झाली आहे", badReq.Value?.ToString() ?? string.Empty);
            Assert.Equal("Approved", (await db.Vouchers.AsNoTracking().SingleAsync(v => v.VoucherID == 1003)).Status);
        }

        [Fact]
        public async Task GetApprovedVouchers_AlwaysScopesToActiveLoginDate_WhileUnpostedAllowsReadOnlyInspection()
        {
            using var db = CreateDbContext(nameof(GetApprovedVouchers_AlwaysScopesToActiveLoginDate_WhileUnpostedAllowsReadOnlyInspection));
            await SeedBaseAsync(db);

            var oldDate = new DateTime(2026, 12, 10);
            var loginDate = new DateTime(2026, 12, 13);

            db.Vouchers.AddRange(
                BuildBalancedVoucher(2001, "REC-PEND-OLD", oldDate, "Pending"),
                BuildBalancedVoucher(2002, "REC-PEND-CUR", loginDate, "Pending"),
                BuildBalancedVoucher(2003, "REC-APPR-OLD", oldDate, "Approved"),
                BuildBalancedVoucher(2004, "REC-APPR-CUR", loginDate, "Approved")
            );
            await db.SaveChangesAsync();

            var ctrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = CreateUserContext(1, loginDate, isHoAdmin: true)
            };

            // 1. Approved tab MUST ONLY return active login date (even when allDates=true is passed!)
            var apprRes = await ctrl.GetApprovedVouchers(branchId: 1, voucherDate: loginDate, allDates: true);
            var apprList = Assert.IsAssignableFrom<IEnumerable<Voucher>>(
                (apprRes.Result as OkObjectResult)?.Value ?? apprRes.Value).ToList();
            var singleAppr = Assert.Single(apprList);
            Assert.Equal("REC-APPR-CUR", singleAppr.VoucherNo);

            // 2. Unposted with allDates=true allows Read-Only inspection of off-date pending vouchers
            var unpostedAllRes = await ctrl.GetUnpostedVouchers(branchId: 1, voucherDate: loginDate, allDates: true);
            var unpostedAll = Assert.IsAssignableFrom<IEnumerable<Voucher>>(
                (unpostedAllRes.Result as OkObjectResult)?.Value ?? unpostedAllRes.Value).ToList();
            Assert.Equal(2, unpostedAll.Count);

            // 3. Yet attempting to delete the inspected off-date pending voucher (2001) is strictly blocked
            var delOffDate = await ctrl.RejectVoucher(2001, new VoucherPostingController.VoucherRejectDto
            {
                Reason = "Cannot delete off-date pending voucher from allDates view",
                BusinessDate = loginDate
            });
            var delOffObj = Assert.IsType<ObjectResult>(delOffDate);
            Assert.Equal(StatusCodes.Status403Forbidden, delOffObj.StatusCode);
        }

        [Fact]
        public async Task ActiveLoginDate_OpenDay_FullLifecycle_Post_Unpass_And_Delete_SucceedsCleanly()
        {
            using var db = CreateDbContext(nameof(ActiveLoginDate_OpenDay_FullLifecycle_Post_Unpass_And_Delete_SucceedsCleanly));
            await SeedBaseAsync(db);

            var loginDate = new DateTime(2026, 12, 13);
            db.Vouchers.Add(BuildBalancedVoucher(3001, "REC-CUR-001", loginDate, "Pending"));
            await db.SaveChangesAsync();

            var ctrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = CreateUserContext(1, loginDate, isHoAdmin: true)
            };

            // 1. Pass on active login date
            var postRes = await ctrl.PostVouchers(new VoucherPostingController.PostVouchersRequest
            {
                VoucherIds = new List<int> { 3001 },
                ApprovedBy = 1,
                BusinessDate = loginDate
            });
            Assert.IsType<OkObjectResult>(postRes);
            Assert.Equal("Approved", (await db.Vouchers.AsNoTracking().SingleAsync(v => v.VoucherID == 3001)).Status);

            // 2. Unpass on active login date (day is open)
            var unpassRes = await ctrl.UnpassVouchers(new VoucherPostingController.UnpassVouchersRequest
            {
                VoucherIds = new List<int> { 3001 },
                Reason = "चालू तारखेची नोंद सुधारण्यासाठी अन-पास केली",
                BusinessDate = loginDate
            });
            Assert.IsType<OkObjectResult>(unpassRes);
            Assert.Equal("Pending", (await db.Vouchers.AsNoTracking().SingleAsync(v => v.VoucherID == 3001)).Status);

            // 3. Delete Pending voucher on active login date with audit reason
            var delRes = await ctrl.RejectVoucher(3001, new VoucherPostingController.VoucherRejectDto
            {
                Reason = "चुकीची रक्कम भरल्यामुळे चालू तारखेचे व्हाउचर रद्द केले",
                BusinessDate = loginDate
            });
            Assert.IsType<OkObjectResult>(delRes);
            Assert.Null(await db.Vouchers.FindAsync(3001));
            Assert.True(await db.AuditLogs.AnyAsync(a => a.Details != null && a.Details.Contains("चुकीची रक्कम भरल्यामुळे")));
        }
    }
}
