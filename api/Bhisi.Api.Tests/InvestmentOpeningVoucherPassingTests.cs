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
    public class InvestmentOpeningVoucherPassingTests
    {
        private static AppDbContext CreateContext()
        {
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseInMemoryDatabase(databaseName: $"BhisiInvVoucherPassing_{Guid.NewGuid()}")
                .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
                .Options;
            return new AppDbContext(options);
        }

        private static ControllerContext CreateAuthContext(string businessDate = "2026-06-29")
        {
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
            var httpCtx = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            };
            httpCtx.Request.Headers["X-Business-Date"] = businessDate;
            return new ControllerContext { HttpContext = httpCtx };
        }

        private static async Task SeedBaseAsync(AppDbContext db)
        {
            db.FinancialYears.Add(new FinancialYear
            {
                FinancialYearID = 1,
                YearCode = "2026-2027",
                StartDate = new DateTime(2026, 4, 1),
                EndDate = new DateTime(2027, 3, 31),
                IsActive = true
            });

            db.Branches.Add(new Branch
            {
                BranchID = 1,
                BranchCode = "001",
                BranchName = "मुख्य शाखा",
                BranchType = "HeadOffice",
                IsActive = true
            });

            db.AccountGroups.AddRange(
                new AccountGroup { GroupID = 1, GroupName = "रोख व बँक", NatureOfGroup = "Assets", IsActive = true },
                new AccountGroup { GroupID = 2, GroupName = "गुंतवणूक", NatureOfGroup = "Assets", IsActive = true }
            );

            db.Ledgers.AddRange(
                new Ledger { LedgerID = 51, GroupID = 1, LedgerCode = "CASH-51", LedgerName = "हातातील रोख शिल्लक मेन शाखा", AccountType = "Cash", IsActive = true },
                new Ledger { LedgerID = 701, GroupID = 2, LedgerCode = "INV-701", LedgerName = "यड्राव बँक गुंतवणूक मुदत ठेव", AccountType = "Asset", IsActive = true }
            );

            db.InvestmentInstitutions.Add(new InvestmentInstitution
            {
                InstitutionID = 1,
                InstitutionName = "यड्राव बँक गुंतवणूक",
                InstitutionType = "DistrictCoopBank",
                IsActive = true
            });

            db.InvestmentSchemes.Add(new InvestmentScheme
            {
                SchemeID = 1,
                InvestmentInstitutionID = 1,
                SchemeCode = "701",
                SchemeName = "यड्राव बँक गुंतवणूक 367 दिवस",
                InvestmentType = "Deposit",
                DurationMonths = 12,
                InterestRate = 8.0m,
                InterestCalculationMethod = "Simple",
                InvestmentAssetLedgerID = 701,
                IsActive = true
            });

            await db.SaveChangesAsync();
        }

        [Fact]
        public async Task NewInvestmentOpening_PayInvOpVoucher_AppearsInPendingApprovedAndCanBeUnpassed()
        {
            using var db = CreateContext();
            await SeedBaseAsync(db);

            // Also seed a legacy migration voucher (JV-INV-OP-*) to verify it stays excluded from Pending
            db.Vouchers.Add(new Voucher
            {
                VoucherID = 900,
                BranchID = 1,
                VoucherNo = "JV-INV-OP-001-701-0000001-0",
                VoucherDate = new DateTime(2026, 3, 31),
                VoucherType = "Journal",
                Narration = "आरंभिक शिल्लक गुंतवणूक स्थलांतर",
                TotalAmount = 200000m,
                Status = "Pending"
            });
            await db.SaveChangesAsync();

            var invCtrl = new InvestmentAccountsController(db)
            {
                ControllerContext = CreateAuthContext("2026-06-29")
            };

            var createRes = await invCtrl.PostInvestmentAccount(new InvestmentAccount
            {
                BranchID = 1,
                InvestmentInstitutionID = 1,
                SchemeID = 1,
                InvestmentNo = "001-701-0000040-6",
                OldInvestmentNo = "316",
                ReferenceNo = "1",
                InvestmentDate = new DateTime(2026, 6, 29),
                MaturityDate = new DateTime(2027, 6, 29),
                PrincipalAmount = 500000m,
                InterestRate = 8.0m,
                ExpectedMaturityAmount = 540000m,
                PaymentMode = "Cash",
                IsLegacyAccount = false,
                Status = "Active"
            });

            Assert.IsType<OkObjectResult>(createRes);

            var createdVoucher = await db.Vouchers.FirstOrDefaultAsync(v => v.VoucherNo == "PAY-INV-OP-001-701-0000040-6");
            Assert.NotNull(createdVoucher);
            Assert.Equal("Pending", createdVoucher!.Status);

            var postingCtrl = new VoucherPostingController(db, new VoucherRollbackAndDeleteService(db))
            {
                ControllerContext = CreateAuthContext("2026-06-29")
            };

            // 1. Must appear in Pending Voucher Passing queue (and JV-INV-OP must NOT appear)
            var pendingRes = await postingCtrl.GetUnpostedVouchers(branchId: 1, voucherDate: new DateTime(2026, 6, 29), allDates: false);
            var pendingList = Assert.IsAssignableFrom<IEnumerable<Voucher>>(pendingRes.Value).ToList();
            Assert.Contains(pendingList, v => v.VoucherNo == "PAY-INV-OP-001-701-0000040-6");
            Assert.DoesNotContain(pendingList, v => v.VoucherNo.StartsWith("JV-INV-OP-"));

            // 2. Pass the voucher -> must appear in Approved Vouchers list
            var passRes = await postingCtrl.PostVouchers(new VoucherPostingController.PostVouchersRequest
            {
                VoucherIds = new List<int> { createdVoucher.VoucherID }
            });
            Assert.IsType<OkObjectResult>(passRes);

            var approvedRes = await postingCtrl.GetApprovedVouchers(branchId: 1, voucherDate: new DateTime(2026, 6, 29), allDates: false);
            var approvedList = Assert.IsAssignableFrom<IEnumerable<Voucher>>(approvedRes.Value).ToList();
            Assert.Contains(approvedList, v => v.VoucherNo == "PAY-INV-OP-001-701-0000040-6");

            // 3. Unpass the live PAY-INV-OP voucher -> must succeed (not blocked as migration)
            var unpassRes = await postingCtrl.UnpassVouchers(new VoucherPostingController.UnpassVouchersRequest
            {
                VoucherIds = new List<int> { createdVoucher.VoucherID },
                Reason = "तपासणीसाठी प्रलंबित केले"
            });
            Assert.IsType<OkObjectResult>(unpassRes);
        }
    }
}
