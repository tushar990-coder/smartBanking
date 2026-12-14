using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Bhisi.Api.Controllers;
using Bhisi.Api.Data;
using Bhisi.Api.Helpers;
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
    public class MemberCodeLeakAndDeleteTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"MemberCodeLeakAndDelete_{Guid.NewGuid():N}")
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

        private static async Task SeedBaseEnvironmentAsync(AppDbContext db, DateTime bizDate)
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
                new AccountGroup { GroupID = 3, GroupName = "कर्ज व आगाऊ रकमा", NatureOfGroup = "Assets", DisplayOrder = 3, IsActive = true },
                new AccountGroup { GroupID = 4, GroupName = "उत्पन्न", NatureOfGroup = "Income", DisplayOrder = 4, IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 1, GroupID = 1, LedgerCode = "1", LedgerName = "सभासद भाग भांडवल", AccountType = "Share Capital", ReportType = "Balance Sheet", IsActive = true },
                new Ledger { LedgerID = 2, GroupID = 1, LedgerCode = "2", LedgerName = "देणे लाभांश", AccountType = "Dividend Payable", ReportType = "Balance Sheet", IsActive = true },
                new Ledger { LedgerID = 10, GroupID = 2, LedgerCode = "10", LedgerName = "हातातील रोख शिल्लक", AccountType = "Cash In Hand", ReportType = "Balance Sheet", IsActive = true },
                new Ledger { LedgerID = 20, GroupID = 3, LedgerCode = "20", LedgerName = "वैयक्तिक कर्ज मुद्दल", AccountType = "Loan Asset", ReportType = "Balance Sheet", IsActive = true },
                new Ledger { LedgerID = 21, GroupID = 4, LedgerCode = "21", LedgerName = "कर्ज व्याज उत्पन्न", AccountType = "Interest Income", ReportType = "Profit & Loss", IsActive = true },
                new Ledger { LedgerID = 22, GroupID = 4, LedgerCode = "22", LedgerName = "प्रवेश फी उत्पन्न", AccountType = "Entrance Fee", ReportType = "Profit & Loss", IsActive = true }
            );

            db.ShareSchemes.Add(new ShareScheme
            {
                ShareSchemeId = 1,
                SchemeCode = "SHR-REG-01",
                SchemeName = "नियमित सभासद शेअर योजना",
                MemberType = "Regular",
                ShareFaceValue = 100m,
                MinSharesCount = 1,
                MaxSharesCount = 5000,
                ShareCapitalLedgerID = 1,
                DividendPayableLedgerID = 2,
                EntranceFeeLedgerID = 22,
                IsActive = true
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task PostCustomer_DoesNotCreateMemberOrMemberCode()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedBaseEnvironmentAsync(db, bizDate);

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomersController(db, cache);
            AttachUser(ctrl, BuildAdminPrincipal(1, bizDate));

            var res = await ctrl.PostCustomer(new Customer
            {
                BranchID = 1,
                FirstName = "शामराव",
                MiddleName = "आनंदराव",
                LastName = "सुर्वे",
                MobileNo = "9975446284",
                BirthDate = new DateTime(1985, 5, 10)
            });

            var created = Assert.IsType<CreatedAtActionResult>(res.Result);
            var cust = Assert.IsType<Customer>(created.Value);

            Assert.False(string.IsNullOrWhiteSpace(cust.CIFNo));
            Assert.Null(cust.MemberProfile);
            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());
        }

        [Fact]
        public async Task GetCustomer_And_GetCustomers_HideZeroShareMemberCodeAndLegacyMemberNo()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedBaseEnvironmentAsync(db, bizDate);

            var cust = new Customer
            {
                CustomerID = 10,
                BranchID = 1,
                CIFNo = "CIF000010",
                FirstName = "सुरेखा",
                LastName = "सुर्वे"
            };
            db.Customers.Add(cust);
            db.Members.Add(new Member
            {
                MemberID = 100,
                BranchID = 1,
                CustomerID = 10,
                MemberCode = "MEM0010",
                LegacyMemberNo = "10",
                MembershipType = "Nominal",
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var ctrl = new CustomersController(db, cache);
            AttachUser(ctrl, BuildAdminPrincipal(1, bizDate));

            var list = (await ctrl.GetCustomers()).Value!.ToList();
            var single = (await ctrl.GetCustomer(10)).Value!;

            Assert.Single(list);
            Assert.Null(list[0].MemberProfile?.MemberCode);
            Assert.Null(list[0].MemberProfile?.LegacyMemberNo);

            Assert.NotNull(single);
            Assert.Null(single.MemberProfile?.MemberCode);
            Assert.Null(single.MemberProfile?.LegacyMemberNo);
        }

        [Fact]
        public async Task DeleteCustomer_PhysicallyDeletesLinkedZeroShareMember_NoGhostRowLeft()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedBaseEnvironmentAsync(db, bizDate);

            db.Customers.Add(new Customer
            {
                CustomerID = 20,
                BranchID = 1,
                CIFNo = "CIF000020",
                FirstName = "दत्तात्रय",
                LastName = "सुर्वे"
            });
            db.Members.Add(new Member
            {
                MemberID = 200,
                BranchID = 1,
                CustomerID = 20,
                MemberCode = "MEM0020",
                LegacyMemberNo = "20",
                MembershipType = "Nominal",
                Status = "Active"
            });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 300,
                MemberId = 200,
                CustomerID = 20,
                AccountNo = "SA-MEM0020",
                TotalShareCount = 0,
                TotalShareAmount = 0m,
                OpeningDate = bizDate,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var custCtrl = new CustomersController(db, cache);
            var memCtrl = new MembersController(db, cache);
            var principal = BuildAdminPrincipal(1, bizDate);
            AttachUser(custCtrl, principal);
            AttachUser(memCtrl, principal);

            var delResult = await custCtrl.DeleteCustomer(20);
            Assert.IsType<OkObjectResult>(delResult);

            Assert.Empty(await db.Customers.AsNoTracking().ToListAsync());
            Assert.Empty(await db.Members.AsNoTracking().ToListAsync());
            Assert.Empty(await db.ShareAccounts.AsNoTracking().ToListAsync());

            var membersOk = Assert.IsType<OkObjectResult>((await memCtrl.GetMembers()).Result);
            var remainingMembers = Assert.IsAssignableFrom<IEnumerable<MemberResponseDto>>(membersOk.Value).ToList();
            Assert.Empty(remainingMembers);
        }

        [Fact]
        public async Task DeleteMember_UnlinksAllFksAndPhysicallyDeletesMember_AtomicRollbackOnError()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedBaseEnvironmentAsync(db, bizDate);

            // Case A: 0-share Member with multiple FK references (VoucherDetails, LoanAccounts.RecommendedByDirectorID, AgentCustomerRequests)
            db.Customers.AddRange(
                new Customer { CustomerID = 30, BranchID = 1, CIFNo = "CIF000030", FirstName = "अनिता", LastName = "पाटील" },
                new Customer { CustomerID = 31, BranchID = 1, CIFNo = "CIF000031", FirstName = "सुनील", LastName = "जाधव" }
            );
            db.Members.AddRange(
                new Member { MemberID = 301, BranchID = 1, CustomerID = 30, MemberCode = "MEM0001", Status = "Active" },
                new Member { MemberID = 302, BranchID = 1, CustomerID = 31, MemberCode = "MEM0002", Status = "Active" }
            );
            // Active share account for Member 302 (MUST be blocked from deletion without partial cleanup)
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 402,
                MemberId = 302,
                CustomerID = 31,
                AccountNo = "SA-MEM0002",
                TotalShareCount = 5,
                TotalShareAmount = 500m,
                OpeningDate = bizDate,
                Status = "Active"
            });
            // Non-blocking FK references pointing to 0-share Member 301
            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 12m,
                LoanLedgerID = 20,
                InterestLedgerID = 21,
                IsActive = true
            });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 501,
                BranchID = 1,
                LoanAccountNo = "LN-0001",
                CustomerID = 31,
                LoanRateID = 1,
                RecommendedByDirectorID = 301,
                SanctionedAmount = 10000m,
                Status = "Active"
            });
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 601,
                BranchID = 1,
                VoucherNo = "VCH-0001",
                VoucherDate = bizDate,
                VoucherType = "Receipt",
                TotalAmount = 100m,
                Status = "Approved",
                VoucherDetails = new List<VoucherDetail>
                {
                    new VoucherDetail { LedgerID = 10, DrCr = "Dr", Amount = 100m, CustomerID = 30, MemberID = 301 },
                    new VoucherDetail { LedgerID = 22, DrCr = "Cr", Amount = 100m, CustomerID = 30, MemberID = 301 }
                }
            });
            db.AgentCustomerRequests.Add(new AgentCustomerRequest
            {
                RequestID = 701,
                PigmyAgentID = 1,
                BranchID = 1,
                FirstName = "अनिता",
                LastName = "पाटील",
                MobileNo = "9000000030",
                CreatedCustomerID = 30,
                CreatedMemberID = 301,
                Status = "Approved"
            });
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var memCtrl = new MembersController(db, cache);
            AttachUser(memCtrl, BuildAdminPrincipal(1, bizDate));

            // 1) Deleting 0-share Member 301 MUST unlink all FKs and physically delete Member 301
            var del301 = await memCtrl.DeleteMember(301);
            Assert.IsType<OkObjectResult>(del301);
            Assert.Null(await db.Members.AsNoTracking().FirstOrDefaultAsync(m => m.MemberID == 301));
            Assert.Null((await db.LoanAccounts.AsNoTracking().SingleAsync(l => l.LoanAccountID == 501)).RecommendedByDirectorID);
            Assert.Null((await db.AgentCustomerRequests.AsNoTracking().SingleAsync(a => a.RequestID == 701)).CreatedMemberID);
            Assert.All(await db.VoucherDetails.AsNoTracking().Where(v => v.VoucherID == 601).ToListAsync(), vd => Assert.Null(vd.MemberID));

            // 2) Deleting active-share Member 302 MUST fail cleanly (BadRequest) leaving Member & Customer intact
            var del302 = await memCtrl.DeleteMember(302);
            Assert.IsType<BadRequestObjectResult>(del302);
            var stillThere = await db.Members.AsNoTracking().FirstOrDefaultAsync(m => m.MemberID == 302);
            Assert.NotNull(stillThere);
            Assert.Equal("MEM0002", stillThere!.MemberCode);
            Assert.NotNull(await db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.CustomerID == 31));
        }

        [Fact]
        public async Task GetMembers_FiltersOutDeletedOrDanglingCustomerMembers()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedBaseEnvironmentAsync(db, bizDate);

            db.Customers.AddRange(
                new Customer { CustomerID = 40, BranchID = 1, CIFNo = "CIF000040", FirstName = "वैध", LastName = "सभासद", IsDeleted = false },
                new Customer { CustomerID = 41, BranchID = 1, CIFNo = "CIF000041", FirstName = "डिलीट", LastName = "खातेदार", IsDeleted = true },
                new Customer { CustomerID = 42, BranchID = 1, CIFNo = "CIF000042", FirstName = "सॉफ्ट", LastName = "डिलीट", IsDeleted = false }
            );
            db.Members.AddRange(
                new Member { MemberID = 401, BranchID = 1, CustomerID = 40, MemberCode = "MEM0001", IsDeleted = false, Status = "Active" },
                new Member { MemberID = 402, BranchID = 1, CustomerID = 41, MemberCode = "MEM0002", IsDeleted = false, Status = "Active" }, // Deleted customer ghost
                new Member { MemberID = 403, BranchID = 1, CustomerID = null, MemberCode = "MEM0003", IsDeleted = false, Status = "Active" }, // Null customer ghost
                new Member { MemberID = 404, BranchID = 1, CustomerID = 42, MemberCode = "MEM0004", IsDeleted = true, Status = "Inactive" } // Soft-deleted member
            );
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var memCtrl = new MembersController(db, cache);
            AttachUser(memCtrl, BuildAdminPrincipal(1, bizDate));

            var membersOk = Assert.IsType<OkObjectResult>((await memCtrl.GetMembers()).Result);
            var members = Assert.IsAssignableFrom<IEnumerable<MemberResponseDto>>(membersOk.Value).ToList();
            Assert.Single(members);
            Assert.Equal(401, members[0].MemberID);
            Assert.Equal("MEM0001", members[0].MemberCode);
            Assert.Equal("वैध सभासद", members[0].FullName);
        }

        [Fact]
        public async Task GenerateNextMemberCode_AutoHealsOrphanZeroShareCodeCollision()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedBaseEnvironmentAsync(db, bizDate);

            db.Customers.AddRange(
                new Customer { CustomerID = 50, BranchID = 1, CIFNo = "CIF000050", FirstName = "पहिला", LastName = "धारक" },
                new Customer { CustomerID = 51, BranchID = 1, CIFNo = "CIF000051", FirstName = "अनाथ", LastName = "रो" },
                new Customer { CustomerID = 52, BranchID = 1, CIFNo = "CIF000052", FirstName = "नवीन", LastName = "धारक" }
            );
            db.Members.AddRange(
                new Member { MemberID = 501, BranchID = 1, CustomerID = 50, MemberCode = "MEM0001", Status = "Active" },
                new Member { MemberID = 502, BranchID = 1, CustomerID = 51, MemberCode = "MEM0002", Status = "Active" } // 0-share orphan holding MEM0002!
            );
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 550,
                MemberId = 501,
                CustomerID = 50,
                AccountNo = "SA-MEM0001",
                TotalShareCount = 10,
                TotalShareAmount = 1000m,
                OpeningDate = bizDate,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var shareCtrl = new ShareAccountsController(db, rollback, cache);
            AttachUser(shareCtrl, BuildAdminPrincipal(1, bizDate));

            var obRes = await shareCtrl.CreateOpeningBalance(new ShareAccountsController.ShareOpeningBalanceRequest
            {
                MemberId = 0,
                CustomerId = 52,
                ShareSchemeId = 1,
                OpeningDate = new DateTime(2026, 3, 31),
                ShareQuantity = 5,
                FaceValue = 100m,
                FromShareNo = 11,
                ToShareNo = 15,
                CertificateNo = "CERT-0002",
                LedgerId = 1
            });
            Assert.IsType<OkObjectResult>(obRes);

            var healedOrphan = await db.Members.AsNoTracking().SingleAsync(m => m.MemberID == 502);
            var newShareholder = await db.Members.AsNoTracking().SingleAsync(m => m.CustomerID == 52);
            var newShareAccount = await db.ShareAccounts.AsNoTracking().SingleAsync(s => s.MemberId == newShareholder.MemberID);

            Assert.Null(healedOrphan.MemberCode); // Orphan MEM0002 auto-cleared
            Assert.Equal("MEM0002", newShareholder.MemberCode); // Reclaimed cleanly without unique-index crash
            Assert.Equal("SA-MEM0002", newShareAccount.AccountNo);
        }

        [Fact]
        public async Task CreateBulkOpeningBalance_UsesSequentialMemberCode_NotTicks_AndPreventsCrossMemberOverwrite()
        {
            await using var db = CreateContext();
            var bizDate = new DateTime(2026, 4, 1);
            await SeedBaseEnvironmentAsync(db, bizDate);

            // Customer 60 already has MemberID = 61 (intentionally colliding with CustomerID = 61!)
            db.Customers.AddRange(
                new Customer { CustomerID = 60, BranchID = 1, CIFNo = "CIF000060", FirstName = "सक्रिय", LastName = "ग्राहक" },
                new Customer { CustomerID = 61, BranchID = 1, CIFNo = "CIF000061", FirstName = "नवीन", LastName = "बल्क" }
            );
            db.Members.Add(new Member
            {
                MemberID = 61,
                BranchID = 1,
                CustomerID = 60,
                MemberCode = "MEM0001",
                Status = "Active"
            });
            db.ShareAccounts.Add(new ShareAccount
            {
                ShareAccountId = 610,
                MemberId = 61,
                CustomerID = 60,
                AccountNo = "SA-MEM0001",
                TotalShareCount = 10,
                TotalShareAmount = 1000m,
                OpeningDate = new DateTime(2026, 3, 31),
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var cache = new MemoryCache(new MemoryCacheOptions());
            var rollback = new VoucherRollbackAndDeleteService(db);
            var shareCtrl = new ShareAccountsController(db, rollback, cache);
            AttachUser(shareCtrl, BuildAdminPrincipal(1, bizDate));

            // Bulk request for Customer 61 (passing MemberId = 0, CustomerId = 61)
            var bulkRes = await shareCtrl.CreateBulkOpeningBalance(new ShareAccountsController.BulkShareOpeningBalanceRequest
            {
                DefaultLedgerId = 1,
                Records = new List<ShareAccountsController.ShareOpeningBalanceRequest>
                {
                    new ShareAccountsController.ShareOpeningBalanceRequest
                    {
                        MemberId = 0,
                        CustomerId = 61,
                        ShareSchemeId = 1,
                        OpeningDate = new DateTime(2026, 3, 31),
                        ShareQuantity = 3,
                        FaceValue = 100m,
                        FromShareNo = 11,
                        ToShareNo = 13,
                        CertificateNo = "CERT-BULK-1",
                        LedgerId = 1
                    }
                }
            });
            Assert.IsType<OkObjectResult>(bulkRes);

            // Existing MemberID=61 (Customer 60) must remain completely untouched
            var existingAcc = await db.ShareAccounts.AsNoTracking().SingleAsync(s => s.MemberId == 61);
            Assert.Equal(60, existingAcc.CustomerID);
            Assert.Equal(10, existingAcc.TotalShareCount);

            // Customer 61 must get a fresh sequential MEM0002 (NOT random 6-digit ticks) and SA-MEM0002
            var newMember = await db.Members.AsNoTracking().SingleAsync(m => m.CustomerID == 61);
            var newAcc = await db.ShareAccounts.AsNoTracking().SingleAsync(s => s.MemberId == newMember.MemberID);
            Assert.Equal("MEM0002", newMember.MemberCode);
            Assert.Equal("SA-MEM0002", newAcc.AccountNo);
            Assert.Equal(3, newAcc.TotalShareCount);
        }

        [Fact]
        public async Task LoanDisbursement_SubFaceValueShareDeduction_DoesNotCreateZeroShareMember()
        {
            await using var db = CreateContext();
            var bizDate = DateTime.Today;
            await SeedBaseEnvironmentAsync(db, bizDate);

            db.LoanRates.Add(new LoanRate
            {
                LoanRateID = 1,
                LoanType = "वैयक्तिक कर्ज",
                InterestRate = 12m,
                LoanLedgerID = 20,
                InterestLedgerID = 21,
                IsActive = true
            });
            db.Customers.Add(new Customer
            {
                CustomerID = 70,
                BranchID = 1,
                CIFNo = "CIF000070",
                FirstName = "कर्जदार",
                LastName = "चाचणी"
            });
            db.LoanAccounts.Add(new LoanAccount
            {
                LoanAccountID = 700,
                BranchID = 1,
                LoanAccountNo = "LN-0700",
                CustomerID = 70,
                MemberID = null,
                LoanRateID = 1,
                SanctionedAmount = 5000m,
                InterestRate = 12m,
                Status = "Active"
            });
            await db.SaveChangesAsync();

            var loanCtrl = new LoanDisbursementsController(db);
            AttachUser(loanCtrl, BuildAdminPrincipal(1, bizDate));

            // Share face value = ₹100, ShareDeduction = ₹50 (< 1 share -> numShares = 0)
            var res = await loanCtrl.PostLoanDisbursement(new LoanDisbursement
            {
                BranchID = 1,
                LoanAccountID = 700,
                DisbursementDate = bizDate,
                SanctionedAmount = 5000m,
                DisbursementAmount = 5000m,
                NetAmountPaid = 4950m,
                PaymentMode = "Cash",
                Deductions = new List<LoanDisbursementDeduction>
                {
                    new LoanDisbursementDeduction { LedgerID = 1, Amount = 50m }
                }
            });

            Assert.IsType<OkObjectResult>(res.Result);
            // Zero-Drift Rule in Flexible Mode: Member, ShareAccount & ShareTransaction record exact ₹50 matching GL,
            // while NO 0-share ShareCertificate is created!
            var shareAcc = await db.ShareAccounts.AsNoTracking().SingleAsync();
            Assert.Equal(0, shareAcc.TotalShareCount);
            Assert.Equal(50m, shareAcc.TotalShareAmount);

            var shareTx = await db.ShareTransactions.AsNoTracking().SingleAsync();
            Assert.Equal(0, shareTx.NumberOfShares);
            Assert.Equal(50m, shareTx.Amount);

            Assert.Empty(await db.ShareCertificates.AsNoTracking().ToListAsync());
        }
    }
}
