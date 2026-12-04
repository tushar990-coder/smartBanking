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
using Microsoft.Extensions.Caching.Memory;
using Xunit;

namespace Bhisi.Api.Tests
{
    public class MemberVoucherDeleteHardRollbackTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"MemberVchDelete_{Guid.NewGuid():N}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ClaimsPrincipal BuildAdminPrincipal(int branchId, DateTime bizDate)
        {
            var claims = new List<Claim>
            {
                new Claim(ClaimTypes.NameIdentifier, "1"),
                new Claim(ClaimTypes.Name, "admin"),
                new Claim(ClaimTypes.Role, "Admin"),
                new Claim("BranchID", branchId.ToString()),
                new Claim("DefaultBranchID", branchId.ToString()),
                new Claim("IsHeadOffice", "true"),
                new Claim("BusinessDate", bizDate.ToString("yyyy-MM-dd"))
            };
            return new ClaimsPrincipal(new ClaimsIdentity(claims, "TestJwt"));
        }

        private static void AttachUser(ControllerBase controller, ClaimsPrincipal principal)
        {
            controller.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = principal }
            };
        }

        private static async Task SeedEnvironmentAsync(AppDbContext db, DateTime bizDate)
        {
            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "HO",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                DefaultCashLedgerID = 10,
                IsActive = true
            });

            db.BranchDayEndStatuses.Add(new BranchDayEndStatus
            {
                BranchID = 1,
                BusinessDate = bizDate.Date,
                IsDayClosed = false
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "भाग भांडवल व निधी", NatureOfGroup = "Liabilities", DisplayOrder = 1, IsActive = true },
                new AccountGroup { GroupID = 2, GroupName = "मालमत्ता व येणी", NatureOfGroup = "Assets", DisplayOrder = 2, IsActive = true },
                new AccountGroup { GroupID = 3, GroupName = "उत्पन्न", NatureOfGroup = "Income", DisplayOrder = 3, IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 1, GroupID = 1, LedgerCode = "1", LedgerName = "सभासद भाग भांडवल", AccountType = "Share Capital", ReportType = "Balance Sheet", IsActive = true },
                new Ledger { LedgerID = 2, GroupID = 1, LedgerCode = "2", LedgerName = "देणे लाभांश", AccountType = "Dividend Payable", ReportType = "Balance Sheet", IsActive = true },
                new Ledger { LedgerID = 10, GroupID = 2, LedgerCode = "10", LedgerName = "हातातील रोख शिल्लक", AccountType = "Cash In Hand", ReportType = "Balance Sheet", IsActive = true },
                new Ledger { LedgerID = 11, GroupID = 3, LedgerCode = "11", LedgerName = "सभासद प्रवेश फी", AccountType = "Entrance Fee", ReportType = "Profit & Loss", IsActive = true }
            );

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                SchemeCode = "SHR-REG-01",
                SchemeName = "नियमित सभासद शेअर योजना",
                MemberType = "Regular",
                ShareFaceValue = 500m,
                EntranceFee = 10m,
                MinSharesCount = 1,
                MaxSharesCount = 5000,
                ShareCapitalLedgerID = 1,
                DividendPayableLedgerID = 2,
                EntranceFeeLedgerID = 11,
                IsActive = true
            });

            db.Customers.Add(new Customer
            {
                CustomerID = 1,
                BranchID = 1,
                CIFNo = "CIF000001",
                LegacyCustomerNo = "1",
                FirstName = "अशोक",
                LastName = "देसाई",
                BirthDate = new DateTime(1985, 1, 1)
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task PostMember_ThenDeleteVoucherFromVoucherPosting_HardDeletesMemberShareAccountCert_AndAllowsImmediateReRegistrationAsMEM0001()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedEnvironmentAsync(db, bizDate);

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var memCtrl = new MembersController(db, cache);
            var custCtrl = new CustomersController(db, cache);
            var vpCtrl = new VoucherPostingController(db, rollback, cache);
            var principal = BuildAdminPrincipal(1, bizDate);
            AttachUser(memCtrl, principal);
            AttachUser(custCtrl, principal);
            AttachUser(vpCtrl, principal);

            // 1. Register Customer 1 as MEM0001 via MemberMaster (PostMember)
            var post1 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                LegacyMemberNo = "1",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 10,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            var created1 = Assert.IsType<CreatedAtActionResult>(post1.Result);
            var dto1 = Assert.IsType<MemberResponseDto>(created1.Value);
            Assert.Equal("MEM0001", dto1.MemberCode);
            Assert.NotNull(dto1.GeneratedVoucherId);

            // Prime CustomersController IMemoryCache while MEM0001 exists
            var cachedBefore = (await custCtrl.GetCustomers()).Value!.ToList();
            Assert.Equal("MEM0001", cachedBefore.Single().MemberProfile?.MemberCode);

            // 2. Delete the voucher from Voucher Passing (DELETE /api/VoucherPosting/{id})
            var delRes = await vpCtrl.RejectVoucher(dto1.GeneratedVoucherId!.Value, new VoucherPostingController.VoucherRejectDto
            {
                Reason = "चुकून भरलेली सभासद नोंद रद्द केली"
            });
            Assert.IsType<OkObjectResult>(delRes);

            // 3. Verify 100% physical hard-delete across ALL Share/Member/Voucher tables
            Assert.Empty(await db.Vouchers.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareTransactions.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareCertificates.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareAccounts.AsNoTracking().ToListAsync());
            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());

            // 4. Verify CustomersController cache was IMMEDIATELY invalidated (no stale MEM0001 lock!)
            var customersAfter = (await custCtrl.GetCustomers()).Value!.ToList();
            Assert.Null(customersAfter.Single().MemberProfile);

            // 5. Immediately re-register the SAME Customer 1 as MEM0001 -> MUST succeed cleanly with 0 errors!
            var post2 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                LegacyMemberNo = "1",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 10,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            var created2 = Assert.IsType<CreatedAtActionResult>(post2.Result);
            var dto2 = Assert.IsType<MemberResponseDto>(created2.Value);
            Assert.Equal("MEM0001", dto2.MemberCode);
            Assert.Single(await db.Members.AsNoTracking().ToListAsync());
        }

        [Fact]
        public async Task PostMember_ThenBulkRejectFromVoucherPosting_HardDeletesMemberAndFreesMEM0001()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedEnvironmentAsync(db, bizDate);

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var memCtrl = new MembersController(db, cache);
            var custCtrl = new CustomersController(db, cache);
            var vpCtrl = new VoucherPostingController(db, rollback, cache);
            var principal = BuildAdminPrincipal(1, bizDate);
            AttachUser(memCtrl, principal);
            AttachUser(custCtrl, principal);
            AttachUser(vpCtrl, principal);

            var post1 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                LegacyMemberNo = "1",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 5,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            var dto1 = Assert.IsType<MemberResponseDto>(Assert.IsType<CreatedAtActionResult>(post1.Result).Value);

            // Prime cache
            Assert.Equal("MEM0001", (await custCtrl.GetCustomers()).Value!.Single().MemberProfile?.MemberCode);

            // Bulk reject from Voucher Passing
            var bulkDelRes = await vpCtrl.BulkRejectVouchers(new VoucherPostingController.BulkRejectVouchersRequest
            {
                VoucherIds = new List<int> { dto1.GeneratedVoucherId!.Value },
                Reason = "Bulk delete member registration voucher"
            });
            Assert.IsType<OkObjectResult>(bulkDelRes);

            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareAccounts.AsNoTracking().ToListAsync());
            Assert.Null((await custCtrl.GetCustomers()).Value!.Single().MemberProfile);

            // Immediate re-registration as MEM0001 succeeds!
            var post2 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                LegacyMemberNo = "1",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 5,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            Assert.IsType<CreatedAtActionResult>(post2.Result);
        }

        [Fact]
        public async Task PostMember_AdmissionFeeOnlyVoucher_ThenDeleteFromVoucherPosting_HardDeletesZeroShareMember()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedEnvironmentAsync(db, bizDate);

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var memCtrl = new MembersController(db, cache);
            var vpCtrl = new VoucherPostingController(db, rollback, cache);
            var principal = BuildAdminPrincipal(1, bizDate);
            AttachUser(memCtrl, principal);
            AttachUser(vpCtrl, principal);

            // Register with 0 shares and ₹10 Admission Fee (generates VCH-ADM-*)
            var post1 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                JoiningDate = bizDate,
                NumberOfShares = 0,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            var dto1 = Assert.IsType<MemberResponseDto>(Assert.IsType<CreatedAtActionResult>(post1.Result).Value);
            Assert.NotNull(dto1.GeneratedVoucherId);
            Assert.Single(await db.Members.AsNoTracking().ToListAsync());

            // Delete VCH-ADM-* from Voucher Passing -> MUST hard-delete the 0-share Member row too!
            var delRes = await vpCtrl.RejectVoucher(dto1.GeneratedVoucherId!.Value, new VoucherPostingController.VoucherRejectDto
            {
                Reason = "Delete admission-fee-only member voucher"
            });
            Assert.IsType<OkObjectResult>(delRes);

            Assert.Empty(await db.Vouchers.AsNoTracking().ToListAsync());
            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());
        }

        [Fact]
        public async Task PostMember_WithApprovedThenUnpassedThenDeletedVoucher_HardDeletesMemberAndFreesMEM0001()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedEnvironmentAsync(db, bizDate);

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var memCtrl = new MembersController(db, cache);
            var vpCtrl = new VoucherPostingController(db, rollback, cache);
            var principal = BuildAdminPrincipal(1, bizDate);
            AttachUser(memCtrl, principal);
            AttachUser(vpCtrl, principal);

            var post1 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                LegacyMemberNo = "1",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 10,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            var dto1 = Assert.IsType<MemberResponseDto>(Assert.IsType<CreatedAtActionResult>(post1.Result).Value);
            int voucherId = dto1.GeneratedVoucherId!.Value;

            // 1. Pass (Approve) voucher -> Certificate becomes Active
            var passRes = await vpCtrl.PostVouchers(new VoucherPostingController.PostVouchersRequest
            {
                VoucherIds = new List<int> { voucherId },
                ApprovedBy = 1,
                BusinessDate = bizDate
            });
            Assert.IsType<OkObjectResult>(passRes);
            Assert.Equal("Active", (await db.ShareCertificates.AsNoTracking().SingleAsync()).Status);

            // 2. Unpass voucher -> Reverts to Pending
            var unpassRes = await vpCtrl.UnpassVouchers(new VoucherPostingController.UnpassVouchersRequest
            {
                VoucherIds = new List<int> { voucherId },
                Reason = "चूक दुरुस्तीसाठी व्हाउचर अनपास केले",
                UnpassedBy = 1,
                Username = "admin",
                UserRole = "Admin"
            });
            Assert.IsType<OkObjectResult>(unpassRes);

            // 3. Delete voucher -> Hard-deletes Member, ShareAccount, ShareCertificate, ShareTransaction, Voucher
            var delRes = await vpCtrl.RejectVoucher(voucherId, new VoucherPostingController.VoucherRejectDto
            {
                Reason = "Unpass नंतर सभासद नोंदणी व्हाउचर डिलीट केले"
            });
            Assert.IsType<OkObjectResult>(delRes);

            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareAccounts.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareCertificates.AsNoTracking().ToListAsync());
            Assert.Empty(await db.Vouchers.AsNoTracking().ToListAsync());

            // 4. Re-register Customer 1 as MEM0001 cleanly!
            var post2 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                LegacyMemberNo = "1",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 10,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            Assert.IsType<CreatedAtActionResult>(post2.Result);
        }

        [Fact]
        public async Task DeleteMember_WithPendingRegistrationVoucher_HardDeletesMemberShareAccountCertAndVoucher_AllowsImmediateReRegistrationAsMEM0001()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedEnvironmentAsync(db, bizDate);

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var memCtrl = new MembersController(db, cache, rollback);
            var custCtrl = new CustomersController(db, cache);
            var principal = BuildAdminPrincipal(1, bizDate);
            AttachUser(memCtrl, principal);
            AttachUser(custCtrl, principal);

            // 1. Register Customer 1 as MEM0001 (creates Pending VCH-SHR-* voucher)
            var post1 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                LegacyMemberNo = "1",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 10,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            var dto1 = Assert.IsType<MemberResponseDto>(Assert.IsType<CreatedAtActionResult>(post1.Result).Value);
            Assert.Equal("MEM0001", dto1.MemberCode);
            Assert.NotNull(dto1.GeneratedVoucherId);

            // Prime customer cache
            Assert.Equal("MEM0001", (await custCtrl.GetCustomers()).Value!.Single().MemberProfile?.MemberCode);

            // 2. Delete directly from Registered Member List (DELETE /api/Members/{id})
            var delRes = await memCtrl.DeleteMember(dto1.MemberID);
            Assert.IsType<OkObjectResult>(delRes);

            // 3. Verify 100% hard-delete across Member, ShareAccount, ShareCertificate, ShareTransactions AND Vouchers/VoucherDetails (Voucher Passing)
            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareAccounts.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareCertificates.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareTransactions.AsNoTracking().ToListAsync());
            Assert.Empty(await db.Vouchers.AsNoTracking().ToListAsync());
            Assert.Empty(await db.VoucherDetails.AsNoTracking().ToListAsync());

            // 4. Customer remains intact and cache was invalidated immediately
            var custsAfter = (await custCtrl.GetCustomers()).Value!.ToList();
            Assert.Single(custsAfter);
            Assert.Null(custsAfter.Single().MemberProfile);

            // 5. Immediate re-registration of Customer 1 as MEM0001 succeeds cleanly!
            var post2 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                LegacyMemberNo = "1",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 10,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            var dto2 = Assert.IsType<MemberResponseDto>(Assert.IsType<CreatedAtActionResult>(post2.Result).Value);
            Assert.Equal("MEM0001", dto2.MemberCode);
            Assert.Single(await db.Members.AsNoTracking().ToListAsync());
        }

        [Fact]
        public async Task DeleteMember_WithPendingSavingTransferVoucher_RestoresSavingBalance_AndHardDeletesMemberAndVoucher()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedEnvironmentAsync(db, bizDate);

            // Seed Saving Liability Ledger + active SavingAccount for Customer 1 (₹10,000 balance)
            db.Ledgers.Add(new Ledger
            {
                LedgerID = 12,
                GroupID = 1,
                LedgerCode = "12",
                LedgerName = "बचत ठेव खाते",
                AccountType = "Saving Deposit",
                ReportType = "Balance Sheet",
                IsActive = true
            });
            db.SavingAccountMasters.Add(new SavingAccountMaster
            {
                SavingAccountID = 50,
                BranchID = 1,
                AccountNo = "SAV-0001",
                CustomerID = 1,
                LedgerID = 12,
                OpeningBalance = 10000m,
                CurrentBalance = 10000m,
                OpeningDate = bizDate.AddDays(-10),
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var memCtrl = new MembersController(db, cache, rollback);
            var principal = BuildAdminPrincipal(1, bizDate);
            AttachUser(memCtrl, principal);

            // 1. Register Member via Saving Transfer (₹5,010 deducted -> ₹4,990)
            var post1 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 10,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Transfer",
                SavingAccountId = 50
            });
            var dto1 = Assert.IsType<MemberResponseDto>(Assert.IsType<CreatedAtActionResult>(post1.Result).Value);
            Assert.Equal(4990m, (await db.SavingAccountMasters.AsNoTracking().SingleAsync(s => s.SavingAccountID == 50)).CurrentBalance);

            // 2. Delete Member from Registered Member List (Customer's SavingAccount MUST NOT block deletion, and balance MUST restore to ₹10,000!)
            var delRes = await memCtrl.DeleteMember(dto1.MemberID);
            Assert.IsType<OkObjectResult>(delRes);

            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareAccounts.AsNoTracking().ToListAsync());
            Assert.Empty(await db.Vouchers.AsNoTracking().ToListAsync());
            Assert.Empty(await db.SavingTransactions.AsNoTracking().ToListAsync());

            var savAfter = await db.SavingAccountMasters.AsNoTracking().SingleAsync(s => s.SavingAccountID == 50);
            Assert.Equal(10000m, savAfter.CurrentBalance);
            Assert.Equal("Active", savAfter.Status);
        }

        [Fact]
        public async Task DeleteMember_WithPendingAdmissionFeeOnlyVoucher_HardDeletesMemberAndVchAdmVoucher()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedEnvironmentAsync(db, bizDate);

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var memCtrl = new MembersController(db, cache, rollback);
            var principal = BuildAdminPrincipal(1, bizDate);
            AttachUser(memCtrl, principal);

            var post1 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                JoiningDate = bizDate,
                NumberOfShares = 0,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            var dto1 = Assert.IsType<MemberResponseDto>(Assert.IsType<CreatedAtActionResult>(post1.Result).Value);
            Assert.Single(await db.Vouchers.AsNoTracking().ToListAsync());
            Assert.Single(await db.Members.AsNoTracking().ToListAsync());

            var delRes = await memCtrl.DeleteMember(dto1.MemberID);
            Assert.IsType<OkObjectResult>(delRes);

            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());
            Assert.Empty(await db.Vouchers.AsNoTracking().ToListAsync());
            Assert.Empty(await db.VoucherDetails.AsNoTracking().ToListAsync());
        }

        [Fact]
        public async Task DeleteMember_WithApprovedVoucher_BlocksWithUnpassGuidance_ThenSucceedsAfterUnpass()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedEnvironmentAsync(db, bizDate);

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var memCtrl = new MembersController(db, cache, rollback);
            var vpCtrl = new VoucherPostingController(db, rollback, cache);
            var principal = BuildAdminPrincipal(1, bizDate);
            AttachUser(memCtrl, principal);
            AttachUser(vpCtrl, principal);

            var post1 = await memCtrl.PostMember(new MemberRequestDto
            {
                CustomerID = 1,
                BranchID = 1,
                MemberCode = "MEM0001",
                JoiningDate = bizDate,
                AllotmentDate = bizDate,
                ShareSchemeId = 1,
                NumberOfShares = 10,
                ShareFaceValue = 500m,
                AdmissionFee = 10m,
                PaymentMode = "Cash"
            });
            var dto1 = Assert.IsType<MemberResponseDto>(Assert.IsType<CreatedAtActionResult>(post1.Result).Value);
            int voucherId = dto1.GeneratedVoucherId!.Value;

            // 1. Pass (Approve) the registration voucher
            var passRes = await vpCtrl.PostVouchers(new VoucherPostingController.PostVouchersRequest
            {
                VoucherIds = new List<int> { voucherId },
                ApprovedBy = 1,
                BusinessDate = bizDate
            });
            Assert.IsType<OkObjectResult>(passRes);

            // 2. Attempting DeleteMember while Approved MUST block with Unpass guidance and leave data intact
            var blockedRes = await memCtrl.DeleteMember(dto1.MemberID);
            var badReq = Assert.IsType<BadRequestObjectResult>(blockedRes);
            Assert.Contains("Unpass", badReq.Value?.ToString() ?? string.Empty, StringComparison.OrdinalIgnoreCase);
            Assert.Single(await db.Members.AsNoTracking().ToListAsync());
            Assert.Single(await db.Vouchers.AsNoTracking().ToListAsync());

            // 3. Unpass voucher -> returns to Pending
            var unpassRes = await vpCtrl.UnpassVouchers(new VoucherPostingController.UnpassVouchersRequest
            {
                VoucherIds = new List<int> { voucherId },
                Reason = "चूक दुरुस्तीसाठी व्हाउचर अनपास केले",
                UnpassedBy = 1,
                Username = "admin",
                UserRole = "Admin"
            });
            Assert.IsType<OkObjectResult>(unpassRes);

            // 4. Now DeleteMember succeeds and hard-deletes Member + ShareAccount + Certificate + Voucher!
            var delRes = await memCtrl.DeleteMember(dto1.MemberID);
            Assert.IsType<OkObjectResult>(delRes);

            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareAccounts.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareCertificates.AsNoTracking().ToListAsync());
            Assert.Empty(await db.Vouchers.AsNoTracking().ToListAsync());
        }
    }
}
